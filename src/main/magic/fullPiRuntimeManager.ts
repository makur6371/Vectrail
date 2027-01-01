import fs from 'node:fs';import path from 'node:path';import {createHash,randomUUID} from 'node:crypto';
import {currentFullPiLocalApproval} from '../../shared/fullPiReleaseApproval';
import {loadOfficialRuntimePlan,type RuntimePlanBundle} from './fullPiRuntimePlan';import {extractPinnedNpmBootstrap,verifyPinnedNpmDirectory} from './npmBootstrap';
import {prepareOfficialLocalRuntime,NpmOfflineProcessError,LocalInstallDeclinedError,activateLocalRuntime,rollbackLocalRuntime,deactivateLocalRuntime,removeInactiveLocalRuntime,resolveActiveLocalRuntime,readLocalRuntimePointer,downloadOfficialTarball,copyVerifiedOfficialTarball,type OfficialTarball,type OfficialRegistryTransport,type LocalRuntimeReceipt,type ActivationHost} from './fullPiLocalInstall';
import {proveLocalFullPiHandshake} from './fullPiRuntimeHealth';import {makePinnedWebTransport} from './publicWeb';
import type {FullPiInstallPhase,FullPiRuntimeStatus,FullPiNpmDiagnostic,FullPiInventoryDiagnostic} from '../../shared/fullPiRuntimeTypes';
export type RuntimeReleasePolicy={downloadAllowed:boolean;activationAllowed:boolean;reason:string};
export interface RuntimeManagerHost{
 // App-owned per-profile root and bundled Node only. Never renderer paths.
 runtimeRoot:()=>string;planDirectory:()=>string;bundledNode:()=>string|undefined;
 getSelected:()=> 'minimal'|'full-sdk';setSelected:(v:'minimal'|'full-sdk')=>void;
 isAgentIdle:()=>boolean;isProfileCurrent:()=>boolean;
 /** Read-only readiness refresh for the model picker after a real transition. */
 onAvailabilityChange?:()=>void;
 // Actual dataWriteLease.enter admission for staging; actual global exclusive
 // proof for activate/rollback. Host prevents desktop quit while admission held.
 beginInstall:()=>()=>void;acquireExclusive:()=>Promise<()=>void>;
 policy:()=>RuntimeReleasePolicy;
 approveInstall:(details:{offline:boolean;downloadBytes:number;installedBytes:number;minimumFreeBytes:number;registry:string;activateAfterValidation:boolean})=>Promise<boolean>;
 selectOfflineDirectory?:()=>Promise<string|undefined>;
 approveAction:(action:'activate'|'rollback'|'minimal'|'remove-candidate')=>Promise<boolean>;
 // Default actual public pinned TLS transport. Injection only by trusted test host.
 transport?:OfficialRegistryTransport;
}
const canonicalPath=(p:string)=>process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p);const safeReceipt=(x:unknown):x is LocalRuntimeReceipt=>!!x&&typeof x==='object'&&'id'in x&&typeof x.id==='string'&&/^pi-1_12_0-[a-f0-9-]{36}$/.test(x.id)&&'origin'in x&&x.origin==='official-user-approved-local'&&'manifestSha256'in x&&typeof x.manifestSha256==='string'&&/^[a-f0-9]{64}$/.test(x.manifestSha256);
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');const nodeHash=(p:string)=>{const s=fs.lstatSync(p);if(!s.isFile()||s.isSymbolicLink()||s.size>250*1024*1024)throw Error('Untrusted bundled Node');return sha(fs.readFileSync(p));};
const rootReal=(r:string)=>fs.existsSync(r)&&fs.lstatSync(r).isDirectory()&&!fs.lstatSync(r).isSymbolicLink()&&canonicalPath(fs.realpathSync(r))===canonicalPath(r);
function atom(dst:string,v:unknown){const tmp=dst+'.'+randomUUID()+'.tmp';try{const fd=fs.openSync(tmp,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(v)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(tmp,dst);if(process.platform!=='win32'){const dir=fs.openSync(path.dirname(dst),'r');try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}}}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}}
function safeMessage(e:unknown,cancelled=false){const m=e instanceof Error?e.message:'';if(cancelled)return '安装已取消，当前引擎和会话未被修改。';if(e instanceof NpmOfflineProcessError){const d=e.diagnostic,step=d.stage==='ci'?'离线依赖安装':'离线缓存校验 '+(d.batch??0)+'/'+(d.batches??0),why=d.state==='idle-timeout'||d.state==='deadline'?'等待安装进程超时':d.state==='spawn-failed'?'无法启动安装进程':'安装进程失败';return step+'：'+why+'（'+Math.round(d.elapsedMs/1000)+'秒'+(d.errorCode?'，'+d.errorCode:'')+(d.exitCode!==undefined?'，退出码 '+d.exitCode:'')+'）。原引擎和会话保留。';}if(/space/i.test(m))return '磁盘可用空间不足，未激活新引擎。';if(/integrity|inventory|manifest|SRI|checksum|untrusted/i.test(m))return '官方文件完整性或运行时校验未通过，保留原引擎。';if(/offline|tarball|registry|timed out|network|DNS|ENOTFOUND|EAI_AGAIN/i.test(m))return '下载或离线依赖安装未完成，请检查官方源连通性/离线文件。当前引擎不变。';if(/busy|active|idle/i.test(m))return '请先完成或停止正在运行的Agent任务，再切换。';return '完整版引擎操作失败，原引擎及会话保留。';}
/** Production policy is intentionally fail-closed: Linux x64 has independent
 * POC evidence; actual release/legal clearance and Windows/Mac package gates
 * are not yet complete. The user cannot grant this gate by an IPC flag. */
