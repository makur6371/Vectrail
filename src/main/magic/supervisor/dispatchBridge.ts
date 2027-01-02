/** Structural adapter to the real existing AgentSessionManager and workspace
 * service. It does not start another runtime. Production IPC injection remains
 * an explicit next step, so this file never imports global app instances. */
import type { AgentTask, Lease, SupervisorKernel } from './kernel';
import type { SupervisorCheckpointStore } from './persistence';
import {captureDirectorHandoff,matchesDirectorHandoff,type DirectorHandoffIdentity} from '../../../shared/workbenchHandoff';
import type {NativeProviderBinding} from '../../../shared/providerProfiles';
import type {AgentExecutionReceipt} from '../../../shared/agentTypes';
import type {FreshDirectorRecoveryAuthorization} from '../fullPiSession';
export interface WorkspaceTarget { workspaceId:string;revision:string;canonicalProjectPath:string }
export interface WorkspacePort { resolveProject(id:string):WorkspaceTarget }
export interface WorkspaceGuard { assertCurrent():void; release():void }
export interface WorkspaceLeasePort {
  // Main UI/store owner acquires the actual project-switch/mutation lock,
  // validates saved revision and active live snapshot, and opens explicitly
  // authorized target if clean; no arbitrary path accepted by the model.
  acquire(target:WorkspaceTarget):Promise<WorkspaceGuard>|WorkspaceGuard;
}
export interface ManagerSession<P extends string> {
  id:string;provider:P;projectKey:string;model?:string;effort?:string;nativeBinding?:NativeProviderBinding;nativeBindingVersion?:number;
  status:'idle'|'running'|'waiting_approval'|'error';
  activeRunId?:string;
  lastExecutionReceipt?:AgentExecutionReceipt;
  items?:readonly {kind:string;id:string;toolName?:string;status?:string;statusText?:string;done?:boolean;draft?:{runId?:string;status:string}}[];
  draft:{status:'none'|'previewing'|'committed'|'discarded';summary?:string;partial?:boolean;runId?:string;partialRecovery?:unknown};
}
export interface ManagerPort<P extends string,S extends ManagerSession<P>> {
  getSession(id:string):S|undefined;
  sendTurn(input:{sessionId:string;provider:P;prompt:string;selectedClipIds:string[];reviewBeforeCommit:true;autoApprove:false},specialistGrant?:boolean,attachmentContext?:string,requireDraft?:boolean,trustedUserWebPrompt?:string,recoveryAuthorization?:FreshDirectorRecoveryAuthorization):Promise<S>;
  cancelActiveRun(id:string):boolean;
  commitDraft(id:string):{ok:boolean;message:string};
  commitAndSaveDraft?(id:string):{ok:boolean;saved:boolean;message:string;savedRevision?:string};
  discardDraft(id:string):{ok:boolean;message:string};
  onEvent(fn:(e:{type:string;session?:S})=>void):()=>void;
}
export interface DispatchAuthorizationPort<P extends string,S extends ManagerSession<P>> {
  // Host must independently pin approved binding (provider account, model,
  // workspace/revision, task, budget) to a user-originated dispatch. An agent
  // prompt/task approval alone is not permission to charge an arbitrary route.
  assertApproved(task:AgentTask,session:S):void;
}
export type DispatchEvent={taskId:string;phase:'preparing'|'running'|'waiting_approval'|'review'|'stopping'|'finished'|'blocked'|`tool-running:${string}`|`tool-completed:${string}`|`tool-error:${string}`|`director-budget:${number}`;callKey?:string;state?:AgentTask['state']};
type Active={lease:Lease;task:AgentTask;guard?:WorkspaceGuard;unsubscribe?:()=>void;preview:boolean;running:boolean;stopped:boolean;resultRefs?:string[];handoff?:DirectorHandoffIdentity;previewRunId?:string};

