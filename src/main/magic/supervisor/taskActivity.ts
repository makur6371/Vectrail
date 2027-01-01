import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {isRecord,readDurableJson,writeDurableJson} from '../../storage/durableJson';
import {TASK_ACTIVITY_INTAKE_KINDS,TASK_ACTIVITY_PHASES,TASK_ACTIVITY_REASONS,TASK_ACTIVITY_TASK_STATUSES,type TaskActivityEvent,type TaskActivityIdentity,type TaskActivityInput,type TaskActivityOperation,type TaskActivityProgressInput,type TaskActivityReceipt,type TaskActivityTaskInput,type TaskActivityTrustedTask} from '../../../shared/taskActivity';

type DiskState={version:1;events:TaskActivityEvent[]};
export interface TaskActivityOptions {
 /** Queries the existing kernel / verified WorkMemory receipt; must not execute work. */
 lookupTask?:(homeId:string,taskId:string)=>TaskActivityTrustedTask|undefined;
 /** Must validate a real creation/import receipt against the exact managed project. */
 verifyIntakeReceipt?:(input:Readonly<TaskActivityInput>)=>boolean;
 now?:()=>number;
}
const MAX_BYTES=4*1024*1024,MAX_EVENTS=4000;
const ID=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_.:@-]{1,200}$/.test(v);
const HASH=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const integer=(v:unknown,n=Number.MAX_SAFE_INTEGER):v is number=>Number.isSafeInteger(v)&&Number(v)>=0&&Number(v)<=n;
const optional=(v:unknown,p:(x:unknown)=>boolean)=>v===undefined||p(v);
const inList=(v:unknown,ls:readonly string[])=>typeof v==='string'&&ls.includes(v);
const KEYS=['eventId','homeId','operationId','afterMessages','kind','source','workspaceId','taskId','sessionId','receipt','reason','phase','taskUpdatedAt','partial','sequence','createdAt'];
const known=(v:Record<string,unknown>,keys:readonly string[])=>Object.keys(v).every(k=>keys.includes(k));
const clone=<T>(x:T):T=>structuredClone(x);
const fail=(m:string):never=>{throw Error('Task activity: '+m);};
const normalizedReceipt=(r:TaskActivityReceipt|undefined)=>r?{kind:r.kind,revision:r.revision,artifactIds:r.artifactIds}:undefined;
const receiptValid=(v:unknown):v is TaskActivityReceipt=>isRecord(v)&&known(v,['kind','revision','artifactIds'])&&['project-created','assets-saved'].includes(String(v.kind))&&HASH(v.revision)&&Array.isArray(v.artifactIds)&&v.artifactIds.length>0&&v.artifactIds.length<=64&&v.artifactIds.every(ID)&&new Set(v.artifactIds).size===v.artifactIds.length;
const identity=(v:unknown):v is TaskActivityIdentity=>isRecord(v)&&ID(v.eventId)&&ID(v.homeId)&&ID(v.operationId)&&optional(v.afterMessages,n=>integer(n,100000));
const eventKey=(v:TaskActivityIdentity)=>v.homeId+'\0'+v.eventId;
const opKey=(v:{homeId:string;operationId:string})=>v.homeId+'\0'+v.operationId;
const terminal=new Set(['saved','discarded','turn-completed-no-edit-proof','not-executed','no-change','failed','conflict','interrupted','cancelled','unknown']);
const active=new Set(['received','project-created','assets-saved','waiting-approval','blocked','queued','preparing','running','review','committed-unsaved','cancel-requested']);
const progressable=new Set(['preparing','running','review','committed-unsaved']);
const isTrusted=(v:unknown):v is TaskActivityTrustedTask=>isRecord(v)&&ID(v.taskId)&&ID(v.workspaceId)&&ID(v.sessionId)&&inList(v.status,TASK_ACTIVITY_TASK_STATUSES)&&integer(v.updatedAt)&&optional(v.partial,p=>typeof p==='boolean');

