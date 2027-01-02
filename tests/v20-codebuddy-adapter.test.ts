import {describe,it,expect,vi} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {CodeBuddyAdapter,CodeBuddyAcp,codeBuddyModelOptions,codeBuddySafeArgs,codeBuddyPermission,codeBuddyManagedEnvironment,type CodeBuddyPorts,type CodeBuddyTurnScope} from '../src/main/magic/codebuddyAdapter';
import type {AdapterTurnRequest} from '../src/main/magic/cliAdapters';
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-codebuddy-test-'));
const req=(scope?:CodeBuddyTurnScope):AdapterTurnRequest&{scope?:CodeBuddyTurnScope}=>({prompt:'Inspect scope',model:'model-a',mcpPort:22222,mcpDraftCapabilityFile:'/private/cap-file',signal:new AbortController().signal,scope,callbacks:{onExternalSessionId:vi.fn(),onResolvedModel:vi.fn(),onAssistantDelta:vi.fn(),requestApproval:vi.fn(async()=> 'approved' as const)}});
const scope=():CodeBuddyTurnScope=>({role:'director',workspaceId:'project-a',revision:'rev-a',logicalSessionId:'logical-a',attempt:1,allowedTools:['get_project'],deadline:Date.now()+10000});
const model={id:'model-a',displayName:'Model A',source:'discovered' as const};
const help='CodeBuddy Code --acp --acp-transport --tools --strict-mcp-config --setting-sources --permission-mode --max-turns --no-session-persistence --mcp-config';
const ports=(root:string,ready=false):CodeBuddyPorts=>({
 resolve:()=>'/fixture/codebuddy',root:()=>root,launch:x=>({bin:x,args:[]}),
 short:async(_l,args)=>args[0]==='--version'?'2.193.0':help,
 verifyProbe:async()=>({authKnown:true,loggedIn:ready,models:ready?[model]:[],current:ready?'model-a':undefined,mcpVerified:ready,reason:ready?'Metadata fixture':'Authentication required'}),
 connect:()=>{throw Error('No model process may launch');},
 validateCapability:()=>true,
 target:()=>({bridgePath:'/fixture/mcp.js',portFile:'/fixture/port',stdioCommand:process.execPath,stdioArgs:['/fixture/mcp.js']})
});
describe('CodeBuddy external CLI candidate',()=>{
 it('auth required or unverified MCP never appears ready; no model calls',async()=>{
  const root=tmp();try{
   const p=ports(root);const adapter=new CodeBuddyAdapter(p);
   expect(await adapter.discoverStatus()).toMatchObject({availability:'installed',installed:true,invocable:true,authKnown:true,loggedIn:false,turnSupported:false,models:[]});
   const noAuth=await adapter.runTurn(req(scope()));expect(noAuth.ok).toBe(false);
   p.verifyProbe=async()=>({authKnown:true,loggedIn:true,models:[model],current:'model-a',mcpVerified:false});
   expect(await adapter.discoverStatus()).toMatchObject({availability:'installed',configured:true,turnSupported:false});
  }finally{fs.rmSync(root,{recursive:true,force:true});}
 });
 it('strict tool/MCP args and dedicated config; no unsafe shell or inherited API secret',()=>{
  const root=tmp();try{
   const env=codeBuddyManagedEnvironment(root);expect(env.CODEBUDDY_CONFIG_DIR).toBe(path.join(root,'config'));expect(env.CODEBUDDY_CODE_DISABLE_BACKGROUND_TASKS).toBe('1');
   expect(env.CODEBUDDY_API_KEY).toBeUndefined();expect(env.NODE_OPTIONS).toBeUndefined();
   const args=codeBuddySafeArgs([],true,'model-a');
   expect(args[args.indexOf('--tools')+1]).toBe('');expect(args[args.indexOf('--permission-mode')+1]).toBe('default');
   expect(args).toContain('--strict-mcp-config');expect(args).toContain('--no-session-persistence');expect(args).not.toContain('--dangerously-skip-permissions');
  }finally{fs.rmSync(root,{recursive:true,force:true});}
 });
 it('only an exact Vectrail scoped tool and one-time option can be approved',async()=>{
  const r=req(scope()),p={sessionId:'session-a',toolCall:{name:'mcp__vectrail__get_project'},options:[{kind:'allow_once',optionId:'o1'},{kind:'allow_always',optionId:'o2'}]};
  expect(await codeBuddyPermission(p,'session-a',r.scope,r)).toEqual({outcome:{outcome:'selected',optionId:'o1'}});
  expect(await codeBuddyPermission({...p,sessionId:'other'},'session-a',r.scope,r)).toEqual({outcome:{outcome:'cancelled'}});
  expect(await codeBuddyPermission({...p,toolCall:{name:'Bash'}},'session-a',r.scope,r)).toEqual({outcome:{outcome:'cancelled'}});
  r.callbacks.requestApproval=vi.fn(async()=> 'approved_session' as const);
  expect(await codeBuddyPermission(p,'session-a',r.scope,r)).toEqual({outcome:{outcome:'cancelled'}});
 });
 it('strict model catalog parsing avoids inferred model IDs',()=>{
  expect(codeBuddyModelOptions({models:{currentModelId:'x',availableModels:[{modelId:'x',name:'X'},{modelId:'/bad',name:'Bad'}]}})).toMatchObject({current:'x',models:[{id:'x',isDefault:true}]});
  expect(codeBuddyModelOptions({models:{currentModelId:'unknown'}})).toEqual({models:[]});
 });
 it('actual local stdio fake ACP server exercises exact session new/load and current-turn streaming only; bad old session denied',async()=>{
  const root=tmp();try{
   const p=ports(root,true);
   const source="const rl=require('node:readline').createInterface({input:process.stdin});const s=x=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');rl.on('line',l=>{const m=JSON.parse(l),p=m.params||{};if(m.method==='initialize')s({id:m.id,result:{protocolVersion:1,agentCapabilities:{loadSession:true}}});else if(m.method==='session/new'||m.method==='session/load'){if(m.method==='session/load')s({method:'session/update',params:{sessionId:p.sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'old replay'}}}});s({id:m.id,result:{sessionId:'session-a',models:{currentModelId:'model-a',availableModels:[{modelId:'model-a',name:'Model A'}]}}});}else if(m.method==='session/prompt'){s({method:'session/update',params:{sessionId:p.sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'fresh answer'}}}});s({id:m.id,result:{stopReason:'end_turn'}});}});";
   p.connect=(_l,_a,cwd,env,notify,decide)=>new CodeBuddyAcp(spawn(process.execPath,['-e',source],{cwd,env,detached:process.platform!=='win32',stdio:['pipe','pipe','pipe']}),notify,decide);
   const adapter=new CodeBuddyAdapter(p),r=req(scope());
   expect((await adapter.runTurn(r))).toMatchObject({ok:true,summary:'fresh answer',externalSessionId:'session-a'});
   expect(r.callbacks.onAssistantDelta).toHaveBeenCalledWith('fresh answer');expect(r.callbacks.onAssistantDelta).not.toHaveBeenCalledWith('old replay');
   const stale={...req(scope()),externalSessionId:'foreign-session'};
   expect((await adapter.runTurn(stale)).ok).toBe(false);
   const resumed={...req(scope()),externalSessionId:'session-a'};
   expect(await adapter.runTurn(resumed)).toMatchObject({ok:true,summary:'fresh answer'});
   expect(resumed.callbacks.onAssistantDelta).toHaveBeenCalledTimes(1);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
 },15000);
 it('cancels an in-flight ACP prompt and does not retry or send a second prompt',async()=>{
  const root=tmp();try{
   const p=ports(root,true);let connects=0;
   const source="const rl=require('node:readline').createInterface({input:process.stdin});for(const _ of []){};rl.on('line',l=>{const m=JSON.parse(l);const s=result=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');if(m.method==='initialize')s({protocolVersion:1,agentCapabilities:{loadSession:true}});else if(m.method==='session/new')s({sessionId:'session-abort',models:{currentModelId:'model-a',availableModels:[{modelId:'model-a',name:'Model A'}]}});});";
   p.connect=(_l,_a,cwd,env,notify,decide)=>{connects++;return new CodeBuddyAcp(spawn(process.execPath,['-e',source],{cwd,env,detached:process.platform!=='win32',stdio:['pipe','pipe','pipe']}),notify,decide);};
   const abort=new AbortController(),r={...req(scope()),signal:abort.signal};r.callbacks.onResolvedModel=()=>{setTimeout(()=>abort.abort(),20);};
   expect(await new CodeBuddyAdapter(p).runTurn(r)).toMatchObject({ok:false,cancelled:true});expect(connects).toBe(1);expect(r.callbacks.onAssistantDelta).not.toHaveBeenCalled();expect(r.callbacks.onExternalSessionId).not.toHaveBeenCalled();expect((await new CodeBuddyAdapter(p).runTurn({...req(scope()),externalSessionId:'session-abort'})).ok).toBe(false);expect(connects).toBe(1);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
 },15000);
 it('no scope/capability or expired turn never starts discovery or model',async()=>{
  const root=tmp();try{
   const p=ports(root,true),adapter=new CodeBuddyAdapter(p);p.resolve=vi.fn(p.resolve);
   expect((await adapter.runTurn(req())).ok).toBe(false);expect(p.resolve).not.toHaveBeenCalled();
   expect((await adapter.runTurn(req({...scope(),deadline:Date.now()-1}))).ok).toBe(false);
   p.validateCapability=()=>false;
   expect((await adapter.runTurn(req(scope()))).ok).toBe(false);expect(p.resolve).not.toHaveBeenCalled();
  }finally{fs.rmSync(root,{recursive:true,force:true});}
 });
});
