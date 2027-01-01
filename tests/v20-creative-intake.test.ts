import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';import {execFileSync} from 'node:child_process';
import {describe,it,expect} from 'vitest';
import {ProjectStore} from '../src/main/state';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {SupervisorWorkbench,type WorkbenchEvent} from '../src/main/magic/supervisor/workbench';
import {WorkbenchPermissionGate,type WorkbenchApprovalCard} from '../src/main/magic/supervisor/permissionGate';
import {determineCreativeTarget} from '../src/main/magic/supervisor/creativeIntake';
import {ComposerInbox,composerScopeKey} from '../src/main/magic/composerInbox';
import {saveCloudAiConfig,setFullPiSdkEnabled} from '../src/main/settings';
import {bindNativeProvider} from '../src/main/providerProfiles';
import {providerModelOptionId} from '../src/shared/providerProfiles';
import {nativeAgentRuntime} from '../src/main/magic/nativeAgent';
import {setFullPiWorkerForTest} from '../src/main/magic/fullPiSession';
import type {ProjectWorkspaceRef} from '../src/shared/projectWorkspace';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP47yUDAAOxAWaGCzHaAAAAAElFTkSuQmCC','base64');
const key=composerScopeKey('home:supervisor');
describe('first creative intake: real local media and director handoff',()=>{
 it('resolves only concrete user-authored project targets, not historical/ambiguous/reference names',()=>{
  const row={id:'12345678-1234-1234-1234-123456789abc',title:'新年欢迎片',revision:'r'},other={...row,id:'12345678-1234-1234-1234-123456789abd'};
  expect(determineCreativeTarget('把这些素材做成一个旅行短片',[row],true)).toEqual({kind:'new',name:'旅行短片'});
  expect(determineCreativeTarget('请在新年欢迎片项目把素材剪成短片',[row],true)).toMatchObject({kind:'existing',workspaceId:row.id});
  for(const prompt of ['之前的项目剪成短片','可以剪辑吗？','允许','把素材发布出去','参考新年欢迎片做成一个视频','在其他项目剪辑','新建项目叫新年欢迎片，制作一个短片'])expect(determineCreativeTarget(prompt,[row],true)).toMatchObject({kind:'clarify'});
  expect(determineCreativeTarget('请在新年欢迎片项目剪辑',[row,other],true)).toMatchObject({kind:'clarify'});
  expect(determineCreativeTarget('查询有哪些项目',[row],false)).toBeUndefined();
 });
 for(const full of [false,true])it((full?'official full SDK':'lightweight bundled worker')+' executes one real selected-media task after approval; no copy/upload/dispatch ambiguity',async()=>{
  const runtime=nativeAgentRuntime()!;expect(runtime).toBeTruthy();if(full)setFullPiWorkerForTest({node:runtime.node,worker:path.resolve('native-agent-full/full-session-worker.mjs')});
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vt-creative-intake-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'cache');
  const workspace=new ProjectWorkspaceService(path.join(tmp,'projects')),store=new ProjectStore(),manager=new AgentSessionManager(store),inbox=new ComposerInbox(path.join(tmp,'inbox'));
  const existing=workspace.createProject({name:'新年欢迎片'}),other=workspace.createProject({name:'另一个项目'}),otherBytes=fs.readFileSync(other.canonicalProjectPath);
  store.openFromFile(other.canonicalProjectPath);
  const original=path.join(tmp,'original.png');fs.writeFileSync(original,png);const clip=path.join(tmp,'original.mp4');execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=color=blue:size=32x32:rate=10','-t','0.5','-c:v','libx264','-threads','1','-pix_fmt','yuv420p',clip]);const videoBytes=fs.readFileSync(clip);
  let wbRef:SupervisorWorkbench|undefined,homeId:string|undefined;let locked=false,approve=true,stale=false,tamper=false,directorCalls=0,seq=0,planningCalls=0,problem:unknown;const approvals:WorkbenchApprovalCard[]=[],events:WorkbenchEvent[]=[],wire:unknown[]=[];
  const host={isIdle:()=>!locked&&!store.isDirty&&!manager.hasWorkspaceLock(),isCurrentWorkspace:(ref:ProjectWorkspaceRef)=>store.filePath===ref.canonicalProjectPath,
    refreshIntakeWorkspace:(ref:ProjectWorkspaceRef)=>{if(store.filePath===ref.canonicalProjectPath)store.openFromFile(ref.canonicalProjectPath);},
    prepareForSession:(ref:ProjectWorkspaceRef)=>{if(!host.isIdle())throw Error('busy');if(store.filePath!==ref.canonicalProjectPath)store.openFromFile(ref.canonicalProjectPath);},acquire:(ref:ProjectWorkspaceRef)=>{if(!host.isIdle()||store.filePath!==ref.canonicalProjectPath)throw Error('wrong project');locked=true;return {assertCurrent:()=>{if(!locked||workspace.resolveProject(ref.workspaceId).revision!==ref.revision)throw Error('changed');},release:()=>{locked=false;}};}};
  const server=http.createServer(async(req,res)=>{try{let raw='';for await(const b of req)raw+=String(b);const data=JSON.parse(raw),names=(data.tools??[]).map((t:any)=>t.function.name),last=data.messages.at(-1);wire.push(data);
    res.writeHead(200,{'Content-Type':'text/event-stream'});const chunk=(delta:unknown,finish:string|null)=>res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason:finish}]})+'\n\n');
    const answer=(text:string)=>{chunk({role:'assistant',content:text},null);chunk({},'stop');res.end('data: [DONE]\n\n');};
    if(names.includes('workspace_list')){planningCalls++;return answer('正常聊天。');}directorCalls++;
    const current=approvals.at(-1)?.creativeIntake;expect(current).toBeTruthy();expect(wbRef!.getLinkedProjectSession(homeId!,current!.workspaceId)?.projectKey).toBe(store.filePath);expect(store.project.assets.map(a=>a.id)).toEqual(expect.arrayContaining(current!.assetIds));expect(names).toContain('add_clip');
    if(last?.role==='tool')return answer('已生成草稿。');
    const assetId=current!.assetIds[0];chunk({role:'assistant',tool_calls:[{index:0,id:'intake_'+(++seq),type:'function',function:{name:'add_clip',arguments:JSON.stringify({asset_id:assetId,start:0,duration:0.4,track:'V1'})}}]},null);chunk({},'tool_calls');res.end('data: [DONE]\n\n');
  }catch(e){problem=e;if(!res.headersSent)res.writeHead(500);res.end();}});
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  try{
   saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',apiKey:'fake-local-test-only',model:'mock-model'});setFullPiSdkEnabled(full);
   const wb=wbRef=new SupervisorWorkbench(workspace,manager,host,path.join(tmp,'home'));wb.onEvent(e=>events.push(e));
   const gate=new WorkbenchPermissionGate({getHome:id=>wb.getHomeSession(id),assertBinding:b=>{bindNativeProvider(undefined,b);},resolveWorkspace:id=>workspace.resolveProject(id),isIdle:()=>host.isIdle()&&!wb.isBusy(),
    approve:async card=>{approvals.push(card);expect(store.filePath).toBe(other.canonicalProjectPath);if(stale){const ref=workspace.resolveProject(card.workspaceId!);workspace.renameProject({workspaceId:ref.workspaceId,expectedRevision:ref.revision,name:'已变更项目'});}if(tamper){const r=workspace.resolveProject(card.workspaceId!),saved=JSON.parse(fs.readFileSync(r.canonicalProjectPath,'utf8'));fs.writeFileSync(saved.assets[0].path,Buffer.from('changed after confirmation'));}return approve;},
    prepareCreativeIntake:(home,prompt,operation,selection,current)=>{if(selection?.scopeKey!==undefined&&selection.scopeKey!==key)throw Error('scope');const entries=selection?inbox.inspectForTurn(key,selection.ids):[];return wb.prepareCreativeIntake(home,prompt,operation,entries,current,()=>{if(selection)inbox.claimForTurn(key,selection.ids);});},intakeWaiting:(id,r)=>wb.intakeWaiting(id,r),abandonCreativeIntake:(id,r)=>wb.abandonCreativeIntake(id,r),run:i=>wb.run(i)});
   const home=wb.createHomeSession('mock-model');homeId=home.id;const selection=providerModelOptionId(home.binding.providerId,home.binding.model),send=(prompt:string,ids:string[])=>gate.submit({sessionId:home.id,mode:'auto',prompt,modelSelection:selection,composerAttachments:{scopeKey:key,ids}});
   const stage=(p:string)=>inbox.stage(key,inbox.readSelectedFile(p));
   const one=stage(original);expect((await send('当前项目怎么剪辑？',[one.id])).retainAttachments).toBe(true);expect(approvals).toHaveLength(0);expect(inbox.inspectForTurn(key,[one.id])).toHaveLength(1);
   approve=false;const denied=await send('把这些素材做成一个旅行短片',[one.id]);expect(denied.state).toBe('cancelled');expect(denied.creativeIntake?.created).toBe(true);const deniedRef=workspace.resolveProject(denied.workspaceId!);expect(deniedRef.displayName).toBe('旅行短片');expect(workspace.list().find(x=>x.workspaceId===deniedRef.workspaceId)?.assetCount).toBe(1);expect(directorCalls).toBe(0);expect(planningCalls).toBe(0);expect(store.filePath).toBe(other.canonicalProjectPath);expect(()=>inbox.inspectForTurn(key,[one.id])).toThrow(/already submitted/);
   approve=true;const still=stage(original),video=stage(clip),notes=inbox.stage(key,{name:'导演参考.md',mime:'text/markdown',bytes:Buffer.from('PRIVATE-SCRIPT-DO-NOT-TRANSMIT')});
   const res=await send('请在新年欢迎片项目把这些素材剪成短片',[still.id,video.id,notes.id]);expect(res.state,JSON.stringify(res)).toBe('review');expect(res.workspaceId).toBe(existing.workspaceId);expect(res.creativeIntake).toMatchObject({created:false,attachmentCount:3,localReferenceCount:1});expect(res.importedAssetIds).toHaveLength(2);expect(approvals).toHaveLength(2);expect(planningCalls).toBe(0);expect(directorCalls).toBeGreaterThan(0);expect(wb.getDraftPreview(res.taskId!)?.clips).toHaveLength(1);expect(store.project.clips).toHaveLength(0);
   const current=workspace.resolveProject(existing.workspaceId);const saved=JSON.parse(fs.readFileSync(current.canonicalProjectPath,'utf8'));expect(saved.assets).toHaveLength(2);expect(saved.clips).toHaveLength(0);expect(fs.readFileSync(path.join(current.rootPath,saved.assets[0].relativePath))).toEqual(png);expect(fs.readFileSync(path.join(current.rootPath,saved.assets[1].relativePath))).toEqual(videoBytes);expect(fs.readFileSync(path.join(current.rootPath,'Input','Attachment-'+notes.id+'.md'),'utf8')).toBe('PRIVATE-SCRIPT-DO-NOT-TRANSMIT');expect(JSON.stringify(wire)).not.toContain('PRIVATE-SCRIPT-DO-NOT-TRANSMIT');expect(JSON.stringify(wire)).not.toContain(png.toString('base64'));
   const same=events.filter(e=>e.operationId===res.creativeIntake!.operationId);expect(same.map(e=>e.phase)).toEqual(expect.arrayContaining(['intake:received','intake:assets-saved','intake:waiting-approval','handoff','review']));expect(wb.getHomeSession(home.id)?.messages.filter(m=>m.role==='user'&&m.content.includes('新年欢迎片')).length).toBe(1);wb.review(res.taskId!,'discard');const beforeLocal=directorCalls;const pendingLocal=stage(original);const local=await send('请在新年欢迎片项目导入这张图片',[pendingLocal.id]);expect(local.state).toBe('complete');expect(local.creativeIntake?.wantsDirector).toBe(false);expect(local.importedAssetIds).toHaveLength(1);expect(store.project.assets).toHaveLength(3);expect(directorCalls).toBe(beforeLocal);expect(approvals).toHaveLength(2);store.openFromFile(other.canonicalProjectPath);
   // Approval-time disk change is not silently retried/dispatched or switched.
   const beforeStale=directorCalls;stale=true;const fresh=stage(original);const staleResult=await send('把这些素材做成一个生日短片',[fresh.id]);expect(staleResult.state).toBe('cancelled');expect(approvals).toHaveLength(3);const afterCalls=directorCalls;expect(afterCalls).toBe(beforeStale);stale=false;const invalid=inbox.stage(key,{name:'坏音频.wav',mime:'audio/wav',bytes:Buffer.from('RIFF0000WAVE')});const malformed=await send('请在另一个项目导入这个素材',[invalid.id]);expect(malformed.state).toBe('failed');expect(malformed.retainAttachments).toBe(true);expect(approvals).toHaveLength(3);expect(directorCalls).toBe(afterCalls);expect(inbox.inspectForTurn(key,[invalid.id])).toHaveLength(1);tamper=true;const modified=stage(original),tampered=await send('把素材做成一个独立短片',[modified.id]);expect(tampered.state).toBe('failed');expect(directorCalls).toBe(afterCalls);expect(approvals).toHaveLength(4);expect(fs.readFileSync(other.canonicalProjectPath)).toEqual(otherBytes);expect(fs.readFileSync(original)).toEqual(png);expect(fs.readFileSync(clip)).toEqual(videoBytes);expect(problem).toBeUndefined();
  }finally{setFullPiSdkEnabled(false);setFullPiWorkerForTest(undefined);store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(tmp,{recursive:true,force:true});}
 },90000);
});
