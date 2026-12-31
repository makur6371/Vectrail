import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {it,expect} from 'vitest';
import {ProjectStore} from '../src/main/state';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {SpecialistWorkbench} from '../src/main/magic/specialists/workbench';
import {setFullPiWorkerForTest} from '../src/main/magic/fullPiSession';
import {nativeAgentRuntime} from '../src/main/magic/nativeAgent';
import {saveCloudAiConfig,setFullPiSdkEnabled} from '../src/main/settings';
import {providerModelOptionId} from '../src/shared/providerProfiles';
import {WorkMemoryRuntime} from '../src/main/magic/workMemoryRuntime';
import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';
import {WorkbenchPermissionGate} from '../src/main/magic/supervisor/permissionGate';
const png='iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGP8KqnLQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYAEuYBa4e863oAAAAASUVORK5CYII=';
it('full SDK supervisor authorizes director, real scoped specialist proposals use actual PNG and director applies only draft; save verified separately',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-team-host-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
 const rt=nativeAgentRuntime()!;setFullPiWorkerForTest({node:rt.node,worker:path.resolve('native-agent-full/full-session-worker.mjs')});
 const workspace=new ProjectWorkspaceService(path.join(root,'projects')),ref=workspace.createProject({name:'Actual media fixture'}),store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);
 const actualPng=path.join(path.dirname(ref.canonicalProjectPath),'Input','fixture.png');fs.writeFileSync(actualPng,Buffer.from(png,'base64'));
 const [asset]=await store.importFiles([actualPng]);expect(asset?.kind).toBe('image');
 store.mutate(p=>{p.clips.push({id:'existing-title',trackID:p.videoTracks[0].id,kind:'text',start:0,duration:4,text:{string:'Synthetic existing title'}} as any);});store.saveToFile();
 const manager=new AgentSessionManager(store),memory=new WorkMemoryRuntime(store,workspace);manager.setWorkMemory(memory);let locked=false,extraApproval=0,modalCount=0;
 const team=new SpecialistWorkbench(store,workspace,manager,{isIdle:()=>!locked&&!manager.hasWorkspaceLock(),acquire:()=>()=>{},approve:async()=>{extraApproval++;return false;}},path.join(root,'team'));
 manager.setSpecialistConsultation(async(session,args,signal,current,inherited)=>{
  const r=workspace.resolveProject(ref.workspaceId);if(extraApproval===0&&specialistCalls===0)expect(inherited).toBe(true);
  const result=await team.consult({workspaceId:r.workspaceId,revision:r.revision,model:session.nativeBinding!.model,directorSessionId:session.id,roles:args.roles as any,clipIds:args.clip_ids as string[],assetIds:args.asset_ids as string[],visualBrief:String(args.brief),maxTasks:2,maxParallel:2},session.nativeBinding!,signal,current,inherited);
  return [{type:'text',text:JSON.stringify(result)}];
 });
 const host={isIdle:()=>!locked&&!store.isDirty&&!manager.hasWorkspaceLock(),prepareForSession:()=>{},acquire:()=>{locked=true;return {assertCurrent:()=>{if(!locked||store.isDirty)throw Error('stale');},release:()=>{locked=false;}};}};
 let homeCalls=0,directorCalls=0,specialistCalls=0,materialEvidence=false,usedProposal=false,scopeLeak=false,seq=0;
 const events:string[]=[];team.onEvent(e=>{if(e.type==='attempt')events.push(e.event.role+':'+e.event.status);});
 const srv=http.createServer(async(req,res)=>{let raw='';for await(const b of req)raw+=String(b);const p=JSON.parse(raw),names=(p.tools??[]).map((t:any)=>t.function.name),last=p.messages.at(-1),joined=JSON.stringify(p.messages);
  res.writeHead(200,{'Content-Type':'text/event-stream'});const packet=(delta:unknown,finish_reason:string|null=null)=>res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:p.model,choices:[{index:0,delta,finish_reason}]})+'\n\n');
  const tool=(name:string,args:object)=>{packet({role:'assistant',tool_calls:[{index:0,id:'c'+(++seq),type:'function',function:{name,arguments:JSON.stringify(args)}}]});packet({},'tool_calls');res.end('data: [DONE]\n\n');};
  const answer=(content:string)=>{packet({role:'assistant',content});packet({},'stop');res.end('data: [DONE]\n\n');};
  if(names.includes('workspace_list')){homeCalls++;if(homeCalls===1)return tool('workspace_list',{});if(homeCalls===2)return tool('workspace_propose_action',{mode:'handoff',workspace_id:ref.workspaceId,project_name:'',plan:'Use real image and consult specialist roles'});return answer('Proposed, not performed');}
  if(names.includes('read_material_facts')){specialistCalls++;scopeLeak||=joined.includes(actualPng)||names.includes('add_clip');if(last.role!=='tool')return tool('read_material_facts',{});if(!joined.includes('propose_material_plan')){const facts=JSON.parse(last.content);materialEvidence=facts.assets[0].assetId===asset.id;return tool('propose_material_plan',{summary:'Place real PNG',operations:[{assetId:asset.id,start:1,end:2,sourceStart:0}]});}return answer('Proposal only');}
  if(names.includes('read_motion_facts')){specialistCalls++;scopeLeak||=joined.includes(actualPng)||names.includes('add_title');if(last.role!=='tool')return tool('read_motion_facts',{});if(!joined.includes('propose_motion_plan')){const facts=JSON.parse(last.content);expect(facts.clips[0]).toMatchObject({clipId:'existing-title',kind:'text',luma:null,motion:null});expect(facts.assets[0]).toMatchObject({assetId:asset.id,width:32,height:24});return tool('propose_motion_plan',{summary:'Actual selected title timing candidate; not rendered',operations:[{resourceId:facts.candidates[0].id,clipId:'existing-title',start:0,end:1}]});}return answer('Proposal only');}
  directorCalls++;
  if(directorCalls===1)return tool('consult_specialists',{roles:['material','motion'],clip_ids:['existing-title'],asset_ids:[asset.id],brief:'Use selected real PNG'});
  if(directorCalls===4)return tool('consult_specialists',{roles:['material','motion'],clip_ids:['existing-title'],asset_ids:[asset.id],brief:'Request separate approval'});
  if(directorCalls===5){expect(joined).toContain('not-authorized');return answer('Specialist authorization declined, no edit');}
  if(directorCalls===2){usedProposal=joined.includes('Place real PNG')&&joined.includes('proposed-only');return tool('add_clip',{asset_id:asset.id,start:1,duration:1,track:'V1',source_start:0});}
  return answer('I have saved the edit to the timeline (intentionally false model prose)');
 });
 await new Promise<void>(r=>srv.listen(0,'127.0.0.1',r));
 try{
  saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(srv.address() as any).port+'/v1',model:'mock-model',apiKey:'fake-local-team'});setFullPiSdkEnabled(true);
  const wb=new SupervisorWorkbench(workspace,manager,host,path.join(root,'workbench'),undefined,memory);store.onProjectPersisted(()=>{memory.reconcileSaved();wb.publishSavedNotices(ref.workspaceId);});
  const home=wb.createHomeSession('mock-model');
  const gate=new WorkbenchPermissionGate({getHome:id=>wb.getHomeSession(id),assertBinding:()=>{},resolveWorkspace:id=>workspace.resolveProject(id),isIdle:()=>host.isIdle()&&!wb.isBusy(),approve:async()=>{modalCount++;return true},run:i=>wb.run(i)});
  const result=await gate.submit({sessionId:home.id,prompt:'请为这个项目用真实图片，请专项协作',mode:'auto',modelSelection:providerModelOptionId(home.binding.providerId,home.binding.model)});
  expect(result.state,JSON.stringify(result)).toBe('review');expect(modalCount).toBe(1);expect(extraApproval).toBe(0);expect(specialistCalls).toBe(6);expect(homeCalls).toBe(3);expect(directorCalls).toBe(3);expect(materialEvidence&&usedProposal).toBe(true);expect(scopeLeak).toBe(false);
  expect(events).toContain('material:proposed');expect(events).toContain('motion:proposed');expect(team.list(ref.workspaceId)).toHaveLength(1);expect(team.list(ref.workspaceId)[0].status).toBe('proposed-only');expect(team.list(ref.workspaceId)[0].attempts.find(a=>a.role==='motion')?.artifact?.operations).toHaveLength(1);
  expect(store.project.clips).toHaveLength(1);expect(wb.getDraftPreview(result.taskId!)?.clips.some(c=>c.assetID===asset.id)).toBe(true);
  expect(manager.getSession(result.projectSessionId!)?.items.filter(x=>x.kind==='assistant').at(-1)?.text).toContain('尚未应用正式时间线或保存');
  wb.review(result.taskId!,'commit');expect(wb.getTaskStatuses(home.id,result.taskId!)[0]?.status).toBe('committed-unsaved');store.saveToFile();expect(wb.getTaskStatuses(home.id,result.taskId!)[0]?.status).toBe('saved');expect(wb.getHomeSession(home.id)?.notices?.filter(n=>n.kind==='saved')).toHaveLength(1);
  expect(wb.getHomeSession(home.id)?.messages.at(-1)?.content).toContain('尚未确认保存');
  expect(fs.readdirSync(path.join(root,'cache','FullPiSessions')).filter(x=>x.startsWith('specialist-'))).toHaveLength(2);
  const original=fs.readFileSync(ref.canonicalProjectPath);const denied=await manager.sendTurn({sessionId:result.projectSessionId!,provider:'cloud',prompt:'Ask for separate specialist approval',selectedClipIds:[],reviewBeforeCommit:true,autoApprove:false});expect(denied.status).toBe('idle');expect(extraApproval).toBe(1);expect(specialistCalls).toBe(6);expect(team.list(ref.workspaceId)).toHaveLength(1);expect(store.isDirty).toBe(false);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(original);
 }finally{setFullPiWorkerForTest(undefined);store.dispose();srv.closeAllConnections();await new Promise<void>(r=>srv.close(()=>r()));if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
},90000);