function eventValid(v:unknown):v is TaskActivityEvent {
 if(!identity(v)||!isRecord(v)||!known(v,KEYS)||!integer(v.sequence)||v.sequence===0||!integer(v.createdAt)||!integer(v.afterMessages,100000)||!optional(v.workspaceId,ID)||!optional(v.taskId,ID)||!optional(v.sessionId,ID)||!optional(v.receipt,receiptValid)||!optional(v.reason,r=>inList(r,TASK_ACTIVITY_REASONS))||!optional(v.phase,p=>inList(p,TASK_ACTIVITY_PHASES))||!optional(v.taskUpdatedAt,integer)||!optional(v.partial,p=>typeof p==='boolean'))return false;
 if(v.source==='intake'){
  if(!inList(v.kind,TASK_ACTIVITY_INTAKE_KINDS)||v.sessionId!==undefined||v.phase!==undefined||v.taskUpdatedAt!==undefined||v.partial!==undefined)return false;
  if(v.kind==='project-created'||v.kind==='assets-saved')return ID(v.workspaceId)&&v.taskId===undefined&&receiptValid(v.receipt)&&v.receipt.kind===v.kind&&v.reason===undefined&&(v.kind!=='project-created'||(v.receipt.artifactIds.length===1&&v.receipt.artifactIds[0]===v.workspaceId));
  if(v.kind==='received')return v.taskId===undefined&&v.receipt===undefined&&v.reason===undefined;
  return v.receipt===undefined&&(v.kind==='blocked'?inList(v.reason,TASK_ACTIVITY_REASONS):v.reason===undefined);
 }
 if(v.source==='trusted-task')return inList(v.kind,TASK_ACTIVITY_TASK_STATUSES)&&ID(v.taskId)&&ID(v.workspaceId)&&ID(v.sessionId)&&integer(v.taskUpdatedAt)&&v.receipt===undefined&&v.reason===undefined&&v.phase===undefined;
 if(v.source==='progress')return v.kind==='progress'&&ID(v.taskId)&&ID(v.workspaceId)&&ID(v.sessionId)&&inList(v.phase,TASK_ACTIVITY_PHASES)&&integer(v.taskUpdatedAt)&&v.receipt===undefined&&v.reason===undefined&&v.partial===undefined;
 if(v.source==='recovery')return ['interrupted','unknown'].includes(String(v.kind))&&v.receipt===undefined&&v.phase===undefined&&v.taskUpdatedAt===undefined&&v.partial===undefined&&['previous-run-ended','unknown-state'].includes(String(v.reason));
 return false;
}
function fold(events:readonly TaskActivityEvent[]):TaskActivityOperation[]{
 const byOp=new Map<string,TaskActivityOperation>(),owners=new Map<string,string>();
 for(const event of events){
  const key=opKey(event);let op=byOp.get(key);
  if(!op){if(event.kind!=='received'||event.source!=='intake')fail('An operation must start with an actual received event.');op={homeId:event.homeId,operationId:event.operationId,createdAt:event.createdAt,updatedAt:event.createdAt,status:'received',archived:false,unread:true,events:[]};byOp.set(key,op);}
  else if(event.kind==='received')fail('Operation already received.');
  if(op.archived&&event.kind!=='acknowledged')fail('Archived activity is read-only.');
  if(event.workspaceId&&op.workspaceId&&event.workspaceId!==op.workspaceId)fail('Workspace binding cannot change.');
  if(event.taskId&&op.taskId&&event.taskId!==op.taskId)fail('Task binding cannot change.');
  if(event.sessionId&&op.sessionId&&event.sessionId!==op.sessionId)fail('Session binding cannot change.');
  if(event.taskId){const owner=owners.get(event.taskId);if(owner&&owner!==key)fail('Task already belongs to another operation.');owners.set(event.taskId,key);}
  // A terminal execution observation cannot be modified by intake. A later
  // exact host observation can reconcile state (e.g. updated project receipt).
  if(event.source==='intake'&&!['acknowledged','archived','received'].includes(event.kind)&&terminal.has(op.status))fail('Terminal activity cannot restart itself.');
  if(event.kind==='archived'&&!terminal.has(op.status))fail('Active work cannot be archived.');
  if(event.workspaceId)op.workspaceId=event.workspaceId;if(event.taskId)op.taskId=event.taskId;if(event.sessionId)op.sessionId=event.sessionId;
  if(event.kind==='archived')op.archived=true;else if(event.kind==='acknowledged')op.unread=false;else {op.unread=true;op.updatedAt=event.createdAt;if(event.kind==='progress')op.phase=event.phase;else {op.status=event.kind;if(event.source==='trusted-task'){op.partial=event.partial;if(!progressable.has(op.status))delete op.phase;}}}
  // Every read parses new JSON, so this in-memory row reference cannot mutate disk.
  op.events.push(event);
 }
 return [...byOp.values()];
}
function valid(v:unknown):v is DiskState{
 if(!isRecord(v)||!known(v,['version','events'])||v.version!==1||!Array.isArray(v.events)||v.events.length>MAX_EVENTS||!v.events.every(eventValid))return false;
 const ids=new Set<string>();let sequence=0;
 for(const row of v.events){if(row.sequence!==++sequence||ids.has(eventKey(row)))return false;ids.add(eventKey(row));}
 try{fold(v.events);return true;}catch{return false;}
}
/** Passive journal, single writer under the existing application profile writer
 * admission. Mutations are synchronous and have no awaits or model calls.
 * It is not a queue, an approval ledger, or a permission source. Never expose
 * record/observe/progress/recover directly through untrusted IPC/model tools.
 * JSON reuses existing fsync/atomic replacement and backup semantics. */
