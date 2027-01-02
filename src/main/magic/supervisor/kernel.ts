/** Prototype: pure coordination state, no model runtime, filesystem, IPC, or process. */
import { randomUUID, createHash } from 'node:crypto';
import { capabilityFor, requiresApproval, type Role } from './capabilities';

export type WorkspaceRef={workspaceId:string;revision:string};
export type TaskState='queued'|'waiting-approval'|'running'|'cancel-requested'|'cancelled'|'succeeded'|'failed'|'conflict'|'interrupted';
export type ReviewOutcome='pending-review'|'discarded'|'committed-unsaved'|'saved'|'interrupted'|'not-required';
export type Handoff={summary:string;resultRefs:string[]};
export type SessionRef={sessionId:string;workspaceId:string;historyRef:string;checkpoint?:Handoff};
export type AgentTask={id:string;sessionId:string;previousTaskId?:string;workspace:WorkspaceRef;requestedBy:string;instruction:string;state:TaskState;createdAt:number;updatedAt:number;handoff?:Handoff;reviewOutcome?:ReviewOutcome;executionOutcome?:'not-executed'|'no-change';partial?:boolean};
export type ApprovalRecord={id:string;role:Role;capabilityId:string;taskId:string;workspaceId:string;revision:string;fingerprint:string;state:'pending'|'approved'|'denied'|'consumed'|'expired';requestedAt:number;expiresAt:number};
export type Lease={taskId:string;workspace:WorkspaceRef;token:string};
export type TrustedWorkspaceLookup=(workspaceId:string)=>WorkspaceRef|undefined;
const bounded=(x:unknown,n:number)=>typeof x==='string'&&x.trim().length>0&&x.length<=n;
function assertHandoff(h:Handoff){
  if(!bounded(h.summary,1600)||!Array.isArray(h.resultRefs)||h.resultRefs.length>20||h.resultRefs.some(x=>!bounded(x,200)))throw Error('Invalid bounded result handoff');
}
const clone=<T>(x:T):T=>structuredClone(x);
const fingerprint=(parts:string[])=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const terminal=new Set<TaskState>(['cancelled','succeeded','failed','conflict','interrupted']);
function assertWorkspace(ref:WorkspaceRef){if(!bounded(ref.workspaceId,200)||!bounded(ref.revision,200)) throw Error('Invalid workspace reference');}

