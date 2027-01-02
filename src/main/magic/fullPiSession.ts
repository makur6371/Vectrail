import {officialLocalPiRuntimeStatus,resolveOfficialLocalPiRuntime} from './fullPiRuntimeManager';
import {randomUUID} from 'node:crypto';
/** Main-owned optional full SDK scope. Never directly exposed as an IPC
 * argument or a model tool. Only explicitly activated, verified Full may execute internal turns.
 * Packaging of the complete SDK (WASM and license inventory) is separately
 * gated; only a validated, app-owned runtime can enable this path. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {getDurableDataDir} from '../engine/ffmpeg';
import {getFullPiSdkEnabled} from '../settings';
import type {NativeProviderBinding} from '../../shared/providerProfiles';
import {listBuiltinSkills,findBuiltinSkill} from '../../shared/skillsRegistry';
import type {CloudAiConfig} from '../../shared/types';
import {archivedLengthStop} from './fullPiContextGuard';
const sha=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex');
export type FullPiImage={mimeType:'image/png'|'image/jpeg'|'image/webp';data:string};
export type FullPiSessionScope={
 root:string;id:string;providerKey:string;model:string;revision:number;bindingVersion:number;
 vision?:{providerKey:string;model:string;revision:number;bindingVersion:number;verified:true;images?:FullPiImage[];imageGrant?:true;toolImageGrant?:true};
 compactionGrant?:true;
 skills?:{id:string;description:string}[];
};
export type FullPiWorker={node:string;worker:string};
let testingWorker:FullPiWorker|undefined;
/** Test runner only; no production UI, IPC or environment path override. */
export function setFullPiWorkerForTest(value?:FullPiWorker){if(process.env.VITEST!=='true')throw Error('Test-only runtime injection');testingWorker=value;}
export function configuredFullPiScope(role:'home'|'director'|'specialist'|'diagnostic',owner:string,binding:NativeProviderBinding,bindingVersion=0):FullPiSessionScope|undefined{
 if(!getFullPiSdkEnabled())return;
 if(!owner||!binding?.providerId||!binding.model||!Number.isSafeInteger(binding.revision)||binding.revision<1||!Number.isSafeInteger(bindingVersion)||bindingVersion<0)throw Error('Invalid trusted full SDK session scope');
 const root=getDurableDataDir('FullPiSessions');
 return {root,id:role+'-'+sha(owner).slice(0,40),providerKey:'provider-'+sha(binding.providerId).slice(0,32),model:binding.model,revision:binding.revision,bindingVersion,skills:listBuiltinSkills().filter(s=>/^[-A-Za-z0-9_]{1,150}$/.test(s.id)).slice(0,32).map(s=>({id:s.id,description:s.summary.slice(0,500)}))};
}
/** A director's public conversation is durable, but model epochs never share
 * the SDK's raw session archive. Old epoch directories stay untouched. */
export function configuredFullPiDirectorScope(owner:string,binding:NativeProviderBinding,epoch=0,recoveryEpoch=0):FullPiSessionScope|undefined{
 if(!Number.isSafeInteger(epoch)||epoch<0||!Number.isSafeInteger(recoveryEpoch)||recoveryEpoch<0)throw Error('Invalid director scope epoch');
 return configuredFullPiScope('director',owner+(epoch>0?'|epoch:'+epoch:'')+(recoveryEpoch>0?'|recovery:'+recoveryEpoch:''),binding,epoch);
}
/** Trusted main-owned call sites only. Not a renderer/model/tool argument. */
export type FreshDirectorRecoveryAuthorization='direct-user-turn'|'approved-dispatch'|'approved-memory-resume';
function directorScopeDirectory(scope:FullPiSessionScope){
 if(scope.root!==getDurableDataDir('FullPiSessions')||!/^director-[a-f0-9]{40}$/.test(scope.id)||fs.realpathSync(scope.root)!==scope.root||!fs.lstatSync(scope.root).isDirectory())throw Error('Unsafe director recovery root.');
 const dir=path.join(scope.root,scope.id);
 try{const st=fs.lstatSync(dir);if(!st.isDirectory()||st.isSymbolicLink()||fs.realpathSync(dir)!==dir)throw Error('Unsafe director recovery directory.');}
 catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return {dir,exists:false};throw e;}
 return {dir,exists:true};
}
/** Verify only a main-owned interruption marker, never clear, replay or
 * inspect the old SDK transcript. Corrupt/foreign markers remain blocked. */
