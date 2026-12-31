#!/usr/bin/env node
// Actual mounted DMG normal LaunchServices entry + native chooser cancel preflight.
// NO app.asar modification, no dialog mock, no Gatekeeper/TCC changes, no key/API.
// This is one capability subgate, NOT the full data/longline business verdict.
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import http from 'node:http';import {spawn,execFile} from 'node:child_process';import {promisify} from 'node:util';import {createHash} from 'node:crypto';import {createReadStream} from 'node:fs';import assert from 'node:assert/strict';import {fileURLToPath} from 'node:url';
assert.equal(process.platform,'darwin','Do not run on Linux or Windows: actual Mac native gate only');
assert(process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.RUNNER_OS==='macOS'&&process.env.GITHUB_REF==='refs/heads/qa/v20-new-home-review-20261231'&&process.env.VECTRAIL_NATIVE_QA_ALLOWED==='1','Dedicated authorized hosted QA only');
assert(!process.env.VECTRAIL_CACHE_DIR&&!process.env.EDITROOM_CACHE_DIR,'No isolated cache override for actual default-profile native chooser gate');
const [asset,sha,wantedArch]=process.argv.slice(2);assert(asset&&/^[a-f0-9]{64}$/.test(sha)&&['arm64','x64'].includes(wantedArch)&&process.arch===wantedArch);
const exec=promisify(execFile),root=fs.realpathSync(process.cwd()),qa=path.join(root,'qa-cache');fs.mkdirSync(qa,{recursive:true});
const run=fs.mkdtempSync(path.join(qa,'mac-real-native-')),mount=path.join(run,'mount');fs.mkdirSync(mount,{mode:0o700});const dmg=fs.realpathSync(asset);
const owns=(parent,file)=>{const rel=path.relative(parent,file);return rel!==''&&rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel)};
assert(owns(root,dmg),'Expected candidate DMG in QA checkout');
const hash=async f=>{const h=createHash('sha256');for await(const part of createReadStream(f))h.update(part);return h.digest('hex')};
assert.equal(await hash(dmg),sha,'DMG does not match exact verified candidate');
const profile=path.join(os.homedir(),'Library','Application Support','Vectrail');assert(!fs.existsSync(profile),'A prior default-profile directory exists. Refuse to touch it; use a fresh dedicated Mac login.');
const delay=ms=>new Promise(r=>setTimeout(r,ms));const log=(stage,data={})=>{const row={stage,t:new Date().toISOString(),...data};console.log(JSON.stringify(row));fs.appendFileSync(path.join(run,'evidence.ndjson'),JSON.stringify(row)+'\n',{mode:0o600});};
const wait=async(fn,ms,label)=>{const end=Date.now()+ms;let last;while(Date.now()<end){try{const x=await fn();if(x)return x}catch(e){last=e.message}await delay(200)}throw Error(label+': '+(last||'timeout'))};
const port=await new Promise((resolve,reject)=>{const s=http.createServer();s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))})});
const helper=fileURLToPath(new URL('./qa-macos-native-witness.jxa',import.meta.url));
let mounted=false,launched=false,ownedPid,ws,app,open,normal=false;
function writer(){const dir=path.join(profile,'.vectrail-writer-admission-v1');const records=fs.readdirSync(dir);if(records.length!==1||!/^writer-[a-f0-9-]{36}\.json$/.test(records[0]))return null;const x=JSON.parse(fs.readFileSync(path.join(dir,records[0]),'utf8'));return x.kind==='desktop'&&x.pid>1?x:null;}
function alive(pid){try{process.kill(pid,0);return true}catch(e){if(e.code==='ESRCH')return false;throw e}}
const cdpGet=route=>fetch('http://127.0.0.1:'+port+route,{signal:AbortSignal.timeout(1800)}).then(async r=>{log('cdp-http',{route,status:r.status});if(!r.ok)throw Error('HTTP '+r.status);return r.json()});
const native=async(expected,button='')=>{
 assert(ownedPid&&writer()?.pid===ownedPid&&alive(ownedPid),'Not current owned real writer');
 try{const {stdout}=await exec('/usr/bin/osascript',['-l','JavaScript',helper,String(ownedPid),expected,button],{timeout:12000,maxBuffer:256*1024});const result=JSON.parse(stdout);log('native-ax-witness',{expected,requestedButton:button,...result});return result;}
 catch(e){log('native-ax-unavailable',{error:String(e.stderr||e.message).slice(0,500)});throw Error('Native accessibility/AppleEvents unavailable or actual dialog not addressable. Do not change permissions automatically.');}
};
try{
 const verify=await exec('/usr/bin/hdiutil',['verify',dmg],{timeout:180000});log('dmg-verified',{sha,bytes:fs.statSync(dmg).size,tail:verify.stdout.slice(-200)});
 await exec('/usr/bin/hdiutil',['attach','-readonly','-nobrowse','-mountpoint',mount,dmg],{timeout:90000});mounted=true;
 app=path.join(mount,'Vectrail.app');const exe=path.join(app,'Contents','MacOS','Vectrail');assert(fs.statSync(exe).isFile());
 const actualArch=(await exec('/usr/bin/lipo',['-archs',exe],{timeout:10000})).stdout.trim();assert.equal(actualArch,wantedArch==='x64'?'x86_64':'arm64');
 for(const [name,program,args] of [['codesign','/usr/bin/codesign',['--verify','--deep','--strict',app]],['spctl','/usr/sbin/spctl',['--assess','--type','execute','--verbose=4',app]]]){
   try{const r=await exec(program,args,{timeout:15000});log(name,{status:'accepted',stderr:r.stderr.slice(0,400)});}
   catch(e){log(name,{status:'rejected-or-unavailable',code:e.code,stderr:String(e.stderr||e.message).slice(0,700)});}
 }
 // No xattr change, no policy modification. Actual LaunchServices open, not direct binary fallback.
 open=spawn('/usr/bin/open',['-n','-W','-a',app,'--args','--remote-debugging-port='+port,'--remote-debugging-address=127.0.0.1'],{stdio:['ignore','pipe','pipe']});launched=true;
 open.stdout.on('data',x=>log('launchservices-stdout',{text:String(x).slice(0,500)}));open.stderr.on('data',x=>log('launchservices-stderr',{text:String(x).slice(0,500)}));open.on('error',e=>log('launchservices-error',{message:e.message}));open.on('exit',(code,signal)=>log('launchservices-exit',{code,signal}));
 const owner=await wait(()=>writer(),60000,'No native default-profile writer after normal open');ownedPid=owner.pid;assert(alive(ownedPid));
 const product=(await exec('/bin/ps',['-p',String(ownedPid),'-o','comm='],{timeout:5000})).stdout.trim();log('actual-writer-pid',{pid:ownedPid,comm:product,expectedExe:exe,arch:actualArch});
 // If Gatekeeper blocks or the app is translocated, do not relaunch directly or bypass; report boundary.
 assert(product===exe||fs.realpathSync(product)===fs.realpathSync(exe),'Unexpected real executable (including possible App Translocation)');
 const target=await wait(async()=>{const rows=await cdpGet('/json/list');assert(Array.isArray(rows));log('cdp-targets',{rows:rows.map(t=>({type:t.type,url:t.url}))});return rows.find(t=>t.type==='page'&&typeof t.url==='string'&&t.url.startsWith('file:')&&t.url.includes('/app.asar/dist/index.html'));},30000,'Actual package renderer CDP target unavailable');
 const targetPath=fileURLToPath(target.url),expected=path.join(app,'Contents','Resources','app.asar','dist','index.html');assert.equal(targetPath,expected);
 const addr=new URL(target.webSocketDebuggerUrl);assert(addr.protocol==='ws:'&&['127.0.0.1','localhost','[::1]'].includes(addr.hostname)&&Number(addr.port)===port);
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{const timer=setTimeout(()=>j(Error('CDP websocket open timeout')),5000);ws.onopen=()=>{clearTimeout(timer);r()};ws.onerror=()=>{clearTimeout(timer);j(Error('CDP websocket failed'))}});
 let id=0;const pending=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data),p=pending.get(m.id);if(p){pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)}};
 const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id,timer=setTimeout(()=>{pending.delete(n);reject(Error('CDP '+method+' timeout'))},12000);pending.set(n,{resolve,reject,timer});ws.send(JSON.stringify({id:n,method,params}))});
 const ev=async expression=>{const x=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(x.exceptionDetails)throw Error(x.exceptionDetails.text);return x.result.value};
 await wait(()=>ev('!!window.vectrail&&!!document.querySelector("[data-testid=vectrail-app]")'),30000,'Real renderer/preload unavailable');log('actual-renderer-preload',{url:target.url});
 const status=await ev('window.vectrail.getProfileStatus()');assert.equal(status.mode,'default');assert.equal(fs.realpathSync(status.dataRoot),fs.realpathSync(profile));
 const click=async id=>{const selector=JSON.stringify('[data-testid='+id+']');assert(await ev('(()=>{const b=document.querySelector('+selector+');if(!b||b.disabled)return false;b.click();return true})()'));await delay(200)};
 await ev("window.vectrail.patchUiPreferences({'vectrail.locale.v1':'zh','vectrail.workspaceMode.v1':'home'})");await send('Page.reload');await wait(()=>ev('!!document.querySelector("[data-testid=home-nav-settings]")'),30000,'Home missing');
 await click('home-nav-settings');await click('settings-nav-storage');await wait(()=>ev('!!document.querySelector("[data-testid=data-management-panel]")&&!document.querySelector("[data-testid=data-refresh]").disabled'),30000,'Actual storage panel missing');
 await click('data-backup-open');assert(await ev('document.querySelector("[data-testid=data-plan]").disabled'));await click('data-choose-destination');
 // If the verified actual chooser is not accessible, stop. Never fabricate cancellation/approval.
 const title='Choose backup or restoration destination';const seen=await wait(async()=>{const x=await native(title);return x.matched&&x.buttons.includes('Cancel')?x:null},30000,'Actual native directory chooser not observed');
 assert(seen.matched);const cancelled=await native(title,'Cancel');assert.equal(cancelled.clicked,'Cancel');await wait(()=>ev('document.querySelector("[data-testid=data-plan]").disabled'),15000,'Native chooser cancellation not reflected');
 const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(run,'cancelled-chooser.png'),Buffer.from(shot.data,'base64'));log('native-chooser-cancel-pass',{profileDefault:true,planDisabled:true});
 await exec('/usr/bin/osascript',['-e','tell application '+JSON.stringify(app)+' to quit'],{timeout:15000});await wait(()=>!alive(ownedPid),45000,'Native app failed to quit');
 const ad=path.join(profile,'.vectrail-writer-admission-v1');assert(fs.existsSync(ad)&&fs.readdirSync(ad).length===0,'Actual writer admission did not naturally release');
 normal=true;log('native-normal-quit',{pid:ownedPid,naturalWriterRelease:true});
 console.log('PASS launchservices actual DMG/default-profile renderer + actual native chooser denial and natural quit; full backup/restore+longline remains separate');
}catch(e){log('failure',{error:e.message});process.exitCode=1;}
finally{
 try{ws?.close()}catch{}
 // On failure, ask only the exact owned mounted app to quit; leave all locks/data as evidence.
 if(launched&&!normal&&ownedPid&&alive(ownedPid)){try{await exec('/usr/bin/osascript',['-e','tell application '+JSON.stringify(app)+' to quit'],{timeout:10000});await wait(()=>!alive(ownedPid),15000,'Failure cleanup normal quit unavailable');}catch(e){log('failure-cleanup-blocked',{error:e.message});}}
 if(mounted&&(!ownedPid||!alive(ownedPid))){try{await exec('/usr/bin/hdiutil',['detach',mount],{timeout:20000});log('dmg-detached')}catch(e){log('detach-blocked',{error:e.message});process.exitCode=1;}}
}
