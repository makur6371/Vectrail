import {createHash} from 'node:crypto';
import type {ProjectWorkspaceService} from '../../projectWorkspace';
import {TASK_ACTIVITY_TASK_STATUSES,type TaskActivityEvent,type TaskActivityInput,type TaskActivityReceipt,type TaskActivityTaskStatus,type TaskActivityTrustedTask} from '../../../shared/taskActivity';
import {TaskActivityJournal} from './taskActivity';

/** Narrow host observer port; compatible with pre-intake WorkbenchEvent as well
 * as the richer R13 operation/workspace/receipt fields. No sender commands. */
export interface WorkbenchActivityEvent {
 homeSessionId:string;phase:string;taskId?:string;operationId?:string;workspaceId?:string;intakeReceipt?:TaskActivityReceipt;afterMessages?:number;
 notice?:{scopeId:string;kind:string;afterMessages:number};
}
interface WorkbenchActivityPort {
 onEvent(fn:(event:WorkbenchActivityEvent)=>void):()=>void;
 getTaskStatuses(homeId:string,taskId:string):readonly {taskId:string;workspaceId:string;sessionId:string;status:string;updatedAt:number;partial?:boolean}[];
 listHomeSessions():readonly {id:string}[];
}
type WorkspacePort=Pick<ProjectWorkspaceService,'resolveProject'|'coverCard'|'readCoverProject'>;
const digest=(parts:unknown[])=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const terminalNotices=new Set(['saved','partial-saved','committed-unsaved','partial-committed-unsaved','discarded','failed','not-executed','no-change','cancelled','interrupted','conflict','turn-completed-no-edit-proof']);
const taskPhases=new Set(['handoff','preparing','running','waiting_approval','review','stopping','finished','blocked']);
const intakeKinds:Record<string,TaskActivityInput['kind']>={'intake:received':'received','intake:project-created':'project-created','intake:assets-saved':'assets-saved','intake:waiting-approval':'waiting-approval','intake:blocked':'blocked'};

/** Verify persisted workspace metadata/asset IDs, independently of model text.
 * Actual import and media-byte validation remain responsibility of intake host;
 * this only confirms imported asset records exist in the exact saved project. */
export function verifyTaskIntakeReceipt(workspace:WorkspacePort,input:Readonly<TaskActivityInput>):boolean{
 try{
  if(!input.workspaceId||!input.receipt||input.receipt.kind!==input.kind)return false;
  const ref=workspace.resolveProject(input.workspaceId);if(!ref.managed||ref.workspaceId!==input.workspaceId||ref.revision!==input.receipt.revision)return false;
  const card=workspace.coverCard(ref.canonicalProjectPath,ref.revision);if(!card||card.workspaceId!==ref.workspaceId)return false;
  const actual=workspace.readCoverProject(card);if(!actual)return false;
  if(input.kind==='project-created')return input.receipt.artifactIds.length===1&&input.receipt.artifactIds[0]===ref.workspaceId;
  if(input.kind!=='assets-saved'||!input.receipt.artifactIds.length)return false;
  const ids=new Set(actual.assets.map(a=>a.id));return input.receipt.artifactIds.every(id=>ids.has(id));
 }catch{return false;}
}
/** Connect to the existing Workbench event stream. Never poll, launch a model,
 * read full conversation history, or call any dispatch/write tool. A failed
 * journal write is displayed as unavailable, not a change to the task outcome. */
export function connectTaskActivity(dir:string,workbench:WorkbenchActivityPort,workspace:WorkspacePort,onActivity?:(event:TaskActivityEvent)=>void){
 const warnings=new Set<string>();
 const lookupTask=(homeId:string,taskId:string):TaskActivityTrustedTask|undefined=>{
  const rows=workbench.getTaskStatuses(homeId,taskId);if(rows.length!==1)return;
  const t=rows[0];if(t.taskId!==taskId||!TASK_ACTIVITY_TASK_STATUSES.includes(t.status as TaskActivityTaskStatus))return;
  return {taskId:t.taskId,workspaceId:t.workspaceId,sessionId:t.sessionId,status:t.status as TaskActivityTaskStatus,updatedAt:t.updatedAt,partial:t.partial};
 };
 const journal=new TaskActivityJournal(dir,{lookupTask,verifyIntakeReceipt:input=>verifyTaskIntakeReceipt(workspace,input)});
 const unpublish=onActivity?journal.onEvent(onActivity):()=>{};
 const knownHome=(id:string)=>workbench.listHomeSessions().some(x=>x.id===id);
 const unsubscribe=workbench.onEvent(event=>{
  try{
   const homeId=event.homeSessionId;if(!knownHome(homeId))return;
   const intake=intakeKinds[event.phase];
   // Suppress all token/tool/budget chatter. Native retained notices can
   // reconcile a later exact save, even after the original operation ends.
   const notice=event.phase==='home-notification'&&event.notice&&terminalNotices.has(event.notice.kind)?event.notice:undefined;
   if(!intake&&!taskPhases.has(event.phase)&&!notice)return;
   const afterMessages=event.afterMessages??notice?.afterMessages??0;
   const existing=journal.snapshot(homeId,{includeArchived:true});
   if(intake){
    if(!event.operationId)return;
    // A text-only input may have no clip/media asset; do not label it an
    // imported saved media record. A future distinct document receipt can
    // support that without pretending the generated project contains media.
    if(intake==='assets-saved'&&!event.intakeReceipt?.artifactIds.length)return;
    const input:TaskActivityInput={homeId,operationId:event.operationId,eventId:'intake:'+digest([homeId,event.operationId,intake,event.workspaceId??null,event.intakeReceipt??null]),kind:intake,workspaceId:event.workspaceId,receipt:event.intakeReceipt,afterMessages,...(intake==='blocked'?{reason:'other' as const}:{})};
    if(existing.some(op=>op.events.some(x=>x.eventId===input.eventId)))return;
    journal.record(input);return;
   }
   const taskId=event.taskId??notice?.scopeId;if(!taskId)return;
   const actual=lookupTask(homeId,taskId);if(!actual||event.workspaceId&&event.workspaceId!==actual.workspaceId)return;
   const linked=existing.find(op=>op.taskId===taskId);
   if(linked&&event.operationId&&event.operationId!==linked.operationId)return;
   const operationId=linked?.operationId??event.operationId;if(!operationId)return;
   const op=existing.find(x=>x.operationId===operationId);
   if(op?.archived)return;
   if(!op){
    // Legacy manual/direct handoff can first be recorded only when the real
    // existing kernel task is visible. This timestamps the observation now;
    // it never invents a past intake, model run, or user message.
    if(event.phase!=='handoff')return;
    journal.record({eventId:'accepted:'+digest([homeId,operationId,taskId]),operationId,homeId,kind:'received',workspaceId:actual.workspaceId,afterMessages});
   }
   const eventId='task:'+digest([homeId,operationId,taskId,actual.status,actual.updatedAt,Boolean(actual.partial)]);
   if(existing.some(x=>x.events.some(e=>e.eventId===eventId)))return;
   journal.observeTask({eventId,homeId,operationId,taskId,workspaceId:actual.workspaceId,afterMessages});
  }catch{warnings.add(event.homeSessionId);/* No execution authority on this observer. */}
 });
 return {journal,warning:(homeId:string)=>warnings.has(homeId),recoverKnownHomes(){for(const home of workbench.listHomeSessions())try{journal.recover(home.id);}catch{warnings.add(home.id);}},dispose(){unsubscribe();unpublish();}};
}