export function fullPiRuntimeReleasePolicy():RuntimeReleasePolicy{const a=currentFullPiLocalApproval();return a?{downloadAllowed:true,activationAllowed:true,reason:''}:{downloadAllowed:false,activationAllowed:false,reason:'此平台的完整版官方本地安装验收与许可审批尚未完成。可使用已配置的本机外部 Agent；项目和设置仍可访问。'};}
export class FullPiRuntimeManager{
 private phase:FullPiInstallPhase='idle';private message='';private npmDiagnostic:FullPiNpmDiagnostic|undefined;private inventoryDiagnostic:FullPiInventoryDiagnostic|undefined;private done=0;private total=0;private candidate:LocalRuntimeReceipt|undefined;private job:AbortController|undefined;private completion:Promise<void>|undefined;private loaded:RuntimePlanBundle|undefined;private checkedNode:{key:string;matches:boolean}|undefined;private switching=false;private uncertainSwitch=false;private runtimeIntegrityFailed=false;
 constructor(private readonly host:RuntimeManagerHost){}
 private notifyAvailability(){try{this.host.onAvailabilityChange?.();}catch{/* UI refresh cannot change the runtime transaction */}}
 private markRuntimeIntegrityFailure(failed:boolean){if(this.runtimeIntegrityFailed===failed)return;this.runtimeIntegrityFailed=failed;this.notifyAvailability();}
 private plan(){return this.loaded??=loadOfficialRuntimePlan(this.host.planDirectory());}
 private trustedNode(force=false){const node=this.host.bundledNode(),plan=this.plan();if(!node||!path.isAbsolute(node))return false;const st=fs.lstatSync(node);if(!st.isFile()||st.isSymbolicLink()||st.size>250*1024*1024)return false;const key=JSON.stringify([node,st.size,st.mtimeMs,st.ctimeMs,st.ino,st.dev,plan.nodeSha256]);if(!force&&this.checkedNode?.key===key)return this.checkedNode.matches;const matches=nodeHash(node)===plan.nodeSha256;this.checkedNode={key,matches};return matches;}
 private root(create=false){const r=path.resolve(this.host.runtimeRoot());if(create&&!fs.existsSync(r))fs.mkdirSync(r,{recursive:true});if(create&&!rootReal(r))throw Error('Untrusted app runtime root');return r;}
 private candidateFile(){return path.join(this.root(),'candidate.json');}
 private readCandidate(){if(this.candidate)return this.candidate;try{const p=this.candidateFile(),s=fs.lstatSync(p);if(!s.isFile()||s.isSymbolicLink()||s.size>65536)return;const v=JSON.parse(fs.readFileSync(p,'utf8'));if(safeReceipt(v))return this.candidate=v;}catch{}return undefined;}
 private pointer(){const r=this.root();return rootReal(r)?readLocalRuntimePointer(r):{current:null,previous:null};}
 private hasRecordedRuntime(r:LocalRuntimeReceipt|undefined|null,active=false){if(!r||!safeReceipt(r))return false;try{const dir=path.join(this.root(),'versions',r.id),runtime=path.join(dir,'runtime');if(!rootReal(dir)||!rootReal(runtime))return false;const stored=path.join(dir,'receipt.json'),st=fs.lstatSync(stored);if(!st.isFile()||st.isSymbolicLink()||st.size>65536||JSON.stringify(JSON.parse(fs.readFileSync(stored,'utf8')))!==JSON.stringify(r))return false;for(const n of ['full-session-worker.mjs',...(active?['runtime.json']:[])]){const f=fs.lstatSync(path.join(runtime,n));if(!f.isFile()||f.isSymbolicLink())return false;}return true;}catch{return false;}}
 private pointerSnapshot(){try{return JSON.stringify(this.pointer());}catch{return 'unreadable';}}
 private switchRecovery(){return this.uncertainSwitch||fs.existsSync(path.join(this.root(),'switch-recovery.json'));}
 private markSwitchRecovery(){this.uncertainSwitch=true;try{atom(path.join(this.root(),'switch-recovery.json'),{state:'unverified-runtime-switch',at:new Date().toISOString()});}catch{}}
 status():FullPiRuntimeStatus{
  const policy=this.host.policy();let platformVerified=false,available=false,reason=policy.reason,candidateAvailable=false,activeVersion:string|undefined,previousVersion:string|undefined,canRemove=false;let selected:'minimal'|'full-sdk'|'unknown'='unknown';try{selected=this.host.getSelected();}catch{reason='当前设置不可读，不能自动修改引擎选择。';}
  try{this.plan();platformVerified=(policy.downloadAllowed||policy.activationAllowed)&&this.trustedNode();if((policy.downloadAllowed||policy.activationAllowed)&&!platformVerified)reason='当前包内的 Node 未通过已批准目标完整性校验。';const p=this.pointer();activeVersion=this.hasRecordedRuntime(p.current,true)?p.current?.sdkVersion:undefined;previousVersion=this.hasRecordedRuntime(p.previous,true)?p.previous?.sdkVersion:undefined;const candidate=this.readCandidate();candidateAvailable=this.hasRecordedRuntime(candidate);canRemove=candidateAvailable&&candidate?.id!==p.current?.id&&candidate?.id!==p.previous?.id;available=selected!=='unknown'&&!this.switchRecovery();if(selected==='full-sdk'&&!activeVersion)reason='当前完整版记录不完整，请重新验证或停用内置 Agent；不会自动使用其它引擎。';if(this.runtimeIntegrityFailed&&selected==='full-sdk')reason='完整版最近一次实际完整性校验失败。请重新安装、启用已验证候选或恢复保留版本；不会自动切换。';if(this.switchRecovery())reason='上次引擎切换回退未能确认，请先处理恢复或明确停用内置 Agent。';}catch{if(!reason)reason='此平台缺少可信完整版安装计划。';}
  const busy=!!this.job||this.switching, idle=this.host.isAgentIdle(),downloadAllowed=platformVerified&&available&&policy.downloadAllowed,activationAllowed=platformVerified&&available&&policy.activationAllowed;
  return {selected,platform:process.platform,arch:process.arch,sdkVersion:'1.12.0',phase:this.phase==='idle'&&selected==='full-sdk'&&activeVersion?'active':this.phase,busy,platformVerified,downloadAllowed,activationAllowed,runtimeIntegrityFailed:this.runtimeIntegrityFailed,reason,message:this.message,downloadBytes:this.loaded?.downloadBytes??29967069,installedBytes:this.loaded?.installedBytes??125069923,minimumFreeBytes:this.loaded?.minFreeBytes??615501416,done:this.done,total:this.total,npmDiagnostic:this.npmDiagnostic,inventoryDiagnostic:this.inventoryDiagnostic,candidateAvailable,activeVersion,previousVersion,canDownload:downloadAllowed&&!busy&&idle,canInstallOffline:downloadAllowed&&!busy&&idle&&!!this.host.selectOfflineDirectory,canActivate:activationAllowed&&!busy&&idle&&candidateAvailable,canRollback:activationAllowed&&!busy&&idle&&!!previousVersion,canDeactivate:!busy&&idle&&(selected==='full-sdk'||this.switchRecovery()),canCancel:!!this.job&&this.phase!=='cancelling'&&this.phase!=='activating',canRemoveCandidate:!busy&&idle&&canRemove};
 }
 start(offline=false){const s=this.status();if(this.job||offline&&!s.canInstallOffline||!offline&&!s.canDownload)throw Error('Optional full runtime installation unavailable or busy');this.job=new AbortController();this.phase='awaiting-approval';this.message='等待明确安装确认。';this.done=0;this.total=0;this.npmDiagnostic=undefined;this.inventoryDiagnostic=undefined;this.completion=this.run(offline,this.job).catch(()=>{});this.notifyAvailability();return this.status();}
 wait(){return this.completion??Promise.resolve();}
 cancel(){if(this.job&&this.phase!=='activating'){this.phase='cancelling';this.message='正在停止本次安装，保留原引擎。';this.job.abort(Error('User cancelled'));}return this.status();}
 private async run(offline:boolean,controller:AbortController){let release:undefined|(()=>void),scratch:string|undefined;try{
  const initialSelected=this.host.getSelected(),initialPointer=this.pointerSnapshot();const plan=this.plan(),root=this.root(true),node=this.host.bundledNode();if(!node||!path.isAbsolute(node)||nodeHash(node)!==plan.nodeSha256)throw Error('Trusted bundled Node unavailable');const disk=fs.statfsSync(root);if(Number(disk.bavail)*Number(disk.bsize)<plan.minFreeBytes)throw Error('Insufficient disk space');
  const guard=()=>{controller.signal.throwIfAborted();if(!this.host.isProfileCurrent()||!this.host.policy().downloadAllowed)throw Error('Installation scope changed or permission revoked');};guard();release=this.host.beginInstall();
  const accepted=await this.host.approveInstall({offline,downloadBytes:plan.downloadBytes,installedBytes:plan.installedBytes,minimumFreeBytes:plan.minFreeBytes,registry:'registry.npmjs.org',activateAfterValidation:true});guard();if(!accepted)throw new LocalInstallDeclinedError();
  let source:string|undefined;if(offline){source=await this.host.selectOfflineDirectory?.();guard();if(!source||!rootReal(source))throw Error('Offline package directory not selected');}
  scratch=fs.mkdtempSync(path.join(root,'.npm-bootstrap-'));const transport=this.host.transport??makePinnedWebTransport();
  const fetch=async(t:OfficialTarball,target:string,signal:AbortSignal)=>{guard();if(offline){const file=path.join(source!,createHash('sha256').update(t.url).digest('hex')+'.tgz');copyVerifiedOfficialTarball(t,file,target);}else await downloadOfficialTarball(t,target,signal,transport);guard();};
  this.phase='downloading-npm';this.done=0;this.total=1;this.message='获取固定官方 npm 引导文件。';const tar=path.join(scratch,'npm.tgz');await fetch(plan.npmTarball,tar,controller.signal);this.done=1;
  this.phase='bootstrapping-npm';this.message='正在校验官方 npm 工具。';const npmDir=path.join(scratch,'npm'),npmCli=extractPinnedNpmBootstrap(fs.readFileSync(tar),npmDir,plan.npmExpected);guard();const nodeOriginal=plan.nodeSha256;
  // Node hash checked before approval and every toolchain use; npm tree is
  // pinned and revalidated. No system npm, user config or process env creds.
  const manager={node,npmCli,verifyTrustedToolchain:()=>nodeHash(node)===nodeOriginal&&verifyPinnedNpmDirectory(npmDir,plan.npmExpected)};
  this.candidate=await prepareOfficialLocalRuntime({root,plan:plan.plan,manager,offline,approve:async()=>{guard();return accepted;},signal:controller.signal,isCurrent:()=>this.host.isProfileCurrent()&&this.host.policy().downloadAllowed,fetchTarball:fetch,
   npmDiagnostic:d=>{this.npmDiagnostic=d;},inventoryDiagnostic:d=>{this.inventoryDiagnostic=d;},selfTest:async(runtime,signal)=>{this.phase='self-test';this.message='正在验证真实完整 SDK 会话及重启握手（本地合成，无模型费用）。';return proveLocalFullPiHandshake(runtime,node,signal);},progress:p=>{this.phase=p.phase==='downloading'?'downloading-sdk':p.phase;this.done=p.done;this.total=p.total;this.message=p.phase==='downloading'?'下载并验证固定 SDK 依赖。':p.phase==='offline-install'?'正在隔离环境中离线安装，禁用生命周期脚本。':p.phase==='verifying'?'逐文件校验完整性。':'正在验证真实 SDK 握手。';}});
  guard();atom(this.candidateFile(),this.candidate);this.phase='ready';this.message='完整版已通过本地验证；尚未切换引擎。';release();release=undefined;
  if(this.host.policy().activationAllowed&&this.host.isAgentIdle()&&!controller.signal.aborted&&initialSelected===this.host.getSelected()&&initialPointer===this.pointerSnapshot()){this.phase='activating';try{await this.switchTo('activate',true);this.phase='active';this.message='已启用完整版；原会话资料保留。';}catch{if(this.switchRecovery()){this.phase='failed';this.message='引擎切换回退未确认，请明确停用内置 Agent 或恢复。';}else{this.phase='ready';this.message='完整版已验证，待当前任务空闲并明确启用；原引擎不变。';}}}
 }catch(e){const cancelled=controller.signal.aborted||e instanceof LocalInstallDeclinedError;this.phase=cancelled?'cancelled':'failed';if(e instanceof NpmOfflineProcessError)this.npmDiagnostic=e.diagnostic;this.message=safeMessage(e,cancelled);}finally{try{if(scratch)fs.rmSync(scratch,{recursive:true,force:true});}finally{release?.();this.job=undefined;this.notifyAvailability();}}}
 private activationHost():ActivationHost{const e=this.plan().plan.expected;return {policyAllowsOfficialLocal:()=>this.host.policy().activationAllowed&&this.host.isProfileCurrent(),isIdle:()=>this.host.isAgentIdle(),lookupExpected:(h:string)=>{const sorted={...e,files:[...e.files].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)};return sha(Buffer.from(JSON.stringify(sorted)))===h?e:undefined;},exclusive:fn=>fn()};}
 private async switchTo(action:'activate'|'rollback'|'minimal'|'remove-candidate',approved=false){if(this.switching)throw Error('Runtime switching already active');this.switching=true;let release:undefined|(()=>void);try{const initialSelected=this.host.getSelected(),initialPointer=this.pointerSnapshot(),initialCandidate=this.readCandidate()?.id;if(!approved&&!await this.host.approveAction(action))return this.status();if(!this.host.isProfileCurrent()||!this.host.isAgentIdle())throw Error('Agent busy or profile changed');if((action==='activate'||action==='rollback')&&(!this.host.policy().activationAllowed||!this.trustedNode(true)))throw Error('Local SDK activation policy is not cleared');release=await this.host.acquireExclusive();
  if(!this.host.isAgentIdle()||!this.host.isProfileCurrent()||((action==='activate'||action==='rollback')&&!this.trustedNode(true))||this.host.getSelected()!==initialSelected||this.pointerSnapshot()!==initialPointer||this.readCandidate()?.id!==initialCandidate)throw Error('Runtime selection became stale or Agent busy');const root=this.root(),host=action==='minimal'?{policyAllowsOfficialLocal:()=>false,isIdle:()=>this.host.isAgentIdle(),lookupExpected:()=>undefined,exclusive:<T>(fn:()=>T)=>fn()}:this.activationHost(),previous=action==='minimal'&&initialPointer==='unreadable'?{current:null,previous:null}:this.pointer(),original=this.host.getSelected();
  if((action==='activate'||action==='rollback')&&this.switchRecovery())throw Error('Runtime switch recovery is pending');
  if(action==='activate'||action==='rollback'){const rec=action==='activate'?this.readCandidate():previous.previous;if(!rec)throw Error('No verified local runtime candidate');if(action==='activate')activateLocalRuntime(root,rec,host);else rollbackLocalRuntime(root,host);try{if(original!=='full-sdk')this.host.setSelected('full-sdk');}catch(e){try{if(previous.current&&previous.current.id!==rec.id)rollbackLocalRuntime(root,host);else if(!previous.current)deactivateLocalRuntime(root,host);if(this.host.getSelected()!==original)this.host.setSelected(original);}catch{this.markSwitchRecovery();}throw e;}this.runtimeIntegrityFailed=false;this.phase='active';this.message='已启用完整版。';}
  else if(action==='minimal'){this.host.setSelected('minimal');if(initialPointer==='unreadable'){this.markSwitchRecovery();this.phase='idle';this.message='已停用内置 Agent。完整版指针不可读，未改原记录，请人工恢复。';return this.status();}if(rootReal(root)){deactivateLocalRuntime(root,host);const marker=path.join(root,'switch-recovery.json');if(fs.existsSync(marker))fs.unlinkSync(marker);this.uncertainSwitch=false;}this.runtimeIntegrityFailed=false;this.phase='idle';this.message='已停用内置 Agent，完整版文件和会话保留。';}
  else{const rec=this.readCandidate();if(!rec)throw Error('No candidate runtime');removeInactiveLocalRuntime(root,rec.id,host);this.candidate=undefined;const file=this.candidateFile();if(fs.existsSync(file))fs.unlinkSync(file);this.phase='idle';this.message='已移除未启用的候选引擎，会话保留。';}
  return this.status();
 }finally{release?.();this.switching=false;this.notifyAvailability();}}
 async activate(){if(!this.status().canActivate)throw Error('Full runtime candidate cannot activate');return this.switchTo('activate');}
 async rollback(){if(!this.status().canRollback)throw Error('Full runtime rollback unavailable');return this.switchTo('rollback');}
 async minimal(){if(!this.status().canDeactivate)throw Error('Runtime cannot switch while Agent busy');return this.switchTo('minimal');}
 async removeCandidate(){if(!this.status().canRemoveCandidate)throw Error('Candidate cannot be removed');return this.switchTo('remove-candidate');}
 resolveRuntime():{node:string;worker:string}|undefined{
  if(this.host.getSelected()!=='full-sdk')return undefined;
  if(this.switchRecovery())throw Error('Unverified runtime switch; explicitly restore or disable the internal Agent');
  const node=this.host.bundledNode();
  if(!this.host.policy().activationAllowed)throw Error('Official local runtime is not approved for this actual application package');
  try{
   if(!node||!this.trustedNode(true)||this.host.bundledNode()!==node)throw Error('Official local runtime Node integrity could not be confirmed');
   const worker=resolveActiveLocalRuntime(this.root(),this.activationHost());
   this.markRuntimeIntegrityFailure(!worker);return worker?{node,worker}:undefined;
  }catch(e){this.markRuntimeIntegrityFailure(true);throw e;}
 }
 resolveWorker(){return this.resolveRuntime()?.worker;}
}
let installedManager:FullPiRuntimeManager|undefined;
/** Main-only registration after real app profile and writer lease exist. */
export function setOfficialLocalPiRuntimeManager(manager:FullPiRuntimeManager){installedManager=manager;}
export function hasOfficialLocalPiRuntimeManager(){return !!installedManager;}
export function resolveOfficialLocalPiWorker(){return installedManager?.resolveWorker();}
export function resolveOfficialLocalPiRuntime(){return installedManager?.resolveRuntime();}
export function officialLocalPiRuntimeStatus(){return installedManager?.status();}
