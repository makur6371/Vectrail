import { describe,expect,it } from 'vitest';
import { SupervisorKernel } from '../src/main/magic/supervisor/kernel';
import { CAPABILITIES, capabilityFor,requiresApproval } from '../src/main/magic/supervisor/capabilities';
function fixture(){
  let now=Date.now();
  const refs=new Map([['a',{workspaceId:'a',revision:'r1'}],['b',{workspaceId:'b',revision:'r2'}]]);
  const lookup=(id:string)=>refs.get(id);
  const kernel=new SupervisorKernel(lookup,()=>now);
  kernel.bindSession({sessionId:'a-session',workspaceId:'a',historyRef:'history-a'});
  kernel.bindSession({sessionId:'b-session',workspaceId:'b',historyRef:'history-b'});
  const add=(id='a')=>kernel.enqueue({workspace:refs.get(id)!,sessionId:id+'-session',requestedBy:'supervisor-session',instruction:'polish the opening'});
  const req=(id:string)=>kernel.requestApproval({role:'supervisor',taskId:id,capabilityId:'task.delegate',canonicalPayload:'polish the opening',ttlMs:1000});
  function approve(id:string){const r=req(id);kernel.decideApproval(r.id,true);kernel.authorizeDelegate(id,r.id);return r;}
  return {kernel,refs,lookup,add,approve,req,advance:(ms:number)=>{now+=ms;}};
}
describe('Supervisor coordination kernel (no actual model, file or process side effects)',()=>{
  it('keeps 59 actual current draft capabilities, role separation and planned status distinct',()=>{
    expect(CAPABILITIES.filter(c=>c.bridge==='existing-draft')).toHaveLength(59);
    expect(capabilityFor('project','workspace.delete')).toBeUndefined();
    expect(capabilityFor('supervisor','delete_clips')).toBeUndefined();
    expect(requiresApproval(capabilityFor('project','delete_clips')!)).toBe(false);
    expect(capabilityFor('supervisor','task.delegate')?.bridge).toBe('planned');
  });
  it('serializes tasks across two workspaces and does not run without explicit authorization',()=>{
    const {kernel,add,approve}=fixture();
    const a=add(),b=add('b');
    expect(kernel.startNext()).toBeUndefined();
    approve(a.id);approve(b.id);
    const lease=kernel.startNext()!;
    expect(lease.taskId).toBe(a.id);expect(kernel.startNext()).toBeUndefined();
    kernel.authorizeProjectOperation(lease,'split_clip','t=2');
    expect(()=>kernel.authorizeProjectOperation(lease,'workspace.delete','a')).toThrow();
    expect(kernel.finish(lease,{ok:true,summary:'Draft prepared',resultRefs:['clip-1']}).state).toBe('succeeded');
    expect(kernel.getSession('a-session')?.checkpoint?.summary).toBe('Draft prepared');
    expect(kernel.startNext()?.taskId).toBe(b.id);
  });
  it('prevents stale task, cross-workspace session or lease token substitution',()=>{
    const {kernel,refs,add,approve}=fixture();
    expect(()=>kernel.bindSession({sessionId:'a-session',workspaceId:'b',historyRef:'history-a'})).toThrow();
    expect(()=>kernel.enqueue({workspace:refs.get('b')!,sessionId:'a-session',instruction:'x',requestedBy:'sup'})).toThrow();
    const a=add();approve(a.id);const l=kernel.startNext()!;
    expect(()=>kernel.finish({...l,workspace:refs.get('b')!},{ok:true,summary:'bad'})).toThrow();
    refs.set('a',{workspaceId:'a',revision:'new'});
    expect(()=>kernel.authorizeProjectOperation(l,'split_clip','x')).toThrow();
    expect(kernel.finish(l,{ok:true,summary:'stale'}).state).toBe('conflict');
  });
  it('stale queued revision blocks before worker dispatch',()=>{
    const {kernel,refs,add,approve}=fixture();const a=add();approve(a.id);
    refs.set('a',{workspaceId:'a',revision:'new'});
    expect(kernel.startNext()).toBeUndefined();expect(kernel.get(a.id)?.state).toBe('conflict');
  });
  it('approval exact scope, one use, expiry and denial',()=>{
    const {kernel,add,req,advance}=fixture();
    const a=add(),b=add('b'),r=req(a.id);
    kernel.decideApproval(r.id,true);
    expect(()=>kernel.authorizeDelegate(b.id,r.id)).toThrow();
    kernel.authorizeDelegate(a.id,r.id);
    expect(()=>kernel.authorizeDelegate(a.id,r.id)).toThrow();
    const rb=req(b.id);advance(1001);
    expect(kernel.decideApproval(rb.id,true).state).toBe('expired');
    expect(()=>kernel.authorizeDelegate(b.id,rb.id)).toThrow();
    const rb2=req(b.id);expect(kernel.decideApproval(rb2.id,false).state).toBe('denied');
    expect(kernel.get(b.id)?.state).toBe('cancelled');
    expect(kernel.startNext()?.taskId).toBe(a.id);
  });
  it('cancels running work without releasing lease until adapter acknowledges stop',()=>{
    const {kernel,add,approve}=fixture();const a=add(),b=add('b');approve(a.id);approve(b.id);
    const l=kernel.startNext()!;
    expect(kernel.cancel(a.id).state).toBe('cancel-requested');
    expect(kernel.startNext()).toBeUndefined();
    expect(()=>kernel.authorizeProjectOperation(l,'split_clip','x')).toThrow();
    expect(kernel.finish(l,{ok:true,summary:'discarded by stop'}).state).toBe('cancelled');
    expect(kernel.get(a.id)?.handoff).toBeUndefined();
    expect(kernel.startNext()?.taskId).toBe(b.id);
  });
  it('paid operations approval binds exact payload and does not reveal raw payload',()=>{
    const {kernel,add,approve}=fixture();const a=add();approve(a.id);const l=kernel.startNext()!;
    expect(()=>kernel.authorizeProjectOperation(l,'plugin.voiceover','pay exact input')).toThrow();
    const r=kernel.requestApproval({taskId:a.id,role:'project',capabilityId:'plugin.voiceover',canonicalPayload:'pay exact input'});
    kernel.decideApproval(r.id,true);
    expect(JSON.stringify(kernel.approvalList())).not.toContain('pay exact input');
    expect(()=>kernel.authorizeProjectOperation(l,'plugin.voiceover','different input',r.id)).toThrow();
    kernel.authorizeProjectOperation(l,'plugin.voiceover','pay exact input',r.id);
    expect(()=>kernel.authorizeProjectOperation(l,'plugin.voiceover','pay exact input',r.id)).toThrow();
  });
  it('preserves stable session and checkpoint on restore, never auto-runs interrupted tasks',()=>{
    const {kernel,lookup,add,approve}=fixture();const a=add();approve(a.id);const l=kernel.startNext()!;
    kernel.finish(l,{ok:true,summary:'prior turn summary',resultRefs:['frame-1']});
    const b=add();approve(b.id);kernel.startNext();
    const snapshot=kernel.checkpoint();
    expect(JSON.stringify(snapshot)).not.toContain('token');
    const next=new SupervisorKernel(lookup);next.restore(snapshot);
    expect(next.getSession('a-session')?.historyRef).toBe('history-a');
    expect(next.getSession('a-session')?.checkpoint?.summary).toBe('prior turn summary');
    expect(next.get(b.id)?.state).toBe('interrupted');expect(next.startNext()).toBeUndefined();
    const resumed=next.enqueue({sessionId:'a-session',workspace:lookup('a')!,instruction:'resume polishing',requestedBy:'supervisor',previousTaskId:b.id});
    expect(resumed.sessionId).toBe('a-session');expect(resumed.state).toBe('waiting-approval');
  });
});

