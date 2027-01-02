import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {it,expect} from 'vitest';
import {ProjectStore} from '../src/main/state';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {MCPServer} from '../src/main/mcp/server';
import {SpecialistWorkbench} from '../src/main/magic/specialists/workbench';
import {WorkMemoryRuntime} from '../src/main/magic/workMemoryRuntime';
import type {ExternalWorkbenchBinding,ExternalWorkbenchRuntime,BoundWorkbenchRequest} from '../src/main/magic/externalWorkbenchRuntime';

it('real director private MCP consultation delegates two separate scoped specialists, applies verified structured proposals, reviews and saves actual project',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'external-specialists-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
 const ws=new ProjectWorkspaceService(path.join(root,'projects')),ref=ws.createProject({name:'External team fixture'}),store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);
 store.mutate(p=>{
  p.assets.push({id:'video-1',path:'/fixture/video.mp4',name:'Approved Video',kind:'video',duration:5,width:1280,height:720,fps:30,hasAudio:false},
  {id:'audio-1',path:'/fixture/voice.wav',name:'Approved Voice',kind:'audio',duration:5,width:0,height:0,fps:0,hasAudio:true},
  {id:'secret',path:'/fixture/private-original.mp4',name:'PRIVATE_SENTINEL',kind:'video',duration:4,width:1920,height:1080,fps:30,hasAudio:false});
  p.clips.push({id:'v1',trackID:p.videoTracks[0].id,kind:'video',assetID:'video-1',start:0,duration:4,sourceStart:0},
  {id:'a1',trackID:p.audioTracks[0].id,kind:'audio',assetID:'audio-1',start:0,duration:4,sourceStart:0,gainDB:0});
 });
 store.saveToFile();
 store.transcripts['video-1']={duration:5,words:[{start:0.5,end:0.8,text:'真实'},{start:0.8,end:1.3,text:'测试'}]};
 store.transcripts['secret']={duration:4,words:[{start:0,end:1,text:'PRIVATE_TRANSCRIPT'}]};
 store.waveforms['audio-1']={peaksPerSecond:2,peaks:[.2,.2,.3,.2,.3,.2,.25,.2,.1,.1]} as any;
 const saved=fs.readFileSync(ref.canonicalProjectPath);
 const mcp=new MCPServer(store), manager=new AgentSessionManager(store,mcp),memory=new WorkMemoryRuntime(store,ws);manager.setWorkMemory(memory);store.onProjectPersisted(()=>memory.reconcileSaved());
 const binding:ExternalWorkbenchBinding={runtimeId:'codex',executableIdentity:'fixture-binary',version:'fixture-version',providerModel:'fixture-model',configGeneration:1,bindingId:'fixture-binding',candidateId:'fixture-candidate',recipientFingerprint:'fixture-account',resumeVerified:true,binaryPath:'/fixture/agent',resolvedLaunchTarget:{binaryPath:'/fixture/agent',argsPrefix:[]}};
 let approvals=0,directorCalls=0,roleCalls=0,concurrent=0,peak=0,deny=false,proposalApplied=false;const tokens=new Set<string>();
 const runtime:ExternalWorkbenchRuntime={
  activeBinding:()=>binding,validateBinding:async b=>b.bindingId===binding.bindingId,mcp,
  runBoundTurn:async(b,req:BoundWorkbenchRequest)=>{
   expect(b).toEqual(binding);expect(req.externalScopeId).toEqual(req.scope.logicalSessionId);expect(req.autoApprove).toBe(false);
   const token=fs.readFileSync(req.mcpDraftCapabilityFile!,'utf8');tokens.add(token);
   let seq=0;const rpc=async(method:string,params?:Record<string,unknown>,overrideToken=token)=>{const res=await fetch('http://127.0.0.1:'+mcp.listeningPort+'/mcp',{method:'POST',headers:{'content-type':'application/json','x-vectrail-draft-token':overrideToken},body:JSON.stringify({jsonrpc:'2.0',id:++seq,method,params})});return await res.json() as any;};
   const verifying=req.verifyScopedMcp!(req.signal);
   expect((await rpc('initialize')).result).toBeTruthy();
   const list=(await rpc('tools/list')).result.tools.map((t:any)=>t.name);expect(await verifying).toBe(true);
   if(req.scope.role==='specialist'){
    roleCalls++;concurrent++;peak=Math.max(peak,concurrent);
    try{
     await new Promise(r=>setTimeout(r,70));
     expect(list).toHaveLength(2);expect(list).not.toContain('add_title');expect(list).not.toContain('consult_specialists');expect(list).toEqual(req.roleAllowedTools);
     expect((await rpc('tools/call',{name:'get_project',arguments:{}},'0'.repeat(64))).error).toBeTruthy();
     const subtitle=list.includes('read_subtitle_facts'),tool=subtitle?'read_subtitle_facts':'read_audio_facts';
     const facts=JSON.parse((await rpc('tools/call',{name:tool,arguments:{}})).result.content[0].text);
     const bytes=JSON.stringify(facts);expect(bytes).not.toContain('/fixture/');expect(bytes).not.toContain('PRIVATE');
     const ops=subtitle?[{segmentId:facts.segments[0].id,start:facts.segments[0].start,end:facts.segments[0].end,text:facts.segments[0].text}]:[{clipId:facts.clips[0].clipId,gainDb:roleCalls>2?3:2}];
     const result=await rpc('tools/call',{name:subtitle?'propose_subtitle_plan':'propose_audio_plan',arguments:{summary:subtitle?'Caption actual transcript':'Gain scoped audio',operations:ops}});expect(result.result.isError).toBeFalsy();
     req.callbacks.onResolvedModel?.(binding.providerModel);return {ok:true,summary:'Validated proposal only.',resolvedModel:binding.providerModel,externalSessionId:'fixture-'+tool};
    }finally{concurrent--;}
   }
   directorCalls++;expect(list).toContain('consult_specialists');expect(list).not.toContain('propose_audio_plan');
   const r=await rpc('tools/call',{name:'consult_specialists',arguments:{roles:['subtitle','audio'],clip_ids:['v1','a1'],asset_ids:['video-1','audio-1'],brief:'Add accurate captions and modest gain'}});
   expect(r.result.isError).toBeFalsy();const proposal=JSON.parse(r.result.content[0].text);
   if(deny){expect(proposal.status).toBe('not-authorized');return {ok:true,summary:'Consultation denied; no changes.',resolvedModel:binding.providerModel};}
   expect(proposal.status).toBe('proposed-only');expect(proposal.attempts).toHaveLength(2);expect(proposal.attempts.every((a:any)=>a.status==='proposed'&&a.artifact)).toBe(true);
   const sub=proposal.attempts.find((a:any)=>a.role==='subtitle').artifact.operations[0],audio=proposal.attempts.find((a:any)=>a.role==='audio').artifact.operations[0];
   expect((await rpc('tools/call',{name:'add_title',arguments:{text:sub.text,start:sub.start,duration:sub.end-sub.start,track:'V2'}})).result.isError).toBeFalsy();
   expect((await rpc('tools/call',{name:'set_audio',arguments:{clip_id:audio.clipId,gain_db:audio.gainDb}})).result.isError).toBeFalsy();
   proposalApplied=true;req.callbacks.onExternalSessionId('fixture-director');req.callbacks.onResolvedModel?.(binding.providerModel);
   return {ok:true,summary:'Actual local draft from proposals.',resolvedModel:binding.providerModel,externalSessionId:'fixture-director'};
  }
 };
 manager.setExternalRuntime(runtime);
 const team=new SpecialistWorkbench(store,ws,manager,{isIdle:()=>!manager.hasWorkspaceLock(),acquire:()=>()=>{},approve:async()=>{approvals++;return !deny;}},path.join(root,'team'),runtime);
 manager.setSpecialistConsultation(async(session,args,signal,current,inherited)=>{
  expect(inherited).toBe(false);
  const target=ws.resolveProject(ref.workspaceId);
  const result=await team.consult({workspaceId:target.workspaceId,revision:target.revision,model:binding.providerModel,directorSessionId:session.id,roles:args.roles as any,clipIds:args.clip_ids as string[],assetIds:args.asset_ids as string[],visualBrief:String(args.brief),maxParallel:2,maxTasks:2},{providerId:binding.runtimeId,model:binding.providerModel,revision:binding.configGeneration},signal,current,inherited);
  return [{type:'text',text:JSON.stringify(result)}];
 });
 try{
  mcp.start(0);for(let i=0;i<100&&!mcp.listeningPort;i++)await new Promise(r=>setTimeout(r,20));expect(mcp.listeningPort).toBeTruthy();
  const session=manager.createSession('codex','fixture-model');
  const turn=await manager.sendTurn({sessionId:session.id,provider:'codex',prompt:'Use subtitle and audio specialists for the selected clips.',selectedClipIds:['v1','a1'],reviewBeforeCommit:true,autoApprove:false},false,undefined,true);
  expect(turn.draft.status,JSON.stringify(turn.items)).toBe('previewing');expect(proposalApplied).toBe(true);expect(roleCalls).toBe(2);expect(peak).toBe(2);expect(approvals).toBe(1);expect(tokens.size).toBe(3);
  expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);expect(store.project.clips).toHaveLength(2);
  expect(manager.commitAndSaveDraft(session.id)).toMatchObject({ok:true,saved:true});expect(store.isDirty).toBe(false);
  const actual=JSON.parse(fs.readFileSync(ref.canonicalProjectPath,'utf8'));expect(actual.clips.some((c:any)=>c.kind==='text'&&c.text.string.includes('真实'))).toBe(true);expect(actual.clips.find((c:any)=>c.id==='a1').gainDB).toBe(2);
  expect(team.list(ref.workspaceId)[0]).toMatchObject({runtime:'external',status:'proposed-only'});
  const ledger=memory.get({kind:'project',workspaceId:ref.workspaceId});expect(ledger.tasks.some(t=>t.status==='completed'&&t.receipt?.kind==='artifact')).toBe(true);
  const beforeDeny=fs.readFileSync(ref.canonicalProjectPath);deny=true;
  const denied=await manager.sendTurn({sessionId:session.id,provider:'codex',prompt:'Consult specialists again.',selectedClipIds:['v1','a1'],reviewBeforeCommit:true,autoApprove:false});
  expect(denied.draft.status).not.toBe('previewing');expect(roleCalls).toBe(2);expect(approvals).toBe(2);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(beforeDeny);
  const afterConsult=fs.readFileSync(ref.canonicalProjectPath);deny=false;
  const target=ws.resolveProject(ref.workspaceId),group=await team.start({workspaceId:target.workspaceId,revision:target.revision,model:binding.providerModel,directorSessionId:session.id,roles:['subtitle','audio'],clipIds:['v1','a1'],assetIds:['video-1','audio-1'],visualBrief:'Confirm the actual subtitle and audio mix',maxParallel:2,maxTasks:2});
  expect(group?.status,JSON.stringify(group)).toBe('review');expect(group?.plan?.operations).toHaveLength(2);expect(team.getPreview(group!.groupId)?.clips.length).toBeGreaterThan(store.project.clips.length);
  expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(afterConsult);
  const committed=team.review(group!.groupId,group!.plan!.planId,group!.revision,'commit');expect(committed.status).toBe('committed');expect(committed.savedRevision).toEqual(ws.resolveProject(ref.workspaceId).revision);expect(JSON.parse(fs.readFileSync(ref.canonicalProjectPath,'utf8')).clips.find((c:any)=>c.id==='a1').gainDB).toBe(3);
  console.log('EXTERNAL_SPECIALIST_PROOF',JSON.stringify({directorCalls,roleCalls,peak,approvals,distinctPrivateTokens:tokens.size,actualDirectorDraft:true,verifiedDirectorDisk:true,manualDirectorPrepare:true,manualVerifiedDisk:true,workMemoryReceipt:true,deniedConsultNoCall:true,realModelCalls:0}));
 }finally{mcp.stop();store.dispose();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
},25000);
