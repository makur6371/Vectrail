// QA only: normal application exit is part of the data-safety acceptance gate.
// Never erase admission records. A crashed or unclean process fails QA.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const admission='.vectrail-writer-admission-v1';
function fixtureRoot(cache){
 assert(cache&&path.isAbsolute(cache),'Explicit absolute QA profile required');
 const resolved=path.resolve(cache),real=fs.existsSync(resolved)?fs.realpathSync(resolved):resolved,relative=path.relative(fs.realpathSync(process.cwd()),real);
 assert(relative&&!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative),'Profile must be inside this QA checkout');
 assert(relative.split(path.sep).some(part=>/^qa-cache(?:-|$)/.test(part)),'Profile must be disposable QA cache');
 return real;
}
function readAdmission(cache){
 const dir=path.join(fixtureRoot(cache),admission);
 if(!fs.existsSync(dir))return {exists:false,entries:[]};
 assert(fs.lstatSync(dir).isDirectory()&&!fs.lstatSync(dir).isSymbolicLink(),'Invalid QA writer directory');
 return {exists:true,entries:fs.readdirSync(dir),dir};
}
function noProjectLocks(projects=[]){for(const file of projects){assert(path.isAbsolute(file),'Absolute synthetic project path required');assert(!fs.existsSync(file+'.lock'),'Project lock has not naturally cleared');}}
export function assertQaProfileReady(cache,projects=[]){
 assert.deepEqual(readAdmission(cache).entries,[],'Admission records remain: refusing to reopen a dirty QA profile');
 noProjectLocks(projects);
}
const exited=child=>child.exitCode!==null||child.signalCode!==null;
function alive(pid){try{process.kill(pid,0);return true}catch(error){if(error.code==='ESRCH')return false;throw error;}}
async function until(condition,deadline,label){while(Date.now()<deadline){if(condition())return;await pause(100)}throw Error(label);}
export async function closeNativeQaApp({child,cache,evaluate,exe,projects=[],timeoutMs=45000}){
 assert(child?.pid&&!exited(child),'QA application must actually be running before normal quit');
 const snapshot=readAdmission(cache);assert(snapshot.exists,'Packaged application has no writer admission evidence');
 assert.equal(snapshot.entries.length,1,'Expected one active writer in isolated QA profile');
 const name=snapshot.entries[0];assert(/^writer-[-a-f0-9]{36}\.json$/.test(name),'Unexpected admission record');
 const owner=JSON.parse(fs.readFileSync(path.join(snapshot.dir,name),'utf8'));
 assert(owner.version===1&&owner.kind==='desktop'&&name===`writer-${owner.nonce}.json`&&Number.isFinite(owner.startedAt)&&Number.isSafeInteger(owner.pid)&&owner.pid>0&&alive(owner.pid),'Expected live desktop writer');
 // For native portable Windows, the process returned by spawn is a launcher;
 // the main application owns the writer record. We wait for BOTH to exit.
 const deadline=Date.now()+timeoutMs;
 if(process.platform==='darwin'){
   // Closing a window on macOS intentionally leaves the application alive.
   // Ask the exact mounted QA bundle to Quit; never target another application's PID.
   const match=/^(.*\.app)\/Contents\/MacOS\/[^/]+$/.exec(exe??'');assert(match,'Exact mounted macOS QA .app executable required');
   await exec('/usr/bin/osascript',['-e','tell application '+JSON.stringify(match[1])+' to quit'],{timeout:10000});
 }else{
   assert.equal(typeof evaluate,'function','Actual renderer close IPC required');
   // The renderer may disappear before CDP sends its response. Only real
   // app exit + writer release can certify success; a swallowed error cannot.
   const response=await Promise.race([Promise.resolve().then(()=>evaluate('window.vectrail.closeWindow();true')).then(()=> 'acknowledged',()=> 'renderer disconnected or IPC error'),pause(3000).then(()=> 'response pending')]);
   console.log('QA close request:',response,'launcher PID',child.pid,'writer PID',owner.pid);
 }
 try{
   await until(()=>exited(child),deadline,'Normal QA application exit timed out');
   assert.equal(child.exitCode,0,'Application did not exit normally');assert.equal(child.signalCode,null,'App was terminated by a signal');
   await until(()=>!alive(owner.pid),deadline,'Desktop writer process did not exit');
   await until(()=>{const current=readAdmission(cache);return current.exists&&current.entries.length===0},deadline,'Writer admission did not naturally release');
   assertQaProfileReady(cache,projects);
 }catch(error){
   const current=readAdmission(cache);
   console.error('QA close observation:',JSON.stringify({launcherPid:child.pid,launcherExited:exited(child),exitCode:child.exitCode,signalCode:child.signalCode,writerPid:owner.pid,writerAlive:alive(owner.pid),admissionExists:current.exists,admissionCount:current.entries.length,ownedRecordPresent:current.entries.includes(name),projectLocks:projects.map(file=>fs.existsSync(file+'.lock'))}));
   throw error;
 }
 console.log('PASS actual normal application exit, writer admission and project locks naturally released');
}
// Failure cleanup only. Never convert an abnormal quit to a successful test.
export async function cleanupFailedNativeQaApp(child){
 if(!child?.pid||exited(child))return;
 try{
   if(process.platform==='win32'){
     const tool=path.win32.join(process.env.SystemRoot??'','System32','taskkill.exe');assert(path.win32.isAbsolute(tool));
     await exec(tool,['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:5000});
   }else child.kill('SIGTERM');
 }catch{try{child.kill()}catch{}}
 // Do not clean any lock or profile record. This QA step has already failed.
 await until(()=>exited(child),Date.now()+5000,'Failed QA app cleanup timed out');
}
