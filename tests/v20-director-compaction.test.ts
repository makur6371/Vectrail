import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {it,expect} from 'vitest';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {configuredFullPiDirectorScope,setFullPiWorkerForTest} from '../src/main/magic/fullPiSession';
import {saveCloudAiConfig,setFullPiSdkEnabled} from '../src/main/settings';
import type {AgentSession,DirectorCompactionInput} from '../src/shared/agentTypes';
it('explicit one-shot director history compression executes real official Pi against loopback only, and continues same project conversation',async()=>{
 const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'vt-director-compact-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'profile');
 // Official source worker + exact lockfile SDK, not a mock SDK or retired runtime.
 // VITEST-only injection uses the current Node; production never accepts it.
 setFullPiWorkerForTest({node:process.execPath,worker:path.resolve('native-agent-full/full-session-worker.mjs')});setFullPiSdkEnabled(true);
 const workspace=new ProjectWorkspaceService(path.join(root,'projects')),ref=workspace.createProject({name:'Synthetic director history'}),store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);
 const saved=fs.readFileSync(ref.canonicalProjectPath),manager=new AgentSessionManager(store);
 let requests=0,phase:'seed'|'compact'|'continued'|'compact-fail'|'compact-hold'='seed',seenSummary=false,seenAttachment=false,fixtureFailure:unknown,arrived:(()=>void)|undefined;
 const server=http.createServer(async(req,res)=>{
  try{let raw='';for await(const b of req)raw+=String(b);const data=JSON.parse(raw);requests++;
   expect(req.url).toBe('/v1/chat/completions');expect(data.model).toBe('mock-model');expect(req.headers.authorization).toBe('Bearer fixture-local-only');
   if(phase.startsWith('compact')){expect(data.tools??[]).toEqual([]);expect(raw).not.toContain('data:image/');if(raw.includes('APPROVED_TEXT_ATTACHMENT_MARKER'))seenAttachment=true;}
   if(phase==='compact-fail'){res.writeHead(503);res.end('Synthetic service unavailable.');return;}
   if(phase==='compact-hold'){arrived?.();return;}
   if(phase==='continued')seenSummary=raw.includes('COMPACTED_CONTEXT_MARKER');
   const text=phase==='compact'?'COMPACTED_CONTEXT_MARKER: retain original approved user goals and verified receipts.':phase==='continued'?'Continued from retained summary.':'EARLY_CONTEXT '+('fixture historic context '.repeat(120));
   res.writeHead(200,{'Content-Type':'text/event-stream'});const packet=(delta:unknown,finish_reason:string|null=null,usage?:unknown)=>res.write('data: '+JSON.stringify({id:'fixture-'+requests,object:'chat.completion.chunk',created:1,model:data.model,choices:[{index:0,delta,finish_reason}],...(usage?{usage}:{})})+'\n\n');
   packet({role:'assistant',content:text});packet({},'stop',{prompt_tokens:700,completion_tokens:200,total_tokens:900});res.end('data: [DONE]\n\n');
  }catch(e){fixtureFailure=e;if(!res.headersSent)res.writeHead(500);res.end();}
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 try{
  saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',model:'mock-model',apiKey:'fixture-local-only'});
  let session=manager.createSession('cloud','mock-model');
  const input=(s:AgentSession):DirectorCompactionInput=>({sessionId:s.id,expectedBindingVersion:s.nativeBindingVersion??0,expectedUpdatedAt:s.updatedAt,expectedProviderRevision:s.nativeBinding!.revision,expectedProjectKey:s.projectKey});
  await expect(manager.compactNativeSession(input(session),async()=>true)).rejects.toThrow();expect(requests).toBe(0);
  for(let i=0;i<5;i++){session=await manager.sendTurn({sessionId:session.id,provider:'cloud',prompt:'Synthetic history '+i+' '+('short fixture input '.repeat(80)),selectedClipIds:[]},false,i===0?'\nPreviously approved synthetic text attachment: APPROVED_TEXT_ATTACHMENT_MARKER':undefined);expect(session.status,JSON.stringify(session.items)).toBe('idle');}
  const before=requests,oldIds=session.items.map(i=>i.id);
  const originalScope=configuredFullPiDirectorScope((store.project.workspace?.id??session.projectKey)+'|'+session.id,session.nativeBinding!,session.nativeBindingVersion??0,session.nativeRecoveryEpoch??0)!;
  const originalDir=path.join(originalScope.root,originalScope.id),originalManifest=JSON.parse(fs.readFileSync(path.join(originalDir,'session-binding.json'),'utf8')),originalArchive=fs.readFileSync(path.join(originalDir,'sessions',originalManifest.file));
  expect(await manager.compactNativeSession(input(session),async details=>{expect(manager.hasWorkspaceLock()).toBe(true);expect(details.model).toBe('mock-model');expect(details.endpoint).toContain('http://127.0.0.1:');return false;})).toBeUndefined();expect(requests).toBe(before);expect(manager.hasWorkspaceLock()).toBe(false);
  await expect(manager.compactNativeSession({...input(session),expectedUpdatedAt:0},async()=>true)).rejects.toThrow();expect(requests).toBe(before);
  phase='compact';const compact=await manager.compactNativeSession(input(session),async()=>true);expect(fixtureFailure).toBeUndefined();expect(compact?.status,JSON.stringify(compact?.items)).toBe('idle');expect(seenAttachment).toBe(true);
  expect(compact?.id).toBe(session.id);expect(requests-before).toBeGreaterThan(0);expect(requests-before).toBeLessThanOrEqual(2);expect(manager.hasWorkspaceLock()).toBe(false);
  expect(compact?.items.map(i=>i.id)).toEqual(expect.arrayContaining(oldIds));expect(JSON.stringify(compact?.items)).toContain('历史上下文已压缩');
  const scope=configuredFullPiDirectorScope((store.project.workspace?.id??session.projectKey)+'|'+session.id,session.nativeBinding!,session.nativeBindingVersion??0,session.nativeRecoveryEpoch??0)!;
  const dir=path.join(scope.root,scope.id),manifest=JSON.parse(fs.readFileSync(path.join(dir,'session-binding.json'),'utf8')),archive=path.join(dir,'sessions',manifest.file),raw=fs.readFileSync(archive,'utf8');
  expect(manifest.file).toBe(originalManifest.file);expect(manifest.sessionId).toBe(originalManifest.sessionId);expect(fs.readFileSync(archive).subarray(0,originalArchive.length)).toEqual(originalArchive);
  const compactCalls=requests-before;expect(raw).toContain('COMPACTED_CONTEXT_MARKER');expect(raw).toContain('EARLY_CONTEXT');expect(raw).not.toContain('fixture-local-only');expect(fs.existsSync(path.join(dir,'run-intent.json'))).toBe(false);
  phase='continued';const prior=requests;const next=await manager.sendTurn({sessionId:session.id,provider:'cloud',prompt:'Continue only this new task',selectedClipIds:[]});expect(next.status,JSON.stringify(next.items)).toBe('idle');expect(requests-prior).toBe(1);expect(seenSummary).toBe(true);
  const continuedCalls=requests-prior;
  const seeded=async()=>{
   phase='seed';let s=manager.createSession('cloud','mock-model');
   for(let i=0;i<5;i++){s=await manager.sendTurn({sessionId:s.id,provider:'cloud',prompt:'New isolated history '+i+' '+('fixture input '.repeat(100)),selectedClipIds:[]});expect(s.status,JSON.stringify(s.items)).toBe('idle');}
   const sc=configuredFullPiDirectorScope((store.project.workspace?.id??s.projectKey)+'|'+s.id,s.nativeBinding!,s.nativeBindingVersion??0,s.nativeRecoveryEpoch??0)!;
   const d=path.join(sc.root,sc.id),m=JSON.parse(fs.readFileSync(path.join(d,'session-binding.json'),'utf8')),a=path.join(d,'sessions',m.file);return {s,a,bytes:fs.readFileSync(a),ids:s.items.map(i=>i.id)};
  };
  const bad=await seeded();phase='compact-fail';const beforeFailure=requests;const failed=await manager.compactNativeSession(input(bad.s),async()=>true);
  expect(failed?.status).toBe('error');expect(requests-beforeFailure).toBe(1);expect(manager.hasWorkspaceLock()).toBe(false);expect(failed?.items.map(i=>i.id)).toEqual(expect.arrayContaining(bad.ids));expect(fs.readFileSync(bad.a).subarray(0,bad.bytes.length)).toEqual(bad.bytes);
  const failureCalls=requests-beforeFailure;
  const cancelledFixture=await seeded();phase='compact-hold';const beforeCancel=requests,started=new Promise<void>(r=>arrived=r);
  const inFlight=manager.compactNativeSession(input(cancelledFixture.s),async()=>true);await started;expect(manager.cancelActiveRun(cancelledFixture.s.id)).toBe(true);
  const cancelled=await inFlight;expect(cancelled?.status,JSON.stringify(cancelled?.items)).toBe('idle');expect(requests-beforeCancel).toBe(1);expect(manager.hasWorkspaceLock()).toBe(false);expect(cancelled?.items.map(i=>i.id)).toEqual(expect.arrayContaining(cancelledFixture.ids));expect(fs.readFileSync(cancelledFixture.a).subarray(0,cancelledFixture.bytes.length)).toEqual(cancelledFixture.bytes);
  expect(fixtureFailure).toBeUndefined();expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);expect(store.project.clips).toHaveLength(0);
  console.log('REAL_OFFICIAL_DIRECTOR_COMPACTION_EVIDENCE',JSON.stringify({seedRequests:before,approvedCompactionRequests:compactCalls,continuedRequests:continuedCalls,failedCompactionRequests:failureCalls,cancelledCompactionRequests:requests-beforeCancel,previouslyApprovedTextAttachmentResent:seenAttachment,archiveOriginalPrefixUnchanged:true,projectBytesUnchanged:true,newRequestContainsSummary:seenSummary,realExternalModelCalls:0}));
 }finally{setFullPiWorkerForTest(undefined);store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
},120000);
