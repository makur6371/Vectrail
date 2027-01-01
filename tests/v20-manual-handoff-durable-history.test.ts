import {enableFullPiNativeQa,clearFullPiNativeQa} from './fullPiNativeQaFixture';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {expect,it} from 'vitest';
import {WorkbenchPermissionGate} from '../src/main/magic/supervisor/permissionGate';
import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {saveProvider,bindNativeProvider} from '../src/main/providerProfiles';
import {providerModelOptionId} from '../src/shared/providerProfiles';
import type {ProjectWorkspaceRef} from '../src/shared/projectWorkspace';

it('manual Home approval passes exact first user prompt to durable director, restores same session and sends earlier instruction before second actual outgoing turn',async()=>{

 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-manual-history-'));const old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'cache');enableFullPiNativeQa();
 const wp=new ProjectWorkspaceService(path.join(tmp,'projects')),durable=path.join(tmp,'home');
 const firstPrompt='添加第一段真实标题',secondPrompt='继续同一项目，添加第二个标题';
 const workspace=wp.createProject({name:'Manual exact history'});let store=new ProjectStore();store.openFromFile(workspace.canonicalProjectPath);let manager=new AgentSessionManager(store),locked=false,phase=1,homeCalls=0,projectCalls=0,seq=0;
 let firstWire=false,secondWire=false,priorWire=false;const approvals:string[]=[];
 const host={isIdle:()=>!locked&&!store.isDirty&&!manager.hasWorkspaceLock(),prepareForSession:(r:ProjectWorkspaceRef)=>{if(!host.isIdle())throw Error('busy');if(store.filePath!==r.canonicalProjectPath)store.openFromFile(r.canonicalProjectPath);},acquire:(r:ProjectWorkspaceRef)=>{if(!host.isIdle()||store.filePath!==r.canonicalProjectPath)throw Error('not exact project');locked=true;return {assertCurrent:()=>{if(!locked||store.isDirty||wp.resolveProject(r.workspaceId).revision!==r.revision)throw Error('stale');},release:()=>{locked=false;}};}};
 let wb=new SupervisorWorkbench(wp,manager,host,durable);
 const content=(m:any):string=>typeof m.content==='string'?m.content:Array.isArray(m.content)?m.content.map((b:any)=>b.type==='text'?String(b.text):'').join(''):'';
 const server=http.createServer(async(req,res)=>{
  let raw='';for await(const part of req)raw+=part;const body=JSON.parse(raw),names=(body.tools??[]).map((t:any)=>t.function.name);res.writeHead(200,{'Content-Type':'text/event-stream'});
  const packet=(delta:any,finish_reason:string|null=null)=>res.write('data: '+JSON.stringify({id:'qa',object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason}]})+'\n\n');
  if(names.includes('workspace_list')){homeCalls++;packet({role:'assistant',content:'Unexpected supervisor model call'});packet({},'stop');return res.end('data: [DONE]\n\n');}
  projectCalls++;
  if(body.messages.at(-1)?.role==='tool'){packet({role:'assistant',content:'Verified draft ready'});packet({},'stop');return res.end('data: [DONE]\n\n');}
  const current=content(body.messages.at(-1));if(phase===1)firstWire||=current.includes('User request: '+firstPrompt);
  else{secondWire||=current.includes('User request: '+secondPrompt);priorWire||=body.messages.slice(0,-1).some((m:any)=>m.role==='user'&&(content(m)===firstPrompt||content(m).endsWith('\nUser request: '+firstPrompt)));}
  packet({role:'assistant',tool_calls:[{index:0,id:'fixture-'+(++seq),type:'function',function:{name:'add_title',arguments:JSON.stringify({text:'Episode 0'+phase,start:phase===1?0:4,duration:2,track:'V1'})}}]});packet({},'tool_calls');res.end('data: [DONE]\n\n');
 });await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 try{
  const profile=saveProvider({name:'Synthetic loopback only',baseUrl:'http://127.0.0.1:'+(server.address() as any).port+'/v1',protocol:'openai-chat',authKind:'none-loopback',source:'manual',models:['mock-model'],enabled:true});
  const model=providerModelOptionId(profile.id,'mock-model'),home=wb.createHomeSession(model);
  const gate=()=>new WorkbenchPermissionGate({getHome:id=>wb.getHomeSession(id),assertBinding:b=>{bindNativeProvider(undefined,b)},resolveWorkspace:id=>wp.resolveProject(id),isIdle:()=>host.isIdle()&&!wb.isBusy(),approve:async card=>{approvals.push(card.prompt);return true},run:i=>wb.run(i)});
  const run=(prompt:string)=>gate().submit({sessionId:home.id,prompt,mode:'handoff',modelSelection:model,selectedWorkspaceId:workspace.workspaceId,expectedRevision:wp.resolveProject(workspace.workspaceId).revision});
  const one=await run(firstPrompt);expect(one.state,JSON.stringify(one)).toBe('review');const director=one.projectSessionId!;expect(director).toBeTruthy();expect(firstWire).toBe(true);expect(homeCalls).toBe(0);expect(store.project.clips).toHaveLength(0);expect(manager.getSession(director)?.items.filter(x=>x.kind==='user').map(x=>x.text)).toEqual([firstPrompt]);
  wb.review(one.taskId!,'commit');expect(store.project.clips[0].text?.string).toBe('Episode 01');store.saveToFile();store.dispose();
  // A distinct live store/manager/workbench loads the same durable source session, never a new one.
  store=new ProjectStore();store.openFromFile(workspace.canonicalProjectPath);manager=new AgentSessionManager(store);wb=new SupervisorWorkbench(wp,manager,host,durable);
  expect(wb.getHomeSession(home.id)?.id).toBe(home.id);expect(manager.getSession(director)?.items.filter(x=>x.kind==='user').map(x=>x.text)).toEqual([firstPrompt]);
  phase=2;const two=await run(secondPrompt);expect(two.state,JSON.stringify(two)).toBe('review');expect(two.projectSessionId).toBe(director);expect(secondWire).toBe(true);expect(priorWire).toBe(true);expect(homeCalls).toBe(0);expect(projectCalls).toBe(4);expect(approvals).toEqual([firstPrompt,secondPrompt]);
  expect(manager.getSession(director)?.items.filter(x=>x.kind==='user').map(x=>x.text)).toEqual([firstPrompt,secondPrompt]);wb.review(two.taskId!,'discard');expect(store.project.clips).toHaveLength(1);
  console.log('REAL_MANUAL_DURABLE_HISTORY',JSON.stringify({sameDirector:true,firstWire,secondWire,priorWire,actualProjectRequests:projectCalls,homeRequests:homeCalls,approvals:approvals.length,discardedSecond:true}));
 }finally{store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));clearFullPiNativeQa();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(tmp,{recursive:true,force:true});}
},60000);
