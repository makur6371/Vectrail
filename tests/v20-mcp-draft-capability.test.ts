import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MCPServer, ensureRuntimeBridgeScript, type McpDraftCapability } from '../src/main/mcp/server';
import { ProjectStore } from '../src/main/state';
import * as tools from '../src/main/mcp/tools';

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
function rpc(id: number) {
  return { jsonrpc:'2.0', id, method:'tools/call',
    params:{name:'add_solid',arguments:{color:'#123456',start:id,duration:1,track:'V1'}} };
}
function bridgeRequest(server: MCPServer, message: ReturnType<typeof rpc>, capability?: McpDraftCapability): Promise<any> {
  return new Promise((resolve,reject)=>{
    const bridge=spawn(process.execPath,[ensureRuntimeBridgeScript()],{
      windowsHide:true,stdio:['pipe','pipe','pipe'],
      env:{...process.env,VECTRAIL_MCP_PORT:String(server.listeningPort),
        VECTRAIL_MCP_CLIENT:'bridge-mock',
        ...(capability?{VECTRAIL_MCP_DRAFT_CAPABILITY_FILE:capability.capabilityFile}:{})},
    });
    let output='',error='';
    bridge.stdout.on('data',chunk=>output+=chunk.toString());
    bridge.stderr.on('data',chunk=>error+=chunk.toString());
    bridge.on('error',reject);
    bridge.on('exit',code=>{
      try {if(code!==0)throw new Error(error||'Bridge failed');resolve(JSON.parse(output.trim()));}
      catch(err){reject(err);}
    });
    bridge.stdin.end(JSON.stringify(message)+'\n');
  });
}

