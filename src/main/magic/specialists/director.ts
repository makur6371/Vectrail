import {inspectOverlayLayout,requiresNonOcclusion,requestedPreservation,inspectPreservedBaseline} from '../overlayLayout';
/** Single writer director. Specialist artifacts never write store; no invisible
 * commit. Actual two deterministic supported mappings use shared MCP engine. */
import {randomUUID} from 'node:crypto';
import type {ProjectStore} from '../../state';
import type {Project} from '../../../shared/types';
import { callMCPTool } from '../../mcp/tools';
import { projectSignature,type SpecialistSnapshot } from './roles';
import {findConflicts,validateArtifact,type SpecialistArtifact,type PlanOp} from './plans';
import type {SpecialistAttempt} from './coordinator';

export interface PlanEntry{role:SpecialistArtifact['role'];sessionId:string;attemptId:string;operation:PlanOp}
export type TimelineMutation={clipId:string;trackId:string;start:number;end:number;kind:'created'|'updated'|'removed'};
export interface DirectorEvent{planId:string;workspaceId:string;role?:PlanEntry['role'];sessionId?:string;taskId?:string;stage:'draft-applying'|'draft-applied'|'draft-noop'|'committed'|'failed'|'discarded';scope:'draft'|'live';receipt?:{toolName:string;changes:TimelineMutation[]}}
export interface DirectorPlan{planId:string;workspaceId:string;revision:string;status:'ready'|'conflict'|'blocked';operations:PlanOp[];entries:PlanEntry[];conflicts:string[];pendingVisualReview:boolean}
export class SpecialistDirector {
 private preview?:{plan:DirectorPlan;draft:ProjectStore;receipts:DirectorEvent[]};
 private listeners=new Set<(e:DirectorEvent)=>void>();
 onEvent(fn:(e:DirectorEvent)=>void){this.listeners.add(fn);return()=>this.listeners.delete(fn);}
 private emit(e:DirectorEvent){for(const fn of this.listeners){try{fn(structuredClone(e));}catch{/* observer */}}}
 private changes(before:Project,after:Project):TimelineMutation[]{
  const prior=new Map(before.clips.map(c=>[c.id,c])),next=new Map(after.clips.map(c=>[c.id,c])),out:TimelineMutation[]=[];
  for(const [id,c] of next){const old=prior.get(id);if(!old||JSON.stringify(old)!==JSON.stringify(c))out.push({clipId:id,trackId:c.trackID,start:c.start,end:c.start+c.duration,kind:old?'updated':'created'});}
  for(const [id,c] of prior)if(!next.has(id))out.push({clipId:id,trackId:c.trackID,start:c.start,end:c.start+c.duration,kind:'removed'});
  return out;
 }
 private used=new Set<string>();
 constructor(private readonly store:ProjectStore,private readonly snapshot:SpecialistSnapshot,private readonly revision:()=>string){}
 private current(){return !this.store.isDraft&&this.store.project.workspace?.id===this.snapshot.workspaceId&&this.revision()===this.snapshot.revision&&projectSignature(this.store)===this.snapshot.projectSignature;}
 compose(attempts:readonly SpecialistAttempt[]):DirectorPlan{
  if(this.preview)throw Error('Finish existing director preview first');
  const artifacts:SpecialistArtifact[]=[];let invalid=false;
  for(const a of attempts){
   const artifact=a.artifact;
   if(a.status!=='proposed'||!artifact)continue;
   try{
    if(artifact.role!==a.role||artifact.attemptId!==a.attemptId||artifact.sessionId!==a.sessionId||artifact.workspaceId!==this.snapshot.workspaceId||artifact.revision!==this.snapshot.revision||artifact.operations.some(op=>op.kind!==a.role))throw Error('Wrong artifact identity');
    artifacts.push(validateArtifact(a.role,{summary:artifact.summary,operations:artifact.operations.map(({kind,...op})=>op)},this.snapshot,a.sessionId,a.attemptId));
   }catch{invalid=true;}
  }
  const blocked=invalid||!this.current()||!attempts.length||artifacts.length!==attempts.length||
   artifacts.some(a=>a.workspaceId!==this.snapshot.workspaceId||a.revision!==this.snapshot.revision)||new Set(artifacts.map(a=>a.role)).size!==artifacts.length;
  const conflicts=blocked?['Missing/stale specialist proposals or project changed']:findConflicts(artifacts);
  const entries=artifacts.flatMap(a=>a.operations.map(operation=>({role:a.role,sessionId:a.sessionId,attemptId:a.attemptId,operation}))).sort((a,b)=>('start'in a.operation?a.operation.start:0)-('start'in b.operation?b.operation.start:0));
  const operations=entries.map(e=>e.operation);
  return {planId:randomUUID(),workspaceId:this.snapshot.workspaceId,revision:this.snapshot.revision,status:blocked?'blocked':conflicts.length?'conflict':'ready',operations:structuredClone(operations),entries:structuredClone(entries),
   conflicts,pendingVisualReview:operations.some(o=>o.kind==='motion')};
 }
 /** Prepare a real isolated draft. Motion candidate proposals are intentionally
  * plan-only until resource parameters/evidence can be verified through the
  * existing resource contract. Never silently apply unsafe defaults. */
 async prepare(attempts:readonly SpecialistAttempt[]):Promise<{plan:DirectorPlan;project?:Project}>{
  const plan=this.compose(attempts);
  if(plan.status!=='ready'||plan.pendingVisualReview)return {plan};
  const draft=this.store.createDraftClone(),receipts:DirectorEvent[]=[];
  try{
   // Allocate only required lanes on the isolated draft. add_clip requires an
   // existing track; add_title's implicit track allocation caps at V16.
   // Materials below captions regardless of operation time order.
   const hasMaterial=plan.operations.some(o=>o.kind==='material'),hasSubtitle=plan.operations.some(o=>o.kind==='subtitle');
   if(draft.project.videoTracks.length+Number(hasMaterial)+Number(hasSubtitle)>16)throw Error('No dedicated specialist video lane available');
   const allocate=async()=>{const before=draft.project.videoTracks.length;
    await callMCPTool('add_track',{kind:'video'},draft,'Specialist Director');
    if(draft.project.videoTracks.length!==before+1)throw Error('Failed to create dedicated specialist video lane');
    return 'V'+(before+1);
   };
   const materialTrack=hasMaterial?await allocate():undefined,subtitleTrack=hasSubtitle?await allocate():undefined;
   for(const entry of plan.entries){
    const op=entry.operation;
    const identity={planId:plan.planId,workspaceId:plan.workspaceId,role:entry.role,sessionId:entry.sessionId,taskId:entry.attemptId};
    const before=structuredClone(draft.project);
    const toolName=op.kind==='subtitle'?'add_title':op.kind==='audio'?'set_audio':op.kind==='material'?'add_clip':'unsupported';
    this.emit({...identity,stage:'draft-applying',scope:'draft'});
    if(!this.current())throw Error('Project changed while preparing director draft');
    const result=op.kind==='subtitle'?await callMCPTool('add_title',{text:op.text,start:op.start,duration:op.end-op.start,track:subtitleTrack,x:0.5,y:0.83,size:54},draft,'Specialist Director'):
     op.kind==='audio'?await callMCPTool('set_audio',{clip_id:op.clipId,gain_db:op.gainDb},draft,'Specialist Director'):
     op.kind==='material'?await callMCPTool('add_clip',{asset_id:op.assetId,start:op.start,duration:op.end-op.start,source_start:op.sourceStart,track:materialTrack},draft,'Specialist Director'):undefined;
    if(!result)throw Error('Unsupported director operation');
    for(const b of result)if(b.type==='text'){let json:any;try{json=JSON.parse(b.text);}catch{/* tool text */}if(json?.ok===false)throw Error('Director tool refused');}
    if(op.kind==='material'&&op.scale!==undefined){
     const created=draft.project.clips.find(c=>!before.clips.some(o=>o.id===c.id)&&c.kind!=='audio'&&c.assetID===op.assetId);
     if(!created)throw Error('Material placement did not create actual visual clip');
     await callMCPTool('set_transform',{clip_id:created.id,scale:op.scale,x:op.x,y:op.y},draft,'Specialist Director');
    }
    const changes=this.changes(before,draft.project);
    const event:DirectorEvent={...identity,stage:changes.length?'draft-applied':'draft-noop',scope:'draft',...(changes.length?{receipt:{toolName,changes}}:{})};
    if(changes.length)receipts.push(event);this.emit(event);
   }
   if(!this.current())throw Error('Project changed during review preparation');
   const scope=requestedPreservation((this.snapshot.userBrief??'')+' '+this.snapshot.motion.brief);
   if(scope!=='none'&&!inspectPreservedBaseline(this.store.project,draft.project,scope).ok){draft.dispose();return {plan:{...plan,status:'blocked',conflicts:['未满足保留原片要求：原片段、素材或轨道发生变化；未应用草稿。']}};}
   const layout=inspectOverlayLayout(this.store.project,draft.project);
   if(requiresNonOcclusion((this.snapshot.userBrief??'')+' '+this.snapshot.motion.brief)&&(layout.issues.length||layout.unknown.length||layout.truncated)){
    draft.dispose();
    return {plan:{...plan,status:'blocked',conflicts:['未满足不遮挡要求：上层素材几何覆盖原有标题或无法核验；请指定缩放与位置后重新提案。'],pendingVisualReview:plan.pendingVisualReview}};
   }
   this.preview={plan:structuredClone(plan),draft,receipts};
   return {plan,project:structuredClone(draft.project)};
  }catch(error){this.emit({planId:plan.planId,workspaceId:plan.workspaceId,stage:'failed',scope:'draft'});draft.dispose();throw error;}
 }
 /** Trusted main UI only, explicit exact planId/revision approval. */
 review(planId:string,revision:string,approval:boolean,scheduleAutomaticSave=true,actor='cloud'):boolean {
  const p=this.preview;
  if(!p||p.plan.planId!==planId||p.plan.revision!==revision||this.used.has(planId))throw Error('No matching unconsumed director draft');
  this.used.add(planId);this.preview=undefined;
  try{if(!approval){this.emit({planId,workspaceId:p.plan.workspaceId,stage:'discarded',scope:'draft'});return false;}
   if(!this.current())throw Error('Project changed; discard stale draft');
   const before=structuredClone(this.store.project);this.store.commitMagicProject(p.draft.project,'Specialist coordination draft',actor,scheduleAutomaticSave);
   const actual=this.changes(before,this.store.project);
   for(const event of p.receipts){const changes=event.receipt!.changes.flatMap(c=>actual.filter(x=>x.clipId===c.clipId));if(changes.length)this.emit({...event,stage:'committed',scope:'live',receipt:{toolName:event.receipt!.toolName,changes}});}
   return true;
  }catch(error){this.emit({planId,workspaceId:p.plan.workspaceId,stage:'failed',scope:'draft'});throw error;}
  finally{p.draft.dispose();}
 }
 cancel(){if(this.preview){this.preview.draft.dispose();this.preview=undefined;}}
}
