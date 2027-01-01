import {enableFullPiNativeQa,clearFullPiNativeQa} from './fullPiNativeQaFixture';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {describe,it,expect} from 'vitest';
import {WorkbenchPermissionGate,type WorkbenchRequest,type WorkbenchApprovalCard} from '../src/main/magic/supervisor/permissionGate';
import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {saveCloudAiConfig} from '../src/main/settings';
import {bindNativeProvider} from '../src/main/providerProfiles';
import {providerModelOptionId} from '../src/shared/providerProfiles';

describe('Explicit main Workbench authorization with real bounded Pi loopback',()=>{
 it('ordinary questions read-only with no modal, explicit create/brief/handoff separate and project director reused',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-permission-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'cache');enableFullPiNativeQa();
  const workspace=new ProjectWorkspaceService(path.join(tmp,'projects')),store=new ProjectStore(),manager=new AgentSessionManager(store);
  const prior=workspace.createProject({name:'Existing project'});let lease=false,requests=0,homeCalls=0,projectCalls=0,mode:'discuss'|'create'|'brief'|'handoff'='discuss',targetId='',badPalette=false,seq=0,approve=true,now=1000,expire=false,changeRevision=false,changeBinding=false,badTarget=false;
  const events:WorkbenchApprovalCard[]=[];let firstDirectorId:string|undefined;
  const host={isIdle:()=>!lease&&!store.isDirty&&!manager.hasWorkspaceLock(),
   isCurrentWorkspace:(target:any)=>store.filePath===target.canonicalProjectPath,
   prepareForSession(target:any){if(!this.isIdle())throw Error('busy');if(store.filePath!==target.canonicalProjectPath)store.openFromFile(target.canonicalProjectPath);},
   acquire(target:any){if(!this.isIdle()||store.filePath!==target.canonicalProjectPath)throw Error('wrong workspace');lease=true;return {assertCurrent:()=>{if(workspace.resolveProject(target.workspaceId).revision!==target.revision)throw Error('stale');},release:()=>{lease=false;}};}
  };
  const server=http.createServer(async(req,res)=>{
   let raw='';for await(const b of req)raw+=String(b);const data=JSON.parse(raw),names=(data.tools??[]).map((t:any)=>t.function.name);
   requests++;res.writeHead(200,{'Content-Type':'text/event-stream'});
   function chunk(delta:unknown,finish:string|null){res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason:finish}]})+'\n\n');}
   function tool(name:string,args:object){chunk({role:'assistant',tool_calls:[{index:0,id:'c'+(++seq),type:'function',function:{name,arguments:JSON.stringify(args)}}]},null);chunk({},'tool_calls');res.end('data: [DONE]\n\n');}
   function answer(text:string){chunk({role:'assistant',content:text},null);chunk({},'stop');res.end('data: [DONE]\n\n');}
   const last=data.messages.at(-1)?.role;
   if(names.includes('workspace_list')){
    homeCalls++;
    const expected=mode==='discuss'?[]:mode==='create'?['workspace_create']:mode==='brief'?['workspace_write_brief']:['workspace_handoff'];
    badPalette ||= JSON.stringify(names.filter((n:string)=>['workspace_create','workspace_write_brief','workspace_handoff'].includes(n)).sort())!==JSON.stringify(expected);
    if(last==='tool')return answer('Verified result');
    if(mode==='discuss')return tool('workspace_list',{});
    if(mode==='create')return tool('workspace_create',{name:'Authorized single project'});
    if(mode==='brief')return tool('workspace_write_brief',{workspace_id:badTarget?prior.workspaceId:targetId,brief:'A bounded script'});
    return answer('Intentionally refuses to call handoff. Host must dispatch.');
   }
   projectCalls++;if(last==='tool')return answer('Draft ready');
   return tool('add_title',{text:'Approved edit',start:0,duration:1,track:'V1'});
  });await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  try{
   saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',apiKey:'fake-local-test-only',model:'mock-model'});
   const wb=new SupervisorWorkbench(workspace,manager,host,path.join(tmp,'durable')),home=wb.createHomeSession('mock-model'),selection=providerModelOptionId(home.binding.providerId,home.binding.model);
   const gate=new WorkbenchPermissionGate({getHome:id=>wb.getHomeSession(id),assertBinding:b=>{bindNativeProvider(undefined,b);if(changeBinding)throw Error('binding changed');},resolveWorkspace:id=>workspace.resolveProject(id),isIdle:()=>host.isIdle()&&!wb.isBusy(),
    approve:async card=>{events.push(card);if(expire)now+=120001;if(changeRevision&&card.workspaceId){const r=workspace.resolveProject(card.workspaceId);workspace.renameProject({workspaceId:r.workspaceId,name:'Changed',expectedRevision:r.revision});}return approve;},run:i=>wb.run(i)},()=>now);
   const request=(m:WorkbenchRequest['mode'],id?:string,sessionId=home.id):WorkbenchRequest=>({sessionId,prompt:'有一个项目你看不到吗',mode:m,modelSelection:selection,...(id?{selectedWorkspaceId:id,expectedRevision:workspace.resolveProject(id).revision}:{})});
   for(let i=0;i<2;i++){const result=await gate.submit(request('discuss'));expect(result.state).toBe('complete');}
   expect(events).toHaveLength(0);expect(workspace.list()).toHaveLength(1);expect(projectCalls).toBe(0);expect(badPalette).toBe(false);
   let before=requests;await expect(gate.submit({...request('discuss'),allowCreate:true} as any)).rejects.toThrow();await expect(gate.submit({...request('discuss'),modelSelection:'other'})).rejects.toThrow();await expect(gate.submit(request('handoff'))).rejects.toThrow();expect(requests).toBe(before);
   mode='create';approve=false;expect((await gate.submit(request('create'))).state).toBe('cancelled');expect(requests).toBe(before);approve=true;expire=true;
   expect((await gate.submit(request('create'))).state).toBe('cancelled');expect(requests).toBe(before);expire=false;
   const created=await gate.submit(request('create'));expect(created.state).toBe('complete');expect(workspace.list()).toHaveLength(2);expect(projectCalls).toBe(0);targetId=created.workspaceId!;
   expect(workspace.listProjectArtifacts(targetId).files.filter(f=>f.kind==='scripts')).toHaveLength(0);
   // Explicitly declining an operation for a selected project must not run
   // a model, append the declined turn, or write either of two projects.
   mode='brief';approve=false;before=requests;const countBefore=wb.getHomeSession(home.id)!.messages.length;
   expect((await gate.submit(request('brief',targetId))).state).toBe('cancelled');
   expect(requests).toBe(before);expect(wb.getHomeSession(home.id)!.messages).toHaveLength(countBefore);
   expect(workspace.listProjectArtifacts(targetId).files.filter(f=>f.kind==='scripts')).toHaveLength(0);
   expect(workspace.listProjectArtifacts(prior.workspaceId).files.filter(f=>f.kind==='scripts')).toHaveLength(0);
   approve=true;
   mode='brief';changeRevision=true;before=requests;await expect(gate.submit(request('brief',targetId))).rejects.toThrow(/changed/);expect(requests).toBe(before);changeRevision=false;
   badTarget=true;const refused=await gate.submit(request('brief',targetId));expect(refused.state).toBe('failed');expect(workspace.listProjectArtifacts(prior.workspaceId).files.filter(f=>f.kind==='scripts')).toHaveLength(0);expect(workspace.listProjectArtifacts(targetId).files.filter(f=>f.kind==='scripts')).toHaveLength(0);badTarget=false;
   const brief=await gate.submit(request('brief',targetId));expect(brief.state).toBe('complete');expect(projectCalls).toBe(0);expect(workspace.listProjectArtifacts(targetId).files.some(f=>f.kind==='scripts')).toBe(true);
   mode='handoff';before=requests;approve=false;
   expect((await gate.submit(request('handoff',targetId))).state).toBe('cancelled');expect(requests).toBe(before);
   approve=true;expire=true;expect((await gate.submit(request('handoff',targetId))).state).toBe('cancelled');expect(requests).toBe(before);expire=false;
   await expect(gate.submit({...request('handoff',targetId),manualHandoffGrant:'forged'} as any)).rejects.toThrow();
   const homeBefore=homeCalls;
   const pending=gate.submit(request('handoff',targetId));await expect(gate.submit(request('handoff',targetId))).rejects.toThrow(/busy/i);
   const handoff=await pending;expect(homeCalls).toBe(homeBefore);expect(events.at(-1)?.maxTurns).toBe(1);expect(events.at(-1)?.prompt).toBe(request('handoff',targetId).prompt);expect(handoff.state).toBe('review');expect(store.project.clips).toHaveLength(0);firstDirectorId=handoff.projectSessionId;expect(firstDirectorId).toBeTruthy();
   wb.review(handoff.taskId!,'commit');expect(store.project.clips[0].text?.string).toBe('Approved edit');store.saveToFile();
   expect(wb.getLinkedProjectSession(home.id,targetId)?.id).toBe(firstDirectorId);
   const another=wb.createHomeSession('mock-model');const second=await gate.submit(request('handoff',targetId,another.id));expect(second.state).toBe('review');expect(second.projectSessionId).toBe(firstDirectorId);wb.review(second.taskId!,'discard');
   expect(wb.getLinkedProjectSession(another.id,targetId)?.id).toBe(firstDirectorId);store.openFromFile(prior.canonicalProjectPath);expect(()=>wb.getLinkedProjectSession(home.id,targetId)).toThrow(/exact linked workspace/);
   before=requests;changeBinding=true;await expect(gate.submit(request('discuss'))).rejects.toThrow(/binding changed/);expect(requests).toBe(before);expect(badPalette).toBe(false);expect(homeCalls).toBeGreaterThan(4);
  }finally{store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));clearFullPiNativeQa();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(tmp,{recursive:true,force:true});}
 },45000);
});
