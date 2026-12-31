import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {Readable} from 'node:stream';
import {execFileSync} from 'node:child_process';
import {describe,it,expect,vi} from 'vitest';
import {SupervisorWorkbench,extractUserSourceUrls} from '../src/main/magic/supervisor/workbench';
import {SupervisorImportCapabilityHandler,type ImportApprovalCard} from '../src/main/magic/supervisor/importCapabilityHandler';
import {ScopedLinkImportService,probeScopedMp4,type LinkApproval,type ScopedLinkWorkspace} from '../src/main/plugins/media-import/scopedLinkImport';
import {IosImportPlugin} from '../src/main/plugins/ios-import/service';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {nativeAgentRuntime} from '../src/main/magic/nativeAgent';
import {saveCloudAiConfig} from '../src/main/settings';
import type {ProjectWorkspaceRef} from '../src/shared/projectWorkspace';

const source='https://www.douyin.com/video/123';
const cdn='https://cdn.authorized.com/video.mp4';
function chunk(res:http.ServerResponse,delta:unknown,finish:string|null=null){
 res.write('data: '+JSON.stringify({id:'local',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason:finish}]})+'\n\n');
}
function tool(res:http.ServerResponse,name:string,args:object,seq:number){
 chunk(res,{role:'assistant',tool_calls:[{index:0,id:'call_'+seq,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
 chunk(res,{},'tool_calls');res.end('data: [DONE]\n\n');
}
function answer(res:http.ServerResponse,text:string){chunk(res,{role:'assistant',content:text});chunk(res,{},'stop');res.end('data: [DONE]\n\n');}

async function runExample(mode:'success'|'denied'|'invented'){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'v-workbench-reference-')),old=process.env.VECTRAIL_CACHE_DIR;
 process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'cache');
 const store=new ProjectStore(),workspace=new ProjectWorkspaceService(path.join(tmp,'projects')),manager=new AgentSessionManager(store);
 const target=workspace.createProject({name:'Reference Project'});
 const ios=new IosImportPlugin(store,path.join(tmp,'phone'));
 let locked=false,homeCalls=0,projectCalls=0,seq=0,verifiedHandoff=false,projectScopeSafe=true;
 const host={
  isIdle:()=>!locked&&!store.isDirty&&!manager.hasWorkspaceLock(),
  prepareForSession:(r:ProjectWorkspaceRef)=>{if(!host.isIdle())throw Error('busy');if(store.filePath!==r.canonicalProjectPath)store.openFromFile(r.canonicalProjectPath);},
  acquire:(r:ProjectWorkspaceRef)=>{
   if(!host.isIdle()||store.filePath!==r.canonicalProjectPath||workspace.resolveProject(r.workspaceId).revision!==r.revision)throw Error('scope changed');
   locked=true;const sig=JSON.stringify(store.project);
   return {assertCurrent:()=>{if(!locked||store.isDirty||store.filePath!==r.canonicalProjectPath||JSON.stringify(store.project)!==sig||workspace.resolveProject(r.workspaceId).revision!==r.revision)throw Error('scope stale');},release:()=>{locked=false;}};
  }
 };
 const sample=path.join(tmp,'sample.mp4');
 execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=black:s=64x64:r=24:d=0.25','-c:v','mpeg4','-threads','1','-y',sample],{timeout:10000});
 const bytes=fs.readFileSync(sample);
 const approve=vi.fn(async(card:Readonly<ImportApprovalCard>)=>mode==='denied'&&card.kind==='reference-download'?false:true);
 const open=vi.fn(async(url:string)=>{
  // No fetch/real external network: only injected synthetic resolver and video response.
  if(url.startsWith('https://api.bugpk.com/api/')){
   const data=Buffer.from(JSON.stringify({code:200,data:{url:cdn,height:64,title:'synthetic'}}));
   return {body:Readable.from([data]),status:200,contentLength:data.length,contentType:'application/json'};
  }
  if(url!==cdn)throw Error('unexpected injected URL');
  return {body:Readable.from([bytes]),status:200,contentLength:bytes.length,contentType:'video/mp4'};
 });
 const links={
  create:(get:()=>ScopedLinkWorkspace|undefined,consent:(r:Readonly<LinkApproval>)=>Promise<boolean>,commit:()=>void)=>
   new ScopedLinkImportService(get,()=>true,()=>true,consent,open,probeScopedMp4,1024*1024,commit),
  release:(service:ScopedLinkImportService)=>service.cancelAll()
 };
 const wb=new SupervisorWorkbench(workspace,manager,host,path.join(tmp,'workbench'),(scope,progress)=>
   new SupervisorImportCapabilityHandler(scope,workspace,store,{...host,approve,progress:ev=>progress(ev.status.state)},links,ios));
 const server=http.createServer(async(req,res)=>{
  let data='';for await(const b of req)data+=String(b);
  const json=JSON.parse(data),names=(json.tools??[]).map((t:any)=>t.function.name);
  if(req.method!=='POST'||req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  if(names.includes('workspace_import_reference')){
   homeCalls++;
   projectScopeSafe&&=!names.includes('add_title')&&!names.includes('workspace_import_phone_staged');
   if(homeCalls===1)return tool(res,'workspace_import_reference',{url:mode==='invented'?'https://other.com/no.mp4':source,route:'bugpk'},++seq);
   if(mode==='success'&&homeCalls===2){
    const receipt=JSON.parse(json.messages.at(-1).content);
    verifiedHandoff=receipt.state==='imported'&&receipt.importedAssetIds.length===1&&receipt.revision!==target.revision&&receipt.persisted===true;
    return tool(res,'workspace_handoff',{workspace_id:target.workspaceId,instruction:'Create title for the authorized reference'},++seq);
   }
   return answer(res,'Home scope completed.');
  }
  projectCalls++;
  projectScopeSafe&&=!names.includes('workspace_import_reference')&&!names.includes('workspace_import_phone_staged');
  if(json.messages.at(-1)?.role==='tool')return answer(res,'Actual edit preview.');
  verifiedHandoff&&=store.project.assets.length===1&&json.messages.some((m:any)=>m.role==='user'&&JSON.stringify(m.content).includes(store.project.assets[0].id));
  return tool(res,'add_title',{text:'Reference Intro',start:0,duration:2,track:'V1'},++seq);
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 try{
  expect(nativeAgentRuntime()).toBeTruthy();
  saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',model:'mock-model',apiKey:'fake-local-workbench-reference'});
  const home=wb.createHomeSession('mock-model');
  const phases:string[]=[];wb.onEvent(event=>{phases.push(event.phase);});
  const result=await wb.run({sessionId:home.id,prompt:'Import this authorized video '+source+' and create a title.',selectedWorkspaceId:target.workspaceId,allowCreate:false,allowBrief:false,allowHandoff:true,allowReferenceImport:true});
  expect(projectScopeSafe).toBe(true);
  if(mode==='success'){
   expect(phases).toContain('tool-completed:workspace_import_reference');
   expect(phases).not.toContain('tool-error:workspace_import_reference');
   expect(result.state,JSON.stringify(result)).toBe('review');expect(verifiedHandoff).toBe(true);
   expect(result.importedAssetIds).toEqual(store.project.assets.map(a=>a.id));
   expect(workspace.resolveProject(target.workspaceId).revision).not.toBe(target.revision);
   expect(JSON.parse(fs.readFileSync(target.canonicalProjectPath,'utf8')).assets.map((a:any)=>a.id)).toEqual(result.importedAssetIds);
   expect(approve.mock.calls.map(c=>c[0].kind)).toEqual(['reference-resolve','reference-download']);
   expect(open).toHaveBeenCalledTimes(2);
   expect(projectCalls).toBe(2);expect(store.project.clips).toHaveLength(0);
   expect(wb.getDraftPreview(result.taskId!)?.clips[0].text?.string).toBe('Reference Intro');
   expect(wb.review(result.taskId!,'commit').state).toBe('succeeded');
   expect(store.project.clips[0].text?.string).toBe('Reference Intro');
  }else{
   expect(phases).not.toContain('tool-completed:workspace_import_reference');
   expect(phases).toContain('tool-error:workspace_import_reference');
   expect(result.ok).toBe(false);expect(projectCalls).toBe(0);
   expect(store.project.assets).toHaveLength(0);expect(workspace.resolveProject(target.workspaceId).revision).toBe(target.revision);
   expect(approve).toHaveBeenCalledTimes(mode==='denied'?2:0);
   expect(open).toHaveBeenCalledTimes(mode==='denied'?1:0);
  }
  expect(locked).toBe(false);
 }finally{
  store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));
  if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;
  fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5});
 }
}
describe('Actual home supervisor import → real asset receipt → actual project Agent with synthetic SSE/transfer',()=>{
 it('only accepts literal user public HTTPS URLs, not local or credential-in-URL targets as authority',()=>{
  expect(extractUserSourceUrls('reference '+source+' and http://127.0.0.1/private, https://foo.local/abc')).toEqual([source]);
  expect(extractUserSourceUrls('https://user:pass@domain.com/video.mp4')).toEqual([]);
 });
 it('exact resolver plus CDN approval, persists real asset, passes fresh revision+ID to next real project Agent',()=>runExample('success'),60000);
 it('native CDN denial means no download, no asset, no project handoff',()=>runExample('denied'),60000);
 it('invented model URL never receives consent or network; no handoff',()=>runExample('invented'),60000);
});