describe('External MCP per-turn capability isolation', ()=>{
  let previous: string|undefined, tmp: string;
  let server: MCPServer, live: ProjectStore;
  let drafts: ProjectStore[];
  const createDraft=()=>{const d=live.createDraftClone();drafts.push(d);return d;};

  beforeEach(async ()=>{
    previous=process.env.VECTRAIL_CACHE_DIR;
    tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-mcp-cap-test-'));
    process.env.VECTRAIL_CACHE_DIR=tmp;
    live=new ProjectStore();drafts=[];
    server=new MCPServer(live);
    server.start(0);
    for(let i=0;i<100&&!server.running;i++)await sleep(10);
    expect(server.running).toBe(true);
  });
  afterEach(()=>{
    server.stop();live.dispose();drafts.forEach(d=>d.dispose());vi.restoreAllMocks();
    if(previous===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=previous;
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:6,retryDelay:150});
  });

  async function httpRequest(message: object, token?:string, client='unrelated-client'){
    const response=await fetch(server.endpoint,{method:'POST',headers:{
      'Content-Type':'application/json','X-Vectrail-Client':client,
      ...(token===undefined?{}:{'X-Vectrail-Draft-Token':token}),
    },body:JSON.stringify(message)});
    expect(response.status).toBe(200);
    return await response.json() as any;
  }

  it('uses real HTTP for ordinary clients, session A/B, wrong/stale token, cancellation and revocation',async()=>{
    // Ordinary standalone MCP remains compatible without a draft.
    expect((await httpRequest(rpc(0))).result.isError).toBe(false);
    expect(live.project.clips).toHaveLength(1);
    const liveFile=live.saveToFile(path.join(tmp,'safe.vectrail'));
    const original=fs.readFileSync(liveFile);
    const a=createDraft(), scopeA=server.setMagicDraft(a);
    expect(fs.existsSync(scopeA.capabilityFile)).toBe(true);
    expect((await httpRequest(rpc(1),undefined,'Codex')).error.code).toBe(-32001);
    expect((await httpRequest(rpc(1),'f'.repeat(64),'Codex')).error.code).toBe(-32001);
    expect((await httpRequest(rpc(1),'','Codex')).error.code).toBe(-32001);
    expect(a.project.clips).toHaveLength(1);
    expect((await bridgeRequest(server,rpc(1),scopeA)).result.isError).toBe(false);
    expect(a.project.clips).toHaveLength(2);
    expect(live.project.clips).toHaveLength(1);
    const listed=(await httpRequest({jsonrpc:'2.0',id:42,method:'tools/list'},scopeA.token)).result.tools;
    expect(listed.some((t:any)=>t.name==='add_solid')).toBe(true);
    expect(listed.some((t:any)=>t.name==='save_project')).toBe(false);
    expect(server.closeMagicDraft(scopeA.token)).toMatchObject({closed:true,authenticated:true,inFlight:0});
    expect(fs.existsSync(scopeA.capabilityFile)).toBe(false);

    // Even the real bridge cannot fall back to tokenless ordinary requests
    // when its scope's private capability file has been removed.
    expect((await bridgeRequest(server,rpc(2),scopeA)).error.code).toBe(-32000);
    expect((await httpRequest(rpc(2),scopeA.token)).error.code).toBe(-32001);
    const b=createDraft(),scopeB=server.setMagicDraft(b);
    expect(scopeA.token).not.toBe(scopeB.token);
    expect((await httpRequest(rpc(2),scopeA.token)).error.code).toBe(-32001);
    expect(server.closeMagicDraft(scopeA.token).closed).toBe(false); // can't revoke B
    expect((await httpRequest(rpc(2),scopeB.token)).result.isError).toBe(false);
    expect(b.project.clips).toHaveLength(2);
    expect(live.project.clips).toHaveLength(1);
    expect(server.closeMagicDraft(scopeB.token).closed).toBe(true);
    expect((await httpRequest(rpc(3),scopeB.token)).error.code).toBe(-32001);
    expect(fs.readFileSync(liveFile)).toEqual(original);
    // Normal legacy client after the scoped activity is over still works.
    expect((await httpRequest(rpc(3))).result.isError).toBe(false);
    expect(live.project.clips).toHaveLength(2);
  },20000);

  it('a cancelled in-flight request can only touch its old draft, cannot notify/modify a new run or commit',async()=>{
    const a=createDraft(), onA=vi.fn(),scopeA=server.setMagicDraft(a,onA);
    const originalTool=tools.callMCPTool;
    let release!:()=>void,entered!:()=>void;
    const gate=new Promise<void>(resolve=>release=resolve), ready=new Promise<void>(resolve=>entered=resolve);
    vi.spyOn(tools,'callMCPTool').mockImplementationOnce(async (name,args,store,client)=>{
      entered();await gate;return originalTool(name,args,store,client);
    });
    const pending=server.handleRpc(rpc(1),'session A',scopeA.token);
    await ready;
    expect((await server.handleRpc(rpc(2),'session A',scopeA.token))?.error).toMatchObject({code:-32001});
    expect(server.closeMagicDraft(scopeA.token)).toMatchObject({closed:true,inFlight:1});
    const b=createDraft(),onB=vi.fn(),scopeB=server.setMagicDraft(b,onB);
    release();
    expect((await pending)?.error).toMatchObject({code:-32001});
    expect(onA).not.toHaveBeenCalled();
    expect(onB).not.toHaveBeenCalled();
    expect(live.project.clips).toHaveLength(0);
    expect(b.project.clips).toHaveLength(0);
    expect(server.closeMagicDraft(scopeB.token).closed).toBe(true);
  });

  it('will not begin a draft while an ordinary live operation remains in flight', async()=>{
    let release!:()=>void,entered!:()=>void;
    const gate=new Promise<void>(resolve=>release=resolve),ready=new Promise<void>(resolve=>entered=resolve);
    const original=tools.callMCPTool;
    vi.spyOn(tools,'callMCPTool').mockImplementationOnce(async(name,args,store,client)=>{
      entered();await gate;return original(name,args,store,client);
    });
    const pending=server.handleRpc(rpc(1),'legacy');
    await ready;
    const draft=createDraft();
    expect(()=>server.setMagicDraft(draft)).toThrow(/active/i);
    release();await pending;
    expect(live.project.clips).toHaveLength(1);
    const scoped=server.setMagicDraft(createDraft());server.closeMagicDraft(scoped.token);
  });
});
