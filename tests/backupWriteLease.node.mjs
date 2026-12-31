import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { BackupWriteLease, WRITER_ADMISSION_DIR } from '../src/main/storage/backupWriteLease.ts';
const idle=()=>({verified:true,reasons:[]});
const moduleURL=new URL('../src/main/storage/backupWriteLease.ts',import.meta.url).href;
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-lease-fixture-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;}
async function child(root, action='writer') {
  const source=`import {BackupWriteLease} from ${JSON.stringify(moduleURL)};const l=new BackupWriteLease(process.argv[1],'cli');if(process.argv[2]==='exclusive')l.acquireExclusive(()=>({verified:true,reasons:[]}));console.log('ready');process.stdin.on('data',()=>{l.close();process.exit(0);});`;
  const p=spawn(process.execPath,['--input-type=module','-e',source,root,action],{stdio:['pipe','pipe','pipe']});
  let stderr='';p.stderr.on('data',v=>stderr+=v);let output='';
  await new Promise((resolve,reject)=>{p.stdout.on('data',d=>{output+=d;if(output.includes('ready'))resolve();});p.once('exit',code=>reject(Error(`child ${code}: ${stderr}`)));});return p;
}
test('in-flight synchronous/async operations hold lease until settlement; errors release',async t=>{
 const a=new BackupWriteLease(fixture(t),'desktop');let settle;const active=a.run(()=>new Promise(resolve=>settle=resolve));assert.equal(a.inFlight,1);assert.throws(()=>a.acquireExclusive(idle),/operation is still running/);settle(3);assert.equal(await active,3);assert.equal(a.inFlight,0);
 assert.throws(()=>a.run(()=>{throw Error('test')}),/test/);await assert.rejects(a.run(async()=>{throw Error('async failure')}),/async failure/);assert.equal(a.inFlight,0);const unlock=a.acquireExclusive(idle);assert.throws(()=>a.run(()=>42),/Finish backup/);assert.throws(()=>a.close(),/Operations still running/);unlock();unlock();assert.equal(a.run(()=>42),42);a.close();
});
test('unproved background work refuses exclusive, no lock file or edits',t=>{const root=fixture(t),a=new BackupWriteLease(root,'desktop');assert.throws(()=>a.acquireExclusive(()=>({verified:false,reasons:['iOS listener state unknown']})),/iOS listener/);assert.equal(fs.existsSync(path.join(root,WRITER_ADMISSION_DIR,'exclusive.json')),false);a.close();});
test('two real Node processes cannot acquire exclusive against another live writer; close allows retry',async t=>{const root=fixture(t),a=new BackupWriteLease(root,'desktop'),p=await child(root);t.after(()=>p.kill());assert.throws(()=>a.acquireExclusive(idle),/Another writer/);assert.equal(a.inspectOwners().length,2);const done=once(p,'exit');p.stdin.write('close');await done;const unlock=a.acquireExclusive(idle);assert.throws(()=>new BackupWriteLease(root,'cli'),/backup\/restore operation/);await assert.rejects(child(root),/backup\/restore operation/);unlock();a.close();});
test('crash/abandoned writer retains marker; stale owner is not auto-deleted or overwritten',async t=>{const root=fixture(t),a=new BackupWriteLease(root,'desktop'),p=await child(root);const done=once(p,'exit');p.kill('SIGKILL');await done;assert.throws(()=>a.acquireExclusive(idle),/interrupted admission/);assert.equal(a.inspectOwners().length,2);assert.ok(a.inspectOwners().some(o=>!o.possiblyAlive));a.close();});
test('exclusive owner crash leaves both records; new writers and reinstallation fail closed',async t=>{const root=fixture(t),p=await child(root,'exclusive');const done=once(p,'exit');p.kill('SIGKILL');await done;assert.throws(()=>new BackupWriteLease(root,'desktop'),/interrupted/);const entries=fs.readdirSync(path.join(root,WRITER_ADMISSION_DIR));assert.ok(entries.includes('exclusive.json'));assert.equal(entries.filter(x=>x.startsWith('writer-')).length,1);});
test('abandoned admission gate is never timed out/replaced',t=>{const root=fixture(t),a=new BackupWriteLease(root,'desktop');const gate=path.join(root,WRITER_ADMISSION_DIR,'gate');fs.mkdirSync(gate);assert.throws(()=>a.acquireExclusive(idle),/admission transaction/);assert.throws(()=>new BackupWriteLease(root,'cli'),/admission transaction/);assert.ok(fs.existsSync(gate));});