export function hasInterruptedFullPiDirectorScope(scope:FullPiSessionScope):boolean{
 const {dir,exists}=directorScopeDirectory(scope);if(!exists)return false;
 const file=path.join(dir,'run-intent.json');
 let st:fs.Stats;try{st=fs.lstatSync(file);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return false;throw e;}
 if(!st.isFile()||st.isSymbolicLink()||st.size>65536||fs.realpathSync(file)!==file)throw Error('Unsafe director interruption marker.');
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
 try{
  const opened=fs.fstatSync(fd);if(!opened.isFile()||opened.size>65536||opened.dev!==st.dev||opened.ino!==st.ino)throw Error('Director interruption marker changed.');
  const mark=JSON.parse(fs.readFileSync(fd,'utf8'));
  if(mark?.scopeId!==scope.id||typeof mark.nonce!=='string'||!/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.test(mark.nonce)||!Number.isFinite(mark.openedAt))throw Error('Invalid director interruption marker.');
  return true;
 }finally{fs.closeSync(fd);}
}
/** Explicit compression only reopens the exact settled, same-model SDK
 * archive. No new scope can be created; no prior interruption is cleared. */
export function requireDirectorCompactionArchive(scope:FullPiSessionScope){
 const {dir,exists}=directorScopeDirectory(scope);
 if(!exists||hasInterruptedFullPiDirectorScope(scope))throw Error('无已确认的完整会话可压缩，旧记录保留；请在同一项目新建会话继续。');
 const manifest=path.join(dir,'session-binding.json'),st=fs.lstatSync(manifest);
 if(!st.isFile()||st.isSymbolicLink()||st.size>65536||fs.realpathSync(manifest)!==manifest)throw Error('Unsafe compaction session record.');
 const prior=JSON.parse(fs.readFileSync(manifest,'utf8'));
 if(prior.scopeId!==scope.id||prior.binding?.providerKey!==scope.providerKey||prior.binding?.model!==scope.model||prior.binding?.revision!==scope.revision||prior.binding?.bindingVersion!==scope.bindingVersion||
   typeof prior.file!=='string'||!/^[-a-zA-Z0-9_.:]+\.jsonl$/.test(prior.file)||path.basename(prior.file)!==prior.file)throw Error('会话绑定已变更，不能压缩旧记录。');
 const sessions=path.join(dir,'sessions'),archive=path.join(sessions,prior.file),a=fs.lstatSync(archive);
 if(!a.isFile()||a.isSymbolicLink()||!a.size||a.size>64*1024*1024||fs.realpathSync(sessions)!==sessions||fs.realpathSync(archive)!==archive)throw Error('Unsafe compaction archive.');
}
export function requireUnusedFullPiDirectorScope(scope:FullPiSessionScope){
 if(directorScopeDirectory(scope).exists)throw Error('Fresh director recovery scope already exists; unsafe to reuse.');
}
/** Full SDK resource loader uses approved builtin metadata only. Bodies are
 * read through the host, not a filesystem/CLI tool. User custom skills need
 * separate explicit review/permission before this experimental route. */
export function readFullPiBuiltinSkill(name:string,args:Record<string,unknown>){
 if(name==='list_skills'){
  const category=typeof args.category==='string'?args.category.trim().toLowerCase():'';
  const matches=listBuiltinSkills().filter(s=>!category||s.category===category);
  const skills=matches.slice(0,32).map(s=>({id:s.id,title:s.title,category:s.category,summary:s.summary.slice(0,200),source:'builtin'}));
  while(JSON.stringify(skills).length>12000)skills.pop();
  return [{type:'text' as const,text:JSON.stringify({skills,total:matches.length,truncated:skills.length<matches.length})}];
 }
 if(name!=='get_skill'||typeof args.id!=='string'||!/^[-A-Za-z0-9_]{1,150}$/.test(args.id))throw Error('Choose an approved skill ID.');
 const skill=findBuiltinSkill(args.id);if(!skill)throw Error('Skill not reviewed for full SDK use.');
 if(skill.content.length>12000)throw Error('Skill body exceeds current bounded output; choose a focused skill.');
 return [{type:'text' as const,text:JSON.stringify({...skill,source:'builtin'})}];
}
/** Validation runs only when an opted-in full SDK turn is requested. No
 * startup/background scanning. A missing or modified runtime never falls back. */
export const FULL_PI_REQUIRED='内置 Agent 尚未就绪。请在设置安装并启用已验证的完整版，或明确选择本机外部 Agent。项目和设置仍可访问，不会自动切换引擎。';
/** Advisory discovery for UI and early admission. The actual turn calls
 * resolveFullPiWorker which revalidates the approved Node and SDK inventory. */
