import {enableFullPiNativeQa,clearFullPiNativeQa} from './fullPiNativeQaFixture';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import http from 'node:http';
import {it,expect} from 'vitest';
import {ProjectStore} from '../src/main/state';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {saveCloudAiConfig} from '../src/main/settings';
import {verifiedPartialDraft} from '../src/main/magic/partialDraft';
import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';
import {WorkbenchPermissionGate} from '../src/main/magic/supervisor/permissionGate';
import {WorkMemoryRuntime} from '../src/main/magic/workMemoryRuntime';
import {providerModelOptionId} from '../src/shared/providerProfiles';
import {callMCPTool} from '../src/main/mcp/tools';
import {configuredFullPiDirectorScope} from '../src/main/magic/fullPiSession';

const png='iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGP8KqnLQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYAEuYBa4e863oAAAAASUVORK5CYII=';
it('actual native deadline preserves only verified append-only partial preview, invalid and user-cancelled changes are not recovered or committed',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-pip-safe-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');enableFullPiNativeQa();
 const workspace=new ProjectWorkspaceService(path.join(root,'projects')),ref=workspace.createProject({name:'Synthetic PiP safety fixture'}),store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);
 const fp=path.join(root,'fixture.png');fs.writeFileSync(fp,Buffer.from(png,'base64'));const [asset]=await store.importFiles([fp]);expect(asset.kind).toBe('image');
 store.mutate(p=>{const trackID=p.videoTracks[0].id;p.videoTracks.push({id:'brand-layer',kind:'video'});
  for(let i=0;i<7;i++)p.clips.push({id:'original-'+i,trackID,kind:'solid',start:i<4?i:i+4,duration:1,color:{r:.05,g:.05,b:.05,a:1}});
  p.clips.push({id:'brand-hook',trackID:'brand-layer',kind:'text',start:4,duration:3.5,text:{string:'SYNTHETIC BRAND',fontName:'Inter',bold:true,size:100,color:{r:1,g:1,b:1,a:1},x:.5,y:.5}});
 });store.saveToFile();
 const original=structuredClone(store.project),saved=fs.readFileSync(ref.canonicalProjectPath),args={asset_id:asset.id,layout:'corner_br',scale:.18,start:4,duration:3.5,track:'V2',crop_aspect:'source'};

 const debugging=store.createDraftClone();await callMCPTool('place_pip',args,debugging,'Synthetic QA');expect(verifiedPartialDraft(original,debugging.project)).toBe(true);debugging.dispose();
 let phase:'safe'|'delete'|'cancel'='safe',calls=0,step=0,waiting=false;
 const server=http.createServer(async(req,res)=>{
  let raw='';for await(const c of req)raw+=c;const body=JSON.parse(raw);calls++;
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const packet=(delta:any,reason:string|null=null)=>res.write('data: '+JSON.stringify({id:'qa',object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason:reason}]})+'\n\n');
  if(step++===0){const name=phase==='delete'?'delete_clips':'place_pip',params=phase==='delete'?{clip_ids:['brand-hook']}:args;packet({role:'assistant',tool_calls:[{index:0,id:'t'+calls,type:'function',function:{name,arguments:JSON.stringify(params)}}]});packet({},'tool_calls');res.end('data: [DONE]\n\n');return;}
  waiting=true;res.flushHeaders(); // Real provider stalls after completed editor tool.
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 try{
  saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as any).port+'/v1',apiKey:'fake-local-deadline-fixture',model:'mock-model'});
  const manager=new AgentSessionManager(store,undefined,undefined,{initialMs:7000,maximumMs:10000,progressExtensionMs:2200});
  const session=manager.createSession('cloud','mock-model');
  const turn=()=>({sessionId:session.id,provider:'cloud' as const,prompt:'保留所有原8clips，标语不动，不遮挡，右下角追加小精灵。',selectedClipIds:[],reviewBeforeCommit:false});
  const run=()=>{step=0;waiting=false;const input=turn();return manager.sendTurn(input,false,undefined,false,input.prompt,'direct-user-turn');};
  const safe=await run();expect(safe.draft,JSON.stringify(safe.items)).toMatchObject({status:'previewing',partial:true});expect(manager.getWorkbenchDraftPreview(session.id)?.clips).toHaveLength(9);
  expect(calls).toBe(2);expect(store.project).toEqual(original);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);
  const reopened=new AgentSessionManager(store);
  const prior=reopened.getSession(session.id)!;expect(prior.draft.status).toBe('discarded');expect(prior.draft.partialRecovery).toBeTruthy();
  expect(reopened.getWorkbenchDraftPreview(session.id)).toBeUndefined();expect(calls).toBe(2);
  const imageBytes=fs.readFileSync(asset.path);fs.appendFileSync(asset.path,Buffer.from('fixture changed'));expect(reopened.restorePartialDraft(session.id).ok).toBe(false);fs.writeFileSync(asset.path,imageBytes);
  expect(reopened.restorePartialDraft(session.id).ok).toBe(true);expect(reopened.getWorkbenchDraftPreview(session.id)?.clips).toHaveLength(9);expect(calls).toBe(2);
  fs.appendFileSync(asset.path,Buffer.from('fixture changed again'));expect(reopened.commitDraft(session.id).ok).toBe(false);fs.writeFileSync(asset.path,imageBytes);expect(reopened.restorePartialDraft(session.id).ok).toBe(true);expect(reopened.discardDraft(session.id).ok).toBe(true);expect(reopened.getSession(session.id)?.draft.partialRecovery).toBeUndefined();
  expect(store.project).toEqual(original);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);
  // The first manager represents the stopped process; drop its memory for subsequent cases.
  manager.discardDraft(session.id);
  const priorScope=configuredFullPiDirectorScope(ref.workspaceId+'|'+session.id,session.nativeBinding!)!,priorDir=path.join(priorScope.root,priorScope.id),oldMarker=path.join(priorDir,'run-intent.json'),markerBytes=fs.readFileSync(oldMarker);
  const priorFiles=fs.readdirSync(priorDir,{recursive:true}).map(String).filter(f=>fs.lstatSync(path.join(priorDir,f)).isFile()).map(f=>({f,bytes:fs.readFileSync(path.join(priorDir,f))}));
  // A call without a fresh trusted user/approval provenance must not start an
  // SDK scope or replay the old provider request.
  await expect(manager.sendTurn(turn())).rejects.toThrow(/不.*自动重试/);expect(calls).toBe(2);expect(fs.readFileSync(oldMarker)).toEqual(markerBytes);expect(manager.getSession(session.id)?.nativeRecoveryEpoch??0).toBe(0);
  const nextScope=configuredFullPiDirectorScope(ref.workspaceId+'|'+session.id,session.nativeBinding!,0,1)!,nextDir=path.join(nextScope.root,nextScope.id);expect(nextScope.id).not.toBe(priorScope.id);
  fs.mkdirSync(nextDir);await expect(run()).rejects.toThrow(/already exists/);expect(calls).toBe(2);expect(manager.getSession(session.id)?.nativeRecoveryEpoch??0).toBe(0);expect(fs.readFileSync(oldMarker)).toEqual(markerBytes);fs.rmdirSync(nextDir);
  phase='delete';const invalid=await run();expect(invalid.status).toBe('error');expect(invalid.nativeRecoveryEpoch).toBe(1);expect(invalid.id).toBe(session.id);expect(manager.getWorkbenchDraftPreview(session.id)).toBeUndefined();expect(calls).toBe(4);
  expect(fs.existsSync(nextDir)).toBe(true);for(const f of priorFiles)expect(fs.readFileSync(path.join(priorDir,f.f))).toEqual(f.bytes);
  phase='cancel';const pending=run();for(let i=0;i<200&&!waiting;i++)await new Promise(r=>setTimeout(r,50));expect(waiting).toBe(true);manager.cancelActiveRun(session.id);const stopped=await pending;expect(stopped.items.at(-1)?.kind).toBe('cancelled');expect(manager.getWorkbenchDraftPreview(session.id)).toBeUndefined();expect(calls).toBe(6);
  expect(store.project).toEqual(original);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);
  // Same real editor/provider result through the trusted manual Home dispatch and persistent task/notice ledger.
  phase='safe';step=0;const mgr=new AgentSessionManager(store,undefined,undefined,{initialMs:7000,maximumMs:10000,progressExtensionMs:2200}),memory=new WorkMemoryRuntime(store,workspace);mgr.setWorkMemory(memory);
  let held=false,approvals=0;const host={isIdle:()=>!held&&!mgr.hasWorkspaceLock()&&!store.isDirty,prepareForSession:()=>{},acquire:()=>{held=true;return {assertCurrent:()=>{if(!held||store.isDirty)throw Error('stale');},release:()=>{held=false;}};}};
  const homeDir=path.join(root,'home'),wb=new SupervisorWorkbench(workspace,mgr,host,homeDir,undefined,memory);
  const home=wb.createHomeSession('mock-model');
  const gate=new WorkbenchPermissionGate({getHome:id=>wb.getHomeSession(id),assertBinding:()=>{},resolveWorkspace:id=>workspace.resolveProject(id),isIdle:()=>host.isIdle()&&!wb.isBusy(),approve:async()=>{approvals++;return true},run:i=>wb.run(i)});
  const result=await gate.submit({sessionId:home.id,prompt:'保留所有原8clips，标语不动，不遮挡，右下角追加小精灵。',mode:'handoff',selectedWorkspaceId:ref.workspaceId,expectedRevision:workspace.resolveProject(ref.workspaceId).revision,modelSelection:providerModelOptionId(home.binding.providerId,home.binding.model)});
  expect(result.state,JSON.stringify(result)).toBe('review');expect(result.partial).toBe(true);expect(result.summary).toContain('尚未完整交付');expect(approvals).toBe(1);expect(calls).toBe(8);
  expect(wb.getTaskStatuses(home.id,result.taskId!)[0]).toMatchObject({status:'review',partial:true});expect(wb.getHomeSession(home.id)?.notices?.some(n=>n.kind==='partial-review')).toBe(true);
  expect(wb.getDraftPreview(result.taskId!)?.clips).toHaveLength(9);wb.review(result.taskId!,'discard');expect(wb.getTaskStatuses(home.id,result.taskId!)[0]).toMatchObject({status:'discarded',partial:true});
  expect(store.project).toEqual(original);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);
  step=0;
  store.onProjectPersisted(()=>{memory.reconcileSaved();wb.publishSavedNotices(ref.workspaceId);});
  const again=await gate.submit({sessionId:home.id,prompt:'保留所有原8clips，标语不动，不遮挡，右下角追加小精灵。',mode:'handoff',selectedWorkspaceId:ref.workspaceId,expectedRevision:workspace.resolveProject(ref.workspaceId).revision,modelSelection:providerModelOptionId(home.binding.providerId,home.binding.model)});
  expect(again.state).toBe('review');expect(again.partial).toBe(true);expect(calls).toBe(10);wb.review(again.taskId!,'commit');
  expect(wb.getTaskStatuses(home.id,again.taskId!)[0]).toMatchObject({status:'committed-unsaved',partial:true});expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);
  store.saveToFile();expect(wb.getTaskStatuses(home.id,again.taskId!)[0]).toMatchObject({status:'saved',partial:true});expect(wb.getHomeSession(home.id)?.notices?.some(n=>n.kind==='partial-saved')).toBe(true);expect(store.project.clips).toHaveLength(9);expect(calls).toBe(10);
 }finally{store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));clearFullPiNativeQa();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
},90000);
