import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {BackupWriteLease} from '../src/main/storage/backupWriteLease';
import {runGuardedIpc} from '../src/main/storage/profileWriterAdmission';
import {MCPServer} from '../src/main/mcp/server';
import {ProjectStore} from '../src/main/state';
let root:string;let lease:BackupWriteLease;
beforeEach(()=>{root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-admission-qa-'));vi.stubEnv('VECTRAIL_CACHE_DIR',root);lease=new BackupWriteLease(root,'desktop');});
afterEach(()=>{vi.unstubAllEnvs();fs.rmSync(root,{recursive:true,force:true});});
const idle=()=>({verified:true,reasons:[]});
it('unknown future IPC and sync preferences are denied while exclusive; genuine view remains readable',()=>{
 const release=lease.acquireExclusive(idle);let writes=0;
 for(const channel of ['vectrail:save-cloud-ai','vectrail:ui-preferences-flush','vectrail:unknown-new-tool'])expect(()=>runGuardedIpc(lease,channel,()=>writes++)).toThrow();
 expect(runGuardedIpc(lease,'vectrail:get-snapshot',()=>42)).toBe(42);expect(runGuardedIpc(lease,'vectrail:workbench-task-activity-snapshot',()=>43)).toBe(43);expect(writes).toBe(0);release();expect(runGuardedIpc(lease,'vectrail:save-cloud-ai',()=>++writes)).toBe(1);lease.close();
});
it('live MCP tools are denied before execution while exclusive and resume after release',async()=>{
 const store=new ProjectStore();const mcp=new MCPServer(store);mcp.setDataWriteAdmission(()=>lease.enter());const rpc={jsonrpc:'2.0' as const,id:1,method:'tools/call',params:{name:'get_project',arguments:{}}};const release=lease.acquireExclusive(idle);
 expect((await mcp.handleRpc(rpc))?.error).toMatchObject({code:-32001});release();expect((await mcp.handleRpc(rpc))?.error).toBeUndefined();expect(lease.inFlight).toBe(0);store.dispose();lease.close();
});
it('precommit sealing is reversible; successful profile activation can stay sealed',()=>{
 const release=lease.acquireExclusive(idle),unseal=lease.sealWrites();release();expect(()=>lease.run(()=>42)).toThrow();unseal();expect(lease.run(()=>42)).toBe(42);lease.close();
});
it('MCP startup callback writes are pending until listen or early stop settles',async()=>{
 const store=new ProjectStore();const mcp=new MCPServer(store);mcp.start(0);expect(mcp.hasPendingDataWrites()).toBe(true);
 await vi.waitFor(()=>expect(mcp.running).toBe(true),{timeout:2000});expect(mcp.hasPendingDataWrites()).toBe(false);mcp.stop();
 const interrupted=new MCPServer(store);interrupted.start(0);expect(interrupted.hasPendingDataWrites()).toBe(true);interrupted.stop();
 await vi.waitFor(()=>expect(interrupted.hasPendingDataWrites()).toBe(false),{timeout:2000});store.dispose();lease.close();
});
