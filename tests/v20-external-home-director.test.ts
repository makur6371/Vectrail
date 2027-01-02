import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {describe,it,expect} from 'vitest';
import {ProjectStore} from '../src/main/state';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {MCPServer} from '../src/main/mcp/server';
import {AgentConnectorPlugin} from '../src/main/plugins/agent-connector/service';
import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';
import {WorkbenchPermissionGate} from '../src/main/magic/supervisor/permissionGate';
import type {ExternalWorkbenchBinding,ExternalWorkbenchRuntime} from '../src/main/magic/externalWorkbenchRuntime';
import type {AdapterTurnRequest} from '../src/main/magic/cliAdapters';
import type {ProjectWorkspaceRef} from '../src/shared/projectWorkspace';

describe('external-only Home and Director host closure, synthetic CLI only',()=>{
 it('retains native Home bytes; real direct create, scoped Home query, approved director draft, rejects stale binding',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'external-home-director-')),prior=process.env.VECTRAIL_CACHE_DIR;
 process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
 const ws=new ProjectWorkspaceService(path.join(root,'projects')),store=new ProjectStore(),mcp=new MCPServer(store),connector=new AgentConnectorPlugin();
 await connector.init();
 const manager=new AgentSessionManager(store,mcp,connector);
 const binding:ExternalWorkbenchBinding={runtimeId:'codex',executableIdentity:'fixture-binary-sha',version:'fixture-version',providerModel:'fixture-model',configGeneration:1,bindingId:'binding1',candidateId:'candidate1',recipientFingerprint:'fixture-recipient',resumeVerified:false,binaryPath:'/fixture/agent',resolvedLaunchTarget:{binaryPath:'/fixture/agent',argsPrefix:[]}};
 let active=structuredClone(binding),locked=false,calls=0,homeCalls=0,directorCalls=0,approvals=0,continuationApprovals=0;const prompts:string[]=[];
 const run=async(req:AdapterTurnRequest)=>{
  calls++;prompts.push(req.prompt);
  expect(req.autoApprove).toBe(false);
  const token=fs.readFileSync(req.mcpDraftCapabilityFile!,'utf8');
  let seq=0;const rpc=(method:string,params?:Record<string,unknown>)=>mcp.handleRpc({jsonrpc:'2.0',id:++seq,method,params},'fixture',token);
  const verify=(req as AdapterTurnRequest&{verifyScopedMcp?:(s:AbortSignal)=>Promise<boolean>}).verifyScopedMcp;
  expect(verify).toBeTypeOf('function');
  let ready=false;const readiness=verify!(req.signal).then(v=>{ready=v;return v;});
  expect(await mcp.verifyScopedMcp('/not-our-capability',req.signal)).toBe(false);
  expect(ready).toBe(false);
  const init=await rpc('initialize');expect((init as any).result).toBeTruthy();
  const list=await rpc('tools/list');const names=(list as any).result.tools.map((t:any)=>t.name);expect(await readiness).toBe(true);
  if(names.includes('workspace_list')){
    homeCalls++;expect(names).not.toContain('add_solid');expect(names).not.toContain('inspect_model_inventory');
    const r=await rpc('tools/call',{name:'workspace_list',arguments:{}});expect((r as any).result.isError).toBeFalsy();
    req.callbacks.onExternalSessionId('fixture-home');req.callbacks.onResolvedModel?.('fixture-model');
    return {ok:true,summary:'Current indexed projects listed.',externalSessionId:'fixture-home',resolvedModel:'fixture-model'};
  }
  directorCalls++;expect(names).toContain('add_solid');expect(names).not.toContain('workspace_create');
  const r=await rpc('tools/call',{name:'add_solid',arguments:{color:'#112233',start:0,duration:2,track:'V1'}});expect((r as any).result.isError).toBeFalsy();
  req.callbacks.onExternalSessionId('fixture-director');req.callbacks.onResolvedModel?.('fixture-model');
  return {ok:true,summary:'Actual draft created.',externalSessionId:'fixture-director',resolvedModel:'fixture-model'};
 };
 const runtime:ExternalWorkbenchRuntime={activeBinding:()=>active,validateBinding:async b=>b.bindingId===active.bindingId,approveContinuation:async s=>{expect(s.nativeSessionId).toBe('fixture-home');continuationApprovals++;return true;},runBoundTurn:async(b,r)=>{if(r.externalSessionId)expect(r.resumeApproved).toBe(true);expect(b.bindingId).toEqual(active.bindingId);expect(r.externalScopeId).toEqual(r.scope.logicalSessionId);expect(r.externalBinding).toEqual(b);expect(r.roleAllowedTools).toEqual(r.scope.allowedTools);expect(r.scope.deadline).toBeGreaterThan(Date.now());return run(r);},mcp};
 connector.setAdapterOverride('codex',{id:'codex',discoverStatus:async()=>({provider:'codex',installed:true,invocable:true,loggedIn:true,models:[],checkedAt:Date.now(),discoveryStatus:'ready'}),runTurn:async()=>{throw Error('Unbound run bypass!');}});
 manager.setExternalRuntime(runtime);
 const host={isIdle:()=>!locked&&!store.isDirty&&!manager.hasWorkspaceLock(),prepareForSession:(ref:ProjectWorkspaceRef)=>{if(store.filePath!==ref.canonicalProjectPath)store.openFromFile(ref.canonicalProjectPath);},acquire:(ref:{workspaceId:string;revision:string;canonicalProjectPath:string})=>{locked=true;return {assertCurrent:()=>{if(!locked||store.filePath!==ref.canonicalProjectPath||ws.resolveProject(ref.workspaceId).revision!==ref.revision)throw Error('scope changed');},release:()=>{locked=false;}};}};
 const dir=path.join(root,'workbench');fs.mkdirSync(dir);
 const legacy=JSON.stringify([{id:'old-home',binding:{providerId:'old-provider',model:'old-model',revision:1},messages:[{role:'user',content:'PRIVATE_NATIVE_HISTORY_SENTINEL'}],workspaceSessions:{}}]);
 fs.writeFileSync(path.join(dir,'home-sessions.json'),legacy);
 try{
 mcp.start(0);for(let i=0;i<100&&!mcp.listeningPort;i++)await new Promise(r=>setTimeout(r,20));expect(mcp.listeningPort).toBeTruthy();
 const wb=new SupervisorWorkbench(ws,manager,host,dir,undefined,undefined,runtime);
 expect(wb.getHomeSession('old-home')?.readOnly).toBe(true);expect(()=>wb.assertExecutableHome('old-home')).toThrow();
 const home=wb.createHomeSession('fixture-model');expect(home.runtime).toBe('external');expect(wb.createHomeSession('fixture-model').id).toBe(home.id);
 const gate=new WorkbenchPermissionGate({getHome:id=>wb.getHomeSession(id),assertBinding:(_b,h)=>{wb.assertExecutableHome(h!.id);},resolveWorkspace:id=>ws.resolveProject(id),isIdle:host.isIdle,approve:async()=>{approvals++;return true;},run:i=>wb.run(i),createDirect:(h,p,n)=>wb.createDirectProject(h,p,n)});
 const request={sessionId:home.id,modelSelection:'fixture-model'} as const;
 const created=await gate.submit({...request,mode:'create',prompt:'创建项目叫外置验收'});
 expect(created.ok,JSON.stringify(created)).toBe(true);expect(calls).toBe(0);
 const report=await gate.submit({...request,mode:'discuss',prompt:'列出我当前项目'});
 expect(report.ok,JSON.stringify(report)).toBe(true);expect(homeCalls).toBe(1);
 const repeat=await gate.submit({...request,mode:'discuss',prompt:'再列出一遍'});expect(repeat.ok,JSON.stringify(repeat)).toBe(true);expect(continuationApprovals).toBe(1);
 const third=await gate.submit({...request,mode:'discuss',prompt:'再检查'});expect(third.ok).toBe(true);expect(continuationApprovals).toBe(1);expect(homeCalls).toBe(3);
 const ref=ws.resolveProject(created.workspaceId!);
 const before=fs.readFileSync(ref.canonicalProjectPath);
 const result=await gate.submit({...request,mode:'handoff',prompt:'Add a blue solid clip',selectedWorkspaceId:ref.workspaceId,expectedRevision:ref.revision});
 expect(result.state,JSON.stringify(result)).toBe('review');expect(directorCalls).toBe(1);expect(approvals).toBe(1);expect(store.project.clips).toHaveLength(0);
 expect(wb.getDraftPreview(result.taskId!)?.clips).toHaveLength(1);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(before);
 expect(wb.review(result.taskId!,'commit-save')).toMatchObject({state:'succeeded',reviewOutcome:'saved'});expect(store.project.clips).toHaveLength(1);expect(store.isDirty).toBe(false);expect(JSON.parse(fs.readFileSync(ref.canonicalProjectPath,'utf8')).clips).toHaveLength(1);
 expect(fs.readFileSync(path.join(dir,'home-sessions.json'),'utf8')).toEqual(legacy);expect(prompts.join('\n')).not.toContain('PRIVATE_NATIVE_HISTORY_SENTINEL');expect(prompts.join('\n')).not.toContain('/fixture/agent');
 active={...binding,configGeneration:2,bindingId:'other-binding'};
 await expect(gate.submit({...request,mode:'discuss',prompt:'stale'})).rejects.toThrow();expect(calls).toBe(4);
 expect(wb.getHomeSession(home.id)?.readOnly).toBe(true);expect(wb.createHomeSession('fixture-model').id).not.toBe(home.id);
 console.log('EXTERNAL_HOME_DIRECTOR_PROOF',JSON.stringify({directCreateModelCalls:0,homeCalls,directorCalls,approval:approvals,legacyBytesUnchanged:true,actualPreview:true,explicitCommit:true,staleBindingRejected:true,realModelCalls:0}));
 }finally{mcp.stop();store.dispose();await connector.dispose();if(prior===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prior;fs.rmSync(root,{recursive:true,force:true});}
 },20000);
});
