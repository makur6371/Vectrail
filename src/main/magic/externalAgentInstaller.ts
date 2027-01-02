/** Host-owned external CLI installation, immutable version dirs. Download a
 * pinned official archive, verify before extracting, never execute scripts or
 * package-manager lifecycle, never modify PATH or an existing agent profile. */
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import tls from 'node:tls';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {createHash} from 'node:crypto';
import {createGunzip,createInflateRaw} from 'node:zlib';
import {Transform,Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {publicWebIpv4} from './publicWeb';
import type {ExternalInstallPlan,ExternalInstallSource} from './externalAgentInstallPlans';
import type {ExternalInstallProgress} from '../../shared/externalAgentOnboarding';
type FileProof={path:string;bytes:number;sha256:string};
export type ExternalOwnedInstall={runtimeId:'opencode'|'qwen';version:string;binaryPath:string;argsPrefix:string[];root:string;receiptHash:string};
type Receipt={schema:1;runtimeId:ExternalInstallPlan['runtimeId'];version:string;platform:string;arch:string;archiveDigest:string;sourceId:string;entry:string;entryArgs:string[];files:FileProof[]};
type Report=(p:ExternalInstallProgress)=>void;
type BinaryResponse={status:number;length?:number;encoding?:string;location?:string;body:Readable};
export type ExternalArchiveTransport=(url:URL,signal:AbortSignal)=>Promise<BinaryResponse>;
const MAX_FILES=16000,MAX_CENTRAL=24*1024*1024,MAX_RECEIPT=8*1024*1024,MAX_BLOCK=64*1024;
function safeRelative(raw:string):string{
 if(typeof raw!=='string'||raw.length>500||!raw||raw.startsWith('/')||raw.includes('\\')||/[\x00-\x1f\x7f:]/.test(raw))throw Error('Unsafe archive path');
 let p=raw;while(p.startsWith('./'))p=p.slice(2);
 if(p.endsWith('/'))p=p.slice(0,-1);
 if(!p||p.split('/').some(x=>!x||x==='.'||x==='..'||x.endsWith('.')||x.endsWith(' ')||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x)))throw Error('Unsafe archive path');
 return p;
}
function canonicalRoot(root:string){if(!path.isAbsolute(root)||fs.realpathSync(root)!==root||!fs.lstatSync(root).isDirectory())throw Error('Unsafe setup directory');return root;}
function boundedPositive(n:unknown,max:number):n is number{return typeof n==='number'&&Number.isSafeInteger(n)&&n>0&&n<=max;}
function verifyPlan(p:ExternalInstallPlan){
 if(!['opencode','qwen'].includes(p.runtimeId)||! /^\d+\.\d+\.\d+(?:[-.A-Za-z0-9]+)?$/.test(p.version)||p.platform!==process.platform||p.arch!==process.arch||
 !boundedPositive(p.maxArchiveBytes,256*1024*1024)||!boundedPositive(p.maxExpandedBytes,768*1024*1024)||
 p.bytes!==undefined&&!boundedPositive(p.bytes,p.maxArchiveBytes)||!['sha256','sha512'].includes(p.digest.algorithm)||
 !new RegExp('^[0-9a-f]{'+(p.digest.algorithm==='sha256'?64:128)+'}$').test(p.digest.value)||/^0+$/.test(p.digest.value))throw Error('Unverified target plan');
 safeRelative(p.entry);for(const a of p.entryArgs??[])safeRelative(a);
 if(!p.sources.length||p.sources.length>3)throw Error('No approved source');
}
function exactUrl(raw:string,allowed:readonly string[],redirect=false){
 if(typeof raw!=='string'||raw.length>4096||/[\s\x00-\x1f\x7f]/.test(raw)||raw.includes('\\'))throw Error('Invalid download URL');
 const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.hash||u.port||isIP(u.hostname)||!allowed.includes(u.hostname)||(!redirect&&u.search))throw Error('Unapproved download origin');
 return u;
}
async function pinnedTransport(u:URL,signal:AbortSignal):Promise<BinaryResponse>{
 signal.throwIfAborted();const ips=await lookup(u.hostname,{family:4,all:true});signal.throwIfAborted();
 if(!ips.length||ips.length>32||ips.some(x=>!publicWebIpv4(x.address)))throw Error('Official source DNS unavailable');
 return new Promise((resolve,reject)=>{
  const agent=new https.Agent({keepAlive:false});
  const request=https.request({hostname:ips[0].address,port:443,path:u.pathname+u.search,servername:u.hostname,agent,method:'GET',minVersion:'TLSv1.2',rejectUnauthorized:true,
   checkServerIdentity:(_,cert)=>tls.checkServerIdentity(u.hostname,cert),signal,maxHeaderSize:16*1024,headers:{Host:u.hostname,'Accept-Encoding':'identity','User-Agent':'Vectrail external agent setup','Accept':'application/octet-stream'}},res=>{
    res.once('close',()=>agent.destroy());const len=res.headers['content-length'];if(len!==undefined&&(typeof len!=='string'||!/^[0-9]+$/.test(len))){res.destroy();reject(Error('Malformed download length'));return;}
    resolve({status:res.statusCode??0,length:typeof len==='string'?Number(len):undefined,encoding:String(res.headers['content-encoding']??'identity'),location:typeof res.headers.location==='string'?res.headers.location:undefined,body:res});
  });
  request.setTimeout(20000,()=>request.destroy(Error('Official download timed out')));request.on('error',e=>{agent.destroy();reject(e);});request.end();
 });
}
async function download(p:ExternalInstallPlan,source:ExternalInstallSource,target:string,signal:AbortSignal,report:Report,transport:ExternalArchiveTransport){
 const initial=new URL(source.url),allowed=[initial.hostname,...source.redirectHosts];let u=exactUrl(source.url,allowed);
 for(let i=0;i<=3;i++){
  signal.throwIfAborted();const res=await transport(u,signal);
  try{
   if([301,302,303,307,308].includes(res.status)){
    if(i===3||!res.location)throw Error('Official redirect limit');u=exactUrl(new URL(res.location,u).href,allowed,true);continue;
   }
   if(res.status!==200||res.encoding&&res.encoding!=='identity'||res.length!==undefined&&!boundedPositive(res.length,p.maxArchiveBytes)||p.bytes!==undefined&&res.length!==undefined&&res.length!==p.bytes)throw Error('Official response refused');
   const total=p.bytes??res.length;let bytes=0;const h=createHash(p.digest.algorithm);report({phase:'downloading',bytesDone:0,bytesTotal:total});
   const meter=new Transform({transform(chunk:Buffer,_encoding,cb){bytes+=chunk.length;if(bytes>p.maxArchiveBytes||total!==undefined&&bytes>total)return cb(Error('Official file exceeds declared bound'));h.update(chunk);report({phase:'downloading',bytesDone:bytes,bytesTotal:total});cb(null,chunk);}});
   await pipeline(res.body,meter,fs.createWriteStream(target,{flags:'wx',mode:0o600}),{signal});signal.throwIfAborted();report({phase:'verifying',bytesDone:bytes,bytesTotal:total});
   if(!bytes||total!==undefined&&bytes!==total||h.digest('hex')!==p.digest.value)throw Error('Official archive digest mismatch');
   return;
  }finally{if(!res.body.readableEnded)res.body.destroy();}
 }
 throw Error('Official download failed');
}
function fileHash(f:string,signal?:AbortSignal):string{
 const fd=fs.openSync(f,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));const h=createHash('sha256');const b=Buffer.allocUnsafe(MAX_BLOCK);
 try{for(;;){signal?.throwIfAborted();const n=fs.readSync(fd,b,0,b.length,null);if(!n)break;h.update(b.subarray(0,n));}return h.digest('hex');}finally{fs.closeSync(fd);}
}
function writeAll(fd:number,b:Buffer){let n=0;while(n<b.length){const w=fs.writeSync(fd,b,n,b.length-n);if(w<=0)throw Error('File write incomplete');n+=w;}}
function wanted(p:ExternalInstallPlan,rel:string){return !p.include?.length||p.include.some(s=>s.endsWith('/')?rel===s.slice(0,-1)||rel.startsWith(s):rel===s);}
function targetFile(root:string,rel:string){const dest=path.join(root,...rel.split('/'));const parent=path.dirname(dest);fs.mkdirSync(parent,{recursive:true,mode:0o700});if(fs.realpathSync(parent)!==parent)throw Error('Unsafe extracted file directory');return dest;}
function claimPath(seen:Set<string>,rel:string,platform:string){const key=platform==='linux'?rel:rel.toLowerCase();if(seen.has(key))throw Error('Duplicate archive path');seen.add(key);}
function magicNative(file:string,platform:string,arch:string){
 const fd=fs.openSync(file,'r');const b=Buffer.alloc(4096);let n=0;try{n=fs.readSync(fd,b,0,b.length,0);}finally{fs.closeSync(fd);}
 if(platform==='win32'&&n>=64&&b.subarray(0,2).toString()==='MZ'){const off=b.readUInt32LE(0x3c);return off+6<=n&&b.readUInt32LE(off)===0x4550&&b.readUInt16LE(off+4)===(arch==='x64'?0x8664:0xaa64);}
 if(platform==='linux'&&n>=20&&b.subarray(0,4).equals(Buffer.from([0x7f,0x45,0x4c,0x46]))&&b[4]===2&&b[5]===1)return b.readUInt16LE(18)===(arch==='x64'?0x3e:0xb7);
 if(platform==='darwin'&&n>=8&&b.readUInt32LE(0)===0xfeedfacf)return b.readUInt32LE(4)===(arch==='x64'?0x01000007:0x0100000c);
 return false;
}
function zipEntries(file:string,p:ExternalInstallPlan){
 const fd=fs.openSync(file,'r'),size=fs.fstatSync(fd).size;
 try{
  const range=(offset:number,n:number)=>{if(offset<0||n<0||offset+n>size)throw Error('Invalid ZIP range');const b=Buffer.allocUnsafe(n);if(fs.readSync(fd,b,0,n,offset)!==n)throw Error('Truncated ZIP');return b;};
  const tail=range(Math.max(0,size-65557),Math.min(size,65557));let e=-1;
  for(let i=tail.length-22;i>=0;i--)if(tail.readUInt32LE(i)===0x06054b50&&i+22+tail.readUInt16LE(i+20)===tail.length){e=i;break;}
  if(e<0||tail.readUInt16LE(e+4)||tail.readUInt16LE(e+6))throw Error('Unsupported ZIP multi-disk');
  const count=tail.readUInt16LE(e+10),centralSize=tail.readUInt32LE(e+12),offset=tail.readUInt32LE(e+16);
  if(!count||count!==tail.readUInt16LE(e+8)||count>MAX_FILES||centralSize>MAX_CENTRAL||offset+centralSize>size)throw Error('ZIP central directory limit');
  const c=range(offset,centralSize);let pos=0,total=0;const seen=new Set<string>(),entries:{rel:string;size:number;compressed:number;method:number;start:number;mode:number;link:boolean;dir:boolean}[]=[];
  for(let i=0;i<count;i++){
   if(pos+46>c.length||c.readUInt32LE(pos)!==0x02014b50)throw Error('Invalid ZIP entry');const flags=c.readUInt16LE(pos+8),method=c.readUInt16LE(pos+10),compressed=c.readUInt32LE(pos+20),bytes=c.readUInt32LE(pos+24),nl=c.readUInt16LE(pos+28),xl=c.readUInt16LE(pos+30),cl=c.readUInt16LE(pos+32),mode=c.readUInt32LE(pos+38)>>>16,off=c.readUInt32LE(pos+42);
   if(flags&0x41||!([0,8].includes(method))||pos+46+nl+xl+cl>c.length||!nl)throw Error('Unsupported ZIP member');
   const name=c.subarray(pos+46,pos+46+nl).toString('utf8'),dir=name.endsWith('/'),rel=safeRelative(name);claimPath(seen,rel,p.platform);pos+=46+nl+xl+cl;
   if((total+=bytes)>p.maxExpandedBytes||bytes>p.maxExpandedBytes)throw Error('Expanded ZIP exceeds bound');
   const local=range(off,30);if(local.readUInt32LE(0)!==0x04034b50||local.readUInt16LE(8)!==method||local.readUInt16LE(6)!==flags)throw Error('ZIP local header mismatch');
   const localName=range(off+30,local.readUInt16LE(26)).toString('utf8');if(localName!==name)throw Error('ZIP local filename mismatch');
   const start=off+30+local.readUInt16LE(26)+local.readUInt16LE(28);if(start+compressed>offset)throw Error('Invalid ZIP data range');
   const kind=mode&0o170000,link=kind!==0&&kind!==0o100000&&kind!==0o040000;
   if(wanted(p,rel)&&link)throw Error('ZIP link or special member refused');
   entries.push({rel,size:bytes,compressed,method,start,mode,link,dir});
  }
  if(pos!==c.length)throw Error('ZIP metadata mismatch');return entries.filter(x=>wanted(p,x.rel)&&!x.dir&&!x.link);
 }finally{fs.closeSync(fd);}
}
async function extractZip(file:string,root:string,p:ExternalInstallPlan,signal:AbortSignal,report:Report){
 const entries=zipEntries(file,p),proof:FileProof[]=[];let total=0;const expected=entries.reduce((n,x)=>n+x.size,0);
 report({phase:'extracting',filesDone:0,filesTotal:entries.length,bytesDone:0,bytesTotal:expected});
 for(const x of entries){
  signal.throwIfAborted();const dest=targetFile(root,x.rel),hash=createHash('sha256');let written=0;
  const mode=x.rel===p.entry||x.mode&0o111?0o700:0o600;
  if(!x.compressed){if(x.size)throw Error('ZIP size mismatch');fs.writeFileSync(dest,Buffer.alloc(0),{flag:'wx',mode});}
  else{
   const input=fs.createReadStream(file,{start:x.start,end:x.start+x.compressed-1}),data=x.method===8?input.pipe(createInflateRaw()):input;
   const meter=new Transform({transform(chunk:Buffer,_enc,cb){written+=chunk.length;if(written>x.size)return cb(Error('ZIP expanded file exceeds declared size'));hash.update(chunk);total+=chunk.length;cb(null,chunk);}});
   try{await pipeline(data,meter,fs.createWriteStream(dest,{flags:'wx',mode}),{signal});}finally{input.destroy();}
  }
  if(written!==x.size)throw Error('ZIP expanded file truncated');
  proof.push({path:x.rel,bytes:written,sha256:hash.digest('hex')});report({phase:'extracting',filesDone:proof.length,filesTotal:entries.length,bytesDone:total,bytesTotal:expected});
 }return proof;
}
/** Read bounded blocks without buffering an expanded tarball or executable. */
class TarReader{
 private chunk=Buffer.alloc(0);private at=0;private total=0;
 constructor(private readonly it:AsyncIterator<Buffer>,private readonly limit:number,private readonly signal:AbortSignal){}
 async read(n:number):Promise<Buffer>{if(n>MAX_BLOCK)throw Error('Tar block limit');const out=Buffer.allocUnsafe(n);let k=0;while(k<n){this.signal.throwIfAborted();if(this.at===this.chunk.length){const next=await this.it.next();if(next.done)throw Error('Truncated tar');this.chunk=Buffer.from(next.value);this.at=0;}const count=Math.min(n-k,this.chunk.length-this.at);this.chunk.copy(out,k,this.at,this.at+count);k+=count;this.at+=count;}if((this.total+=n)>this.limit)throw Error('Expanded tar exceeds bound');return out;}
 async transfer(n:number,fn?:(b:Buffer)=>void){for(let left=n;left>0;){const b=await this.read(Math.min(left,MAX_BLOCK));fn?.(b);left-=b.length;}}
}
const tarText=(b:Buffer,start:number,len:number)=>b.subarray(start,start+len).toString('utf8').split('\0')[0];
function tarNumber(raw:string){const s=raw.trim();if(!/^[0-7]+$/.test(s))throw Error('Invalid tar numeric value');const n=parseInt(s,8);if(!Number.isSafeInteger(n)||n<0)throw Error('Tar numeric overflow');return n;}
function paxPath(data:Buffer){let offset=0,rel:string|undefined;while(offset<data.length){const sp=data.indexOf(0x20,offset);if(sp<0)throw Error('Invalid PAX record');const len=Number(data.subarray(offset,sp).toString());if(!Number.isSafeInteger(len)||len<=sp-offset+1||offset+len>data.length||data[offset+len-1]!==0x0a)throw Error('Invalid PAX length');const line=data.subarray(sp+1,offset+len-1).toString('utf8'),eq=line.indexOf('=');if(eq<1)throw Error('Invalid PAX key');const key=line.slice(0,eq),value=line.slice(eq+1);
  if(key==='path')rel=safeRelative(value);else if(!['mtime','atime','ctime','uid','gid','uname','gname','comment','charset','hdrcharset'].includes(key))throw Error('Unsupported PAX record');offset+=len;
 }return rel;}
