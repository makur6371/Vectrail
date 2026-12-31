import {describe,it,expect} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {BackupWriteLease} from '../src/main/storage/backupWriteLease';
import {classifyCloseReadiness,waitForCloseReadiness} from '../src/main/storage/closeReadiness';
const pause=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));
describe('data-safe deferred closure',()=>{
 it('waits only for real classified lease and settles naturally',async()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-close-test-'));const l=new BackupWriteLease(dir,'desktop');try{const running=l.runCloseWaitableProbe(async()=>{await pause(25)});const read=()=>classifyCloseReadiness(l.inFlight,l.closeWaitableInFlight,false);expect(read()).toBe('waiting');expect(()=>l.close()).toThrow();expect(await waitForCloseReadiness(read,new AbortController().signal,300,5)).toBe('ready');await running;l.close();expect(fs.readdirSync(path.join(dir,'.vectrail-writer-admission-v1'))).toEqual([]);}finally{l.close();fs.rmSync(dir,{recursive:true,force:true});}});
 it('active write or unclassified lease always blocks',async()=>{expect(classifyCloseReadiness(1,1,true)).toBe('blocked');expect(classifyCloseReadiness(2,1,false)).toBe('blocked');expect(await waitForCloseReadiness(()=>classifyCloseReadiness(1,0,false),new AbortController().signal)).toBe('blocked');});
 it('cancellation and deadline never approve exit',async()=>{const c=new AbortController();setTimeout(()=>c.abort(),10);expect(await waitForCloseReadiness(()=>'waiting',c.signal,300,5)).toBe('cancelled');expect(await waitForCloseReadiness(()=>'waiting',new AbortController().signal,10,5)).toBe('timeout');});
 it('new active write during waiting cancels the automatically deferred closure',async()=>{let blocked=false;setTimeout(()=>blocked=true,10);expect(await waitForCloseReadiness(()=>blocked?'blocked':'waiting',new AbortController().signal,300,5)).toBe('blocked')});
 it('failed probe releases only its own classification',async()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-close-test-'));const l=new BackupWriteLease(dir,'desktop');try{const release=l.enter();expect(()=>l.runCloseWaitableProbe(()=>{throw Error('probe failed')})).toThrow('probe failed');expect(l.inFlight).toBe(1);expect(l.closeWaitableInFlight).toBe(0);expect(classifyCloseReadiness(l.inFlight,l.closeWaitableInFlight,false)).toBe('blocked');release();l.close();}finally{l.close();fs.rmSync(dir,{recursive:true,force:true});}});
});
