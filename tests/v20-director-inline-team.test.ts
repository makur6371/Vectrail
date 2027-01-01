import {enableFullPiNativeQa,clearFullPiNativeQa} from './fullPiNativeQaFixture';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {it,expect} from 'vitest';
import {ProjectStore} from '../src/main/state';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {SpecialistWorkbench} from '../src/main/magic/specialists/workbench';
import type {SpecialistRole} from '../src/main/magic/specialists/roles';
import {saveCloudAiConfig} from '../src/main/settings';
import {providerModelOptionId} from '../src/shared/providerProfiles';
const png='iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGP8KqnLQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYAEuYBa4e863oAAAAASUVORK5CYII=';
const wait=async(f:()=>boolean)=>{const end=Date.now()+15000;while(!f()){if(Date.now()>end)throw Error('Expected inline approval did not arrive');await new Promise(r=>setTimeout(r,20));}};
it('ordinary complete Pi SDK director chat invokes actual scoped specialist after one-time inline approval, never on decline/stop/hidden/stale grant',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-inline-team-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
 const workspaces=new ProjectWorkspaceService(path.join(root,'projects')),ref=workspaces.createProject({name:'Local team fixture'}),store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);
 const actualPng=path.join(path.dirname(ref.canonicalProjectPath),'Input','fixture.png');fs.writeFileSync(actualPng,Buffer.from(png,'base64'));
 const [asset]=await store.importFiles([actualPng]);expect(asset?.kind).toBe('image');store.mutate(p=>{p.clips.push({id:'existing-title',trackID:p.videoTracks[0].id,kind:'text',start:0,duration:4,text:{string:'Fixture'}} as any);});store.saveToFile();
 const original=fs.readFileSync(ref.canonicalProjectPath),manager=new AgentSessionManager(store);
 let visible=true,scopeLeak=false,specialistCalls=0,directorCalls=0,seq=0,proposalSeen=false;
 const team=new SpecialistWorkbench(store,workspaces,manager,{isIdle:()=>!manager.hasWorkspaceLock(),acquire:()=>()=>{},approve:async(req,_binding,ctx)=>{expect(ctx).toBeDefined();return manager.requestSpecialistApproval(req.directorSessionId!,'素材专项 · fixture model · 1片段 / 1素材 · 最多12请求',ctx!.signal,()=>visible)}},path.join(root,'teams'));
 manager.setSpecialistConsultation(async(session,args,signal,current,inherited)=>{
   const r=workspaces.resolveProject(ref.workspaceId);const result=await team.consult({workspaceId:r.workspaceId,revision:r.revision,model:session.nativeBinding!.model,directorSessionId:session.id,roles:args.roles as SpecialistRole[],clipIds:args.clip_ids as string[],assetIds:args.asset_ids as string[],visualBrief:String(args.brief),maxTasks:1,maxParallel:1},session.nativeBinding!,signal,current,inherited);
   return [{type:'text',text:JSON.stringify(result)}];
 });
 const srv=http.createServer(async(req,res)=>{let raw='';for await(const b of req)raw+=String(b);const p=JSON.parse(raw),names=(p.tools??[]).map((t:any)=>t.function.name),last=p.messages.at(-1),joined=JSON.stringify(p.messages);
   expect(req.headers.authorization).toBe('Bearer fake-local-team');res.writeHead(200,{'Content-Type':'text/event-stream'});
   const packet=(delta:unknown,finish_reason:string|null=null)=>res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:p.model,choices:[{index:0,delta,finish_reason}]})+'\n\n');
   const tool=(name:string,args:object)=>{packet({role:'assistant',tool_calls:[{index:0,id:'c'+(++seq),type:'function',function:{name,arguments:JSON.stringify(args)}}]});packet({},'tool_calls');res.end('data: [DONE]\n\n');};
   const answer=(content:string)=>{packet({role:'assistant',content});packet({},'stop');res.end('data: [DONE]\n\n');};
   if(names.includes('read_material_facts')){specialistCalls++;scopeLeak||=joined.includes(actualPng)||names.includes('add_clip');if(last.role!=='tool')return tool('read_material_facts',{});const facts=JSON.parse(last.content);expect(facts.assets[0].assetId).toBe(asset.id);return tool('propose_material_plan',{summary:'Place verified real PNG',operations:[{assetId:asset.id,start:1,end:2,sourceStart:0}]});}
   directorCalls++;
   if(last.role==='tool'&&joined.includes('proposed-only')){proposalSeen=true;if(!joined.includes('"name":"add_clip"'))return tool('add_clip',{asset_id:asset.id,start:1,duration:1,track:'V1',source_start:0});return answer('Actual draft prepared.');}
   if(last.role==='tool')return answer('No specialist work ran.');
   return tool('consult_specialists',{roles:['material'],clip_ids:['existing-title'],asset_ids:[asset.id],brief:'Use actual selected material'});
 });
 await new Promise<void>(r=>srv.listen(0,'127.0.0.1',r));
 try{
  saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(srv.address() as any).port+'/v1',model:'mock-model',apiKey:'fake-local-team'});enableFullPiNativeQa();
  const send=(sid:string)=>manager.sendTurn({sessionId:sid,provider:'cloud',prompt:'帮我优化画面，可派素材专项',selectedClipIds:['existing-title'],reviewBeforeCommit:true});
  const approval=(sid:string)=>manager.getSession(sid)?.items.find(x=>x.kind==='approval'&&x.approval.status==='pending');
  for(const mode of ['decline','stop','hidden','approve'] as const){
    const s=manager.createSession('cloud','mock-model'),run=send(s.id);await wait(()=>manager.getSession(s.id)?.status==='waiting_approval');
    const item=approval(s.id);expect(item?.kind).toBe('approval');if(item?.kind!=='approval')throw Error('No pending approval card');
    const id=item.approval.requestId;expect(item.approval.scope).toBe('specialist-consultation');expect(manager.hasWorkspaceLock()).toBe(true);expect(specialistCalls).toBe(0);
    const waiting=manager.getSession(s.id)!,binding=waiting.nativeBinding!;
    expect(()=>manager.rebindNativeSession({sessionId:s.id,modelSelection:providerModelOptionId(binding.providerId,binding.model),expectedProviderRevision:binding.revision,expectedBindingVersion:waiting.nativeBindingVersion??0,expectedUpdatedAt:waiting.updatedAt,expectedProjectKey:waiting.projectKey})).toThrow(/finish or discard/i);
    expect(manager.resolveApproval(s.id,'wrong', 'approved')).toBe(false);expect(manager.resolveApproval('wrong',id,'approved')).toBe(false);expect(manager.resolveApproval(s.id,id,'approved_session')).toBe(false);
    if(mode==='stop')expect(manager.cancelActiveRun(s.id)).toBe(true);
    else{visible=mode!=='hidden';expect(manager.resolveApproval(s.id,id,mode==='decline'?'declined':'approved')).toBe(true);}
    const out=await run;visible=true;expect(manager.resolveApproval(s.id,id,'approved')).toBe(false);
    expect(out.items.some(x=>x.kind==='approval'&&x.approval.requestId===id&&x.approval.status===(mode==='approve'?'approved':'declined'))).toBe(true);
    if(mode!=='approve'){expect(specialistCalls).toBe(0);expect(team.list(ref.workspaceId)).toHaveLength(0);expect(store.isDirty).toBe(false);expect(manager.hasWorkspaceLock()).toBe(false);}
    else{expect(specialistCalls).toBe(2);expect(scopeLeak).toBe(false);expect(proposalSeen).toBe(true);expect(team.list(ref.workspaceId)[0]).toMatchObject({origin:'director-consult',request:{directorSessionId:s.id},status:'proposed-only'});expect(out.draft.status).toBe('previewing');expect(store.project.clips).toHaveLength(1);expect(manager.getWorkbenchDraftPreview(s.id)?.clips.some(c=>c.assetID===asset.id)).toBe(true);manager.discardDraft(s.id);}
    expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(original);
  }
  expect(directorCalls).toBeGreaterThan(4);
 }finally{store.dispose();srv.closeAllConnections();await new Promise<void>(r=>srv.close(()=>r()));clearFullPiNativeQa();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
},90000);
