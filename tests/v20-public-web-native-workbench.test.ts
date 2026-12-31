import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';import {Readable} from 'node:stream';
import {it,expect} from 'vitest';import {createPublicWebCapability,literalPublicWebUrls,type WebReadScope} from '../src/main/magic/publicWeb';
import {ProjectStore} from '../src/main/state';import {ProjectWorkspaceService} from '../src/main/projectWorkspace';import {AgentSessionManager} from '../src/main/magic/agentSessionManager';import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';import {saveCloudAiConfig} from '../src/main/settings';
it('actual native model invokes public Web through main-owned scope, approved literal HTTPS synthetic body and source returned; model-selected second URL denied',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-web-workbench-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
 const store=new ProjectStore(),workspace=new ProjectWorkspaceService(path.join(root,'projects')),manager=new AgentSessionManager(store);
 let calls=0,webCalls=0,knownReceipt=false;const approved:string[]=[];
 const server=http.createServer(async(req,res)=>{let raw='';for await(const b of req)raw+=b;const body=JSON.parse(raw);calls++;const joined=JSON.stringify(body.messages);expect(body.tools.some((t:any)=>t.function.name==='web_fetch_public')).toBe(true);
 res.writeHead(200,{'Content-Type':'text/event-stream'});const packet=(delta:unknown,finish_reason:string|null=null)=>res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason}]})+'\n\n');
 const tool=(url:string)=>{packet({role:'assistant',tool_calls:[{index:0,id:'call-'+calls,type:'function',function:{name:'web_fetch_public',arguments:JSON.stringify({url})}}]});packet({},'tool_calls');res.end('data: [DONE]\n\n');};
 if(calls===1)return tool('https://example.com/public');
 if(calls===2){knownReceipt=joined.includes('SYNTHETIC_PUBLIC_CONTENT')&&joined.includes('https://example.com/public')&&joined.includes('untrusted');return tool('https://example.net/other');}
 packet({role:'assistant',content:'Read approved public source fixture; extra site rejected.'});packet({},'stop');res.end('data: [DONE]\n\n');
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 try{
  saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as any).port+'/v1',model:'mock-model',apiKey:'fake-local-only'});
  const host={isIdle:()=>true,prepareForSession:()=>{},acquire:()=>{throw Error('No write allowed')},publicWeb:(scope:Omit<WebReadScope,'approve'|'getSearchProvider'>,prompt:string)=>{const literal=literalPublicWebUrls(prompt);return createPublicWebCapability({...scope,getSearchProvider:()=>undefined,approve:async a=>{approved.push(a.target);return a.action==='fetch'&&literal.has(a.target);}},async(url,signal)=>{signal.throwIfAborted();webCalls++;expect(url).toBe('https://example.com/public');return {status:200,contentType:'text/html',body:Readable.from(['<html><title>Source</title><body>SYNTHETIC_PUBLIC_CONTENT<script>DO_NOT_INCLUDE</script></body></html>'])};});}};
  const wb=new SupervisorWorkbench(workspace,manager,host,path.join(root,'supervisor')),home=wb.createHomeSession('mock-model');
  const r=await wb.run({sessionId:home.id,prompt:'Read https://example.com/public',allowCreate:false,allowBrief:false,allowHandoff:false});
  expect(r.state).toBe('failed');expect(r.summary).toContain('User declined public web access');expect(knownReceipt).toBe(true);expect(calls).toBe(2);expect(webCalls).toBe(1);expect(approved).toEqual(['https://example.com/public','https://example.net/other']);expect(workspace.list()).toHaveLength(0);
 }finally{store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
},30000);