import { SystemOperationBroker } from '../src/main/magic/supervisor/systemBroker';
describe('Home supervisor scope with no selected project',()=>{
  it('can authorize workspace create and read system list without fake Untitled or project editing',()=>{
    const b=new SystemOperationBroker();
    b.bindHomeSession({sessionId:'home-real',historyRef:'existing-global-history'});
    expect(()=>b.authorize({sessionId:'home-real',capabilityId:'workspace.create',canonicalPayload:'name: tech vlog'})).not.toThrow();
    expect(()=>b.authorize({sessionId:'home-real',capabilityId:'plugin.list',canonicalPayload:'list'})).not.toThrow();
    expect(()=>b.authorize({sessionId:'home-real',capabilityId:'split_clip',canonicalPayload:'clip'})).toThrow();
    expect(()=>b.authorize({sessionId:'home-real',capabilityId:'task.delegate',canonicalPayload:'start project'})).toThrow(/project-bound/);
  });
  it('installation and credential changes require separate approval even on global home scope',()=>{
    const b=new SystemOperationBroker();
    b.bindHomeSession({sessionId:'home',historyRef:'home-ref'});
    const op={sessionId:'home',capabilityId:'dependency.install',canonicalPayload:'official-source'};
    expect(()=>b.authorize(op)).toThrow(/approval/);
    const a=b.request(op);b.decide(a.id,true);
    expect(()=>b.authorize({...op,canonicalPayload:'another-source',approvalId:a.id})).toThrow(/mismatch/);
    expect(()=>b.authorize({...op,capabilityId:'provider.save',approvalId:a.id})).toThrow(/mismatch/);
    expect(()=>b.authorize({...op,approvalId:a.id})).not.toThrow();
    expect(()=>b.authorize({...op,approvalId:a.id})).toThrow();
    expect(JSON.stringify(b.list())).not.toContain('official-source');
  });
  it('preserves global conversation identity independently of workspace selection',()=>{
    const b=new SystemOperationBroker();b.bindHomeSession({sessionId:'home',historyRef:'history-file-ref'});
    expect(()=>b.bindHomeSession({sessionId:'home',historyRef:'other'})).toThrow();
    const restored=new SystemOperationBroker();for(const s of b.sessionRefs())restored.bindHomeSession(s);
    expect(restored.sessionRefs()).toEqual([{sessionId:'home',historyRef:'history-file-ref'}]);
    expect(restored.list()).toEqual([]);
  });
});
