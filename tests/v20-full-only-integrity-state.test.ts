import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {it,expect} from 'vitest';
import {FullPiRuntimeManager} from '../src/main/magic/fullPiRuntimeManager';
import {nativeRuntimeResourceDirectory} from '../src/main/magic/nodeBootstrap';
it.skipIf(process.platform!=='linux'||process.arch!=='x64')('actual source-pinned Node and missing active SDK latch unavailable without disabling the repair path or changing selected Full',()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vt-full-only-int-'));let availabilityEvents=0,settingWrites=0;
 const manager=new FullPiRuntimeManager({
  runtimeRoot:()=>tmp,planDirectory:()=>path.resolve('resources/full-pi-plan'),bundledNode:()=>path.join(nativeRuntimeResourceDirectory(),'node'),
  getSelected:()=>'full-sdk',setSelected:()=>{settingWrites++;},isAgentIdle:()=>true,isProfileCurrent:()=>true,
  // Local fixture uses the source-pinned Linux plan only. No actual
  // production permission is granted or source approval map changed.
  policy:()=>({downloadAllowed:true,activationAllowed:true,reason:''}),approveInstall:async()=>false,
  approveAction:async()=>false,beginInstall:()=>()=>{},acquireExclusive:async()=>()=>{},onAvailabilityChange:()=>{availabilityEvents++;}
 });
 try{
  expect(manager.status()).toMatchObject({platformVerified:true,activationAllowed:true,selected:'full-sdk',runtimeIntegrityFailed:false});
  expect(manager.resolveRuntime()).toBeUndefined();const status=manager.status();
  expect(status).toMatchObject({runtimeIntegrityFailed:true,canDownload:true,selected:'full-sdk'});expect(status.reason).toContain('最近一次实际完整性校验失败');
  expect(availabilityEvents).toBe(1);expect(settingWrites).toBe(0);expect(manager.resolveRuntime()).toBeUndefined();expect(availabilityEvents).toBe(1);
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});
