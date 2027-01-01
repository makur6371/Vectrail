import {enableFullPiNativeQa,clearFullPiNativeQa} from './fullPiNativeQaFixture';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';import {Readable} from 'node:stream';
import {it,expect} from 'vitest';import {createPublicWebCapability,createCurrentMessagePublicWebApprover,type WebReadScope} from '../src/main/magic/publicWeb';
import {ProjectStore} from '../src/main/state';import {ProjectWorkspaceService} from '../src/main/projectWorkspace';import {AgentSessionManager} from '../src/main/magic/agentSessionManager';import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';import {saveCloudAiConfig} from '../src/main/settings';
it('actual native model invokes public Web through main-owned scope, user bare-domain grants exact HTTPS read without a separate modal, synthetic body and source returned; model-selected second URL denied',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-web-workbench-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');enableFullPiNativeQa();
 const store=new ProjectStore(),workspace=new ProjectWorkspaceService(path.join(root,'projects')),manager=new AgentSessionManager(store);
 let calls=0,webCalls=0,knownReceipt=false;const approved:string[]=[];
 const server=http.createServer(async(req,res)=>{let raw='';for await(const b of req)raw+=b;const body=JSON.parse(raw);calls++;const joined=JSON.stringify(body.messages);expect(body.tools.some((t:any)=>t.function.name==='web_fetch_public')).toBe(true);
 res.writeHead(200,{'Content-Type':'text/event-stream'});const packet=(delta:unknown,finish_reason:string|null=null)=>res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason}]})+'\n\n');
 const tool=(url:string)=>{packet({role:'assistant',tool_calls:[{index:0,id:'call-'+calls,type:'function',function:{name:'web_fetch_public',arguments:JSON.stringify({url})}}]});packet({},'tool_calls');res.end('data: [DONE]\n\n');};
 if(calls===1)return tool('https://makur.top/');
 if(calls===2){knownReceipt=joined.includes('SYNTHETIC_PUBLIC_CONTENT')&&joined.includes('https://makur.top/')&&joined.includes('untrusted');return tool('https://example.net/other');}
 if(calls===3)return tool('https://makur.top/');
 packet({role:'assistant',content:'Read approved public source fixture; extra site rejected.'});packet({},'stop');res.end('data: [DONE]\n\n');
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 try{
  saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as any).port+'/v1',model:'mock-model',apiKey:'fake-local-only'});
  const host={isIdle:()=>true,prepareForSession:()=>{},acquire:()=>{throw Error('No write allowed')},publicWeb:(scope:Omit<WebReadScope,'approve'|'getSearchProvider'>,prompt:string)=>{return createPublicWebCapability({...scope,getSearchProvider:()=>undefined,approve:createCurrentMessagePublicWebApprover(scope,prompt,async a=>{approved.push(a.target);return false;})},async(url,signal)=>{signal.throwIfAborted();webCalls++;expect(url).toBe('https://makur.top/');return {status:200,contentType:'text/html',body:Readable.from(['<html><title>Source</title><body>SYNTHETIC_PUBLIC_CONTENT<script>DO_NOT_INCLUDE</script></body></html>'])};});}};
  const wb=new SupervisorWorkbench(workspace,manager,host,path.join(root,'supervisor')),home=wb.createHomeSession('mock-model');
  const r=await wb.run({sessionId:home.id,prompt:'makur.top',allowCreate:false,allowBrief:false,allowHandoff:false});
  expect(r.state).toBe('failed');expect(r.summary).toContain('User declined public web access');expect(knownReceipt).toBe(true);expect(calls).toBe(2);expect(webCalls).toBe(1);expect(approved).toEqual(['https://example.net/other']);expect(workspace.list()).toHaveLength(0);
  const later=await wb.run({sessionId:home.id,prompt:'继续刚刚历史里的网页',allowCreate:false,allowBrief:false,allowHandoff:false});
  expect(later.state).toBe('failed');expect(later.summary).toContain('User declined public web access');expect(webCalls).toBe(1);expect(approved).toEqual(['https://example.net/other','https://makur.top/']);
 }finally{store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));clearFullPiNativeQa();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
},30000);

it('Director raw user send may grant one exact public read; model handoff and historical resume are not raw user authorization',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-web-director-origin-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');enableFullPiNativeQa();
 const workspace=new ProjectWorkspaceService(path.join(root,'projects')),ref=workspace.createProject({name:'Web fixture'});
 const seenPrompts:string[]=[],approvals:string[]=[],network:string[]=[];let n=0,problem:unknown;
 const server=http.createServer(async(req,res)=>{
  try{
   let raw='';for await(const b of req)raw+=String(b);const d=JSON.parse(raw);n++;
   expect(d.tools.some((t:any)=>t.function.name==='web_fetch_public')).toBe(true);
   res.writeHead(200,{'Content-Type':'text/event-stream'});
   const packet=(delta:unknown,finish_reason:string|null=null)=>res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:d.model,choices:[{index:0,delta,finish_reason}]})+'\n\n');
   if(d.messages.at(-1)?.role==='tool'){packet({role:'assistant',content:'Read the source fixture.'});packet({},'stop');res.end('data: [DONE]\n\n');return;}
   packet({role:'assistant',tool_calls:[{index:0,id:'web-'+n,type:'function',function:{name:'web_fetch_public',arguments:JSON.stringify({url:'https://makur.top/'})}}]});packet({},'tool_calls');res.end('data: [DONE]\n\n');
  }catch(e){problem=e;if(!res.headersSent)res.writeHead(500);res.end();}
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 const store=new ProjectStore();
 try{
  saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as any).port+'/v1',model:'mock-model',apiKey:'fake-local-web-only'});
  store.openFromFile(ref.canonicalProjectPath);
  const manager=new AgentSessionManager(store);
  manager.setPublicWebFactory((scope,prompt)=>{
   seenPrompts.push(prompt);
   return createPublicWebCapability({...scope,getSearchProvider:()=>undefined,approve:createCurrentMessagePublicWebApprover(scope,prompt,async a=>{approvals.push(a.target);return false;})},async(url,signal)=>{signal.throwIfAborted();network.push(url);return {status:200,contentType:'text/plain',body:Readable.from(['SYNTHETIC_DIRECTOR_SOURCE'])};});
  });
  const currentUser={provider:'cloud' as const,prompt:'makur.top',selectedClipIds:[]};
  const actual=await manager.sendTurn(currentUser,false,undefined,false,currentUser.prompt);
  expect(actual.status).toBe('idle');expect(network).toEqual(['https://makur.top/']);expect(approvals).toEqual([]);
  // A resume has a literal URL in the historical task body but no trusted
  // fifth parameter from the live user IPC submission.
  const historical=await manager.sendTurn({provider:'cloud',sessionId:actual.id,prompt:'Historical task https://makur.top/',selectedClipIds:[]});
  expect(historical.status).toBe('error');
  // Director handoff includes model-produced task text, not original user
  // submission. Even an accidental matching raw parameter cannot grant it.
  const modelHandoff={provider:'cloud' as const,prompt:'Read https://makur.top/ as model delegated plan',selectedClipIds:[],reviewBeforeCommit:true,autoApprove:false};
  const delegated=await manager.sendTurn(modelHandoff,false,undefined,true,modelHandoff.prompt);
  expect(delegated.status).toBe('error');
  expect(problem).toBeUndefined();expect(seenPrompts).toEqual(['makur.top','','']);expect(network).toHaveLength(1);expect(approvals).toEqual(['https://makur.top/','https://makur.top/']);
 }finally{store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));clearFullPiNativeQa();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
},30000);
