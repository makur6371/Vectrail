import type {AgentCursorState, Project} from '../../shared/types';
import type {AgentSession} from '../../shared/agentTypes';
import {cursorMatchesProject} from '../../shared/editorToolPresence';

export const DRAFT_CURSOR_HOLD_MS=150;
export const DRAFT_CURSOR_QUEUE_LIMIT=12;
export const DRAFT_CURSOR_MAX_AGE_MS=3000;
export const DRAFT_CURSOR_SUCCESS_DRAIN_MS=1200;
const MAX_ACTORS=8;
const MAX_SEEN=128;
const MAX_INVALIDATED=32;

export interface DraftCursorScope {
  workspaceId:string;
  projectKey:string;
  sessionId:string;
  operationId:string;
}
export interface DraftCursorContext extends DraftCursorScope {
  enabled:boolean;
  /** Renderer-local generation of received project snapshots, not schema version. */
  revision:number;
  project:Project;
  /** Host-confirmed normal completion on the exact still-reviewed draft only. */
  drainingUntil?:number;
}
export interface ReviewedDraftDrain extends DraftCursorScope {until:number;project:Project;}
type SessionReceipt=Pick<AgentSession,'id'|'projectKey'|'status'|'activeRunId'|'draft'|'lastExecutionReceipt'>;
/** Exact host-authored terminal reviewed-draft receipt. A cancelled/failed,
 * committed, no-change or partial operation cannot qualify. */
export function reviewedDraftDrainScope(old:SessionReceipt,next:SessionReceipt,finalDraft:Project|null|undefined,live:Project|undefined,now:number):ReviewedDraftDrain|undefined {
  const run=old.activeRunId,workspaceId=finalDraft?.workspace?.id;
  if(!run||!workspaceId||!finalDraft||workspaceId!==live?.workspace?.id||old.id!==next.id||old.projectKey!==next.projectKey||
     (old.status!=='running'&&old.status!=='waiting_approval')||next.status!=='idle'||next.activeRunId!==undefined||
     next.draft.status!=='previewing'||next.draft.partial!==false||next.draft.runId!==run)return;
  const execution=next.lastExecutionReceipt;
  if(execution?.runId===run&&(execution.kind!=='draft'||!execution.changed))return;
  return {sessionId:old.id,operationId:run,workspaceId,projectKey:old.projectKey,until:now+DRAFT_CURSOR_SUCCESS_DRAIN_MS,project:finalDraft};
}
interface CursorEntry {
  readonly cursor:Readonly<AgentCursorState>;
  readonly scope:DraftCursorScope;
  readonly observedRevision:number;
  readonly key:string;
}
export interface PresentedDraftCursor extends CursorEntry {
  /** Only the local presentation clock; raw host updatedAt is never rewritten. */
  readonly presentedAt:number;
  readonly recentlyExecuted?:boolean;
}
export interface DraftCursorFrame {presentations:PresentedDraftCursor[]; skipped:number; nextAt?:number;}
interface Bucket {queued:CursorEntry[]; present?:PresentedDraftCursor; seen:Set<string>; skipped:number; scope:DraftCursorScope;}
const scopeKey=(scope:DraftCursorScope)=>JSON.stringify([scope.workspaceId,scope.projectKey,scope.sessionId,scope.operationId]);
const operationKey=(session:string,operation:string)=>JSON.stringify([session,operation]);
const actorKey=(e:CursorEntry)=>scopeKey(e.scope)+'/'+(e.cursor.actorRole??'director');
const sameScope=(a:DraftCursorScope,b:DraftCursorScope)=>scopeKey(a)===scopeKey(b);
const realTrack=(p:Project,id:string|undefined)=>!!id&&[...p.videoTracks,...p.audioTracks].some(t=>t.id===id);

export function realDraftCursorTarget(c:Readonly<AgentCursorState>,p:Project):boolean {
  if(!c.workspaceId||c.workspaceId!==p.workspace?.id||!cursorMatchesProject(c,p))return false;
  switch(c.targetKind){
    case 'clip':return !!c.clipID&&!!c.trackID&&realTrack(p,c.trackID)&&Number.isFinite(c.time)&&Number.isFinite(c.clipDuration)&&c.clipDuration!>0;
    case 'inspector':return !!c.clipID&&!!p.clips.find(x=>x.id===c.clipID);
    case 'track':return realTrack(p,c.trackID);
    case 'asset':return !!c.assetID&&p.assets.some(a=>a.id===c.assetID);
    case 'timeline':return Number.isFinite(c.time)&&c.time!>=0&&(!c.trackID||realTrack(p,c.trackID));
    case 'viewer':return true; // actual explicit host viewer target; DOM checked by overlay
    default:return false;
  }
}
export function currentDraftPresentation(e:PresentedDraftCursor,context:DraftCursorContext|undefined,now:number):boolean {
  return !!context?.enabled&&sameScope(e.scope,context)&&(context.drainingUntil===undefined||now<context.drainingUntil&&e.cursor.phase==='done')&&e.observedRevision<=context.revision&&realDraftCursorTarget(e.cursor,context.project)&&now>=e.presentedAt&&now-e.presentedAt<(e.cursor.phase==='running'?1800:2200);
}
function entryKey(c:AgentCursorState):string {
  return JSON.stringify([c.toolCallId,c.phase,c.targetKind,c.clipID,c.assetID,c.trackID,c.time,c.clipDuration]);
}
function sameTarget(a:Readonly<AgentCursorState>,b:Readonly<AgentCursorState>):boolean {
  return a.toolCallId===b.toolCallId&&a.targetKind===b.targetKind&&a.clipID===b.clipID&&a.assetID===b.assetID&&a.trackID===b.trackID&&a.time===b.time&&a.clipDuration===b.clipDuration;
}

