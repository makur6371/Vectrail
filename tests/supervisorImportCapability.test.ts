import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {Readable} from 'node:stream';
import {execFileSync} from 'node:child_process';
import {beforeEach,afterEach,describe,expect,it,vi} from 'vitest';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {SupervisorImportCapabilityHandler,type ActiveWorkbenchImportScope,type ImportApprovalCard} from '../src/main/magic/supervisor/importCapabilityHandler';
import {ScopedLinkImportService,probeScopedMp4,type LinkApproval,type ScopedLinkWorkspace} from '../src/main/plugins/media-import/scopedLinkImport';
import {IosImportPlugin} from '../src/main/plugins/ios-import/service';
import {iosUsbService} from '../src/main/plugins/ios-import/usbService';
import * as ffmpeg from '../src/main/engine/ffmpeg';
import {runNativeAgentScope,nativeAgentRuntime,nativeAgentTools} from '../src/main/magic/nativeAgent';
import type {ProjectWorkspaceRef} from '../src/shared/projectWorkspace';
const direct='https://cdn.authorized.com/video.mp4',source='https://www.douyin.com/video/123';
let root:string,old:string|undefined,store:ProjectStore;
beforeEach(()=>{
 root=fs.mkdtempSync(path.join(os.tmpdir(),'vproof-'));
 old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
 store=new ProjectStore();
});
afterEach(()=>{
 store.dispose();vi.restoreAllMocks();
 if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;
 fs.rmSync(root,{force:true,recursive:true,maxRetries:5});
});
function sample(){const f=path.join(root,'sample.mp4');execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=black:s=64x64:r=24:d=0.25','-c:v','mpeg4','-threads','1','-y',f],{timeout:10000});return fs.readFileSync(f);}
function fixture(options:{role?:'supervisor'|'project';urls?:string[];phoneIds?:string[];bugpk?:boolean}={}){
 const workspaces=new ProjectWorkspaceService(path.join(root,'projects')),ref=workspaces.createProject({name:'Reference Project'});store.openFromFile(ref.canonicalProjectPath);
 let locked=false;const abort=new AbortController();let current=true;
 const scope:ActiveWorkbenchImportScope={role:options.role??'supervisor',home:{id:'home-session'},workspaceId:ref.workspaceId,signal:abort.signal,isCurrent:()=>current,
   userSourceUrls:options.urls??[direct],selectedPhoneIds:options.phoneIds??[]};
 const approve=vi.fn(async(_card:Readonly<ImportApprovalCard>)=>true);
 const progress=vi.fn();
 const host={isIdle:()=>!locked&&!store.isDirty,approve,progress,
   acquire:(target:ProjectWorkspaceRef)=>{
     if(locked||store.isDirty||store.filePath!==target.canonicalProjectPath)throw Error('busy');
     locked=true;const live=JSON.stringify(store.project);
     return {assertCurrent:()=>{
       if(!locked||store.isDirty||store.filePath!==target.canonicalProjectPath||JSON.stringify(store.project)!==live||
        workspaces.resolveProject(target.workspaceId).revision!==target.revision)throw Error('stale');
     },release:()=>{locked=false;}};
   }
 };
 const body=sample();
 const open=vi.fn(async(url:string)=>{
   const data=url.startsWith('https://api.bugpk.com/api/')?Buffer.from(JSON.stringify({code:200,data:{url:direct,height:64,title:'secret'}})):body;
   return {body:Readable.from([data]),status:200,contentLength:data.length,contentType:url.startsWith('https://api.bugpk.com/api/')?'application/json':'video/mp4'};
 });
 const links={create:(get:()=>ScopedLinkWorkspace|undefined,confirm:(r:Readonly<LinkApproval>)=>Promise<boolean>,commit:()=>void)=>
   new ScopedLinkImportService(get,()=>true,()=>Boolean(options.bugpk),confirm,open,probeScopedMp4,1024*1024,commit),
   release:vi.fn((svc:ScopedLinkImportService)=>svc.cancelAll())};
 const ios=new IosImportPlugin(store,path.join(ref.folders!.assets,'Phone-staging'));
 const handler=new SupervisorImportCapabilityHandler(scope,workspaces,store,host,links,ios);
 return {handler,workspaces,ref,approve,open,progress,locked:()=>locked,abort,scope,host,links,ios,stop:()=>{current=false;}};
}
const parse=(blocks:any[])=>JSON.parse(blocks[0].text);
describe('Real workspace + supervisor host import capability, no external network/device',()=>{
 it('real bundled Pi loopback model calls only supervisor import tool; actual FFprobe and save yield new revision + asset ID',async()=>{
   const f=fixture();let requestCount=0,observedReceipt:any,offeredNames:string[]=[];
   const server=http.createServer(async(req,res)=>{
     let body='';for await(const b of req)body+=String(b);
     const data=JSON.parse(body);requestCount++;offeredNames=(data.tools??[]).map((t:any)=>t.function.name);
     res.writeHead(200,{'Content-Type':'text/event-stream'});
     const chunk=(delta:unknown,finish:string|null=null)=>res.write('data: '+JSON.stringify({id:'local',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason:finish}]})+'\n\n');
     if(requestCount===1){
       chunk({role:'assistant',tool_calls:[{index:0,id:'mock_import_1',type:'function',function:{name:'workspace_import_reference',arguments:JSON.stringify({url:direct,route:'direct_https'})}}]});
       chunk({},'tool_calls');
     }else{
       const raw=data.messages.at(-1)?.content;try{observedReceipt=JSON.parse(typeof raw==='string'?raw:raw[0].text);}catch{}
       chunk({role:'assistant',content:'Imported reference.'});chunk({},'stop');
     }
     res.end('data: [DONE]\n\n');
   });
   await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
   try{
     expect(nativeAgentRuntime()).toBeTruthy();
     const result=await runNativeAgentScope({config:{baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',apiKey:'fake-fixture',model:'mock-model'},
       prompt:'Import the authorized reference '+direct,history:[],signal:f.abort.signal,isCurrentProject:()=>f.scope.isCurrent(),
       systemPrompt:'You are the home supervisor. Request the authorized reference import only.',tools:f.handler.tools(),callTool:(n,a)=>f.handler.callTool(n,a)});
     expect(result.ok,JSON.stringify(result)).toBe(true);
     expect(offeredNames).toEqual(['workspace_import_reference']);expect(nativeAgentTools().map(t=>t.name)).not.toContain('workspace_import_reference');
     expect(requestCount).toBe(2);expect(observedReceipt).toMatchObject({state:'imported',persisted:true,workspaceId:f.ref.workspaceId});
     expect(observedReceipt.importedAssetIds).toEqual(store.project.assets.map(a=>a.id));
     expect(f.handler.updatedWorkspace()?.revision).not.toBe(f.ref.revision);
     const saved=JSON.parse(fs.readFileSync(f.ref.canonicalProjectPath,'utf8'));expect(saved.assets.map((a:any)=>a.id)).toEqual(observedReceipt.importedAssetIds);
     expect(f.approve).toHaveBeenCalledTimes(1);expect(f.open).toHaveBeenCalledTimes(1);expect(f.locked()).toBe(false);
   }finally{await f.handler.close();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
 },45000);
 it('BugPk action requires two distinct host approvals; denied second gives no download, save or receipt',async()=>{
   const f=fixture({urls:[source],bugpk:true});f.approve.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
   const res=parse(await f.handler.callTool('workspace_import_reference',{url:source,route:'bugpk'}));
   expect(res).toMatchObject({state:'cancelled',persisted:false,importedAssetIds:[]});expect(f.approve.mock.calls.map(c=>c[0].kind)).toEqual(['reference-resolve','reference-download']);
   expect(f.open).toHaveBeenCalledTimes(1);expect(store.project.assets).toHaveLength(0);expect(f.locked()).toBe(false);await f.handler.close();
 });
 it('successful reference resolver uses two native decisions and updates workspace exactly once',async()=>{
   const f=fixture({urls:[source],bugpk:true});
   const res=parse(await f.handler.callTool('workspace_import_reference',{url:source,route:'bugpk'}));
   expect(res).toMatchObject({state:'imported',persisted:true,workspaceId:f.ref.workspaceId});
   expect(f.approve.mock.calls.map(c=>c[0].kind)).toEqual(['reference-resolve','reference-download']);
   expect(f.open).toHaveBeenCalledTimes(2);expect(store.project.assets).toHaveLength(1);
   await expect(f.handler.callTool('workspace_import_reference',{url:source,route:'bugpk'})).rejects.toThrow('not available');
   expect(f.locked()).toBe(false);await f.handler.close();
 });
 it('disk revision changes while user considers approval, no network or overwrite',async()=>{
   const f=fixture();
   f.approve.mockImplementationOnce(async()=>{const json=JSON.parse(fs.readFileSync(f.ref.canonicalProjectPath,'utf8'));json.workspace.name='External change';fs.writeFileSync(f.ref.canonicalProjectPath,JSON.stringify(json));return true;});
   const res=parse(await f.handler.callTool('workspace_import_reference',{url:direct,route:'direct_https'}));
   expect(res.persisted).toBe(false);expect(f.open).not.toHaveBeenCalled();expect(store.project.assets).toHaveLength(0);
   expect(JSON.parse(fs.readFileSync(f.ref.canonicalProjectPath,'utf8')).workspace.name).toBe('External change');expect(f.locked()).toBe(false);await f.handler.close();
 });
 it('denies invented URL and wrong role before grant/network; no duplicate invocation',async()=>{
   const f=fixture();await expect(f.handler.callTool('workspace_import_reference',{url:'https://other.com/x.mp4',route:'direct_https'})).rejects.toThrow('not supplied');
   expect(f.approve).not.toHaveBeenCalled();expect(f.open).not.toHaveBeenCalled();f.scope.role='project';
   expect(f.handler.tools()).toEqual([]);await expect(f.handler.callTool('workspace_import_reference',{url:direct,route:'direct_https'})).rejects.toThrow('not available');
   await f.handler.close();
 });
 it('real staged iOS service uses only trusted IDs and persists actual imported receipt',async()=>{
   const f=fixture({urls:[]});await f.handler.close();const body=sample();
   vi.spyOn(iosUsbService,'listDevices').mockResolvedValue({driverAvailable:true,devices:[{id:'device',name:'test phone',connection:'usb'}]});
   vi.spyOn(iosUsbService,'listMedia').mockResolvedValue([{id:'media',name:'original.mp4',kind:'video',size:body.length}]);
   vi.spyOn(iosUsbService,'copySelected').mockImplementation(async req=>{const p=path.join(req.directory,'original.mp4');fs.writeFileSync(p,body);return {files:[{id:'media',path:p,size:body.length}],errors:[],cancelled:false};});
   // Mock the ordinary FFprobe helper used by the iOS draft for deterministic metadata.
   vi.spyOn(ffmpeg,'probeMediaAsset').mockImplementation(async p=>({id:'phone-asset-id',path:p,name:'original.mp4',kind:'video',duration:1,width:64,height:64,fps:24,hasAudio:false}));
   vi.spyOn(store,'warmAsset').mockResolvedValue(undefined);
   f.ios.init();f.ios.openDialog();await f.ios.scanUsb();await f.ios.listUsbMedia('device');
   const copied=await f.ios.copyUsb('device',['media']),selected=[copied.staged[0].id];
   const scope={...f.scope,selectedPhoneIds:selected,signal:new AbortController().signal};
   const handler=new SupervisorImportCapabilityHandler(scope,f.workspaces,store,f.host,f.links,f.ios);
   try{
     expect(handler.tools().map(t=>t.name)).toEqual(['workspace_import_phone_staged']);
     await expect(handler.callTool('workspace_import_phone_staged',{ids:['fake-media']})).rejects.toThrow('trusted UI');
     const res=parse(await handler.callTool('workspace_import_phone_staged',{}));
     expect(res).toMatchObject({state:'imported',persisted:true,importedAssetIds:['phone-asset-id']});
     expect(f.approve.mock.calls[0][0]).toMatchObject({kind:'phone-staged-import',selectedIds:selected,requiresSave:true});
     expect(f.open).not.toHaveBeenCalled();expect(f.locked()).toBe(false);
     const saved=JSON.parse(fs.readFileSync(f.ref.canonicalProjectPath,'utf8'));expect(saved.assets[0].id).toBe('phone-asset-id');
   }finally{await handler.close();await f.ios.closeDialog();}
 });
 it('cancelling native approval releases lease and no request executes even if late UI consent arrives',async()=>{
   const f=fixture();let allow!:(yes:boolean)=>void,entered!:()=>void;
   const seen=new Promise<void>(r=>entered=r);f.approve.mockImplementationOnce(()=>{entered();return new Promise(r=>allow=r);});
   const call=f.handler.callTool('workspace_import_reference',{url:direct,route:'direct_https'});
   await seen;f.abort.abort();await f.handler.close();allow(true);
   expect(parse(await call).state).toBe('cancelled');expect(f.open).not.toHaveBeenCalled();expect(f.locked()).toBe(false);
 });
});