export class TaskActivityJournal{
 private readonly file:string;
 private readonly listeners=new Set<(event:TaskActivityEvent)=>void>();
 constructor(private readonly dir:string,private readonly options:TaskActivityOptions={}){this.file=path.join(dir,'task-activity.json');}
 onEvent(fn:(event:TaskActivityEvent)=>void){this.listeners.add(fn);return()=>this.listeners.delete(fn);}
 private read():DiskState{
  try{const dir=fs.lstatSync(this.dir);if(!dir.isDirectory()||dir.isSymbolicLink())fail('Unsafe storage directory.');}
  catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return {version:1,events:[]};throw e;}
  try{if(fs.lstatSync(this.file).size>MAX_BYTES)fail('Record exceeds safe size; original retained.');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  return readDurableJson(this.file,{version:1,events:[]},valid,'task activity');
 }
 snapshot(homeId:string,{includeArchived=false}:{includeArchived?:boolean}={}):TaskActivityOperation[]{
  if(!ID(homeId))fail('Invalid Home scope.');
  return fold(this.read().events.filter(e=>e.homeId===homeId)).filter(op=>includeArchived||!op.archived).sort((a,b)=>Number(active.has(b.status))-Number(active.has(a.status))||b.updatedAt-a.updatedAt||b.events.at(-1)!.sequence-a.events.at(-1)!.sequence);
 }
 private prior(state:DiskState,query:TaskActivityIdentity,source:TaskActivityEvent['source']):TaskActivityEvent|undefined{
  const previous=state.events.find(e=>eventKey(e)===eventKey(query));if(previous&&(previous.operationId!==query.operationId||previous.source!==source||previous.afterMessages!==(query.afterMessages??0)))fail('Conflicting reused event identity.');return previous;
 }
 private current(state:DiskState,query:TaskActivityIdentity):TaskActivityOperation{
  const op=fold(state.events.filter(e=>opKey(e)===opKey(query)))[0];if(!op)fail('Unknown operation.');return op!;
 }
 private appendMany(state:DiskState,rows:(Omit<TaskActivityEvent,'sequence'|'createdAt'|'afterMessages'>&{afterMessages?:number})[]):TaskActivityEvent[]{
  if(!rows.length)return [];
  if(state.events.length+rows.length>MAX_EVENTS)fail('History limit reached; original retained.');
  const ids=new Set(state.events.map(eventKey));
  const added:TaskActivityEvent[]=rows.map((row,i)=>{const event:TaskActivityEvent={...row,afterMessages:row.afterMessages??0,sequence:state.events.length+i+1,createdAt:(this.options.now??Date.now)()};if(!eventValid(event)||ids.has(eventKey(event)))fail('Invalid or duplicate event; original retained.');ids.add(eventKey(event));return event;});
  const next:DiskState={version:1,events:[...state.events,...added]};
  // Old records came from validated read(); only added records need validation.
  fold(next.events);if(Buffer.byteLength(JSON.stringify(next,null,2),'utf8')>MAX_BYTES)fail('Storage limit; original retained.');
  writeDurableJson(this.file,next);try{const fd=fs.openSync(this.dir,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}catch{/* Windows directory fsync is not supported. */}
  for(const event of added)for(const f of this.listeners)try{f(clone(event));}catch{/* display observer only */}return clone(added);
 }
 private append(state:DiskState,row:Omit<TaskActivityEvent,'sequence'|'createdAt'|'afterMessages'>&{afterMessages?:number}):TaskActivityEvent{return this.appendMany(state,[row])[0];}
 record(input:TaskActivityInput):TaskActivityEvent|undefined{
  if(!identity(input)||!isRecord(input)||!known(input,['eventId','homeId','operationId','afterMessages','kind','workspaceId','taskId','receipt','reason'])||!inList(input.kind,TASK_ACTIVITY_INTAKE_KINDS)||!optional(input.workspaceId,ID)||!optional(input.taskId,ID)||!optional(input.receipt,receiptValid)||!optional(input.reason,r=>inList(r,TASK_ACTIVITY_REASONS)))fail('Invalid intake event.');
  const state=this.read(),prior=this.prior(state,input,'intake');
  if(prior){const canonical={eventId:prior.eventId,homeId:prior.homeId,operationId:prior.operationId,kind:prior.kind,afterMessages:prior.afterMessages,workspaceId:prior.workspaceId,taskId:prior.taskId,receipt:normalizedReceipt(prior.receipt),reason:prior.reason};const desired={eventId:input.eventId,homeId:input.homeId,operationId:input.operationId,kind:input.kind,afterMessages:input.afterMessages??0,workspaceId:input.workspaceId,taskId:input.taskId,receipt:normalizedReceipt(input.receipt),reason:input.reason};if(JSON.stringify(canonical)!==JSON.stringify(desired))fail('Conflicting repeated intake event.');return;}
  if(input.kind!=='received'){
    const op=this.current(state,input);if(input.taskId&&input.taskId!==op.taskId)fail('Intake cannot bind a director task.');
    if(input.kind==='project-created'||input.kind==='assets-saved'){
      if(op.taskId||!this.options.verifyIntakeReceipt?.(clone(input)))fail('Verified intake receipt required.');
    }
  }
  return this.append(state,{...clone(input),source:'intake'});
 }
 private task(state:DiskState,input:TaskActivityTaskInput):TaskActivityTrustedTask{
  const op=this.current(state,input);if(op.workspaceId&&op.workspaceId!==input.workspaceId||op.taskId&&op.taskId!==input.taskId)fail('Task/operation scope mismatch.');
  const t=this.options.lookupTask?.(input.homeId,input.taskId);if(!isTrusted(t)||t.taskId!==input.taskId||t.workspaceId!==input.workspaceId)fail('Exact existing host task required.');return clone(t!);
 }
 observeTask(input:TaskActivityTaskInput):TaskActivityEvent|undefined{
  if(!identity(input)||!isRecord(input)||!known(input,['eventId','homeId','operationId','afterMessages','taskId','workspaceId'])||!ID(input.taskId)||!ID(input.workspaceId))fail('Invalid existing task observation.');
  const state=this.read(),prior=this.prior(state,input,'trusted-task');if(prior){if(prior.taskId!==input.taskId||prior.workspaceId!==input.workspaceId)fail('Conflicting repeated task observation.');return;}
  const t=this.task(state,input),op=this.current(state,input);
  const last=op.events.filter(e=>e.source==='trusted-task').at(-1);if(last&&last.taskUpdatedAt!>t.updatedAt)fail('Stale host task observation.');
  // Emit only meaningful changes, not every polling tick or token.
  if(last&&last.kind===t.status&&Boolean(last.partial)===Boolean(t.partial)&&op.status===t.status)return;
  return this.append(state,{...clone(input),source:'trusted-task',kind:t.status,sessionId:t.sessionId,taskUpdatedAt:t.updatedAt,...(t.partial?{partial:true}:{})});
 }
 progress(input:TaskActivityProgressInput):TaskActivityEvent|undefined{
  if(!identity(input)||!isRecord(input)||!known(input,['eventId','homeId','operationId','afterMessages','taskId','workspaceId','phase'])||!ID(input.taskId)||!ID(input.workspaceId)||!inList(input.phase,TASK_ACTIVITY_PHASES))fail('Invalid task progress.');
  const state=this.read(),prior=this.prior(state,input,'progress');if(prior){if(prior.taskId!==input.taskId||prior.workspaceId!==input.workspaceId||prior.phase!==input.phase)fail('Conflicting repeated progress.');return;}
  const t=this.task(state,input),op=this.current(state,input);if(op.taskId!==input.taskId||!progressable.has(t.status)||!progressable.has(op.status))fail('Progress requires an already observed active host task.');if(op.phase===input.phase)return;
  return this.append(state,{...clone(input),source:'progress',kind:'progress',sessionId:t.sessionId,taskUpdatedAt:t.updatedAt});
 }
 /** Called once after the original kernel restore (which invalidates leases).
  * No polling, automatic resume, paid inference, tool replay or task creation. */
 recover(homeId:string):TaskActivityEvent[]{
  if(!ID(homeId))fail('Invalid Home scope.');
  const state=this.read(),recent=fold(state.events.filter(e=>e.homeId===homeId)).filter(op=>!op.archived&&!terminal.has(op.status));
  const rows:(Omit<TaskActivityEvent,'sequence'|'createdAt'|'afterMessages'>&{afterMessages?:number})[]=[];
  for(const op of recent){
   const last=op.events.at(-1)!;const id='recover:'+createHash('sha256').update(JSON.stringify([homeId,op.operationId,last.sequence])).digest('hex');
   const identity={eventId:id,homeId,operationId:op.operationId,workspaceId:op.workspaceId,taskId:op.taskId,sessionId:op.sessionId,afterMessages:last.afterMessages};
   if(op.taskId&&op.workspaceId){
    let t:TaskActivityTrustedTask|undefined;try{t=this.options.lookupTask?.(homeId,op.taskId);}catch{/* unavailable is explicitly unknown, never retried */}
    if(isTrusted(t)&&t.taskId===op.taskId&&t.workspaceId===op.workspaceId&&t.sessionId===op.sessionId&&!['queued','waiting-approval','preparing','running','review','cancel-requested'].includes(t.status)){
     const previous=op.events.filter(e=>e.source==='trusted-task').at(-1);
     if((!previous||previous.taskUpdatedAt!<=t.updatedAt)&&(op.status!==t.status||Boolean(op.partial)!==Boolean(t.partial))){rows.push({...identity,source:'trusted-task',kind:t.status,taskUpdatedAt:t.updatedAt,...(t.partial?{partial:true}:{})});continue;}
     if(previous&&previous.taskUpdatedAt!<=t.updatedAt&&op.status===t.status&&Boolean(op.partial)===Boolean(t.partial))continue;
    }
   }
   rows.push({...identity,source:'recovery',kind:op.taskId?'unknown':'interrupted',reason:op.taskId?'unknown-state':'previous-run-ended'});
  }
  // A cold start with many interrupted activities performs one atomic write,
  // not one synchronous rewrite per task. Notifications publish after commit.
  return this.appendMany(state,rows);
 }
}
