import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {describe,it,expect} from 'vitest';
import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';
import {WorkbenchPermissionGate} from '../src/main/magic/supervisor/permissionGate';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {saveCloudAiConfig,setFullPiSdkEnabled} from '../src/main/settings';
import {providerModelOptionId} from '../src/shared/providerProfiles';
import {bindNativeProvider} from '../src/main/providerProfiles';
import {listResourcePresets,resourceCategories} from '../src/shared/editingResourceCatalog';
import {registerWorkspacePluginReader} from '../src/main/mcp/workspaceCapabilityTools';
import {nativeAgentRuntime} from '../src/main/magic/nativeAgent';

describe('Home read-only resource inventory through real native worker',()=>{
 it('lists gallery and indexed project metadata with no write approval, path disclosure, editor switch, or media reads',async()=>{
  expect(nativeAgentRuntime()).toBeTruthy();
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-home-inventory-'));
  const old=process.env.VECTRAIL_CACHE_DIR;
  process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'profile');
  const workspace=new ProjectWorkspaceService(path.join(tmp,'projects'));
  const store=new ProjectStore(),manager=new AgentSessionManager(store);
  const first=workspace.createProject({name:'First Project'}),second=workspace.createProject({name:'Second Project'});
  const seeded=JSON.parse(fs.readFileSync(first.canonicalProjectPath,'utf8'));
  const privatePath=path.join(tmp,'not-to-be-opened-secret-folder','secret.mp4');
  seeded.assets=[
   {id:'asset-a',name:'Public image.png',kind:'image',path:privatePath,playablePath:privatePath,folder:'secret-folder',duration:2,width:320,height:240,fps:30,hasAudio:false},
   {id:'asset-b',name:'C:\\private-folder\\Public clip.mp4',kind:'video',path:privatePath,duration:7,width:1920,height:1080,fps:30,hasAudio:true},
  ];
  // These are deliberately nonexistent media paths: successful metadata
  // inventory proves the tool did not probe or open either file.
  fs.writeFileSync(first.canonicalProjectPath,JSON.stringify(seeded));
  const rev=workspace.resolveProject(first.workspaceId).revision;
  const original=fs.readFileSync(first.canonicalProjectPath,'utf8'),other=fs.readFileSync(second.canonicalProjectPath,'utf8');
  const page=workspace.listProjectMedia({workspace_id:first.workspaceId,limit:1});
  expect(page.media[0]).toMatchObject({id:'asset-a',name:'Public image.png'});
  expect(page.next_offset).toBe(1);
  expect(workspace.listProjectMedia({workspace_id:first.workspaceId,revision:rev,offset:1,limit:1}).media[0].name).toBe('Public clip.mp4');
  expect(workspace.listProjectMedia({workspace_id:first.workspaceId,kind:'video'}).total).toBe(1);
  expect(()=>workspace.listProjectMedia({workspace_id:first.canonicalProjectPath})).toThrow();
  expect(()=>workspace.listProjectMedia({workspace_id:first.workspaceId,path:privatePath})).toThrow();
  expect(()=>workspace.listProjectMedia({workspace_id:first.workspaceId,limit:51})).toThrow();
  expect(()=>workspace.listProjectMedia({workspace_id:first.workspaceId,revision:'a'.repeat(64)})).toThrow();
  expect(workspace.listProjectMedia({workspace_id:second.workspaceId}).total).toBe(0);
  let requests=0,approval=0,dispatch=0,problem:unknown;
  const wire:any[]=[];
  registerWorkspacePluginReader(()=>[{id:'media-link-import',name:'Link',nameZh:'链接',version:'1',description:'test',descriptionZh:'测试',enabled:false,healthy:true,state:'disabled',error:'DO_NOT_LEAK_PLUGIN_PRIVATE_ERROR'}]);
  const host={isIdle:()=>true,prepareForSession:()=>{dispatch++;throw Error('not authorized');},acquire:()=>{dispatch++;throw Error('not authorized');}};
  const server=http.createServer(async(req,res)=>{
   try{
    let raw='';for await(const b of req)raw+=String(b);const data=JSON.parse(raw),names=(data.tools??[]).map((t:any)=>t.function.name);
    expect(names).toEqual(expect.arrayContaining(['workspace_list','workspace_list_media','list_editing_resources','get_editing_resource','list_plugins','inspect_ffmpeg','get_workspace_preferences']));
    expect(names).not.toContain('workspace_handoff');expect(names).not.toContain('workspace_create');expect(names).not.toContain('apply_editing_resource');expect(names).not.toContain('import_media');
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    const chunk=(delta:unknown,finish:string|null)=>res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason:finish}]})+'\n\n');
    const tool=(name:string,args:object)=>{chunk({role:'assistant',tool_calls:[{index:0,id:'inventory_'+(++requests),type:'function',function:{name,arguments:JSON.stringify(args)}}]},null);chunk({},'tool_calls');res.end('data: [DONE]\n\n');};
    const last=data.messages.at(-1);
    if(last?.role==='tool')wire.push(JSON.parse(typeof last.content==='string'?last.content:last.content.map((x:any)=>x.text).join('')));
    if(requests===0)return tool('list_editing_resources',{category:'made-up'});
    if(requests===1){expect(wire.pop()).toMatchObject({ok:true,status:'correction_required',field:'category'});return tool('list_editing_resources',{limit:2,for_agent:false});}
    if(requests===2)return tool('get_editing_resource',{resource_id:wire[0].resources[0].id});
    if(requests===3)return tool('workspace_list',{});
    if(requests===4)return tool('workspace_list_media',{workspace_id:first.workspaceId,revision:rev,limit:1});
    if(requests===5)return tool('workspace_list_media',{workspace_id:first.workspaceId,revision:rev,offset:1,limit:1});
    if(requests===6)return tool('list_plugins',{});
    if(requests===7)return tool('get_workspace_preferences',{});
    chunk({role:'assistant',content:'Inventory read from actual tool results.'},null);chunk({},'stop');res.end('data: [DONE]\n\n');
   }catch(e){problem=e;if(!res.headersSent)res.writeHead(500);res.end();}
  });
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  try{
   setFullPiSdkEnabled(false);
   saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',model:'mock-model',apiKey:'fake-loopback-only'});
   const wb=new SupervisorWorkbench(workspace,manager,host,path.join(tmp,'workbench')),home=wb.createHomeSession('mock-model');
   const gate=new WorkbenchPermissionGate({getHome:id=>wb.getHomeSession(id),assertBinding:b=>{bindNativeProvider(undefined,b);},resolveWorkspace:id=>workspace.resolveProject(id),isIdle:()=>!wb.isBusy(),approve:async()=>{approval++;return false;},run:i=>wb.run(i)});
   const result=await gate.submit({sessionId:home.id,prompt:'看我素材库都有什么，同时查看第一个项目的素材、插件状态和偏好。',mode:'auto',modelSelection:providerModelOptionId(home.binding.providerId,home.binding.model)});
   expect(problem).toBeUndefined();expect(result.state,JSON.stringify(result)).toBe('complete');
   expect(requests).toBe(8);expect(approval).toBe(0);expect(dispatch).toBe(0);expect(store.filePath).toBeFalsy();expect(wb.getActive()).toBeUndefined();
   expect(wire[0].count).toBe(listResourcePresets().length);expect(wire[0].resources).toHaveLength(2);expect(wire[0].next_offset).toBe(2);
   expect(wire[0].gallery_category_counts).toEqual(Object.fromEntries(resourceCategories.map(([id])=>[id,listResourcePresets({category:id}).length])));
   expect(wire[1].resource.id).toBe(wire[0].resources[0].id);expect(wire[1].machine.state).toBe('catalog_only');
   expect(wire[2].find((x:any)=>x.id===first.workspaceId).asset_count).toBe(2);
   expect(wire[3].media[0].id).toBe('asset-a');expect(wire[3].next_offset).toBe(1);
   expect(wire[4].media[0].name).toBe('Public clip.mp4');expect(wire[4].next_offset).toBeNull();
   expect(wire[5].plugins[0]).toMatchObject({id:'media-link-import',enabled:false,state:'disabled'});
   expect(wire[6]).toMatchObject({ok:true});
   const serialized=JSON.stringify(wire);
   for(const secret of ['not-to-be-opened-secret-folder','private-folder','DO_NOT_LEAK_PLUGIN_PRIVATE_ERROR','fake-loopback-only','playablePath','canonicalProjectPath'])expect(serialized).not.toContain(secret);
   expect(fs.readFileSync(first.canonicalProjectPath,'utf8')).toBe(original);expect(fs.readFileSync(second.canonicalProjectPath,'utf8')).toBe(other);
  }finally{
   registerWorkspacePluginReader(undefined);store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));
   if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;
   fs.rmSync(tmp,{recursive:true,force:true});
  }
 },60000);
});
