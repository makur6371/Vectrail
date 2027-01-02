import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {RoleMcpBroker} from '../src/main/magic/roleMcp.ts';
import {runExternalRoleTurn} from '../src/main/magic/externalRoleRunner.ts';

const binding={runtimeId:'pi',executableIdentity:'fixture-executable-identity',version:'1.12.0',providerModel:'provider/model',configGeneration:'proof-1'};
const tool=(name)=>({name,title:name,description:'fixture role tool',inputSchema:{type:'object',properties:{},required:[],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}});
const home=(options={})=>{
  const controller=new AbortController(),names=['workspace_list','workspace_create'];
  const attemptId=randomUUID();
  return {controller,scope:{binding:{...binding},role:'home',logicalSessionId:'fixture-home',attemptId,roleAllowedTools:names,deadline:Date.now()+60_000,approval:{id:randomUUID(),maxToolCalls:2,allowedTools:[...names]}},
    tools:names.map(tool),signal:controller.signal,isCurrent:()=>true,callTool:async()=>[{type:'text',text:'receipt'}],...options};
};
const specialist=(role,options={})=>{
  const r=home(options),names=['read_'+role+'_facts','propose_'+role+'_plan'];
  return {...r,scope:{...r.scope,role:'specialist',specialistRole:role,workspaceId:'project-1',revision:'revision-1',logicalSessionId:'specialist-'+role,roleAllowedTools:names,approval:{...r.scope.approval,allowedTools:[...names]}},tools:names.map(tool)};
};
const rpc=(method,params={})=>({id:1,method,params});
async function route(b,token,method,params={}){const r=await b.route(rpc(method,params),token);assert.equal(r.handled,true);return r.reply;}
const call=(b,t,name,args={})=>route(b,t,'tools/call',{name,arguments:args});
async function init(b,t){assert.equal((await route(b,t,'initialize')).result.serverInfo.name,'vectrail');}

test('Home private MCP uses immutable exact scope, authenticates, narrows list and counts real calls',async()=>{
  let hits=0,writes=0;
  const b=new RoleMcpBroker(()=>{writes++;return()=>{writes--;}});
  const r=home({callTool:async()=>{hits++;return [{type:'text',text:'receipt'}];}});
  const cap=b.open(r);
  try{
    assert.equal(writes,0);assert.equal(b.hasPending(),true);
    assert.match(fs.readFileSync(cap.capabilityFile,'utf8'),/^[a-f0-9]{64}$/);
    assert.equal((await b.route(rpc('tools/list'),'wrong')).handled,false);
    assert.equal((await call(b,cap.token,'workspace_list')).error.code,-32001);
    await init(b,cap.token);
    r.scope.roleAllowedTools.push('timeline_delete');
    r.tools[0].name='bad';
    assert.deepEqual((await route(b,cap.token,'tools/list')).result.tools.map(t=>t.name),['workspace_list','workspace_create']);
    assert.equal((await call(b,cap.token,'workspace_list')).result.content[0].text,'receipt');
    assert.equal(hits,1);
    assert.equal((await call(b,cap.token,'workspace_create',{smuggled:true})).error.code,-32001);
    assert.equal(hits,1);
    const receipt=await b.close(cap.token);
    assert.deepEqual(receipt,{closed:true,authenticated:true,calls:1,inFlight:0,failed:true,cancelled:false});
    assert.equal(fs.existsSync(cap.capabilityFile),false);
    assert.equal(b.hasPending(),false);assert.equal(writes,0);
    assert.equal((await b.route(rpc('tools/call'),cap.token)).handled,false);
  }finally{await b.close(cap.token);}
});