export class SupervisorDispatchBridge<P extends string,S extends ManagerSession<P>>{
  private active?:Active;
  private listeners=new Set<(e:DispatchEvent)=>void>();
  constructor(private readonly kernel:SupervisorKernel,private readonly workspaces:WorkspacePort,private readonly lock:WorkspaceLeasePort,
    private readonly manager:ManagerPort<P,S>,private readonly persistence:Pick<SupervisorCheckpointStore,'save'>,private readonly authorization:DispatchAuthorizationPort<P,S>){}
  onEvent(fn:(e:DispatchEvent)=>void){this.listeners.add(fn);return()=>this.listeners.delete(fn);}
  private emit(e:DispatchEvent){for(const fn of this.listeners){try{fn(e);}catch{/* listeners cannot change execution */}}}
  private save(){this.persistence.save(this.kernel.checkpoint());}
  private end(a:Active,ok:boolean,summary:string,reviewOutcome?:'discarded'|'committed-unsaved'|'saved',executionOutcome?:'not-executed'|'no-change',verifiedSavedRevision?:string):AgentTask {
    // Clear transport callback and host lock, even if persistence fails after
    // final state, without falsely claiming the checkpoint write succeeded.
    const finished=this.kernel.finish(a.lease,{ok,summary,reviewOutcome,executionOutcome,verifiedSavedRevision,resultRefs:a.resultRefs});
    try{this.save();return finished;}
    finally{
      a.unsubscribe?.();
      try{a.guard?.release();}finally{if(this.active===a)this.active=undefined;this.emit({taskId:a.task.id,phase:'finished',state:finished.state});}
    }
  }
  /** Main host calls after a user-authorized delegate was enqueued and approved.
   * No new session is created implicitly; missing/retired existing session fails. */
  async runNext(specialistGrant=false):Promise<AgentTask|undefined>{
    if(this.active)return;
    const lease=this.kernel.startNext();
    if(!lease){this.save();return;}
    const task=this.kernel.get(lease.taskId)!;
    const a:Active={lease,task,preview:false,running:false,stopped:false};this.active=a;
    this.emit({taskId:task.id,phase:'preparing'});
    // These are host-owned phase codes, never raw exception/provider text.
    let failure='派单检查点无法安全保存，未启动导演。';
    let invoked=false,previousDraftRunId:string|undefined;
    try {
      this.save(); // Fail closed before any runtime/provider invocation.
      failure='项目身份或已批准版本已变化，未启动导演。';
      const target=this.workspaces.resolveProject(task.workspace.workspaceId);
      if(target.workspaceId!==task.workspace.workspaceId||target.revision!==task.workspace.revision)throw Error('Workspace revision changed');
      failure='项目编辑锁未能安全取得或工程已变动，未启动导演。';
      a.guard=await this.lock.acquire(target);
      a.guard.assertCurrent();
      if(a.stopped)return this.end(a,false,'Task cancelled before model invocation.');
      failure='原导演历史无法安全读取，未启动导演。';
      const session=this.manager.getSession(task.sessionId);
      if(!session||session.projectKey!==target.canonicalProjectPath||String(session.provider)==='local'){
        failure='原导演会话不存在、属于其他工程或旧运行时已停用，未启动导演。';throw Error('Director session scope unavailable');
      }
      // An error is a terminal historical outcome, not an active run. A
      // newly authorized exact task may continue the same durable session.
      // Never alter historical messages, recover a previous draft implicitly,
      // or reinterpret a genuinely running/waiting session as free.
      if((session.status!=='idle'&&session.status!=='error')||session.activeRunId){
        failure='原导演仍在运行或等待授权，请先结束当前任务。';throw Error('Director session still active');
      }
      if(session.draft.status==='previewing'||session.draft.partialRecovery){
        failure='原导演仍有待审草稿或中断检查点，请先明确恢复、审阅或放弃。';throw Error('Director has a prior unresolved draft');
      }
      previousDraftRunId=session.draft.runId;
      failure='已批准的模型、账号、项目或版本绑定无法验证，请重新确认配置；未启动导演。';
      this.authorization.assertApproved(task,session);
      a.handoff=captureDirectorHandoff(task,target,session);
      const previousReceiptRunId=session.lastExecutionReceipt?.runId;
      const priorTools=new Set((session.items??[]).filter(i=>i.kind==='tool').map(i=>i.id));const seen=new Map<string,string>();let lastBudget='';
      a.unsubscribe=this.manager.onEvent(e=>{
        if(e.type!=='session_updated'||!e.session||!matchesDirectorHandoff(a.handoff!,task,target,e.session)||this.active!==a||a.stopped)return;
        if(e.session.status==='waiting_approval')this.emit({taskId:task.id,phase:'waiting_approval'});
        else if(e.session.status==='running'){const item=e.session.items?.filter(i=>i.kind==='tool'&&!priorTools.has(i.id)).at(-1);if(item&&item.toolName&&/^[a-z_]{1,80}$/.test(item.toolName)&&['running','done','error'].includes(item.status??'')&&seen.get(item.id)!==item.status){seen.set(item.id,item.status!);const phase=item.status==='done'?'tool-completed':item.status==='error'?'tool-error':'tool-running';this.emit({taskId:task.id,phase:`${phase}:${item.toolName}`,callKey:item.id});}const progress=e.session.items?.filter(i=>i.kind==='progress'&&!i.done).at(-1),m=progress?.statusText?.match(/剩余预算约 (\d{1,3})秒/);if(m&&m[1]!==lastBudget){lastBudget=m[1];this.emit({taskId:task.id,phase:`director-budget:${Math.min(600,Number(m[1]))}`});}}
      });
      failure='项目编辑锁或版本在启动前变化，未启动导演。';
      a.guard.assertCurrent();if(!matchesDirectorHandoff(a.handoff,task,target,this.manager.getSession(task.sessionId)))throw Error('Director identity changed');a.running=true;this.emit({taskId:task.id,phase:'running'});
      failure='导演回合无法安全启动或执行；检查原模型连接、会话和项目状态。不会自动重试。';invoked=true;
      const result=await this.manager.sendTurn({sessionId:session.id,provider:session.provider,prompt:task.instruction,selectedClipIds:[],reviewBeforeCommit:true,autoApprove:false},specialistGrant,undefined,true,undefined,'approved-dispatch');
      a.running=false;
      if(!matchesDirectorHandoff(a.handoff,task,target,result)||!matchesDirectorHandoff(a.handoff,task,target,this.manager.getSession(task.sessionId))){
        const current=this.manager.getSession(task.sessionId);if(current?.draft.status==='previewing'&&current.draft.runId!==previousDraftRunId&&current.draft.runId===result.draft.runId)this.manager.discardDraft(task.sessionId);
        return this.end(a,false,'Project Agent session binding changed unexpectedly.');
      }
      if(a.stopped){if(result.draft.status==='previewing')this.manager.discardDraft(session.id);return this.end(a,false,'Task cancelled. Uncommitted draft discarded.');}
      failure='导演返回时工程或编辑锁已变化，未确认剪辑结果。';
      a.guard.assertCurrent();
      const receipt=result.lastExecutionReceipt;
      const freshReceipt=receipt&&receipt.runId!==previousReceiptRunId&&receipt.runId!==previousDraftRunId;
      const actualTools=freshReceipt?receipt.toolIds.filter(id=>!priorTools.has(id)&&result.items?.some(i=>i.kind==='tool'&&i.id===id&&i.status==='done')):[];
      if(freshReceipt&&(receipt.kind==='text-only'||receipt.kind==='tools-no-change')){
        a.resultRefs=actualTools.slice(0,19);
        const noTools=receipt.kind==='text-only'&&actualTools.length===0;
        return this.end(a,false,noTools?'未执行：模型仅返回文字，没有本轮真实工具成果或可审阅草稿。正式时间线未修改，不会自动重试。':'本轮有工具记录，但未产生可核验的剪辑变更和新待审草稿。正式时间线未修改，不会自动重试。',undefined,noTools?'not-executed':'no-change');
      }
      if(result.status==='error')return this.end(a,false,'导演实际回合失败，详见原项目对话；没有自动重试或确认保存。');
      if(result.status!=='idle')return this.end(a,false,'Project Agent returned without finishing.');
      if(result.draft.status==='previewing'){
        if(!freshReceipt||!receipt.changed||!['draft','partial-draft'].includes(receipt.kind)||receipt.runId!==result.draft.runId||!receipt.mutationToolIds.some(id=>actualTools.includes(id))||!result.items?.some(i=>i.kind==='draft'&&i.draft?.runId===receipt.runId&&i.draft.status==='previewing')){
          if(result.draft.runId!==previousDraftRunId)this.manager.discardDraft(session.id);
          return this.end(a,false,'未找到本轮真实工具与新草稿的对应回执，未确认剪辑结果。',undefined,'no-change');
        }
        failure='实际草稿的待审检查点未能安全保存；未应用正式项目。';
        a.resultRefs=[receipt.runId,...actualTools.slice(0,19)];a.preview=true;a.previewRunId=result.draft.runId;this.kernel.markPendingReview(a.lease,result.draft.partial===true,a.resultRefs);this.save();this.emit({taskId:task.id,phase:'review'});
        return this.kernel.get(task.id);
      }
      return this.end(a,false,'未执行：没有本轮真实剪辑草稿回执，未确认完成。正式时间线未修改，不会自动重试。',undefined,'not-executed');
    } catch {
      // Do not expose dependency/provider exception content to the supervisor.
      if(this.active!==a)throw Error('Checkpoint or lock finalization failed');
      a.running=false;
      // A preflight rejection must not destroy the prior user's preview.
      // Discard only a new draft from this exact invocation, if any.
      if(invoked){try{const current=this.manager.getSession(task.sessionId);if(current?.draft.status==='previewing'&&current.draft.runId!==previousDraftRunId)this.manager.discardDraft(task.sessionId);}catch{/* original failure remains; no unsafe replay */}}
      this.emit({taskId:task.id,phase:'blocked'});
      return this.end(a,false,failure);
    }
  }
  /** Trusted UI's explicit review action. Do not offer this tool to a model. */
  resolveReview(taskId:string,decision:'commit'|'commit-save'|'discard'):AgentTask{
    const a=this.active;
    if(!a||a.task.id!==taskId||!a.preview||a.running||a.stopped)throw Error('No matching preview');
    try{
      a.guard!.assertCurrent();
      const target=this.workspaces.resolveProject(a.task.workspace.workspaceId);
      const current=this.manager.getSession(a.task.sessionId);
      if(!a.handoff||!matchesDirectorHandoff(a.handoff,a.task,target,current)||current?.draft.status!=='previewing'||current.draft.runId!==a.previewRunId)throw Error('Workspace, model epoch or reviewed draft changed');
    }catch{
      const current=this.manager.getSession(a.task.sessionId);
      const owned=current?.draft.status==='previewing'&&current.draft.runId===a.previewRunId;
      if(owned)this.manager.discardDraft(a.task.sessionId);
      return this.end(a,false,owned?'Workspace or model binding changed before review. Matching uncommitted draft discarded.':'Workspace or preview changed before review. No unrelated draft was modified.');
    }
    const partial=this.manager.getSession(a.task.sessionId)?.draft.partial===true;
    if(decision==='commit-save'){
      const result=this.manager.commitAndSaveDraft?.(a.task.sessionId);
      if(!result?.ok)throw Error(result?.message??'Apply and save unavailable; review is preserved.');
      if(result.saved&&result.savedRevision){
        const current=this.workspaces.resolveProject(a.task.workspace.workspaceId);
        if(current.revision===result.savedRevision)return this.end(a,true,result.message,'saved',undefined,result.savedRevision);
        return this.end(a,false,'Saved revision changed before host receipt; inspect the actual project, no automatic retry.');
      }
      return this.end(a,true,result.message,'committed-unsaved');
    }
    const result=decision==='commit'?this.manager.commitDraft(a.task.sessionId):this.manager.discardDraft(a.task.sessionId);
    if(!result.ok)return this.end(a,false,'Project Agent could not finalize the preview.');
    return this.end(a,true,decision==='commit'?(partial?'已应用经核验的部分草稿；任务仍未完整交付，保存和导出需独立确认。':'User committed Project Agent draft to the current timeline. Saving/export remain separate.'):'User discarded proposed draft. Timeline unchanged.',decision==='commit'?'committed-unsaved':'discarded');
  }
  stop(taskId:string):AgentTask{
    const a=this.active;
    if(a?.task.id!==taskId){const t=this.kernel.cancel(taskId);this.save();return t;}
    const t=this.kernel.cancel(taskId);a.stopped=true;this.emit({taskId,phase:'stopping'});
    // Persistence failure must not stop cancellation of a running model.
    try{this.save();}finally{if(a.running)this.manager.cancelActiveRun(a.task.sessionId);}
    if(a.preview){
      const current=this.manager.getSession(a.task.sessionId);
      if(current?.draft.status!=='previewing'||current.draft.runId!==a.previewRunId)return this.end(a,false,'Reviewed draft identity changed; no unrelated draft was modified.');
      const result=this.manager.discardDraft(a.task.sessionId);
      if(!result.ok)throw Error('Draft cancellation not confirmed; host lock retained');
      return this.end(a,false,'Uncommitted draft cancelled.','discarded');
    }
    return t; // runNext releases only after manager acknowledges stop by settling.
  }
}
