import {describe,it,expect} from 'vitest';
import {createEmptyProject,createSolidClip,cloneProject} from '../src/shared/project';
import {observedEditorCursor} from '../src/shared/editorToolPresence';
import type {AgentCursorState,Project} from '../src/shared/types';
import type {AgentSession} from '../src/shared/agentTypes';
import {DraftCursorQueue,DRAFT_CURSOR_HOLD_MS,DRAFT_CURSOR_QUEUE_LIMIT,DRAFT_CURSOR_SUCCESS_DRAIN_MS,currentDraftPresentation,reviewedDraftDrainScope,type DraftCursorScope,type DraftCursorContext} from '../src/renderer/engine/draftCursorQueue';
const t=10_000;
function fixture(){
  const project=createEmptyProject();
  project.workspace={id:'workspace-a',name:'Queue fixture'};
  const clips=[createSolidClip(project,'#112233',0,1),createSolidClip(project,'#334455',2,1),createSolidClip(project,'#445566',4,1)];
  const scope:DraftCursorScope={workspaceId:project.workspace.id,projectKey:'project-a',sessionId:'session-a',operationId:'run-a'};
  const context=(p:Project=project,rev=1,other:Partial<DraftCursorContext>={}):DraftCursorContext=>({...scope,enabled:true,project:p,revision:rev,...other});
  const cursor=(i:number,id:string,phase:'running'|'done'='done',role?:AgentCursorState['actorRole']):AgentCursorState=>{
    const c=clips[i];
    const actual=observedEditorCursor(project,'add_solid',{name:'director',toolName:'add_solid',updatedAt:t,targetKind:'clip',clipID:c.id,trackID:c.trackID,time:c.start,clipDuration:c.duration},phase,{sessionId:scope.sessionId,operationId:scope.operationId,toolCallId:id})!;
    return {...actual,updatedAt:t,actorRole:role};
  };
  return {project,clips,scope,context,cursor};
}
describe('bounded real draft cursor presentation',()=>{
 it('retains multiple same-tick observations per actor, exactly 150ms hold; never rewrites raw timestamps',()=>{
   const f=fixture(),q=new DraftCursorQueue();
   const events=[f.cursor(0,'a'),f.cursor(1,'b'),f.cursor(2,'c')],raw=structuredClone(events);
   for(const e of events)expect(q.enqueue(e,f.scope,f.project,1,t)).toBe(true);
   const one=q.advance(f.context(),t).presentations[0];expect(one.cursor.toolCallId).toBe('a');
   expect(q.advance(f.context(),t+DRAFT_CURSOR_HOLD_MS-1).presentations[0]).toBe(one);
   const two=q.advance(f.context(),t+DRAFT_CURSOR_HOLD_MS).presentations[0];expect(two.cursor.toolCallId).toBe('b');expect(two.presentedAt).toBe(t+150);expect(two.cursor.updatedAt).toBe(t);
   const three=q.advance(f.context(),t+300).presentations[0];expect(three.cursor.toolCallId).toBe('c');expect(three.cursor.updatedAt).toBe(t);
   expect(events).toEqual(raw);
   // Original project data is untouched by presentation.
   expect(f.project.clips.map(c=>c.start)).toEqual([0,2,4]);
 });
 it('keeps independent FIFO for director and specialist actor, dedupes exact running/done gesture',()=>{
   const f=fixture(),q=new DraftCursorQueue();
   expect(q.enqueue(f.cursor(0,'a','running'),f.scope,f.project,1,t)).toBe(true);
   expect(q.enqueue(f.cursor(1,'sub-a','done','subtitle'),f.scope,f.project,1,t)).toBe(true);
   const first=q.advance(f.context(),t);expect(first.presentations.map(p=>p.cursor.toolCallId)).toEqual(['a','sub-a']);
   expect(q.enqueue(f.cursor(0,'a','done'),f.scope,f.project,1,t+10)).toBe(true);
   expect(q.enqueue(f.cursor(0,'a','done'),f.scope,f.project,1,t+11)).toBe(false);
   expect(q.enqueue(f.cursor(2,'b','done'),f.scope,f.project,1,t+11)).toBe(true);
   const update=q.advance(f.context(),t+12);
   expect(update.presentations[0].presentedAt).toBe(t);expect(update.presentations[0].cursor.phase).toBe('done');
   expect(q.advance(f.context(),t+150).presentations.map(p=>p.cursor.toolCallId)).toEqual(['b','sub-a']);
 });
 it('revalidates latest actual clip/track coordinates and rejects nonexistent, no-target, other-workspace, future/expired observations',()=>{
   const f=fixture(),q=new DraftCursorQueue();
   for(const e of [
     {...f.cursor(0,'bad-clip'),clipID:'missing'},
     {...f.cursor(0,'bad-track'),trackID:'missing'},
     {...f.cursor(0,'no-target'),targetKind:undefined},
     {...f.cursor(0,'bad-inspector'),targetKind:'inspector' as const,clipID:undefined},
     {...f.cursor(0,'other-project'),workspaceId:'elsewhere'},
     {...f.cursor(0,'old'),updatedAt:t-3001},
     {...f.cursor(0,'future'),updatedAt:t+251},
   ])expect(q.enqueue(e,f.scope,f.project,1,t)).toBe(false);
   expect(q.enqueue(f.cursor(0,'a'),f.scope,f.project,1,t)).toBe(true);
   expect(q.enqueue(f.cursor(1,'b'),f.scope,f.project,1,t)).toBe(true);
   expect(q.enqueue(f.cursor(2,'c'),f.scope,f.project,3,t)).toBe(true);
   const changed=cloneProject(f.project);changed.clips[0].start=1; // old target no longer matches
   const frame=q.advance(f.context(changed,2),t);
   expect(frame.presentations.map(p=>p.cursor.toolCallId)).toEqual(['b']);expect(frame.skipped).toBe(2);
   const deleted=cloneProject(changed);deleted.clips=deleted.clips.filter(c=>c.id!==f.clips[1].id);
   expect(currentDraftPresentation(frame.presentations[0],f.context(deleted,3),t+1)).toBe(false);
   expect(q.advance(f.context(deleted,3),t+1).presentations).toEqual([]);
 });
 it('does not resurrect canceled runs, clears on animation/visibility toggle, project/session/run change',()=>{
   const f=fixture(),q=new DraftCursorQueue();
   expect(q.enqueue(f.cursor(0,'a'),f.scope,f.project,1,t)).toBe(true);
   expect(q.enqueue(f.cursor(1,'b'),f.scope,f.project,1,t)).toBe(true);
   const first=q.advance(f.context(),t).presentations[0];
   q.invalidate(f.scope.sessionId,f.scope.operationId);
   expect(q.advance(f.context(),t+1).presentations).toEqual([]);
   expect(q.enqueue(f.cursor(2,'late'),f.scope,f.project,2,t+2)).toBe(false);
   for(const changed of [{sessionId:'session-b'},{operationId:'run-b'},{projectKey:'other-key'},{workspaceId:'other-workspace'},{enabled:false}] as Partial<DraftCursorContext>[]){
     const fresh=new DraftCursorQueue();fresh.enqueue(f.cursor(0,'new'),f.scope,f.project,1,t);
     fresh.advance(f.context(),t);
     const next=f.context(f.project,2,changed);
     expect(currentDraftPresentation(first,next,t+1)).toBe(false);
     expect(fresh.advance(next,t+1).presentations).toEqual([]);
     expect(fresh.advance(f.context(),t+2).presentations).toEqual([]);
   }
 });
 it('drains only done observations on explicitly successful reviewed draft, bounded and marked recent',()=>{
   const f=fixture(),q=new DraftCursorQueue();q.enqueue(f.cursor(0,'a','running'),f.scope,f.project,1,t);
   q.enqueue(f.cursor(1,'b','done'),f.scope,f.project,1,t);
   q.enqueue(f.cursor(2,'c','done'),f.scope,f.project,1,t);
   const terminal=f.context(f.project,2,{drainingUntil:t+DRAFT_CURSOR_SUCCESS_DRAIN_MS});
   const frame=q.advance(terminal,t);expect(frame.presentations[0].cursor.toolCallId).toBe('b');expect(frame.presentations[0].recentlyExecuted).toBe(true);
   expect(q.advance(terminal,t+150).presentations[0].cursor.toolCallId).toBe('c');
   expect(q.advance(terminal,t+DRAFT_CURSOR_SUCCESS_DRAIN_MS).presentations).toEqual([]);
 });
 it('recognizes only exact final host reviewed-draft success, never stale/cancelled/partial/committed outcomes',()=>{
   const f=fixture();
   const old:AgentSession={id:f.scope.sessionId,title:'fixture',provider:'codex',projectKey:f.scope.projectKey,status:'running',createdAt:t,updatedAt:t,activeRunId:f.scope.operationId,items:[],draft:{status:'none',summary:'',changedClips:0,changedAssets:0}};
   const next:AgentSession={...old,status:'idle',activeRunId:undefined,draft:{status:'previewing',runId:f.scope.operationId,partial:false,summary:'review',changedClips:1,changedAssets:0}};
   const receipt=reviewedDraftDrainScope(old,next,f.project,f.project,t);
   expect(receipt).toMatchObject({...f.scope,until:t+1200,project:f.project});
   for(const fail of [
     {...next,status:'error' as const},
     {...next,draft:{...next.draft,partial:true}},
     {...next,draft:{...next.draft,status:'committed' as const}},
     {...next,draft:{...next.draft,runId:'previous'}},
     {...next,projectKey:'wrong'},
     {...next,lastExecutionReceipt:{runId:f.scope.operationId,kind:'tools-no-change' as const,changed:false,toolIds:[],mutationToolIds:[]}},
   ])expect(reviewedDraftDrainScope(old,fail,f.project,f.project,t)).toBeUndefined();
   expect(reviewedDraftDrainScope(old,next,null,f.project,t)).toBeUndefined();
   expect(reviewedDraftDrainScope(old,next,f.project,{...f.project,workspace:{id:'other',name:'other'}},t)).toBeUndefined();
 });
 it('reports bounded overflow without fabricating a target; ordinary single-item linger preserved',()=>{
   const f=fixture(),q=new DraftCursorQueue();
   for(let i=0;i<DRAFT_CURSOR_QUEUE_LIMIT+4;i++)expect(q.enqueue(f.cursor(i%3,'tool-'+i),f.scope,f.project,1,t)).toBe(true);
   const frame=q.advance(f.context(),t);expect(frame.skipped).toBe(4);
   const ids=[frame.presentations[0].cursor.toolCallId];
   for(let i=1;i<DRAFT_CURSOR_QUEUE_LIMIT;i++)ids.push(q.advance(f.context(),t+150*i).presentations[0].cursor.toolCallId!);
   expect(ids).toEqual(Array.from({length:DRAFT_CURSOR_QUEUE_LIMIT},(_,i)=>'tool-'+i));
   expect(q.advance(f.context(),t+1800).presentations[0].cursor.toolCallId).toBe('tool-11');
   const single=new DraftCursorQueue();single.enqueue(f.cursor(1,'single'),f.scope,f.project,1,t);
   const p=single.advance(f.context(),t).presentations[0];
   expect(single.advance(f.context(),t+150).presentations[0]).toBe(p);
   expect(single.advance(f.context(),t+2199).presentations[0]).toBe(p);
   expect(single.advance(f.context(),t+2200).presentations).toEqual([]);
 });
});
