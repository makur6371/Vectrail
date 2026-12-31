import {describe,it,expect} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {BackupWriteLease} from '../src/main/storage/backupWriteLease';
import {classifyCloseReadiness,waitForCloseReadiness,finishCleanDesktopQuit,hasNativeCloseDialog} from '../src/main/storage/closeReadiness';
const pause=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));
describe('data-safe deferred closure',()=>{
 it('waits only for real classified lease and settles naturally',async()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-close-test-'));const l=new BackupWriteLease(dir,'desktop');try{const running=l.runCloseWaitableProbe(async()=>{await pause(25)});const read=()=>classifyCloseReadiness(l.inFlight,l.closeWaitableInFlight,false);expect(read()).toBe('waiting');expect(()=>l.close()).toThrow();expect(await waitForCloseReadiness(read,new AbortController().signal,300,5)).toBe('ready');await running;l.close();expect(fs.readdirSync(path.join(dir,'.vectrail-writer-admission-v1'))).toEqual([]);}finally{l.close();fs.rmSync(dir,{recursive:true,force:true});}});
 it('active write or unclassified lease always blocks',async()=>{expect(classifyCloseReadiness(1,1,true)).toBe('blocked');expect(classifyCloseReadiness(2,1,false)).toBe('blocked');expect(await waitForCloseReadiness(()=>classifyCloseReadiness(1,0,false),new AbortController().signal)).toBe('blocked');});
 it('cancellation and deadline never approve exit',async()=>{const c=new AbortController();setTimeout(()=>c.abort(),10);expect(await waitForCloseReadiness(()=>'waiting',c.signal,300,5)).toBe('cancelled');expect(await waitForCloseReadiness(()=>'waiting',new AbortController().signal,10,5)).toBe('timeout');});
 it('new active write during waiting cancels the automatically deferred closure',async()=>{let blocked=false;setTimeout(()=>blocked=true,10);expect(await waitForCloseReadiness(()=>blocked?'blocked':'waiting',new AbortController().signal,300,5)).toBe('blocked')});
 it('failed probe releases only its own classification',async()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-close-test-'));const l=new BackupWriteLease(dir,'desktop');try{const release=l.enter();expect(()=>l.runCloseWaitableProbe(()=>{throw Error('probe failed')})).toThrow('probe failed');expect(l.inFlight).toBe(1);expect(l.closeWaitableInFlight).toBe(0);expect(classifyCloseReadiness(l.inFlight,l.closeWaitableInFlight,false)).toBe('blocked');release();l.close();}finally{l.close();fs.rmSync(dir,{recursive:true,force:true});}});
});


describe('platform final quit after natural writer release',()=>{
 it.each(['darwin','win32','linux'] as NodeJS.Platform[])('%s exits only after admission record removed and quit complete marked',platform=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-final-quit-'));const writer=new BackupWriteLease(dir,'desktop');const events:string[]=[];
  try{writer.sealWrites();const record=path.join(dir,'.vectrail-writer-admission-v1');
   const app={quit:()=>{expect(events).toEqual(['complete']);expect(fs.readdirSync(record)).toEqual([]);events.push('quit');},exit:(code:number)=>{expect(code).toBe(0);expect(events).toEqual(['complete']);expect(fs.readdirSync(record)).toEqual([]);events.push('exit');}};
   finishCleanDesktopQuit(platform,writer,app,()=>events.push('complete'));
   expect(events).toEqual(['complete',platform==='darwin'?'exit':'quit']);expect(()=>writer.enter()).toThrow();
  }finally{writer.close();fs.rmSync(dir,{recursive:true,force:true});}
 });
 it('unsealed and exclusive writers refuse finalization without native exit or completion',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-final-quit-'));const writer=new BackupWriteLease(dir,'desktop');let exits=0,marked=0;
  const app={quit:()=>{exits++;},exit:(_code:number)=>{exits++;}};
  try{expect(()=>finishCleanDesktopQuit('darwin',writer,app,()=>marked++)).toThrow(/sealed/);const unlock=writer.acquireExclusive(()=>({verified:true,reasons:[]}));writer.sealWrites();expect(()=>finishCleanDesktopQuit('darwin',writer,app,()=>marked++)).toThrow();expect(exits).toBe(0);expect(marked).toBe(0);expect(fs.readdirSync(path.join(dir,'.vectrail-writer-admission-v1')).sort()).toHaveLength(2);unlock();writer.close();}finally{writer.close();fs.rmSync(dir,{recursive:true,force:true});}
 });
});

describe('native dialog surface',()=>{
 it('only suppresses native dialogs in explicit display-less Linux headless sessions',()=>{
  expect(hasNativeCloseDialog('linux',true,{})).toBe(false);
  expect(hasNativeCloseDialog('linux',true,{DISPLAY:'  ',WAYLAND_DISPLAY:' '})).toBe(false);
  expect(hasNativeCloseDialog('linux',true,{DISPLAY:':99'})).toBe(true);
  expect(hasNativeCloseDialog('linux',true,{WAYLAND_DISPLAY:'wayland-0'})).toBe(true);
  expect(hasNativeCloseDialog('linux',false,{})).toBe(true);
  expect(hasNativeCloseDialog('darwin',true,{})).toBe(true);
  expect(hasNativeCloseDialog('win32',true,{})).toBe(true);
 });
});
