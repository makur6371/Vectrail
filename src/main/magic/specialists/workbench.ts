import {requireExternalBinding,sameExternalBinding,type ExternalWorkbenchRuntime,type ExternalWorkbenchBinding} from '../externalWorkbenchRuntime';
import {assertExistingProjectSaveProof,type ExistingProjectSaveProof} from '../../state';
import {providerModelOptionId} from '../../../shared/providerProfiles';
/** Main-owned selectable specialist workbench. Existing project service, Pi worker
 * and single draft writer; durable history is not executable authority. */
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import type {ProjectStore} from '../../state';
import type {ProjectWorkspaceService} from '../../projectWorkspace';
import type {AgentSessionManager} from '../agentSessionManager';
import type {NativeProviderBinding} from '../../../shared/providerProfiles';
import type {Project} from '../../../shared/types';
import {captureSpecialistParent} from '../../../shared/workbenchHandoff';
import {bindNativeProvider} from '../../providerProfiles';
import {ROLE_SKILLS,captureSpecialistSnapshot,projectSignature,type SpecialistRole} from './roles';
import {SpecialistCoordinator,type SpecialistAttempt,type SpecialistEvent} from './coordinator';
import {SpecialistDirector,type DirectorPlan,type DirectorEvent} from './director';
export interface SpecialistRequest {workspaceId:string;revision:string;model:string;directorSessionId?:string;roles:SpecialistRole[];clipIds:string[];assetIds:string[];visualBrief:string;userBrief?:string;maxParallel:number;maxTasks:number;previousGroupId?:string}
export type GroupStatus='running'|'review'|'proposed-only'|'blocked'|'cancelled'|'interrupted'|'committing'|'committed'|'save-required'|'failed';
export interface GroupRecord {runtime?:'external';origin?:'director-consult'|'manual';groupId:string;workspaceId:string;revision:string;request:SpecialistRequest;binding:NativeProviderBinding;status:GroupStatus;attempts:SpecialistAttempt[];plan?:DirectorPlan;updatedAt:number;savedRevision?:string}
export type GroupEvent={type:'attempt';event:SpecialistEvent}|{type:'timeline';groupId:string;event:DirectorEvent}|{type:'group';record:GroupRecord};
export interface SpecialistHost {isIdle():boolean;acquire():()=>void;approve(request:Readonly<SpecialistRequest>,binding:Readonly<NativeProviderBinding>,consultation?:{signal:AbortSignal}):Promise<boolean>}
const states=new Set<GroupStatus>(['running','review','proposed-only','blocked','cancelled','interrupted','committing','committed','save-required','failed']);
const validId=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=200;
function validate(input:SpecialistRequest):SpecialistRequest{
 if(!input||!validId(input.workspaceId)||!validId(input.revision)||!validId(input.model)||(input.directorSessionId!==undefined&&!validId(input.directorSessionId))||!Array.isArray(input.roles)||!input.roles.length||input.roles.length>4||new Set(input.roles).size!==input.roles.length||input.roles.some(r=>!Object.prototype.hasOwnProperty.call(ROLE_SKILLS,r))||
 !Number.isInteger(input.maxTasks)||input.maxTasks!==input.roles.length||!Number.isInteger(input.maxParallel)||input.maxParallel<1||input.maxParallel>2||
 !Array.isArray(input.clipIds)||!Array.isArray(input.assetIds)||[input.clipIds,input.assetIds].some(xs=>xs.length>100||xs.some(x=>!validId(x))||new Set(xs).size!==xs.length)||
 typeof input.visualBrief!=='string'||input.visualBrief.length>1500||(input.userBrief!==undefined&&(typeof input.userBrief!=='string'||input.userBrief.length>1500||/[\p{Cc}\p{Cf}]/u.test(input.userBrief)))||(input.previousGroupId!==undefined&&!validId(input.previousGroupId)))throw Error('Invalid specialist scope');
 return {workspaceId:input.workspaceId,revision:input.revision,model:input.model,...(input.directorSessionId?{directorSessionId:input.directorSessionId}:{}),roles:[...input.roles],clipIds:[...input.clipIds],assetIds:[...input.assetIds],visualBrief:input.visualBrief,...(input.userBrief!==undefined?{userBrief:input.userBrief}:{}),maxParallel:input.maxParallel,maxTasks:input.maxTasks,...(input.previousGroupId?{previousGroupId:input.previousGroupId}:{})};
}
/** Atomic per-group records. No credentials, raw facts, arbitrary paths, grants
 * or executable runtime objects. A crash in review/commit is interrupted, never
 * replayed. Existing project file remains source of truth for actual mutations. */
