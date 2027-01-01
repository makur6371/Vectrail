import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {workspaceArtifactInventoryTool,listWorkspaceArtifactInventory,renameWorkspaceDisplayName} from '../src/main/magic/supervisor/workspaceInventory';
import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';
import {readWorkspaceEnvironment,workspaceEnvironmentTool} from '../src/main/magic/supervisor/workspaceEnvironment';
import {registerWorkspacePluginReader,inspectFfmpeg,createFfmpegInspector} from '../src/main/mcp/workspaceCapabilityTools';
import {WorkbenchPermissionGate} from '../src/main/magic/supervisor/permissionGate';
import {ProjectStore} from '../src/main/state';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {addRecentProject,saveCloudAiConfig,setFullPiSdkEnabled} from '../src/main/settings';
import {createEmptyProject} from '../src/shared/project';
import {bindNativeProvider} from '../src/main/providerProfiles';
import {providerModelOptionId} from '../src/shared/providerProfiles';
import {nativeAgentRuntime} from '../src/main/magic/nativeAgent';

describe('Small V indexed workspace artifact host',()=>{
 let tmp:string,oldCache:string|undefined,workspace:ProjectWorkspaceService;
 beforeEach(()=>{tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-smallv-artifacts-'));oldCache=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'profile');workspace=new ProjectWorkspaceService(path.join(tmp,'projects'));});
 afterEach(()=>{if(oldCache===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=oldCache;fs.rmSync(tmp,{recursive:true,force:true});});
 it('isolates real metadata, omits private folders, no bytes or absolute paths, validates pages and saved revisions',()=>{
  const first=workspace.createProject({name:'First'}),other=workspace.createProject({name:'Other'}),f=first.folders!;
  fs.writeFileSync(path.join(f.input,'raw.mp4'),'PRIVATE_VIDEO_BYTES');fs.writeFileSync(path.join(f.output,'export.mp4'),'EXPORTED_PRIVATE_BYTES');
  fs.mkdirSync(path.join(f.scripts,'sub'));fs.writeFileSync(path.join(f.scripts,'sub','brief.md'),'PRIVATE_SCRIPT_BYTES');
  fs.writeFileSync(path.join(f.scripts,'.env'),'PRIVATE_SECRET');fs.writeFileSync(path.join(f.cache,'preview.mp4'),'PRIVATE_CACHE');fs.writeFileSync(path.join(f.temp,'hidden.mp4'),'PRIVATE_TEMP');
  fs.writeFileSync(path.join(other.folders!.assets,'other.mp4'),'OTHER_PROJECT');
  const outside=path.join(tmp,'private-sibling');fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'sibling-secret'),'PRIVATE_SIBLING');fs.symlinkSync(outside,path.join(f.scripts,'linked'),process.platform==='win32'?'junction':'dir');
  const req={workspace_id:first.workspaceId,revision:first.revision};
  const result=listWorkspaceArtifactInventory(workspace,req);
  expect(workspaceArtifactInventoryTool.annotations).toEqual({readOnlyHint:true,destructiveHint:false,openWorldHint:false});
  expect(result.total).toBe(3);expect(result.files.map(x=>x.name).sort()).toEqual(['brief.md','export.mp4','raw.mp4']);
  expect(result.files.find(x=>x.name==='brief.md')).toMatchObject({folder:'scripts',depth:1,size:20});
  const wire=JSON.stringify(result);for(const s of [tmp,'PRIVATE_','OTHER_PROJECT','sibling-secret','.env','preview.mp4','hidden.mp4','other.mp4','sub/'])expect(wire).not.toContain(s);
  expect(listWorkspaceArtifactInventory(workspace,{...req,kind:'output'}).files[0].name).toBe('export.mp4');
  const page=listWorkspaceArtifactInventory(workspace,{...req,limit:1});expect(page.next_offset).toBe(1);
  expect(listWorkspaceArtifactInventory(workspace,{...req,limit:1,offset:1,inventory_revision:page.inventory_revision}).files[0].id).not.toBe(page.files[0].id);
  expect(()=>listWorkspaceArtifactInventory(workspace,{...req,offset:1})).toThrow(/revision/);
  fs.writeFileSync(path.join(f.assets,'new.png'),'new');
  expect(()=>listWorkspaceArtifactInventory(workspace,{...req,offset:1,inventory_revision:page.inventory_revision})).toThrow(/changed/);
  for(const bad of [{workspace_id:first.canonicalProjectPath},{kind:'cache'},{path:outside},{limit:51},{revision:'f'.repeat(64)},{offset:1001}])expect(()=>listWorkspaceArtifactInventory(workspace,{...req,...bad})).toThrow();
  expect(listWorkspaceArtifactInventory(workspace,{workspace_id:other.workspaceId,revision:other.revision}).files.map(x=>x.name)).toEqual(['other.mp4']);
 });
 it('legacy workspace never scans sibling input/output folders',()=>{
  const legacy=path.join(tmp,'legacy.vectrail');fs.writeFileSync(legacy,JSON.stringify(createEmptyProject()));addRecentProject(legacy);
  fs.mkdirSync(path.join(tmp,'Input'));fs.writeFileSync(path.join(tmp,'Input','private.mp4'),'private');
  const ref=workspace.resolveProject(legacy);expect(listWorkspaceArtifactInventory(workspace,{workspace_id:ref.workspaceId,revision:ref.revision})).toMatchObject({managed:false,total:0,files:[]});
 });
 it('host-only display rename checks explicit scope/name/revision/duplicate and preserves paths/assets, with reverse rename available',()=>{
  const first=workspace.createProject({name:'Original'});workspace.createProject({name:'Duplicate'});
  const source=path.join(first.folders!.assets,'source.mp4');fs.writeFileSync(source,'original bytes');
  const grant={workspaceId:first.workspaceId,expectedRevision:first.revision,expectedName:first.displayName,newName:'Better'};
  expect(()=>renameWorkspaceDisplayName(workspace,grant,()=>{throw Error('no host scope');})).toThrow(/host scope/);
  expect(()=>renameWorkspaceDisplayName(workspace,{...grant,newName:'duplicate'},()=>{})).toThrow(/already has/);
  expect(()=>renameWorkspaceDisplayName(workspace,{...grant,newName:'../outside'},()=>{})).toThrow();
  expect(()=>renameWorkspaceDisplayName(workspace,{...grant,expectedName:'Wrong'},()=>{})).toThrow(/changed/);
  expect(workspace.resolveProject(first.workspaceId).revision).toBe(first.revision);
  const renamed=renameWorkspaceDisplayName(workspace,grant,target=>expect(target.workspaceId).toBe(first.workspaceId));
  expect(renamed).toMatchObject({workspaceId:first.workspaceId,canonicalProjectPath:first.canonicalProjectPath,rootPath:first.rootPath,displayName:'Better'});
  expect(fs.readFileSync(source,'utf8')).toBe('original bytes');expect(()=>renameWorkspaceDisplayName(workspace,grant,()=>{})).toThrow(/changed/);
  const reversed=renameWorkspaceDisplayName(workspace,{workspaceId:first.workspaceId,expectedRevision:renamed.revision,expectedName:'Better',newName:'Original'},()=>{});
  expect(reversed.displayName).toBe('Original');expect(reversed.canonicalProjectPath).toBe(first.canonicalProjectPath);
 });
 it('does not coalesce an old FFmpeg probe across a changed binary selection',async()=>{
  let pair={ffmpeg:'first',ffprobe:'first-probe'}, release!:()=>void;
  const wait=new Promise<void>(resolve=>release=resolve);
  const check=createFfmpegInspector(async(_bin,args)=>{await wait;return args.includes('-filters')?' T.. drawtext V->V':'ffmpeg version 7.1';},()=>pair);
  const old=check({});pair={ffmpeg:'second',ffprobe:'second-probe'};
  expect(()=>check({})).toThrow(/selection changed/);release();await old;
  await expect(check({})).resolves.toMatchObject({ok:true});
 });
 it('environment snapshot has actual optional disk capacity, redacted providers/plug-ins, and cached FFmpeg evidence only',async()=>{
  workspace.createProject({name:'Environment'});
  saveCloudAiConfig({baseUrl:'http://127.0.0.1:32123/private-endpoint',model:'mock-model',apiKey:'SECRET_TEST_KEY'});
  registerWorkspacePluginReader(()=>[{id:'media-link-import',name:'Link',nameZh:'链接',version:'1',description:'test',descriptionZh:'测试',enabled:false,healthy:false,state:'disabled',error:'PRIVATE_PLUGIN_ERROR'}]);
  try{
   const first=await readWorkspaceEnvironment(workspace,{});expect(workspaceEnvironmentTool.annotations.readOnlyHint).toBe(true);
   expect(first.workspace_root.disk).toMatchObject({status:'not_checked'});expect(first.ffmpeg.status).toBe('not_checked');
   expect(first.plugins.items[0]).toMatchObject({id:'media-link-import',installed:true,enabled:false,state:'disabled'});
   expect(first.model_inventory).toMatchObject({ok:true,live_availability:'not_checked'});
   expect(first.model_inventory.totals?.configured_provider_count).toBeGreaterThan(0);
   // Explicit local version/filter probe is a separate tool; environment status must only summarize it.
   await inspectFfmpeg({});const measured=await readWorkspaceEnvironment(workspace,{include_disk:true});
   expect(measured.ffmpeg.status).toBe('last_completed_probe');
   if(process.platform==='linux'){expect(measured.workspace_root.disk).toMatchObject({status:'measured'});expect((measured.workspace_root.disk as {available_bytes:number}).available_bytes).toBeGreaterThan(0);}
   const wire=JSON.stringify(measured);for(const privateValue of [tmp,'SECRET_TEST_KEY','PRIVATE_PLUGIN_ERROR','private-endpoint','127.0.0.1:32123'])expect(wire).not.toContain(privateValue);
   await expect(readWorkspaceEnvironment(workspace,{path:tmp})).rejects.toThrow();
  }finally{registerWorkspacePluginReader(undefined);}
 });
 it('real Home native worker dispatch returns artifact metadata without approval or current project switch',async()=>{
  expect(nativeAgentRuntime()).toBeTruthy();
  const ref=workspace.createProject({name:'Render work'});fs.writeFileSync(path.join(ref.folders!.output,'preview-final.mp4'),'PRIVATE_CONTENT');
  const saved=fs.readFileSync(ref.canonicalProjectPath),store=new ProjectStore(),manager=new AgentSessionManager(store);
  let requests=0,approvals=0,dispatches=0,problem:unknown,wire:any,environment:any;
  const host={isIdle:()=>true,prepareForSession:()=>{dispatches++;throw Error('Unexpected dispatch');},acquire:()=>{dispatches++;throw Error('Unexpected write');}};
  const server=http.createServer(async(req,res)=>{try{
   let raw='';for await(const b of req)raw+=String(b);const data=JSON.parse(raw),names=(data.tools??[]).map((t:any)=>t.function.name);
   expect(names).toContain('workspace_list_artifacts');expect(names).toContain('workspace_environment_status');expect(names).not.toContain('workspace_rename');expect(names).not.toContain('workspace_handoff');
   res.writeHead(200,{'Content-Type':'text/event-stream'});const chunk=(delta:unknown,finish:string|null)=>res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason:finish}]})+'\n\n');
   requests++;
   if(requests===1){chunk({role:'assistant',tool_calls:[{index:0,id:'artifact_call',type:'function',function:{name:'workspace_list_artifacts',arguments:JSON.stringify({workspace_id:ref.workspaceId,revision:ref.revision,kind:'output'})}}]},null);chunk({},'tool_calls');}
   else {const last=data.messages.at(-1);expect(last.role).toBe('tool');const parsed=JSON.parse(typeof last.content==='string'?last.content:last.content.map((x:any)=>x.text).join(''));
    if(requests===2){wire=parsed;chunk({role:'assistant',tool_calls:[{index:0,id:'env_call',type:'function',function:{name:'workspace_environment_status',arguments:'{}'}}]},null);chunk({},'tool_calls');}
    else {environment=parsed;chunk({role:'assistant',content:'Output inventory and environment checked.'},null);chunk({},'stop');}}res.end('data: [DONE]\n\n');
  }catch(e){problem=e;if(!res.headersSent)res.writeHead(500);res.end();}});
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  try{setFullPiSdkEnabled(false);saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',model:'mock-model',apiKey:'fake-loopback'});
   const wb=new SupervisorWorkbench(workspace,manager,host,path.join(tmp,'workbench')),home=wb.createHomeSession('mock-model');
   const gate=new WorkbenchPermissionGate({getHome:id=>wb.getHomeSession(id),assertBinding:b=>{bindNativeProvider(undefined,b);},resolveWorkspace:id=>workspace.resolveProject(id),isIdle:()=>!wb.isBusy(),approve:async()=>{approvals++;return false;},run:i=>wb.run(i)});
   const result=await gate.submit({sessionId:home.id,prompt:'看看项目输出目录里有什么文件。',mode:'auto',modelSelection:providerModelOptionId(home.binding.providerId,home.binding.model)});
   expect(problem).toBeUndefined();expect(result.state,JSON.stringify(result)).toBe('complete');expect(requests).toBe(3);expect(environment).toMatchObject({ok:true,model_inventory:{live_availability:'not_checked'}});expect(environment.workspace_root.disk).toMatchObject({status:'not_checked'});expect(approvals).toBe(0);expect(dispatches).toBe(0);expect(store.filePath).toBeFalsy();expect(wire.files[0].name).toBe('preview-final.mp4');expect(JSON.stringify(wire)).not.toContain('PRIVATE_CONTENT');expect(JSON.stringify(wire)).not.toContain(tmp);expect(JSON.stringify(environment)).not.toContain(tmp);expect(JSON.stringify(environment)).not.toContain('fake-loopback');expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);
  }finally{store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
 },60000);
});
