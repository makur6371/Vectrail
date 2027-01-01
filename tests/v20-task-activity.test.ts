import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {buildSync} from 'esbuild';
import {WorkMemoryStore} from '../src/main/magic/projectMemory';
import type {WorkMemoryReceipt,WorkMemorySource} from '../src/shared/workMemory';
import {describe,it,expect} from 'vitest';
import {TaskActivityJournal} from '../src/main/magic/supervisor/taskActivity';
import {connectTaskActivity,type WorkbenchActivityEvent} from '../src/main/magic/supervisor/taskActivityBridge';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {SupervisorKernel} from '../src/main/magic/supervisor/kernel';
import {SupervisorCheckpointStore} from '../src/main/magic/supervisor/persistence';
import {taskActivityLabel,type TaskActivityTaskStatus,type TaskActivityTrustedTask,type TaskActivityInput} from '../src/shared/taskActivity';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const received=(operationId:string,homeId='home-A',workspaceId?:string):TaskActivityInput=>({eventId:operationId+'-received',homeId,operationId,kind:'received',...(workspaceId?{workspaceId}:{})});
const fixture=()=>fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-task-activity-'));
const ref=(workspaceId:string)=>({workspaceId,revision:hash(workspaceId)});
const input=(operationId:string,taskId:string,workspaceId:string,eventId:string,homeId='home-A')=>({eventId,homeId,operationId,workspaceId,taskId});
function trusted(kernel:SupervisorKernel,home:string,id:string):TaskActivityTrustedTask|undefined {
 const t=kernel.get(id);if(!t||t.requestedBy!==home)return;
 let status:TaskActivityTaskStatus;
 if(t.reviewOutcome==='pending-review'&&t.state==='running')status='review';
 else if(t.state==='succeeded')status=t.reviewOutcome==='saved'?'saved':t.reviewOutcome==='committed-unsaved'?'committed-unsaved':t.reviewOutcome==='discarded'?'discarded':'turn-completed-no-edit-proof';
 else if(t.state==='failed'&&t.executionOutcome)status=t.executionOutcome;
 else status=t.state;
 return {taskId:t.id,workspaceId:t.workspace.workspaceId,sessionId:t.sessionId,status,updatedAt:t.updatedAt,partial:t.partial};
}
function create(kernel:SupervisorKernel,workspaceId:string,homeId='home-A'){
 const sessionId='session-'+workspaceId;kernel.bindSession({sessionId,workspaceId,historyRef:'archive-'+workspaceId});const t=kernel.enqueue({workspace:ref(workspaceId),sessionId,requestedBy:homeId,instruction:'Edit only authorized synthetic project'});const a=kernel.requestApproval({taskId:t.id,role:'supervisor',capabilityId:'task.delegate',canonicalPayload:t.instruction});kernel.decideApproval(a.id,true);kernel.authorizeDelegate(t.id,a.id);return t;
}
describe('passive durable task activity',()=>{
 it('read-only missing state, verified intake, stable idempotency, no secret/tool payload, confined scope',()=>{
  const dir=fixture();try{
   const journalDir=path.join(dir,'journal'),project=path.join(dir,'project.json');const actual={id:'workspace-A',revision:hash('workspace-A'),assets:['asset-a','asset-b']};fs.writeFileSync(project,JSON.stringify(actual));
   const ledger=new TaskActivityJournal(journalDir,{verifyIntakeReceipt:req=>{const current=JSON.parse(fs.readFileSync(project,'utf8')),receipt=req.receipt;if(!receipt)return false;return req.workspaceId===current.id&&receipt.revision===current.revision&&(req.kind==='project-created'?receipt.artifactIds[0]===current.id:receipt.artifactIds.every(id=>current.assets.includes(id)));},now:()=>123});
   expect(ledger.snapshot('home-A')).toEqual([]);expect(fs.existsSync(journalDir)).toBe(false);
   const seen:string[]=[];ledger.onEvent(e=>seen.push(e.kind));const first=received('op-A');expect(ledger.record(first)?.sequence).toBe(1);expect(ledger.record(first)).toBeUndefined();expect(seen).toEqual(['received']);
   expect(()=>ledger.record({...first,kind:'blocked',reason:'provider-error'})).toThrow();
   const receipt={kind:'project-created' as const,revision:actual.revision,artifactIds:[actual.id]};ledger.record({eventId:'created',homeId:'home-A',operationId:'op-A',kind:'project-created',workspaceId:actual.id,receipt});
   const save={eventId:'assets',homeId:'home-A',operationId:'op-A',kind:'assets-saved' as const,workspaceId:actual.id,receipt:{kind:'assets-saved' as const,revision:actual.revision,artifactIds:actual.assets}};
   expect(()=>ledger.record({...save,receipt:{...save.receipt,artifactIds:['not-owned']}})).toThrow(/Verified/);ledger.record(save);expect(ledger.record({...save,receipt:{artifactIds:actual.assets,revision:actual.revision,kind:'assets-saved'}})).toBeUndefined();
   expect(()=>ledger.record({...save,eventId:'new',workspaceId:'workspace-B'})).toThrow();expect(()=>ledger.record({...save,eventId:'secret',receipt:{...save.receipt,artifactIds:['/home/private/key']}})).toThrow();
   expect(()=>ledger.record({...first,eventId:'false-save',kind:'saved'} as unknown as TaskActivityInput)).toThrow();expect(()=>ledger.record({...first,eventId:'model',kind:'blocked',reason:'provider-error',toolArgs:{apiKey:'sk-private'}} as unknown as TaskActivityInput)).toThrow();
   ledger.record({eventId:'await',homeId:'home-A',operationId:'op-A',kind:'waiting-approval',workspaceId:actual.id});ledger.record(received('op-B','home-B'));
   expect(ledger.snapshot('home-A')[0]).toMatchObject({status:'waiting-approval',workspaceId:actual.id,unread:true});expect(ledger.snapshot('home-B').map(x=>x.operationId)).toEqual(['op-B']);
   const restarted=new TaskActivityJournal(journalDir);expect(restarted.snapshot('home-A')[0].events.map(e=>e.kind)).toEqual(['received','project-created','assets-saved','waiting-approval']);expect(()=>restarted.record({eventId:'archive',homeId:'home-A',operationId:'op-A',kind:'archived'})).toThrow();
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
 });
 it('interleaved active work in multiple projects, real kernel authorization/write lease, progress coalescing and honest review/save',async()=>{
  const dir=fixture();try{
   let now=1000;const kernel=new SupervisorKernel(ref,()=>++now);const j=new TaskActivityJournal(dir,{lookupTask:(h,id)=>trusted(kernel,h,id),now:()=>++now});
   await Promise.all([Promise.resolve().then(()=>j.record(received('op-A','home-A','project-A'))),Promise.resolve().then(()=>j.record(received('op-B','home-A','project-B'))),Promise.resolve().then(()=>j.record(received('op-C','home-B','project-C')))]);
   const a=create(kernel,'project-A'),b=create(kernel,'project-B'),c=create(kernel,'project-C','home-B');
   const one=input('op-A',a.id,'project-A','qa'),two=input('op-B',b.id,'project-B','qb'),three=input('op-C',c.id,'project-C','qc','home-B');j.observeTask(one);j.observeTask(two);j.observeTask(three);
   expect(j.snapshot('home-A').map(x=>x.status)).toEqual(['queued','queued']);expect(j.snapshot('home-B')).toHaveLength(1);
   expect(()=>j.observeTask({...one,eventId:'cross',operationId:'op-B'})).toThrow();expect(()=>j.observeTask({...one,eventId:'cross-home',homeId:'home-B',operationId:'op-C'})).toThrow();
   const lease=kernel.startNext()!;expect(lease.taskId).toBe(a.id);expect(kernel.startNext()).toBeUndefined();j.observeTask({...one,eventId:'run-a'});
   expect(j.progress({...one,eventId:'planning',phase:'planning'})?.kind).toBe('progress');expect(j.progress({...one,eventId:'same-phase',phase:'planning'})).toBeUndefined();expect(j.progress({...one,eventId:'edit',phase:'editing'})?.phase).toBe('editing');
   // Home is able to accept a new independent activity (no dispatch is attempted)
   // while an existing director holds the real project writer lease.
   j.record(received('op-D','home-A'));expect(j.snapshot('home-A')).toHaveLength(3);
   kernel.markPendingReview(lease,true,['draft-a']);const review=j.observeTask({...one,eventId:'review-a'})!;expect(review.kind).toBe('review');expect(taskActivityLabel(review)).toContain('尚未应用');expect(taskActivityLabel(review)).toContain('部分结果');
   kernel.finish(lease,{ok:true,summary:'Actual reviewed draft applied; save separate',reviewOutcome:'committed-unsaved'});const unsaved=j.observeTask({...one,eventId:'commit-a'})!;expect(unsaved.kind).toBe('committed-unsaved');expect(taskActivityLabel(unsaved)).toContain('尚未确认保存');
   const next=kernel.startNext()!;expect(next.taskId).toBe(b.id);j.observeTask({...two,eventId:'run-b'});
   // The actual durable WorkMemory receipt correlates the exact prior reviewed
   // task and a changed project on disk. There is no save assertion from text.
   const savedProject=path.join(dir,'project-A.vectrail'),scope={kind:'project' as const,workspaceId:'project-A'},base=ref('project-A').revision;
   let msource:WorkMemorySource={kind:'verified-host',eventId:'create-task-proof'};let verifiedRevision=base;
   const mem=new WorkMemoryStore(path.join(dir,'WorkMemory'),(_scope,t,r)=>t.id===a.id&&r.revision===verifiedRevision&&(r.kind==='timeline-commit'||(fs.existsSync(savedProject)&&hash(fs.readFileSync(savedProject,'utf8'))===r.revision&&r.artifactRefs.some(x=>x.kind==='project'&&x.id==='project-A'&&x.sha256===r.revision))));
   let m=mem.createTask(scope,{expectedVersion:0,id:a.id,brief:'Synthetic actual draft',phase:'editing',baseRevision:base,source:msource});
   m=mem.transitionTask(scope,{expectedVersion:m.version,id:a.id,attempt:1,status:'running',currentRevision:base,source:{kind:'verified-host',eventId:'run-proof'}});
   m=mem.transitionTask(scope,{expectedVersion:m.version,id:a.id,attempt:1,status:'review',currentRevision:base,source:{kind:'verified-host',eventId:'review-proof'}});
   msource={kind:'verified-host',eventId:'timeline-proof'};let receipt:WorkMemoryReceipt={kind:'timeline-commit',revision:base,source:msource,artifactRefs:[{kind:'clip',id:'draft-a'}]};
   m=mem.transitionTask(scope,{expectedVersion:m.version,id:a.id,attempt:1,status:'save-required',currentRevision:base,source:msource,receipt});
   fs.writeFileSync(savedProject,JSON.stringify({id:'project-A',clips:[{id:'draft-a',duration:2}]}));verifiedRevision=hash(fs.readFileSync(savedProject,'utf8'));msource={kind:'verified-host',eventId:'save-proof'};receipt={kind:'artifact',revision:verifiedRevision,source:msource,artifactRefs:[{kind:'project',id:'project-A',sha256:verifiedRevision}]};
   m=mem.transitionTask(scope,{expectedVersion:m.version,id:a.id,attempt:1,status:'completed',currentRevision:verifiedRevision,source:msource,receipt});
   const exactSaved=mem.read(scope).tasks.find(x=>x.id===a.id);expect(exactSaved?.status).toBe('completed');expect(exactSaved?.receipt?.artifactRefs[0].sha256).toBe(verifiedRevision);
   kernel.recordVerifiedSaved(a.id);const saved=j.observeTask({...one,eventId:'saved-a'})!;expect(saved.kind).toBe('saved');expect(taskActivityLabel(saved)).toContain('尚未确认导出');expect(j.observeTask({...one,eventId:'duplicate-saved'})).toBeUndefined();
   expect(()=>j.progress({...one,eventId:'late',phase:'delivery'})).toThrow();
   j.record({eventId:'archive-a',homeId:'home-A',operationId:'op-A',kind:'archived',workspaceId:'project-A',taskId:a.id});expect(j.snapshot('home-A').some(x=>x.operationId==='op-A')).toBe(false);expect(j.snapshot('home-A',{includeArchived:true}).find(x=>x.operationId==='op-A')?.events.at(-1)?.kind).toBe('archived');
   kernel.cancel(b.id);j.observeTask({...two,eventId:'stop-b'});expect(j.snapshot('home-A').find(x=>x.operationId==='op-B')?.status).toBe('cancel-requested');kernel.finish(next,{ok:false,summary:'Host stopped actual task'});j.observeTask({...two,eventId:'cancel-b'});expect(j.snapshot('home-A').find(x=>x.operationId==='op-B')?.status).toBe('cancelled');
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
 });
 it('real checkpoint restart marks interrupted, unknown and intake-only work; no lease/token replay or automatic model dispatch',()=>{
  const dir=fixture();try{
   const kernel=new SupervisorKernel(ref);const j=new TaskActivityJournal(dir,{lookupTask:(h,id)=>trusted(kernel,h,id)});j.record(received('first','home-A','a'));j.record(received('second','home-A','b'));j.record(received('intake-only'));const a=create(kernel,'a'),b=create(kernel,'b');j.observeTask(input('first',a.id,'a','queued-a'));j.observeTask(input('second',b.id,'b','queued-b'));const l=kernel.startNext()!;j.observeTask(input('first',a.id,'a','running-a'));
   const cp=new SupervisorCheckpointStore(path.join(dir,'index'));cp.save(kernel.checkpoint());const restored=new SupervisorKernel(ref);restored.restore(cp.load()!);const resume=new TaskActivityJournal(dir,{lookupTask:(h,id)=>id===b.id?undefined:trusted(restored,h,id)});
   const file=path.join(dir,'task-activity.json'),before=fs.readFileSync(file,'utf8');expect(resume.snapshot('home-A')).toHaveLength(3);expect(fs.readFileSync(file,'utf8')).toBe(before);expect(before).not.toContain(l.token);
   expect(resume.recover('home-A').map(e=>e.kind).sort()).toEqual(['interrupted','interrupted','unknown']);expect(resume.recover('home-A')).toEqual([]);expect(restored.startNext()).toBeUndefined();expect(restored.get(a.id)?.state).toBe('interrupted');expect(resume.snapshot('home-A').find(x=>x.operationId==='second')?.status).toBe('unknown');
   expect(()=>resume.record({eventId:'retry',homeId:'home-A',operationId:'intake-only',kind:'received'})).toThrow();
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
 });
 it('host observer connects real project service and kernel state: intake, existing-task handoff, rejects false saved notice and tool chatter',()=>{
  const dir=fixture(),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(dir,'profile');try{
   const workspace=new ProjectWorkspaceService(path.join(dir,'projects'));const first=workspace.createProject({name:'First Work'}),other=workspace.createProject({name:'Second Work'});
   const kernel=new SupervisorKernel(id=>{try{const r=workspace.resolveProject(id);return {workspaceId:r.workspaceId,revision:r.revision};}catch{return;}});
   const handlers=new Set<(event:WorkbenchActivityEvent)=>void>();const events:string[]=[];
   const port={onEvent:(fn:(e:WorkbenchActivityEvent)=>void)=>{handlers.add(fn);return()=>{handlers.delete(fn);};},getTaskStatuses:(h:string,id:string)=>{const t=trusted(kernel,h,id);return t?[t]:[];},listHomeSessions:()=>[{id:'home-A'},{id:'home-B'}]};
   const bridge=connectTaskActivity(path.join(dir,'journal'),port,workspace,e=>events.push(e.kind));const emit=(e:Omit<WorkbenchActivityEvent,'homeSessionId'|'operationId'>&{homeSessionId?:string;operationId?:string})=>{for(const f of handlers)f({homeSessionId:'home-A',operationId:'op-first',...e});};
   emit({phase:'intake:received'});emit({phase:'intake:project-created',workspaceId:first.workspaceId,intakeReceipt:{kind:'project-created',revision:first.revision,artifactIds:[first.workspaceId]}});
   // Actual project revision and asset IDs come from the real on-disk project.
   const p=JSON.parse(fs.readFileSync(first.canonicalProjectPath,'utf8'));const media=path.join(first.rootPath,'Assets','example.wav');fs.writeFileSync(media,'synthetic asset data');p.assets.push({id:'asset-proof',kind:'audio',path:media,name:'example.wav'});fs.writeFileSync(first.canonicalProjectPath,JSON.stringify(p));const fresh=workspace.resolveProject(first.workspaceId);
   emit({phase:'intake:assets-saved',workspaceId:first.workspaceId,intakeReceipt:{kind:'assets-saved',revision:fresh.revision,artifactIds:[]}});expect(events).toEqual(['received','project-created']);
   emit({phase:'intake:assets-saved',workspaceId:first.workspaceId,intakeReceipt:{kind:'assets-saved',revision:fresh.revision,artifactIds:['asset-proof']}});emit({phase:'intake:assets-saved',workspaceId:first.workspaceId,intakeReceipt:{kind:'assets-saved',revision:fresh.revision,artifactIds:['asset-proof']}});
   emit({phase:'intake:waiting-approval',workspaceId:first.workspaceId});
   const sid='director-'+first.workspaceId;kernel.bindSession({sessionId:sid,workspaceId:first.workspaceId,historyRef:'history-first'});const t=kernel.enqueue({workspace:{workspaceId:first.workspaceId,revision:fresh.revision},sessionId:sid,requestedBy:'home-A',instruction:'Edit the saved local asset'});const approval=kernel.requestApproval({taskId:t.id,role:'supervisor',capabilityId:'task.delegate',canonicalPayload:t.instruction});kernel.decideApproval(approval.id,true);kernel.authorizeDelegate(t.id,approval.id);
   emit({phase:'handoff',workspaceId:first.workspaceId,taskId:t.id});const lease=kernel.startNext()!;emit({phase:'running',taskId:t.id});emit({phase:'tool-running:edit_audio',taskId:t.id});emit({phase:'director-budget:20',taskId:t.id});emit({phase:'running',taskId:t.id});
   kernel.markPendingReview(lease);emit({phase:'review',taskId:t.id});kernel.finish(lease,{ok:true,summary:'Applied; save pending',reviewOutcome:'committed-unsaved'});emit({phase:'finished',taskId:t.id,operationId:undefined});
   expect(bridge.journal.snapshot('home-A')[0]).toMatchObject({workspaceId:first.workspaceId,taskId:t.id,sessionId:sid,status:'committed-unsaved'});
   // A notice alone is not save proof: the trusted kernel/WorkMemory status still says unsaved.
   emit({phase:'home-notification',operationId:undefined,notice:{scopeId:t.id,kind:'saved',afterMessages:3}});expect(bridge.journal.snapshot('home-A')[0].status).toBe('committed-unsaved');
   // A different home/workspace cannot falsely hijack an existing task.
   emit({phase:'handoff',taskId:t.id,workspaceId:other.workspaceId,homeSessionId:'home-B',operationId:'wrong-home'});expect(bridge.journal.snapshot('home-B')).toEqual([]);
   expect(events).toEqual(['received','project-created','assets-saved','waiting-approval','queued','running','review','committed-unsaved']);
   const text=fs.readFileSync(path.join(dir,'journal','task-activity.json'),'utf8');expect(text).not.toContain(media);expect(text).not.toContain(t.instruction);expect(text).not.toContain(lease.token);expect(bridge.warning('home-A')).toBe(false);
   bridge.dispose();emit({phase:'intake:received',operationId:'disposed'});expect(bridge.journal.snapshot('home-A')).toHaveLength(1);
  }finally{if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(dir,{recursive:true,force:true})}
 });
 it('actual process exits abruptly after fsynced activity; cold process recovers read-only then explicitly interrupts without replay',async()=>{
  const dir=fixture();try{
   const bundle=path.join(dir,'activity.cjs');buildSync({entryPoints:[path.resolve('src/main/magic/supervisor/taskActivity.ts')],bundle:true,platform:'node',format:'cjs',outfile:bundle,logLevel:'silent'});
   const appData=path.join(dir,'profile'),script=`const {TaskActivityJournal}=require(${JSON.stringify(bundle)});const j=new TaskActivityJournal(${JSON.stringify(appData)});j.record({homeId:'home-A',operationId:'crash-op',eventId:'accepted',kind:'received'});console.log('PERSISTED');setInterval(()=>{},1000);`;
   const child=spawn(process.execPath,['-e',script],{stdio:['ignore','pipe','pipe'],env:{PATH:process.env.PATH,HOME:dir,DO_NOT_TRACK:'1'}});
   try{const ready=await Promise.race([once(child.stdout,'data'),new Promise<never>((_,reject)=>setTimeout(()=>reject(Error('fixture startup timeout')),2000))]);expect(String(ready[0])).toContain('PERSISTED');const exit=once(child,'exit');child.kill('SIGKILL');await exit;}finally{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');}
   const check=spawnSync(process.execPath,['-e',`const {TaskActivityJournal}=require(${JSON.stringify(bundle)});const j=new TaskActivityJournal(${JSON.stringify(appData)});const before=j.snapshot('home-A')[0].status;const events=j.recover('home-A');const after=j.snapshot('home-A')[0].status;console.log(JSON.stringify({before,after,kind:events[0].kind,second:j.recover('home-A').length}));`],{encoding:'utf8',timeout:5000,env:{PATH:process.env.PATH,HOME:dir,DO_NOT_TRACK:'1'}});
   expect(check.status).toBe(0);expect(JSON.parse(check.stdout)).toEqual({before:'received',after:'interrupted',kind:'interrupted',second:0});
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
 });
 it('corruption and unsafe file are not overwritten; persistence failure does not notify',()=>{
  const dir=fixture();try{
   const j=new TaskActivityJournal(dir),file=path.join(dir,'task-activity.json');let notices=0;j.onEvent(()=>notices++);j.record(received('one'));expect(notices).toBe(1);fs.writeFileSync(file,'invalid');expect(()=>j.record(received('two'))).toThrow();expect(fs.readFileSync(file,'utf8')).toBe('invalid');expect(notices).toBe(1);
   fs.unlinkSync(file);const other=path.join(dir,'outside');fs.writeFileSync(other,'original');fs.symlinkSync(other,file);expect(()=>j.record(received('two'))).toThrow();expect(fs.readFileSync(other,'utf8')).toBe('original');expect(notices).toBe(1);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
 });
});
