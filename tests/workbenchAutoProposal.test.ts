import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {describe,it,expect} from 'vitest';
import {WorkbenchPermissionGate,type WorkbenchRequest,type WorkbenchApprovalCard} from '../src/main/magic/supervisor/permissionGate';
import {SupervisorWorkbench,type WorkbenchEvent} from '../src/main/magic/supervisor/workbench';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {saveCloudAiConfig} from '../src/main/settings';
import {bindNativeProvider} from '../src/main/providerProfiles';
import {providerModelOptionId} from '../src/shared/providerProfiles';

describe('Auto is a read-only model proposal then independent host approval',()=>{
 it('real loopback planner cannot write; denial/stale/ambiguous fail closed; approved edit remains a review',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-auto-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'cache');
  const workspace=new ProjectWorkspaceService(path.join(tmp,'projects')),store=new ProjectStore(),manager=new AgentSessionManager(store);
  const first=workspace.createProject({name:'Project A'}),second=workspace.createProject({name:'Project B'});
  let lease=false,scenario='talk',seq=0,approve=true,stale=false,badName=false,writeCalls=0,projectCalls=0,plannerCalls=0;
  const cards:WorkbenchApprovalCard[]=[],events:WorkbenchEvent[]=[];const palettes:string[][]=[];
  const host={isIdle:()=>!lease&&!store.isDirty&&!manager.hasWorkspaceLock(),
   isCurrentWorkspace:(target:any)=>store.filePath===target.canonicalProjectPath,
   prepareForSession(target:any){if(!this.isIdle())throw Error('busy');if(store.filePath!==target.canonicalProjectPath)store.openFromFile(target.canonicalProjectPath);},
   acquire(target:any){if(!this.isIdle()||store.filePath!==target.canonicalProjectPath)throw Error('wrong workspace');lease=true;return {assertCurrent:()=>{if(workspace.resolveProject(target.workspaceId).revision!==target.revision)throw Error('stale');},release:()=>{lease=false;}};}
  };
  const writeNames=['workspace_create','workspace_write_brief','workspace_handoff','workspace_import_reference'];
  const server=http.createServer(async(req,res)=>{
   let raw='';for await(const b of req)raw+=String(b);const data=JSON.parse(raw),names=(data.tools??[]).map((t:any)=>t.function.name) as string[],last=data.messages.at(-1)?.role;
   palettes.push(names);
   res.writeHead(200,{'Content-Type':'text/event-stream'});
   function chunk(delta:unknown,finish:string|null){res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason:finish}]})+'\n\n');}
   function tool(name:string,args:object){chunk({role:'assistant',tool_calls:[{index:0,id:'c'+(++seq),type:'function',function:{name,arguments:JSON.stringify(args)}}]},null);chunk({},'tool_calls');res.end('data: [DONE]\n\n');}
   function answer(text:string){chunk({role:'assistant',content:text},null);chunk({},'stop');res.end('data: [DONE]\n\n');}
   if(names.includes('workspace_propose_action')){
    plannerCalls++;expect(names.filter(x=>writeNames.includes(x))).toEqual([]);
    const previous=data.messages.findLast((m:any)=>Array.isArray(m.tool_calls))?.tool_calls?.[0]?.function?.name;
    if(last==='tool'&&previous!=='workspace_list')return answer('I may claim completion, but host receipt decides.');
    if(scenario==='talk'||scenario==='ambiguous')return answer(scenario==='talk'?'Hello':'Which project A or B?');
    if(scenario!=='create'&&last!=='tool')return tool('workspace_list',{});
    let mode=scenario==='bad-id'?'brief':scenario==='bad-link'?'reference-import':scenario==='create'?'create':scenario==='handoff'?'handoff':'brief';
    return tool('workspace_propose_action',{mode,workspace_id:mode==='create'?'':scenario==='bad-id'?'not-a-real-id':first.workspaceId,project_name:mode==='create'?'New approved project':'',plan:'One scoped operation only'});
   }
   if(names.includes('workspace_list')){
    writeCalls++;expect(names.filter(x=>writeNames.includes(x)).length).toBe(1);
    if(last==='tool')return answer('Operation returned');
    if(names.includes('workspace_create'))return tool('workspace_create',{name:badName?'Unexpected name':'New approved project'});
    if(names.includes('workspace_write_brief'))return tool('workspace_write_brief',{workspace_id:first.workspaceId,brief:'One bounded script'});
    if(names.includes('workspace_handoff'))return tool('workspace_handoff',{workspace_id:first.workspaceId,instruction:'One approved title'});
   }
   projectCalls++;if(last==='tool')return answer('Draft ready');return tool('add_title',{text:'Approved edit',start:0,duration:1,track:'V1'});
  });await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  try{
   saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',apiKey:'fake-local-auto-only',model:'mock-model'});
   const durable=path.join(tmp,'durable'),wb=new SupervisorWorkbench(workspace,manager,host,durable),home=wb.createHomeSession('mock-model'),selection=providerModelOptionId(home.binding.providerId,home.binding.model);
   wb.onEvent(e=>events.push(e));
   const gate=new WorkbenchPermissionGate({getHome:id=>wb.getHomeSession(id),assertBinding:b=>{bindNativeProvider(undefined,b);},resolveWorkspace:id=>workspace.resolveProject(id),reportAuthorization:(id,pending)=>wb.reportAuthorization(id,pending),isIdle:()=>host.isIdle()&&!wb.isBusy(),approve:async card=>{expect(wb.getActive()?.phase).toBe('waiting_approval');cards.push(card);if(stale&&card.workspaceId){const r=workspace.resolveProject(card.workspaceId);workspace.renameProject({workspaceId:r.workspaceId,name:'Changed',expectedRevision:r.revision});}return approve;},notify:(id,requestId,kind,anchor)=>wb.publishNotice(id,requestId,kind,anchor),statusReply:(id,prompt)=>wb.answerTaskStatus(id,prompt),run:i=>wb.run(i)});
   expect(wb.answerTaskStatus(home.id,'开始了吗')?.summary).toContain('没有实际提交');
   const request=(prompt:string):WorkbenchRequest=>({sessionId:home.id,prompt,mode:'auto',modelSelection:selection});
   expect((await gate.submit(request('开始了吗'))).summary).toContain('没有实际提交');expect(plannerCalls).toBe(0);
   expect((await gate.submit(request('Hello'))).state).toBe('complete');expect(plannerCalls).toBe(1);expect(cards).toHaveLength(0);expect(writeCalls).toBe(0);
   scenario='ambiguous';expect((await gate.submit(request('Edit the project'))).state).toBe('complete');expect(cards).toHaveLength(0);
   scenario='bad-id';expect((await gate.submit(request('Write script'))).ok).toBe(false);expect(cards).toHaveLength(0);
   scenario='bad-link';expect((await gate.submit(request('Import whatever link you choose'))).ok).toBe(false);expect(cards).toHaveLength(0);
   scenario='create';approve=false;const n=wb.getHomeSession(home.id)!.messages.length;
   const rejected=await gate.submit(request('Create a project'));expect(rejected.state).toBe('cancelled');expect(rejected.receipt).toBeUndefined();expect(wb.getActive()).toBeUndefined();expect(rejected.summary).toContain('read-only planning');expect(cards).toHaveLength(1);expect(cards[0].proposal).toBe('One scoped operation only');expect(cards[0].projectName).toBe('New approved project');expect(writeCalls).toBe(0);expect(workspace.list()).toHaveLength(2);expect(wb.getHomeSession(home.id)!.messages.length).toBe(n+2);
   expect(wb.getHomeSession(home.id)!.messages.at(-1)?.content).toContain('not executed');
   approve=true;badName=true;expect((await gate.submit(request('Create exact named project'))).ok).toBe(false);expect(workspace.list()).toHaveLength(2);
   badName=false;const count=wb.getHomeSession(home.id)!.messages.length;const created=await gate.submit(request('Create exact named project'));expect(created.ok).toBe(true);expect(created.receipt?.kind).toBe('project-created');expect(workspace.list()).toHaveLength(3);expect(wb.getHomeSession(home.id)!.messages.length).toBe(count+3);
   expect(wb.getHomeSession(home.id)!.messages.slice(count).filter(x=>x.role==='user')).toHaveLength(1);
   scenario='brief';stale=true;let before=writeCalls;await expect(gate.submit(request('Write one brief for project A'))).rejects.toThrow(/changed/);expect(writeCalls).toBe(before);stale=false;
   expect(workspace.listProjectArtifacts(first.workspaceId).files.filter(f=>f.kind==='scripts')).toHaveLength(0);expect(workspace.listProjectArtifacts(second.workspaceId).files.filter(f=>f.kind==='scripts')).toHaveLength(0);
   const brief=await gate.submit(request('Write one brief for the first project'));expect(brief.state).toBe('complete');expect(brief.receipt?.kind).toBe('brief-saved');expect(workspace.listProjectArtifacts(first.workspaceId).files.filter(f=>f.kind==='scripts'&&f.path.endsWith('.md'))).toHaveLength(1);expect(workspace.listProjectArtifacts(second.workspaceId).files.filter(f=>f.kind==='scripts')).toHaveLength(0);
   scenario='handoff';const priorWriteCalls=writeCalls;const h=await gate.submit(request('Edit the named project'));expect(writeCalls).toBe(priorWriteCalls);expect(h.state).toBe('review');expect(h.receipt).toBeUndefined();expect(store.project.clips).toHaveLength(0);expect(projectCalls).toBeGreaterThan(0);expect(wb.answerTaskStatus(home.id,'开始了吗')?.summary).toContain('等待审阅');wb.review(h.taskId!,'discard');expect(wb.getTaskStatuses(home.id,h.taskId!)[0]?.status).toBe('discarded');expect(wb.getHomeSession(home.id)?.notices?.some(n=>n.kind==='not-authorized')).toBe(true);expect(wb.getHomeSession(home.id)?.notices?.filter(n=>n.scopeId===h.taskId).map(n=>n.kind)).toEqual(['queued','running','review','discarded']);const afterDispatchCalls=plannerCalls;expect((await gate.submit(request('开始了吗'))).summary).toContain('草稿已放弃');expect(plannerCalls).toBe(afterDispatchCalls);expect(store.project.clips).toHaveLength(0);
   expect(events.some(e=>e.phase==='tool-completed:workspace_propose_action'&&!!e.callKey)).toBe(true);expect(events.some(e=>e.phase==='handoff'&&!!e.taskId)).toBe(true);
   const prior=wb.getHomeSession(home.id);const reopened=new SupervisorWorkbench(workspace,manager,host,durable);expect(reopened.getHomeSession(home.id)).toEqual(prior);
   const pc=plannerCalls;await expect(gate.submit({...request('invalid'),allowCreate:true} as any)).rejects.toThrow();expect(plannerCalls).toBe(pc);
   expect(palettes.filter(x=>x.includes('workspace_propose_action')).every(x=>!x.some(t=>writeNames.includes(t)))).toBe(true);
  }finally{store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(tmp,{recursive:true,force:true});}
 },60000);
});
