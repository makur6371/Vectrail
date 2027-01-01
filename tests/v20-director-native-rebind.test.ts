import {enableFullPiNativeQa,clearFullPiNativeQa} from './fullPiNativeQaFixture';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {expect,it} from 'vitest';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {configuredFullPiDirectorScope,fullPiInput} from '../src/main/magic/fullPiSession';
import {setFullPiSdkEnabled} from '../src/main/settings';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {WorkMemoryRuntime} from '../src/main/magic/workMemoryRuntime';
import {saveProvider} from '../src/main/providerProfiles';
import {providerModelOptionId} from '../src/shared/providerProfiles';
import type {AgentSession} from '../src/shared/agentTypes';

it('keeps the real director, completed tasks/receipts and bounded history through same-account model rebind/restart; rejects busy, stale and other recipient',async()=>{

 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-native-rebind-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');enableFullPiNativeQa();
 const wp=new ProjectWorkspaceService(path.join(root,'projects')),ref=wp.createProject({name:'Director switch'});
 let store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);
 let manager=new AgentSessionManager(store),memory=new WorkMemoryRuntime(store,wp);manager.setWorkMemory(memory);store.onProjectPersisted(()=>memory.reconcileSaved());
 const scope={kind:'project' as const,workspaceId:ref.workspaceId};
 const calls:Array<{model:string;messages:any[]}>=[];let hold=false,held=false,seq=0,otherCalls=0;
 const server=http.createServer(async(req,res)=>{
  let raw='';for await(const b of req)raw+=String(b);
  if(req.method!=='POST'||req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
  const body=JSON.parse(raw);calls.push({model:body.model,messages:body.messages});
  if(hold){held=true;return;}
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const chunk=(delta:unknown,finish_reason:string|null=null)=>res.write('data: '+JSON.stringify({id:'qa',object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason}]})+'\n\n');
  if(body.model==='model-A'&&body.messages.at(-1)?.role!=='tool'){
   chunk({role:'assistant',tool_calls:[{index:0,id:'RAW_TOOL_CALL_SENTINEL-'+(++seq),type:'function',function:{name:'add_title',arguments:JSON.stringify({text:'Actual saved title',start:0,duration:2,track:'V1'})}}]});chunk({},'tool_calls');
  }else{chunk({role:'assistant',content:body.model==='model-A'?'Actual first tool completed.':'Second model continued.'});chunk({},'stop');}
  res.end('data: [DONE]\n\n');
 });
 const other=http.createServer((_req,res)=>{otherCalls++;res.writeHead(500).end();});
 await Promise.all([new Promise<void>(r=>server.listen(0,'127.0.0.1',r)),new Promise<void>(r=>other.listen(0,'127.0.0.1',r))]);
 try{
  const endpoint=(s:http.Server)=>'http://127.0.0.1:'+(s.address() as {port:number}).port+'/v1';
  const p=saveProvider({name:'Fixture account',baseUrl:endpoint(server),protocol:'openai-chat',authKind:'none-loopback',source:'manual',models:['model-A','model-B'],enabled:true});
  const q=saveProvider({name:'Other recipient',baseUrl:endpoint(other),protocol:'openai-chat',authKind:'none-loopback',source:'manual',models:['model-B'],enabled:true});
  const a=providerModelOptionId(p.id,'model-A'),b=providerModelOptionId(p.id,'model-B');
  const initial=manager.createSession('cloud',a),sid=initial.id;
  const change=(s:AgentSession,modelSelection=b,expectedProviderRevision=p.revision)=>manager.rebindNativeSession({sessionId:s.id,modelSelection,expectedProviderRevision,expectedBindingVersion:s.nativeBindingVersion??0,expectedUpdatedAt:s.updatedAt,expectedProjectKey:s.projectKey});
  const first=await manager.sendTurn({sessionId:sid,provider:'cloud',model:a,prompt:'Earlier first exact user request',selectedClipIds:[],reviewBeforeCommit:true});
  expect(first.draft.status).toBe('previewing');expect(calls).toHaveLength(2);
  expect(()=>change(first)).toThrow(/finish|discard/i);
  expect(manager.getSession(sid)?.nativeBinding?.model).toBe('model-A');
  expect(manager.commitDraft(sid).ok).toBe(true);store.saveToFile();memory.reconcileSaved();
  const before=manager.getSession(sid)!,tasks=memory.get(scope);expect(tasks.tasks.some(t=>t.status==='completed'&&t.receipt?.artifactRefs.some(x=>x.kind==='project'&&x.id===ref.workspaceId)&&t.receipt?.artifactRefs.some(x=>x.kind==='draft'))).toBe(true);
  const disk=fs.readFileSync(ref.canonicalProjectPath), count=calls.length;
  expect(()=>change(before,providerModelOptionId(q.id,'model-B'),q.revision)).toThrow(/separate conversation/i);
  expect(()=>change(before,b,p.revision+1)).toThrow(/configuration|connection/i);
  const rebound=change(before);expect(rebound.id).toBe(sid);expect(rebound.nativeBinding?.model).toBe('model-B');expect(rebound.nativeBindingVersion).toBe(1);
  expect(rebound.items).toEqual(before.items);expect(rebound.lastExecutionReceipt).toEqual(before.lastExecutionReceipt);expect(rebound.draft).toEqual(before.draft);
  expect(manager.listSessions()).toHaveLength(1);expect(memory.get(scope)).toEqual(tasks);
  expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(disk);expect(calls).toHaveLength(count);expect(otherCalls).toBe(0);
  // Optional full SDK scopes are isolated by the host epoch; old SDK archives
  // remain untouched, no migration of prior raw tool/image data or permissions.
  setFullPiSdkEnabled(false);expect(configuredFullPiDirectorScope(sid,rebound.nativeBinding!,1)).toBeUndefined();
  setFullPiSdkEnabled(true);
  const e0=configuredFullPiDirectorScope(sid,before.nativeBinding!,0)!,e1=configuredFullPiDirectorScope(sid,rebound.nativeBinding!,1)!;
  expect(e0.id).not.toBe(e1.id);
  fs.mkdirSync(path.join(e0.root,e0.id),{recursive:true});const priorFile=path.join(e0.root,e0.id,'session-binding.json');
  fs.writeFileSync(priorFile,'PRIVATE_RAW_TOOL_OR_IMAGE_SENTINEL');const prior=fs.readFileSync(priorFile);
  const epochInput=fullPiInput(e1,{baseUrl:endpoint(server),apiKey:'',model:'model-B'} as any);
  expect(epochInput.expectedPreviousBinding).toBeUndefined();expect(fs.readFileSync(priorFile)).toEqual(prior);expect(JSON.stringify(epochInput)).not.toContain('PRIVATE_RAW_TOOL_OR_IMAGE_SENTINEL');
  setFullPiSdkEnabled(true);
  expect(()=>change(before,a)).toThrow(/changed/);
  store.dispose();store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);manager=new AgentSessionManager(store);memory=new WorkMemoryRuntime(store,wp);manager.setWorkMemory(memory);
  const restored=manager.getSession(sid)!;expect(restored.nativeBinding).toEqual(rebound.nativeBinding);expect(restored.nativeBindingVersion).toBe(1);expect(restored.items).toEqual(rebound.items);expect(memory.get(scope)).toEqual(tasks);
  const second=await manager.sendTurn({sessionId:sid,provider:'cloud',model:b,prompt:'Continue exact prior request',selectedClipIds:[],reviewBeforeCommit:true});
  expect(second.id).toBe(sid);expect(calls).toHaveLength(count+1);expect(calls.at(-1)?.model).toBe('model-B');
  const wire=calls.at(-1)!.messages;const txt=(m:any)=>typeof m.content==='string'?m.content:m.content.map((x:any)=>x.text??'').join('');
  expect(wire.some(m=>m.role==='user'&&txt(m)==='Earlier first exact user request')).toBe(true);
  expect(wire.some(m=>m.role==='assistant'&&txt(m).includes('Actual first tool completed.'))).toBe(true);
  expect(wire.some(m=>m.role==='tool')).toBe(false);expect(JSON.stringify(wire)).not.toContain('RAW_TOOL_CALL_SENTINEL');expect(otherCalls).toBe(0);
  expect(manager.listSessions()).toHaveLength(1);expect(store.project.clips.some(c=>c.text?.string==='Actual saved title')).toBe(true);
  hold=true;const running=manager.sendTurn({sessionId:sid,provider:'cloud',model:b,prompt:'A held request',selectedClipIds:[],reviewBeforeCommit:true});
  for(let i=0;i<100&&!held;i++)await new Promise(r=>setTimeout(r,30));expect(held).toBe(true);
  expect(()=>change(manager.getSession(sid)!,a)).toThrow(/finish|discard/i);expect(manager.cancelActiveRun(sid)).toBe(true);await running;
  expect(manager.getSession(sid)?.nativeBinding?.model).toBe('model-B');expect(otherCalls).toBe(0);
  console.log('ACTUAL_DIRECTOR_MODEL_REBIND_PASS',JSON.stringify({sameSession:true,oldSavedReceipt:true,reload:true,priorUserText:true,priorAssistantText:true,toolRawOmitted:true,busyRejected:true,otherProviderCalls:0}));
 }finally{
  store.dispose();server.closeAllConnections();other.closeAllConnections();await Promise.all([new Promise<void>(r=>server.close(()=>r())),new Promise<void>(r=>other.close(()=>r()))]);clearFullPiNativeQa();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});
 }
},60000);