/** Bounded, renderer-only FIFO for real host cursor observations. Never runs
 * tools, rewrites snapshots, delays the executor, guesses clip IDs, or animates
 * an old operation on another project. New snapshots revalidate each target. */
export class DraftCursorQueue {
  private readonly actors=new Map<string,Bucket>();
  private readonly invalidated=new Set<string>();
  enqueue(cursor:AgentCursorState,scope:DraftCursorScope,observedProject:Project|undefined,revision:number,now:number):boolean {
    if(!observedProject||!cursor.toolCallId||!cursor.toolName||cursor.scope!=='draft'||(cursor.phase!=='running'&&cursor.phase!=='done')||
      cursor.workspaceId!==scope.workspaceId||cursor.sessionId!==scope.sessionId||cursor.operationId!==scope.operationId||
      !scope.projectKey||!Number.isSafeInteger(revision)||revision<0||!Number.isFinite(cursor.updatedAt)||cursor.updatedAt>now+250||now-cursor.updatedAt>DRAFT_CURSOR_MAX_AGE_MS||
      this.invalidated.has(operationKey(scope.sessionId,scope.operationId))||!realDraftCursorTarget(cursor,observedProject))return false;
    const e:CursorEntry={cursor:Object.freeze({...cursor}),scope:Object.freeze({...scope}),observedRevision:revision,key:entryKey(cursor)};
    const key=actorKey(e);
    let actor=this.actors.get(key);
    if(!actor){
      if(this.actors.size>=MAX_ACTORS)return false;
      actor={queued:[],seen:new Set(),skipped:0,scope:e.scope};this.actors.set(key,actor);
    }
    if(actor.seen.has(e.key))return false;
    actor.seen.add(e.key);
    if(actor.seen.size>MAX_SEEN){const first=actor.seen.values().next().value;if(first!==undefined)actor.seen.delete(first);}
    // Running and completion of the exact same actual target are one gesture,
    // not two fictitious edits. Keep its original presentation clock.
    if(e.cursor.phase==='done'&&actor.present?.cursor.phase==='running'&&sameTarget(actor.present.cursor,e.cursor)){
      actor.present={...e,presentedAt:actor.present.presentedAt};return true;
    }
    const last=actor.queued.at(-1);
    if(e.cursor.phase==='done'&&last?.cursor.phase==='running'&&sameTarget(last.cursor,e.cursor)){
      actor.queued[actor.queued.length-1]=e;return true;
    }
    if(actor.queued.length>=DRAFT_CURSOR_QUEUE_LIMIT){actor.skipped++;return true;}
    actor.queued.push(e);return true;
  }
  clear(sessionId?:string,operationId?:string):void {
    if(!sessionId){this.actors.clear();return;}
    for(const [id,b] of this.actors)if(b.scope.sessionId===sessionId&&(!operationId||b.scope.operationId===operationId))this.actors.delete(id);
  }
  invalidate(sessionId:string,operationId:string):void {
    const key=operationKey(sessionId,operationId);
    this.invalidated.add(key);
    if(this.invalidated.size>MAX_INVALIDATED){const first=this.invalidated.values().next().value;if(first!==undefined)this.invalidated.delete(first);}
    this.clear(sessionId,operationId);
  }
  advance(context:DraftCursorContext|undefined,now:number):DraftCursorFrame {
    if(!context?.enabled||context.drainingUntil!==undefined&&now>=context.drainingUntil||this.invalidated.has(operationKey(context.sessionId,context.operationId))){this.clear();return {presentations:[],skipped:0};}
    const presentations:PresentedDraftCursor[]=[];
    let skipped=0,nextAt: number|undefined;
    const wake=(t:number)=>{nextAt=nextAt===undefined?t:Math.min(nextAt,t);};
    for(const [id,b] of this.actors){
      if(!sameScope(b.scope,context)){this.actors.delete(id);continue;}
      const initialCount=b.queued.length;
      b.queued=b.queued.filter(e=>e.observedRevision<=context.revision&&now-e.cursor.updatedAt<=DRAFT_CURSOR_MAX_AGE_MS&&realDraftCursorTarget(e.cursor,context.project)&&(context.drainingUntil===undefined||e.cursor.phase==='done'));
      b.skipped+=initialCount-b.queued.length;
      if(b.present&&!currentDraftPresentation(b.present,context,now))b.present=undefined;
      if(b.queued.length&&(!b.present||now-b.present.presentedAt>=DRAFT_CURSOR_HOLD_MS)){
        b.present={...b.queued.shift()!,presentedAt:now,...(context.drainingUntil!==undefined?{recentlyExecuted:true}:{})};
      }
      if(b.present){
        if(context.drainingUntil!==undefined&&!b.present.recentlyExecuted)b.present={...b.present,recentlyExecuted:true};
        presentations.push(b.present);
        if(context.drainingUntil!==undefined)wake(context.drainingUntil);
        wake(b.present.presentedAt+(b.queued.length?DRAFT_CURSOR_HOLD_MS:b.present.cursor.phase==='running'?1800:2200));
      }
      skipped+=b.skipped;
      if(!b.present&&!b.queued.length)this.actors.delete(id);
    }
    return {presentations,skipped:presentations.length?skipped:0,nextAt};
  }
}
