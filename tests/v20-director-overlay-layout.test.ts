import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {it,expect} from 'vitest';
import {ProjectStore} from '../src/main/state';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {saveCloudAiConfig} from '../src/main/settings';

it('actual native director checks original title geometry, fails giant overlay, corrects explicit layout and previews without replacing eight original clips',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-overlay-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
 const workspace=new ProjectWorkspaceService(path.join(root,'projects')),ref=workspace.createProject({name:'Synthetic overlay fixture'}),store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);
 const fp=path.join(root,'fixture.png');fs.writeFileSync(fp,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGP8KqnLQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYAEuYBa4e863oAAAAASUVORK5CYII=','base64'));
 const [asset]=await store.importFiles([fp]);expect(asset.kind).toBe('image');
 store.mutate(p=>{const trackID=p.videoTracks[0].id;p.videoTracks.push({id:'synthetic-upper-track',name:'V2'} as any);
  for(let i=0;i<7;i++)p.clips.push({id:'original-'+i,trackID,kind:'solid',start:i<4?i:i+4,duration:1,color:{r:.05,g:.05,b:.05,a:1}});
  p.clips.push({id:'brand-hook',trackID,kind:'text',start:4,duration:3.5,text:{string:'SYNTHETIC BRAND',fontName:'Inter',bold:true,size:100,color:{r:1,g:1,b:1,a:1},x:.5,y:.5}});
 });store.saveToFile();
 const original=structuredClone(store.project),saved=fs.readFileSync(ref.canonicalProjectPath);
 let phase:'bad'|'good'|'hold'='bad',step=0,seq=0,clipId='',sawIssue=false,sawCorrect=false,receivedHold=false;
 let fixtureFailure:unknown;const server=http.createServer(async(req,res)=>{try{
  let raw='';for await(const c of req)raw+=c;const b=JSON.parse(raw),names=b.tools.map((t:any)=>t.function.name);
  expect(names).toContain('check_overlay_layout');
  if(phase==='hold'){receivedHold=true;return;}
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const packet=(delta:any,reason:string|null=null)=>res.write('data: '+JSON.stringify({id:'qa',object:'chat.completion.chunk',created:1,model:b.model,choices:[{index:0,delta,finish_reason:reason}]})+'\n\n');
  const tool=(name:string,args:object)=>{packet({role:'assistant',tool_calls:[{index:0,id:'s'+(++seq),type:'function',function:{name,arguments:JSON.stringify(args)}}]});packet({},'tool_calls');res.end('data: [DONE]\n\n');};
  const answer=()=>{packet({role:'assistant',content:'Synthetic layout proposal.'});packet({},'stop');res.end('data: [DONE]\n\n');};
  const current=step++;
  if(current===0){const raw=b.messages.findLast((m:any)=>m.role==='user').content;const user=Array.isArray(raw)?raw.map((v:any)=>v.text).join(''):String(raw);expect(user).toContain('SYNTHETIC BRAND');expect(user).toContain('"width":32');return tool('add_clip',{asset_id:asset.id,start:4,duration:3.5,track:'V2'});}
  const last=JSON.parse(b.messages.at(-1).content);
  if(current===1){clipId=last.added[0].id;return tool('check_overlay_layout',{});}
  if(current===2){expect(last.issues.some((x:any)=>x.titleId==='brand-hook'&&x.clipId===clipId)).toBe(true);sawIssue=true;if(phase==='bad')return answer();return tool('set_transform',{clip_id:clipId,scale:.2,x:.3,y:.28});}
  if(current===3)return tool('check_overlay_layout',{});
  expect(last.issues).toEqual([]);expect(last.unknown).toEqual([]);sawCorrect=true;return answer();
 }catch(e){fixtureFailure=e;res.end();}});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 try{
  saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as any).port+'/v1',apiKey:'fake-local-overlay-fixture',model:'mock-model'});
  const manager=new AgentSessionManager(store),session=manager.createSession('cloud','mock-model');
  const run=()=>manager.sendTurn({sessionId:session.id,provider:'cloud',prompt:'使用真实图片，不遮挡原有品牌标题。',selectedClipIds:[],reviewBeforeCommit:true,autoApprove:false});
  const bad=await run();if(fixtureFailure)throw fixtureFailure;expect(bad.status).toBe('error');expect(sawIssue).toBe(true);expect(bad.items.some(i=>i.kind==='error'&&i.message.includes('不遮挡'))).toBe(true);expect(store.project).toEqual(original);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);
  phase='good';step=0;const good=await run();if(fixtureFailure)throw fixtureFailure;expect(good.draft.status).toBe('previewing');expect(sawCorrect).toBe(true);const draft=manager.getWorkbenchDraftPreview(session.id)!;expect(draft.clips).toHaveLength(9);
  for(const prior of original.clips)expect(draft.clips.find(c=>c.id===prior.id)).toEqual(prior);
  expect(draft.clips.find(c=>c.id===clipId)?.transform).toMatchObject({scale:.2,x:.3,y:.28});expect(manager.discardDraft(session.id).ok).toBe(true);
  phase='hold';const running=run();for(let k=0;k<80&&!receivedHold;k++)await new Promise(r=>setTimeout(r,25));expect(receivedHold).toBe(true);
  await new Promise(r=>setTimeout(r,10500));
  const active=manager.getSession(session.id)!;expect(active.items.some(i=>i.kind==='progress'&&i.statusText.includes('本轮已等待')&&!i.done)).toBe(true);
  manager.cancelActiveRun(session.id);await running;
  expect(store.project).toEqual(original);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);
 }finally{store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
},60000);
