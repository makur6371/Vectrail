import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {resolveAppDataRoot} from '../engine/ffmpeg';
import type {ProjectStore} from '../state';
import type {ProjectWorkspaceService} from '../projectWorkspace';
import type {ProjectWorkspaceRef} from '../../shared/projectWorkspace';
import type {AgentSession,AgentSendTurnInput} from '../../shared/agentTypes';
import type {GroupRecord} from './specialists/workbench';
import type {DirectorEvent} from './specialists/director';
import {WorkMemoryStore} from './projectMemory';
import type {WorkMemoryScope,WorkMemorySnapshot,WorkMemoryTask,WorkMemoryTaskStatus,WorkMemoryArtifactRef,WorkMemorySource,WorkMemoryReceipt} from '../../shared/workMemory';
export const supervisorMemoryScope={kind:'home',homeId:'supervisor'} as const;
const projectScope=(workspaceId:string):WorkMemoryScope=>({kind:'project',workspaceId});
const sha=(s:string|Buffer)=>createHash('sha256').update(s).digest('hex');
const source=(kind:WorkMemorySource['kind']='verified-host'):WorkMemorySource=>({kind,eventId:randomUUID()});
const cleanText=(s:string,n:number)=>s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,' ').trim().slice(0,n);
type ActiveTask={scope:WorkMemoryScope;id:string;sessionId:string;startItems:number;previousRunId?:string;attempt:number;started:boolean;pause:boolean};
type Verification={scope:WorkMemoryScope;id:string;attempt:number;receipt:WorkMemoryReceipt};
/** Host-only coordination. The renderer never supplies a receipt, an attempt or
 * model tool permission; the existing project manager remains the sole writer. */
