/** User-authorized restore profile switch. The pointer is deliberately outside
 * the selected Data root and never follows that root. All callers must use a
 * fixed writer-admission root and a sealed, settled shutdown. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {writeDurableJson,isRecord} from './durableJson';
export const PROFILE_POINTER='.vectrail-active-profile-v1.json';
type Identity={readyRoot:string;receiptSha256:string;dev:number;ino:number};
type Pointer={version:1;active:Identity|null;previous:Identity|null};
export type ProfileStatus={mode:'default'|'restored'|'isolated';dataRoot:string;rollbackAvailable:boolean};
export type ActivationPreview={id:string;action:'activate'|'rollback';dataRoot:string;projects:number;credentials:'reauthorize';historyMode:'read-only-archive';plugins:'review-before-enable';skills:'review-before-use'};
export type ProfileVerificationProgress={bytesDone:number;bytesTotal:number;filesDone:number;filesTotal:number};
function fail(message:string):never{throw Error(message);}
function dir(p:string):string{const full=path.resolve(p),st=fs.lstatSync(full);if(!st.isDirectory()||st.isSymbolicLink()||fs.realpathSync(full)!==full)fail('Profile directory is not canonical or contains a link');return full;}
function read(p:string,max:number):Buffer{const st=fs.lstatSync(p);if(st.isSymbolicLink()||!st.isFile()||st.size>max||fs.realpathSync(p)!==path.resolve(p))fail('Unsafe profile record');const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));try{return fs.readFileSync(fd);}finally{fs.closeSync(fd);}}
function inside(root:string,p:string){const rel=path.relative(root,p);return rel!==''&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel);}
function identity(x:unknown):x is Identity{return isRecord(x)&&typeof x.readyRoot==='string'&&path.isAbsolute(x.readyRoot)&&typeof x.receiptSha256==='string'&&/^[a-f0-9]{64}$/.test(x.receiptSha256)&&Number.isSafeInteger(x.dev)&&Number.isSafeInteger(x.ino);}
function pointer(x:unknown):x is Pointer{return isRecord(x)&&x.version===1&&(x.active===null||identity(x.active))&&(x.previous===null||identity(x.previous));}
function safeReceipt(defaultRoot:string,chosen:string,verifyProjects=false){
 const selected=dir(chosen);const readyRoot=path.basename(selected).startsWith('Vectrail-restored-')?dir(path.join(selected,'ready')):selected;
 if(readyRoot===defaultRoot||inside(defaultRoot,readyRoot)||inside(readyRoot,defaultRoot)||path.basename(readyRoot)!=='ready'||!path.basename(path.dirname(readyRoot)).startsWith('Vectrail-restored-'))fail('Select a separate completed Vectrail restore folder');
 const dataRoot=dir(path.join(readyRoot,'Data')),meta=fs.lstatSync(dataRoot);
 const bytes=read(path.join(readyRoot,'restore-receipt.json'),2*1024*1024),receipt=JSON.parse(bytes.toString('utf8'));
 if(!isRecord(receipt)||receipt.schemaVersion!==2||receipt.credentials!=='reauthorize'||receipt.historyMode!=='read-only-archive'||receipt.plugins!=='review-before-enable'||receipt.skills!=='review-before-use'||typeof receipt.restoredAt!=='string'||!Number.isFinite(Date.parse(receipt.restoredAt))||!Array.isArray(receipt.projectPaths)||receipt.projectPaths.length>1000||!isRecord(receipt.newIds))fail('Invalid restore receipt');
 for(const p of receipt.projectPaths){if(typeof p!=='string'||path.resolve(p)!==p||!/^Projects[\\/]p\d{4}[\\/]project\.vectrail$/.test(path.relative(readyRoot,p))||!inside(readyRoot,p)||(verifyProjects&&(fs.realpathSync(p)!==p||!fs.lstatSync(p).isFile())))fail('Restore project path is not inside the selected restore');}
 if(new Set(receipt.projectPaths).size!==receipt.projectPaths.length)fail('Duplicate restored project');
 return {identity:{readyRoot,receiptSha256:createHash('sha256').update(bytes).digest('hex'),dev:meta.dev,ino:meta.ino},dataRoot,receipt};
}
const allowedData=/^(?:Config\/(?:settings|shortcuts|ui-preferences)\.json|Templates\/user-templates\.json|RestoredSkills\/[\w.-]+\.md|BackupHistory\/[\w.-]+\.json|PluginRestore\/manifest\.json)$/;
function verifyFreshRestore(dataRoot:string,receipt:Record<string,unknown>){
 let n=0;function walk(root:string,depth=0){if(depth>3)fail('Unexpected restored data nesting');for(const f of fs.readdirSync(root)){if(++n>50000)fail('Restore inventory exceeds activation limit');const p=path.join(root,f),st=fs.lstatSync(p);if(st.isSymbolicLink()||fs.realpathSync(p)!==p)fail('Linked restored data is forbidden');if(st.isDirectory()){if(depth!==0||!['Config','Templates','RestoredSkills','BackupHistory','PluginRestore'].includes(f))fail('Unreviewed runtime data in restore');walk(p,depth+1);}else if(!st.isFile()||!allowedData.test(path.relative(dataRoot,p).split(path.sep).join('/')))fail('Unexpected restored data file');}}
 walk(dataRoot);
 const settings=JSON.parse(read(path.join(dataRoot,'Config','settings.json'),16*1024*1024).toString('utf8'));
 if(!isRecord(settings)||Object.keys(settings).some(k=>!['autoSave','magicAnimated','cloudAi','providerDirectory','pluginsEnabled','recentProjects','workspaceProjects'].includes(k)))fail('Unexpected settings in restore');
 if(JSON.stringify(settings.recentProjects)!==JSON.stringify(receipt.projectPaths)||JSON.stringify(settings.workspaceProjects)!==JSON.stringify(receipt.projectPaths))fail('Restore settings project list differs from receipt');
 const cloud=settings.cloudAi;if(cloud!==undefined&&(!isRecord(cloud)||Object.keys(cloud).some(k=>!['apiKey','asrApiKey','baseUrl','asrBaseUrl','model','asrModel','protocol','authKind','asrProvider'].includes(k))||cloud.apiKey!==''||cloud.asrApiKey!==''))fail('Restored cloud configuration is not reauthorization-only');
 const safeEndpoint=(value:unknown)=>{if(value===undefined)return true;if(typeof value!=='string')return false;try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password&&!u.search&&!u.hash;}catch{return false;}};
 if(isRecord(cloud)&&(!safeEndpoint(cloud.baseUrl)||!safeEndpoint(cloud.asrBaseUrl)))fail('Restored provider endpoint contains credentials or unsupported URL');
 const providers=settings.providerDirectory;
 if(providers!==undefined&&(!isRecord(providers)||Object.keys(providers).some(k=>k!=='profiles')||!Array.isArray(providers.profiles)||providers.profiles.some(p=>!isRecord(p)||p.enabled!==false||!safeEndpoint(p.baseUrl)||Object.keys(p).some(k=>!['id','name','baseUrl','protocol','models','credentialRef','authKind','source','enabled','verification','revision'].includes(k)))))fail('Restored providers must be disabled and require authorization');
 const plugins=settings.pluginsEnabled;
 if(plugins!==undefined&&(!isRecord(plugins)||Object.values(plugins).some(v=>v!==false)))fail('Restored plugins must be disabled');
}
export class ProfilePointerStore{
 readonly defaultRoot:string;readonly file:string;
 constructor(defaultRoot:string){this.defaultRoot=path.resolve(defaultRoot);this.file=path.join(this.defaultRoot,PROFILE_POINTER);}
 read():Pointer|undefined{
  let raw:Buffer;try{raw=read(this.file,64*1024);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return;throw e;}
  const data=JSON.parse(raw.toString('utf8'));if(!pointer(data))fail('Active profile pointer is damaged; original data preserved');return data;
 }
 resolve(ref:Identity|null):string{
  if(ref===null)return this.defaultRoot;
  const actual=safeReceipt(this.defaultRoot,ref.readyRoot);
  if(JSON.stringify(actual.identity)!==JSON.stringify(ref))fail('Active restore receipt or data directory changed; do not select another profile implicitly');
  return actual.dataRoot;
 }
 status():ProfileStatus{const p=this.read();return {mode:p?.active?'restored':'default',dataRoot:this.resolve(p?.active??null),rollbackAvailable:!!p&&(p.active!==null||p.previous!==null)};}
 prepare(chosen:string){const actual=safeReceipt(this.defaultRoot,chosen,true);verifyFreshRestore(actual.dataRoot,actual.receipt);return actual;}
 change(ref:Identity|null,expected:Pointer|undefined){const before=this.read();if(JSON.stringify(before)!==JSON.stringify(expected))fail('Profile pointer changed');this.resolve(ref);fs.mkdirSync(this.defaultRoot,{recursive:true,mode:0o700});dir(this.defaultRoot);writeDurableJson(this.file,{version:1,active:ref,previous:before?.active??null});}
}
// Root identity is pinned within one process. A pointer change never redirects
// an old running editor's settings or project writes before controlled restart.
const processRoots=new Map<string,ProfileStatus>();
export function processProfile(defaultRoot:string,override?:string):ProfileStatus{
 if(override?.trim())return {mode:'isolated',dataRoot:path.resolve(override.trim()),rollbackAvailable:false};
 const key=path.resolve(defaultRoot);let actual=processRoots.get(key);if(!actual){actual=new ProfilePointerStore(key).status();processRoots.set(key,actual);}return {...actual};
}
export interface ProfileSwitchHost{
 /** Synchronous admission lock across Desktop and CLI on fixed default root. */
 acquireExclusive:(proveIdle:()=>boolean)=>()=>void;
 proveIdle:()=>boolean;
 /** Permanently stop new writes, reject all IPC/MCP, settle children/listeners
  * and return reversible unseal only before pointer commit. */
 sealWrites:()=>Promise<()=>void>;
 /** Pointer saved. Keep exclusive until process shutdown; release callback
  * invoked only after all old writers permanently stopped and before exit. */
 restart:(release:()=>void)=>void;
 verificationProgress?:(progress:ProfileVerificationProgress)=>void;
}
export class ProfileActivationService{
 private pending?:{preview:ActivationPreview;expected:Pointer|undefined;ref:Identity|null};private switching=false;private verification?:AbortController;
 constructor(private readonly store:ProfilePointerStore,private readonly host:ProfileSwitchHost,private readonly isolated=false){}
 status(){return this.store.status();}
 prepareActivation(chosen:string):ActivationPreview{
  if(this.isolated||this.switching||this.pending)fail('Profile switch is disabled in isolated or switching process, or another preview is open');
  const expected=this.store.read(),actual=this.store.prepare(chosen);
  if(expected?.active?.readyRoot===actual.identity.readyRoot)fail('Profile already active');
  const p:ActivationPreview={id:randomUUID(),action:'activate',dataRoot:actual.dataRoot,projects:(actual.receipt.projectPaths as unknown[]).length,credentials:'reauthorize',historyMode:'read-only-archive',plugins:'review-before-enable',skills:'review-before-use'};
  this.pending={preview:p,expected,ref:actual.identity};return structuredClone(p);
 }
 prepareRollback():ActivationPreview{
  if(this.isolated||this.switching||this.pending)fail('Profile switch unavailable');
  const expected=this.store.read();if(!expected||(!expected.active&&!expected.previous))fail('No prior profile');
  const p:ActivationPreview={id:randomUUID(),action:'rollback',dataRoot:this.store.resolve(expected.previous),projects:0,credentials:'reauthorize',historyMode:'read-only-archive',plugins:'review-before-enable',skills:'review-before-use'};
  this.pending={preview:p,expected,ref:expected.previous};return structuredClone(p);
 }
 cancelPreview(id:string):boolean{if(this.switching||this.pending?.preview.id!==id)return false;this.pending=undefined;return true;}
 cancelVerification():boolean{if(!this.verification)return false;this.verification.abort();return true;}
 async confirm(id:string,approved:boolean){
  const pending=this.pending;if(!pending||pending.preview.id!==id||this.switching||this.isolated)fail('No matching profile preview');this.pending=undefined;
  if(!approved)return false;
  this.switching=true;let release:(()=>void)|undefined,unseal:(()=>void)|undefined,committed=false;
  try{
   release=this.host.acquireExclusive(this.host.proveIdle);
   if(!this.host.proveIdle())fail('Other work is running');
   unseal=await this.host.sealWrites();
   if(pending.preview.action==='activate'){
    const fresh=this.store.prepare(pending.ref!.readyRoot);
    if(JSON.stringify(fresh.identity)!==JSON.stringify(pending.ref))fail('Restore changed after approval');
    const controller=new AbortController();this.verification=controller;
    try{const {verifyRestoredProfileIntegrity}=await import('../backup/userDataBackup.cjs');const verified=await verifyRestoredProfileIntegrity(fresh.identity.readyRoot,{signal:controller.signal,progress:this.host.verificationProgress});
      if(controller.signal.aborted)return false;
      if(verified.receiptSha256!==pending.ref!.receiptSha256)fail('Restore receipt changed during verification');
    }catch(e){if(controller.signal.aborted)return false;throw e;}finally{this.verification=undefined;}
    const rechecked=this.store.prepare(pending.ref!.readyRoot);if(JSON.stringify(rechecked.identity)!==JSON.stringify(pending.ref))fail('Restore changed during activation verification');
   }
   this.store.change(pending.ref,pending.expected);committed=true;
   // Never unseal or release automatically after commit. Restart host owns
   // final release/close ordering. If restart fails, stay sealed; no old writes.
   this.host.restart(release);return true;
  }finally{if(!committed){try{unseal?.();}finally{release?.();this.switching=false;}}}
 }
}
