import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {it,expect} from 'vitest';
import {locateNodeBootstrap,nativeRuntimeResourceDirectory} from '../src/main/magic/nodeBootstrap';
import {nativeAgentRuntime,runNativeAgentScope} from '../src/main/magic/nativeAgent';
import {configuredFullPiScope,fullPiRuntimeReady,setFullPiWorkerForTest} from '../src/main/magic/fullPiSession';
import {getFullPiRuntimeSelection,getFullPiSdkEnabled,setFullPiSdkEnabled,saveCloudAiConfig} from '../src/main/settings';
import {getDurableDataDir} from '../src/main/engine/ffmpeg';
import {testCloudAiConnection} from '../src/main/magic/agentConnect';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';import {ProjectStore} from '../src/main/state';
const withCache=async(fn:(tmp:string)=>Promise<void>)=>{const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vt-full-only-'));const old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'profile');try{await fn(tmp);}finally{setFullPiWorkerForTest(undefined);if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(tmp,{recursive:true,force:true});}};
it('Node bootstrap discovery is independent of the legacy worker, rejects missing license, mismatched identity and linked locations',async()=>withCache(async tmp=>{
 const dir=path.join(tmp,'app-owned-node');fs.mkdirSync(dir);const name=process.platform==='win32'?'node.exe':'node',node=path.join(dir,name);
 fs.writeFileSync(node,'structure-only fixture; production manager verifies exact Node hash');fs.writeFileSync(path.join(dir,'NODE-LICENSE'),'fixture license');
 const manifest=path.join(dir,'runtime.json'),meta={bundled:true,coreVersion:'1.12.0',node:'24.15.0',platform:process.platform,arch:process.arch};
 fs.writeFileSync(manifest,JSON.stringify(meta));expect(locateNodeBootstrap(dir)).toBe(node);expect(fs.existsSync(path.join(dir,'worker.mjs'))).toBe(false);
 fs.writeFileSync(manifest,JSON.stringify({...meta,arch:'wrong'}));expect(locateNodeBootstrap(dir)).toBeUndefined();
 fs.writeFileSync(manifest,JSON.stringify(meta));fs.unlinkSync(path.join(dir,'NODE-LICENSE'));expect(locateNodeBootstrap(dir)).toBeUndefined();
 if(process.platform!=='win32'){fs.writeFileSync(path.join(dir,'NODE-LICENSE'),'fixture license');const alias=path.join(tmp,'linked');fs.symlinkSync(dir,alias,'dir');expect(locateNodeBootstrap(alias)).toBeUndefined();}
}));
it('legacy and unreadable settings never become a runnable lightweight or silently overwrite data',async()=>withCache(async()=>{
 const settings=path.join(getDurableDataDir('Config'),'settings.json');expect(getFullPiRuntimeSelection()).toBe('minimal');
 fs.writeFileSync(settings,JSON.stringify({nativeAgentRuntime:'full-sdk',unrecognized:{preserve:true}}));expect(getFullPiRuntimeSelection()).toBe('full-sdk');expect(getFullPiSdkEnabled()).toBe(true);expect(fullPiRuntimeReady()).toBe(false);
 const before=fs.readFileSync(settings);expect(getFullPiRuntimeSelection()).toBe('full-sdk');expect(fs.readFileSync(settings)).toEqual(before);
 fs.writeFileSync(settings,'{bad');expect(()=>getFullPiRuntimeSelection()).toThrow();expect(getFullPiSdkEnabled()).toBe(false);expect(()=>setFullPiSdkEnabled(false)).toThrow();expect(fs.readFileSync(settings,'utf8')).toBe('{bad');
}));
it('actual host Full-only diagnostic and project tool loop work with Node-only fixture; no-scoped or deactivated turns do not call the provider',async()=>withCache(async tmp=>{
 const source=nativeRuntimeResourceDirectory();const dir=path.join(tmp,'node-only');fs.mkdirSync(dir);
 const name=process.platform==='win32'?'node.exe':'node';for(const file of [name,'runtime.json','NODE-LICENSE'])fs.copyFileSync(path.join(source,file),path.join(dir,file));
 if(process.platform!=='win32')fs.chmodSync(path.join(dir,name),0o755);
 const node=locateNodeBootstrap(dir);expect(node).toBeTruthy();expect(fs.existsSync(path.join(dir,'worker.mjs'))).toBe(false);
 // Explicit test fixture injection using actual official SDK 1.12.0; no attempt
 // to qualify production license/activation or real API credentials.
 const worker=path.resolve('native-agent-full/full-session-worker.mjs');expect(fs.existsSync(worker)).toBe(true);setFullPiWorkerForTest({node:node!,worker});
 const store=new ProjectStore();const manager=new AgentSessionManager(store);let requests=0,toolNames:string[][]=[];
 const server=http.createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c;const body=JSON.parse(raw);requests++;toolNames.push((body.tools??[]).map((t:any)=>t.function?.name));res.writeHead(200,{'Content-Type':'text/event-stream'});
 const emit=(delta:unknown,finish_reason:string|null=null)=>res.write('data: '+JSON.stringify({id:'full-only',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason}]})+'\n\n');
 if(body.messages.at(-1)?.role==='tool'){emit({role:'assistant',content:'Actual host tool completed.'});emit({},'stop');}
 else{const tool=toolNames.at(-1)?.includes('add_title')?'add_title':'get_project';emit({role:'assistant',tool_calls:[{index:0,id:'fixture-'+requests,type:'function',function:{name:tool,arguments:JSON.stringify(tool==='add_title'?{text:'Full only',start:0,duration:1,track:'V1'}:{})}}]});emit({},'tool_calls');}res.end('data: [DONE]\n\n');});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const cfg={baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',apiKey:'local-fixture-nonsecret',model:'mock-model',protocol:'openai-chat' as const};
 const binding={providerId:'fixture',model:cfg.model,revision:1};const run=(fullSession=undefined as ReturnType<typeof configuredFullPiScope>)=>runNativeAgentScope({config:cfg,fullSession,prompt:'Fixture',systemPrompt:'Fixture scope',signal:new AbortController().signal,isCurrentProject:()=>true,tools:[],callTool:async()=>{throw Error('Not executed');}});
 try{
  saveCloudAiConfig(cfg);expect(nativeAgentRuntime()).toBeTruthy();expect(fullPiRuntimeReady()).toBe(false);
  expect((await manager.discoverProvider('cloud',true)).turnSupported).toBe(false);
  expect(await run()).toMatchObject({ok:false,notStarted:true});expect(await testCloudAiConnection(cfg,binding)).toMatchObject({ok:false,notStarted:true});
  await expect(manager.sendTurn({provider:'cloud',prompt:'Add title',selectedClipIds:[]})).rejects.toThrow('完整版');expect(requests).toBe(0);
  setFullPiSdkEnabled(true);expect(fullPiRuntimeReady()).toBe(true);expect(await run()).toMatchObject({ok:false,notStarted:true});expect(requests).toBe(0);
  const diagnostic=await testCloudAiConnection(cfg,binding);expect(diagnostic.ok,diagnostic.message).toBe(true);expect(requests).toBe(2);expect(toolNames[0]).toEqual(['get_project']);expect(store.project.clips).toHaveLength(0);
  expect((await manager.discoverProvider('cloud',true)).turnSupported).toBe(true);
  const session=await manager.sendTurn({provider:'cloud',prompt:'Add title',selectedClipIds:[],reviewBeforeCommit:true});expect(session.draft.status,JSON.stringify(session.items)).toBe('previewing');expect(requests).toBe(4);expect(store.project.clips).toHaveLength(0);
  expect(manager.commitDraft(session.id).ok).toBe(true);expect(store.project.clips[0].text?.string).toBe('Full only');
  setFullPiSdkEnabled(false);expect(fullPiRuntimeReady()).toBe(false);const before=requests;expect(await run()).toMatchObject({ok:false,notStarted:true});expect((await testCloudAiConnection(cfg,binding)).notStarted).toBe(true);expect(requests).toBe(before);expect(store.project.clips[0].text?.string).toBe('Full only');
  console.log('FULL_ONLY_BOOTSTRAP actual Node-only fixture + Full SDK diagnostic+project, 4 local requests, no implicit scope/fallback, project retained');
 }finally{store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
}),120000);
