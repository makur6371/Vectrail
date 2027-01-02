import { beforeEach,afterEach,describe,it,expect,vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SupervisorKernel } from '../src/main/magic/supervisor/kernel';
import { SupervisorCheckpointStore, parseCheckpoint } from '../src/main/magic/supervisor/persistence';
import { SupervisorDispatchBridge, type ManagerSession, type WorkspaceTarget } from '../src/main/magic/supervisor/dispatchBridge';

let tmp:string;
beforeEach(()=>{tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-supervisor-tests-'));});
afterEach(()=>fs.rmSync(tmp,{force:true,recursive:true}));
type Session=ManagerSession<'cloud'>;
function setup(){
  const refs=new Map<string,WorkspaceTarget>([
    ['a',{workspaceId:'a',revision:'r1',canonicalProjectPath:'/synthetic/a.vectrail'}],
    ['b',{workspaceId:'b',revision:'r2',canonicalProjectPath:'/synthetic/b.vectrail'}],
  ]);
  const lookup=(id:string)=>refs.get(id),kernel=new SupervisorKernel(lookup);
  const persist=new SupervisorCheckpointStore(tmp);
  const sessions=new Map<string,Session>([
    ['s-a',{id:'s-a',provider:'cloud',projectKey:'/synthetic/a.vectrail',status:'idle',draft:{status:'none'}}],
    ['s-b',{id:'s-b',provider:'cloud',projectKey:'/synthetic/b.vectrail',status:'idle',draft:{status:'none'}}],
  ]);
  kernel.bindSession({sessionId:'s-a',workspaceId:'a',historyRef:'real-manager-session-ref-a'});
  kernel.bindSession({sessionId:'s-b',workspaceId:'b',historyRef:'real-manager-session-ref-b'});
  const add=(id='a')=>{
    const t=kernel.enqueue({workspace:{workspaceId:id,revision:refs.get(id)!.revision},sessionId:'s-'+id,requestedBy:'home',instruction:'trim intro'});
    const a=kernel.requestApproval({role:'supervisor',capabilityId:'task.delegate',taskId:t.id,canonicalPayload:'trim intro'});
    kernel.decideApproval(a.id,true);kernel.authorizeDelegate(t.id,a.id);return t;
  };
  let locked=false,dirty=false;
  let subscriber:((e:{type:string;session?:Session})=>void)|undefined;
  const release=vi.fn(()=>{locked=false;});
  const lock={acquire:vi.fn((target:WorkspaceTarget)=>{
    if(locked||dirty)throw Error('user project busy');
    locked=true;
    return {assertCurrent:()=>{if(dirty||refs.get(target.workspaceId)?.revision!==target.revision)throw Error('project changed');},release};
  })};
  let sequence=0;
  const preview=(s:Session)=>{const runId='verified-preview-'+(++sequence),id='tool-'+runId;s.draft={status:'previewing',runId};s.items=[...(s.items??[]),{id,kind:'tool',status:'done',toolName:'trim_clip'},{id:'draft-'+runId,kind:'draft',draft:{status:'previewing',runId}}];s.lastExecutionReceipt={runId,kind:'draft',changed:true,toolIds:[id],mutationToolIds:[id]};return structuredClone(s);};
  const manager={
    getSession:(id:string)=>sessions.get(id),
    sendTurn:vi.fn(async(input:{sessionId:string;provider:'cloud';prompt:string;selectedClipIds:string[];reviewBeforeCommit:true;autoApprove:false})=>{
      expect(locked).toBe(true);
      const s=sessions.get(input.sessionId)!;
      subscriber?.({type:'session_updated',session:{...s,status:'running'}});
      return preview(s);
    }),
    cancelActiveRun:vi.fn(()=>true),
    commitDraft:vi.fn((id:string)=>{sessions.get(id)!.draft={status:'committed'};return {ok:true,message:'committed'};}),
    discardDraft:vi.fn((id:string)=>{sessions.get(id)!.draft={status:'discarded'};return {ok:true,message:'discarded'};}),
    onEvent:(fn:(e:{type:string;session?:Session})=>void)=>{subscriber=fn;return()=>{subscriber=undefined;};}
  };
  const authorization={assertApproved:vi.fn((_task:unknown,_session:Session)=>{})};
  const bridge=new SupervisorDispatchBridge(kernel,{resolveProject:id=>refs.get(id)!},lock,manager,persist,authorization);
  return {kernel,persist,refs,lookup,sessions,manager,bridge,lock,release,add,authorization,preview,setDirty:(value:boolean)=>{dirty=value;},isLocked:()=>locked};
}
describe('atomic checkpoint and actual manager-shaped dispatch adapter',()=>{
  it('checkpoints prior sessions, global home history, and unfinished tasks; no approvals or leases on restore',()=>{
    const f=setup(),a=f.add();f.persist.save({...f.kernel.checkpoint(),homeSessions:[{sessionId:'home',historyRef:'actual-home-ref'}]});
    f.kernel.startNext();f.persist.save(f.kernel.checkpoint());
    const snapshot=f.persist.load()!;
    expect(snapshot.homeSessions).toHaveLength(1);
    expect(JSON.stringify(snapshot)).not.toContain('token');
    expect(JSON.stringify(snapshot)).not.toContain('fingerprint');
    const restored=new SupervisorKernel(f.lookup);restored.restore(snapshot);
    expect(restored.get(a.id)?.state).toBe('interrupted');
    expect(restored.getSession('s-a')?.historyRef).toBe('real-manager-session-ref-a');
    expect(restored.startNext()).toBeUndefined();
    expect(restored.approvalList()).toHaveLength(0);
    expect(fs.readdirSync(tmp)).toEqual(['supervisor-index.json']);
  });
  it('rejects corrupted or unexpected credential fields and retains old atomic file on invalid save',()=>{
    const f=setup();f.persist.save(f.kernel.checkpoint());
    const filename=path.join(tmp,'supervisor-index.json'),prior=fs.readFileSync(filename,'utf8');
    expect(()=>parseCheckpoint({version:1,sessions:[],tasks:[],apiKey:'fake'})).toThrow();
    expect(()=>f.persist.save({...f.kernel.checkpoint(),tasks:[{id:'bad'} as never]})).toThrow();
    expect(fs.readFileSync(filename,'utf8')).toBe(prior);
    fs.writeFileSync(filename,'{corrupt');
    expect(()=>f.persist.load()).toThrow();
    expect(()=>f.persist.save(f.kernel.checkpoint())).toThrow();
  });
  it('mock dispatch reuses exact real session, no autoApprove, holds project lock through review and keeps summary',async()=>{
    const f=setup(),a=f.add(),b=f.add('b'),events:string[]=[];
    f.bridge.onEvent(e=>events.push(e.phase));
    expect((await f.bridge.runNext())?.id).toBe(a.id);expect(f.isLocked()).toBe(true);
    expect(f.manager.sendTurn).toHaveBeenCalledTimes(1);
    expect(f.manager.sendTurn).toHaveBeenCalledWith({sessionId:'s-a',provider:'cloud',prompt:'trim intro',selectedClipIds:[],reviewBeforeCommit:true,autoApprove:false},false,undefined,true,undefined,'approved-dispatch');
    expect(await f.bridge.runNext()).toBeUndefined();
    expect(events).toContain('review');expect(f.kernel.get(a.id)?.reviewOutcome).toBe('pending-review');expect(f.persist.load()?.tasks.find(t=>t.id===a.id)?.reviewOutcome).toBe('pending-review');const interrupted=new SupervisorKernel(f.lookup);interrupted.restore(f.persist.load()!);expect(interrupted.get(a.id)).toMatchObject({state:'interrupted',reviewOutcome:'interrupted'});expect(interrupted.startNext()).toBeUndefined();expect(f.manager.commitDraft).not.toHaveBeenCalled();
    expect(f.bridge.resolveReview(a.id,'commit')).toMatchObject({state:'succeeded',reviewOutcome:'committed-unsaved'});expect(f.isLocked()).toBe(false);
    expect(f.kernel.getSession('s-a')?.checkpoint?.summary).toContain('User committed');
    expect((await f.bridge.runNext())?.id).toBe(b.id);
    expect(f.bridge.resolveReview(b.id,'discard')).toMatchObject({state:'succeeded',reviewOutcome:'discarded'});expect(f.persist.load()?.tasks.find(t=>t.id===b.id)?.reviewOutcome).toBe('discarded');const restored=new SupervisorKernel(f.lookup);restored.restore(f.persist.load()!);expect(restored.get(b.id)).toMatchObject({state:'succeeded',reviewOutcome:'discarded'});const old=f.persist.load()!;delete old.tasks.find(t=>t.id===b.id)!.reviewOutcome;const migrated=new SupervisorKernel(f.lookup);migrated.restore(old);expect(migrated.get(b.id)?.reviewOutcome).toBe('discarded');
    expect(f.manager.discardDraft).toHaveBeenCalledWith('s-b');
  });
  it('does not dispatch if dirty/open lock fails or the manager session belongs to a different active project',async()=>{
    const f=setup();f.add();f.setDirty(true);
    expect((await f.bridge.runNext())?.state).toBe('failed');expect(f.manager.sendTurn).not.toHaveBeenCalled();
    f.setDirty(false);const b=f.add();f.sessions.get('s-a')!.projectKey='/synthetic/other.vectrail';
    expect((await f.bridge.runNext())?.id).toBe(b.id);
    expect(f.manager.sendTurn).not.toHaveBeenCalled();expect(f.isLocked()).toBe(false);
  });
  it('newly authorized terminal error can run, but active or unresolved prior preview is not touched',async()=>{
    const f=setup(),s=f.sessions.get('s-a')!;
    s.status='error';s.draft={status:'discarded',runId:'prior-discarded'};
    f.manager.sendTurn.mockImplementationOnce(async()=>{s.status='idle';return f.preview(s);});
    const a=f.add();expect((await f.bridge.runNext())?.reviewOutcome).toBe('pending-review');
    expect(f.manager.sendTurn).toHaveBeenCalledTimes(1);f.bridge.resolveReview(a.id,'discard');
    expect(f.isLocked()).toBe(false);f.manager.sendTurn.mockClear();f.manager.discardDraft.mockClear();
    for(const status of ['running','waiting_approval','previewing','recoverable','active-run'] as const){
      s.status=status==='running'||status==='waiting_approval'?status:'error';s.activeRunId=status==='active-run'?'active-job':undefined;
      s.draft=status==='previewing'?{status:'previewing',runId:'user-owned'}:status==='recoverable'?{status:'discarded',runId:'saved-checkpoint',partialRecovery:{version:1}}:{status:'discarded',runId:'old'};
      const original=structuredClone(s);const task=f.add(),result=await f.bridge.runNext();
      expect(result?.id).toBe(task.id);expect(result?.state).toBe('failed');expect(result?.handoff?.summary).toMatch(/仍在运行|待审草稿/);
      expect(f.manager.sendTurn).not.toHaveBeenCalled();expect(f.manager.discardDraft).not.toHaveBeenCalled();expect(s).toEqual(original);expect(f.isLocked()).toBe(false);
    }
  });
  it('text-only editing result and a real read-only no-change result do not succeed or resurrect prior draft',async()=>{
    const f=setup(),s=f.sessions.get('s-a')!;s.draft={status:'discarded',runId:'old-draft'};s.items=[{id:'old-tool',kind:'tool',status:'done',toolName:'add_title'}];
    const first=f.add();f.manager.sendTurn.mockImplementationOnce(async()=>({...s,status:'error',lastExecutionReceipt:{runId:'new-text',kind:'text-only',changed:false,toolIds:[],mutationToolIds:[]}}));
    expect(await f.bridge.runNext()).toMatchObject({state:'failed',executionOutcome:'not-executed',handoff:{resultRefs:[]}});expect(f.isLocked()).toBe(false);expect(f.persist.load()?.tasks.find(t=>t.id===first.id)?.executionOutcome).toBe('not-executed');
    const second=f.add();f.manager.sendTurn.mockImplementationOnce(async()=>({...s,status:'error',lastExecutionReceipt:{runId:'new-read',kind:'tools-no-change',changed:false,toolIds:['new-query'],mutationToolIds:[]},items:[...s.items!,{id:'new-query',kind:'tool',status:'done',toolName:'get_project'}]}));
    expect(await f.bridge.runNext()).toMatchObject({state:'failed',executionOutcome:'no-change',handoff:{resultRefs:['new-query']}});expect(f.persist.load()?.tasks.find(t=>t.id===second.id)?.executionOutcome).toBe('no-change');expect(f.manager.discardDraft).not.toHaveBeenCalled();expect(f.isLocked()).toBe(false);
  });
  it('rejects an unverified or historical receipt even if a preview label is fabricated',async()=>{const f=setup(),s=f.sessions.get('s-a')!;s.draft={status:'discarded',runId:'old'};s.items=[{id:'old-tool',kind:'tool',status:'done'}];s.lastExecutionReceipt={runId:'old',kind:'draft',changed:true,toolIds:['old-tool'],mutationToolIds:['old-tool']};const t=f.add();f.manager.sendTurn.mockImplementationOnce(async()=>({...s,status:'idle',draft:{status:'previewing',runId:'new'},lastExecutionReceipt:{runId:'new',kind:'draft',changed:true,toolIds:['old-tool'],mutationToolIds:['old-tool']}}));expect(await f.bridge.runNext()).toMatchObject({id:t.id,state:'failed',executionOutcome:'no-change'});expect(f.manager.commitDraft).not.toHaveBeenCalled();expect(f.manager.discardDraft).toHaveBeenCalledTimes(1);expect(f.isLocked()).toBe(false);});
  it('refuses model invocation when independently pinned account/model budget grant is stale',async()=>{
    const f=setup();f.add();
    f.authorization.assertApproved.mockImplementationOnce(()=>{throw Error('provider changed');});
    expect((await f.bridge.runNext())?.state).toBe('failed');
    expect(f.manager.sendTurn).not.toHaveBeenCalled();expect(f.isLocked()).toBe(false);
  });
  it('cancellation while worker is running awaits acknowledgement before releasing lease',async()=>{
    const f=setup(),a=f.add(),b=f.add('b');let done!:(s:Session)=>void;
    f.manager.sendTurn.mockImplementationOnce(()=>new Promise(resolve=>{done=resolve;}));
    const running=f.bridge.runNext();await new Promise(resolve=>setImmediate(resolve));
    expect(f.bridge.stop(a.id).state).toBe('cancel-requested');expect(f.manager.cancelActiveRun).toHaveBeenCalledWith('s-a');
    expect(await f.bridge.runNext()).toBeUndefined();expect(f.isLocked()).toBe(true);
    done(f.sessions.get('s-a')!);expect((await running)?.state).toBe('cancelled');expect(f.isLocked()).toBe(false);
    expect((await f.bridge.runNext())?.id).toBe(b.id);f.bridge.stop(b.id);expect(f.isLocked()).toBe(false);
  });
  it('revision conflict during draft review refuses commit and discards proposed draft',async()=>{
    const f=setup(),a=f.add();await f.bridge.runNext();
    f.refs.set('a',{...f.refs.get('a')!,revision:'changed'});
    expect(f.bridge.resolveReview(a.id,'commit').state).toBe('conflict');
    expect(f.manager.commitDraft).not.toHaveBeenCalled();expect(f.manager.discardDraft).toHaveBeenCalledWith('s-a');
  });
  it('missing project history remains readable on restore, cannot dispatch',()=>{
    const f=setup(),a=f.add();f.persist.save(f.kernel.checkpoint());f.refs.delete('a');
    const restored=new SupervisorKernel(f.lookup);restored.restore(f.persist.load()!);
    expect(restored.getSession('s-a')).toBeDefined();
    expect(restored.get(a.id)?.state).toBe('interrupted');
    expect(()=>restored.enqueue({workspace:{workspaceId:'a',revision:'r1'},sessionId:'s-a',instruction:'x',requestedBy:'home'})).toThrow();
  });
});

import { SessionHistoryArchive } from '../src/main/magic/supervisor/sessionArchive';
describe('per-session history archive prototype',()=>{
  it('retains all 48 pages across restart, including oldest; exact session scope and full user/assistant context',()=>{
    const directory=path.join(tmp,'history');
    const first=new SessionHistoryArchive(directory);
    const refs:string[]=[];
    for(let i=0;i<48;i++){
      refs.push(first.save({workspaceId:'a',sessionId:'s-'+i,payload:{id:'s-'+i,provider:'cloud',projectKey:'/synthetic/a.vectrail',
        model:'fake-model',items:[{kind:'user',text:'original '+i},{kind:'assistant',text:'answer '+i}],draft:{status:'none'}}}));
    }
    const reopened=new SessionHistoryArchive(directory);
    expect(fs.readdirSync(directory)).toHaveLength(48);
    for(let i=0;i<48;i++){
      const p=reopened.load('a','s-'+i,refs[i]);expect(p?.payload.items).toEqual([{kind:'user',text:'original '+i},{kind:'assistant',text:'answer '+i}]);
    }
    expect(()=>reopened.load('b','s-0',refs[0])).toThrow();
    expect(reopened.load('a','missing',reopened.historyRef('a','missing'))).toBeUndefined();
    expect(()=>reopened.save({workspaceId:'a',sessionId:'s-0',payload:{id:'s-0',provider:'cloud',projectKey:'/synthetic/a.vectrail',items:[],apiKey:'fake'}})).toThrow();
    expect(reopened.load('a','s-0',refs[0])?.payload.items).toHaveLength(2);
  });
});
