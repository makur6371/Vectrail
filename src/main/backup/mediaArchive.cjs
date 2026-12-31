// Host-only project-local media history. No credential, executable binding, URL, raw prompt,
// or external task token is restored. No network or model invocation here.
const fs=require('node:fs'),path=require('node:path'),{createHash,randomUUID}=require('node:crypto');
const ROOT='Assets/.media-staging',NAME=ROOT+'/jobs.json',SHA=/^[a-f0-9]{64}$/,UUID=/^[a-f0-9-]{36}$/i;
const STATES=new Set(['submitting','submit-unknown','running','verified','failed','cancelled-local','imported','artifact-missing','interrupted']);
const hash=b=>createHash('sha256').update(b).digest('hex');
const isObj=x=>x&&typeof x==='object'&&!Array.isArray(x);
const str=(x,n=512)=>typeof x==='string'&&x.length>0&&x.length<=n;
const n=(x,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(x)&&x>=0&&x<=max;
const safeText=x=>typeof x==='string'?x.replace(/(?:Bearer\s+)[^\s"']+/gi,'Bearer [REDACTED]').replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{20,})\b/g,'[REDACTED]').replace(/https?:\/\/[^\s"']+/gi,'[URL REDACTED]').replace(/((?:api[_ -]?key|password|secret|token|authorization)\s*[:=]\s*)[^\s"',;]+/gi,'$1[REDACTED]').slice(0,512):undefined;
function verifyPath(root,relative,missingAllowed=false){
 const rootFull=path.resolve(root),full=path.resolve(rootFull,...relative.split('/'));
 const parts=relative.split('/');if(parts.some(p=>!p||p==='.'||p==='..'||/[\\:\x00-\x1f]/.test(p))||!full.startsWith(rootFull+path.sep))throw Error('Unsafe media archive path');
 let cur=path.parse(rootFull).root;
 for(const p of rootFull.slice(cur.length).split(path.sep).filter(Boolean)){cur=path.join(cur,p);const s=fs.lstatSync(cur);if(!s.isDirectory()||s.isSymbolicLink())throw Error('Unsafe media workspace');}
 for(const [i,p] of parts.entries()){cur=path.join(cur,p);try{const s=fs.lstatSync(cur);if(s.isSymbolicLink()||(i<parts.length-1&&!s.isDirectory()))throw Error('Unsafe media archive path');}catch(e){if(e.code==='ENOENT'&&missingAllowed)return full;throw e}}
 return full;
}
function ensureArchive(root){const folder=verifyPath(root,ROOT,true);try{fs.mkdirSync(folder,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}const s=fs.lstatSync(verifyPath(root,ROOT));if(!s.isDirectory()||s.isSymbolicLink())throw Error('Unsafe media archive directory');return folder}
function artifactPath(id,kind){if(typeof id!=='string'||!UUID.test(id)||!['image','video'].includes(kind))throw Error('Invalid media artifact identity');return ROOT+'/'+id+'.'+(kind==='image'?'png':'mp4')}
function receipt(v,id){if(!isObj(v)||Object.keys(v).some(k=>!['id','sha256','kind','width','height','bytes','assetId'].includes(k))||v.id!==id||!SHA.test(v.sha256)||!['image','video'].includes(v.kind)||!n(v.width,4096)||!v.width||!n(v.height,4096)||!v.height||!n(v.bytes,200*1024*1024)||!v.bytes||v.assetId!==undefined&&!str(v.assetId))throw Error('Invalid media archive receipt');return {id,sha256:v.sha256,kind:v.kind,width:v.width,height:v.height,bytes:v.bytes,...(v.assetId?{assetId:v.assetId}:{})}}
function validate(doc,id){
 if(!isObj(doc)||Object.keys(doc).some(k=>!['version','workspaceId','jobs'].includes(k))||doc.version!==1||doc.workspaceId!==id||!Array.isArray(doc.jobs)||doc.jobs.length>128)throw Error('Invalid or cross-project media archive');
 const ids=new Set();
 for(const j of doc.jobs){
  if(!isObj(j)||Object.keys(j).some(k=>!['id','sourceWorkspaceId','sourceSessionId','sourceRevision','state','sourceState','requestDigest','approvedAt','polls','reason','provider','remoteTaskDigest','receipt','artifactState'].includes(k))||!UUID.test(j.id)||ids.has(j.id)||!STATES.has(j.state)||!STATES.has(j.sourceState)||!str(j.sourceWorkspaceId)||!str(j.sourceSessionId)||!str(j.sourceRevision)||!SHA.test(j.requestDigest)||!n(j.approvedAt)||!n(j.polls,120)||!['none','available','missing'].includes(j.artifactState))throw Error('Invalid media archive job');
  if(j.reason!==undefined&&(!str(j.reason)||/sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{20,}|https?:\/\//i.test(j.reason))||j.remoteTaskDigest!==undefined&&!SHA.test(j.remoteTaskDigest))throw Error('Unsafe media archive metadata');
  if(j.provider!==undefined){const p=j.provider;if(!isObj(p)||Object.keys(p).some(k=>!['providerId','model','revision','capabilityId','adapter','operation','verification','priceLabel','sizes','durations'].includes(k)))throw Error('Unsafe media provider metadata');for(const k of ['providerId','model','capabilityId','adapter','operation','verification','priceLabel'])if(p[k]!==undefined&&(!str(p[k])||/sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{20,}|https?:\/\//i.test(p[k])))throw Error('Unsafe media provider text');if(p.revision!==undefined&&!n(p.revision)||!Array.isArray(p.sizes)||p.sizes.length>64||!p.sizes.every(v=>typeof v==='string'&&/^\d{2,4}x\d{2,4}$/.test(v))||!Array.isArray(p.durations)||p.durations.length>30||!p.durations.every(v=>n(v,30)))throw Error('Invalid media provider metadata')}
  ids.add(j.id);if(j.receipt!==undefined){receipt(j.receipt,j.id);if(j.artifactState==='none')throw Error('Missing artifact state')}else if(j.artifactState!=='none')throw Error('Receipt required');
 }
 return doc;
}
function load(root,id){try{const f=verifyPath(root,NAME),s=fs.lstatSync(f);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>1024*1024)throw Error('Unsafe media archive');return validate(JSON.parse(fs.readFileSync(f,'utf8')),id)}catch(e){if(e.code==='ENOENT')return {version:1,workspaceId:id,jobs:[]};throw e}}
function write(root,doc){validate(doc,doc.workspaceId);const dir=ensureArchive(root),f=verifyPath(root,NAME,true),tmp=path.join(dir,'.journal-'+randomUUID()+'.tmp');let fd;try{fd=fs.openSync(tmp,'wx',0o600);fs.writeFileSync(fd,JSON.stringify(doc,null,2));fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.renameSync(tmp,f)}finally{if(fd!==undefined)fs.closeSync(fd);try{fs.unlinkSync(tmp)}catch{}}}
function checkedBytes(root,relative,r){
 try{const f=verifyPath(root,relative),s=fs.lstatSync(f);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size!==r.bytes)return undefined;const fd=fs.openSync(f,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));try{const a=fs.fstatSync(fd);if(a.dev!==s.dev||a.ino!==s.ino||a.size!==s.size)return undefined;const b=fs.readFileSync(fd);const z=fs.fstatSync(fd);return b.length===r.bytes&&hash(b)===r.sha256&&a.mtimeMs===z.mtimeMs&&a.ctimeMs===z.ctimeMs?b:undefined}finally{fs.closeSync(fd)}}catch(e){if(e.code==='ENOENT')return undefined;throw e}
}
function publish(root,r,bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length!==r.bytes||hash(bytes)!==r.sha256)throw Error('Media archive hash mismatch');
 ensureArchive(root);const dest=verifyPath(root,artifactPath(r.id,r.kind),true);
 try{const old=checkedBytes(root,artifactPath(r.id,r.kind),r);if(old)return dest;if(fs.existsSync(dest))throw Error('Media archive destination conflict')}catch(e){if(e.code!=='ENOENT')throw e}
 const tmp=path.join(path.dirname(dest),'.artifact-'+randomUUID()+'.tmp');let fd;try{fd=fs.openSync(tmp,'wx',0o600);fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.linkSync(tmp,dest);return dest}finally{if(fd!==undefined)fs.closeSync(fd);try{fs.unlinkSync(tmp)}catch{}}
}
function fromLive(j){
 const r=j.receipt?receipt(j.receipt,j.id):undefined,c=j.capability??{},b=c.binding??{};
 return {id:j.id,sourceWorkspaceId:j.scope.workspaceId,sourceSessionId:j.scope.sessionId,sourceRevision:j.scope.revision,state:j.state,sourceState:j.state,requestDigest:j.requestDigest,approvedAt:j.approvedAt,polls:j.polls,
  reason:safeText(j.reason),provider:{providerId:safeText(b.providerId),model:safeText(b.model),revision:n(b.revision)?b.revision:undefined,capabilityId:safeText(c.id),adapter:safeText(c.adapter),operation:safeText(c.operation),verification:safeText(c.verification),priceLabel:safeText(c.priceLabel),sizes:Array.isArray(c.sizes)?c.sizes.filter(s=>typeof s==='string'&&/^\d{2,4}x\d{2,4}$/.test(s)).slice(0,64):[],durations:Array.isArray(c.durations)?c.durations.filter(x=>n(x,30)).slice(0,30):[]},remoteTaskDigest:typeof j.providerTaskId==='string'?hash(j.providerTaskId):undefined,
  ...(r?{receipt:r}:{}),artifactState:r?'missing':'none'}
}
function collect(root,id,live=[],{migrate=false,restoring=false}={}){
 const prior=load(root,id),map=new Map(prior.jobs.map(j=>[j.id,j]));
 for(const j of live){if(j?.scope?.workspaceId!==id)continue;const current=fromLive(j),previous=map.get(j.id);if(previous?.state==='imported'&&previous.receipt?.assetId&&current.state==='verified'&&previous.receipt.sha256===current.receipt?.sha256){current.state='imported';current.receipt.assetId=previous.receipt.assetId}if(!STATES.has(current.state)||!UUID.test(current.id))throw Error('Invalid media job');map.set(j.id,current)}
 const out={version:1,workspaceId:id,jobs:[]},sources=new Map();
 for(const j of map.values()){
  const r=j.receipt;if(r){const permanent=artifactPath(j.id,r.kind),legacy='Temp/'+j.id+'.'+(r.kind==='image'?'png':'mp4');let bytes=checkedBytes(root,permanent,r),source=permanent;
   if(!bytes&&j.sourceWorkspaceId===id){bytes=checkedBytes(root,legacy,r);source=legacy;if(bytes&&migrate){publish(root,r,bytes);source=permanent}}
   j.artifactState=bytes?'available':'missing';if(bytes)sources.set(j.id,source);else if(j.state==='verified'||j.state==='imported')j.state='artifact-missing';
  }
  if(j.state==='submitting')j.state='submit-unknown';
  if(restoring&&j.state==='running')j.state='interrupted';
  out.jobs.push(j);
 }
 validate(out,id);if(migrate&&(out.jobs.length||prior.jobs.length))write(root,out);
 return {doc:out,sources};
}
function mirror(root,id,records){
 const old=load(root,id),map=new Map(old.jobs.map(j=>[j.id,j]));
 for(const r of records){if(r?.scope?.workspaceId!==id)continue;const current=fromLive(r),previous=map.get(current.id);
  if(current.receipt){
   if(previous?.receipt?.sha256===current.receipt.sha256){current.artifactState=previous.artifactState;if(previous.state==='imported'&&previous.receipt.assetId&&current.state==='verified'){current.state='imported';current.receipt.assetId=previous.receipt.assetId}}
   else {const f=verifyPath(root,artifactPath(current.id,current.receipt.kind),true);try{const stat=fs.lstatSync(f);current.artifactState=stat.isFile()&&!stat.isSymbolicLink()&&stat.size===current.receipt.bytes?'available':'missing'}catch(e){if(e.code!=='ENOENT')throw e}}
   if(current.artifactState==='missing'&&current.state==='verified')current.state='artifact-missing';
  }
  map.set(current.id,current);
 }
 if(map.size)write(root,{version:1,workspaceId:id,jobs:[...map.values()]});
}
function restoreDoc(doc,oldId,newId){validate(doc,oldId);const out=structuredClone(doc);out.workspaceId=newId;for(const j of out.jobs){if(j.state==='submitting')j.state='submit-unknown';if(j.state==='running')j.state='interrupted'}return validate(out,newId)}
module.exports={ROOT,NAME,artifactPath,load,write,collect,mirror,restoreDoc,validate,checkedBytes,publish,ensureArchive};
