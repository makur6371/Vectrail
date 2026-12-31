import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {assertQaProfileReady,closeNativeQaApp,cleanupFailedNativeQaApp} from './qa-native-clean-exit.mjs';
const root=path.resolve('qa-cache');fs.mkdirSync(root,{recursive:true});
const writer='writer-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.json';
function fixture(t){const cache=fs.mkdtempSync(path.join(root,'native-clean-exit-'));t.after(()=>fs.rmSync(cache,{recursive:true,force:true}));return cache;}
async function app(cache,leaveMarker=false){
 const proc=spawn(process.execPath,['--input-type=module','-e',`import fs from 'node:fs';import path from 'node:path';const [cache,leave]=process.argv.slice(1),dir=path.join(cache,'.vectrail-writer-admission-v1'),marker=path.join(dir,${JSON.stringify(writer)});fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(marker,JSON.stringify({pid:process.pid,kind:'desktop',version:1,nonce:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',startedAt:Date.now()}));process.stdout.write('ready\\n');process.stdin.once('data',()=>{if(leave==='false')fs.unlinkSync(marker);process.exit(0);});`,cache,String(leaveMarker)],{stdio:['pipe','pipe','inherit'],windowsHide:true});
 await Promise.race([once(proc.stdout,'data'),once(proc,'exit').then(([code])=>{throw Error('fixture exited before readiness: '+code)})]);return proc;
}
// This synthetic child is not an Electron app; exercise the shared Windows/Linux
// close IPC callback and the real process/record checks, never fake a Mac quit.
test('real child clean exit naturally releases QA writer, then same profile reopens',{skip:process.platform==='darwin'},async t=>{
 const cache=fixture(t);assertQaProfileReady(cache);const child=await app(cache);t.after(()=>cleanupFailedNativeQaApp(child));
 await closeNativeQaApp({child,cache,evaluate:cmd=>{assert.match(cmd,/closeWindow/);child.stdin.end('close\n');},timeoutMs:3000});
 assertQaProfileReady(cache);const again=await app(cache);t.after(()=>cleanupFailedNativeQaApp(again));
 await closeNativeQaApp({child:again,cache,evaluate:()=>{again.stdin.end('close\n');},timeoutMs:3000});assertQaProfileReady(cache);
});
test('process exit without marker release is a failure, marker is retained',{skip:process.platform==='darwin'},async t=>{
 const cache=fixture(t),child=await app(cache,true);t.after(()=>cleanupFailedNativeQaApp(child));
 await assert.rejects(closeNativeQaApp({child,cache,evaluate:()=>{child.stdin.end('close\n');},timeoutMs:500}),/did not naturally release/);
 assert(fs.existsSync(path.join(cache,'.vectrail-writer-admission-v1',writer)));assert.throws(()=>assertQaProfileReady(cache),/Admission records remain/);
});
test('refuse dirty project lock and non-QA profile without deleting either',t=>{
 const cache=fixture(t),project=path.join(cache,'fixture.vectrail');fs.writeFileSync(project+'.lock','keep');
 assert.throws(()=>assertQaProfileReady(cache,[project]),/Project lock/);assert.equal(fs.readFileSync(project+'.lock','utf8'),'keep');
 assert.throws(()=>assertQaProfileReady(path.resolve('outside-profile')),/disposable QA/);
});
