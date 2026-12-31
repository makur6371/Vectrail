import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import { beforeEach,afterEach,describe,it,expect } from 'vitest';
import { ProjectStore } from '../src/main/state';
import { AgentSessionManager } from '../src/main/magic/agentSessionManager';
import { saveProvider,selectProvider } from '../src/main/providerProfiles';
import { nativeAgentRuntime } from '../src/main/magic/nativeAgent';
describe('Project replacement cancels only the old Agent turn',()=>{
 let root:string;let prev:string|undefined;let store:ProjectStore;let manager:AgentSessionManager;let server:http.Server|undefined;
 beforeEach(()=>{expect(nativeAgentRuntime()).toBeTruthy();root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-scope-'));prev=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=root;store=new ProjectStore();manager=new AgentSessionManager(store);});
 afterEach(async()=>{manager.cancelActiveRun();server?.closeAllConnections();if(server)await new Promise<void>(r=>server!.close(()=>r()));server=undefined;store.dispose();if(prev===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prev;fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:50});});
 it('cancels a true native worker stuck on loopback without waiting for a response, then permits a new project turn',async()=>{
  let onHit:()=>void=()=>{};const hit=new Promise<void>(r=>onHit=r);let calls=0;
  server=http.createServer(async(req,res)=>{for await(const _ of req){};calls++;if(calls===1){onHit();return;}res.writeHead(200,{'content-type':'text/event-stream'});const chunk=(delta:object,finish_reason:string|null=null)=>res.write('data: '+JSON.stringify({id:'qa',object:'chat.completion.chunk',created:1,model:'mock',choices:[{index:0,delta,finish_reason}]})+'\n\n');chunk({role:'assistant',content:'new project'});chunk({},'stop');res.end('data: [DONE]\n\n');});
  await new Promise<void>(r=>server!.listen(0,'127.0.0.1',r));
  const profile=saveProvider({name:'QA only',baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',protocol:'openai-chat',authKind:'api-key',models:['mock'],source:'manual',apiKey:'synthetic-key'});
  selectProvider(profile.id,'mock');const oldKey=store.sessionProjectKey;
  const turn=manager.sendTurn({provider:'cloud',prompt:'old project hold',selectedClipIds:[]});
  await hit;
  await expect(manager.sendTurn({provider:'cloud',prompt:'parallel',selectedClipIds:[]})).rejects.toThrow(/Another Agent run/);
  store.newProject();
  const result=await Promise.race([turn,new Promise<never>((_,reject)=>setTimeout(()=>reject(Error('old worker was not cancelled promptly')),2000).unref())]);
  expect(result.projectKey).toBe(oldKey);expect(result.items.some(i=>i.kind==='cancelled')).toBe(true);
  expect(store.project.clips).toHaveLength(0);expect(store.sessionProjectKey).not.toBe(oldKey);
  const next=await manager.sendTurn({provider:'cloud',prompt:'new project',selectedClipIds:[]});expect(next.status).toBe('idle');expect(next.projectKey).toBe(store.sessionProjectKey);expect(calls).toBe(2);
 },15000);
 it('emits no replacement lifecycle event for ordinary save; invalid open does not emit',()=>{
  let replacements=0;const off=store.onProjectReplacing(()=>replacements++);
  store.saveToFile(path.join(root,'saved.vectrail'));expect(replacements).toBe(0);
  expect(()=>store.openFromFile(path.join(root,'missing.vectrail'))).toThrow();expect(replacements).toBe(0);
  store.openFromFile(path.join(root,'saved.vectrail'));expect(replacements).toBe(1);
  store.newProject();expect(replacements).toBe(2);off();
 });
});
