import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {MCPServer,ensureRuntimeBridgeScript} from '../src/main/mcp/server';
import {ProjectStore} from '../src/main/state';
let root:string,dirA:string,dirB:string,storeA:ProjectStore,storeB:ProjectStore,serverA:MCPServer,serverB:MCPServer;
const runtime=(dir:string)=>path.join(dir,'Runtime');
const bridgePath=(dir:string)=>path.join(runtime(dir),'vectrail-mcp-bridge.js');
const marker=(dir:string)=>path.join(runtime(dir),'mcp-port.json');
const rpc=(id=1)=>({jsonrpc:'2.0',id,method:'tools/call',params:{name:'add_solid',arguments:{color:'#112233',start:0,duration:1,track:'V1'}}});
const init={jsonrpc:'2.0',id:2,method:'initialize',params:{clientInfo:{name:'standalone-node-test'}}};
async function start(dir:string){vi.stubEnv('VECTRAIL_CACHE_DIR',dir);const store=new ProjectStore(),server=new MCPServer(store);server.start(0);await vi.waitFor(()=>expect(server.running).toBe(true),{timeout:3000});return {store,server};}
beforeEach(async()=>{root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-copied-mcp-'));dirA=path.join(root,'profile-A');dirB=path.join(root,'profile-B');({store:storeA,server:serverA}=await start(dirA));({store:storeB,server:serverB}=await start(dirB));});
afterEach(()=>{vi.stubEnv('VECTRAIL_CACHE_DIR',dirA);serverA?.stop();storeA?.dispose();vi.stubEnv('VECTRAIL_CACHE_DIR',dirB);serverB?.stop();storeB?.dispose();vi.unstubAllEnvs();fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
function run(args:string[],message:object,overrides:Record<string,string|undefined>={}):Promise<any>{
 const env={...process.env};for(const k of ['VECTRAIL_MCP_PORT','EDITROOM_MCP_PORT','VECTRAIL_MCP_DRAFT_CAPABILITY_FILE'])delete env[k];for(const [k,v] of Object.entries(overrides)){if(v===undefined)delete env[k];else env[k]=v;}
 return new Promise((resolve,reject)=>{const child=spawn(process.execPath,args,{env,stdio:['pipe','pipe','pipe'],windowsHide:true});let out='',err='';const timer=setTimeout(()=>{child.kill();reject(Error('Copied Node bridge timed out'));},8000);child.stdout.on('data',c=>out+=c);child.stderr.on('data',c=>err+=c);child.on('error',e=>{clearTimeout(timer);reject(e);});child.on('close',code=>{clearTimeout(timer);try{expect(code).toBe(0);expect(err).not.toContain('Cannot find module');resolve(JSON.parse(out.trim()));}catch(e){reject(Error('Node bridge failed: '+String(e)+' '+err+' '+out));}});child.stdin.end(JSON.stringify(message)+'\n');});
}
it('actual copied standalone script ignores inherited profile variables, handshake and edits its own project, exits',async()=>{
 expect(fs.readdirSync(runtime(dirA)).filter(n=>n==='vectrail-mcp-bridge.js')).toHaveLength(1);
 expect((await run([bridgePath(dirA)],init,{VECTRAIL_CACHE_DIR:dirB})).result.serverInfo.name).toBe('vectrail');
 expect((await run([bridgePath(dirA)],rpc(),{VECTRAIL_CACHE_DIR:dirB})).result.isError).toBe(false);
 expect(storeA.project.clips).toHaveLength(1);expect(storeB.project.clips).toHaveLength(0);
});
it('explicit different profile port is rejected before any tool and correct explicit port is accepted',async()=>{
 const bad=await run([bridgePath(dirA)],rpc(),{VECTRAIL_MCP_PORT:String(serverB.listeningPort)});expect(bad.error.code).toBe(-32000);
 expect(storeA.project.clips).toHaveLength(0);expect(storeB.project.clips).toHaveLength(0);
 expect((await run([bridgePath(dirA)],rpc(),{VECTRAIL_MCP_PORT:String(serverA.listeningPort)})).result.isError).toBe(false);expect(storeA.project.clips).toHaveLength(1);
});
it('stale Runtime discovery pointing at recycled other-profile port and missing discovery fail closed',async()=>{
 const original=fs.readFileSync(marker(dirA),'utf8'),value=JSON.parse(original);value.port=serverB.listeningPort;fs.writeFileSync(marker(dirA),JSON.stringify(value));
 expect((await run([bridgePath(dirA)],rpc())).error.code).toBe(-32000);expect(storeB.project.clips).toHaveLength(0);
 fs.unlinkSync(marker(dirA));expect((await run([bridgePath(dirA)],rpc(),{VECTRAIL_MCP_PORT:String(serverA.listeningPort)})).error.code).toBe(-32000);expect(storeA.project.clips).toHaveLength(0);
 fs.writeFileSync(marker(dirA),original);
});
it('scoped copied bridge authenticates, wrong or expired capability never falls back',async()=>{
 const draft=storeA.createDraftClone(),scope=serverA.setMagicDraft(draft);try{
 expect((await run([bridgePath(dirA)],init,{VECTRAIL_MCP_DRAFT_CAPABILITY_FILE:scope.capabilityFile})).result.serverInfo.name).toBe('vectrail');
 expect((await run([bridgePath(dirA)],rpc(),{VECTRAIL_MCP_DRAFT_CAPABILITY_FILE:scope.capabilityFile})).result.isError).toBe(false);expect(draft.project.clips).toHaveLength(1);expect(storeA.project.clips).toHaveLength(0);
 expect((await run([bridgePath(dirA)],rpc())).error.code).toBe(-32001);
 const wrongFile=path.join(root,'wrong-capability');fs.writeFileSync(wrongFile,'f'.repeat(64));expect((await run([bridgePath(dirA)],rpc(),{VECTRAIL_MCP_DRAFT_CAPABILITY_FILE:wrongFile})).error.code).toBe(-32001);
 expect(serverA.closeMagicDraft(scope.token).closed).toBe(true);expect((await run([bridgePath(dirA)],rpc(),{VECTRAIL_MCP_DRAFT_CAPABILITY_FILE:scope.capabilityFile})).error.code).toBe(-32000);expect(storeA.project.clips).toHaveLength(0);
 }finally{serverA.closeMagicDraft(scope.token);draft.dispose();}
});
it('compiled app entry can explicitly bind selected Runtime; same-location old script is replaced without redirecting other profile',async()=>{
 vi.stubEnv('VECTRAIL_CACHE_DIR',dirA);const old='throw Error("stale legacy script")';fs.writeFileSync(bridgePath(dirA),old);expect(ensureRuntimeBridgeScript()).toBe(bridgePath(dirA));expect(fs.readFileSync(bridgePath(dirA),'utf8')).not.toBe(old);
 const entry=path.join(root,'app-entry.js');fs.copyFileSync(bridgePath(dirA),entry);
 const snippet=`require(${JSON.stringify(entry)}).runStdioMcpBridge(undefined,${JSON.stringify(runtime(dirA))})`;
 expect((await run(['-e',snippet],rpc(),{VECTRAIL_CACHE_DIR:dirB})).result.isError).toBe(false);expect(storeA.project.clips).toHaveLength(1);expect(storeB.project.clips).toHaveLength(0);
});
it.skipIf(process.platform==='win32')('linked runtime marker is rejected instead of following other profile',async()=>{
 const original=fs.readFileSync(marker(dirA));fs.unlinkSync(marker(dirA));fs.symlinkSync(marker(dirB),marker(dirA));
 try{expect((await run([bridgePath(dirA)],rpc())).error.code).toBe(-32000);expect(storeB.project.clips).toHaveLength(0);}
 finally{fs.unlinkSync(marker(dirA));fs.writeFileSync(marker(dirA),original);}
});
