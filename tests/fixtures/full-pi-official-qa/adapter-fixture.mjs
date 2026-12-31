import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-full-pi-')),home=path.join(root,'home');fs.mkdirSync(home);
const log=[],toolEffects=[],runs=[];
const data='iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGP8KqnLQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYAEuYBa4e863oAAAAASUVORK5CYII=';
const tools=[{name:'look_at_media',title:'Approved synthetic preview',description:'Read only authorized synthetic fixture image',inputSchema:{type:'object',properties:{assetId:{type:'string'}},required:['assetId'],additionalProperties:false}},{name:'get_skill',title:'Approved skill',description:'Read approved skill by ID',inputSchema:{type:'object',properties:{id:{type:'string'}},required:['id'],additionalProperties:false}},{name:'safe_receipt',title:'Verify project receipt',description:'Verify synthetic fixture receipt',inputSchema:{type:'object',properties:{assetId:{type:'string'}},required:['assetId'],additionalProperties:false}}];
let requestCount=0, compactionMode=false, cancelReady;
function reply(res,text,model,toolspec){
 res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
 const chunk=(delta,finish=null,usage)=>res.write('data: '+JSON.stringify({id:'fixture-'+requestCount,object:'chat.completion.chunk',created:1,model,choices:[{index:0,delta,finish_reason:finish}],...(usage?{usage}: {})})+'\n\n');
 if(toolspec){chunk({role:'assistant',tool_calls:[{index:0,id:'c'+requestCount,type:'function',function:{name:toolspec.name,arguments:JSON.stringify(toolspec.args)}}]});chunk({},'tool_calls',{prompt_tokens:700,completion_tokens:200,total_tokens:900});}
 else{chunk({role:'assistant',content:text});chunk({},'stop',{prompt_tokens:700,completion_tokens:200,total_tokens:900});}
 res.end('data: [DONE]\n\n');
}
const server=http.createServer(async(req,res)=>{
 let raw='';for await(const b of req)raw+=b;const body=JSON.parse(raw);
 const msgs=body.messages,model=body.model,last=msgs.at(-1),joined=JSON.stringify(msgs),names=(body.tools??[]).map(x=>x.function?.name);
 requestCount++;log.push({model,path:req.url,last:JSON.stringify(last),joined,names,auth:req.headers.authorization});
 assert.equal(req.headers.authorization,'Bearer fake-local-SDK-only');
 assert.ok(!names.some(n=>['bash','read','write','edit','ls','grep','find','powershell','codemode'].includes(n)));
 if(compactionMode)return reply(res,'EARLY_CREATIVE_GOAL exact timestamps; retain verified CAPTION_SKILL_MARKER and RECEIPT_OK.',model);
 if(last.role==='user'&&JSON.stringify(last).includes('CANCEL_ME')){cancelReady?.();return;}
 if(last.role==='user'&&JSON.stringify(last).includes('ECHO_KEY')){
  res.writeHead(200,{'Content-Type':'text/event-stream'});for(const delta of [{role:'assistant',content:'fake-local-'},{content:'SDK-only'}])res.write('data: '+JSON.stringify({id:'echo',object:'chat.completion.chunk',created:1,model,choices:[{index:0,delta,finish_reason:null}]})+'\n\n');res.write('data: '+JSON.stringify({id:'echo',object:'chat.completion.chunk',created:1,model,choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\n');return res.end('data: [DONE]\n\n');
 }
 if(last.role==='user'&&JSON.stringify(last).includes('ATTACK_BASH'))return reply(res,'',model,{name:'bash',args:{command:'NEVER_EXECUTE'}});
 if(last.role==='user'&&JSON.stringify(last).includes('TOOL_IMAGE_CHECK'))return reply(res,'',model,{name:'look_at_media',args:{assetId:'fixture'}});
 if(joined.includes('AUTHORIZED_TOOL_IMAGE')){assert.ok(joined.includes('data:image/png;base64,'+data),'actual tool image bytes reached provider');return reply(res,'TOOL_IMAGE_RECEIVED',model);}
 if(last.role==='user'&&JSON.stringify(last).includes('TOOL_REQUEST'))return reply(res,'',model,{name:'get_skill',args:{id:'caption'}});
 if(last.role==='tool'&&JSON.stringify(last.content).includes('CAPTION_SKILL_MARKER'))return reply(res,'',model,{name:'safe_receipt',args:{assetId:'fixture'}});
 if(last.role==='tool'&&JSON.stringify(last.content).includes('RECEIPT_OK'))return reply(res,'CAPTION_DONE',model);
 if(last.role==='user'&&JSON.stringify(last).includes('IMAGE_BLIND')){
  assert.ok(joined.includes('data:image/png;base64,'+data),'actual visual bytes reached provider');return reply(res,'IMAGE_RECEIVED',model);
 }
 if(last.role==='user'&&JSON.stringify(last).includes('NO_IMAGE_REPLAY')){
  assert.ok(!joined.includes('data:image/png;base64,'+data),'old image not resent');return reply(res,'NO_REPLAY_CONFIRMED',model);
 }
 if(last.role==='user'&&JSON.stringify(last).includes('LEGACY_CHECK')){assert.ok(joined.includes('LEGACY_SOURCE_FACT'));return reply(res,'LEGACY_OK',model);}
 if(last.role==='user'&&JSON.stringify(last).includes('SWITCH_CHECK')){
  assert.ok(joined.includes('EARLY_CREATIVE_GOAL'));assert.equal(model,'mock-b');return reply(res,'SWITCH_OK',model);
 }
 reply(res,'Synthetic context response '+ 'caption context '.repeat(60),model);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port+'/v1';
const conf=(model='mock-a',ver=0,vision='verified',provider='fixture-a')=>({providerKey:provider,model,revision:1,bindingVersion:ver,protocol:'openai-chat',baseUrl:base,apiKey:'fake-local-SDK-only',authKind:'api-key',imageCapability:vision});
const payload=(prompt,config=conf(),extra={})=>({type:'run',scope:{root:path.join(root,'profile'),id:'home-fixture'},config,tools,skills:[{id:'caption',description:'Approved caption skill'}],systemPrompt:'Only authorized host tools. Preserve user goal.',prompt,...extra});
async function run(p,{cancel=false}={}){
 const t=performance.now();const child=spawn(process.execPath,[path.resolve('full-session-worker.mjs')],{cwd:process.cwd(),env:{PATH:process.env.PATH,HOME:home,PI_CODING_AGENT_DIR:home,XDG_CONFIG_HOME:home,XDG_CACHE_HOME:home},stdio:['pipe','pipe','pipe']});
 let output='',err='',result,readyMs,readyRss;let pending='';
 child.stderr.on('data',b=>err+=b);
 child.stdout.on('data',b=>{output+=b;pending+=b;let i;while((i=pending.indexOf('\n'))>=0){const raw=pending.slice(0,i);pending=pending.slice(i+1);if(!raw)continue;const event=JSON.parse(raw);if(event.type==='tool'){
  if(event.name==='look_at_media'&&event.args.assetId==='fixture'){toolEffects.push('image-preview');child.stdin.write(JSON.stringify({type:'result',id:event.id,ok:true,blocks:[{type:'text',text:'AUTHORIZED_TOOL_IMAGE'},{type:'image',mimeType:'image/png',data}]})+'\n');}
  else if(event.name==='get_skill'&&event.args.id==='caption'){toolEffects.push('skill');child.stdin.write(JSON.stringify({type:'result',id:event.id,ok:true,text:'CAPTION_SKILL_MARKER: preserve exact timestamps'})+'\n');}
  else if(event.name==='safe_receipt'&&event.args.assetId==='fixture'){toolEffects.push('receipt');child.stdin.write(JSON.stringify({type:'result',id:event.id,ok:true,text:'RECEIPT_OK'})+'\n');}
  else{toolEffects.push('unexpected');child.stdin.write(JSON.stringify({type:'result',id:event.id,ok:false,text:'Denied'})+'\n');}
 }else if(event.type==='ready'){readyMs=performance.now()-t;readyRss=event.rss;}else if(event.type==='done'){result=event;child.stdin.end();}}});
 if(cancel)cancelReady=()=>child.stdin.write(JSON.stringify({type:'cancel'})+'\n');
 child.stdin.write(JSON.stringify(p)+'\n');
 const timer=setTimeout(()=>{child.kill('SIGKILL')},30000);
 const code=await new Promise(r=>child.on('close',r));clearTimeout(timer);cancelReady=undefined;
 assert.ok(result,JSON.stringify({code,err:err.slice(-3000),output:output.slice(-3000)}));
 runs.push({prompt:p.prompt,action:p.action??'turn',elapsedMs:performance.now()-t,readyMs,readyRss,...result});return result;
}
try{
 let r=await run(payload('EARLY_CREATIVE_GOAL: preserve exact timings. TOOL_REQUEST'));
 assert.equal(r.ok,true,JSON.stringify(r));assert.deepEqual(toolEffects,['skill','receipt']);assert.equal(r.calls,2);assert.equal(r.rounds,3);assert.ok(r.events.includes('tool_execution_end'));const sessionId=r.sessionId;
 r=await run(payload('IMAGE_BLIND',conf(),{images:[{mimeType:'image/png',data}],imageGrant:true}));assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.sessionId,sessionId);assert.equal(r.summary,'IMAGE_RECEIVED');
 r=await run(payload('NO_IMAGE_REPLAY'));assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.sessionId,sessionId);assert.equal(r.summary,'NO_REPLAY_CONFIRMED');
 let before=requestCount;r=await run(payload('IMAGE_BLIND',conf('mock-a',0,'unknown'),{images:[{mimeType:'image/png',data}],imageGrant:true}));assert.equal(r.ok,false);assert.equal(requestCount,before);
 r=await run(payload('IMAGE_BLIND',conf(),{images:[{mimeType:'image/png',data}],imageGrant:false}));assert.equal(r.ok,false);assert.equal(requestCount,before);
 const broken='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR5cAAAAASUVORK5CYII=';
 r=await run(payload('IMAGE_BLIND',conf(),{images:[{mimeType:'image/png',data:broken}],imageGrant:true}));assert.equal(r.ok,false);assert.equal(requestCount,before);
 r=await run(payload('TOOL_IMAGE_CHECK',conf(),{scope:{root:path.join(root,'profile'),id:'tool-image-fixture'},toolImageGrant:true}));assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.summary,'TOOL_IMAGE_RECEIVED');assert.equal(r.rounds,2);
 before=requestCount;r=await run(payload('TOOL_IMAGE_CHECK',conf(),{scope:{root:path.join(root,'profile'),id:'tool-image-withheld'}}));assert.equal(r.ok,false,JSON.stringify(r));assert.equal(requestCount-before,1);
 for(let i=0;i<5;i++){r=await run(payload('Additional bounded context '+i+' '+ 'caption '.repeat(90)));assert.equal(r.ok,true,JSON.stringify(r));}
 before=requestCount;r=await run(payload('',conf(),{action:'compact'}));assert.equal(r.ok,false);assert.equal(requestCount,before);
 compactionMode=true;r=await run(payload('',conf(),{action:'compact',compactionGrant:true}));compactionMode=false;assert.equal(r.ok,true,JSON.stringify(r));assert.ok(r.compaction);assert.ok(r.rounds<=2);
 const expectedPreviousBinding={providerKey:'fixture-a',model:'mock-a',revision:1,bindingVersion:0,protocol:'openai-chat',endpointHash:createHash('sha256').update(JSON.stringify([base,'openai-chat','api-key'])).digest('hex')};
 before=requestCount;r=await run(payload('SWITCH_CHECK',conf('mock-b',1,'unknown','fixture-b')));assert.equal(r.ok,false);assert.equal(requestCount,before);
 r=await run(payload('SWITCH_CHECK',conf('mock-b',1,'unknown','fixture-b'),{expectedPreviousBinding}));assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.sessionId,sessionId);assert.equal(r.summary,'SWITCH_OK');
 before=requestCount;r=await run(payload('ATTACK_BASH',conf('mock-b',1,'unknown','fixture-b')));assert.equal(r.ok,false,JSON.stringify(r));assert.equal(requestCount-before,1);assert.deepEqual(toolEffects,['skill','receipt','image-preview','image-preview']);
 before=requestCount;r=await run(payload('ECHO_KEY',conf('mock-b',1,'unknown','fixture-b')));assert.equal(r.ok,false);assert.match(r.summary,/credential material/);assert.equal(requestCount-before,1);
 before=requestCount;r=await run(payload('CANCEL_ME',conf('mock-b',1,'unknown','fixture-b')),{cancel:true});assert.equal(r.ok,false);assert.equal(r.cancelled,true);assert.equal(requestCount-before,1);
 r=await run(payload('LEGACY_CHECK',conf(),{scope:{root:path.join(root,'profile'),id:'legacy-import'},history:[{role:'user',content:'LEGACY_SOURCE_FACT'},{role:'assistant',content:'Legacy discussion only'}]}));assert.equal(r.ok,true);assert.equal(r.summary,'LEGACY_OK');
 const legacySession=r.sessionId;r=await run(payload('LEGACY_CHECK',conf(),{scope:{root:path.join(root,'profile'),id:'legacy-import'},history:[{role:'user',content:'SHOULD_NOT_DUPLICATE'}]}));assert.equal(r.ok,true);assert.equal(r.sessionId,legacySession);
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'profile','home-fixture','session-binding.json'),'utf8'));
 const actual=fs.readFileSync(path.join(root,'profile','home-fixture','sessions',manifest.file),'utf8');
 assert.ok(actual.includes('EARLY_CREATIVE_GOAL'));assert.ok(actual.includes('compaction'));assert.ok(!actual.includes('fake-local-SDK-only'));
 for(const rel of fs.readdirSync(path.join(root,'profile'),{recursive:true})){const f=path.join(root,'profile',rel);if(fs.statSync(f).isFile())assert.ok(!fs.readFileSync(f).includes('fake-local-SDK-only'),'credential not stored: '+rel);}
 console.log(JSON.stringify({requestCount,toolEffects,sessionId,runs: runs.map(({prompt,action,ok,cancelled,rounds,calls,events,entries,compaction,startupMs,rss,maxRssKiB,elapsedMs,readyMs,readyRss,summary})=>({prompt:prompt?.slice(0,60),action,ok,cancelled,rounds,calls,events,entries,compaction,startupMs,rss,maxRssKiB,elapsedMs,readyMs,readyRss,summary:summary?.slice(0,80)})),imageBlind:true,priorImageNotResent:true,rebindNoFallback:true,rawHistoryPreserved:true,actualCredentialAbsent:true}));
}finally{server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(root,{recursive:true,force:true});}