test('two specialists can read and propose independently; no cross-role, project, or provider scope',async()=>{
  const b=new RoleMcpBroker();
  const done=[];
  const sub=specialist('subtitle',{callTool:async name=>{done.push(name);return [{type:'text',text:'ok'}];}});
  const aud=specialist('audio',{callTool:async name=>{done.push(name);return [{type:'text',text:'ok'}];}});
  const p=b.open(sub),q=b.open(aud);
  try{
    assert.throws(()=>b.open(home()),/active/);
    assert.throws(()=>b.open(specialist('motion')),/active/);
    await Promise.all([init(b,p.token),init(b,q.token)]);
    assert.deepEqual((await route(b,p.token,'tools/list')).result.tools.map(t=>t.name),['read_subtitle_facts','propose_subtitle_plan']);
    await Promise.all([call(b,p.token,'read_subtitle_facts'),call(b,q.token,'read_audio_facts')]);
    assert.equal((await call(b,q.token,'propose_subtitle_plan')).error.code,-32001);
    assert.equal((await call(b,p.token,'propose_subtitle_plan')).result.isError,false);
    const a=await b.close(p.token),c=await b.close(q.token);
    assert.equal(a.calls,2);assert.equal(a.failed,false);assert.equal(c.calls,1);assert.equal(c.failed,true);
    assert.deepEqual(done.sort(),['propose_subtitle_plan','read_audio_facts','read_subtitle_facts'].sort());
  }finally{await Promise.all([b.close(p.token),b.close(q.token)]);}
  const x=b.open(specialist('subtitle'));
  try{
    let other=specialist('motion');other.scope.workspaceId='other';
    assert.throws(()=>b.open(other),/active/);
    other=specialist('motion');other.scope.binding.configGeneration='other';
    assert.throws(()=>b.open(other),/active/);
    await init(b,x.token);
    assert.equal((await call(b,x.token,'propose_subtitle_plan')).error.code,-32001);
  }finally{await b.close(x.token);}
});

test('revoke aborts private token immediately and retains side-effect admission until in-flight drain',async()=>{
  let unblock,entered,admission=0;
  const waiting=new Promise(resolve=>{unblock=resolve;});
  const started=new Promise(resolve=>{entered=resolve;});
  const b=new RoleMcpBroker(()=>{admission++;return()=>{admission--;}});
  const r=home({callTool:async(name,args,signal)=>{entered(signal);await waiting;return [{type:'text',text:'too late'}];}});
  const cap=b.open(r);await init(b,cap.token);
  const execution=call(b,cap.token,'workspace_list');
  const signal=await started;assert.equal(admission,1);
  let closed=false;
  const close=b.close(cap.token,true).then(x=>{closed=true;return x;});
  assert.equal(signal.aborted,true);assert.equal(fs.existsSync(cap.capabilityFile),false);
  assert.equal(b.hasPending(),true);
  assert.equal((await call(b,cap.token,'workspace_create')).error.code,-32001);
  assert.equal(closed,false);
  unblock();
  assert.equal((await execution).error.code,-32001);
  const receipt=await close;
  assert.equal(receipt.inFlight,0);assert.equal(receipt.cancelled,true);assert.equal(receipt.failed,true);
  assert.equal(admission,0);assert.equal(b.hasPending(),false);
});

test('scope expires, project change revokes, duplicate attempt cannot reopen',async()=>{
  let now=Date.now(),current=true,calls=0;
  const b=new RoleMcpBroker(()=>{},()=>now);
  const r=home({isCurrent:()=>current,callTool:async()=>{calls++;return [];}});
  const cap=b.open(r);await init(b,cap.token);current=false;
  assert.equal((await call(b,cap.token,'workspace_list')).error.code,-32001);
  assert.equal((await b.close(cap.token)).cancelled,true);assert.equal(calls,0);
  current=true;assert.throws(()=>b.open(r),/stale/);
  const second=home();const t=b.open(second);await init(b,t.token);
  now=second.scope.deadline+1;
  assert.equal((await route(b,t.token,'tools/list')).error.code,-32001);
  assert.equal((await b.close(t.token)).cancelled,true);
  assert.equal(b.hasPending(),false);
});

test('wrong whitelist, extra authority, malformed arguments and large/nontext tool replies fail closed',async()=>{
  const b=new RoleMcpBroker();
  const invalid=home();invalid.scope.roleAllowedTools.push('timeline_delete');invalid.scope.approval.allowedTools.push('timeline_delete');invalid.tools.push(tool('timeline_delete'));
  assert.throws(()=>b.open(invalid),/Tool does not belong/);
  const bad=home();bad.scope.binding.runtimeId='cloud';assert.throws(()=>b.open(bad),/Invalid/);
  const wrong=home();wrong.scope.approval.allowedTools=['workspace_list'];assert.throws(()=>b.open(wrong),/Invalid/);
  for(const reply of [[{type:'image',data:'secret'}],[{type:'text',text:'X'.repeat(150000)}]]){
    const cap=b.open(home({callTool:async()=>reply}));await init(b,cap.token);
    assert.equal((await call(b,cap.token,'workspace_list')).error.code,-32001);
    assert.equal((await b.close(cap.token)).failed,true);
  }
  const cap=b.open(home());await init(b,cap.token);
  assert.equal((await call(b,cap.token,'workspace_list',JSON.parse('{"__proto__":{"polluted":true}}'))).error.code,-32001);
  assert.equal((await b.close(cap.token)).failed,true);
});