export class WorkMemoryRuntime {
 private readonly ledger:WorkMemoryStore;
 private readonly recovered=new Set<string>();
 private verification?:Verification;
 private specialistClipReceipts=new Map<string,Set<string>>();
 private active?:ActiveTask;
 private resumeReservation?:{scope:WorkMemoryScope;id:string;sessionId:string};
 private listeners=new Set<(scope:WorkMemoryScope)=>void>();
 constructor(private readonly store:ProjectStore,private readonly projects:ProjectWorkspaceService){
  this.ledger=new WorkMemoryStore(path.join(resolveAppDataRoot(),'WorkMemory'),(scope,task,receipt)=>{
   const t=this.verification;return !!t&&JSON.stringify(t.scope)===JSON.stringify(scope)&&t.id===task.id&&t.attempt===task.attempt&&JSON.stringify(t.receipt)===JSON.stringify(receipt);
  });
 }
 onChange(cb:(s:WorkMemoryScope)=>void){this.listeners.add(cb);return()=>this.listeners.delete(cb);}
 private notify(s:WorkMemoryScope){for(const f of this.listeners)try{f(s);}catch{/* view only */}}
 private scopeKey(s:WorkMemoryScope){return s.kind==='home'?s.homeId:s.workspaceId;}
 private current():ProjectWorkspaceRef|undefined{
  if(!this.store.filePath)return;
  try{const ref=this.projects.resolveProject(this.store.filePath);return ref.managed&&ref.canonicalProjectPath===this.store.filePath?ref:undefined;}catch{return;}
 }
 assertScope(scope:WorkMemoryScope){
  if(scope?.kind==='home'&&scope.homeId==='supervisor')return;
  if(scope?.kind==='project'&&this.current()?.workspaceId===scope.workspaceId)return;
  throw Error('Choose the actual current managed project or the home workspace.');
 }
 private recover(s:WorkMemoryScope){
  const key=this.scopeKey(s);
  if(this.recovered.has(key))return;
  const old=this.ledger.read(s);if(old.tasks.some(t=>['running','review','planned'].includes(t.status))){
   this.ledger.recoverInterrupted(s,{expectedVersion:old.version,source:source()});this.notify(s);
  }
  this.recovered.add(key);
 }
 get(scope:WorkMemoryScope):WorkMemorySnapshot{this.assertScope(scope);this.recover(scope);if(scope.kind==='project')this.reconcileSaved();return this.ledger.read(scope);}
 remember(scope:WorkMemoryScope,expectedVersion:number,goal:string){
  this.assertScope(scope);this.recover(scope);
  const next=this.ledger.setGoal(scope,{expectedVersion,value:goal,source:source('user-confirmed')});this.notify(scope);return next;
 }
 private contextFor(scope:WorkMemoryScope,recovery=false):string{
  this.recover(scope);const result=this.ledger.context(scope,{maxChars:7000,recovery});
  if(!result.completeConstraints)throw Error('Work memory constraints exceed the safe context limit; review the goal before continuing.');
  return result.text+(result.truncated?'\nSome historical records were omitted; never infer their content.':'');
 }
 homeContext(target?:ProjectWorkspaceRef):string{
  const global=this.contextFor(supervisorMemoryScope);
  return global+(target?'\nSelected workspace reference (historical only): '+this.contextFor(projectScope(target.workspaceId)):'');
 }
 projectContext(recovery=false):string{
  const current=this.current();return current?this.contextFor(projectScope(current.workspaceId),recovery):'';
 }
 private update(scope:WorkMemoryScope,id:string,status:WorkMemoryTaskStatus,revision:string|null,reason?:string,refs?:WorkMemoryArtifactRef[],kind:WorkMemoryReceipt['kind']='artifact'){
  const old=this.ledger.read(scope),task=old.tasks.find(x=>x.id===id);if(!task)throw Error('Work task not found.');
  if(task.status===status)return old;
  const event=source(),receipt=refs?{kind,revision,artifactRefs:refs,source:event}:undefined;
  if(receipt)this.verification={scope,id,attempt:task.attempt,receipt};
  try{const result=this.ledger.transitionTask(scope,{expectedVersion:old.version,id,attempt:task.attempt,status,currentRevision:revision,source:event,
   ...(reason?{reason:cleanText(reason,400)}:{}),...(receipt?{receipt}:{}),...(status==='review'?{phase:'review' as const}:status==='save-required'||status==='completed'?{phase:'delivery' as const}:{})});this.notify(scope);return result;}
  finally{this.verification=undefined;}
 }
 private addTask(scope:WorkMemoryScope,id:string,brief:string,revision:string|null,sessionId?:string,role:'project'|'home'|'specialist'='project',target?:ProjectWorkspaceRef,calls=36){
  this.recover(scope);const old=this.ledger.read(scope);
  const text=cleanText(brief,1200);
  const t=this.ledger.createTask(scope,{expectedVersion:old.version,id,brief:text||'Explicit user-approved task',phase:role==='home'?'planning':'editing',baseRevision:revision,
    source:source(),budget:{maxModelCalls:calls,maxToolCalls:calls*4},...(target?{handoff:{workspaceId:target.workspaceId,displayName:target.displayName.slice(0,120),...(sessionId?{sessionId}:{})}}:{})});
  this.notify(scope);return t;
 }
 private fact(scope:WorkMemoryScope,key:string,value:string){
  this.recover(scope);const s=this.ledger.read(scope);const text=cleanText(value,512);
  if(s.facts.some(f=>f.key===key&&f.value===text))return;
  this.ledger.updateFact(scope,{expectedVersion:s.version,key,value:text,category:'project-fact',source:source()});this.notify(scope);
 }
 /** These are called only after specific real host operations return their
  * receipts. The completed supervisor task is the operation itself, not the
  * future edit or an unverified model assertion. */
 recordProject(ref:ProjectWorkspaceRef){
  const actual=this.projects.resolveProject(ref.workspaceId);if(actual.revision!==ref.revision)throw Error('Project creation receipt stale.');
  const scope=supervisorMemoryScope,id=randomUUID();
  this.addTask(scope,id,'Created project: '+actual.displayName,null,undefined,'home',actual,12);
  this.update(scope,id,'running',null);
  this.update(scope,id,'completed',null,'Verified project created; no edit implied.',[{kind:'project',id:actual.workspaceId,sha256:actual.revision}]);
  this.fact(scope,'project-'+actual.workspaceId,actual.displayName+' (workspace '+actual.workspaceId+')');
 }
 recordBrief(ref:ProjectWorkspaceRef,relativePath:string){
  const actual=this.projects.resolveProject(ref.workspaceId),file=this.projects.resolveProjectPath(ref.workspaceId,relativePath);
  const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>64000)throw Error('Brief artifact unavailable.');
  const bytes=fs.readFileSync(file),digest=sha(bytes),scope=supervisorMemoryScope,id=randomUUID();
  this.addTask(scope,id,'Created project brief: '+actual.displayName,null,undefined,'home',actual,12);this.update(scope,id,'running',null);
  this.update(scope,id,'completed',null,'Verified brief file created.',[{kind:'brief',id:digest,sha256:digest}]);
  // Only project-local artifact reference and bounded contents, explicitly
  // marked as a written brief, not a user-confirmed decision.
  this.fact(projectScope(actual.workspaceId),'brief-'+digest.slice(0,16),'Written brief '+relativePath+' — '+cleanText(bytes.toString('utf8'),350));
 }
 prepareHandoffContext(ref:ProjectWorkspaceRef,sessionId:string){
  const goal=this.ledger.read(supervisorMemoryScope).goal;
  if(goal)this.fact(projectScope(ref.workspaceId),'supervisor-goal-reference','Supervisor-confirmed goal (historical context, not a new project permission): '+goal.value);
  this.fact(projectScope(ref.workspaceId),'director-session','Existing director session '+sessionId);
 }
 /** Capture only IDs before the single approved director dispatch. */
 captureDispatchMemoryIds(ref:ProjectWorkspaceRef):string[]{return this.ledger.read(projectScope(ref.workspaceId)).tasks.map(t=>t.id);}
 recordHandoff(ref:ProjectWorkspaceRef,sessionId:string,dispatchId:string,beforeIds?:string[]){
  const scope=supervisorMemoryScope,id=randomUUID();this.addTask(scope,id,'Delegated one project-director turn: '+ref.displayName,null,sessionId,'home',ref,24);
  this.update(scope,id,'running',null);
  const matches=beforeIds?this.ledger.read(projectScope(ref.workspaceId)).tasks.filter(t=>!beforeIds.includes(t.id)&&t.baseRevision===ref.revision&&t.handoff?.sessionId===sessionId&&t.handoff.workspaceId===ref.workspaceId):[];
  const refs:WorkMemoryArtifactRef[]=[{kind:'tool-result',id:dispatchId}];
  if(matches.length===1)refs.push({kind:'tool-result',id:matches[0].id});
  this.update(scope,id,'completed',null,'Delegation recorded; actual edit outcome is in the project director ledger.',refs);
 }
 /** Exact persisted dispatch→director ledger linkage, never infer from latest
  * project task, model text, or a changed revision. No recovery or writes. */
 inspectDispatchMemory(workspaceId:string,sessionId:string,dispatchId:string):WorkMemoryTask|undefined{
  const matches=this.ledger.read(supervisorMemoryScope).tasks.filter(t=>t.handoff?.workspaceId===workspaceId&&t.handoff.sessionId===sessionId&&t.receipt?.artifactRefs[0]?.kind==='tool-result'&&t.receipt.artifactRefs[0].id===dispatchId);
  if(matches.length!==1)return;
  const link=matches[0].receipt?.artifactRefs[1];if(link?.kind!=='tool-result')return;
  const task=this.ledger.read(projectScope(workspaceId)).tasks.find(t=>t.id===link.id&&t.handoff?.sessionId===sessionId&&t.handoff.workspaceId===workspaceId);
  return task;
 }
 beginProject(input:AgentSendTurnInput,session:AgentSession|undefined,externalAuthorized=false):ActiveTask|undefined{
  if((input.provider!=='cloud'&&!externalAuthorized)||!session||!this.store.filePath)return;
  const ref=this.current();if(!ref||this.store.isDirty||session.projectKey!==ref.canonicalProjectPath||(!externalAuthorized&&!session.nativeBinding))return;
  const scope=projectScope(ref.workspaceId);this.recover(scope);this.reconcileSaved();
  if(session.draft.status==='previewing'){if(this.active)throw Error('Review, commit or discard the current tracked draft before starting another model turn.');return;}
  if(this.active)throw Error('Another director memory task is active.');
  const reserved=this.resumeReservation;let id:string;
  if(reserved){
   if(reserved.sessionId!==session.id||JSON.stringify(reserved.scope)!==JSON.stringify(scope))throw Error('Stale resume reservation.');
   id=reserved.id;this.resumeReservation=undefined;
  }else{id=randomUUID();const resumable=input.prompt.length>0&&input.prompt.length<=1200&&cleanText(input.prompt,1200)===input.prompt.trim()&&!input.selectedClipIds.length&&!input.attachments?.length;this.addTask(scope,id,input.prompt,ref.revision,resumable?session.id:undefined,'project',ref);}
  this.update(scope,id,'running',ref.revision);
  const task=this.ledger.read(scope).tasks.find(t=>t.id===id)!;
  const active={scope,id,sessionId:session.id,startItems:session.items.length,previousRunId:session.draft.runId,attempt:task.attempt,started:true,pause:false};this.active=active;return active;
 }
 prepareResume(scope:WorkMemoryScope,id:string,expectedVersion:number,session:AgentSession,externalAuthorized=false){
  this.assertScope(scope);if(scope.kind!=='project'||this.store.isDirty||this.active)throw Error('Save project and finish current work before continuing.');
  const ref=this.current()!,snapshot=this.get(scope),task=snapshot.tasks.find(t=>t.id===id);
  if(snapshot.version!==expectedVersion||!task||task.handoff?.sessionId!==session.id||task.attempt>=3||!['paused','interrupted','failed'].includes(task.status))throw Error('Task is stale, completed, not resumable or reached its attempt budget.');
  if(task.baseRevision!==ref.revision)throw Error('Project revision changed. Create a new explicit task; no automatic replay.');
  if((session.provider!=='cloud'&&!externalAuthorized)||session.projectKey!==ref.canonicalProjectPath||!['idle','error'].includes(session.status)||session.draft.status==='previewing')throw Error('Original bound director is not idle.');
  this.ledger.resumeTask(scope,{expectedVersion,id,attempt:task.attempt,currentRevision:ref.revision,source:source('user-confirmed')});
  this.resumeReservation={scope,id,sessionId:session.id};this.notify(scope);return task.brief;
 }
 cancelReservation(){this.resumeReservation=undefined;}
 getTask(scope:WorkMemoryScope,id:string,expectedVersion:number):WorkMemoryTask{
  const s=this.get(scope);if(s.version!==expectedVersion)throw Error('Work memory revision changed. Refresh.');
  const task=s.tasks.find(t=>t.id===id);if(!task)throw Error('Task unavailable.');return task;
 }
 pause(scope:WorkMemoryScope,id:string,expectedVersion:number):string{
  this.getTask(scope,id,expectedVersion);const active=this.active;
  if(!active||active.id!==id||JSON.stringify(active.scope)!==JSON.stringify(scope))throw Error('Task is not running in this project.');
  active.pause=true;return active.sessionId;
 }
 private projectHash():string{
  const p=this.store.project;return sha(JSON.stringify({...p,assets:p.assets.map(({relativePath,...a})=>a)}));
 }
 settled(active:ActiveTask|undefined,result?:AgentSession,error=false){
  if(!active||this.active!==active)return;
  const ref=this.current(),current=ref?.workspaceId===this.scopeKey(active.scope)?ref.revision:undefined;
  const revision=current??this.ledger.read(active.scope).tasks.find(x=>x.id===active.id)!.baseRevision;
  try{
   if(!current)this.update(active.scope,active.id,'conflict',revision,'Project changed before task completion.');
   else if(active.pause||result?.items.slice(active.startItems).some(x=>x.kind==='cancelled'))this.update(active.scope,active.id,'paused',revision,'Stopped; explicitly authorize the next attempt.');
   else if(error||!result||result.status==='error')this.update(active.scope,active.id,'failed',revision,result?.lastExecutionReceipt?.kind==='text-only'?'Model returned text only; no editing executed. No automatic retry.':result?.lastExecutionReceipt?.kind==='tools-no-change'?'Tools produced no verified new editing draft. No automatic retry.':'Task failed; no automatic retry.');
   else if(result.draft.status==='previewing'&&result.draft.runId!==active.previousRunId){this.update(active.scope,active.id,'review',revision,result.draft.partial?'Partial validated draft awaits explicit review; task is incomplete.':'Draft awaits explicit review.');return;}
   else if(result.draft.status==='committed'&&result.draft.runId!==active.previousRunId){this.committed(result.id,result);return;}
   else this.update(active.scope,active.id,'completed',revision,'Turn completed without changing the timeline.',[],'no-write');
  }finally{if(this.ledger.read(active.scope).tasks.find(t=>t.id===active.id)?.status!=='review')this.active=undefined;}
 }
 committed(sessionId:string,session:AgentSession){
  const a=this.active,ref=this.current();if(!a||a.sessionId!==sessionId||!ref||!session.draft.runId)return;
  try{this.update(a.scope,a.id,'save-required',ref.revision,'Timeline commit confirmed; save the project to record durable completion.',[
    {kind:'draft',id:session.draft.runId},{kind:'project',id:ref.workspaceId,sha256:this.projectHash()}],'timeline-commit');}
  finally{this.active=undefined;}
  this.reconcileSaved();
 }
 discarded(sessionId:string){
  const a=this.active,ref=this.current();if(!a||a.sessionId!==sessionId||!ref)return;
  try{this.update(a.scope,a.id,a.pause?'paused':'discarded',ref.revision,a.pause?'Stopped and the uncommitted draft was discarded.':'User discarded draft; timeline unchanged.');}
  finally{this.active=undefined;}
 }
 // Called on actual Save (including automatic Save) and on explicit reads
 // after restart. Only the exact committed snapshot hash can become saved.
 reconcileSaved(){
  const ref=this.current();if(!ref||this.store.isDirty)return;
  const scope=projectScope(ref.workspaceId);this.recover(scope);
  for(const task of this.ledger.read(scope).tasks.filter(t=>t.status==='save-required')){
   const committed=task.receipt?.artifactRefs.find(x=>x.kind==='project'&&x.id===ref.workspaceId)?.sha256;
   if(ref.revision===task.baseRevision){this.update(scope,task.id,'conflict',ref.revision,'Reviewed commit is absent from the saved project. Inspect recovery before planning another task; no replay.');continue;}
   if(committed===this.projectHash())this.update(scope,task.id,'completed',ref.revision,'Verified exact committed timeline saved.',[{kind:'project',id:ref.workspaceId,sha256:ref.revision},...task.receipt!.artifactRefs.filter(x=>x.kind!=='project')]);
   else this.update(scope,task.id,'conflict',ref.revision,'Saved project differs from the reviewed commit; no repeat or completion inferred.');
  }
 }
 specialistTimeline(groupId:string,event:DirectorEvent){
  if(event.stage!=='committed'||event.scope!=='live'||!event.receipt||event.workspaceId!==this.current()?.workspaceId)return;
  const ids=this.specialistClipReceipts.get(groupId)??new Set<string>();
  for(const change of event.receipt.changes){if(this.store.project.clips.some(x=>x.id===change.clipId)&&ids.size<28)ids.add(change.clipId);}
  this.specialistClipReceipts.set(groupId,ids);
 }
 specialist(record:GroupRecord){
  const ref=this.current();if(!ref||ref.workspaceId!==record.workspaceId)return;
  const scope=projectScope(ref.workspaceId);this.recover(scope);let task=this.ledger.read(scope).tasks.find(t=>t.id===record.groupId);
  if(!task&&record.status==='running'){
   this.addTask(scope,record.groupId,'Specialist collaboration: '+record.request.roles.join(', '),record.revision,undefined,'specialist',ref,12*record.request.maxTasks);
   this.update(scope,record.groupId,'running',record.revision);return;
  }
  if(!task)return;
  const update=(status:WorkMemoryTaskStatus,reason:string)=>this.update(scope,task!.id,status,ref.revision,reason);
  if(record.status==='review'&&task.status==='running')update('review','Specialist proposals prepared in a real draft; await review.');
  else if(record.status==='committed'&&task.status==='review'&&record.savedRevision===ref.revision){
   this.update(scope,task.id,'completed',ref.revision,'Specialist draft committed and saved; verified project revision.',[{kind:'project',id:ref.workspaceId,sha256:ref.revision},{kind:'tool-result',id:record.groupId},...[...(this.specialistClipReceipts.get(record.groupId)??[])].filter(id=>this.store.project.clips.some(c=>c.id===id)).map(id=>({kind:'clip' as const,id}))]);
   this.specialistClipReceipts.delete(record.groupId);
  }else if(record.status==='save-required'&&task.status==='review'&&this.store.isDirty){
   const clips=[...(this.specialistClipReceipts.get(record.groupId)??[])].filter(id=>this.store.project.clips.some(c=>c.id===id)).map(id=>({kind:'clip' as const,id}));
   this.update(scope,task.id,'save-required',ref.revision,'Specialist changes applied; manual save required before verified completion.',[{kind:'project',id:ref.workspaceId,sha256:this.projectHash()},{kind:'tool-result',id:record.groupId},...clips],'timeline-commit');
   this.specialistClipReceipts.delete(record.groupId);
  }else if(record.status==='proposed-only'&&task.status==='running'&&record.attempts.some(a=>a.status==='proposed')){
    const all=record.attempts.every(a=>a.status==='proposed');this.update(scope,task.id,all?'completed':'paused',ref.revision,all?'Verified specialist proposals only; no edit or save.':'Some verified proposals available; incomplete roles were not retried. No edit or save.',[],all?'no-write':undefined);
  }else if(['cancelled','failed','blocked','proposed-only','save-required'].includes(record.status)&&['running','review'].includes(task.status)){
    this.specialistClipReceipts.delete(record.groupId);
    update(record.status==='cancelled'?'discarded':'failed','No verified saved specialist result. Use explicit specialist controls to retry.');
  }
 }
}
