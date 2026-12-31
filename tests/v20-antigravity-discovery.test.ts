import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseAgyModels, parseAgyQuota, probeAntigravityRuntime, runAgyReadOnly } from '../src/main/magic/antigravityDiscovery';
import { AgentConnectorPlugin } from '../src/main/plugins/agent-connector/service';
import type { ProbeExecResult } from '../src/main/magic/agentRegistry';

// Sanitized synthetic fixture of the actual observed agy 1.6.6 model TSV,
// plus synthetic quota JSON matching official CLI's public usage envelope.
const models = ['Fetching available models...', ...['helium','4-hydrogen'].flatMap(n=>['high','xhigh','medium','low'].map(e=> 'gemini-'+n+'-'+e+'\tGemini '+(n==='helium'?'Helium':'Hydrogen')+' ('+(e==='xhigh'?'XHigh':e[0].toUpperCase()+e.slice(1))+')'))].join('\n');
const quota = (weekly=.39,hour=1,disabled=false) => JSON.stringify({status:'SUCCESS',num_turns:0,command:{name:'usage',data:{groups:[{name:'Gemini Models',description:'private@example.invalid',buckets:[{id:'gemini-weekly',window:'weekly',remaining_fraction:weekly,reset_time:'2027-01-05T15:19:47Z'},{id:'gemini-5h',window:'5h',remaining_fraction:hour,disabled}]}]}},account:'private@example.invalid',secret:'NOT_A_REAL_SECRET'});
const ok=(stdout:string):ProbeExecResult=>({stdout,stderr:'',code:0});
const error=(stderr:string, timedOut=false):ProbeExecResult=>({stdout:'',stderr,code:1,timedOut});
const deps=(runner:any) => ({findBin:(id:string)=>id==='agy'?'/fake/agy/bin/agy':undefined,runner,probeTimeoutMs:200});
describe('Antigravity official read-only discovery',()=>{
  afterEach(()=>vi.restoreAllMocks());
  it('lists eight exact model variants, ignores chatter and unknown account-bearing rows',()=>{
    const actual=parseAgyModels(models+'\nprivate@example.invalid\tGemini test\nunknown\tsecret\ngemini-secret\tEmail private@example.invalid\n'+models);
    expect(actual).toHaveLength(8);
    expect(actual.map(m=>m.id)).toContain('gemini-4-hydrogen-xhigh');
    expect(actual.map(m=>m.displayName)).toContain('Gemini Helium (High)');
    expect(actual.every(m=>m.source==='discovered')).toBe(true);
    expect(actual.some(m=>m.isDefault)).toBe(false);
  });
  it('uses only version during shallow discovery, exact official subcommands during explicit checking',async()=>{
    const runner=vi.fn(async(_bin,args)=>args[0]==='models'?ok(models):args[0]==='usage'?ok(quota()):ok('1.6.6'));
    expect((await probeAntigravityRuntime(deps(runner))).models).toEqual([]);
    expect(runner.mock.calls.map(c=>c[1])).toEqual([['--version']]);
    runner.mockClear();
    const status=await probeAntigravityRuntime(deps(runner),true);
    expect(runner.mock.calls.map(c=>c[1])).toEqual([['--version'],['models'],['usage','--json']]);
    expect(status).toMatchObject({version:'1.6.6',loggedIn:true,authKnown:true,availability:'available',turnSupported:false});
    expect(status.models).toHaveLength(8);
    expect(status.authSummary).toContain('Gemini weekly: 39%');
    expect(status.authSummary).toContain('Gemini 5h: 100%');
    expect(JSON.stringify(status)).not.toMatch(/private@example|NOT_A_REAL_SECRET/);
  });
  it('reports exhausted or disabled quotas honestly, never indicates editorial execution',async()=>{
    const runner=async(_bin:string,args:string[])=>args[0]==='models'?ok(models):args[0]==='usage'?ok(quota(0,1,true)):ok('1.6.6');
    const status=await probeAntigravityRuntime(deps(runner),true);
    expect(status.authSummary).toContain('weekly: 0%');expect(status.authSummary).toContain('5h: unavailable');
    expect(status.discoveryError).toMatch(/Quota limit reached/);expect(status.turnSupported).toBe(false);expect(status.availability).toBe('installed');
    expect(parseAgyQuota(quota(1.01)).rows[0].remaining).toBe(100);
    expect(parseAgyQuota(quota(.00001)).rows[0].remaining).toBeGreaterThan(0);
  });
  it('distinguishes unauthenticated, unavailable/malformed/limited commands and unknown status; never leaks diagnostics',async()=>{
    for(const scenario of [{res:error('Authentication required: private@example.invalid'),expected:'Sign in',known:true},{res:error('secret private@example.invalid',true),expected:'timed out',known:false},{res:ok('unexpected secret private@example.invalid'),expected:'failed',known:false}]){
      const status=await probeAntigravityRuntime(deps(async(_bin:string,args:string[])=>args[0]==='--version'?ok('1.6.6'):scenario.res),true);
      expect(status.loggedIn).toBe(false);expect(status.authKnown).toBe(scenario.known);expect(status.models).toHaveLength(0);
      expect(status.authSummary).toContain(scenario.expected);expect(JSON.stringify(status)).not.toContain('private@example');
    }
    const tooLarge=await probeAntigravityRuntime(deps(async(_bin:string,args:string[])=>args[0]==='--version'?ok('1.6.6'):ok('x'.repeat(140000))),true);
    expect(tooLarge.models).toEqual([]);expect(tooLarge.authKnown).toBe(false);
    const apiKey=await probeAntigravityRuntime(deps(async(_bin:string,args:string[])=>args[0]==='models'?ok(models):args[0]==='usage'?error('usage is not available with Gemini API key'):ok('1.6.6')),true);
    expect(apiKey.models).toHaveLength(8);expect(apiKey.authKnown).toBe(false);
  });
  it('deduplicates, caches and cancels probes; never probes quota in background after disable',async()=>{
    let calls:string[][]=[];
    let release!:()=>void;
    let block=false;
    const runner=vi.fn(async(_bin:string,args:string[],_timeout:number,signal?:AbortSignal)=>{
      calls.push(args);
      if(block&&args[0]==='models') await new Promise<void>(r=>{release=r; signal?.addEventListener('abort',r as any,{once:true});});
      return args[0]==='models'?ok(models):args[0]==='usage'?ok(quota()):ok('1.6.6');
    });
    const connector=new AgentConnectorPlugin(deps(runner),async()=>({stdout:'',code:0}));
    await connector.init();
    await connector.discover('antigravity',false,false);
    expect(calls).toEqual([['--version']]);
    calls=[];const [a,b]=await Promise.all([connector.discover('antigravity',true),connector.discover('antigravity',true)]);
    expect(a.models).toHaveLength(8);expect(b.models).toHaveLength(8);
    expect(calls).toEqual([['--version'],['models'],['usage','--json']]);
    calls=[];await connector.discover('antigravity',true);await connector.discover('antigravity',false,false);expect(calls).toEqual([]);
    await connector.dispose();await connector.init();calls=[];block=true;
    const pending=connector.discover('antigravity',true);
    await vi.waitFor(()=>expect(release).toBeTypeOf('function'));await connector.dispose();
    expect((await pending).installed).toBe(false);expect(calls).toEqual([['--version'],['models']]);
    expect((await connector.discover('antigravity',true)).installed).toBe(false);
  });
  it.skipIf(process.platform==='win32')('bounds an actual mock child process by timeout, output limit and cancellation',async()=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agy-probe-fixture-'));
    try {
      const executable=path.join(dir,'agy');
      fs.writeFileSync(executable,'#!/usr/bin/env node\nif(process.argv[2]==="models"){process.stdout.write("x".repeat(150000))}else{setInterval(()=>{},5000)}\n',{mode:0o700});
      const over=await runAgyReadOnly(executable,['models'],2000);
      expect(over.code).not.toBe(0);
      const timed=await runAgyReadOnly(executable,['usage','--json'],80);
      expect(timed.timedOut).toBe(true);
      const abort=new AbortController();
      const pending=runAgyReadOnly(executable,['usage','--json'],2000,abort.signal);
      abort.abort();
      expect((await pending).code).not.toBe(0);
    } finally {fs.rmSync(dir,{recursive:true,force:true});}
  });
  it('rejects any inference/interactive arguments without spawning a binary',async()=>{
    expect((await runAgyReadOnly('/nonexistent',['--print','do work'],100)).code).toBeNull();
  });
});
