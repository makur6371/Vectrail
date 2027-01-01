import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {it,expect} from 'vitest';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {setFullPiWorkerForTest} from '../src/main/magic/fullPiSession';
import {nativeAgentRuntime} from '../src/main/magic/nativeAgent';
import {saveCloudAiConfig,setFullPiSdkEnabled} from '../src/main/settings';
import {verifiedPartialDraft,partialAssetHashes} from '../src/main/magic/partialDraft';
import {createEmptyProject,cloneProject,createSolidClip} from '../src/shared/project';
import {getDurableDataDir} from '../src/main/engine/ffmpeg';

it('validates a conservative empty timeline static native solid draft and rejects originals/effects/animation/unsafe values',()=>{
 const base=createEmptyProject(),draft=cloneProject(base);const c=createSolidClip(draft,'#334455',0,2);
 c.transform={scale:.8,x:.1,y:0,cropLeft:0,cropRight:0,cropTop:0,cropBottom:0};
 expect(verifiedPartialDraft(base,draft)).toBe(true);expect(partialAssetHashes(base,draft)).toEqual({});
 const original=cloneProject(base);createSolidClip(original,'#112233',5,1);const withOriginal=cloneProject(original);createSolidClip(withOriginal,'#334455',0,2);
 expect(verifiedPartialDraft(original,withOriginal)).toBe(true);
 const overlap=cloneProject(original);createSolidClip(overlap,'#334455',5.1,2);expect(verifiedPartialDraft(original,overlap)).toBe(false);
 const invalid=cloneProject(draft);invalid.clips[0].transform!.keyframes=[{time:0,x:1}];expect(verifiedPartialDraft(base,invalid)).toBe(false);
 const outside=cloneProject(draft);outside.clips[0].transform!.x=99;expect(verifiedPartialDraft(base,outside)).toBe(false);
 const injected=cloneProject(draft);injected.clips[0].effects={blur:1};expect(verifiedPartialDraft(base,injected)).toBe(false);
});

it('real Full Pi SDK length stop with clean host tools produces a durable partial review; malformed, tool error and incomplete tool delta do not',async()=>{
 const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'vt-full-provider-recovery-')),old=process.env.VECTRAIL_CACHE_DIR;
 process.env.VECTRAIL_CACHE_DIR=path.join(root,'profile');
 const runtime=nativeAgentRuntime();expect(runtime).toBeTruthy();
 setFullPiWorkerForTest({node:runtime!.node,worker:path.resolve('native-agent-full/full-session-worker.mjs')});
 const workspace=new ProjectWorkspaceService(path.join(root,'projects')),ref=workspace.createProject({name:'Synthetic empty starter'}),store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);
 const saved=fs.readFileSync(ref.canonicalProjectPath);const manager=new AgentSessionManager(store);
 let phase:'length'|'arbitrary'|'unfinished'|'toolError'='length',calls=0,step=0,failure:unknown;
 const server=http.createServer(async(req,res)=>{
  try{
   let raw='';for await(const b of req)raw+=String(b);const data=JSON.parse(raw);calls++;step++;
   expect(req.url).toBe('/v1/chat/completions');expect(data.max_tokens).toBe(4096);
   res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
   const packet=(delta:unknown,finish:string|null=null)=>res.write('data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason:finish}],...(finish==='length'?{usage:{prompt_tokens:33241,completion_tokens:1,total_tokens:33242,prompt_tokens_details:{cached_tokens:28672}}}:{})})+'\n\n');
   const tool=(name:string,args:unknown)=>{packet({role:'assistant',tool_calls:[{index:0,id:'call_'+calls,type:'function',function:{name,arguments:JSON.stringify(args)}}]});packet({},'tool_calls');res.end('data: [DONE]\n\n');};
   if(step===1)return tool('add_solid',{color:'#334455',start:0,duration:2,track:'V1'});
   if(step===2&&phase==='toolError')return tool('set_transform',{clip_id:'unknown',scale:.8,x:0,y:0});
   if(phase==='arbitrary'){res.end('data: {"error":{"message":"DO_NOT_LEAK_RAW_PROVIDER_RESPONSE"}}\n\n');return;}
   if(phase==='unfinished'){packet({role:'assistant',tool_calls:[{index:0,id:'unfinished',type:'function',function:{name:'delete_clips',arguments:'{"clip_ids":['}}]});packet({},'length');res.end('data: [DONE]\n\n');return;}
   packet({role:'assistant',content:'x'});packet({},'length');res.end('data: [DONE]\n\n');
  }catch(e){failure=e;if(!res.headersSent)res.writeHead(500);res.end();}
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 try{
  setFullPiSdkEnabled(true);saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as any).port+'/v1',model:'mock-model',apiKey:'fixture-local-only'});
  const run=async()=>{step=0;const session=manager.createSession('cloud','mock-model');const result=await manager.sendTurn({sessionId:session.id,provider:'cloud',prompt:'Build a basic static background draft from a fresh project.',selectedClipIds:[],reviewBeforeCommit:true,autoApprove:false},false,undefined,true);return result;};
  const good=await run();expect(failure).toBeUndefined();
  expect(good.draft,JSON.stringify(good.items)).toMatchObject({status:'previewing',partial:true,partialReason:'model-output-limit'});
  expect(JSON.stringify(good.items)).toContain('33242');expect(JSON.stringify(good.items)).toContain('未知模型上下文');expect(good.lastExecutionReceipt?.kind).toBe('partial-draft');expect(manager.getWorkbenchDraftPreview(good.id)?.clips).toHaveLength(1);expect(store.project.clips).toHaveLength(0);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);expect(calls).toBe(2);
  const dirs=fs.readdirSync(getDurableDataDir('FullPiSessions'));const dir=path.join(getDurableDataDir('FullPiSessions'),dirs.find(x=>x.startsWith('director-'))!);
  expect(fs.existsSync(path.join(dir,'run-intent.json'))).toBe(false);
  expect(JSON.parse(fs.readFileSync(path.join(dir,'last-partial-receipt.json'),'utf8'))).toMatchObject({terminal:'provider-interrupted',interruption:'model-output-limit',completedTools:1});
  const reopened=new AgentSessionManager(store);expect(reopened.getSession(good.id)?.draft.partialRecovery).toBeTruthy();expect(reopened.restorePartialDraft(good.id).ok).toBe(true);expect(reopened.discardDraft(good.id).ok).toBe(true);manager.discardDraft(good.id);
  for(const bad of ['arbitrary','unfinished','toolError'] as const){phase=bad;const before=calls;const result=await run();expect(result.status,JSON.stringify(result.items)).toBe('error');expect(result.draft.partialRecovery).toBeUndefined();expect(manager.getWorkbenchDraftPreview(result.id)).toBeUndefined();expect(store.project.clips).toHaveLength(0);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);expect(calls-before).toBe(2);expect(JSON.stringify(result.items)).not.toContain('DO_NOT_LEAK_RAW_PROVIDER_RESPONSE');}
 }finally{setFullPiWorkerForTest(undefined);store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
},90000);