class GroupHistory{
 readonly dir:string;
 constructor(directory:string){this.dir=path.resolve(directory);fs.mkdirSync(this.dir,{recursive:true,mode:0o700});if(fs.realpathSync(this.dir)!==this.dir)throw Error('Unsafe specialist history directory');}
 private file(id:string){if(!/^[0-9a-f-]{36}$/.test(id))throw Error('Invalid group ID');return path.join(this.dir,id+'.json');}
 save(r:GroupRecord){const fp=this.file(r.groupId),tmp=fp+'.'+randomUUID()+'.tmp',data=JSON.stringify(r);if(Buffer.byteLength(data)>1024*1024)throw Error('Specialist history exceeds bound');
  try{if(fs.existsSync(fp)&&!fs.lstatSync(fp).isFile())throw Error('Unsafe specialist history target');const fd=fs.openSync(tmp,'wx',0o600);try{fs.writeFileSync(fd,data);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(tmp,fp);}finally{try{fs.unlinkSync(tmp);}catch{}}
 }
 read(id:string):GroupRecord{
  const fp=this.file(id),stat=fs.lstatSync(fp);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>1024*1024)throw Error('Unsafe specialist record');
  const r=JSON.parse(fs.readFileSync(fp,'utf8')) as GroupRecord;
  if(r.groupId!==id||r.workspaceId!==r.request?.workspaceId||r.revision!==r.request?.revision||!states.has(r.status)||!Array.isArray(r.attempts)||r.attempts.length>4)throw Error('Invalid specialist record');
  validate(r.request);return r;
 }
 list(workspaceId:string){const result:GroupRecord[]=[];for(const f of fs.readdirSync(this.dir).filter(f=>/^[0-9a-f-]{36}\.json$/.test(f))){const r=this.read(f.slice(0,-5));if(r.workspaceId===workspaceId)result.push(r);}return result.sort((a,b)=>b.updatedAt-a.updatedAt);}
 recover(){for(const f of fs.readdirSync(this.dir).filter(f=>/^[0-9a-f-]{36}\.json$/.test(f))){const r=this.read(f.slice(0,-5));if(['running','review','committing'].includes(r.status)){r.status='interrupted';r.attempts=r.attempts.map(a=>['queued','running'].includes(a.status)?{...a,status:'cancelled',progress:'Interrupted by restart; no automatic retry'}:a);r.updatedAt=Date.now();this.save(r);}}}
}
export class SpecialistWorkbench {
 private history:GroupHistory;private active?:{record:GroupRecord;coordinator:SpecialistCoordinator;director:SpecialistDirector;release:()=>void;stop:boolean;preview?:Project;saveProof?:ExistingProjectSaveProof;externalBinding?:ExternalWorkbenchBinding};private pending=false;private consultation?:{record:GroupRecord;coordinator:SpecialistCoordinator};
 private listeners=new Set<(e:GroupEvent)=>void>();
 constructor(private store:ProjectStore,private workspaces:ProjectWorkspaceService,private manager:Pick<AgentSessionManager,'hasWorkspaceLock'|'getSession'>&Partial<Pick<AgentSessionManager,'getExternalBinding'>>,private host:SpecialistHost,directory:string,private externalRuntime?:ExternalWorkbenchRuntime){this.history=new GroupHistory(directory);this.history.recover();}
 onEvent(fn:(e:GroupEvent)=>void){this.listeners.add(fn);return()=>this.listeners.delete(fn);}
 private emit(e:GroupEvent){for(const fn of this.listeners)try{fn(structuredClone(e));}catch{}}
 private persist(record:GroupRecord){record.updatedAt=Date.now();this.history.save(record);this.emit({type:'group',record});}
 isBusy(){return this.pending||!!this.active||!!this.consultation;}
 private ensureScope(input:SpecialistRequest){const ref=this.workspaces.resolveProject(input.workspaceId);if(!ref.managed||ref.revision!==input.revision||this.store.project.workspace?.id!==input.workspaceId||this.store.filePath!==ref.canonicalProjectPath||this.store.isDirty||this.store.isDraft||this.manager.hasWorkspaceLock()||!this.host.isIdle())throw Error('Select current clean managed saved workspace; finish other jobs first');return ref;}
 list(workspaceId:string){this.workspaces.resolveProject(workspaceId);return this.history.list(workspaceId);}
 getActive(){const r=this.active?.record??this.consultation?.record;return r?structuredClone(r):undefined;}
 getPreview(groupId:string){return this.active?.record.groupId===groupId&&this.active.record.status==='review'?structuredClone(this.active.preview):undefined;}
 /** Trusted director's in-turn consultation; the director remains the only
  * draft writer. No renderer or model can provide inherited authority. */
 async consult(raw:SpecialistRequest,binding:NativeProviderBinding,signal:AbortSignal,isCurrent:()=>boolean,inherited=false){
  const input=validate(raw);if(this.isBusy()||!input.directorSessionId||input.roles.length>2||input.previousGroupId||signal.aborted)throw Error('Specialist consultation unavailable');
  const initial=this.manager.getSession(input.directorSessionId);if(!initial)throw Error('Director consultation scope unavailable');
  const external=this.externalRuntime?requireExternalBinding(this.externalRuntime):undefined;
  if(external&&(!sameExternalBinding(external,this.manager.getExternalBinding?.(initial.id))||binding.providerId!==external.runtimeId||binding.model!==external.providerModel||binding.revision!==external.configGeneration||!initial.activeRunId))throw Error('External parent binding changed.');
  const parentRun=initial.activeRunId;
  const sameRun=external?(s:typeof initial)=>s.id===initial.id&&s.activeRunId===parentRun&&s.provider===external.runtimeId&&sameExternalBinding(external,this.manager.getExternalBinding?.(s.id))&&sameExternalBinding(external,this.externalRuntime!.activeBinding()):captureSpecialistParent(initial,binding);
  const check=()=>{const ref=this.workspaces.resolveProject(input.workspaceId),s=this.manager.getSession(input.directorSessionId!);
   if(!ref.managed||ref.revision!==input.revision||this.store.filePath!==ref.canonicalProjectPath||this.store.project.workspace?.id!==input.workspaceId||this.store.isDirty||this.store.isDraft||!s||!sameRun(s)||s.status!=='running'||s.projectKey!==ref.canonicalProjectPath||(!external&&(s.provider!=='cloud'||s.nativeBinding?.providerId!==binding.providerId||s.nativeBinding?.model!==binding.model||s.nativeBinding?.revision!==binding.revision))||signal.aborted||!isCurrent())throw Error('Director consultation scope changed');
   if(!external)bindNativeProvider(undefined,binding);return ref;};
  check();captureSpecialistSnapshot(this.store,input);this.pending=true;
  try{
   if((external||!inherited)&&!await this.host.approve(Object.freeze(structuredClone(input)),Object.freeze({...binding}),{signal}))return {status:'not-authorized',attempts:[]};
   check();const snapshot=captureSpecialistSnapshot(this.store,input),current=()=>{try{check();return projectSignature(this.store)===snapshot.projectSignature;}catch{return false;}};
   const coordinator=new SpecialistCoordinator(snapshot,current,90000,this.externalRuntime),record:GroupRecord={...(external?{runtime:'external' as const}:{}),origin:'director-consult',groupId:coordinator.groupId,workspaceId:input.workspaceId,revision:input.revision,request:input,binding,status:'running',attempts:[],updatedAt:Date.now()};
   this.consultation={record,coordinator};this.persist(record);
   const stop=()=>coordinator.stop();signal.addEventListener('abort',stop,{once:true});
   try{
    coordinator.onEvent(event=>{record.attempts=coordinator.list();this.persist(record);this.emit({type:'attempt',event});});
    record.attempts=await coordinator.run(input.roles,{binding,externalBinding:external,roles:input.roles,maxTasks:input.roles.length,maxParallel:Math.min(2,input.roles.length),approvalId:randomUUID()});
    record.status=signal.aborted?'cancelled':!current()?'blocked':record.attempts.some(a=>a.status==='proposed')?'proposed-only':'failed';
    this.persist(record);return {groupId:record.groupId,status:record.status,attempts:record.attempts.map(a=>({role:a.role,sessionId:a.sessionId,attemptId:a.attemptId,status:a.status,artifact:a.artifact}))};
   }catch(e){record.status='failed';this.persist(record);throw e;}finally{signal.removeEventListener('abort',stop);this.consultation=undefined;}
  }finally{this.pending=false;}
 }
 async start(raw:SpecialistRequest){
  const input=validate(raw);if(this.isBusy())throw Error('Specialist workbench busy');
  this.ensureScope(input);
  if(input.previousGroupId){const prior=this.history.read(input.previousGroupId);if(prior.workspaceId!==input.workspaceId||!['interrupted','failed','blocked','cancelled'].includes(prior.status))throw Error('No retryable same-workspace history');}
  const external=this.externalRuntime?requireExternalBinding(this.externalRuntime):undefined;
  if(external&&input.model!==external.providerModel&&input.model!==providerModelOptionId(external.runtimeId,external.providerModel))throw Error('Select exact verified external specialist model.');
  const binding=external?{providerId:external.runtimeId,model:external.providerModel,revision:external.configGeneration}:bindNativeProvider(input.model);
  const assertDirector=()=>{if(!input.directorSessionId)return;const session=this.manager.getSession(input.directorSessionId);
   if(!session||session.projectKey!==this.store.filePath||session.status!=='idle'||session.draft.status==='previewing')throw Error('Select an idle director session in the current project');
   if(external&&!sameExternalBinding(external,this.manager.getExternalBinding?.(session.id)))throw Error('External director and specialists must have the same exact binding.');
   if(!external&&session.provider==='cloud'&&(!session.nativeBinding||session.nativeBinding.providerId!==binding.providerId||session.nativeBinding.model!==binding.model||session.nativeBinding.revision!==binding.revision))throw Error('Native director and specialist provider binding differ');
  };
  assertDirector();
  this.pending=true;let active:typeof this.active;
  try{
   if(!await this.host.approve(Object.freeze(structuredClone(input)),Object.freeze({...binding})))return undefined;
   const ref=this.ensureScope(input);assertDirector();if(external){if(!sameExternalBinding(external,this.externalRuntime!.activeBinding()))throw Error('External specialist binding changed');}else bindNativeProvider(undefined,binding);const release=this.host.acquire();
   try{
    const currentRevision=()=>this.workspaces.resolveProject(input.workspaceId).revision;
    const snapshot=captureSpecialistSnapshot(this.store,input);
    const current=()=>!this.store.isDirty&&this.store.filePath===ref.canonicalProjectPath&&currentRevision()===snapshot.revision&&projectSignature(this.store)===snapshot.projectSignature&&(!external||sameExternalBinding(external,this.externalRuntime!.activeBinding()));
    const coordinator=new SpecialistCoordinator(snapshot,current,90000,this.externalRuntime),director=new SpecialistDirector(this.store,snapshot,currentRevision);
    const record:GroupRecord={...(external?{runtime:'external' as const}:{}),origin:'manual',groupId:coordinator.groupId,workspaceId:input.workspaceId,revision:input.revision,request:input,binding,status:'running',attempts:[],updatedAt:Date.now()};
    active={record,coordinator,director,release,stop:false,saveProof:this.store.getCleanExistingSaveProof(),externalBinding:external};this.active=active;this.persist(record);
    coordinator.onEvent(event=>{record.attempts=coordinator.list();this.persist(record);this.emit({type:'attempt',event});});
    director.onEvent(event=>this.emit({type:'timeline',groupId:record.groupId,event}));
    record.attempts=await coordinator.run(input.roles,{binding,externalBinding:external,roles:input.roles,maxTasks:input.maxTasks,maxParallel:input.maxParallel,approvalId:randomUUID()});
    if(active.stop){record.status='cancelled';this.persist(record);return structuredClone(record);}
    const result=await director.prepare(record.attempts);record.plan=result.plan;
    if(active.stop){director.cancel();record.status='cancelled';}
    else if(result.plan.status!=='ready')record.status='blocked';
    else if(result.plan.pendingVisualReview||!result.plan.operations.length){director.cancel();record.status='proposed-only';}
    else if(result.project){active.preview=result.project;record.status='review';}
    else record.status='failed';
    this.persist(record);return structuredClone(record);
   }catch(e){if(active){active.record.status='failed';active.director.cancel();this.persist(active.record);}else release();throw e;}
  }finally{this.pending=false;if(active&&active.record.status!=='review'){active.release();this.active=undefined;}}
 }
 stop(groupId:string){if(this.consultation?.record.groupId===groupId)return this.consultation.coordinator.stop();const a=this.active;if(!a||a.record.groupId!==groupId)return false;a.stop=true;a.coordinator.stop();if(a.record.status==='review'){a.director.cancel();a.record.status='cancelled';try{this.persist(a.record);}finally{a.release();this.active=undefined;}}return true;}
 review(groupId:string,planId:string,revision:string,decision:'commit'|'discard'){
  const a=this.active;if(!a||a.record.groupId!==groupId||a.record.status!=='review'||a.record.plan?.planId!==planId||a.record.revision!==revision||!['commit','discard'].includes(decision))throw Error('No matching active specialist review');
  if(decision==='commit'&&a.externalBinding){
    if(!sameExternalBinding(a.externalBinding,this.externalRuntime?.activeBinding())||!a.saveProof||!this.store.filePath||this.store.isDirty)throw Error('Original project or binding changed; review is preserved.');
    assertExistingProjectSaveProof(this.store.filePath,a.saveProof);
  }
  try{
   if(decision==='discard'){a.director.review(planId,revision,false);a.record.status='cancelled';}
   else{
    a.record.status='committing';this.persist(a.record);a.director.review(planId,revision,true,!a.externalBinding,a.externalBinding?.runtimeId??'cloud');
    try{this.store.saveToFile(undefined,a.externalBinding?{expectedExisting:a.saveProof}:undefined);a.record.savedRevision=this.workspaces.resolveProject(a.record.workspaceId).revision;a.record.status='committed';}catch{a.record.status='save-required';}
   }
   this.persist(a.record);return structuredClone(a.record);
  }catch(e){a.record.status='failed';this.persist(a.record);throw e;}finally{a.director.cancel();a.release();this.active=undefined;}
 }
}
