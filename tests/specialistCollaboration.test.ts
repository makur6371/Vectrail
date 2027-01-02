import {enableFullPiNativeQa,clearFullPiNativeQa} from './fullPiNativeQaFixture';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {describe,it,expect} from 'vitest';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {saveCloudAiConfig} from '../src/main/settings';
import {bindNativeProvider} from '../src/main/providerProfiles';
import {captureSpecialistSnapshot,projectSignature,roleContext,type SpecialistRole} from '../src/main/magic/specialists/roles';
import {SpecialistCoordinator,type UserGroupGrant} from '../src/main/magic/specialists/coordinator';
import {SpecialistDirector} from '../src/main/magic/specialists/director';
import {SpecialistWorkbench,type SpecialistRequest} from '../src/main/magic/specialists/workbench';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {WorkMemoryRuntime} from '../src/main/magic/workMemoryRuntime';
import {validateArtifact,findConflicts} from '../src/main/magic/specialists/plans';

function scene(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'v-specialists-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');enableFullPiNativeQa();
 const workspaces=new ProjectWorkspaceService(path.join(root,'projects')),ref=workspaces.createProject({name:'Team fixture'});
 const store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);
 store.mutate(p=>{
  p.assets.push({id:'video-1',path:'/private/path/reference.mp4',name:'Approved Video',kind:'video',duration:5,width:1280,height:720,fps:30,hasAudio:false},
  {id:'audio-1',path:'/private/path/speech.wav',name:'Approved Voice',kind:'audio',duration:5,width:0,height:0,fps:0,hasAudio:true},
  {id:'secret-asset',path:'/private/private-original.mp4',name:'PRIVATE_DO_NOT_LEAK',kind:'video',duration:4,width:1920,height:1080,fps:30,hasAudio:false});
  p.clips.push({id:'v1',trackID:p.videoTracks[0].id,kind:'video',assetID:'video-1',start:0,duration:4,sourceStart:0},
  {id:'a1',trackID:p.audioTracks[0].id,kind:'audio',assetID:'audio-1',start:0,duration:4,sourceStart:0,gainDB:0});
 });
 store.saveToFile();
 store.transcripts['video-1']={duration:5,words:[{start:0.5,end:0.8,text:'真实'},{start:0.8,end:1.3,text:'测试'}]};
 store.transcripts['secret-asset']={duration:4,words:[{start:0,end:1,text:'SECRET_TRANSCRIPT'}]};
 store.waveforms['audio-1']={peaksPerSecond:2,peaks:[.2,.2,.3,.2,.3,.2,.25,.2,.1,.1]} as any;
 store.clipAnalyses['video-1']={duration:5,samples:[{time:1,luma:.4,sharpness:.5,motion:.2,color:.3,faces:0}]};
 const revision=()=>workspaces.resolveProject(ref.workspaceId).revision;
 const snapshot=captureSpecialistSnapshot(store,{workspaceId:ref.workspaceId,revision:revision(),clipIds:['v1','a1'],assetIds:['video-1','audio-1'],visualBrief:'Dark grid tech style'});
 const current=()=>revision()===snapshot.revision&&projectSignature(store)===snapshot.projectSignature;
 function close(){store.dispose();clearFullPiNativeQa();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true,maxRetries:4});}
 return {store,snapshot,current,revision,close,root,workspaces,ref};
}
function chunk(res:http.ServerResponse,delta:unknown,finish:string|null=null){
 res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason:finish}]})+'\n\n');
}
let seq=0;
function tool(res:http.ServerResponse,name:string,args:object){chunk(res,{role:'assistant',tool_calls:[{index:0,id:'c'+(++seq),type:'function',function:{name,arguments:JSON.stringify(args)}}]});chunk(res,{},'tool_calls');res.end('data: [DONE]\n\n');}
function answer(res:http.ServerResponse){chunk(res,{role:'assistant',content:'Proposed; no timeline was changed.'});chunk(res,{},'stop');res.end('data: [DONE]\n\n');}
async function serverFor(handler:(body:any,res:http.ServerResponse)=>void){
 const server=http.createServer(async(req,res)=>{let raw='';for await(const b of req)raw+=String(b);
  if(req.method!=='POST'||req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
  res.writeHead(200,{'Content-Type':'text/event-stream'});handler(JSON.parse(raw),res);
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',apiKey:'fake-local-specialists',model:'mock-model'});
 return {binding:bindNativeProvider('mock-model'),close:async()=>{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}};
}
const approval=(binding:UserGroupGrant['binding'],roles:SpecialistRole[],id='user-click-1',maxParallel=2):UserGroupGrant=>({binding,roles,maxParallel,maxTasks:roles.length,approvalId:id});

describe('Role-scoped specialist collaboration with actual complete official Pi SDK worker and synthetic local SSE',()=>{
 it('separate role contexts, two real worker requests overlap, actual director draft only commits after review',async()=>{
  const f=scene(),held:Array<()=>void>=[];
  let openRequests=0,peak=0,seenContexts=0,leak=false,skillsCorrect=true;
  const local=await serverFor((body,res)=>{
   const names=(body.tools??[]).map((t:any)=>t.function.name),role:SpecialistRole=names.includes('read_subtitle_facts')?'subtitle':'audio';
   const serialized=JSON.stringify(body);
   leak||=['PRIVATE_DO_NOT_LEAK','SECRET_TRANSCRIPT','/private/path/'].some(s=>serialized.includes(s));
   skillsCorrect&&=serialized.includes(role==='subtitle'?'字幕编排':'声音处理')&&names.length===2&&!names.includes('add_title')&&!names.includes('set_audio');
   const last=body.messages.at(-1);
   if(last.role!=='tool'){
    openRequests++;peak=Math.max(peak,openRequests);
    held.push(()=>{openRequests--;tool(res,role==='subtitle'?'read_subtitle_facts':'read_audio_facts',{});});
    if(held.length===2){for(const done of held.splice(0))done();}
   }else if(body.messages.filter((m:any)=>m.role==='tool').length===1){
    const facts=JSON.parse(last.content);seenContexts++;
    if(role==='subtitle'){leak||='clips'in facts||'assets'in facts||'brief'in facts;tool(res,'propose_subtitle_plan',{summary:'Accurate caption',operations:[{segmentId:facts.segments[0].id,start:facts.segments[0].start,end:facts.segments[0].end,text:facts.segments[0].text}]});}
    else{leak||='segments'in facts||'assets'in facts||'brief'in facts;tool(res,'propose_audio_plan',{summary:'Moderate gain',operations:[{clipId:facts.clips[0].clipId,gainDb:2}]});}
   }else answer(res);
  });
  try{

   const engine=new SpecialistCoordinator(f.snapshot,f.current);const events:unknown[]=[];engine.onEvent(e=>events.push(e));
   const result=await engine.run(['subtitle','audio'],approval(local.binding,['subtitle','audio']));
   expect(peak).toBe(2);expect(seenContexts).toBe(2);expect(leak).toBe(false);expect(skillsCorrect).toBe(true);
   expect(result.every(a=>a.status==='proposed')).toBe(true);
   expect(new Set(result.map(a=>a.sessionId)).size).toBe(2);expect(events.length).toBeGreaterThan(4);
   expect(f.store.project.clips).toHaveLength(2);expect(f.store.project.clips.find(c=>c.id==='a1')?.gainDB).toBe(0);
   const director=new SpecialistDirector(f.store,f.snapshot,f.revision),timelineEvents:any[]=[];director.onEvent(e=>timelineEvents.push(e));const preview=await director.prepare(result);
   expect(preview.plan.status).toBe('ready');expect(preview.project?.clips.some(c=>c.kind==='text'&&c.text?.string==='真实 测试')).toBe(true);
   expect(preview.project?.clips.find(c=>c.id==='a1')?.gainDB).toBe(2);
   expect(f.store.project.clips).toHaveLength(2);expect(timelineEvents.filter(e=>e.scope==='live')).toHaveLength(0);expect(timelineEvents.filter(e=>e.stage==='draft-applied').map(e=>e.role).sort()).toEqual(['audio','subtitle']);expect(()=>director.review('wrong',f.snapshot.revision,true)).toThrow();
   expect(director.review(preview.plan.planId,f.snapshot.revision,true)).toBe(true);
   expect(f.store.project.clips.some(c=>c.kind==='text'&&c.text?.string==='真实 测试')).toBe(true);
   expect(f.store.project.clips.find(c=>c.id==='a1')?.gainDB).toBe(2);
   const actual=timelineEvents.filter(e=>e.stage==='committed');expect(actual).toHaveLength(2);expect(actual.every(e=>e.scope==='live'&&e.taskId&&e.receipt.changes.every((c:any)=>c.clipId&&c.trackId&&c.end>c.start))).toBe(true);
   expect(()=>director.review(preview.plan.planId,f.snapshot.revision,true)).toThrow();
   expect(f.store.undo()).toBe(true);expect(f.store.project.clips).toHaveLength(2);
  }finally{await local.close();f.close();}
 },45000);
 it('cancels two actual in-flight workers, never starts queued third; no automatic retries or mutation',async()=>{
  const f=scene();let arrived=0;
  const local=await serverFor((_body,_res)=>{arrived++;/* hold requests until cancellation */});
  try{
   const c=new SpecialistCoordinator(f.snapshot,f.current);
   const r=c.run(['subtitle','audio','material'],approval(local.binding,['subtitle','audio','material']));
   for(let i=0;i<160&&arrived<2;i++)await new Promise(x=>setTimeout(x,25));
   expect(arrived).toBe(2);expect(c.stop()).toBe(true);
   expect((await r).map(a=>a.status)).toEqual(['cancelled','cancelled','cancelled']);
   expect(arrived).toBe(2);expect(f.store.project.clips).toHaveLength(2);
   await expect(c.retry('audio',approval(local.binding,['audio'],'user-click-1'))).rejects.toThrow();
  }finally{await local.close();f.close();}
 },30000);
 it('visual/material scope actual candidate index, rejects ungrounded facts and conflicting visual lanes; stale revision blocks commit',async()=>{
  const f=scene();
  try{
   const motion=roleContext(f.snapshot,'motion') as any,material=roleContext(f.snapshot,'material') as any;
   expect(motion.brief).toBe('Dark grid tech style');expect(motion.candidates.length).toBeGreaterThan(0);expect(material.assets.map((a:any)=>a.assetId)).toEqual(['video-1']);
   expect(JSON.stringify([motion,material])).not.toMatch(/PRIVATE_DO_NOT_LEAK|SECRET_TRANSCRIPT|private\/path/);
   const m=validateArtifact('motion',{summary:'motion',operations:[{resourceId:motion.candidates[0].id,clipId:'v1',start:0,end:2}]},f.snapshot,'s-m','a-m');
   const b=validateArtifact('material',{summary:'broll',operations:[{assetId:'video-1',start:1,end:3,sourceStart:0}]},f.snapshot,'s-b','a-b');
   expect(findConflicts([m,b])).toHaveLength(1);
   expect(()=>validateArtifact('material',{summary:'bad',operations:[{assetId:'secret-asset',start:1,end:3,sourceStart:0}]},f.snapshot,'s','a')).toThrow();
   const director=new SpecialistDirector(f.store,f.snapshot,f.revision);
   expect((await director.prepare([{role:'motion',sessionId:'s-m',attemptId:'a-m',status:'proposed',artifact:m},{role:'material',sessionId:'s-b',attemptId:'a-b',status:'proposed',artifact:b}])).plan.status).toBe('conflict');
   const s=f.snapshot.subtitle.segments[0],caption=validateArtifact('subtitle',{summary:'subtitle',operations:[{segmentId:s.id,start:s.start,end:s.end,text:s.text}]},f.snapshot,'s','a');
   const preview=await director.prepare([{role:'subtitle',sessionId:'s',attemptId:'a',status:'proposed',artifact:caption}]);
   f.store.mutate(p=>{p.clips[0].start=0.2;});
   expect(()=>director.review(preview.plan.planId,f.snapshot.revision,true)).toThrow(/changed/);
   expect(f.store.project.clips).toHaveLength(2);
  }finally{f.close();}
 });
 it('failed specialist is not automatically retried; fresh explicit approval reuses identity with a new attempt',async()=>{
  const f=scene();let attempt=0,requests=0,retryPriorTools=0;
  const local=await serverFor((body,res)=>{
   requests++;const latest=body.messages.findLastIndex((m:any)=>m.role==='user'),prior=body.messages.slice(0,latest).filter((m:any)=>m.role==='tool').length,toolCount=body.messages.slice(latest+1).filter((m:any)=>m.role==='tool').length;
   if(!toolCount){attempt++;if(attempt===2)retryPriorTools=prior;return tool(res,'read_audio_facts',{});}
   if(toolCount===1)return tool(res,'propose_audio_plan',{summary:'Gain',operations:[{clipId:attempt===1?'unauthorized-clip':'a1',gainDb:2}]});
   return answer(res);
  });
  try{
   const c=new SpecialistCoordinator(f.snapshot,f.current);
   const first=(await c.run(['audio'],approval(local.binding,['audio'],'first')))[0];
   expect(first.status).toBe('failed');expect(attempt).toBe(1);
   await expect(c.retry('audio',approval(local.binding,['audio'],'first'))).rejects.toThrow();
   const second=(await c.retry('audio',approval(local.binding,['audio'],'second')))[0];
   expect(second.status).toBe('proposed');expect(attempt).toBe(2);expect(second.sessionId).toBe(first.sessionId);expect(second.attemptId).not.toBe(first.attemptId);
   expect(requests).toBe(4);expect(retryPriorTools).toBe(2);expect(f.store.project.clips.find(c=>c.id==='a1')?.gainDB).toBe(0);
  }finally{await local.close();f.close();}
 },30000);
});

describe('Production specialist workbench entry with real manager, workspace service and durable review',()=>{
 it('explicit role approval, overlapping scoped Pi requests, exact review and save, local read-only restart history',async()=>{
  const f=scene(),manager=new AgentSessionManager(f.store),held:Array<()=>void>=[];let peak=0,requests=0,lease=false,approve=true,approvals=0;const roleBriefs=new Set<string>();
  const local=await serverFor((body,res)=>{
   requests++;const names=body.tools.map((t:any)=>t.function.name),subtitle=names.includes('read_subtitle_facts'),count=body.messages.filter((m:any)=>m.role==='tool').length;
   if(body.messages.some((m:any)=>m.role==='user'&&JSON.stringify(m.content).includes('User creative request')&&JSON.stringify(m.content).includes('Make speech clear and readable')))roleBriefs.add(subtitle?'subtitle':'audio');
   if(!count){held.push(()=>tool(res,subtitle?'read_subtitle_facts':'read_audio_facts',{}));peak=Math.max(peak,held.length);if(held.length===2)for(const done of held.splice(0))done();}
   else if(count===1){const facts=JSON.parse(body.messages.at(-1).content);if(subtitle){const x=facts.segments[0];tool(res,'propose_subtitle_plan',{summary:'Caption',operations:[{segmentId:x.id,start:x.start,end:x.end,text:x.text}]});}else tool(res,'propose_audio_plan',{summary:'Audio',operations:[{clipId:'a1',gainDb:2}]});}
   else answer(res);
  });
  const host={isIdle:()=>!lease,acquire(){if(lease)throw Error('busy');lease=true;return()=>{lease=false;}},approve:async()=>{approvals++;return approve;}};
  const director=manager.createSession('cloud','mock-model');
  const req:SpecialistRequest={workspaceId:f.ref.workspaceId,revision:f.revision(),model:'mock-model',directorSessionId:director.id,roles:['subtitle','audio'],clipIds:['v1','a1'],assetIds:['video-1','audio-1'],visualBrief:'grid',userBrief:'Make speech clear and readable',maxParallel:2,maxTasks:2};
  try{
   const history=path.join(f.root,'groups'),wb=new SpecialistWorkbench(f.store,f.workspaces,manager,host,history),events:any[]=[];
   const mem=new WorkMemoryRuntime(f.store,f.workspaces),memoryScope={kind:'project' as const,workspaceId:f.ref.workspaceId};
   wb.onEvent(e=>{events.push(e);if(e.type==='group')mem.specialist(e.record);else if(e.type==='timeline')mem.specialistTimeline(e.groupId,e.event);});

   await expect(wb.start({...req,userBrief:'bad\u0000brief'})).rejects.toThrow();
   await expect(wb.start({...req,userBrief:'x'.repeat(1501)})).rejects.toThrow();
   await expect(wb.start({...req,directorSessionId:'not-the-director'})).rejects.toThrow(/director/);
   approve=false;expect(await wb.start(req)).toBeUndefined();expect(requests).toBe(0);approve=true;
   await expect(wb.start({...req,workspaceId:'other'})).rejects.toThrow();expect(approvals).toBe(1);
   const result=(await wb.start(req))!;expect(peak).toBe(2);expect([...roleBriefs].sort()).toEqual(['audio','subtitle']);expect(result.request.userBrief).toBe(req.userBrief);expect(result.status).toBe('review');expect(lease).toBe(true);expect(mem.get(memoryScope).tasks.find(t=>t.id===result.groupId)?.status).toBe('review');
   expect(wb.getPreview(result.groupId)?.clips.length).toBe(3);expect(f.store.project.clips).toHaveLength(2);expect(wb.getPreview('unrelated')).toBeUndefined();
   await expect(wb.start(req)).rejects.toThrow(/busy/);expect(()=>wb.review(result.groupId,'unknown',req.revision,'commit')).toThrow();
   const committed=wb.review(result.groupId,result.plan!.planId,req.revision,'commit');expect(committed.status).toBe('committed');const ledger=mem.get(memoryScope).tasks.find(t=>t.id===result.groupId)!;expect(ledger.status).toBe('completed');expect(ledger.receipt?.revision).toBe(committed.savedRevision);expect(ledger.receipt?.artifactRefs.filter(r=>r.kind==='clip')).toHaveLength(2);expect(committed.savedRevision).not.toBe(req.revision);expect(lease).toBe(false);expect(f.store.isDirty).toBe(false);
   expect(()=>wb.review(result.groupId,result.plan!.planId,req.revision,'commit')).toThrow();
   expect(events.filter(e=>e.type==='timeline'&&e.event.stage==='committed').length).toBe(2);
   expect(JSON.parse(fs.readFileSync(f.ref.canonicalProjectPath,'utf8')).clips.length).toBe(3);
   const before=requests,reopened=new SpecialistWorkbench(f.store,f.workspaces,manager,host,history),past=reopened.list(req.workspaceId)[0];expect(past.status).toBe('committed');expect(past.request.userBrief).toBe(req.userBrief);expect(past.request.directorSessionId).toBe(director.id);expect(past.attempts.map(a=>a.sessionId)).toEqual(result.attempts.map(a=>a.sessionId));expect(requests).toBe(before);
   expect(JSON.stringify(past)).not.toContain('fake-local-specialists');expect(JSON.stringify(past)).not.toContain('/private/path/');
  }finally{await local.close();f.close();}
 },45000);
 it('material plus audio allocates one actual video lane and commits exact receipts without empty subtitle lane',async()=>{
  const f=scene(),manager=new AgentSessionManager(f.store),held:Array<()=>void>=[];let lease=false;
  const local=await serverFor((body,res)=>{
   const names=body.tools.map((t:any)=>t.function.name),material=names.includes('read_material_facts'),count=body.messages.filter((m:any)=>m.role==='tool').length;
   if(!count){held.push(()=>tool(res,material?'read_material_facts':'read_audio_facts',{}));if(held.length===2)for(const done of held.splice(0))done();}
   else if(count===1){if(material)tool(res,'propose_material_plan',{summary:'Approved visual',operations:[{assetId:'video-1',start:1,end:3,sourceStart:0}]});else tool(res,'propose_audio_plan',{summary:'Audio',operations:[{clipId:'a1',gainDb:2}]});}
   else answer(res);
  });
  const host={isIdle:()=>!lease,acquire(){lease=true;return()=>{lease=false;}},approve:async()=>true};
  const req:SpecialistRequest={workspaceId:f.ref.workspaceId,revision:f.revision(),model:'mock-model',roles:['material','audio'],clipIds:['v1','a1'],assetIds:['video-1','audio-1'],visualBrief:'grid',maxParallel:2,maxTasks:2};
  try{
   const wb=new SpecialistWorkbench(f.store,f.workspaces,manager,host,path.join(f.root,'groups')),events:any[]=[];wb.onEvent(e=>events.push(e));
   const before=structuredClone(f.store.project),result=(await wb.start(req))!;
   expect(result.status).toBe('review');const preview=wb.getPreview(result.groupId)!;
   expect(preview.videoTracks).toHaveLength(before.videoTracks.length+1);const target=preview.videoTracks.at(-1)!;
   const inserted=preview.clips.find(c=>c.trackID===target.id)!;expect(inserted.assetID).toBe('video-1');expect(inserted.start).toBe(1);expect(inserted.duration).toBe(2);expect(f.store.project).toEqual(before);
   expect(events.filter(e=>e.type==='timeline'&&e.event.scope==='live')).toHaveLength(0);
   const commit=wb.review(result.groupId,result.plan!.planId,req.revision,'commit');expect(commit.status).toBe('committed');
   expect(f.store.project.videoTracks.at(-1)?.id).toBe(target.id);expect(f.store.project.clips.find(c=>c.id==='a1')?.gainDB).toBe(2);
   const materialEvent=events.find(e=>e.type==='timeline'&&e.event.role==='material'&&e.event.stage==='committed');
   expect(materialEvent.event.receipt.changes).toContainEqual({clipId:inserted.id,trackId:target.id,start:1,end:3,kind:'created'});
   expect(f.store.undo()).toBe(true);expect(f.store.project.videoTracks.length).toBe(before.videoTracks.length);
  }finally{await local.close();f.close();}
 },45000);
 it('actual stop preserves scoped history; interrupted review on restart is read-only, never auto dispatched',async()=>{
  const f=scene(),manager=new AgentSessionManager(f.store);let requests=0,lease=false;
  let notifyArrived!:()=>void;const arrived=new Promise<void>(r=>{notifyArrived=r;});
  const local=await serverFor((_body,_res)=>{if(++requests===2)notifyArrived();});
  const req:SpecialistRequest={workspaceId:f.ref.workspaceId,revision:f.revision(),model:'mock-model',roles:['subtitle','audio','material'],clipIds:['v1','a1'],assetIds:['video-1','audio-1'],visualBrief:'grid',maxParallel:2,maxTasks:3};
  const host={isIdle:()=>!lease,acquire(){lease=true;return()=>{lease=false;}},approve:async()=>true};
  try{
   const history=path.join(f.root,'groups'),wb=new SpecialistWorkbench(f.store,f.workspaces,manager,host,history);
   const run=wb.start(req);let startupTimer:ReturnType<typeof setTimeout>|undefined;
   const reached=await Promise.race([arrived.then(()=>true),run.then(()=>false),new Promise<boolean>(r=>{startupTimer=setTimeout(()=>r(false),12000);})]).finally(()=>{if(startupTimer)clearTimeout(startupTimer);});
   if(!reached){const active=wb.getActive();if(active)wb.stop(active.groupId);await run;}
   expect(reached).toBe(true);
   expect(requests).toBe(2);const active=wb.getActive()!;expect(active.attempts).toHaveLength(3);expect(wb.stop('bad-id')).toBe(false);expect(wb.stop(active.groupId)).toBe(true);
   const cancelled=(await run)!;expect(cancelled.status).toBe('cancelled');expect(requests).toBe(2);expect(lease).toBe(false);expect(f.store.project.clips).toHaveLength(2);
   // Synthetic interrupted checkpoint derived from actual run: process restart
   // only recovers metadata; never replays its model calls or stale review.
   const fp=path.join(history,cancelled.groupId+'.json');fs.writeFileSync(fp,JSON.stringify({...cancelled,status:'review'}));
   const restarted=new SpecialistWorkbench(f.store,f.workspaces,manager,host,history);
   expect(restarted.getActive()).toBeUndefined();expect(restarted.list(req.workspaceId)[0].status).toBe('interrupted');expect(requests).toBe(2);
   expect(()=>restarted.review(cancelled.groupId,'old',req.revision,'commit')).toThrow();
  }finally{await local.close();f.close();}
 },30000);
});


it('actual imported PNG + selected title and solid retain independent facts; director blocks oversized overlap but previews accurate safe transform while all 8 originals remain',async()=>{
 const f=scene();
 try{
  const png='iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGP8KqnLQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYAEuYBa4e863oAAAAASUVORK5CYII=';
  const fp=path.join(f.root,'fixture.png');fs.writeFileSync(fp,Buffer.from(png,'base64'));
  const [asset]=await f.store.importFiles([fp]);expect(asset?.kind).toBe('image');
  f.store.mutate(p=>{p.clips=[];p.assets=p.assets.filter(a=>a.id===asset.id);
    const trackID=p.videoTracks[0].id;
    for(let i=0;i<7;i++)p.clips.push({id:'solid-'+i,trackID,kind:'solid',start:i<4?i:i+4,duration:1,color:{r:.05,g:.05,b:.05,a:1}});
    p.clips.push({id:'brand-hook',trackID,kind:'text',start:4,duration:3.5,text:{string:'SYNTHETIC BRAND',fontName:'Inter',bold:true,size:110,color:{r:1,g:1,b:1,a:1},x:.5,y:.5}});
  });f.store.saveToFile();
  const snapshot=captureSpecialistSnapshot(f.store,{workspaceId:f.ref.workspaceId,revision:f.revision(),clipIds:['brand-hook','solid-2'],assetIds:[asset.id],visualBrief:'新加入素材不遮挡原有品牌钩子',userBrief:'不遮挡原有标题'});
  const motion=roleContext(snapshot,'motion') as any,material=roleContext(snapshot,'material') as any;
  expect(motion.clips.map((c:any)=>c.clipId).sort()).toEqual(['brand-hook','solid-2']);expect(motion.clips.every((c:any)=>c.luma===null&&c.motion===null)).toBe(true);
  expect(material.clips.map((c:any)=>c.clipId).sort()).toEqual(['brand-hook','solid-2']);expect(material.assets[0]).toMatchObject({assetId:asset.id,width:32,height:24});
  const motionArtifact=validateArtifact('motion',{summary:'Use selected text timing; not executed',operations:[{clipId:'brand-hook',start:4,end:5,resourceId:motion.candidates[0].id}]},snapshot,'motion-session','motion-attempt');expect(motionArtifact.operations).toHaveLength(1);
  const original=structuredClone(f.store.project),disk=fs.readFileSync(f.ref.canonicalProjectPath);
  const attempt=(placement:object)=>({role:'material' as const,sessionId:'material-session',attemptId:'material-attempt',status:'proposed' as const,artifact:validateArtifact('material',{summary:'Actual PNG placement',operations:[{assetId:asset.id,start:4,end:7.5,sourceStart:0,...placement}]},snapshot,'material-session','material-attempt')});
  const director=new SpecialistDirector(f.store,snapshot,f.revision);
  const bad=await director.prepare([attempt({})]);expect(bad.plan.status).toBe('blocked');expect(bad.project).toBeUndefined();expect(f.store.project).toEqual(original);expect(fs.readFileSync(f.ref.canonicalProjectPath)).toEqual(disk);
  expect(()=>attempt({scale:.2,x:.3})).toThrow();
  expect(()=>validateArtifact('material',{summary:'Cross unauthorized timeline gap',operations:[{assetId:asset.id,start:2,end:5,sourceStart:0}]},snapshot,'material-session','out-of-scope')).toThrow(/selected visual interval/);
  const good=await director.prepare([attempt({scale:.2,x:.3,y:.28})]);expect(good.plan.status).toBe('ready');expect(good.project!.clips).toHaveLength(9);
  for(const c of original.clips)expect(good.project!.clips.find(q=>q.id===c.id)).toEqual(c);
  expect(good.project!.clips.find(c=>c.assetID===asset.id)?.transform).toMatchObject({scale:.2,x:.3,y:.28});
  expect(f.store.project).toEqual(original);expect(fs.readFileSync(f.ref.canonicalProjectPath)).toEqual(disk);
  expect(director.review(good.plan.planId,snapshot.revision,false)).toBe(false);expect(f.store.project).toEqual(original);expect(fs.readFileSync(f.ref.canonicalProjectPath)).toEqual(disk);
 }finally{f.close();}
},30000);

it('actual independent specialist deadline returns validated sibling artifact, no third model call or automatic retry',async()=>{
 const f=scene();let motion=0,audio=0,overlap=false,audioRead:http.ServerResponse|undefined;
 const requestTimes:{role:string;at:number}[]=[];
 const local=await serverFor((body,res)=>{
  const names=body.tools.map((t:any)=>t.function.name);
  if(names.includes('read_motion_facts')){
   motion++;requestTimes.push({role:'motion',at:Date.now()});
   // Wait forever on the real motion HTTP stream. If audio arrived first,
   // release its read only after this second independent request exists.
   if(audioRead){overlap=true;tool(audioRead,'read_audio_facts',{});audioRead=undefined;}
   return;
  }
  audio++;requestTimes.push({role:'audio',at:Date.now()});
  if(body.messages.at(-1)?.role!=='tool'){
   if(motion){overlap=true;return tool(res,'read_audio_facts',{});}
   audioRead=res;return;
  }
  return tool(res,'propose_audio_plan',{summary:'Gain',operations:[{clipId:'a1',gainDb:2}]});
 });
 try{
  // Test-only wall clock budget, not the production 90s. Give both real Pi
  // worker processes enough startup time on a loaded Intel hosted runner;
  // the explicit barrier above proves concurrent HTTP rather than timing luck.
  const budget=8000,c=new SpecialistCoordinator(f.snapshot,f.current,budget),states:string[]=[],events:{role:string;status:string;at:number;progress?:string}[]=[];c.onEvent(e=>{states.push(e.role+':'+e.status);events.push({role:e.role,status:e.status,at:Date.now(),progress:e.progress});});
  const before=Date.now(),original=structuredClone(f.store.project),r=await c.run(['audio','motion'],approval(local.binding,['audio','motion']));
  const elapsed=Date.now()-before;console.log('REAL_INDEPENDENT_SPECIALIST_DEADLINE',JSON.stringify({budget,elapsed,overlap,audio,motion,requestTimes:requestTimes.map(x=>({...x,at:x.at-before})),events:events.map(x=>({...x,at:x.at-before})),outcomes:r.map(x=>({role:x.role,status:x.status,progress:x.progress}))}));
  // Full Pi requests stop at budget and gives the worker up to 6000ms
   // to settle before forced kill. Keep a bounded 1s native scheduler margin.
   expect(elapsed).toBeGreaterThanOrEqual(budget-150);expect(elapsed).toBeLessThan(budget+6000+1000);
  expect(overlap).toBe(true);
  expect(r.find(a=>a.role==='audio')).toMatchObject({status:'proposed',artifact:{operations:[{kind:'audio',clipId:'a1',gainDb:2}]}});
  expect(r.find(a=>a.role==='motion')).toMatchObject({status:'failed',progress:expect.stringContaining('独立时间预算')});
  expect(states).toContain('audio:proposed');expect(audio).toBe(2);expect(motion).toBe(1);expect(f.store.project.clips.find(c=>c.id==='a1')?.gainDB).toBe(0);expect(f.store.project).toEqual(original);
 }finally{await local.close();f.close();}
},25000);
