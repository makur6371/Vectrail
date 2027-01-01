const fs = require('node:fs/promises');
const path = require('node:path');
const { constants } = require('node:fs');
const { randomUUID, createHash } = require('node:crypto');
const { sanitizeSettings } = require('./sanitizers.cjs');
const mediaArchive=require('./mediaArchive.cjs');
const CATEGORIES=['settings','preferences','templates','skills','projects','histories','plugins','outputs','scripts'];
const LIMIT={entries:12000,json:16*1024*1024,text:2*1024*1024,total:2*1024**4,depth:12};
const hash=b=>createHash('sha256').update(b).digest('hex');
const textJson=v=>Buffer.from(JSON.stringify(v,null,2));
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const abort=s=>{if(s?.aborted)throw new Error('Cancelled')};
const fail=m=>{throw new Error(m)};
const missing=e=>e?.code==='ENOENT';
const part=s=>typeof s==='string'&&s.length>0&&s.length<=180&&!/[\\/:*?"<>|\x00-\x1f]/.test(s)&&!/[ .]$/.test(s)&&s!=='.'&&s!=='..'&&!/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(s);
function rel(root,name){if(typeof name!=='string'||!name.split('/').every(part))fail('Unsafe relative path'); const p=path.resolve(root,...name.split('/')); if(!inside(root,p))fail('Path traversal');return p}
function inside(root,p){const r=path.relative(root,p);return !!r&&r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r)}
async function inspect(p,kind){
 const full=path.resolve(p),r=path.parse(full).root;let cur=r;
 for(const s of full.slice(r.length).split(path.sep).filter(Boolean)){cur=path.join(cur,s);const st=await fs.lstat(cur);if(st.isSymbolicLink())fail('Symlink/junction refused');}
 const st=await fs.lstat(full);if(kind==='directory'?!st.isDirectory():!st.isFile()||st.nlink!==1)fail('Not a safe regular '+kind);return{full,st};
}
const stamp=s=>({dev:s.dev,ino:s.ino,bytes:s.size,mtime:s.mtimeMs,ctime:s.ctimeMs});
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.bytes===b.bytes&&a.mtime===b.mtime&&a.ctime===b.ctime;
async function readBounded(p,max=LIMIT.json){
 const {full,st}=await inspect(p,'file');if(st.size>max)fail('File exceeds bound');
 const fd=await fs.open(full,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
 try{const check=await fd.stat();if(!same(stamp(st),stamp(check)))fail('Source changed');const buf=await fd.readFile();if(buf.length!==st.size||!same(stamp(st),stamp(await fd.stat())))fail('Source changed');return buf}
 finally{await fd.close()}
}
async function json(p){return JSON.parse((await readBounded(p)).toString('utf8'))}
async function optional(p,fn){try{return await fn(p)}catch(e){if(!missing(e))throw e;return undefined}}
async function writeOwn(p,b){await fs.mkdir(path.dirname(p),{recursive:true,mode:0o700});const fd=await fs.open(p,'wx',0o600);try{await fd.writeFile(b);await fd.sync()}finally{await fd.close()}}
async function streamCopy(source,dest,signal,onChunk,expected){
 const {full,st}=await inspect(source,'file'), initial=stamp(st);
 if(expected?.stamp&&!same(initial,expected.stamp))fail('File changed since preview');
 if(expected?.bytes!==undefined&&st.size!==expected.bytes)fail('File size mismatch');
 const input=await fs.open(full,constants.O_RDONLY|(constants.O_NOFOLLOW||0));let output;
 const sha=createHash('sha256'),buffer=Buffer.allocUnsafe(1024*1024);let n=0;
 try{
  if(!same(initial,stamp(await input.stat())))fail('Source changed');
  if(dest){await fs.mkdir(path.dirname(dest),{recursive:true,mode:0o700});output=await fs.open(dest,'wx',0o600)}
  while(true){abort(signal);const {bytesRead}=await input.read(buffer,0,buffer.length,null);if(!bytesRead)break;sha.update(buffer.subarray(0,bytesRead));n+=bytesRead;
    if(output){let off=0;while(off<bytesRead){abort(signal);const {bytesWritten}=await output.write(buffer,off,bytesRead-off,null);if(!bytesWritten)fail('Write interrupted');off+=bytesWritten}}
    onChunk?.(bytesRead);
  }
  if(output)await output.sync();
  const sha256=sha.digest('hex');if(n!==st.size||!same(initial,stamp(await input.stat()))||expected?.sha256&&sha256!==expected.sha256)fail('Source changed or checksum mismatch');return{bytes:n,sha256};
 }finally{await input.close();if(output)await output.close()}
}
async function checkSnapshot(a,message){if(a.absent){try{await fs.lstat(a.source);fail(message)}catch(e){if(!missing(e))throw e}return}if(!same(a.stamp,stamp((await inspect(a.source,'file')).st)))fail(message)}
async function available(dir){const f=await fs.statfs(dir);return Number(f.bavail)*Number(f.bsize)}
async function preflight(dir,bytes){await fs.access(dir,constants.W_OK);const f=await available(dir);if(!Number.isFinite(f)||f<bytes+Math.max(16*1024*1024,Math.ceil(bytes*.03)))fail('Insufficient free disk space');return f}
function redact(s){return s.replace(/(?:Bearer\s+)[^\s"']+/gi,'Bearer [REDACTED]').replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{12,})\b/g,'[REDACTED]').replace(/((?:api[_ -]?key|password|secret|token|authorization)\s*[:=]\s*)[^\s"',;]+/gi,'$1[REDACTED]').replace(/https?:\/\/[^\s"'<>]+/gi,'[URL REDACTED]').replace(/(?:[A-Za-z]:[\\/]|\\\\|\/(?:Users|home|tmp|var|mnt|media|Volumes)\/)[^\s"'<>]+/g,'[LOCAL PATH]')}
const sensitive=/^(?:__proto__|constructor|prototype|api[_-]?key|asrApiKey|encrypted|password|secret|token|accessToken|refreshToken|authorization|credentialRef|cookie[s]?|cookiesFilePath|externalSessionId|providerTaskId|activeRunId|nativeBinding|binding|approvalId|command|environment|headers|binaryPath|projectKey|reasoning)$/i;
const interrupted=new Set(['running','waiting_approval','waiting-approval','queued','review','committing','cancel-requested','pending','previewing']);
function scrub(v,history=false,depth=0,count={n:0},keyIndex={n:0}){
 if(++count.n>300000||depth>30)fail('Metadata too complex');
 if(typeof v==='string')return redact(v);
 if(v===null||typeof v==='boolean'||typeof v==='number')return v;
 if(Array.isArray(v))return v.map(x=>scrub(x,history,depth+1,count,keyIndex));
 if(!object(v))return undefined;
 const entries=[];
 for(const [k,x] of Object.entries(v)){if(sensitive.test(k))continue;
  if(history&&['status','state'].includes(k)&&typeof x==='string'&&interrupted.has(x)){entries.push([k,'interrupted']);continue}
  const cleaned=scrub(x,history,depth+1,count,keyIndex);if(cleaned!==undefined){const safeKey=redact(k);entries.push([safeKey===k?k:safeKey+'-'+(++keyIndex.n),cleaned])}
 }
 return Object.fromEntries(entries);
}
// Compatible subset of P1 Config/ui-preferences.json; stale workbench session id
// and runtime/model opt-in selections are omitted on cross-profile restore.
const PREF_ENUMS={'vectrail.locale.v1':['zh','en'],'vectrail.theme.v1':['dark','grey','amber','light'],'vectrail.lastDarkTheme.v1':['dark','grey','amber'],'vectrail.workspaceMode.v1':['home','edit','agent'],'vectrail.agentPreviewLeft':['0','1'],'vectrail.mediaLayout.v1':['list','grid'],'vectrail.magicTab.v1':['claude','codex','cloud'],'vectrail.magicCliEffort.v2':['','low','medium','high','xhigh','max']};
function preferences(p){const out={};if(object(p))for(const[k,v]of Object.entries(p)){
 if(Object.hasOwn(PREF_ENUMS,k)&&(v===null||PREF_ENUMS[k].includes(v)))out[k]=((k==='vectrail.theme.v1'||k==='vectrail.lastDarkTheme.v1')&&(v==='grey'||v==='amber'))?'dark':v;
 else if(k==='vectrail.layout.v1'&&v===null)out[k]=null;
 else if(k==='vectrail.layout.v1'&&typeof v==='string'){try{const q=JSON.parse(v);if(object(q))out[k]=JSON.stringify(Object.fromEntries(Object.entries(q).filter(([key,x])=>['libraryW','inspectorW','magicW','timelineH'].includes(key)&&typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=10000)))}catch{}}
 else if(k==='vectrail.agentChatWidth'&&(v===null||typeof v==='string'&&v.trim()!==''&&Number(v)>=290&&Number(v)<=480))out[k]=v;
 else if(k==='vectrail.marketplace.wishlist.v1'&&v===null)out[k]=v;
 else if(k==='vectrail.marketplace.wishlist.v1'&&typeof v==='string'){try{const ids=JSON.parse(v);if(Array.isArray(ids)&&ids.length<=200&&ids.every(x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,100}$/.test(x)))out[k]=JSON.stringify(ids)}catch{}}
 }return out}
function pluginPreferences(settings,registered,toolchain){
 const known=new Map((registered??[]).filter(p=>object(p)&&part(p.id)&&typeof p.version==='string'&&/^[\w.+-]{1,80}$/.test(p.version)).map(p=>[p.id,p]));
 const plugins=[...known.entries()].map(([id,p])=>({id,version:p.version,requestedEnabled:typeof p.enabled==='boolean'?p.enabled:settings?.pluginsEnabled?.[id]===true,requiresReview:true}));
 const config={};const d=settings?.djiImport,mi=settings?.mediaImport;
 if(object(d)){config.djiImport={};for(const k of ['autoImportToProject','restoreWifiOnDisconnect'])if(typeof d[k]==='boolean')config.djiImport[k]=d[k];if([1,2].includes(d.concurrency))config.djiImport.concurrency=d.concurrency}
 if(object(mi)){config.mediaImport={};if(['auto','dtk-native','yt-dlp','bugpk'].includes(mi.preferredEngine))config.mediaImport.preferredEngine=mi.preferredEngine;if(Number.isInteger(mi.preferredMaxHeight)&&mi.preferredMaxHeight>=144&&mi.preferredMaxHeight<=4320)config.mediaImport.preferredMaxHeight=mi.preferredMaxHeight;if(typeof mi.autoImportToProject==='boolean')config.mediaImport.autoImportToProject=mi.autoImportToProject;if([1,2].includes(mi.concurrentDownloads))config.mediaImport.concurrentDownloads=mi.concurrentDownloads}
 const deps=[];if(known.has('media-import'))deps.push({id:'yt-dlp',requiresInstall:true},{id:'dtk-runtime',requiresInstall:true});if(known.has('rembg-matting'))deps.push({id:'rembg-runtime',requiresInstall:true},{id:'rembg-model',requiresInstall:true});if(object(toolchain))deps.push({id:'ffmpeg',version:typeof toolchain.version==='string'?redact(toolchain.version).slice(0,80):undefined,mode:toolchain.mode==='system'?'system':'managed',requiresInstall:true});
 return {plugins,config,dependencies:deps,policy:'review-before-enable'};
}
function projectShape(p){if(!object(p)||!Number.isInteger(p.version)||![p.width,p.height,p.fps].every(n=>Number.isFinite(n)&&n>0)||!Array.isArray(p.assets)||!Array.isArray(p.videoTracks)||!Array.isArray(p.audioTracks)||!Array.isArray(p.clips))fail('Invalid project');const ids=new Set();for(const a of p.assets){if(!object(a)||typeof a.id!=='string'||ids.has(a.id)||typeof a.path!=='string')fail('Invalid assets');ids.add(a.id)}return p}
async function walk(root,signal,callback,level=0,visited={n:0}){
 abort(signal);if(level>LIMIT.depth)fail('Directory nesting too deep');await inspect(root,'directory');
 const dir=await fs.opendir(root);for await(const item of dir){abort(signal);if(++visited.n>LIMIT.entries*2)fail('Directory inventory exceeds bound');if(!part(item.name))fail('Invalid filename');const fp=path.join(root,item.name);if(item.isSymbolicLink())fail('Symlink refused');if(item.isDirectory())await walk(fp,signal,callback,level+1,visited);else if(item.isFile())await callback(fp);else fail('Unsupported file type')}
}
const secretFilename=f=>/(^|[.\-_])(env|secret|password|credential|token|cookie|private[_-]?key)([.\-_]|$)|\.(pem|key|p12|pfx|kdbx)$/i.test(path.basename(f));
const extOf=p=>/^\.[a-zA-Z0-9]{1,10}$/.test(path.extname(p))?path.extname(p).toLowerCase():'.bin';
function allowedEntry(p){return /^(?:Data\/(?:Config\/(?:settings|shortcuts|ui-preferences)\.json|Templates\/user-templates\.json|RestoredSkills\/[\w.-]+\.md|BackupHistory\/[\w.-]+\.json|PluginRestore\/manifest\.json)|Projects\/p[0-9]{4}\/(?:project\.json|(?:Output|Scripts)\/.+|Assets\/\.media-staging\/(?:jobs\.json|[a-f0-9-]{36}\.(?:png|mp4)))|Objects\/[0-9]{6}\.[a-z0-9]{1,10})$/.test(p)}
/** Trusted-main constructor. Renderer/Agent never supplies native paths. */
class UserDataBackupService {
 #root;#projects;#readPreferences;#plugins;#idle;#plans=new Map();#running;#progress;#appVersion;#acquire;
 constructor({dataRoot,resolveProject,readPreferences=()=>({}),registeredPlugins=()=>[],isIdle=()=>true,acquire,progress=()=>{},appVersion='2.0.0'}){
  if(typeof acquire!=='function')fail('Host must supply exclusive persistence lease');
  this.#root=path.resolve(dataRoot);this.#projects=resolveProject;this.#readPreferences=readPreferences;this.#plugins=registeredPlugins;this.#idle=isIdle;this.#acquire=acquire;this.#progress=progress;this.#appVersion=appVersion;
 }
 cancelPlan(id){return this.#plans.delete(id)}
 cancel(operationId){if(this.#running?.id!==operationId)return false;this.#running.controller.abort();return true}
 #notify(x){try{this.#progress(x)}catch{/* observers cannot interrupt writes */}}
 async #exclusive(id,fn){if(this.#running||!this.#idle())fail('Editor busy or project unsaved');const release=await this.#acquire();if(typeof release!=='function')fail('Persistence lease unavailable');try{if(this.#running||!this.#idle())fail('Editor busy');const controller=new AbortController();this.#running={id,controller};return await fn(controller.signal)}finally{this.#running=undefined;await release()}}
 async planBackup({selection,destinationParent,approvedExternal=[]}){
  const categories=[...new Set(selection.categories??[])];if(!categories.length||categories.some(x=>!CATEGORIES.includes(x)))fail('Choose known data categories');
  if((selection.projects??[]).length>100)fail('Too many projects');
  const parent=(await inspect(destinationParent,'directory')).full;
  const planId=randomUUID();return this.#exclusive(planId,async signal=>{
   const list=[],entryKeys=new Set(),issues=[],projects=[],objectBySource=new Map(),inputSnapshots=[];let bytes=0,expanded=0,metadataBytes=0;
   const warn=(code,message)=>issues.push({severity:'warning',code,message});
   const add=async (entry,category)=>{abort(signal);if(list.length>=LIMIT.entries||!allowedEntry(entry.path)||entryKeys.has(entry.path.toLowerCase()))fail('Too many or duplicate/unsupported entries');if(entry.buffer){entry.bytes=entry.buffer.length;metadataBytes+=entry.bytes;if(metadataBytes>64*1024*1024)fail('Metadata aggregate exceeds limit')}bytes+=entry.bytes;if(bytes>LIMIT.total)fail('Backup size exceeds bound');entryKeys.add(entry.path.toLowerCase());list.push({...entry,category})};
   const addJson=async(p,v,c)=>add({path:p,buffer:textJson(v)},c);
   const addFile=async(fp,p,c,sha256)=>{const {full,st}=await inspect(fp,'file');await add({path:p,source:full,bytes:st.size,stamp:stamp(st),sha256},c)};
   const snapshot=async source=>{try{inputSnapshots.push({source,stamp:stamp((await inspect(source,'file')).st)})}catch(e){if(!missing(e))throw e;inputSnapshots.push({source,absent:true})}};
   const readData=async(r)=>optional(rel(this.#root,r),json);
   const settings=await readData('Config/settings.json')??{};
   if(categories.includes('settings'))await addJson('Data/Config/settings.json',sanitizeSettings(settings),'settings');
   if(categories.includes('preferences')){
    const shortcuts=await readData('Config/shortcuts.json');if(shortcuts!==undefined)await addJson('Data/Config/shortcuts.json',scrub(shortcuts),'preferences');
    const durablePrefs=await readData('Config/ui-preferences.json');if(durablePrefs!==undefined&&(durablePrefs.version!==1||!object(durablePrefs.values)))fail('Invalid durable UI preferences');await addJson('Data/Config/ui-preferences.json',{version:1,values:preferences({...await this.#readPreferences(),...durablePrefs?.values})},'preferences');
   }
   if(categories.includes('templates')){const t=await readData('Templates/user-templates.json');if(t!==undefined){if(!Array.isArray(t))fail('Invalid templates');await addJson('Data/Templates/user-templates.json',scrub(t),'templates')}}
   if(categories.includes('skills')){
    const dir=rel(this.#root,'Skills');
    await optional(dir,async d=>{await inspect(d,'directory');for(const n of await fs.readdir(d)){abort(signal);if(!/^[\w.-]+\.md$/.test(n)||secretFilename(n)){warn('SKILL_SKIPPED','Unrecognized or sensitive-looking skill excluded');continue}await add({path:'Data/RestoredSkills/'+n,buffer:Buffer.from(redact((await readBounded(path.join(d,n),LIMIT.text)).toString('utf8')))},'skills')}});
   }
   if(categories.includes('plugins'))await addJson('Data/PluginRestore/manifest.json',pluginPreferences(settings,await this.#plugins(),await readData('Toolchain/ffmpeg/active.json')),'plugins');
   if(categories.includes('histories')){
    warn('HISTORY_ARCHIVAL','Selected history is private text: common credentials and paths redacted, manually review archive. Restored read-only, never resends tasks.');
    const scanHistory=async (r,prefix,pattern)=>{
     const dir=rel(this.#root,r);await optional(dir,async d=>{await inspect(d,'directory');for(const n of await fs.readdir(d)){abort(signal);if(!pattern.test(n))continue;await addJson('Data/BackupHistory/'+prefix+'-'+n,scrub(await json(path.join(d,n)),true),'histories')}});
    };
    for(const [r,n] of [['AgentSessions/sessions.json','ordinary-legacy.json'],['AgentSessions/durable-v1/index.json','ordinary-index.json'],['SupervisorWorkbench/home-sessions.json','supervisor-home.json'],['SupervisorWorkbench/home-notifications.json','supervisor-notifications.json'],['SupervisorWorkbench/task-activity.json','supervisor-task-activity.json'],['MediaJobs/jobs.json','media-jobs.json'],['SupervisorWorkbench/index/supervisor-index.json','supervisor-index.json'],['Notes/media-notes.json','media-notes.json'],['Recovery/autosave-recovery.json','recovery-legacy.json'],['Plugins/dji-wireless-import/history.json','dji-history.json']]){
     const v=await readData(r);if(v!==undefined)await addJson('Data/BackupHistory/'+n,scrub(v,true),'histories');
    }
    await scanHistory('AgentSessions/durable-v1/pages','ordinary',/^session-page-[a-f0-9]{64}\.json$/);
    await scanHistory('SupervisorWorkbench/history','supervisor',/^session-page-[a-f0-9]{64}\.json$/);
    await scanHistory('WorkMemory','work-memory',/^[a-f0-9]{64}\.json$/);
    await scanHistory('SpecialistWorkbench','specialist',/^[a-f0-9-]{36}\.json$/);
    await scanHistory('Recovery','recovery',/^recovery-[a-f0-9]{64}\.json$/);
   }
   const external=new Set();for(const f of approvedExternal){external.add((await inspect(f,'file')).full)}
   const selectedProjectIds=[...new Set(selection.projects??[])];
   if(selectedProjectIds.length&&!categories.includes('projects'))fail('Projects category required');
   const mediaJobsPath=rel(this.#root,'MediaJobs/jobs.json');let mediaJobs=[];
   if(selectedProjectIds.length){await snapshot(mediaJobsPath);const v=await optional(mediaJobsPath,json);if(v!==undefined){if(v.version!==1||!Array.isArray(v.jobs)||v.jobs.length>128)fail('Invalid media job ledger');mediaJobs=v.jobs}}
   for(const id of selectedProjectIds){
    abort(signal);const ref=await this.#projects(id);if(!ref||ref.workspaceId!==id)fail('Unknown project selection');
    const {full:source,st}=await inspect(ref.canonicalProjectPath,'file');const root=path.dirname(source),p=projectShape(await json(source));
    inputSnapshots.push({source,stamp:stamp(st)});
    const key='p'+String(projects.length).padStart(4,'0'),assets=[];
    if(selection.includeProjectAssets===false&&p.assets.length)fail('Project originals are mandatory for complete offline restore');
    const local=(file)=>ref.managed&&['Input','Assets'].some(n=>inside(path.join(root,n),file));
    const sourceRef=(file)=>external.has(file)||local(file);
    for(const a of p.assets){
     abort(signal);if(/^https?:\/\//i.test(a.path)){if(!selection.allowExternalPointers)fail('Remote media is not offline; approve pointer-only backup explicitly');const u=new URL(a.path);if(u.username||u.password||u.search||u.hash)fail('Signed or authenticated remote links cannot be exported');const target='Assets/'+String(assets.length).padStart(6,'0')+'.missing';assets.push({assetId:a.id,pointer:u.toString(),target});a.path=target;a.relativePath=target;delete a.playablePath;warn('REMOTE_POINTER','Remote media pointer only; footage not included or fetched.');continue}let candidate=path.resolve(root,a.path);
     try{await fs.access(candidate)}catch{if(a.relativePath)candidate=rel(root,a.relativePath)}
     if(!sourceRef(candidate))fail('Unapproved or missing external media; select referenced file explicitly');
     const {full,st:ast}=await inspect(candidate,'file');
     let obj=objectBySource.get(full);
     if(!obj){obj='Objects/'+String(objectBySource.size).padStart(6,'0')+extOf(full);await addFile(full,obj,'projects');objectBySource.set(full,obj)}
     expanded+=ast.size;const target='Assets/'+String(assets.length).padStart(6,'0')+extOf(full);
     assets.push({assetId:a.id,object:obj,target});a.path=target;a.relativePath=target;delete a.playablePath;
    }
    delete p.exportDir;if(categories.includes('histories')&&p.magicHistory) p.magicHistory=scrub(p.magicHistory,true);else delete p.magicHistory;
    projects.push({key,oldWorkspaceId:id,name:part(ref.displayName)?ref.displayName:'Restored Project',assets});
    await addJson('Projects/'+key+'/project.json',p,'projects');
    if(ref.managed){
      const archivePath=path.join(root,...mediaArchive.NAME.split('/'));await snapshot(archivePath);
      const archive=mediaArchive.collect(root,id,mediaJobs,{restoring:true});
      if(archive.doc.jobs.length){
       await addJson('Projects/'+key+'/'+mediaArchive.NAME,archive.doc,'projects');
       for(const job of archive.doc.jobs){
        if(job.artifactState==='missing'){warn('PAID_MEDIA_MISSING','A generated media artifact is missing or changed; its receipt is retained. No generation will be repeated.');continue}
        if(job.artifactState!=='available')continue;
        const source=archive.sources.get(job.id),target=mediaArchive.artifactPath(job.id,job.receipt.kind);
        if(!source)fail('Paid media archive source absent');
        await addFile(rel(root,source),'Projects/'+key+'/'+target,'projects',job.receipt.sha256);
       }
      }
    }

    if(ref.managed)for(const [category,folder]of [['outputs','Output'],['scripts','Scripts']])if(categories.includes(category)){
      const dir=path.join(root,folder);await optional(dir,d=>walk(d,signal,async f=>{
       if(secretFilename(f)){warn('SENSITIVE_FILE_EXCLUDED','Sensitive-looking file excluded from '+folder);return}
       const relative=path.relative(dir,f).split(path.sep).join('/');await addFile(f,'Projects/'+key+'/'+folder+'/'+relative,category);
      }));
    }
   }
   const byCategory={};for(const e of list){const sum=byCategory[e.category]??={files:0,bytes:0};sum.files++;sum.bytes+=e.bytes}
   const totalRestore=bytes-list.filter(e=>e.path.startsWith('Objects/')).reduce((n,e)=>n+e.bytes,0)+expanded;
   const destinationFreeBytes=await preflight(parent,bytes);
   const summary={planId,files:list.length,bytes,restoreBytes:totalRestore,byCategory,issues,credentials:'reauthorize',destinationFreeBytes};
   this.#plans.clear();this.#plans.set(planId,{created:Date.now(),parent,list,summary,projects,inputSnapshots});return structuredClone(summary);
  })
 }
 async runBackup(planId,operationId=planId){
  const plan=this.#plans.get(planId);this.#plans.delete(planId);if(!plan||Date.now()-plan.created>15*60*1000)fail('Backup plan expired');
  return this.#exclusive(operationId,async signal=>{
   const {parent,list,summary,projects,inputSnapshots}=plan;
   for(const a of inputSnapshots)await checkSnapshot(a,'Project or media journal changed after preview');
   await preflight(parent,summary.bytes);
   const reservation=await fs.mkdtemp(path.join(parent,'Vectrail-backup-'));const stage=path.join(reservation,'.stage');await fs.mkdir(stage,{mode:0o700});let bytesDone=0,filesDone=0;
   const emit=(phase)=>this.#notify({operationId,phase,bytesDone,bytesTotal:summary.bytes,filesDone,filesTotal:list.length});
   try{
    const files=[];emit('copying');
    for(const e of list){abort(signal);const dest=rel(stage,e.path);
     let meta;if(e.buffer){await writeOwn(dest,e.buffer);meta={bytes:e.buffer.length,sha256:hash(e.buffer)};bytesDone+=e.buffer.length}
     else meta=await streamCopy(e.source,dest,signal,n=>{bytesDone+=n;emit('copying')},e);
     files.push({path:e.path,category:e.category,...meta});filesDone++;emit('copying');
    }
    for(const a of inputSnapshots)await checkSnapshot(a,'Project or media journal changed during backup');
    const manifest={format:'vectrail-user-data-backup',schemaVersion:2,appVersion:this.#appVersion,createdAt:new Date().toISOString(),files,projects,credentials:'reauthorize',issues:summary.issues};
    await writeOwn(path.join(stage,'manifest.json'),textJson(manifest));
    abort(signal);const directory=await publish(stage,reservation);emit('completed');return{operationId,status:'completed',directory,warnings:summary.issues};
   }catch(e){await fs.rm(reservation,{recursive:true,force:true});emit(signal.aborted?'cancelled':'failed');if(signal.aborted)return{operationId,status:'cancelled'};throw e}
  })
 }
 async planRestore({bundle,destinationParent}){
  const parent=(await inspect(destinationParent,'directory')).full,selected=(await inspect(bundle,'directory')).full,planId=randomUUID();let root=selected;try{await fs.lstat(path.join(selected,'manifest.json'))}catch(e){if(!missing(e))throw e;root=(await inspect(path.join(selected,'ready'),'directory')).full}
  return this.#exclusive(planId,async signal=>{
   const m=await manifestAt(root);let bytes=0;const byCategory={};
   for(const e of m.files){abort(signal);const {st}=await inspect(rel(root,e.path),'file');if(st.size!==e.bytes)fail('Bundle file missing or size mismatch');const sum=byCategory[e.category]??={files:0,bytes:0};sum.files++;sum.bytes+=e.bytes;if(!e.path.startsWith('Objects/'))bytes+=e.bytes}
   const map=new Map(m.files.map(e=>[e.path,e]));for(const p of m.projects)for(const a of p.assets)if(a.object)bytes+=map.get(a.object).bytes;
   const destinationFreeBytes=await preflight(parent,bytes);
   const summary={planId,files:m.files.length,bytes,byCategory,credentials:'reauthorize',destinationFreeBytes,issues:[{severity:'warning',code:'NEW_PROFILE',message:'Restores to new inactive data/profile directory; never modifies this installation. History and skills require review.'}]};
   this.#plans.clear();this.#plans.set(planId,{created:Date.now(),parent,root,manifest:m,manifestHash:hash(textJson(m)),summary});return structuredClone(summary);
  })
 }
 async runRestore(planId,operationId=planId){
  const plan=this.#plans.get(planId);this.#plans.delete(planId);if(!plan?.manifest||Date.now()-plan.created>15*60*1000)fail('Restore plan expired');
  return this.#exclusive(operationId,async signal=>{
   const {root,parent,manifest:m,summary}=plan;await preflight(parent,summary.bytes);
   if(hash(textJson(await manifestAt(root)))!==plan.manifestHash)fail('Manifest changed after preview');
   let bytesDone=0,filesDone=0;
   const notify=(phase)=>this.#notify({operationId,phase,bytesDone,bytesTotal:summary.bytes,filesDone,filesTotal:m.files.length});
   notify('verifying');try{for(const e of m.files){abort(signal);await streamCopy(rel(root,e.path),null,signal,undefined,e)}}catch(e){notify(signal.aborted?'cancelled':'failed');if(signal.aborted)return{operationId,status:'cancelled'};throw e}
   const reservation=await fs.mkdtemp(path.join(parent,'Vectrail-restored-'));const stage=path.join(reservation,'.stage'),final=path.join(reservation,'ready'),projectPaths=[];await fs.mkdir(stage,{mode:0o700});
   try{
    const map=new Map(m.files.map(e=>[e.path,e]));const integrityFiles=[];
    const record=(dest,meta)=>{const name=path.relative(stage,dest).split(path.sep).join('/');if(!allowedRestoredFile(name)||integrityFiles.length>=LIMIT.entries*2)fail('Invalid restored integrity record');integrityFiles.push({path:name,...meta})};
    const writeRestored=async(dest,b)=>{await writeOwn(dest,b);record(dest,{bytes:b.length,sha256:hash(b)})};
    const verifyRead=async e=>{const b=await readBounded(rel(root,e.path));if(b.length!==e.bytes||hash(b)!==e.sha256)fail('Metadata changed after verification');return b};
    const addFile=async(e,dest)=>{const meta=await streamCopy(rel(root,e.path),dest,signal,n=>{bytesDone+=n;notify('restoring')},e);record(dest,meta);filesDone++};
    const newIds={};
    for(const p of m.projects){
     abort(signal);const projectRoot=rel(stage,'Projects/'+p.key);for(const folder of ['Input','Assets','Output','Scripts','Cache','Temp'])await fs.mkdir(path.join(projectRoot,folder),{recursive:true,mode:0o700});
     const pr=projectShape(JSON.parse((await verifyRead(map.get('Projects/'+p.key+'/project.json'))).toString('utf8')));
     if(pr.assets.length!==p.assets.length)fail('Asset mapping mismatch');const ids=new Map(p.assets.map(a=>[a.assetId,a]));
     for(const a of pr.assets){const item=ids.get(a.id);if(!item||a.path!==item.target||a.relativePath!==item.target)fail('Project reference mismatch');if(item.object)await addFile(map.get(item.object),rel(projectRoot,item.target));a.path=rel(final,'Projects/'+p.key+'/'+item.target);a.relativePath=item.target;delete a.playablePath}
     const newId=randomUUID();newIds[p.oldWorkspaceId]=newId;pr.workspace={id:newId,name:part(p.name)&&p.name.length<=80?p.name:'Restored Project',layoutVersion:1};delete pr.exportDir;if(pr.magicHistory)pr.magicHistory=scrub(pr.magicHistory,true);
     await writeRestored(path.join(projectRoot,'project.vectrail'),textJson(pr));await writeRestored(path.join(projectRoot,'.vectrail-workspace.json'),textJson({workspaceId:newId,layoutVersion:1}));projectPaths.push(rel(final,'Projects/'+p.key+'/project.vectrail'));
    }
    for(const e of m.files){
     abort(signal);if(e.path.startsWith('Objects/')||e.path.endsWith('/project.json')||e.path==='Data/Config/settings.json')continue;
     if(e.path.startsWith('Data/')){
      const b=await verifyRead(e);let clean;
      if(e.path.startsWith('Data/RestoredSkills/'))clean=Buffer.from(redact(b.toString('utf8')));
      else {const v=JSON.parse(b.toString('utf8'));clean=textJson(e.path.endsWith('/ui-preferences.json')?{version:1,values:preferences(v?.values)}:scrub(v,e.path.startsWith('Data/BackupHistory/')))}
      await writeRestored(rel(stage,e.path),clean);bytesDone+=e.bytes;filesDone++;
     }else if(e.path.endsWith('/'+mediaArchive.NAME)){
      const p=m.projects.find(p=>p.key===e.path.split('/')[1]);if(!p)fail('Orphan media archive');
      const doc=mediaArchive.restoreDoc(JSON.parse((await verifyRead(e)).toString('utf8')),p.oldWorkspaceId,newIds[p.oldWorkspaceId]);
      await writeRestored(rel(stage,e.path),textJson(doc));bytesDone+=e.bytes;filesDone++;
     }else await addFile(e,rel(stage,e.path));
    }
    const se=map.get('Data/Config/settings.json');const s=se?sanitizeSettings(JSON.parse((await verifyRead(se)).toString('utf8'))):{};
    s.recentProjects=projectPaths;s.workspaceProjects=projectPaths;
    // Always disable optional restored plugins until reviewed/installed. Manifest preserves prior intent.
    const pl=map.get('Data/PluginRestore/manifest.json');if(pl){const v=JSON.parse((await verifyRead(pl)).toString('utf8'));s.pluginsEnabled=Object.fromEntries((Array.isArray(v.plugins)?v.plugins:[]).filter(x=>part(x.id)).map(x=>[x.id,false]))}
    await writeRestored(rel(stage,'Data/Config/settings.json'),textJson(s));
    integrityFiles.sort((a,b)=>a.path.localeCompare(b.path));const integrity=textJson({schemaVersion:1,files:integrityFiles});if(integrity.length>LIMIT.json)fail('Restore integrity inventory exceeds size limit');await writeOwn(path.join(stage,'restore-integrity.json'),integrity);
    await writeOwn(path.join(stage,'restore-receipt.json'),textJson({schemaVersion:2,integrity:{version:1,file:'restore-integrity.json',sha256:hash(integrity),bytes:integrity.length,count:integrityFiles.length},restoredAt:new Date().toISOString(),source:m.createdAt,projectPaths,newIds,remotePointers:m.projects.flatMap(p=>p.assets.filter(a=>a.pointer).map(a=>({projectKey:p.key,assetId:a.assetId,pointer:a.pointer,target:a.target}))),credentials:'reauthorize',historyMode:'read-only-archive',plugins:'review-before-enable',skills:'review-before-use'}));
    abort(signal);const directory=await publish(stage,reservation);bytesDone=summary.bytes;filesDone=m.files.length;notify('completed');return {operationId,status:'completed',directory,projectPaths,warnings:summary.issues};
   }catch(e){await fs.rm(reservation,{recursive:true,force:true});notify(signal.aborted?'cancelled':'failed');if(signal.aborted)return {operationId,status:'cancelled'};throw e}
  })
 }
}
async function publish(stage,reservation){
 // mkdtemp allocated a new 0700 parent exclusive to this operation. Only a
 // fully verified stage becomes its 'ready' child; never use caller-supplied leaf.
 const final=path.join(reservation,'ready');await inspect(reservation,'directory');
 try{await fs.lstat(final);fail('Destination exists')}catch(e){if(!missing(e))throw e}
 await fs.rename(stage,final);try{const d=await fs.open(reservation,'r');try{await d.sync()}finally{await d.close()}}catch{/* Windows dir fsync not supported */}return final
}
function safePointer(s){try{const u=new URL(s);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&!u.search&&!u.hash&&s.length<2000}catch{return false}}
async function validateMediaInventory(root,base,workspaceId,map){
 const name=base+'/'+mediaArchive.NAME,prefix=base+'/'+mediaArchive.ROOT+'/';
 const entries=[...map.keys()].filter(k=>k.startsWith(prefix));if(!entries.length)return;
 if(!map.has(name))fail('Staged media archive journal missing');
 const doc=mediaArchive.validate(await json(rel(root,name)),workspaceId),expected=new Set([name]);
 for(const j of doc.jobs){if(j.artifactState!=='available')continue;const target=base+'/'+mediaArchive.artifactPath(j.id,j.receipt.kind),meta=map.get(target);
  if(!meta||meta.bytes!==j.receipt.bytes||meta.sha256!==j.receipt.sha256)fail('Paid media archive checksum mismatch');expected.add(target)}
 if(entries.some(e=>!expected.has(e)))fail('Unreferenced media archive entry');
}
async function manifestAt(root){
 const m=await json(rel(root,'manifest.json'));if(!object(m)||m.format!=='vectrail-user-data-backup'||m.schemaVersion!==2||!Array.isArray(m.files)||m.files.length>LIMIT.entries||!Array.isArray(m.projects)||m.projects.length>100)fail('Unsupported manifest');
 const seen=new Set();let total=0;
 for(const e of m.files){if(!object(e)||typeof e.path!=='string'||!allowedEntry(e.path)||!CATEGORIES.includes(e.category)||!Number.isSafeInteger(e.bytes)||e.bytes<0||!/^([a-f0-9]{64})$/.test(e.sha256)||seen.has(e.path.toLowerCase()))fail('Invalid manifest entry');rel(root,e.path);seen.add(e.path.toLowerCase());total+=e.bytes;if(total>LIMIT.total)fail('Bundle too large')}
 const keys=new Set(),ids=new Set(),files=new Set(m.files.map(e=>e.path));let references=0;
 for(const p of m.projects){if(!object(p)||!/^p[0-9]{4}$/.test(p.key)||keys.has(p.key)||typeof p.oldWorkspaceId!=='string'||ids.has(p.oldWorkspaceId)||!Array.isArray(p.assets)||!files.has('Projects/'+p.key+'/project.json'))fail('Invalid project map');keys.add(p.key);ids.add(p.oldWorkspaceId);const aIds=new Set(),targets=new Set();
  for(const a of p.assets){if(++references>LIMIT.entries||!object(a)||typeof a.assetId!=='string'||aIds.has(a.assetId)||!(a.object&&/^Objects\/[0-9]{6}\.[a-z0-9]{1,10}$/.test(a.object)&&files.has(a.object)&&!a.pointer||!a.object&&safePointer(a.pointer)&&a.target.endsWith('.missing'))||!/^Assets\/[0-9]{6}\.[a-z0-9]{1,10}$/.test(a.target)||targets.has(a.target))fail('Invalid asset map');aIds.add(a.assetId);targets.add(a.target)}
 }
 for(const e of m.files){if(e.path.startsWith('Projects/')&&!keys.has(e.path.split('/')[1]))fail('Orphan project entry')}
 const map=new Map(m.files.map(e=>[e.path,e]));for(const p of m.projects)await validateMediaInventory(root,'Projects/'+p.key,p.oldWorkspaceId,map);
 return m
}
/** Main-owned root status, metadata-only, opt-in; no external media traversal. */
async function inspectDataOverview({dataRoot,defaultProjectRoot,electronPreferencesRoot,signal,recoveryAvailable:recoveryProbe}){
 const root=path.resolve(dataRoot),usage=[];
 const groups=[
  ['config','Configuration','permanent',['Config']],
  ['templates','Templates / skills','permanent',['Templates','Skills']],
  ['history','History and recovery records','permanent',['WorkMemory','AgentSessions','SupervisorWorkbench','SpecialistWorkbench','Recovery','Notes']],
  ['pluginHistory','Plugin history','permanent',['Plugins/dji-wireless-import/history.json']],
  ['generated','Generated assets (may be project originals)','project',['Voiceovers','Cutouts','CodeMotion','Boards','SFX']],
  ['cache','Rebuildable media previews','rebuildable',['Thumbs','Waveforms','Playable','Scrub']],
  ['dependencies','Reinstallable toolchain / runtimes','rebuildable',['Toolchain','Models','Plugins/media-import/bin','Plugins/media-import/dtk-venv','Plugins/rembg-venv']],
 ];
 let watched=0;
 for(const [id,label,kind,names]of groups){
  abort(signal);let bytes=0,status='known';
  async function visit(p,depth=0){abort(signal);if(++watched>20000||depth>10){status='partial';return}
   let st;try{st=await fs.lstat(p)}catch(e){if(missing(e))return;status='partial';return}
   if(st.isSymbolicLink()){status='partial';return}if(st.isFile()){bytes+=st.size;return}
   if(st.isDirectory()){try{const dir=await fs.opendir(p);for await(const item of dir){if(watched>=20000){status='partial';break}await visit(path.join(p,item.name),depth+1)}}catch(e){abort(signal);status='partial'}}
  }
  for(const n of names)await visit(rel(root,n));usage.push({id,label,kind,bytes,status});
 }
 usage.push({id:'projects',label:'Project media (selected projects only)',kind:'project',status:'unknown',detail:'Select a project to estimate exact referenced media; external files are not scanned.'});
 const recoveryAvailable=typeof recoveryProbe==='function'?await recoveryProbe():undefined;
 return {dataRoot:root,defaultProjectRoot:path.resolve(defaultProjectRoot),electronPreferencesRoot:path.resolve(electronPreferencesRoot),usage,...(typeof recoveryAvailable==='boolean'?{recoveryAvailable}:{}),protectedDataNote:'Original project-referenced media is never classified as disposable cache solely by directory name.'}
}
/** Restored conversation archive is read-only, not a command/runtime restore. */
async function listRestoredHistory(restoredRoot){
 const root=(await inspect(restoredRoot,'directory')).full,receipt=await json(rel(root,'restore-receipt.json'));
 if(receipt?.schemaVersion!==2||receipt.historyMode!=='read-only-archive')fail('Not a restored data directory');
 const dir=rel(root,'Data/BackupHistory');return await optional(dir,async d=>{await inspect(d,'directory');const entries=[];for(const name of await fs.readdir(d)){if(!/^[\w.-]+\.json$/.test(name))continue;const {st}=await inspect(path.join(d,name),'file');entries.push({name,bytes:st.size});if(entries.length>=LIMIT.entries)fail('Too many history pages')}return entries})??[]
}
async function readRestoredHistory(restoredRoot,name){
 if(!/^[\w.-]+\.json$/.test(name))fail('Invalid history page');
 const entries=await listRestoredHistory(restoredRoot);if(!entries.some(e=>e.name===name))fail('Unknown history page');
 return scrub(await json(rel(restoredRoot,'Data/BackupHistory/'+name)),true);
}


function allowedRestoredFile(p){
 return /^(?:Data\/(?:Config\/(?:settings|shortcuts|ui-preferences)\.json|Templates\/user-templates\.json|RestoredSkills\/[\w.-]+\.md|BackupHistory\/[\w.-]+\.json|PluginRestore\/manifest\.json)|Projects\/p[0-9]{4}\/(?:project\.vectrail|\.vectrail-workspace\.json|Assets\/[0-9]{6}\.[a-z0-9]{1,10}|(?:Output|Scripts)\/.+|Assets\/\.media-staging\/(?:jobs\.json|[a-f0-9-]{36}\.(?:png|mp4))))$/.test(p)
}
/** Actual fresh restore pre-activation integrity. Not invoked on every startup:
 * a successfully activated profile may subsequently gain legitimate edits.
 * A receipt is not a signature; protect against accidental modification and
 * reject unsafe trees/refs. User picker + native confirm remain trust boundary. */
async function verifyRestoredProfileIntegrity(readyRoot,{signal,progress=()=>{}}={}){
 abort(signal);const root=(await inspect(readyRoot,'directory')).full;
 const receiptBytes=await readBounded(rel(root,'restore-receipt.json')),receipt=JSON.parse(receiptBytes.toString('utf8')),descriptor=receipt?.integrity;
 if(receipt?.schemaVersion!==2||!object(descriptor)||descriptor.version!==1||descriptor.file!=='restore-integrity.json'||!Number.isSafeInteger(descriptor.bytes)||descriptor.bytes<0||descriptor.bytes>LIMIT.json||!Number.isSafeInteger(descriptor.count)||descriptor.count<1||descriptor.count>LIMIT.entries*2||!(/^[a-f0-9]{64}$/.test(descriptor.sha256)))fail('Restore integrity receipt missing or invalid; restore the verified backup again');
 const raw=await readBounded(rel(root,descriptor.file));if(raw.length!==descriptor.bytes||hash(raw)!==descriptor.sha256)fail('Restore integrity manifest changed');
 const manifest=JSON.parse(raw.toString('utf8'));if(manifest.schemaVersion!==1||!Array.isArray(manifest.files)||manifest.files.length!==descriptor.count)fail('Invalid restore integrity inventory');
 const map=new Map(),keys=new Set();let total=0;
 for(const f of manifest.files){abort(signal);if(!object(f)||typeof f.path!=='string'||!allowedRestoredFile(f.path)||keys.has(f.path.toLowerCase())||!Number.isSafeInteger(f.bytes)||f.bytes<0||!(/^[a-f0-9]{64}$/.test(f.sha256)))fail('Invalid restored integrity entry');rel(root,f.path);map.set(f.path,f);keys.add(f.path.toLowerCase());total+=f.bytes;if(!Number.isSafeInteger(total)||total>LIMIT.total*2)fail('Restored inventory too large')}
 if(!map.has('Data/Config/settings.json'))fail('Restored settings missing from integrity inventory');
 // Check entire tree, not only named files: reject any new files, symlinks,
 // hardlinks, unreviewed directory branches, and missing manifest entries.
 const visited=new Set(),visitedDirs=new Set(),expectedDirs=new Set(['Data']);
 for(const f of map.keys()){const parts=f.split('/');for(let i=1;i<parts.length;i++)expectedDirs.add(parts.slice(0,i).join('/'))}
 if(!Array.isArray(receipt.projectPaths)||receipt.projectPaths.length>100)fail('Invalid restored project list');
 for(const projectPath of receipt.projectPaths){const sub=path.relative(root,projectPath).split(path.sep).join('/');if(!/^Projects\/p[0-9]{4}\/project\.vectrail$/.test(sub)||projectPath!==rel(root,sub)||!map.has(sub))fail('Restored project not present in integrity inventory');const base=sub.slice(0,-'/project.vectrail'.length);for(const folder of ['Input','Assets','Output','Scripts','Cache','Temp'])expectedDirs.add(base+'/'+folder)}
 async function tree(dir,depth=0){
  abort(signal);if(depth>LIMIT.depth)fail('Restore nesting exceeds bound');
  const d=await fs.opendir(dir);for await(const item of d){abort(signal);const fp=path.join(dir,item.name),sub=path.relative(root,fp).split(path.sep).join('/');
   if(!part(item.name)||item.isSymbolicLink())fail('Unsafe file or symlink in restored profile');
   if(item.isDirectory()){if(!expectedDirs.has(sub))fail('Unexpected restored directory');visitedDirs.add(sub);await inspect(fp,'directory');await tree(fp,depth+1)}
   else if(item.isFile()){if(sub==='restore-receipt.json'||sub==='restore-integrity.json'){await inspect(fp,'file');continue}if(!map.has(sub))fail('Unexpected restored file');await inspect(fp,'file');visited.add(sub)}
   else fail('Non-regular file in restore');
   if(visited.size>LIMIT.entries*2)fail('Restore inventory exceeds bound');
  }
 }
 await tree(root);if(visited.size!==map.size||[...expectedDirs].some(d=>!visitedDirs.has(d)))fail('Restored file or directory missing from integrity inventory');
 const pointers=new Map();
 if(!Array.isArray(receipt.remotePointers)||receipt.remotePointers.length>LIMIT.entries)fail('Invalid restore pointer list');
 for(const p of receipt.remotePointers){if(!object(p)||!/^p[0-9]{4}$/.test(p.projectKey)||typeof p.assetId!=='string'||!/^Assets\/[0-9]{6}\.missing$/.test(p.target)||!safePointer(p.pointer)||pointers.has(p.projectKey+'\0'+p.assetId))fail('Invalid pointer-only asset record');pointers.set(p.projectKey+'\0'+p.assetId,p)}
 // Validate project references in verified JSON, not arbitrary paths supplied by renderer.
 const usedPointers=new Set(),workspaceIds=new Set();if(!object(receipt.newIds)||Object.keys(receipt.newIds).length!==receipt.projectPaths.length)fail('Invalid restored workspace identity mapping');
 for(const projectPath of receipt.projectPaths){
  abort(signal);const sub=path.relative(root,projectPath).split(path.sep).join('/'),base=sub.slice(0,-'/project.vectrail'.length),key=base.split('/')[1];
  const entry=map.get(sub),bytes=await readBounded(projectPath);if(bytes.length!==entry.bytes||hash(bytes)!==entry.sha256)fail('Restored project changed');
  const pr=projectShape(JSON.parse(bytes.toString('utf8')));
  await validateMediaInventory(root,base,pr.workspace?.id,map);
  if(!object(pr.workspace)||pr.workspace.layoutVersion!==1||typeof pr.workspace.id!=='string'||workspaceIds.has(pr.workspace.id)||!Object.values(receipt.newIds).includes(pr.workspace.id)||!map.has(base+'/.vectrail-workspace.json'))fail('Restored project workspace metadata missing or invalid');workspaceIds.add(pr.workspace.id);const marker=await json(rel(root,base+'/.vectrail-workspace.json'));if(marker.workspaceId!==pr.workspace.id||marker.layoutVersion!==1)fail('Restored workspace marker mismatch');
  for(const a of pr.assets){if(typeof a.relativePath!=='string'||!/^Assets\/[0-9]{6}\.[a-z0-9]{1,10}$/.test(a.relativePath)||a.path!==rel(root,base+'/'+a.relativePath)||a.playablePath!==undefined)fail('Restored asset reference escapes workspace');
   const pointerKey=key+'\0'+a.id,p=pointers.get(pointerKey);
   if(p){if(p.target!==a.relativePath||map.has(base+'/'+a.relativePath))fail('Pointer-only asset inconsistent');usedPointers.add(pointerKey)}
   else if(!map.has(base+'/'+a.relativePath))fail('Referenced original missing from integrity receipt');
  }
 }
 if(usedPointers.size!==pointers.size)fail('Unbound pointer-only asset receipt');
 let bytesDone=0,filesDone=0,last=0;const emit=()=>{try{progress({bytesDone,bytesTotal:total,filesDone,filesTotal:map.size})}catch{}};
 const verifiedStamps=new Map();emit();for(const f of map.values()){abort(signal);const stat=stamp((await inspect(rel(root,f.path),'file')).st);await streamCopy(rel(root,f.path),null,signal,n=>{bytesDone+=n;if(Date.now()-last>=100){last=Date.now();emit()}},{...f,stamp:stat});verifiedStamps.set(f.path,stat);filesDone++;emit()}
 abort(signal);visited.clear();visitedDirs.clear();await tree(root);if(visited.size!==map.size||[...expectedDirs].some(d=>!visitedDirs.has(d)))fail('Restored file or directory missing');for(const [name,stat] of verifiedStamps){abort(signal);if(!same(stat,stamp((await inspect(rel(root,name),'file')).st)))fail('Restored file changed after verification');}const currentIntegrity=await readBounded(rel(root,descriptor.file));if(hash(currentIntegrity)!==descriptor.sha256)fail('Restore integrity manifest changed');const receiptSha256=hash(await readBounded(rel(root,'restore-receipt.json')));if(receiptSha256!==hash(receiptBytes))fail('Restore receipt changed during verification');return{bytes:total,files:map.size,receiptSha256}
}
module.exports = { CATEGORIES, UserDataBackupService, inspectDataOverview, listRestoredHistory, readRestoredHistory, verifyRestoredProfileIntegrity };
