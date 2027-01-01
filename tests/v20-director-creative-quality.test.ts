import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {it,expect} from 'vitest';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {createEmptyProject} from '../src/shared/project';
import {createDirectorCreativeTools,isOpenCreativeTask} from '../src/main/magic/directorCreative';
const style='video-style-tech-vibe-motion',method='director-method-continuous-motion-world';
const makeScene=(id:string,start:number,duration:number)=>({id,start,duration,purpose:'Transition into a new year',focal_point:'2027 in cream typography against ink',visual:'Editorial graphic motion with clear geometric rhythm',visual_route:'catalog-motion',transition:'Distinct cut',screen_text:'2027',narration:'',sound_intent:'Intentional silence',asset_ids:[]});
const plan={goal:'Original editorial welcome',tone:'Ink and mint typography',aspect:'16:9',duration:2,style_id:style,method_id:method,sound_strategy:'silent',sound_note:'Silent visual benchmark only',scenes:[makeScene('opening',0,1),makeScene('closing',1,1)]};
const parse=(blocks:any)=>JSON.parse(blocks[0].text);
it('requires substantive open creative intent, not simple edits or planning',()=>{const p=createEmptyProject();expect(isOpenCreativeTask('做一个2027欢迎小短片，自己设计，惊艳到我',p)).toBe(true);expect(isOpenCreativeTask('只调整视频字幕颜色',p)).toBe(false);expect(isOpenCreativeTask('如何制作这个视频？',p)).toBe(false);});
it('verifies real project artifact, motion placement, local frames and stale review without exposing image bytes or overwriting source',async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vt-creative-quality-'));const old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(temp,'cache');
 const service=new ProjectWorkspaceService(path.join(temp,'Projects'));const ref=service.createProject({name:'Welcome original benchmark'});const saved=fs.readFileSync(ref.canonicalProjectPath);
 const p=JSON.parse(saved.toString());p.width=640;p.height=360;p.fps=10;
 const store=new ProjectStore(true);store.replaceProject(p,false);store.filePath=ref.canonicalProjectPath;
 const abort=new AbortController();const flow=createDirectorCreativeTools(store,{creative:true,visual:false,signal:abort.signal,isCurrent:()=>true});
 try{
 expect(flow.requiresPlan('add_solid',false)).toBe(true);expect(parse(await flow.call('creative_brief',plan)).status).toBe('correction_required');flow.noteSkill(style);flow.noteSkill(method);
 expect(parse(await flow.call('creative_brief',{...plan,scenes:[{...plan.scenes[0],asset_ids:['fake']},plan.scenes[1]]})).status).toBe('correction_required');
 const recorded=parse(await flow.call('creative_brief',plan));expect(recorded.status).toBe('brief-recorded');expect(recorded.storyboard).toMatch(/^Scripts\/Storyboard-/);const before=fs.readFileSync(service.resolveProjectPath(ref.workspaceId,recorded.storyboard));
 expect(parse(await flow.call('render_code_motion',{open_design_preset:'od_product_swiss',title:'2027',duration:1,start:0,html:'<script>bad</script>'})).status).toBe('correction_required');
 for(const [start,title,accent] of [[0,'2026','#5BD7CB'],[1,'2027','#FF9B55']] as const){const rendered=parse(await flow.call('render_code_motion',{open_design_preset:'od_product_swiss',title,subtitle:'CREATE THE NEXT FRAME',accent_color:accent,theme_id:'neutral',duration:1,start}));expect(rendered.status).toBe('motion-rendered-in-draft');expect(store.project.assets.some(a=>a.id===rendered.asset_id)).toBe(true);}
 const blocks=await flow.call('inspect_timeline_strip',{});expect(blocks?.every(b=>b.type==='text')).toBe(true);const reviewed=parse(blocks);expect(reviewed.status).toBe('real-local-sampled-review');expect(reviewed.quality).toMatchObject({status:'sampled',plannedScenes:2,reviewedScenes:2,sampleCount:4,audioStatus:'silent-no-audio-track'});expect(reviewed.samples.every((s:any)=>s.frameHash&&s.lumaRange>9)).toBe(true);
 expect(flow.receipt()?.storyboard).not.toBe(recorded.storyboard);const story=JSON.parse(fs.readFileSync(service.resolveProjectPath(ref.workspaceId,flow.receipt()!.storyboard!),'utf8'));expect(story.scenes[0]).toMatchObject({id:'opening',end:1,screen_text:'2027',narration:'',asset_ids:[],qa:{status:'locally-sampled'}});expect(story.scenes[0].qa.observations).toHaveLength(2);
 expect(fs.readFileSync(service.resolveProjectPath(ref.workspaceId,recorded.storyboard))).toEqual(before);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);
 store.project.clips[0].duration=.5;expect(flow.receipt()?.status).toBe('incomplete');
 abort.abort();await expect(flow.call('inspect_timeline_strip',{})).rejects.toThrow('stopped');
 console.log('DIRECTOR_REAL_SAMPLES', reviewed.samples.map((s:any)=>({time:s.time,range:s.lumaRange,diff:s.diffFromPrevious,sha:s.frameHash})));
 }finally{store.dispose();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(temp,{recursive:true,force:true});}
},120000);

