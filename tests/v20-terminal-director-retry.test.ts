import {enableFullPiNativeQa,clearFullPiNativeQa} from './fullPiNativeQaFixture';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import http from 'node:http';
import {it,expect} from 'vitest';
import {ProjectStore} from '../src/main/state';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {OrdinarySessionArchive} from '../src/main/magic/ordinarySessionArchive';
import {WorkMemoryRuntime} from '../src/main/magic/workMemoryRuntime';
import {WorkMemoryStore} from '../src/main/magic/projectMemory';
import {resolveAppDataRoot} from '../src/main/engine/ffmpeg';
import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';
import {WorkbenchPermissionGate} from '../src/main/magic/supervisor/permissionGate';
import {bindNativeProvider} from '../src/main/providerProfiles';
import {saveCloudAiConfig} from '../src/main/settings';
import {providerModelOptionId} from '../src/shared/providerProfiles';
import {DIRECTOR_RECOVERY_BOUNDARY_TEXT,type AgentSessionItem} from '../src/shared/agentTypes';
import {randomUUID} from 'node:crypto';
import {configuredFullPiDirectorScope} from '../src/main/magic/fullPiSession';

it('real saved terminal timeout/discarded director history accepts a new exact user-authorized manual task after restart, with no extra model call',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-terminal-retry-')),old=process.env.VECTRAIL_CACHE_DIR,cache=path.join(root,'cache');process.env.VECTRAIL_CACHE_DIR=cache;enableFullPiNativeQa();
 let workspace=new ProjectWorkspaceService(path.join(root,'projects')),ref=workspace.createProject({name:'Synthetic restart fixture'}),store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);
 store.mutate(p=>p.clips.push({id:'original',kind:'solid',trackID:p.videoTracks[0].id,start:0,duration:2,color:{r:.1,g:.1,b:.1,a:1}}));store.saveToFile();
 const saved=fs.readFileSync(ref.canonicalProjectPath);
 let phase:'discard'|'timeout'|'fabricated'|'readonly'|'retry'|'boundary'='discard',calls=0,step=0,approvals=0,supervisorCalls=0,approve=true;const recoveryWire:{oldAbsent:boolean,unfinishedAbsent:boolean,completedPresent:boolean,attachmentAbsent:boolean,memoryHidden:boolean,memoryConfirmed:boolean,memoryMetadata:boolean,currentPresent:boolean}[]=[];
 const srv=http.createServer(async(req,res)=>{
  let raw='';for await(const b of req)raw+=b;const body=JSON.parse(raw),names=(body.tools??[]).map((t:any)=>t.function.name);
  if(names.includes('workspace_list'))supervisorCalls++;calls++;res.writeHead(200,{'Content-Type':'text/event-stream'});
  const packet=(delta:any,reason:string|null=null)=>res.write('data: '+JSON.stringify({id:'qa',object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason:reason}]})+'\n\n');
  if(phase==='boundary'){const wire=JSON.stringify(body.messages);recoveryWire.push({oldAbsent:!wire.includes('ISOLATED_OLD_INTERRUPTED')&&!wire.includes('ISOLATED_RAW_ARCHIVE'),unfinishedAbsent:!wire.includes('UNSTARTED_PREVIOUS_REQUEST'),completedPresent:wire.includes('SAFE_RECOVERY_PAIR_USER')&&wire.includes('SAFE_RECOVERY_PAIR_ANSWER'),attachmentAbsent:!wire.includes('ATTACHMENT_PRIVATE_LABEL')&&!wire.includes('ATTACHMENT_DERIVED_ANSWER'),memoryHidden:!wire.includes('OLD_MEMORY_INTERRUPTED_BRIEF')&&!wire.includes('OLD_MEMORY_INTERRUPTED_REASON')&&!wire.includes('OLD_MEMORY_FAILED_BRIEF')&&!wire.includes('OLD_MEMORY_FAILED_REASON')&&!wire.includes('OLD_MEMORY_OBSERVED_BRIEF'),memoryConfirmed:wire.includes('RECOVERY_CONFIRMED_GOAL')&&wire.includes('RECOVERY_CONFIRMED_CONSTRAINT'),memoryMetadata:wire.includes('recovery-old-interrupted')&&wire.includes('recovery-old-failed'),currentPresent:wire.includes(recoveryWire.length===0?'New explicit recovery discussion':'Another explicit discussion')});packet({role:'assistant',content:'Synthetic fresh discussion.'});packet({},'stop');res.end('data: [DONE]\n\n');return;}
  if(phase==='fabricated'){packet({role:'assistant',content:'已经咨询专项，建立V3并新增第9片段。已生成可预览草稿。'});packet({},'stop');res.end('data: [DONE]\n\n');return;}
  if(step++===0){packet({role:'assistant',tool_calls:[{index:0,id:'call-'+calls,type:'function',function:phase==='readonly'?{name:'get_project',arguments:'{}'}:{name:'add_title',arguments:JSON.stringify({text:'Synthetic '+phase,start:0,duration:1,track:'V2'})}}]});packet({},'tool_calls');res.end('data: [DONE]\n\n');return;}
  if(phase==='timeout'){res.flushHeaders();return;} // actual stalled provider response; changed title cannot pass partial gate
  packet({role:'assistant',content:'Synthetic director edit only.'});packet({},'stop');res.end('data: [DONE]\n\n');
 });
 await new Promise<void>(r=>srv.listen(0,'127.0.0.1',r));
 const open=()=>{
  const manager=new AgentSessionManager(store,undefined,undefined,{initialMs:7000,maximumMs:10000,progressExtensionMs:0}),memory=new WorkMemoryRuntime(store,workspace);manager.setWorkMemory(memory);let held=false;
  const host={isIdle:()=>!held&&!manager.hasWorkspaceLock()&&!store.isDirty,prepareForSession:()=>{},acquire:()=>{if(held||store.isDirty||manager.hasWorkspaceLock())throw Error('busy');held=true;return {assertCurrent:()=>{if(!held||store.isDirty)throw Error('stale');},release:()=>{held=false;}};}};
  const wb=new SupervisorWorkbench(workspace,manager,host,path.join(root,'home'),undefined,memory);
  store.onProjectPersisted(()=>{memory.reconcileSaved();wb.publishSavedNotices(ref.workspaceId);});
  const gate=new WorkbenchPermissionGate({getHome:id=>wb.getHomeSession(id),assertBinding:b=>{bindNativeProvider(undefined,b);},resolveWorkspace:id=>workspace.resolveProject(id),isIdle:()=>host.isIdle()&&!wb.isBusy(),approve:async()=>{approvals++;return approve;},run:i=>wb.run(i)});
  return {manager,wb,gate,host};
 };
 try{
  saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(srv.address() as any).port+'/v1',model:'mock-model',apiKey:'fake-local-terminal-retry'});
  let app=open();const home=app.wb.createHomeSession('mock-model'),submit=()=>{step=0;return app.gate.submit({sessionId:home.id,prompt:'安排剪辑：只在合成工程添加一条测试标题。',mode:'handoff',selectedWorkspaceId:ref.workspaceId,expectedRevision:workspace.resolveProject(ref.workspaceId).revision,modelSelection:providerModelOptionId(home.binding.providerId,home.binding.model)});};
  const first=await submit();expect(first.state).toBe('review');const id=first.projectSessionId!;app.wb.review(first.taskId!,'discard');expect(app.manager.getSession(id)?.draft.status).toBe('discarded');
  phase='timeout';const failed=await submit();expect(failed.state).toBe('failed');expect(failed.projectSessionId).toBe(id);expect(app.host.isIdle()).toBe(true);expect(calls).toBe(4);expect(supervisorCalls).toBe(0);
  const prior=app.manager.getSession(id)!;const oldScope=configuredFullPiDirectorScope(ref.workspaceId+'|'+id,prior.nativeBinding!)!,oldDir=path.join(oldScope.root,oldScope.id),oldMarker=path.join(oldDir,'run-intent.json'),markerBytes=fs.readFileSync(oldMarker);const oldFiles=fs.readdirSync(oldDir,{recursive:true}).map(String).filter(f=>fs.lstatSync(path.join(oldDir,f)).isFile()).map(f=>({f,bytes:fs.readFileSync(path.join(oldDir,f))}));expect(prior.status).toBe('error');expect(prior.draft.status).toBe('discarded');expect(prior.items.at(-1)?.kind).toBe('error');expect(prior.draft.partialRecovery).toBeUndefined();
  // Model actual old R5 serialized history shape: original 45 items and old
  // timeout wording. Only the synthetic fixture is rewritten, no live profile.
  const last=prior.items.at(-1)!;if(last.kind==='error')last.message='Native Agent timed out; uncommitted changes were discarded.';
  const extra:AgentSessionItem[]=Array.from({length:45-prior.items.length},(_,i)=>({id:'old-history-'+i,kind:'assistant',timestamp:i,text:'Synthetic historical answer '+i,streaming:false}));
  prior.items=JSON.parse(JSON.stringify([...extra,...prior.items]));
  const archive=new OrdinarySessionArchive(path.join(cache,'AgentSessions'),s=>s);archive.save(prior);
  expect(prior.items).toHaveLength(45);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);
  store.dispose();workspace=new ProjectWorkspaceService(path.join(root,'projects'));store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);app=open();expect(app.manager.getSession(id)?.items).toEqual(prior.items);expect(app.manager.getSession(id)?.status).toBe('error');
  approve=false;phase='retry';const denied=await submit();expect(denied.ok).toBe(false);expect(calls).toBe(4);expect(app.manager.getSession(id)?.items).toEqual(prior.items);expect(app.manager.getSession(id)?.status).toBe('error');expect(app.manager.getSession(id)?.nativeRecoveryEpoch??0).toBe(0);expect(fs.readFileSync(oldMarker)).toEqual(markerBytes);
  approve=true;phase='fabricated';const fabrication=await submit();expect(app.manager.getSession(id)?.nativeRecoveryEpoch).toBe(1);for(const f of oldFiles)expect(fs.readFileSync(path.join(oldDir,f.f))).toEqual(f.bytes);expect(fabrication.state).toBe('failed');expect(fabrication.ok).toBe(false);expect(fabrication.projectSessionId).toBe(id);expect(app.wb.getTask(fabrication.taskId!)?.executionOutcome).toBe('not-executed');expect(app.wb.getTask(fabrication.taskId!)?.handoff?.resultRefs).toEqual([]);expect(app.wb.getTaskStatuses(home.id,fabrication.taskId!)[0]?.status).toBe('not-executed');const fabricated=app.manager.getSession(id)!;expect(fabricated.items.slice(0,45)).toEqual(prior.items);expect(fabricated.items.slice(45).some(i=>i.kind==='assistant'&&i.executionClaim==='unverified'&&i.text.includes('未执行'))).toBe(true);expect(fabricated.items.slice(45).some(i=>i.kind==='tool'||i.kind==='draft')).toBe(false);expect(fabricated.draft).toEqual(prior.draft);expect(app.wb.getDraftPreview(fabrication.taskId!)).toBeUndefined();expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);expect(calls).toBe(5);expect(app.host.isIdle()).toBe(true);
  phase='readonly';const read=await submit();expect(read.state).toBe('failed');expect(app.wb.getTask(read.taskId!)?.executionOutcome).toBe('no-change');expect(app.wb.getTask(read.taskId!)?.handoff?.resultRefs).toHaveLength(1);expect(app.manager.getSession(id)?.lastExecutionReceipt?.kind).toBe('tools-no-change');expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);expect(calls).toBe(7);
  phase='retry';const retry=await submit();expect(retry.state,JSON.stringify(retry)).toBe('review');expect(retry.projectSessionId).toBe(id);expect(calls).toBe(9);expect(supervisorCalls).toBe(0);expect(app.manager.getSession(id)?.items.slice(0,45)).toEqual(prior.items);expect(app.wb.getDraftPreview(retry.taskId!)?.clips).toHaveLength(2);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);
  app.wb.review(retry.taskId!,'commit');expect(app.wb.getTaskStatuses(home.id,retry.taskId!)[0]?.status).toBe('committed-unsaved');expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);
  store.saveToFile();expect(app.wb.getTaskStatuses(home.id,retry.taskId!)[0]?.status).toBe('saved');expect(app.host.isIdle()).toBe(true);
  const reread=new AgentSessionManager(store);expect(reread.getSession(id)?.items.slice(0,45)).toEqual(prior.items);expect(reread.getSession(id)?.nativeRecoveryEpoch).toBe(1);expect(reread.getSession(id)?.status).toBe('idle');expect(store.project.clips).toHaveLength(2);expect(calls).toBe(9);expect(approvals).toBe(6);
  // Simulate the durable crash boundary after the new epoch/visible marker
  // was saved but before the SDK worker started. No actual old SDK file is
  // opened; only fixture bytes and authorized synthetic public history.
  const boundary=reread.createSession('cloud','mock-model'),marker:AgentSessionItem={id:'native-recovery-1-run-1700000000000-abcd',kind:'progress',timestamp:1700000000000,stage:'thinking',statusText:DIRECTOR_RECOVERY_BOUNDARY_TEXT,done:true};
  const oldBoundaryScope=configuredFullPiDirectorScope(ref.workspaceId+'|'+boundary.id,boundary.nativeBinding!)!,oldBoundaryDir=path.join(oldBoundaryScope.root,oldBoundaryScope.id);fs.mkdirSync(oldBoundaryDir);
  const boundaryIntent=path.join(oldBoundaryDir,'run-intent.json'),boundaryBytes=Buffer.from(JSON.stringify({scopeId:oldBoundaryScope.id,nonce:randomUUID(),openedAt:Date.now()}));fs.writeFileSync(boundaryIntent,boundaryBytes);
  const rawFixture=path.join(oldBoundaryDir,'old-archive-fixture.jsonl');fs.writeFileSync(rawFixture,'ISOLATED_RAW_ARCHIVE');
  boundary.nativeRecoveryEpoch=1;boundary.status='running';boundary.activeRunId='synthetic-crash-before-spawn';boundary.items=[
   {id:'old-interrupted',kind:'user',timestamp:1,text:'ISOLATED_OLD_INTERRUPTED',attachments:[{kind:'asset',label:'ATTACHMENT_PRIVATE_LABEL'}]},
   {id:'old-failed',kind:'error',timestamp:2,message:'interrupted'},marker,
   {id:'safe-user',kind:'user',timestamp:3,text:'SAFE_RECOVERY_PAIR_USER'},{id:'safe-answer',kind:'assistant',timestamp:4,text:'SAFE_RECOVERY_PAIR_ANSWER',streaming:false},
   {id:'attachment-user',kind:'user',timestamp:5,text:'Attachment question',attachments:[{kind:'asset',label:'ATTACHMENT_PRIVATE_LABEL'}]},{id:'attachment-answer',kind:'assistant',timestamp:6,text:'ATTACHMENT_DERIVED_ANSWER',streaming:false},
   {id:'before-crash-user',kind:'user',timestamp:7,text:'UNSTARTED_PREVIOUS_REQUEST'},{id:'before-crash-progress',kind:'progress',timestamp:8,stage:'thinking',statusText:'Starting',done:false}
  ];
  const boundaryArchive=new OrdinarySessionArchive(path.join(cache,'AgentSessions'),s=>s);
  expect(()=>boundaryArchive.save({...boundary,items:boundary.items.filter(i=>i.id!==marker.id)})).toThrow(/boundary/);
  expect(()=>boundaryArchive.save({...boundary,items:[...boundary.items,marker]})).toThrow(/boundary/);
  const newBoundaryScope=configuredFullPiDirectorScope(ref.workspaceId+'|'+boundary.id,boundary.nativeBinding!,0,1)!;expect(fs.existsSync(path.join(newBoundaryScope.root,newBoundaryScope.id))).toBe(false);
  boundaryArchive.save(boundary);const afterCrash=new AgentSessionManager(store);expect(afterCrash.getSession(boundary.id)?.nativeRecoveryEpoch).toBe(1);
  // Real production WorkMemoryRuntime: old task briefs and observed text
  // could otherwise re-enter the new model's context independently of SDK
  // history. Keep confirmed constraints/goal and validated task IDs.
  const memoryLedger=new WorkMemoryStore(path.join(resolveAppDataRoot(),'WorkMemory')),memoryScope={kind:'project' as const,workspaceId:ref.workspaceId},revision=workspace.resolveProject(ref.workspaceId).revision;
  const hostSource=()=>({kind:'verified-host' as const,eventId:randomUUID()}),userSource=()=>({kind:'user-confirmed' as const,eventId:randomUUID()});
  let memoryState=memoryLedger.read(memoryScope);
  memoryState=memoryLedger.setGoal(memoryScope,{expectedVersion:memoryState.version,value:'RECOVERY_CONFIRMED_GOAL',source:userSource()});
  memoryState=memoryLedger.updateFact(memoryScope,{expectedVersion:memoryState.version,key:'recovery-confirmed-constraint',value:'RECOVERY_CONFIRMED_CONSTRAINT',category:'constraint',source:userSource()});
  memoryState=memoryLedger.updateFact(memoryScope,{expectedVersion:memoryState.version,key:'recovery-observed-brief',value:'OLD_MEMORY_OBSERVED_BRIEF',category:'project-fact',source:hostSource()});
  for(const status of ['interrupted','failed'] as const){
   const taskId='recovery-old-'+status,label=status.toUpperCase();
   memoryState=memoryLedger.createTask(memoryScope,{expectedVersion:memoryState.version,id:taskId,brief:'OLD_MEMORY_'+label+'_BRIEF',phase:'editing',baseRevision:revision,source:hostSource()});
   memoryState=memoryLedger.transitionTask(memoryScope,{expectedVersion:memoryState.version,id:taskId,attempt:1,status:'running',currentRevision:revision,source:hostSource()});
   memoryState=memoryLedger.transitionTask(memoryScope,{expectedVersion:memoryState.version,id:taskId,attempt:1,status,currentRevision:revision,reason:'OLD_MEMORY_'+label+'_REASON',source:hostSource()});
  }
  afterCrash.setWorkMemory(new WorkMemoryRuntime(store,workspace));
  const beforeBoundaryProject=fs.readFileSync(ref.canonicalProjectPath);phase='boundary';
  const freshInput={sessionId:boundary.id,provider:'cloud' as const,prompt:'New explicit recovery discussion',selectedClipIds:[],reviewBeforeCommit:true};
  const boundaryTurn=await afterCrash.sendTurn(freshInput,false,undefined,false,freshInput.prompt,'direct-user-turn');expect(boundaryTurn.status).toBe('idle');expect(boundaryTurn.id).toBe(boundary.id);expect(boundaryTurn.nativeRecoveryEpoch).toBe(1);expect(calls).toBe(10);
  expect(recoveryWire).toEqual([{oldAbsent:true,unfinishedAbsent:true,completedPresent:true,attachmentAbsent:true,memoryHidden:true,memoryConfirmed:true,memoryMetadata:true,currentPresent:true}]);expect(fs.readFileSync(boundaryIntent)).toEqual(boundaryBytes);expect(fs.readFileSync(rawFixture,'utf8')).toBe('ISOLATED_RAW_ARCHIVE');expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(beforeBoundaryProject);
  const scopeBinding=fs.readFileSync(path.join(newBoundaryScope.root,newBoundaryScope.id,'session-binding.json'));const nextInput={...freshInput,prompt:'Another explicit discussion'};
  const nextBoundaryTurn=await afterCrash.sendTurn(nextInput,false,undefined,false,nextInput.prompt,'direct-user-turn');expect(nextBoundaryTurn.id).toBe(boundary.id);expect(nextBoundaryTurn.nativeRecoveryEpoch).toBe(1);expect(calls).toBe(11);expect(recoveryWire).toHaveLength(2);expect(recoveryWire[1]).toEqual(recoveryWire[0]);expect(fs.readFileSync(path.join(newBoundaryScope.root,newBoundaryScope.id,'session-binding.json'))).toEqual(scopeBinding);expect(fs.readFileSync(boundaryIntent)).toEqual(boundaryBytes);expect(memoryLedger.read(memoryScope).tasks.find(t=>t.id==='recovery-old-interrupted')?.brief).toBe('OLD_MEMORY_INTERRUPTED_BRIEF');expect(memoryLedger.read(memoryScope).tasks.find(t=>t.id==='recovery-old-failed')?.reason).toBe('OLD_MEMORY_FAILED_REASON');
 }finally{store.dispose();srv.closeAllConnections();await new Promise<void>(r=>srv.close(()=>r()));clearFullPiNativeQa();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
},60000);
