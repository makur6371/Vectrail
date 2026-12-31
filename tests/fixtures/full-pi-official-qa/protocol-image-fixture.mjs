import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import http from 'node:http';import {spawn} from 'node:child_process';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-pi-proto-')),home=path.join(root,'home');fs.mkdirSync(home);
const img='iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGP8KqnLQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYAEuYBa4e863oAAAAASUVORK5CYII=';
const cases=['openai-chat','openai-responses','anthropic-messages','gemini-native'],calls=[];
const sse=(res,v,event)=>res.write((event?'event: '+event+'\n':'')+'data: '+JSON.stringify(v)+'\n\n');
let current;
function complete(res,protocol,model){
 res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
 if(protocol==='openai-chat'){
  const chunk=(delta,finish_reason=null)=>sse(res,{id:'chat',object:'chat.completion.chunk',created:1,model,choices:[{index:0,delta,finish_reason}]});chunk({role:'assistant',content:'Image protocol verified.'});chunk({},'stop');return res.end('data: [DONE]\n\n');
 }
 if(protocol==='openai-responses'){
  const event=(type,params)=>sse(res,{type,...params},type);
  const response={id:'resp_fixture_1',object:'response',model,status:'in_progress',output:[],created_at:1};event('response.created',{response});
  const item={id:'msg_fixture',type:'message',role:'assistant',status:'in_progress',content:[]};event('response.output_item.added',{output_index:0,item});event('response.output_text.delta',{output_index:0,item_id:item.id,content_index:0,delta:'Image protocol verified.'});const done={...item,status:'completed',content:[{type:'output_text',text:'Image protocol verified.',annotations:[]}]};event('response.output_item.done',{output_index:0,item:done});event('response.completed',{response:{...response,status:'completed',output:[done],usage:{input_tokens:10,output_tokens:5,total_tokens:15}}});return res.end();
 }
 if(protocol==='anthropic-messages'){
  const event=(type,params)=>sse(res,{type,...params},type);
  event('message_start',{message:{id:'msg_fixture',type:'message',role:'assistant',content:[],model,stop_reason:null,stop_sequence:null,usage:{input_tokens:10,output_tokens:0}}});event('content_block_start',{index:0,content_block:{type:'text',text:''}});event('content_block_delta',{index:0,delta:{type:'text_delta',text:'Image protocol verified.'}});event('content_block_stop',{index:0});event('message_delta',{delta:{stop_reason:'end_turn',stop_sequence:null},usage:{output_tokens:8}});event('message_stop',{});return res.end();
 }
 sse(res,{candidates:[{content:{role:'model',parts:[{text:'Image protocol verified.'}]},finishReason:'STOP',index:0}],usageMetadata:{promptTokenCount:10,candidatesTokenCount:10,totalTokenCount:20},modelVersion:model});res.end();
}
const server=http.createServer(async(req,res)=>{
 let raw='';for await(const b of req)raw+=b;const body=JSON.parse(raw);
 calls.push({url:req.url,headers:req.headers,body,protocol:current.protocol});
 if(current.redirect){res.writeHead(307,{location:'/never-follow'});return res.end();}
 complete(res,current.protocol,'mock-image');
});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
async function run(protocol,opts={}){
 current={protocol,redirect:opts.redirect};const authKind=opts.noKey?'none-loopback':protocol==='openai-responses'?'bearer-token':'api-key';
 const payload={type:'run',scope:{root:path.join(root,'profile'),id:'scope-'+protocol+(opts.noKey?'-keyless':'')+(opts.redirect?'-redirect':'')},config:{providerKey:'provider-'+protocol,model:'mock-image',revision:1,bindingVersion:0,protocol,baseUrl:base+(protocol==='gemini-native'?'/v1beta':'/v1'),authKind,apiKey:opts.noKey?'':'fake-protocol-key',imageCapability:'verified'},tools:[],systemPrompt:'Fixture image test.',prompt:'Inspect attached image',images:[{mimeType:'image/png',data:img}],imageGrant:true};
 const child=spawn(process.execPath,[path.resolve('full-session-worker.mjs')],{cwd:process.cwd(),env:{PATH:process.env.PATH,HOME:home,PI_CODING_AGENT_DIR:home,XDG_CONFIG_HOME:home,XDG_CACHE_HOME:home},stdio:['pipe','pipe','pipe']});
 let output='',err='',final;
 child.stderr.on('data',b=>err+=b);child.stdout.on('data',b=>{output+=b;for(const l of output.split('\n')){try{let e=JSON.parse(l);if(e.type==='done'){final=e;child.stdin.end();}}catch{}}});
 child.stdin.write(JSON.stringify(payload)+'\n');const timer=setTimeout(()=>child.kill('SIGKILL'),20000);const code=await new Promise(r=>child.on('close',r));clearTimeout(timer);assert.ok(final,JSON.stringify({code,output,err:err.slice(-2000)}));return final;
}
try{
 for(const protocol of cases){
  const before=calls.length,result=await run(protocol);assert.equal(result.ok,true,JSON.stringify(result));assert.equal(calls.length-before,1);const request=calls.at(-1),text=JSON.stringify(request.body);assert.ok(text.includes(img),protocol+' exact valid PNG bytes must be in actual HTTP body');assert.ok(!text.includes('vectrail-internal-auth-placeholder'));
  if(protocol==='openai-chat')assert.ok(text.includes('image_url'));
  else if(protocol==='openai-responses'){assert.ok(text.includes('input_image'));assert.equal(request.body.store,false);}
  else if(protocol==='anthropic-messages'){assert.ok(text.includes('base64'));assert.equal(request.headers['x-api-key'],'fake-protocol-key');assert.equal(request.headers.authorization,undefined);}
  else {assert.ok(text.includes('inlineData'));assert.equal(request.headers['x-goog-api-key'],'fake-protocol-key');assert.equal(request.headers.authorization,undefined);}
  const keyless=await run(protocol,{noKey:true});assert.equal(keyless.ok,true,JSON.stringify(keyless));const k=calls.at(-1);assert.equal(k.headers.authorization,undefined);assert.equal(k.headers['x-api-key'],undefined);assert.equal(k.headers['x-goog-api-key'],undefined);
  console.log(protocol+': actual image bytes + keyed/keyless authorization verified');
 }
 const before=calls.length,r=await run('openai-chat',{redirect:true});assert.equal(r.ok,false);assert.equal(calls.length-before,1);assert.ok(!calls.some(c=>c.url==='/never-follow'));
 console.log(JSON.stringify({protocols:cases.length,requests:calls.length,redirectRefused:true,allImageBytesExact:true}));
}finally{server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(root,{recursive:true,force:true});}
