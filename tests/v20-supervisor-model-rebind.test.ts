import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {describe,it,expect,vi} from 'vitest';
import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';
import {WorkbenchPermissionGate} from '../src/main/magic/supervisor/permissionGate';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {saveProvider,listProviders,markProviderVerification,bindNativeProvider,selectProvider} from '../src/main/providerProfiles';
import {providerModelOptionId} from '../src/shared/providerProfiles';
import {nativeAgentRuntime} from '../src/main/magic/nativeAgent';

describe('canonical supervisor rebind with actual bundled Pi loopback providers',()=>{
 it('switches exact models, preserves linked director/history, rejects busy/stale/unknown choices and restores on restart',async()=>{
  expect(nativeAgentRuntime()).toBeTruthy();const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-home-rebind-'));vi.stubEnv('VECTRAIL_CACHE_DIR',path.join(temp,'cache'));
  const workspace=new ProjectWorkspaceService(path.join(temp,'projects')),store=new ProjectStore();let manager=new AgentSessionManager(store),locked=false,pendingGate=false;
  const target=workspace.createProject({name:'Synthetic director project'});const events:{provider:string;model:string;history:string;tools:string[]}[]=[];let callSeq=0,allowHandoff=true,autoAction:'none'|'create'|'handoff'='none';
  function listen(name:string){const srv=http.createServer(async(req,res)=>{if(req.method!=='POST'||req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}let raw='';for await(const c of req)raw+=String(c);const d=JSON.parse(raw),names=(d.tools??[]).map((x:any)=>x.function.name);events.push({provider:name,model:d.model,history:JSON.stringify(d.messages),tools:names});res.writeHead(200,{'Content-Type':'text/event-stream'});
    const chunk=(delta:unknown,finish:string|null=null)=>res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:d.model,choices:[{index:0,delta,finish_reason:finish}]})+'\n\n');
    const tool=(toolName:string,args:object)=>{chunk({role:'assistant',tool_calls:[{index:0,id:'mock-'+(++callSeq),type:'function',function:{name:toolName,arguments:JSON.stringify(args)}}]});chunk({},'tool_calls');res.end('data: [DONE]\n\n');};
    const answer=(text:string)=>{chunk({role:'assistant',content:text});chunk({},'stop');res.end('data: [DONE]\n\n');};
    if(name==='B'&&autoAction!=='none'){
      const last=d.messages.at(-1)?.role,previous=d.messages.findLast((m:any)=>Array.isArray(m.tool_calls))?.tool_calls?.[0]?.function?.name;
      if(names.includes('workspace_propose_action')){
        expect(names).not.toContain('workspace_create');expect(names).not.toContain('workspace_handoff');
        if(autoAction==='handoff'&&last!=='tool')return tool('workspace_list',{});
        if(last!=='tool'||previous==='workspace_list')return tool('workspace_propose_action',{mode:autoAction,workspace_id:autoAction==='handoff'?target.workspaceId:'',project_name:autoAction==='create'?'New from B':'',plan:'Exactly one proposed action'});
        return answer('Proposed only');
      }
      if(names.includes('workspace_create')&&last!=='tool')return tool('workspace_create',{name:'New from B'});
      if(names.includes('workspace_handoff')&&last!=='tool')return tool('workspace_handoff',{workspace_id:target.workspaceId,instruction:'One director edit'});
    }
    if(name==='A'&&allowHandoff&&d.messages.at(-1)?.role!=='tool'&&names.includes('workspace_handoff'))return tool('workspace_handoff',{workspace_id:target.workspaceId,instruction:'Add title in original director'});
    if(name==='A'&&allowHandoff&&d.messages.at(-1)?.role!=='tool'&&names.includes('add_title'))return tool('add_title',{text:'Original director title',start:0,duration:1,track:'V1'});
    return answer(name==='A'?'Original A response':'New B response');
   });return new Promise<http.Server>(r=>srv.listen(0,'127.0.0.1',()=>r(srv)));}
  const a=await listen('A'),b=await listen('B');const url=(s:http.Server)=>'http://127.0.0.1:'+(s.address() as {port:number}).port+'/v1';
  try{
   const pa=saveProvider({name:'Synthetic provider A',baseUrl:url(a),protocol:'openai-chat',models:['gpt-shared','gpt-original'],authKind:'none-loopback',source:'manual',enabled:true});
   let pb=saveProvider({name:'Synthetic provider B',baseUrl:url(b),protocol:'openai-chat',models:['gpt-shared','gemini-new'],authKind:'none-loopback',source:'manual',enabled:true});
   selectProvider(pa.id,'gpt-shared');const optA=providerModelOptionId(pa.id,'gpt-shared'),optB=providerModelOptionId(pb.id,'gemini-new');expect(optA).not.toBe(providerModelOptionId(pb.id,'gpt-shared'));
   const discovered=await manager.discoverProvider('cloud',true);expect(discovered.models.find(x=>x.id===optB)?.providerRevision).toBe(pb.revision);
   const host={isIdle:()=>!locked&&!store.isDirty&&!manager.hasWorkspaceLock(),canRebind:()=>!pendingGate,isCurrentWorkspace:(t:any)=>store.filePath===t.canonicalProjectPath,prepareForSession:(t:any)=>{if(store.filePath!==t.canonicalProjectPath)store.openFromFile(t.canonicalProjectPath);},acquire:(t:any)=>{locked=true;return{assertCurrent:()=>{if(workspace.resolveProject(t.workspaceId).revision!==t.revision)throw Error('changed');},release:()=>{locked=false;}};}};
   const durable=path.join(temp,'workbench'),homeFile=path.join(durable,'home-sessions.json');let wb=new SupervisorWorkbench(workspace,manager,host,durable);const home=wb.createHomeSession(optA);
   const run=wb.run({sessionId:home.id,prompt:'Original user request',selectedWorkspaceId:target.workspaceId,expectedRevision:target.revision,allowCreate:false,allowBrief:false,allowHandoff:true});
   expect(()=>wb.rebindHomeSession(home.id,optB,0,pb.revision)).toThrow(/current task/);
   const draft=await run;expect(draft.state,JSON.stringify(draft)).toBe('review');expect(()=>wb.rebindHomeSession(home.id,optB,0,pb.revision)).toThrow(/current task/);wb.review(draft.taskId!,'discard');allowHandoff=false;
   const directorId=draft.projectSessionId!,director=manager.getSession(directorId)!;expect(director.nativeBinding?.providerId).toBe(pa.id);const before=wb.getHomeSession(home.id)!;expect(before.workspaceSessions[target.workspaceId]).toBe(directorId);
   const diskBefore=fs.readFileSync(homeFile),beforeRequests=events.length,configBefore=JSON.stringify(listProviders());
   // Main-frame gate's actual pending status is represented by canRebind;
   // no in-flight permission approval is allowed to change selected binding.
   let release!: (v:boolean)=>void;const approval=new Promise<boolean>(r=>release=r);
   const gate=new WorkbenchPermissionGate({getHome:id=>wb.getHomeSession(id),assertBinding:binding=>{bindNativeProvider(undefined,binding);},resolveWorkspace:id=>workspace.resolveProject(id),isIdle:()=>host.isIdle()&&!wb.isBusy(),approve:async()=>{pendingGate=true;return approval;},run:i=>wb.run(i)});
   const waiting=gate.submit({sessionId:home.id,prompt:'new project',mode:'create',modelSelection:optA});expect(gate.isPending()).toBe(true);expect(()=>wb.rebindHomeSession(home.id,optB,0,pb.revision)).toThrow(/current task/);release(false);expect((await waiting).state).toBe('cancelled');pendingGate=false;
   expect(events.length).toBe(beforeRequests);expect(fs.readFileSync(homeFile)).toEqual(diskBefore);
   expect(()=>wb.rebindHomeSession(home.id,'gemini-new',0,pb.revision)).toThrow(/exact provider/);expect(()=>wb.rebindHomeSession(home.id,providerModelOptionId(pb.id,'missing'),0,pb.revision)).toThrow(/unavailable/);expect(()=>wb.rebindHomeSession(home.id,optB,0,pb.revision+1)).toThrow(/configuration changed/);
   const rename=fs.renameSync,spy=vi.spyOn(fs,'renameSync').mockImplementation((src,dst)=>{if(String(dst)===homeFile)throw Error('synthetic atomic publish failure');return rename(src,dst);});
   try{expect(()=>wb.rebindHomeSession(home.id,optB,0,pb.revision)).toThrow(/synthetic atomic/);expect(wb.getHomeSession(home.id)).toEqual(before);expect(fs.readFileSync(homeFile)).toEqual(diskBefore);expect(fs.readdirSync(durable).filter(n=>n.endsWith('.tmp'))).toHaveLength(0);}finally{spy.mockRestore();}
   const changed=wb.rebindHomeSession(home.id,optB,0,pb.revision);expect(changed.id).toBe(home.id);expect(changed.bindingVersion).toBe(1);expect(changed.messages).toEqual(before.messages);expect(changed.workspaceSessions).toEqual(before.workspaceSessions);expect(manager.getSession(directorId)?.nativeBinding).toEqual(director.nativeBinding);expect(JSON.stringify(listProviders())).toBe(configBefore);expect(events.length).toBe(beforeRequests);
   const afterSwitch=fs.readFileSync(homeFile);expect(()=>wb.rebindHomeSession(home.id,optA,0,pa.revision)).toThrow(/changed/);expect(fs.readFileSync(homeFile)).toEqual(afterSwitch);
   const second=await wb.run({sessionId:home.id,prompt:'New B explicitly selected',allowCreate:false,allowBrief:false,allowHandoff:false});expect(second.state).toBe('complete');const last=events.at(-1)!;expect(last.provider).toBe('B');expect(last.model).toBe('gemini-new');expect(last.history).toContain('Original user request');expect(last.history).toContain('New B explicitly selected');expect(last.tools).not.toContain('workspace_handoff');
   // End-to-end integration: two actual provider connections, then Auto on B.
   // A separate native approval is still required; CAS forbids switching
   // while the actual planning/confirmation grant is pending.
   autoAction='create';let releaseAuto!:(v:boolean)=>void;let entered!:()=>void;
   const seenApproval=new Promise<void>(r=>entered=r);const autoApproval=new Promise<boolean>(r=>releaseAuto=r);
   let autoGate!:WorkbenchPermissionGate;
   host.canRebind=()=>!autoGate?.isPending();
   autoGate=new WorkbenchPermissionGate({getHome:id=>wb.getHomeSession(id),assertBinding:b=>{bindNativeProvider(undefined,b);},resolveWorkspace:id=>workspace.resolveProject(id),isIdle:()=>host.isIdle()&&!wb.isBusy(),approve:async card=>{expect(card.providerId).toBe(pb.id);expect(card.model).toBe('gemini-new');expect(card.proposal).toBe('Exactly one proposed action');entered();return autoApproval;},run:i=>wb.run(i)});
   let mark=events.length;const waitingAuto=autoGate.submit({sessionId:home.id,prompt:'Create new B project',mode:'auto',modelSelection:optB});
   await seenApproval;expect(autoGate.isPending()).toBe(true);expect(()=>wb.rebindHomeSession(home.id,optA,1,pa.revision)).toThrow(/current task/);
   releaseAuto(false);expect((await waitingAuto).state).toBe('cancelled');expect(workspace.list()).toHaveLength(1);
   expect(events.slice(mark).every(e=>e.provider==='B'&&e.tools.includes('workspace_propose_action')&&!e.tools.includes('workspace_create'))).toBe(true);
   // Defense-in-depth: even a stale same-provider/model/revision ABA snapshot
   // with a changed bindingVersion cannot authorize the second write turn.
   let simulateABA=false;
   autoGate=new WorkbenchPermissionGate({getHome:id=>{const h=wb.getHomeSession(id);return h&&simulateABA?{...h,bindingVersion:(h.bindingVersion??0)+2}:h;},assertBinding:b=>{bindNativeProvider(undefined,b);},resolveWorkspace:id=>workspace.resolveProject(id),isIdle:()=>host.isIdle()&&!wb.isBusy(),approve:async()=>{simulateABA=true;return true;},run:i=>wb.run(i)});
   mark=events.length;await expect(autoGate.submit({sessionId:home.id,prompt:'Create another project',mode:'auto',modelSelection:optB})).rejects.toThrow(/binding changed/);expect(events.slice(mark).every(e=>e.tools.includes('workspace_propose_action'))).toBe(true);expect(workspace.list()).toHaveLength(1);simulateABA=false;
   autoGate=new WorkbenchPermissionGate({getHome:id=>wb.getHomeSession(id),assertBinding:b=>{bindNativeProvider(undefined,b);},resolveWorkspace:id=>workspace.resolveProject(id),isIdle:()=>host.isIdle()&&!wb.isBusy(),approve:async()=>true,run:i=>wb.run(i)});
   mark=events.length;const createdOnB=await autoGate.submit({sessionId:home.id,prompt:'Create B project with explicit approval',mode:'auto',modelSelection:optB});expect(createdOnB.ok).toBe(true);expect(workspace.list()).toHaveLength(2);expect(events.slice(mark).every(e=>e.provider==='B')).toBe(true);expect(events.slice(mark).some(e=>e.tools.includes('workspace_create'))).toBe(true);
   autoAction='handoff';mark=events.length;
   const mismatch=await autoGate.submit({sessionId:home.id,prompt:'Edit the existing A director project',mode:'auto',modelSelection:optB});expect(mismatch.state).toBe('failed');expect(manager.getSession(directorId)?.nativeBinding).toEqual(director.nativeBinding);expect(store.project.clips).toHaveLength(0);expect(events.slice(mark).every(e=>e.provider==='B'&&!e.tools.includes('add_title'))).toBe(true);
   autoAction='none';
   manager=new AgentSessionManager(store);wb=new SupervisorWorkbench(workspace,manager,host,durable);const restored=wb.getHomeSession(home.id)!;expect(restored.binding).toEqual(changed.binding);expect(restored.bindingVersion).toBe(1);expect(restored.messages.length).toBeGreaterThan(before.messages.length);expect(wb.getLinkedProjectSession(home.id,target.workspaceId)?.nativeBinding).toEqual(director.nativeBinding);
   // Same display-name provider IDs stay distinct; a newly edited provider
   // revision is rejected if chooser hasn't been refreshed.
   const previousRev=pb.revision;pb=saveProvider({id:pb.id,name:pb.name,baseUrl:pb.baseUrl,protocol:pb.protocol,models:pb.models,authKind:pb.authKind,source:pb.source,enabled:true});expect(pb.revision).toBeGreaterThan(previousRev);expect(()=>wb.rebindHomeSession(home.id,optB,1,previousRev)).toThrow(/configuration changed/);
   markProviderVerification(bindNativeProvider(optB),false);expect(()=>wb.rebindHomeSession(home.id,optB,1,pb.revision)).toThrow(/unavailable/);const archive=wb.createHomeSession(optA);expect(()=>wb.rebindHomeSession(archive.id,optA,0,pa.revision)).toThrow(/main supervisor/);
  }finally{store.dispose();a.closeAllConnections();b.closeAllConnections();await Promise.all([new Promise<void>(r=>a.close(()=>r())),new Promise<void>(r=>b.close(()=>r()))]);vi.unstubAllEnvs();fs.rmSync(temp,{recursive:true,force:true,maxRetries:5});}
 },60000);
});
