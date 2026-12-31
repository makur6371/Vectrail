import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {beforeEach,afterEach,describe,it,expect} from 'vitest';
import {saveProvider,listProviders,selectProvider,deleteProvider,clearTemporaryProviderKeys,setProviderSecretStorage} from '../src/main/providerProfiles';
import {listProviderModels,cancelProviderModels} from '../src/main/providerCatalog';
import {providerConnection} from '../src/main/providerConnection';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {ProjectStore} from '../src/main/state';
import {saveCloudAiConfig,resolveCloudAsrConfig} from '../src/main/settings';
import type {ProviderDraft,ProviderProtocol} from '../src/shared/providerProfiles';
let cache:string, previous:string|undefined;
const servers:http.Server[]=[];
type Call={url:string;method:string;headers:http.IncomingHttpHeaders;body:any};
async function server(fn:(call:Call,res:http.ServerResponse)=>void){
 const calls:Call[]=[];
 const s=http.createServer(async(req,res)=>{let raw='';for await(const x of req)raw+=String(x);let body:any;try{body=raw?JSON.parse(raw):undefined;}catch{}const call={url:req.url??'',method:req.method??'',headers:req.headers,body};calls.push(call);fn(call,res);});
 servers.push(s);await new Promise<void>(r=>s.listen(0,'127.0.0.1',r));
 return {url:'http://127.0.0.1:'+(s.address() as {port:number}).port,calls};
}
const draft=(name:string,baseUrl:string,protocol:ProviderProtocol,apiKey:string|undefined='fake-fixture-key'):ProviderDraft=>({name,baseUrl,protocol,authKind:'api-key',apiKey,models:['mock-model'],source:'manual'});
const sse=(res:http.ServerResponse,v:any,event?:string)=>res.write((event?'event: '+event+'\n':'')+'data: '+JSON.stringify(v)+'\n\n');
function chat(res:http.ServerResponse,first:boolean){
 const chunk=(delta:any,finish_reason:null|string=null)=>sse(res,{id:'chat-fixture',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason}]});
 if(first){chunk({role:'assistant',tool_calls:[{index:0,id:'tool_fixture',type:'function',function:{name:'add_title',arguments:JSON.stringify({text:'Protocol proof',start:0,duration:2,track:'V1'})}}]});chunk({},'tool_calls');}else{chunk({role:'assistant',content:'Tool completed.'});chunk({},'stop');}res.end('data: [DONE]\n\n');
}
function responses(res:http.ServerResponse,first:boolean){
 const event=(type:string,params:any)=>sse(res,{type,...params},type);
 const response={id:'resp_fixture_'+(first?'1':'2'),object:'response',model:'mock-model',status:'in_progress',output:[],created_at:1};
 event('response.created',{response});
 if(first){
 const item={type:'function_call',id:'fc_fixture',call_id:'call_fixture',name:'add_title',arguments:'',status:'in_progress'};
 event('response.output_item.added',{output_index:0,item});
 const args=JSON.stringify({text:'Protocol proof',start:0,duration:2,track:'V1'});
 event('response.function_call_arguments.delta',{output_index:0,item_id:item.id,delta:args});
 event('response.function_call_arguments.done',{output_index:0,item_id:item.id,arguments:args});
 const done={...item,arguments:args,status:'completed'};
 event('response.output_item.done',{output_index:0,item:done});
 event('response.completed',{response:{...response,status:'completed',output:[done],usage:{input_tokens:10,output_tokens:10,total_tokens:20}}});
 }else{
 const item={id:'msg_fixture',type:'message',role:'assistant',status:'in_progress',content:[]};
 event('response.output_item.added',{output_index:0,item});
 event('response.output_text.delta',{output_index:0,item_id:item.id,content_index:0,delta:'Tool completed.'});
 const done={...item,status:'completed',content:[{type:'output_text',text:'Tool completed.',annotations:[]}]};
 event('response.output_item.done',{output_index:0,item:done});event('response.completed',{response:{...response,status:'completed',output:[done],usage:{input_tokens:10,output_tokens:5,total_tokens:15}}});
 }res.end();
}
function anthropic(res:http.ServerResponse,first:boolean){
 const event=(type:string,params:any)=>sse(res,{type,...params},type);
 event('message_start',{message:{id:'msg_fixture',type:'message',role:'assistant',content:[],model:'mock-model',stop_reason:null,stop_sequence:null,usage:{input_tokens:10,output_tokens:0}}});
 if(first){
 event('content_block_start',{index:0,content_block:{type:'tool_use',id:'tool_fixture',name:'add_title',input:{}}});
 event('content_block_delta',{index:0,delta:{type:'input_json_delta',partial_json:JSON.stringify({text:'Protocol proof',start:0,duration:2,track:'V1'})}});
 }else{event('content_block_start',{index:0,content_block:{type:'text',text:''}});event('content_block_delta',{index:0,delta:{type:'text_delta',text:'Tool completed.'}});}
 event('content_block_stop',{index:0});
 event('message_delta',{delta:{stop_reason:first?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:8}});
 event('message_stop',{});res.end();
}
function gemini(res:http.ServerResponse,first:boolean){
 const part=first?{functionCall:{name:'add_title',args:{text:'Protocol proof',start:0,duration:2,track:'V1'}}}:{text:'Tool completed.'};
 sse(res,{candidates:[{content:{role:'model',parts:[part]},finishReason:'STOP',index:0}],usageMetadata:{promptTokenCount:10,candidatesTokenCount:10,totalTokenCount:20},modelVersion:'mock-model'});res.end();
}
beforeEach(()=>{previous=process.env.VECTRAIL_CACHE_DIR;cache=fs.mkdtempSync(path.join(os.tmpdir(),'vt-protocol-fixture-'));process.env.VECTRAIL_CACHE_DIR=cache;setProviderSecretStorage(undefined);clearTemporaryProviderKeys();});
afterEach(async()=>{for(const s of servers.splice(0)){s.closeAllConnections();await new Promise<void>(r=>s.close(()=>r()));}clearTemporaryProviderKeys();setProviderSecretStorage(undefined);if(previous===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=previous;fs.rmSync(cache,{recursive:true,force:true});});
const protocols=['openai-chat','openai-responses','anthropic-messages','gemini-native'] as const;
describe('Pinned Pi stream protocol fixtures: real ProjectStore mutations',()=>{
 for(const protocol of protocols)it(protocol+' executes real tool and returns result via exact wire route',async()=>{
  let rounds=0;const mock=await server((_c,res)=>{rounds++;res.writeHead(200,{'Content-Type':'text/event-stream'});(protocol==='openai-chat'?chat:protocol==='openai-responses'?responses:protocol==='anthropic-messages'?anthropic:gemini)(res,rounds===1)});
  const p=saveProvider({...draft(protocol,mock.url+(protocol==='gemini-native'?'/v1beta':'/v1'),protocol),...(protocol==='openai-responses'?{authKind:'bearer-token' as const}:{})});
  selectProvider(p.id,'mock-model');
  const store=new ProjectStore(),manager=new AgentSessionManager(store);
  const outcome=await manager.sendTurn({provider:'cloud',prompt:'Add protocol proof title',selectedClipIds:[]});
  expect(outcome.status,JSON.stringify(outcome.items)).toBe('idle');
  expect(store.project.clips[0]?.text?.string).toBe('Protocol proof');
  expect(mock.calls.length).toBe(2);
  const wanted=protocol==='openai-chat'?'/v1/chat/completions':protocol==='openai-responses'?'/v1/responses':protocol==='anthropic-messages'?'/v1/messages?beta=true':'/v1beta/models/mock-model:streamGenerateContent?alt=sse';
  expect(mock.calls.map(c=>c.url)).toEqual([wanted,wanted]);
  for(const c of mock.calls){
   expect(c.method).toBe('POST');
   if(protocol==='anthropic-messages'){expect(c.headers['x-api-key']).toBe('fake-fixture-key');expect(c.headers.authorization).toBeUndefined();expect(c.headers['anthropic-version']).toBeTruthy();}
   else if(protocol==='gemini-native'){expect(c.headers['x-goog-api-key']).toBe('fake-fixture-key');expect(c.headers.authorization).toBeUndefined();}
   else expect(c.headers.authorization).toBe('Bearer fake-fixture-key');
   expect(JSON.stringify(c)).not.toContain('vectrail-internal-auth-placeholder');
  }
  expect(JSON.stringify(mock.calls[1].body)).toMatch(protocol==='openai-chat'?/"role":"tool"/:protocol==='openai-responses'?/function_call_output/:protocol==='anthropic-messages'?/tool_result/:/functionResponse/);
  if(protocol==='openai-responses')expect(mock.calls[0].body.store).toBe(false);
 },20000);
 for(const protocol of ['openai-responses','anthropic-messages','gemini-native'] as const)it(protocol+' explicit loopback no-key never transmits SDK placeholder or auth headers',async()=>{
  let rounds=0;
  const mock=await server((_c,res)=>{rounds++;res.writeHead(200,{'Content-Type':'text/event-stream'});(protocol==='openai-responses'?responses:protocol==='anthropic-messages'?anthropic:gemini)(res,rounds===1)});
  const p=saveProvider({...draft('No-key '+protocol,mock.url+(protocol==='gemini-native'?'/v1beta':'/v1'),protocol),apiKey:undefined,authKind:'none-loopback'});
  selectProvider(p.id,'mock-model');const store=new ProjectStore(),manager=new AgentSessionManager(store);
  const result=await manager.sendTurn({provider:'cloud',prompt:'Add proof title',selectedClipIds:[]});
  expect(result.status,JSON.stringify(result.items)).toBe('idle');expect(mock.calls).toHaveLength(2);
  for(const c of mock.calls){expect(c.headers.authorization).toBeUndefined();expect(c.headers['x-api-key']).toBeUndefined();expect(c.headers['x-goog-api-key']).toBeUndefined();expect(JSON.stringify(c)).not.toContain('vectrail-internal-auth-placeholder');}
 },20000);
 it('explicit keyless loopback persists and sends no auth; rejects remote/redirect and no fallbacks',async()=>{
  let rounds=0;const mock=await server((_,res)=>{rounds++;res.writeHead(200,{'Content-Type':'text/event-stream'});chat(res,rounds===1)});
  const p=saveProvider({...draft('No key',mock.url+'/v1','openai-chat'),apiKey:undefined,authKind:'none-loopback'});
  expect(p.credentialStatus).toBe('not-required');clearTemporaryProviderKeys();expect(listProviders().profiles.find(x=>x.id===p.id)?.credentialStatus).toBe('not-required');
  selectProvider(p.id,'mock-model');
  const store=new ProjectStore(),manager=new AgentSessionManager(store);
  const out=await manager.sendTurn({provider:'cloud',prompt:'Add title',selectedClipIds:[]});expect(out.status).toBe('idle');
  expect(mock.calls.every(c=>!c.headers.authorization&&!c.headers['x-api-key']&&!c.headers['x-goog-api-key'])).toBe(true);
  expect(()=>providerConnection('https://example.invalid/v1','openai-chat','none-loopback')).toThrow(/No-key/);
  expect(()=>providerConnection('http://127.1/v1','openai-chat','none-loopback')).toThrow();
  const target=await server((_,res)=>res.end('unexpected'));
  const redirect=await server((_,res)=>res.writeHead(307,{location:target.url+'/v1/chat/completions'}).end());
  const r=saveProvider({...draft('Redirect',redirect.url+'/v1','openai-chat'),authKind:'none-loopback',apiKey:undefined});
  selectProvider(r.id,'mock-model');
  const failed=await manager.sendTurn({provider:'cloud',prompt:'Redirect',selectedClipIds:[]});
  expect(failed.status).toBe('error');expect(target.calls).toHaveLength(0);expect(redirect.calls).toHaveLength(1);expect(mock.calls).toHaveLength(2);
 },20000);
 it('authenticated model redirect is refused before sending selected key to another host',async()=>{
  const target=await server((_,res)=>res.end('unexpected'));
  const redirect=await server((_,res)=>res.writeHead(307,{location:target.url+'/v1/responses'}).end());
  const p=saveProvider(draft('Keyed redirect',redirect.url+'/v1','openai-responses'));selectProvider(p.id,'mock-model');
  const result=await new AgentSessionManager(new ProjectStore()).sendTurn({provider:'cloud',prompt:'No redirect',selectedClipIds:[]});
  expect(result.status).toBe('error');expect(redirect.calls).toHaveLength(1);expect(redirect.calls[0].headers.authorization).toBe('Bearer fake-fixture-key');expect(target.calls).toHaveLength(0);
 },20000);
 it('provider cannot echo actual credential to renderer across SSE deltas or put it in an edit tool',async()=>{
  const echo=await server((_,res)=>{res.writeHead(200,{'Content-Type':'text/event-stream'});
    const event=(delta:any,reason:null|string=null)=>sse(res,{id:'echo',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason:reason}]});
    event({role:'assistant',content:'fake-fixture-'});event({content:'key'});event({},'stop');res.end('data: [DONE]\n\n');
  });
  const p=saveProvider(draft('Echo',echo.url+'/v1','openai-chat'));selectProvider(p.id,'mock-model');
  const store=new ProjectStore(),manager=new AgentSessionManager(store);const result=await manager.sendTurn({provider:'cloud',prompt:'Answer',selectedClipIds:[]});
  expect(result.status).toBe('idle');expect(JSON.stringify(result.items)).not.toContain('fake-fixture-key');expect(JSON.stringify(result.items)).toContain('[REDACTED]');
  const tool=await server((_,res)=>{res.writeHead(200,{'Content-Type':'text/event-stream'});sse(res,{id:'secret',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,id:'tainted',type:'function',function:{name:'add_title',arguments:JSON.stringify({text:'fake-fixture-key',start:0,duration:2})}}]},finish_reason:null}]});sse(res,{id:'secret',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta:{},finish_reason:'tool_calls'}]});res.end('data: [DONE]\n\n');});
  const t=saveProvider(draft('Unsafe tool',tool.url+'/v1','openai-chat'));selectProvider(t.id,'mock-model');const rejected=await manager.sendTurn({provider:'cloud',prompt:'Add title',selectedClipIds:[]});
  expect(rejected.status).toBe('error');expect(JSON.stringify(rejected.items)).not.toContain('fake-fixture-key');expect(store.project.clips).toHaveLength(0);
 },20000);
 it('failed authenticated model HTTP500 does not retry or fallback to another account',async()=>{
  const fail=await server((_,res)=>res.writeHead(500).end('server failure')),other=await server((_,res)=>res.writeHead(500).end('unexpected'));
  const a=saveProvider(draft('Broken',fail.url+'/v1','openai-responses')),b=saveProvider(draft('Other',other.url+'/v1','openai-chat'));
  const manager=new AgentSessionManager(new ProjectStore());selectProvider(b.id,'mock-model');
  const out=await manager.sendTurn({provider:'cloud',model:'vp:'+encodeURIComponent(a.id)+':mock-model',prompt:'No fallback',selectedClipIds:[]});
  expect(out.status).toBe('error');expect(fail.calls).toHaveLength(1);expect(other.calls).toHaveLength(0);
 },20000);
});
describe('Read-only catalog, pagination, credential routing',()=>{
 for(const protocol of protocols)it(protocol+' GET catalog with dedupe and supported pagination, no save or inference',async()=>{
  let pages=0;const mock=await server((_c,res)=>{pages++;res.setHeader('content-type','application/json');
   if(protocol==='gemini-native')res.end(JSON.stringify({models:pages===1?[{name:'models/mock-model',displayName:'Mock',supportedGenerationMethods:['generateContent']},{name:'models/embedding',supportedGenerationMethods:['embedContent']}]:[{name:'models/mock-model',supportedGenerationMethods:['generateContent']},{name:'models/second',supportedGenerationMethods:['generateContent']}],...(pages===1?{nextPageToken:'page2'}:{})}));
   else res.end(JSON.stringify({data:pages===1?[{id:'mock-model'}]:[{id:'mock-model'},{id:'second'}],has_more:pages===1,last_id:'page2'}));
  });
  const result=await listProviderModels({...draft('Unsaved',mock.url+(protocol==='gemini-native'?'/v1beta':'/v1'),protocol),models:[],enabled:false},protocol);
  expect(result.error).toBeUndefined();expect(result.models.map(m=>m.id)).toEqual(['mock-model','second']);
  expect(mock.calls.map(c=>c.method)).toEqual(['GET','GET']);
  expect(mock.calls[1].url).toBe((protocol==='gemini-native'?'/v1beta/models?pageToken=':protocol==='anthropic-messages'?'/v1/models?after_id=':'/v1/models?after=')+'page2');
  if(protocol==='gemini-native')expect(mock.calls[0].headers['x-goog-api-key']).toBe('fake-fixture-key');
  else if(protocol==='anthropic-messages')expect(mock.calls[0].headers['x-api-key']).toBe('fake-fixture-key');
  else expect(mock.calls[0].headers.authorization).toBe('Bearer fake-fixture-key');
  expect(listProviders().profiles).toHaveLength(1);
 });
 it('saved credentials only reused unchanged; malformed, HTTP401, cancellation, redirects never overwrite draft or leak server text',async()=>{
  const malformed=await server((_,res)=>res.end('secret fake-fixture-key invalid json')), unauthorized=await server((_,res)=>res.writeHead(401).end('fake-fixture-key'));
  const p=saveProvider(draft('Persisted',malformed.url+'/v1','openai-chat'));
  const d={...draft('Persisted',malformed.url+'/v1','openai-chat'),id:p.id,apiKey:undefined};
  const bad=await listProviderModels(d,'bad');expect(bad.error).toBe('Invalid model catalog JSON.');expect(malformed.calls[0].headers.authorization).toBe('Bearer fake-fixture-key');
  const changed=await listProviderModels({...d,baseUrl:unauthorized.url+'/v1'},'changed');expect(changed.error).toMatch(/updated endpoint/);expect(unauthorized.calls).toHaveLength(0);
  const auth=await listProviderModels(draft('Unauthorized',unauthorized.url+'/v1','openai-chat'),'unauth');expect(auth.error).toMatch(/HTTP 401/);expect(JSON.stringify(auth)).not.toContain('fake-fixture-key');
  const second=await server((_,res)=>res.end('unexpected'));const redirect=await server((_,res)=>res.writeHead(302,{location:second.url+'/models'}).end());
  const red=await listProviderModels(draft('redirect',redirect.url+'/v1','openai-chat'),'red');expect(red.error).toMatch(/unavailable/);expect(second.calls).toHaveLength(0);
  const pending=await server(()=>{});const promise=listProviderModels(draft('pending',pending.url+'/v1','openai-chat'),'cancel');
  for(let i=0;i<30&&!pending.calls.length;i++)await new Promise(r=>setTimeout(r,10));
  expect(cancelProviderModels('cancel')).toBe(true);expect((await promise).cancelled).toBe(true);
  expect(listProviders().profiles.find(x=>x.id===p.id)?.models).toEqual(['mock-model']);
 });
 it('explicit keyless catalog GET has no authentication, remote no-key refused, credential-like response content filtered',async()=>{
  const mock=await server((_,res)=>res.end(JSON.stringify({data:[{id:'mock-model'},{id:'fake-fixture-key'},{id:'ok-model',display_name:'fake-fixture-key'}]})));
  const local=await listProviderModels({...draft('No-key catalog',mock.url+'/v1','openai-chat'),apiKey:undefined,authKind:'none-loopback'},'local');
  expect(local.error).toBeUndefined();expect(mock.calls[0].headers.authorization).toBeUndefined();
  const remote=await listProviderModels({...draft('Remote','https://example.invalid/v1','openai-chat'),apiKey:undefined,authKind:'none-loopback'},'remote');expect(remote.error).toMatch(/No-key/);
  const filtered=await listProviderModels(draft('Keyed',mock.url+'/v1','openai-chat'),'filtered');expect(filtered.models.map(m=>m.id)).toEqual(['mock-model','ok-model']);expect(JSON.stringify(filtered)).not.toContain('fake-fixture-key');
 });
 it('migration and protocol switch preserve existing ASR/Voice configuration',()=>{
  saveCloudAiConfig({baseUrl:'https://legacy.invalid/v1',apiKey:'legacy-key',model:'legacy-model',asrModel:'separate-ASR'});
  const before=resolveCloudAsrConfig();const legacy=listProviders().profiles[0];expect(legacy.protocol).toBe('openai-chat');
  expect(()=>saveProvider({...draft('Legacy API','https://legacy.invalid/v1','openai-responses'),id:legacy.id,apiKey:undefined})).toThrow(/protocol or authentication changed/);
  const p=saveProvider(draft('New provider','https://new.invalid/v1','openai-responses'));selectProvider(p.id,'mock-model');expect(resolveCloudAsrConfig()).toEqual(before);
  deleteProvider(p.id);expect(resolveCloudAsrConfig()).toEqual(before);
 });
});