function fixturePort(broker){
  return {listeningPort:42424,openRoleScope:r=>broker.open(r),closeRoleScope:(token,cancelled)=>broker.close(token,cancelled)};
}
function fixtureAdapter(broker,observe={}){
  return {id:'pi',discoverStatus:async()=>({}),runTurn:async req=>{
    observe.last=req;observe.calls=(observe.calls??0)+1;
    assert.equal(req.autoApprove,false);
    assert.equal(await req.callbacks.requestApproval({kind:'command'}),'declined');
    req.callbacks.onResolvedModel(binding.providerModel);
    req.callbacks.onExternalSessionId(req.externalSessionId??'external-fixture-1');
    const token=fs.readFileSync(req.mcpDraftCapabilityFile,'utf8');
    await init(broker,token);
    assert.equal((await call(broker,token,'workspace_list')).result.isError,false);
    req.callbacks.onAssistantDelta('completed');
    return {ok:true,summary:'completed',externalSessionId:req.externalSessionId??'external-fixture-1',resolvedModel:binding.providerModel};
  }};
}

test('external runner uses role entrypoint, fresh current request and verified same-binding external session only',async()=>{
  const b=new RoleMcpBroker(),mcp=fixturePort(b),observed={};
  const adapter=fixtureAdapter(b,observed),first=home();
  const result=await runExternalRoleTurn({...first,adapter,mcp,currentPrompt:'CURRENT REQUEST ONLY',systemPrompt:'Trusted role'});
  assert.equal(result.ok,true);assert.equal(result.externalSessionId,'external-fixture-1');assert.equal(result.modelCalls,'unknown');
  assert.equal(result.receipt.calls,1);assert.equal(result.receipt.authenticated,true);
  assert.equal(observed.last.externalSessionId,undefined);assert.equal(observed.last.model,binding.providerModel);
  assert.equal(observed.last.prompt,'Trusted role\n\nCURRENT AUTHORIZED USER REQUEST:\nCURRENT REQUEST ONLY');
  assert.equal(Object.hasOwn(observed.last,'history'),false);
  assert.equal(fs.existsSync(observed.last.mcpDraftCapabilityFile),false);
  const next=home(),resume={binding:{...binding},logicalSessionId:'fixture-home',externalSessionId:result.externalSessionId};
  const resumed=await runExternalRoleTurn({...next,adapter,mcp,resume,currentPrompt:'NEXT USER TURN',systemPrompt:'Trusted role'});
  assert.equal(resumed.ok,true);assert.equal(observed.last.externalSessionId,'external-fixture-1');
  const bad=home(),mismatch={...resume,binding:{...binding,configGeneration:'changed'}};
  const refused=await runExternalRoleTurn({...bad,adapter,mcp,resume:mismatch,currentPrompt:'Must not transmit',systemPrompt:'Trusted role'});
  assert.equal(refused.ok,false);assert.equal(observed.calls,2);assert.equal(b.hasPending(),false);
});

test('runner rejects no private handshake, wrong model and cancelled launch without success receipt',async()=>{
  const b=new RoleMcpBroker(),mcp=fixturePort(b);
  const noMcp={id:'pi',runTurn:async()=>({ok:true,summary:'fabricated result'})};
  const first=await runExternalRoleTurn({...home(),mcp,adapter:noMcp,currentPrompt:'Task',systemPrompt:'Role'});
  assert.equal(first.ok,false);assert.equal(first.receipt.authenticated,false);
  const changed={id:'pi',runTurn:async req=>{req.callbacks.onResolvedModel('wrong-model');return {ok:true,summary:'fake'};}};
  const second=await runExternalRoleTurn({...home(),mcp,adapter:changed,currentPrompt:'Task',systemPrompt:'Role'});
  assert.equal(second.ok,false);
  const last=home();last.controller.abort();
  const third=await runExternalRoleTurn({...last,mcp,adapter:noMcp,currentPrompt:'Task',systemPrompt:'Role'});
  assert.equal(third.ok,false);assert.equal(b.hasPending(),false);
});
