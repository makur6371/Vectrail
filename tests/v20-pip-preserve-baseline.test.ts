import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import http from 'node:http';
import {it,expect} from 'vitest';
import {ProjectStore} from '../src/main/state';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {saveCloudAiConfig} from '../src/main/settings';
import {callMCPTool} from '../src/main/mcp/tools';
import {inspectPreservedBaseline,requestedPreservation,approvedPipOverwriteTracks,inspectOverlayLayout} from '../src/main/magic/overlayLayout';
const png='iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGP8KqnLQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYAEuYBa4e863oAAAAASUVORK5CYII=';
it('actual PiP appends V3 instead of removing occupied V2 brand hook; exact approved overwrite and ordinary trim still possible; protected audit and final reject missing hook',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-pip-safe-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
 const workspace=new ProjectWorkspaceService(path.join(root,'projects')),ref=workspace.createProject({name:'Synthetic PiP safety fixture'}),store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);
 const fp=path.join(root,'fixture.png');fs.writeFileSync(fp,Buffer.from(png,'base64'));const [asset]=await store.importFiles([fp]);expect(asset.kind).toBe('image');
 store.mutate(p=>{const trackID=p.videoTracks[0].id;p.videoTracks.push({id:'brand-layer',kind:'video'});
  for(let i=0;i<7;i++)p.clips.push({id:'original-'+i,trackID,kind:'solid',start:i<4?i:i+4,duration:1,color:{r:.05,g:.05,b:.05,a:1}});
  p.clips.push({id:'brand-hook',trackID:'brand-layer',kind:'text',start:4,duration:3.5,text:{string:'SYNTHETIC BRAND',fontName:'Inter',bold:true,size:100,color:{r:1,g:1,b:1,a:1},x:.5,y:.5}});
 });store.saveToFile();
 const original=structuredClone(store.project),saved=fs.readFileSync(ref.canonicalProjectPath),args={asset_id:asset.id,layout:'corner_br',scale:.18,start:4,duration:3.5,track:'V2',crop_aspect:'source'};
 for(const preferred of ['V2',undefined]){
 const draft=store.createDraftClone();try{
  const r=await callMCPTool('place_pip',{...args,track:preferred},draft,'Synthetic QA');const actual=JSON.parse((r[0] as any).text);
  expect(actual.track).toBe('V3');expect(actual.transform.scale).toBeCloseTo(.18);expect(draft.project.clips).toHaveLength(9);
  expect(inspectPreservedBaseline(original,draft.project,'all')).toMatchObject({ok:true,unchangedCount:8,problemCount:0});
  expect(inspectOverlayLayout(original,draft.project).issues).toEqual([]);
 }finally{draft.dispose();}}
 const replacement=store.createDraftClone();try{
  const r=await callMCPTool('place_pip',{...args,overwrite:true},replacement,'Explicit test operator');
  expect(JSON.parse((r[0] as any).text).track).toBe('V2');expect(replacement.project.clips).toHaveLength(8);expect(replacement.project.clips.some(c=>c.id==='brand-hook')).toBe(false);
 }finally{replacement.dispose();}
 const protectPrompt='保留所有原8clips，标语不动，不遮挡，右下角追加小精灵。';expect(requestedPreservation(protectPrompt)).toBe('all');expect(approvedPipOverwriteTracks(protectPrompt)).toEqual([]);
 const explicitPrompt='明确允许覆盖 V2轨道上的原标语，以新素材替代。';expect(requestedPreservation(explicitPrompt)).toBe('none');expect(approvedPipOverwriteTracks(explicitPrompt)).toEqual(['V2']);expect(approvedPipOverwriteTracks('不允许覆盖 V2轨道')).toEqual([]);
 let phase:'safe'|'delete'|'unapproved'|'approved'|'ordinary'='safe',step=0,seq=0,fixtureFailure:unknown,audits=0,sawMissing=false;
 const server=http.createServer(async(req,res)=>{try{
  let raw='';for await(const c of req)raw+=c;const body=JSON.parse(raw);
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const packet=(delta:any,reason:string|null=null)=>res.write('data: '+JSON.stringify({id:'qa',object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason:reason}]})+'\n\n');
  const tool=(name:string,params:object)=>{packet({role:'assistant',tool_calls:[{index:0,id:'s'+(++seq),type:'function',function:{name,arguments:JSON.stringify(params)}}]});packet({},'tool_calls');res.end('data: [DONE]\n\n');};
  const answer=()=>{packet({role:'assistant',content:'Synthetic edit proposal.'});packet({},'stop');res.end('data: [DONE]\n\n');};
  const current=step++;
  if(current===0){if(phase==='delete')return tool('delete_clips',{clip_ids:['brand-hook']});if(phase==='ordinary')return tool('trim_clip',{clip_id:'brand-hook',end:6});return tool('place_pip',{...args,...((phase==='unapproved'||phase==='approved')?{overwrite:true}:{})});}
  if(phase==='safe'||phase==='delete'){
   if(current===1)return tool('audit_cuts',{});
   const raw=body.messages.at(-1).content;const audit=JSON.parse(Array.isArray(raw)?raw.map((v:any)=>v.text).join(''):raw);
   expect(audit.warning).toContain('cannot establish');audits++;
   if(phase==='safe')expect(audit.baselinePreservation).toMatchObject({ok:true,unchangedCount:8});
   else{expect(audit.baselinePreservation).toMatchObject({ok:false,unchangedCount:7});expect(audit.baselinePreservation.problems[0].clipId).toBe('brand-hook');sawMissing=true;}
  }
  return answer();
 }catch(e){fixtureFailure=e;res.end();}});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 try{
  saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as any).port+'/v1',apiKey:'fake-local-pip-fixture',model:'mock-model'});
  const manager=new AgentSessionManager(store),session=manager.createSession('cloud','mock-model');
  const run=async(p:string)=>{step=0;const r=await manager.sendTurn({sessionId:session.id,provider:'cloud',prompt:p,selectedClipIds:[],reviewBeforeCommit:true,autoApprove:false});if(fixtureFailure)throw fixtureFailure;return r;};
  const safe=await run(protectPrompt);expect(safe.draft.status).toBe('previewing');const preview=manager.getWorkbenchDraftPreview(session.id)!;expect(preview.clips).toHaveLength(9);expect(inspectPreservedBaseline(original,preview,'all').ok).toBe(true);expect(manager.discardDraft(session.id).ok).toBe(true);
  phase='delete';const bad=await run(protectPrompt);expect(bad.status).toBe('error');expect(sawMissing).toBe(true);expect(manager.getWorkbenchDraftPreview(session.id)).toBeUndefined();expect(bad.items.some(i=>i.kind==='error'&&i.message.includes('保留原片'))).toBe(true);
  phase='unapproved';const denied=await run(protectPrompt);expect(denied.status).toBe('error');expect(manager.getWorkbenchDraftPreview(session.id)).toBeUndefined();
  phase='approved';const authorized=await run(explicitPrompt);expect(authorized.draft.status).toBe('previewing');expect(manager.getWorkbenchDraftPreview(session.id)!.clips.some(c=>c.id==='brand-hook')).toBe(false);expect(manager.discardDraft(session.id).ok).toBe(true);
  phase='ordinary';const ordinary=await run('请把品牌标题结束时间缩短到6秒。');expect(ordinary.draft.status).toBe('previewing');expect(manager.getWorkbenchDraftPreview(session.id)!.clips.find(c=>c.id==='brand-hook')!.duration).toBeCloseTo(2);expect(manager.discardDraft(session.id).ok).toBe(true);
  expect(audits).toBe(2);expect(store.project).toEqual(original);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);
 }finally{store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
},60000);
