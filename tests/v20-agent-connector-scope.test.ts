import {describe,it,expect,vi,beforeEach,afterEach} from 'vitest';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {ProjectStore} from '../src/main/state';
import {MCPServer} from '../src/main/mcp/server';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {AgentConnectorPlugin} from '../src/main/plugins/agent-connector/service';
import type {AgentProviderStatus} from '../src/shared/agentTypes';
function status():AgentProviderStatus{return {provider:'codex',installed:true,invocable:true,loggedIn:true,models:[{id:'mock-model',displayName:'Mock'} as any],discoveryStatus:'ready',checkedAt:Date.now()};}
describe('connector shutdown scope (no actual CLI)',()=>{
 let root:string;let previous:string|undefined;
 beforeEach(()=>{root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-agent-scope-'));previous=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=root;});
 afterEach(()=>{vi.restoreAllMocks();if(previous)process.env.VECTRAIL_CACHE_DIR=previous;else delete process.env.VECTRAIL_CACHE_DIR;fs.rmSync(root,{recursive:true,force:true});});
 it('disable aborts the managed external turn without touching the live timeline',async()=>{
  const store=new ProjectStore(),mcp=new MCPServer(store),connector=new AgentConnectorPlugin();await connector.init();
  const manager=new AgentSessionManager(store,mcp,connector);connector.setOnDisabled(()=>manager.cancelExternalRun());
  let begin!:()=>void;const started=new Promise<void>(resolve=>begin=resolve);
  connector.setAdapterOverride('codex',{id:'codex',discoverStatus:async()=>status(),runTurn:async req=>new Promise(resolve=>{req.signal.addEventListener('abort',()=>resolve({ok:false,cancelled:true,summary:'Stopped'}),{once:true});begin();})});
  const pending=manager.sendTurn({provider:'codex',prompt:'synthetic',selectedClipIds:[]});await started;
  await connector.dispose();const result=await pending;
  expect(result.items.some(i=>i.kind==='cancelled')).toBe(true);expect(store.project.clips).toHaveLength(0);
 });
 it('built-in cloud/native Pi and local rule turns are not cancelled',async()=>{
  const store=new ProjectStore(),connector=new AgentConnectorPlugin();await connector.init();
  const manager=new AgentSessionManager(store,undefined,connector);connector.setOnDisabled(()=>manager.cancelExternalRun());
  // Synthetic private lifecycle fixture: no actual native or local worker spawned.
  for(const provider of ['cloud','local']){
    const abort=new AbortController();(manager as any).activeRun={sessionId:'native',runId:'synthetic',provider,abort};
    expect(manager.cancelExternalRun()).toBe(false);expect(abort.signal.aborted).toBe(false);
  }
  await connector.dispose();expect((manager as any).activeRun.abort.signal.aborted).toBe(false);
 });
 it('coalesces discovery, invalidates stale results on disable, and cancels owned catalog probe',async()=>{
  let release!:(s:AgentProviderStatus)=>void;const discover=vi.fn().mockImplementation(()=>new Promise<AgentProviderStatus>(r=>release=r));
  let begin!:()=>void;const started=new Promise<void>(r=>begin=r);
  const magpie=vi.fn().mockImplementation((_bin,_args,_timeout,signal)=>new Promise(resolve=>{signal.addEventListener('abort',()=>resolve({stdout:'late',code:0}),{once:true});begin();}));
  const connector=new AgentConnectorPlugin(undefined,magpie);await connector.init();
  connector.setAdapterOverride('codex',{id:'codex',discoverStatus:discover,runTurn:async()=>({ok:false,summary:'not used'})});
  const a=connector.discover('codex'),b=connector.discover('codex');expect(discover).toHaveBeenCalledOnce();const c=connector.catalog();await started;
  await connector.dispose();release(status());expect((await a).installed).toBe(false);expect((await b).installed).toBe(false);expect((await c).entries).toHaveLength(0);
 });
 it('a discovered-only runtime cannot be marked ready for editing execution',async()=>{
  const connector=new AgentConnectorPlugin({findBin:()=>'/synthetic/agent',runner:async()=>({stdout:'9.9.9',stderr:'',code:0}),probeTimeoutMs:100},async()=>({stdout:'',code:0}));
  await connector.init();const discovered=await connector.discover('antigravity');
  expect(discovered.installed).toBe(true);expect(discovered.turnSupported).toBe(false);
  const test=await connector.testModel('antigravity');expect(test.ok).toBe(false);expect(test.detail).toContain('discovery only');
 });
});