export function fullPiRuntimeReady():boolean{
 if(!getFullPiSdkEnabled())return false;
 if(testingWorker)return true; // explicit main-owned fixture injection, not an env fallback
 try{const status=officialLocalPiRuntimeStatus();return !!status&&status.selected==='full-sdk'&&status.platformVerified&&status.activationAllowed&&!!status.activeVersion&&!status.runtimeIntegrityFailed&&!status.busy;}catch{return false;}
}
export function requireFullPiRuntime():void{if(!fullPiRuntimeReady())throw Error(FULL_PI_REQUIRED);}
export function configuredFullPiDiagnosticScope(binding:NativeProviderBinding):FullPiSessionScope|undefined{
 if(!fullPiRuntimeReady())return;
 const scope=configuredFullPiScope('diagnostic',randomUUID(),binding);return scope?{...scope,skills:[]}:undefined;
}
export function resolveFullPiWorker():FullPiWorker|undefined{
 if(!getFullPiSdkEnabled())return;
 if(testingWorker)return testingWorker;
 // The packaged SDK directory and PATH are never alternate fallbacks.
 try{return resolveOfficialLocalPiRuntime();}catch{return;}
}
/** Explicit validation with no cache, shared by packaging checks and tests. */
export function validateFullPiRuntimeDirectory(dir:string):string|undefined{
 try{
  if(fs.realpathSync(dir)!==dir||!fs.lstatSync(dir).isDirectory())return;
  const manifestPath=path.join(dir,'runtime.json'),metaStat=fs.lstatSync(manifestPath);if(!metaStat.isFile()||metaStat.isSymbolicLink()||metaStat.size>4*1024*1024)return;
  const raw=fs.readFileSync(manifestPath);
  const meta=JSON.parse(raw.toString('utf8'));
  if(meta.sdkVersion!=='1.12.0'||meta.platform!==process.platform||meta.arch!==process.arch||!Array.isArray(meta.files)||meta.files.length>22000)return;
  const expected=new Map<string,string>();for(const row of meta.files){
   if(!row||typeof row.path!=='string'||row.path.length>500||row.path.startsWith('/')||row.path.includes('\\')||row.path.split('/').some((p:string)=>!p||p==='.'||p==='..')||!/^([a-f0-9]{64})$/.test(String(row.sha256))||expected.has(row.path))return;
   expected.set(row.path,row.sha256);
  }
  for(const name of ['full-session-worker.mjs','package-lock.json','THIRD_PARTY_NOTICES.txt'])if(!expected.has(name))return;
  let bytes=0,count=0;const walk=(folder:string)=>{
    for(const name of fs.readdirSync(folder)){const fp=path.join(folder,name),relative=path.relative(dir,fp).split(path.sep).join('/');if(relative==='runtime.json')continue;
     const st=fs.lstatSync(fp);if(st.isSymbolicLink())throw Error('Unsafe runtime link');
     if(st.isDirectory()){walk(fp);continue;}
     if(!st.isFile()||++count>expected.size||(bytes+=st.size)>350*1024*1024||expected.get(relative)!==sha(fs.readFileSync(fp)))throw Error('Runtime file failed integrity check');
    }
  };walk(dir);if(count!==expected.size)return;
  return path.join(dir,'full-session-worker.mjs');
 }catch{return;}
}
export function fullPiInput(scope:FullPiSessionScope,config:CloudAiConfig){
 if(scope.root!==getDurableDataDir('FullPiSessions')||!/^[-A-Za-z0-9_]{1,150}$/.test(scope.id))throw Error('Full SDK scope not in current durable profile');
 if(scope.model!==config.model)throw Error('Full SDK model changed from user-approved binding');
 const vision=scope.vision?.providerKey===scope.providerKey&&scope.vision.model===scope.model&&scope.vision.revision===scope.revision&&scope.vision.bindingVersion===scope.bindingVersion&&scope.vision.verified===true?scope.vision:undefined;
 const file=path.join(scope.root,scope.id,'session-binding.json');
 let expectedPreviousBinding:unknown;
 try{
  const st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size>65536)throw Error('Unsafe full SDK binding record');
  const prior=JSON.parse(fs.readFileSync(file,'utf8'));
  if(prior.scopeId!==scope.id||!prior.binding||!Number.isSafeInteger(prior.binding.bindingVersion))throw Error('Invalid full SDK binding record');
  // Only the main-owned canonical home binding supplies a newer accepted
  // version. Multiple idle rebinds since the last SDK turn are supported.
  if(scope.bindingVersion>prior.binding.bindingVersion)expectedPreviousBinding=prior.binding;
  else if(!scope.compactionGrant&&prior.binding.providerKey===scope.providerKey&&prior.binding.model===scope.model&&prior.binding.revision===scope.revision&&prior.binding.bindingVersion===scope.bindingVersion){
   const evidence=archivedLengthStop(path.dirname(file),prior,scope,config.modelCapability);
   if(evidence)throw Error('上次本会话已收到模型长度限制，供应商报告输入约 '+evidence.inputTokens+' tokens，已达到本地窗口 '+evidence.contextWindow+'（'+(evidence.contextKnown?'已配置，非实时容量保证':'未知容量，保守默认')+'）。为避免重复消耗额度，未发送本次请求。请保留旧会话，明确新建导演会话或使用已核实更大上下文模型；如有明确历史压缩入口，可另行授权。');
  }
 }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
 return {scope:{root:scope.root,id:scope.id},providerKey:scope.providerKey,revision:scope.revision,bindingVersion:scope.bindingVersion,imageCapability:vision?'verified':'unknown',images:vision?.images,imageGrant:vision?.imageGrant===true,toolImageGrant:vision?.toolImageGrant===true,expectedPreviousBinding,action:scope.compactionGrant?'compact':'turn',compactionGrant:scope.compactionGrant===true};
}