async function extractTar(file:string,root:string,p:ExternalInstallPlan,signal:AbortSignal,report:Report){
 const input=fs.createReadStream(file),gunzip=input.pipe(createGunzip()),reader=new TarReader(gunzip[Symbol.asyncIterator]() as AsyncIterator<Buffer>,p.maxExpandedBytes+MAX_FILES*1024,signal),seen=new Set<string>(),proof:FileProof[]=[];
 let count=0,total=0,pendingPath:string|undefined;report({phase:'extracting',filesDone:0,bytesDone:0});
 try{
  for(;;){
   const h=await reader.read(512);if(h.every(b=>b===0)){const end=await reader.read(512);if(!end.every(b=>b===0)||pendingPath)throw Error('Tar end mismatch');break;}
   let sum=0;for(let i=0;i<h.length;i++)sum+=i>=148&&i<156?32:h[i];if(sum!==tarNumber(tarText(h,148,8)))throw Error('Tar header checksum mismatch');
   const bytes=tarNumber(tarText(h,124,12)),mode=tarNumber(tarText(h,100,8)),type=h[156]===0?'0':String.fromCharCode(h[156]);if(++count>MAX_FILES||bytes>p.maxExpandedBytes)throw Error('Tar entry bound');
   const pad=(512-bytes%512)%512;
   if(type==='x'||type==='L'){
    if(bytes>MAX_BLOCK||pendingPath)throw Error('Tar metadata bound');const data=await reader.read(bytes);pendingPath=type==='x'?paxPath(data):safeRelative(data.toString('utf8').split('\0')[0]);await reader.transfer(pad);continue;
   }
   const prefix=tarText(h,345,155),base=tarText(h,0,100),raw=(prefix?prefix+'/':'')+base;
   if(!pendingPath&&['.','./'].includes(raw)&&type==='5'&&bytes===0){await reader.transfer(pad);continue;}
   const rel=pendingPath??safeRelative(raw);pendingPath=undefined;claimPath(seen,rel,p.platform);
   const use=wanted(p,rel);
   if(type==='5'){if(bytes)throw Error('Tar directory has data');if(use)fs.mkdirSync(path.join(root,...rel.split('/')),{recursive:true,mode:0o700});}
   else if(type==='0'&&use){
    const dest=targetFile(root,rel),hash=createHash('sha256'),fd=fs.openSync(dest,'wx',rel===p.entry||mode&0o111?0o700:0o600);
    try{await reader.transfer(bytes,b=>{hash.update(b);writeAll(fd,b);total+=b.length;});}finally{fs.closeSync(fd);}
    proof.push({path:rel,bytes,sha256:hash.digest('hex')});report({phase:'extracting',filesDone:proof.length,bytesDone:total});
   }else{if(use)throw Error('Tar link or special member refused');await reader.transfer(bytes);}
   await reader.transfer(pad);
  }
 }finally{input.destroy();gunzip.destroy();}
 return proof;
}
function versionDir(root:string,p:ExternalInstallPlan){return path.join(root,p.runtimeId+'-'+p.version+'-'+p.platform+'-'+p.arch+'-'+p.digest.value.slice(0,12));}
function readReceipt(root:string,p:ExternalInstallPlan,signal?:AbortSignal):ExternalOwnedInstall|undefined{
 const folder=versionDir(root,p);
 try{
  if(fs.realpathSync(folder)!==folder||!fs.lstatSync(folder).isDirectory())return;
  const file=path.join(folder,'receipt.json'),st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size>MAX_RECEIPT)return;
  const bytes=fs.readFileSync(file),r=JSON.parse(bytes.toString('utf8')) as Receipt,content=path.join(folder,'content');
  if(r.schema!==1||r.runtimeId!==p.runtimeId||r.version!==p.version||r.platform!==p.platform||r.arch!==p.arch||r.archiveDigest!==p.digest.value||r.entry!==p.entry||JSON.stringify(r.entryArgs)!==JSON.stringify(p.entryArgs??[])||!p.sources.some(s=>s.id===r.sourceId)||!Array.isArray(r.files)||r.files.length>MAX_FILES||fs.realpathSync(content)!==content)return;
  const expected=new Map<string,FileProof>();let total=0;
  for(const f of r.files){if(safeRelative(f.path)!==f.path||expected.has(f.path)||!wanted(p,f.path)||!Number.isSafeInteger(f.bytes)||f.bytes<0||(total+=f.bytes)>p.maxExpandedBytes||!(/^[a-f0-9]{64}$/).test(f.sha256))return;expected.set(f.path,f);}
  if(![p.entry,...p.entryArgs??[]].every(f=>expected.has(f)))return;
  let count=0;const walk=(dir:string):boolean=>{for(const name of fs.readdirSync(dir)){signal?.throwIfAborted();const item=path.join(dir,name),stat=fs.lstatSync(item);if(stat.isSymbolicLink()||fs.realpathSync(item)!==item)return false;if(stat.isDirectory()){if(!walk(item))return false;}else{const rel=path.relative(content,item).split(path.sep).join('/'),f=expected.get(rel);if(!stat.isFile()||!f||stat.size!==f.bytes||fileHash(item,signal)!==f.sha256)return false;count++;}}return true;};
  if(!walk(content)||count!==expected.size)return;
  const binaryPath=path.join(content,...p.entry.split('/'));if(!magicNative(binaryPath,p.platform,p.arch))return;
  if(p.runtimeId!=='opencode'&&p.runtimeId!=='qwen')return;
  return {runtimeId:p.runtimeId,version:p.version,binaryPath,argsPrefix:(p.entryArgs??[]).map(a=>path.join(content,...a.split('/'))),root:folder,receiptHash:createHash('sha256').update(bytes).digest('hex')};
 }catch{return;}
}
export function listVerifiedExternalInstalls(root:string,plans:readonly ExternalInstallPlan[],signal?:AbortSignal):ExternalOwnedInstall[]{
 canonicalRoot(root);return plans.filter(p=>p.platform===process.platform&&p.arch===process.arch).flatMap(p=>{signal?.throwIfAborted();const r=readReceipt(root,p,signal);return r?[r]:[];});
}
export async function installVerifiedExternalAgent(root:string,plan:ExternalInstallPlan,sourceId:string,signal:AbortSignal,report:Report,transport:ExternalArchiveTransport=pinnedTransport):Promise<ExternalOwnedInstall>{
 canonicalRoot(root);verifyPlan(plan);const source=plan.sources.find(s=>s.id===sourceId);if(!source)throw Error('Unknown official source');signal.throwIfAborted();
 const target=versionDir(root,plan);
 if(fs.existsSync(target)){const prior=readReceipt(root,plan,signal);if(!prior)throw Error('Existing installation is incompatible; preserved without overwriting');report({phase:'installed'});return prior;}
 const work=fs.mkdtempSync(path.join(root,'.external-setup-')),file=path.join(work,'archive'),stage=path.join(work,'stage'),content=path.join(stage,'content');fs.mkdirSync(stage,{mode:0o700});fs.mkdirSync(content,{mode:0o700});
 try{
  await download(plan,source,file,signal,report,transport);signal.throwIfAborted();
  const files=plan.archive==='zip'?await extractZip(file,content,plan,signal,report):await extractTar(file,content,plan,signal,report);
  if(!files.length||![plan.entry,...plan.entryArgs??[]].every(f=>files.some(x=>x.path===f)))throw Error('Expected CLI entrypoint absent');
  if(!magicNative(path.join(content,...plan.entry.split('/')),plan.platform,plan.arch))throw Error('Executable architecture mismatch');
  if(plan.manifest){const file=path.join(content,...safeRelative(plan.manifest.path).split('/')),s=fs.lstatSync(file);if(!s.isFile()||s.size>65536)throw Error('Missing runtime manifest');const m=JSON.parse(fs.readFileSync(file,'utf8'));if(m.name!==plan.manifest.name||m.version!==plan.manifest.version||m.target!==plan.manifest.target||m.runtime!=='node')throw Error('Runtime manifest mismatch');}
  signal.throwIfAborted();report({phase:'installing'});
  const r:Receipt={schema:1,runtimeId:plan.runtimeId,version:plan.version,platform:plan.platform,arch:plan.arch,archiveDigest:plan.digest.value,sourceId:source.id,entry:plan.entry,entryArgs:[...plan.entryArgs??[]],files};
  const bytes=Buffer.from(JSON.stringify(r));if(bytes.length>MAX_RECEIPT)throw Error('Receipt exceeds bound');fs.writeFileSync(path.join(stage,'receipt.json'),bytes,{flag:'wx',mode:0o600});
  signal.throwIfAborted();if(fs.existsSync(target))throw Error('Another installation appeared; preserved');
  // Rename commits complete immutable version only. No previous directory replaced.
  fs.renameSync(stage,target);const result=readReceipt(root,plan,signal);if(!result)throw Error('Installed files could not be confirmed; preserved, do not launch');
  report({phase:'installed'});return result;
 }finally{fs.rmSync(work,{recursive:true,force:true});}
}
