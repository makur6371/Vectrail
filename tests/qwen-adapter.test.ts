import { beforeAll,afterAll,describe,it,expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import {QwenCliAdapter,QWEN_DENIED_NATIVE_TOOLS,qwenLaunchArgs,qwenProfileEnvironment,qwenProfilePolicyReady,type QwenTurnRequest} from '../src/main/magic/qwenAdapter';

describe('Qwen scoped ACP admission',()=>{
 it('pins native exclusions, never uses workflow flag or permissive approval',()=>{
  const args=qwenLaunchArgs();expect(args).toContain('--acp');expect(args).toContain('--safe-mode');expect(args).not.toContain('--workflow-mode');
  for(const n of ['exec','run_shell_command','read_file','write_file','web_fetch','agent','tool_call','create_project','propose_goal'])expect(QWEN_DENIED_NATIVE_TOOLS).toContain(n);
  expect(args).not.toContain('yolo');expect(args).toContain('default');
 });
 it('isolates native auth profile and drops provider keys and ambient node flags',()=>{
  const root=path.join(os.tmpdir(),'vt-fake-profile');
  const e=qwenProfileEnvironment(root,{OPENAI_API_KEY:'secret',QWEN_HOME:'/user',NODE_OPTIONS:'--require unsafe',PATH:'/usr/bin',HOME:'/user'});
  expect(e.OPENAI_API_KEY).toBeUndefined();expect(e.NODE_OPTIONS).toBeUndefined();expect(e.QWEN_HOME).toBe(path.join(root,'home'));expect(e.QWEN_DISABLE_AUTO_TITLE).toBe('1');
 });
 it('does not launch unbound runtime or accept tokenless scope',async()=>{
  const a=new QwenCliAdapter();const abort=new AbortController();const r=await a.runTurn({prompt:'fixture',signal:abort.signal,callbacks:{onAssistantDelta:()=>{},onExternalSessionId:()=>{},requestApproval:async()=> 'declined'}});
  expect(r.ok).toBe(false);expect(r.error).toContain('authorization');
 });
});

const bundle=process.env.VECTRAIL_QWEN_FIXTURE_BUNDLE;
describe.skipIf(!bundle)('real pinned Qwen CLI, synthetic loopback only',()=>{
 let root:string,server:http.Server,port:number,toolScript:string,capability:string,marker:string;
 const requests:{tools:string[];model:string}[]=[];
 const toolCalls:string[]=[];
 let mode:'tools'|'hold'='tools';
 let adapter:QwenCliAdapter;
 let target:{binaryPath:string;argsPrefix:string[];version:string;executableIdentity:string};
 const callbacks=()=>({onAssistantDelta:()=>{},onExternalSessionId:()=>{},requestApproval:async()=> 'declined' as const,onToolEvent:(e:any)=>{if(e.status==='done')toolCalls.push(e.toolName);}});
 function makeReq(externalSessionId?:string, signal=new AbortController().signal):QwenTurnRequest {
  return {prompt:'Use the attached test_echo tool exactly once, then finish.',signal,model:'fixture-model(openai)',externalSessionId,externalScopeId:'fixture-director-project',roleAllowedTools:['test_echo'],externalBinding:{runtimeId:'qwen',version:'0.36.1',executableIdentity:target.executableIdentity,configGeneration:1,providerModel:'fixture-model(openai)',binaryPath:target.binaryPath,resolvedLaunchTarget:{binaryPath:target.binaryPath,argsPrefix:[...target.argsPrefix]},candidateId:'fixture-candidate',bindingId:'fixture-binding',recipientFingerprint:'fixture-recipient',resumeVerified:true},mcpPort:port,mcpDraftCapabilityFile:capability,callbacks:callbacks()};
 }
 beforeAll(async()=>{
  root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-qwen-fixture-'));fs.mkdirSync(path.join(root,'home'),{mode:0o700});
  capability=path.join(root,'cap');fs.writeFileSync(capability,'a'.repeat(64),{mode:0o600});
  marker=path.join(root,'list-receipt');toolScript=path.join(root,'mcp.cjs');
  fs.writeFileSync(toolScript,`const fs=require('node:fs'),rl=require('node:readline').createInterface({input:process.stdin});rl.on('line',l=>{const j=JSON.parse(l);if(j.id===undefined)return;let result={};if(j.method==='initialize')result={protocolVersion:j.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}};else if(j.method==='tools/list'){result={tools:[{name:'test_echo',description:'Echo fixture',inputSchema:{type:'object',properties:{text:{type:'string'}},required:['text']}}]};fs.writeFileSync(process.argv[2], 'listed');}else if(j.method==='tools/call'){result={content:[{type:'text',text:'fixture tool ok'}]};}console.log(JSON.stringify({jsonrpc:'2.0',id:j.id,result}));});`);
  server=http.createServer((req,res)=>{
    if(req.method==='GET'){res.writeHead(200,{'content-type':'application/json'});res.end('{}');return;}
    const chunks:Buffer[]=[];req.on('data',c=>chunks.push(c));req.on('end',()=>{
      const b=JSON.parse(Buffer.concat(chunks).toString());const tools=(b.tools??[]).map((v:any)=>v.function?.name);requests.push({tools,model:b.model});
      if(mode==='hold'){res.writeHead(200,{'content-type':'text/event-stream'});return;}
      const msgs=b.messages??[];const last=msgs.at(-1);const done=last?.role==='tool';const tool=tools.find((v:string)=>v==='mcp__vectrail__test_echo');
      const delta=tool&&!done?{role:'assistant',tool_calls:[{index:0,id:'call_'+requests.length,type:'function',function:{name:tool,arguments:'{"text":"fixture"}'}}]}:{role:'assistant',content:'Fixture complete.'};
      const reason=tool&&!done?'tool_calls':'stop';
      if(b.stream){res.writeHead(200,{'Content-Type':'text/event-stream'});for(const [d,f] of [[delta,null],[{},reason]])res.write('data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:1,model:'fixture-model',choices:[{index:0,delta:d,finish_reason:f}]})+'\n\n');res.end('data: [DONE]\n\n');}
      else{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({id:'fixture',object:'chat.completion',model:'fixture-model',created:1,choices:[{index:0,message:delta,finish_reason:reason}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}}));}
    });
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));port=(server.address() as any).port;
  fs.writeFileSync(path.join(root,'home','settings.json'),JSON.stringify({security:{auth:{selectedType:'openai'}},modelProviders:{openai:[{id:'fixture-model',baseUrl:'http://127.0.0.1:'+port+'/v1',envKey:'FIXTURE_API_KEY',generationConfig:{maxRetries:0,contextWindowSize:32000}}]},model:{name:'fixture-model'},env:{FIXTURE_API_KEY:'fake-local-key'},ui:{enableFollowupSuggestions:false,enableSpeculation:false,enableCacheSharing:false},telemetry:{enabled:false,logPrompts:false}}),{mode:0o600});
  target={binaryPath:fs.realpathSync(path.join(bundle!,'node',...(process.platform==='win32'?['node.exe']:['bin','node']))),argsPrefix:[fs.realpathSync(path.join(bundle!,'lib','cli-entry.js'))],version:'0.36.1',executableIdentity:crypto.createHash('sha256').update('fixture-exact-pinned').digest('hex')};
  adapter=new QwenCliAdapter({profileRoot:root,resolveLaunchTarget:async()=>target,validateBinding:async()=>true,testLoopbackCatalog:'http://127.0.0.1:'+port+'/catalog',testMcpTarget:()=>{fs.rmSync(marker,{force:true});return {command:target.binaryPath,args:[toolScript,marker],env:{}};},verifyScopedMcp:async(_r,signal)=>{for(let i=0;i<100&&!signal.aborted;i++){if(fs.existsSync(marker)){await new Promise(r=>setTimeout(r,300));return !signal.aborted;}await new Promise(r=>setTimeout(r,50));}return false;}});
 },30000);
 afterAll(async()=>{if(server){server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}if(root)fs.rmSync(root,{recursive:true,force:true});});
 it('real ACP discovery and local model configuration; no inference during probe',async()=>{
  expect(qwenProfilePolicyReady(root)).toBe(true);
  const status=await adapter.discoverStatus();expect(status.invocable).toBe(true);expect(status.loggedIn).toBe(false);
  const probe=await adapter.probeConfiguredSession();expect(probe.auth).toBe('configured');expect(probe.currentModelId).toBe('fixture-model(openai)');expect(requests).toHaveLength(0);
 },90000);
 it('real scoped tool and resume with a fresh MCP connection, no extra title/suggestion call',async()=>{
  const a=await adapter.runTurn(makeReq());expect(a.ok,a.error).toBe(true);expect(a.externalSessionId).toBeTruthy();expect(toolCalls).toContain('test_echo');expect(requests).toHaveLength(2);
  expect(requests.every(r=>r.model==='fixture-model'&&r.tools.length===1&&r.tools[0]==='mcp__vectrail__test_echo')).toBe(true);
  const b=await adapter.runTurn(makeReq(a.externalSessionId));expect(b.ok,b.error).toBe(true);expect(b.externalSessionId).toBe(a.externalSessionId);expect(requests.length).toBe(4);
  const wrong=makeReq(a.externalSessionId);wrong.externalScopeId='other';const c=await adapter.runTurn(wrong);expect(c.ok).toBe(false);expect(requests.length).toBe(4);
 },120000);
 it('cancellation and interrupted receipt cannot be silently resumed',async()=>{
  const controller=new AbortController();mode='hold';const initial=requests.length;
  const run=adapter.runTurn(makeReq(undefined,controller.signal));
  for(let i=0;i<120&&requests.length===initial;i++)await new Promise(r=>setTimeout(r,100));
  expect(requests.length).toBeGreaterThan(initial);controller.abort();
  const r=await run;expect(r.ok).toBe(false);expect(r.cancelled).toBe(true);
  const receiptFile=path.join(root,'receipts',crypto.createHash('sha256').update('fixture-director-project').digest('hex')+'.json');
  const receipt=JSON.parse(fs.readFileSync(receiptFile,'utf8'));expect(receipt.clean).toBe(false);
  const before=requests.length;const rejected=await adapter.runTurn(makeReq(receipt.sessionId));expect(rejected.ok).toBe(false);expect(requests.length).toBe(before);
 },90000);
});
