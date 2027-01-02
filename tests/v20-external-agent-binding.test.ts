import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe,expect,it,vi} from 'vitest';
import type {AgentProviderStatus} from '../src/shared/agentTypes';
import {externalExecutableIdentity,externalCandidateId,deriveExternalReadiness,createExternalBinding, sameExternalBinding,checkedOwnedInstall} from '../src/main/magic/externalAgentBinding';
import {AgentConnectorPlugin} from '../src/main/plugins/agent-connector/service';
import {verifyExternalModelHealth,EXTERNAL_HEALTH_PROMPT} from '../src/main/magic/externalAgentHealth';
import {getRuntimeDescriptor} from '../src/shared/agentRuntimes';

const root=()=>fs.mkdtempSync(path.join(os.tmpdir(),'external-binding-'));
const fake=(bin:string):AgentProviderStatus=>({provider:'opencode',runtimeId:'opencode',installed:true,invocable:true,binaryPath:bin,version:'2.7.0',loggedIn:true,authKnown:true,models:[{id:'provider/model',displayName:'Model',source:'discovered'}],turnSupported:true,availability:'available',discoveryStatus:'ready',checkedAt:Date.now()});
describe('External main binding proof',()=>{
 it('preserves external runtime IDs, new Qwen ID and CodeBuddy CLI (not WorkBuddy desktop)',()=>{
  expect(getRuntimeDescriptor('workbuddy')).toMatchObject({label:'CodeBuddy Code',binNames:['codebuddy','cbc'],protocol:'acp'});
  expect(getRuntimeDescriptor('qwen')).toMatchObject({label:'Qwen Code',binNames:['qwen'],protocol:'acp'});
  for(const id of ['codex','claude','pi','opencode'])expect(getRuntimeDescriptor(id)).toBeDefined();
 });
 it('catalog + installed alone never becomes MCP or editing verified',()=>{
  const s=fake('/fake/opencode');
  expect(deriveExternalReadiness(s).stage).toBe('discovered');
  const candidate={...s,executableIdentity:'a'.repeat(64),candidateId:'b'.repeat(64)};
  expect(deriveExternalReadiness(candidate)).toEqual({stage:'model-known',versionVerified:true,authVerified:true,modelCatalogVerified:true,mcpVerified:false});
  expect(deriveExternalReadiness({...candidate,loggedIn:false}).stage).toBe('auth-required');
  expect(deriveExternalReadiness({...candidate,authKnown:false}).stage).toBe('auth-unknown');
  expect(()=>createExternalBinding(candidate,{binaryPath:'/fake/opencode',argsPrefix:[]},'provider/model',1)).toThrow(/not verified/);
 });
 it('path + SHA and script entry identity bind exact generation and model; updates invalidate retained bindings',async()=>{
  const d=root();try{
   const file=fs.realpathSync(d)+path.sep+'runtime',entry=fs.realpathSync(d)+path.sep+'cli.js';
   fs.writeFileSync(file,'native entry A');fs.writeFileSync(entry,'script A');
   const target={binaryPath:file,argsPrefix:[entry]};
   const identity=await externalExecutableIdentity(target);expect(identity).toMatch(/^[0-9a-f]{64}$/);
   const s={...fake(file),executableIdentity:identity!,candidateId:externalCandidateId('opencode','2.7.0',identity!),readiness:{stage:'mcp-verified' as const,mcpVerified:true}};
   const a=createExternalBinding(s,target,'provider/model',1),b=createExternalBinding(s,target,'provider/model',2);
   expect(sameExternalBinding(a,a)).toBe(true);expect(sameExternalBinding(a,b)).toBe(false);
   expect(()=>createExternalBinding(s,target,'other/model',1)).toThrow();
   fs.writeFileSync(entry,'script B');expect(await externalExecutableIdentity(target)).not.toBe(identity);
   fs.writeFileSync(file,'native entry B');expect(await externalExecutableIdentity(target)).not.toBe(identity);
   expect(await externalExecutableIdentity({binaryPath:'relative-path',argsPrefix:[]})).toBeUndefined();
  }finally{fs.rmSync(d,{recursive:true,force:true});}
 });
 it('managed receipt path cannot escape root or execute command shell',()=>{
  const d=root(),outside=root();try{
   const real=fs.realpathSync(d),bin=path.join(real,'runtime.exe'),script=path.join(real,'cli.js'),out=path.join(fs.realpathSync(outside),'outside.js');
   for(const f of [bin,script,out])fs.writeFileSync(f,'fixture');
   const base={runtimeId:'qwen' as const,version:'0.36.1',root:real,binaryPath:bin,argsPrefix:[script],receiptHash:'c'.repeat(64)};
   expect(checkedOwnedInstall(base)).toEqual(base);
   expect(()=>checkedOwnedInstall({...base,argsPrefix:[out]})).toThrow(/escapes/);
   expect(()=>checkedOwnedInstall({...base,receiptHash:'tampered'})).toThrow();
  }finally{fs.rmSync(d,{recursive:true,force:true});fs.rmSync(outside,{recursive:true,force:true});}
 });
 it('isolated real MCP health endpoint requires actual initialize/list/get_project and returned model, never model prose only',async()=>{
  const d=root();try{
   const file=fs.realpathSync(d)+path.sep+'bin';fs.writeFileSync(file,'fixture');
   const target={binaryPath:file,argsPrefix:[]},identity=(await externalExecutableIdentity(target))!;
   const status={...fake(file),verificationSupported:true,executableIdentity:identity,candidateId:externalCandidateId('opencode','2.7.0',identity),readiness:{stage:'model-known' as const}};
   const binding=createExternalBinding(status,target,'provider/model',1,{verificationOnly:true});
   const signal=new AbortController().signal;
   expect(await verifyExternalModelHealth(binding,signal,async()=>({ok:true,summary:'OK',resolvedModel:'provider/model'}))).toBeUndefined();
   const receipt=await verifyExternalModelHealth(binding,signal,async(req)=>{
    expect(req.prompt).toBe(EXTERNAL_HEALTH_PROMPT);expect(req.scope?.allowedTools).toEqual(['get_project']);
    const endpoint=JSON.parse(fs.readFileSync(req.mcpTargetOverride!.portFile,'utf8')),token=fs.readFileSync(req.mcpDraftCapabilityFile!,'utf8');
    const rpc=async(method:string,params:unknown={})=>await (await fetch('http://127.0.0.1:'+endpoint.port+'/mcp',{method:'POST',headers:{'x-vectrail-runtime-id':endpoint.runtimeId,'x-vectrail-draft-token':token,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})})).json() as any;
    expect((await rpc('initialize')).result.protocolVersion).toBeTruthy();
    expect((await rpc('tools/list')).result.tools.map((t:any)=>t.name)).toEqual(['get_project']);
    const result=await rpc('tools/call',{name:'get_project',arguments:{}});
    expect(result.result.isError).toBe(false);
    return {ok:true,summary:'OK',resolvedModel:'provider/model'};
   });
   expect(receipt).toMatchObject({mcpInitialized:true,toolsListed:true,successfulToolNames:['get_project'],modelResponded:true,verifiedModel:'provider/model'});
  }finally{fs.rmSync(d,{recursive:true,force:true});}
 },15000);
 it('unbound adapter and discovery-only fake statuses cannot launch or consume model quota',async()=>{
  const plugin=new AgentConnectorPlugin({findBin:n=>'/nonexistent/'+n,runner:async()=>({stdout:'opencode v2.7.0',stderr:'',code:0})});
  const delta=vi.fn(),approval=vi.fn(async()=> 'declined' as const);
  await plugin.init();
  expect((await plugin.discover('opencode')).availability).toBe('installed');
  expect((await plugin.discover('opencode')).turnSupported).toBe(false);
  expect((await plugin.testModel('opencode','provider/model')).ok).toBe(false);
  await expect(plugin.bindRuntime('opencode','provider/model',1)).rejects.toThrow();
  const adapter=plugin.getAdapter('opencode')!;
  const result=await adapter.runTurn({prompt:'hello',signal:new AbortController().signal,callbacks:{onExternalSessionId:vi.fn(),onAssistantDelta:delta,requestApproval:approval}});
  expect(result.ok).toBe(false);expect(delta).not.toHaveBeenCalled();expect(approval).not.toHaveBeenCalled();
  await plugin.dispose();
  expect(plugin.getAdapter('opencode')).toBeUndefined();
 });
});