export class SupervisorKernel {
  private readonly sessions=new Map<string,SessionRef>();
  private readonly tasks=new Map<string,AgentTask>();
  private readonly approvals=new Map<string,ApprovalRecord>();
  // Deliberately single active operation globally for initial release.
  private lease?:Lease;
  constructor(private readonly lookup:TrustedWorkspaceLookup,private readonly now:()=>number=Date.now){}
  /** Bridge registers the stable ID of a real existing Agent session; no new
   * worker or parallel chat context is created by this kernel. */
  bindSession(ref:SessionRef):SessionRef {
    if(!bounded(ref.sessionId,200)||!bounded(ref.workspaceId,200)||!bounded(ref.historyRef,200))throw Error('Invalid session reference');
    if(!this.lookup(ref.workspaceId))throw Error('Unknown workspace');
    const old=this.sessions.get(ref.sessionId);
    if(old&&(old.workspaceId!==ref.workspaceId||old.historyRef!==ref.historyRef))throw Error('Session workspace/history is immutable');
    if(old)return clone(old);
    const clean={sessionId:ref.sessionId,workspaceId:ref.workspaceId,historyRef:ref.historyRef};
    this.sessions.set(clean.sessionId,clean);return clone(clean);
  }
  getSession(sessionId:string){const s=this.sessions.get(sessionId);return s&&clone(s);}
  /** Data for an eventual atomic app-owned persistence adapter. No credentials,
   * raw tool calls, lease tokens or executable model messages included. */
  checkpoint(){return {sessions:[...this.sessions.values()].map(clone),tasks:this.list()};}
  /** Only trusted local app state should be restored. Any unfinished task is
   * interrupted and requires a fresh explicit dispatch; do not resume on boot. */
  restore(snapshot:ReturnType<SupervisorKernel['checkpoint']>):void {
    if(this.tasks.size||this.sessions.size||this.lease)throw Error('Restore only into empty kernel');
    for(const session of snapshot.sessions){
      // A removed project may retain readable historical session refs. It must
      // not be rebound or dispatched unless the real workspace resolves again.
      if(!bounded(session.sessionId,200)||!bounded(session.workspaceId,200)||!bounded(session.historyRef,200)||this.sessions.has(session.sessionId))throw Error('Invalid checkpoint session');
      const ref={sessionId:session.sessionId,workspaceId:session.workspaceId,historyRef:session.historyRef};
      this.sessions.set(ref.sessionId,ref);
      if(session.checkpoint) {
        assertHandoff(session.checkpoint);
        this.sessions.get(ref.sessionId)!.checkpoint=clone(session.checkpoint);
      }
    }
    for(const task of snapshot.tasks){
      const session=this.sessions.get(task.sessionId);assertWorkspace(task.workspace);
      if(!session||session.workspaceId!==task.workspace.workspaceId||!bounded(task.id,200)||this.tasks.has(task.id)||!bounded(task.instruction,8000)||!bounded(task.requestedBy,200))throw Error('Invalid checkpoint task');
      if(task.handoff)assertHandoff(task.handoff);
      const state=terminal.has(task.state)?task.state:'interrupted';
      const legacyReview=task.state==='succeeded'?(task.handoff?.summary==='User discarded proposed draft. Timeline unchanged.'?'discarded':task.handoff?.summary==='User committed Project Agent draft to the current timeline. Saving/export remain separate.'?'committed-unsaved':'not-required'):undefined;
      const reviewOutcome=state==='interrupted'&&task.reviewOutcome==='pending-review'?'interrupted':task.reviewOutcome??legacyReview;
      this.tasks.set(task.id,{...clone(task),state,...(reviewOutcome?{reviewOutcome}:{})});
    }
  }
  list(){return [...this.tasks.values()].map(clone);}
  get(id:string){const t=this.tasks.get(id);return t&&clone(t);}
  approvalList(){return [...this.approvals.values()].map(clone);}
  private task(id:string){const t=this.tasks.get(id);if(!t)throw Error('Unknown task');return t;}
  private change(t:AgentTask,state:TaskState){t.state=state;t.updatedAt=this.now();}
  private fresh(ref:WorkspaceRef){const actual=this.lookup(ref.workspaceId);return actual?.workspaceId===ref.workspaceId&&actual.revision===ref.revision;}
  enqueue(input:{workspace:WorkspaceRef;sessionId:string;requestedBy:string;instruction:string;previousTaskId?:string}):AgentTask {
    assertWorkspace(input.workspace);
    if(!bounded(input.requestedBy,200)||!bounded(input.instruction,8000))throw Error('Invalid task request');
    if(!this.fresh(input.workspace)) throw Error('Workspace revision changed or missing');
    const session=this.sessions.get(input.sessionId);
    if(!session||session.workspaceId!==input.workspace.workspaceId)throw Error('Session is not bound to this workspace');
    if(input.previousTaskId) {
      const prior=this.task(input.previousTaskId);
      if(prior.sessionId!==input.sessionId||!terminal.has(prior.state))throw Error('Cannot resume another session or active task');
    }
    const task:AgentTask={id:randomUUID(),sessionId:input.sessionId,previousTaskId:input.previousTaskId,workspace:clone(input.workspace),requestedBy:input.requestedBy,instruction:input.instruction,
      state:'waiting-approval',createdAt:this.now(),updatedAt:this.now()};
    this.tasks.set(task.id,task);return clone(task);
  }
  /** Trusted UI/broker creates approval records. Never callable directly from models. */
  requestApproval(input:{taskId:string;role:Role;capabilityId:string;canonicalPayload:string;ttlMs?:number}):ApprovalRecord {
    const task=this.task(input.taskId);
    if(terminal.has(task.state)||task.state==='cancel-requested')throw Error('Task is no longer active');
    const cap=capabilityFor(input.role,input.capabilityId);
    if(!cap||!requiresApproval(cap)||!bounded(input.canonicalPayload,4000))throw Error('Unknown/invalid approval request');
    if(!this.fresh(task.workspace))throw Error('Workspace changed');
    const ttl=input.ttlMs??600000;if(!Number.isInteger(ttl)||ttl<1000||ttl>3600000)throw Error('Invalid expiry');
    const record:ApprovalRecord={id:randomUUID(),role:input.role,capabilityId:input.capabilityId,taskId:task.id,
      workspaceId:task.workspace.workspaceId,revision:task.workspace.revision,
      fingerprint:fingerprint([input.role,input.capabilityId,task.id,task.workspace.workspaceId,task.workspace.revision,input.canonicalPayload]),
      state:'pending',requestedAt:this.now(),expiresAt:this.now()+ttl};
    this.approvals.set(record.id,record);return clone(record);
  }
  /** Trusted UI only. Returns immutable audit metadata; no raw payload or credentials stored. */
  decideApproval(id:string,approve:boolean):ApprovalRecord {
    const r=this.approvals.get(id);if(!r||r.state!=='pending')throw Error('Approval is not pending');
    const t=this.task(r.taskId);
    if(this.now()>=r.expiresAt||terminal.has(t.state)||t.state==='cancel-requested'||!this.fresh(t.workspace))r.state='expired';
    else r.state=approve?'approved':'denied';
    if(r.capabilityId==='task.delegate'&&r.state==='denied'&&t.state==='waiting-approval')this.change(t,'cancelled');
    return clone(r);
  }
  private consume(id:string,input:{role:Role;capabilityId:string;task:AgentTask;canonicalPayload:string}) {
    const r=this.approvals.get(id),t=input.task;
    if(!r||r.state!=='approved')throw Error('Explicit approval required');
    if(this.now()>=r.expiresAt){r.state='expired';throw Error('Approval expired');}
    const expected=fingerprint([input.role,input.capabilityId,t.id,t.workspace.workspaceId,t.workspace.revision,input.canonicalPayload]);
    if(r.fingerprint!==expected||!this.fresh(t.workspace))throw Error('Approval scope mismatch or stale workspace');
    r.state='consumed';
  }
  /** Authorization once per delegated model task, not every normal timeline edit. */
  authorizeDelegate(taskId:string,approvalId:string):AgentTask {
    const t=this.task(taskId);if(t.state!=='waiting-approval')throw Error('Task is not awaiting dispatch approval');
    this.consume(approvalId,{role:'supervisor',capabilityId:'task.delegate',task:t,canonicalPayload:t.instruction});
    this.change(t,'queued');return clone(t);
  }
  /** Trusted scheduling bridge requests one immutable lease. No model calls here. */
  startNext():Lease|undefined {
    if(this.lease)return;
    for(const t of this.tasks.values()){
      if(t.state!=='queued')continue;
      if(!this.fresh(t.workspace)){this.change(t,'conflict');continue;}
      this.change(t,'running');
      this.lease={taskId:t.id,workspace:clone(t.workspace),token:randomUUID()};
      return clone(this.lease);
    }
  }
  private validateLease(l:Lease):AgentTask {
    if(!this.lease||this.lease.taskId!==l.taskId||this.lease.token!==l.token||
      this.lease.workspace.workspaceId!==l.workspace.workspaceId||this.lease.workspace.revision!==l.workspace.revision)throw Error('Stale or mismatched task lease');
    return this.task(l.taskId);
  }
  /** Final capability check BEFORE dispatcher. Runtime must still apply tool-specific policy. */
  authorizeProjectOperation(l:Lease,capabilityId:string,canonicalPayload:string,approvalId?:string):void {
    const t=this.validateLease(l);
    if(t.state!=='running'||!this.fresh(t.workspace))throw Error('Task stopped or workspace changed');
    const c=capabilityFor('project',capabilityId);
    if(!c)throw Error('Capability is not allowed for project role');
    if(requiresApproval(c)){
      if(!approvalId)throw Error('Explicit approval required');
      this.consume(approvalId,{role:'project',capabilityId,task:t,canonicalPayload});
    }
  }
  cancel(id:string):AgentTask {
    const t=this.task(id);
    if(t.state==='running')this.change(t,'cancel-requested');
    else if(t.state==='queued'||t.state==='waiting-approval')this.change(t,'cancelled');
    else if(t.state!=='cancel-requested')throw Error('Task already finished');
    // Running cancellation retains global lease until adapter acknowledges process stop.
    return clone(t);
  }
  /** Adapter must verify/commit any real draft independently. This prototype only
   * records bounded handoff before any actual commit, never claims editing completed. */
  markPendingReview(l:Lease,partial=false,resultRefs?:string[]):AgentTask{
    const t=this.validateLease(l);if(t.state!=='running'||t.reviewOutcome)throw Error('Task is not awaiting its first actual review');t.reviewOutcome='pending-review';if(resultRefs){const evidence={summary:'Actual draft awaits review; live timeline unchanged.',resultRefs};assertHandoff(evidence);t.handoff=clone(evidence);}if(partial)t.partial=true;t.updatedAt=this.now();return clone(t);
  }
  /** Trusted host only after correlated durable project-save receipt. */
  recordVerifiedSaved(id:string):AgentTask{
    const t=this.task(id);if(t.state!=='succeeded'||t.reviewOutcome!=='committed-unsaved')throw Error('No committed review awaiting verified save');t.reviewOutcome='saved';t.updatedAt=this.now();return clone(t);
  }
  finish(l:Lease,result:{ok:boolean;summary:string;resultRefs?:string[];reviewOutcome?:'discarded'|'committed-unsaved'|'saved';verifiedSavedRevision?:string;executionOutcome?:'not-executed'|'no-change'}):AgentTask {
    const t=this.validateLease(l);
    assertHandoff({summary:result.summary,resultRefs:result.resultRefs??[]});
    if(result.executionOutcome&&result.ok)throw Error('Unexecuted editing task cannot succeed');
    if(result.reviewOutcome&&t.reviewOutcome!=='pending-review'||t.reviewOutcome==='pending-review'&&result.ok&&!result.reviewOutcome)throw Error('Actual pending-review outcome required');
    const saved=Boolean(result.ok&&result.reviewOutcome==='saved'&&t.reviewOutcome==='pending-review'&&typeof result.verifiedSavedRevision==='string'&&/^[0-9a-f]{64}$/.test(result.verifiedSavedRevision)&&this.fresh({workspaceId:t.workspace.workspaceId,revision:result.verifiedSavedRevision}));
    if(result.reviewOutcome==='saved'&&!saved)throw Error('A verified current saved revision is required.');
    if(t.state==='cancel-requested')this.change(t,'cancelled');
    else if(t.state!=='running')throw Error('Task is not running');
    else if(!saved&&!this.fresh(t.workspace))this.change(t,'conflict');
    else {
      this.change(t,result.ok?'succeeded':'failed');
      if(result.executionOutcome)t.executionOutcome=result.executionOutcome;
      t.handoff={summary:result.summary,resultRefs:[...(result.resultRefs??[])]};
      this.sessions.get(t.sessionId)!.checkpoint=clone(t.handoff);
    }
    if((t.state as TaskState)==='succeeded')t.reviewOutcome=result.reviewOutcome??'not-required';
    else if(t.reviewOutcome==='pending-review')t.reviewOutcome=result.reviewOutcome==='discarded'?'discarded':'interrupted';
    this.lease=undefined;
    for(const r of this.approvals.values())if(r.taskId===t.id&&(r.state==='pending'||r.state==='approved'))r.state='expired';
    return clone(t);
  }
}