import http from 'node:http';
import {nativeAgentRuntime,runNativeAgent} from '../src/main/magic/nativeAgent';
import {configuredFullPiScope,setFullPiWorkerForTest} from '../src/main/magic/fullPiSession';
import {setFullPiSdkEnabled} from '../src/main/settings';
it('official minimal and full Pi loopback both use creative host contract and reject premature editing; mock model cannot certify quality',async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vt-creative-host-'));const old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=temp;const native=nativeAgentRuntime()!;expect(native).toBeTruthy();
 setFullPiWorkerForTest({node:native.node,worker:path.resolve('native-agent-full/full-session-worker.mjs')});setFullPiSdkEnabled(true);
 const operations=[['add_solid',{start:0,duration:2,color:'#000000',track:'V1'}],['get_skill',{id:style}],['get_skill',{id:method}],['creative_brief',plan],['add_solid',{start:0,duration:2,color:'#000000',track:'V1'}],['inspect_timeline_strip',{}]] as const;
 let requests=0,wire:string[]=[];const server=http.createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c;wire.push(raw);const index=requests++;res.writeHead(200,{'Content-Type':'text/event-stream'});const emit=(delta:unknown,finish_reason:string|null=null)=>res.write('data: '+JSON.stringify({id:'creative-fixture',object:'chat.completion.chunk',created:1,model:'mock-director',choices:[{index:0,delta,finish_reason}]})+'\n\n');const op=operations[index];if(op){emit({role:'assistant',tool_calls:[{index:0,id:'creative-'+index,type:'function',function:{name:op[0],arguments:JSON.stringify(op[1])}}]});emit({},'tool_calls');}else{emit({role:'assistant',content:'Finished.'});emit({},'stop');}res.end('data: [DONE]\n\n');});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1';
 try{for(const engine of ['minimal','full'] as const){requests=0;wire=[];const store=new ProjectStore(true);store.replaceProject(createEmptyProject(640,360,10),false);const binding={providerId:'fixture-creative',model:'mock-director',revision:1};const fullSession=engine==='full'?configuredFullPiScope('home','director-creative-fixture',binding)!:undefined;const outcome=await runNativeAgent({creativeTask:true,config:{baseUrl:url,apiKey:'',authKind:'none-loopback',protocol:'openai-chat',model:binding.model},prompt:'做一个2027欢迎短片',systemPrompt:'Use real fixture tools only.',draft:store,signal:new AbortController().signal,isCurrentProject:()=>true,fullSession});expect(outcome.ok,JSON.stringify(outcome)).toBe(true);expect(requests).toBe(7);expect(store.project.clips).toHaveLength(1);expect(wire[1]).toContain('correction_required');expect(wire[6]).toContain('real-local-sampled-review');expect(outcome.qualityReview).toMatchObject({status:'incomplete',sampleCount:4});expect(wire.join('')).not.toContain('data:image/jpeg');store.dispose();console.log('DIRECTOR_LOOPBACK',engine,requests,outcome.qualityReview?.status);}}
 finally{setFullPiWorkerForTest(undefined);server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(temp,{recursive:true,force:true});}
},120000);
