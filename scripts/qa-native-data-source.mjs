import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import {spawn,execFileSync} from 'node:child_process';import assert from 'node:assert/strict';
// Source-level native Electron data integration; package tests remain separate.
// Hosted macOS or explicitly isolated Dot Linux only. No Vectrail user directory.
const onHosted=(process.platform==='darwin'||process.platform==='linux')&&process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.GITHUB_REF==='refs/heads/qa/v20-new-home-review-20261231';
const onDot=process.platform==='linux'&&process.env.VECTRAIL_DOT_LINUX_QA==='1';
assert(onHosted||onDot,'Requires hosted Mac QA or explicitly scoped Dot Linux fixture');
const root=fs.realpathSync(process.cwd()),out=path.join(root,'qa-cache');fs.mkdirSync(out,{recursive:true});const run=fs.mkdtempSync(path.join(fs.realpathSync(out),'data-ui-'));
const home=path.join(run,'home'),documents=path.join(run,'docs'),backup=path.join(run,'backups'),restores=path.join(run,'restores'),data=process.platform==='darwin'?path.join(home,'Library','Application Support'):path.join(home,'data'),original=path.join(data,'Vectrail'),electronDefault=path.join(run,'electron-default');
for(const dir of [home,documents,backup,restores,data,path.join(home,'Videos'),path.join(home,'config'),path.join(home,'cache'),electronDefault])fs.mkdirSync(dir,{recursive:true});
const wait=ms=>new Promise(r=>setTimeout(r,ms));const portOf=()=>new Promise(r=>{const s=http.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p))})});const port=await portOf(),mcp=await portOf();
const inherited=Object.fromEntries(Object.entries(process.env).filter(([key])=>!['home','userprofile','appdata','localappdata','vectrail_cache_dir','editroom_cache_dir','electron_run_as_node','vite_dev_server_url'].includes(key.toLowerCase())));
const env={...inherited,HOME:home,PATH:process.env.PATH,LANG:'C.UTF-8',XDG_DATA_HOME:data,XDG_CONFIG_HOME:path.join(home,'config'),XDG_CACHE_HOME:path.join(home,'cache'),VECTRAIL_CDP_PORT:String(port),VECTRAIL_MCP_PORT:String(mcp),VECTRAIL_SKIP_CLOSE_PROMPT:'1',VECTRAIL_DISABLE_A11Y:'1',QA_ROOT:run,QA_DOCUMENTS:documents,QA_MAIN:path.join(root,'dist-electron/main/index.js'),QA_ELECTRON_DEFAULT:electronDefault,QA_DOT_LINUX:onDot?'1':''};
const launcher=path.join(run,'qa-data-management-launch.cjs');
fs.writeFileSync(launcher,`const {app,dialog}=require('electron');const fs=require('fs'),path=require('path');const base=process.env.QA_ROOT;if(!base||!base.includes('/qa-cache/data-ui-')||process.env.HOME!==path.join(base,'home')||process.env.VECTRAIL_CACHE_DIR)throw Error('QA isolation required');app.setPath('home',process.env.HOME);app.setPath('documents',process.env.QA_DOCUMENTS);app.setPath('videos',path.join(process.env.HOME,'Videos'));app.setPath('appData',process.env.XDG_DATA_HOME);app.setPath('userData',process.env.QA_ELECTRON_DEFAULT);/* Only the isolated Dot Linux source fixture needs a singleton socket workaround. macOS hosted retains the actual singleton. */if(process.platform==='linux'&&process.env.QA_DOT_LINUX==='1')app.requestSingleInstanceLock=()=>true;/* macOS keeps the app running on window close. The test-only driver requests normal app.quit after closing its own final window; real before-/will-quit/writer checks remain active. */if(process.platform==='darwin')app.on('window-all-closed',()=>app.quit());fs.appendFileSync(path.join(base,'pids.txt'),process.pid+'\\n');let destination='backup';const original=dialog.showMessageBox.bind(dialog),originalPicker=dialog.showOpenDialog.bind(dialog);function ready(parent,prefix){const dirs=fs.readdirSync(parent).filter(x=>x.startsWith(prefix)&&fs.existsSync(path.join(parent,x,'ready')));if(dirs.length!==1)throw Error('Expected one completed fixture');return path.join(parent,dirs[0],'ready');}dialog.showOpenDialog=(win,opts)=>{const title=String(opts?.title??'');let p;if(title==='Choose backup or restoration destination')p=path.join(base,destination==='backup'?'backups':'restores');else if(title==='Choose Vectrail backup folder'){destination='restore';p=ready(path.join(base,'backups'),'Vectrail-backup-')}else if(title==='Choose completed restored profile folder')p=ready(path.join(base,'restores'),'Vectrail-restored-');else return originalPicker(win,opts);fs.appendFileSync(path.join(base,'dialogs.log'),'picker '+title+' '+p+'\\n');return Promise.resolve({canceled:false,filePaths:[p]})};dialog.showMessageBox=(win,opts)=>{const title=String(opts?.title??'');if(!['Authorize data backup','Authorize restoration to new folder','Use restored profile and restart','Return to previous profile'].includes(title))return original(win,opts);fs.appendFileSync(path.join(base,'dialogs.log'),'confirm '+title+' '+opts.detail+'\\n');if(title==='Authorize data backup'&&!fs.existsSync(path.join(base,'denied-once'))){fs.writeFileSync(path.join(base,'denied-once'),'denied');return Promise.resolve({response:0,checkboxChecked:false});}return Promise.resolve({response:1,checkboxChecked:false});};require(process.env.QA_MAIN);`);
let child,log,ws,send,ev,serial=0;let lastPid=0;
async function until(fn,label,ms=45000){const end=Date.now()+ms;let last;while(Date.now()<end){try{last=await fn();if(last)return last;}catch(e){last=e.message}await wait(100);}throw Error('timeout '+label+' '+JSON.stringify(last));}
const q=id=>'[data-testid="'+id+'"]';
const currentPid=()=>Number(fs.readFileSync(path.join(run,'pids.txt'),'utf8').trim().split('\n').at(-1));
async function connect(){
 // A default Electron page or the initial about:blank target is not our app.
 // Select the actual built renderer URL and reconnect if the target is replaced.
 const deadline=Date.now()+90000;let last=[];
 while(Date.now()<deadline){
  let targets=[];try{targets=await(await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(1500)})).json()}catch{}
  last=targets.map(t=>({type:t.type,url:t.url}));
  const target=targets.find(t=>t.type==='page'&&String(t.url).includes('/dist/index.html')&&t.webSocketDebuggerUrl);
  if(!target){await wait(200);continue;}
  try{
   ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{const timer=setTimeout(()=>j(Error('CDP WebSocket open timeout')),5000);ws.onopen=()=>{clearTimeout(timer);r()};ws.onerror=()=>{clearTimeout(timer);j(Error('CDP WebSocket error'))}});
   const pending=new Map();ws.onmessage=e=>{const msg=JSON.parse(e.data),h=pending.get(msg.id);if(h){pending.delete(msg.id);msg.error?h.j(Error(JSON.stringify(msg.error))):h.r(msg.result)}};
   send=(method,params={})=>new Promise((r,j)=>{const id=++serial;pending.set(id,{r,j});ws.send(JSON.stringify({id,method,params}));setTimeout(()=>{if(pending.delete(id))j(Error('CDP timeout '+method))},8000).unref()});
   ev=async expression=>{const x=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(x.exceptionDetails)throw Error(x.exceptionDetails.exception?.description||x.exceptionDetails.text);return x.result.value};
   if(await ev('!!window.vectrail&&!!document.querySelector("[data-testid=vectrail-app]")')){
    console.log('Actual source renderer attached:',target.url);
    lastPid=currentPid();await until(()=>{try{const dir=path.join(original,'.vectrail-writer-admission-v1'),files=fs.readdirSync(dir).filter(n=>n.startsWith('writer-'));return files.length===1&&JSON.parse(fs.readFileSync(path.join(dir,files[0]),'utf8')).pid===lastPid}catch{return false}},'actual fixed-root writer belongs to current process');
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});return;
   }
  }catch(e){console.log('Waiting for actual source page:',e.message);}
  try{ws?.close()}catch{};await wait(200);
 }
 throw Error('Actual renderer did not attach; available targets: '+JSON.stringify(last));
}
let startupTail='',spawnError;
async function startApp(){
 log=fs.createWriteStream(path.join(run,'electron.log'));const exe=path.join(root,process.platform==='darwin'?'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron':'node_modules/electron/dist/electron');
 child=spawn(exe,[...(onDot?['--ozone-platform=headless','--headless']:[]),'--remote-debugging-port='+port,'--remote-debugging-address=127.0.0.1','--user-data-dir='+electronDefault,'--enable-logging=stderr',launcher],{env,stdio:['ignore','pipe','pipe']});
 child.on('error',e=>{spawnError=e;console.error('Source Electron spawn failed:',e.message)});
 child.stdout.pipe(log);child.stderr.pipe(log);const report=chunk=>{startupTail=(startupTail+String(chunk)).slice(-16000)};child.stdout.on('data',report);child.stderr.on('data',report);
 console.log('Actual data-source Electron process launch:',JSON.stringify({platform:process.platform,pid:child.pid,cdpPort:port,fixture:true}));
 await connect();
}
async function click(id){await until(()=>ev('!!document.querySelector('+JSON.stringify(q(id))+')'),id);assert(await ev(`(()=>{const e=document.querySelector(${JSON.stringify(q(id))});if(e.disabled)return false;e.click();return true})()`),'disabled '+id);await wait(150);}
const snap=()=>ev('window.vectrail.getSnapshot()');const shot=async name=>{let s=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(run,name+'.png'),Buffer.from(s.data,'base64'))};
async function storage(){if(!await ev('!!document.querySelector("[data-testid=home-nav-settings]")')){if(await ev('!!document.querySelector("[data-testid=btn-mode-home]")'))await click('btn-mode-home');else{await ev("window.vectrail.patchUiPreferences({'vectrail.locale.v1':'zh','vectrail.workspaceMode.v1':'home'})");await send('Page.reload');}await until(()=>ev('!!document.querySelector("[data-testid=home-nav-settings]")'),'actual home')};await click('home-nav-settings');await click('settings-nav-storage');await until(()=>ev('!!document.querySelector("[data-testid=data-management-panel]") && !document.querySelector("[data-testid=data-refresh]").disabled'),'data overview');}
async function selectBackup(){await click('data-backup-open');await click('data-include-history');await click('data-project-select');await click('data-choose-destination');await click('data-plan');await until(()=>ev('!!document.querySelector("[data-testid=data-plan-summary]")'),'actual backup plan',60000);}
async function choosePlan(){await click('data-choose-destination');await click('data-plan');await until(()=>ev('!!document.querySelector("[data-testid=data-plan-summary]")'),'actual plan');}
try{
 await startApp();await ev("window.vectrail.patchUiPreferences({'vectrail.locale.v1':'zh','vectrail.workspaceMode.v1':'home'})");await send('Page.reload');await until(()=>ev('!!document.querySelector("[data-testid=home-nav-settings]")'),'home Chinese');
 const s=await ev("window.vectrail.createProjectWorkspace({name:'Data safe fixture'})");const fp=s.filePath;const projectRoot=path.dirname(fp),video=path.join(projectRoot,'Assets','synthetic.mp4');assert(fp.startsWith(documents));
 execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=0x225566:s=160x90:r=25','-t','1','-c:v','libx264','-pix_fmt','yuv420p',video]);await ev('window.vectrail.importPaths('+JSON.stringify([video])+')');
 await until(async()=>{const x=await snap();return x.project.assets.length===1},'actual media import');await ev('window.vectrail.saveProjectDialog()');await ev('window.vectrail.setAutoSave(false)');
 // A harmless ordinary session record, no model request or external service.
 await ev("window.vectrail.agentCreateSession('cloud','synthetic-model','')").catch(()=>{});await wait(1500);
 await storage();assert((await ev('window.vectrail.getDataOverview()')).dataRoot===original);assert((await ev('window.vectrail.getProfileStatus()')).mode==='default');await shot('01-data-overview');
 await send('Emulation.setDeviceMetricsOverride',{width:1024,height:768,deviceScaleFactor:1,mobile:false});await shot('01b-data-overview-narrow');
 await selectBackup();await shot('02-actual-plan');await click('data-execute');await until(()=>ev('document.querySelector("[data-testid=data-result]")?.innerText.includes("已取消")'),'native consent denial');assert.equal(fs.readdirSync(backup).length,0);
 await choosePlan();await click('data-execute');await until(()=>ev('document.querySelector("[data-testid=data-result]")?.innerText.includes("已完成并校验")'),'real backup',60000);const backupReady=path.join(backup,fs.readdirSync(backup)[0],'ready');assert(fs.existsSync(path.join(backupReady,'manifest.json')));await shot('03-backup-receipt');
 const beforeMedia=fs.readFileSync(video);await click('data-restore-open');await click('data-choose-bundle');await click('data-choose-destination');await click('data-plan');await until(()=>ev('!!document.querySelector("[data-testid=data-plan-summary]")'),'actual restore plan',60000);await click('data-execute');await until(()=>ev('document.querySelector("[data-testid=data-result]")?.innerText.includes("已完成并校验")'),'real restore',60000);
 const ready=path.join(restores,fs.readdirSync(restores)[0],'ready'),receipt=JSON.parse(fs.readFileSync(path.join(ready,'restore-receipt.json'),'utf8'));assert.equal(receipt.schemaVersion,2);assert.equal(receipt.projectPaths.length,1);assert(fs.existsSync(receipt.projectPaths[0]));assert.equal(fs.readFileSync(video).compare(beforeMedia),0);assert.equal((await ev('window.vectrail.getProfileStatus()')).dataRoot,original);await shot('04-restore-receipt');
 // Open only the project path backed by the actual restore receipt.
 await click('data-open-restored-project');await until(async()=>(await snap()).filePath===receipt.projectPaths[0],'explicit restored project opens');assert((await snap()).project.assets.length===1);await ev('window.vectrail.setAutoSave(true)');
 // Actual Mac native source UI and IPC data backup, restore and opening the
 // restored project with legitimate canonical paths. Profile activation and
 // rollback are exercised separately by the actual native Node integrity tests.
 await storage();assert((await ev('window.vectrail.getProfileStatus()')).dataRoot===original);
 await ev('window.vectrail.closeWindow();true').catch(()=>{});await until(()=>{try{const dir=path.join(original,'.vectrail-writer-admission-v1');return fs.existsSync(dir)&&!fs.readdirSync(dir).some(x=>x.startsWith('writer-')||x==='exclusive.json'||x==='gate')}catch{return false}},'graceful writer admission released',30000);
 await until(()=>{try{process.kill(lastPid,0);if(process.platform!=='linux')return false;const stat=fs.readFileSync('/proc/'+lastPid+'/stat','utf8');return stat.split(') ')[1]?.startsWith('Z ')}catch(e){return e.code==='ESRCH'||e.code==='ENOENT'}},'actual last restored/rollback process exit',30000);
 console.log('PASS actual native Electron backup denial, verified backup, restore, explicit restored project open and final normal exit '+run);
}catch(e){console.error(e.stack);console.error('Actual data-source diagnostic:',JSON.stringify({childPid:child?.pid,exitCode:child?.exitCode,signalCode:child?.signalCode,spawnError:spawnError?.message,logTail:startupTail}));process.exitCode=1;}finally{if(ws)try{ws.close()}catch{};if(process.exitCode){try{const ids=fs.readFileSync(path.join(run,'pids.txt'),'utf8').trim().split('\n').map(Number);if(ids.length){try{process.kill(ids.at(-1),'SIGTERM')}catch{}}}catch{};if(child)child.kill('SIGTERM');}log?.end();await wait(200);fs.rmSync(launcher,{force:true});}
