#!/usr/bin/env node
// Tests actual packaged Electron entry with a disposable profile, no mock loader,
// no provider key/model, no consent override or external media, on CI or Dot Linux.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import assert from 'node:assert/strict';
assert.equal(process.env.VECTRAIL_NATIVE_QA_ALLOWED,'1','Explicit isolated native QA only');
assert(process.env.GITHUB_ACTIONS==='true'||(process.platform==='linux'&&process.env.VECTRAIL_DOT_LINUX_QA==='1'),'Refusing non-CI/user hardware');
assert(process.env.VECTRAIL_QA_EXE,'Actual packaged executable is required');
const exe=fs.realpathSync(process.env.VECTRAIL_QA_EXE);
assert(!exe.replace(/\\/g,'/').includes('/node_modules/electron/'),'Source Electron is not a packaged entry');
const qa=path.resolve('qa-cache');
fs.mkdirSync(qa,{recursive:true});
const run=fs.mkdtempSync(path.join(qa,'home-package-qa-')),cache=path.join(run,'profile');
const home=path.join(run,'home');
fs.mkdirSync(home,{recursive:true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const port=()=>new Promise((r,j)=>{const s=http.createServer();s.on('error',j);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
const cdp=await port(),mcp=await port(),env={...process.env,VECTRAIL_CACHE_DIR:cache,VECTRAIL_CDP_PORT:String(cdp),VECTRAIL_MCP_PORT:String(mcp),VECTRAIL_SKIP_CLOSE_PROMPT:'1',VECTRAIL_DISABLE_A11Y:'1'};
if(process.platform==='linux'){
  env.HOME=home;env.XDG_CONFIG_HOME=path.join(home,'.config');fs.mkdirSync(env.XDG_CONFIG_HOME,{recursive:true});
  fs.writeFileSync(path.join(env.XDG_CONFIG_HOME,'user-dirs.dirs'),'XDG_DOCUMENTS_DIR="$HOME/Documents"\n');
}
const args=process.platform==='linux'&&process.env.VECTRAIL_QA_HEADLESS==='1'?['--ozone-platform=headless','--headless']:[];
const log=fs.createWriteStream(path.join(run,'electron.log'));
const child=spawn(exe,args,{env,stdio:['ignore','pipe','pipe'],windowsHide:true});
child.stdout.pipe(log);child.stderr.pipe(log);
let ws,lastExit,spawnError;
child.on('error',err=>{spawnError=err;});
child.on('exit',(code,signal)=>{lastExit={code,signal};});
const exec=promisify(execFile);
const result={platform:process.platform,arch:process.arch,version:JSON.parse(fs.readFileSync('package.json','utf8')).version,checks:[]};
const pass=name=>{result.checks.push(name);console.log('PASS packaged Home UI: '+name);};
const mustWait=async(fn,label,ms=30000)=>{const end=Date.now()+ms;while(Date.now()<end){if(spawnError)throw spawnError;if(lastExit)throw Error('packaged application exited: '+JSON.stringify(lastExit));if(await fn())return;await sleep(150);}throw Error('timeout: '+label);};
const inside=(parent,file)=>{const rel=path.relative(path.resolve(parent),path.resolve(file));return rel!==''&&rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel);};
try{
 let page;
 await mustWait(async()=>{try{page=(await(await fetch('http://127.0.0.1:'+cdp+'/json/list',{signal:AbortSignal.timeout(800)})).json()).find(t=>t.type==='page');return !!page;}catch{return false;}},'CDP');
 ws=new WebSocket(page.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 let serial=0;const pending=new Map();
 ws.onmessage=e=>{const msg=JSON.parse(e.data);if(pending.has(msg.id)){const p=pending.get(msg.id);pending.delete(msg.id);msg.error?p.j(Error(JSON.stringify(msg.error))):p.r(msg.result);}};
 const send=(method,params={})=>new Promise((r,j)=>{const id=++serial;pending.set(id,{r,j});ws.send(JSON.stringify({id,method,params}));setTimeout(()=>{if(pending.delete(id))j(Error('CDP timeout '+method));},30000).unref();});
 const ev=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 const q=id=>'[data-testid="'+id+'"]',exists=selector=>ev('!!document.querySelector('+JSON.stringify(selector)+')');
 const click=async selector=>{assert(await ev('(()=>{const b=document.querySelector('+JSON.stringify(selector)+');if(!b||b.disabled)return false;b.click();return true;})()'),selector);await sleep(200);};
 const snap=()=>ev('window.vectrail.getSnapshot()');
 const viewport=(width,height)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
 const shot=async name=>fs.writeFileSync(path.join(run,name+'.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 const input=async value=>{assert(await ev('(()=>{const e=document.querySelector("[data-testid=project-name-input]");if(!e)return false;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,'+JSON.stringify(value)+');e.dispatchEvent(new Event("input",{bubbles:true}));return true})()'));await sleep(100);};
 const homeProjects=async()=>{if(!await exists(q('workspace-home')))await click(q('btn-mode-home'));await click(q('home-nav-projects'));};
 await mustWait(()=>ev('!!window.vectrail&&!!document.querySelector("[data-testid=vectrail-app]")'),'renderer/preload');
 await ev("localStorage.setItem('vectrail.locale.v1','zh');localStorage.setItem('vectrail.workspaceMode.v1','home');true");
 await send('Page.reload');await mustWait(()=>exists(q('home-workbench')),'Home workbench');
 for(const [w,h] of [[1440,900],[910,680]]){
   await viewport(w,h);await sleep(200);
   assert(await exists(q('home-task-input')));assert(await exists(q('workbench-history')));
   assert(await exists(q('workbench-model')));assert(await exists(q('home-nav-settings')));
   assert(!await exists(q('agent-workspace')));await shot('home-'+w);
 }
 pass('native home responsive and workbench conversation controls');
 await click(q('home-nav-settings'));assert(await exists(q('settings-dialog')));await shot('settings');
 await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
 await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
 await mustWait(async()=>!await exists(q('settings-dialog')),'settings close');
 await viewport(1440,900);await click(q('home-nav-explore'));
 assert(await exists(q('resource-gallery')));
 const before=JSON.stringify((await snap()).project);
 assert(await ev("[...document.querySelectorAll('[data-testid=resource-gallery] button')].find(x=>x.textContent==='转场')?.click();true"));await sleep(200);
 await click('[aria-label="溶解"]');
 assert(await exists(q('resource-gallery-detail')));
 await ev("[...document.querySelectorAll('[data-testid=resource-gallery-detail] button')].find(x=>x.textContent.includes('播放样式示意'))?.click();true");
 await mustWait(()=>exists(q('resource-sample-preview')),'resource sample');
 assert.equal(await ev('document.querySelectorAll("[data-testid=resource-sample-preview]").length'),1);
 await shot('resource-detail');await click('[aria-label="关闭详情"]');assert(!await exists(q('resource-sample-preview')));
 assert.equal(JSON.stringify((await snap()).project),before);pass('resource preview does not edit project, closes active sample');
 await homeProjects();await click(q('project-new-button'));await mustWait(()=>exists(q('project-name-input')),'new dialog');
 const context=await ev('window.vectrail.getProjectWorkspaceContext()');
 const profileHome=process.platform==='linux'?home:os.homedir();
 assert(inside(profileHome,context.defaultParent),'CI default project root not inside disposable home; refusing create');
 const name='Vectrail QA '+randomUUID().slice(0,8);
 await input(name);await shot('workspace-create');await click(q('project-workspace-submit'));
 let first;await mustWait(async()=>{first=await snap();return first.title===name&&!!first.filePath;},'project create');
 assert(inside(context.defaultParent,first.filePath));
 const ref=await ev('window.vectrail.resolveProjectWorkspace('+JSON.stringify(first.filePath)+')');assert(ref.managed);
 assert.equal(Object.keys(ref.folders).length,6);for(const f of Object.values(ref.folders))assert(inside(ref.rootPath,f)&&fs.statSync(f).isDirectory());
 assert(fs.statSync(path.join(ref.rootPath,'.vectrail-workspace.json')).isFile());
 await homeProjects();await mustWait(()=>exists(q('project-menu-current-all')),'current project menu');
 await click(q('project-menu-current-all'));await click(q('project-rename-current-all'));
 await input(name+' renamed');await click(q('project-workspace-submit'));await mustWait(async()=>(await snap()).title===name+' renamed','rename');
 const renamed=await snap();assert.equal(renamed.filePath,first.filePath);assert.equal(renamed.project.workspace.id,ref.workspaceId);
 await click(q('project-menu-current-all'));await click(q('project-details-current-all'));await mustWait(()=>exists(q('project-artifact-summary')),'project inventory');await shot('workspace-details');
 await click('[data-testid=project-workspace-dialog] button[aria-label="关闭"]');
 pass('actual workspace creation with six folders, stable rename and details inventory');
 // New candidate's actual packaged project editor. This never authorizes a
 // specialist or sends a real request. A separate Pi localhost source QA
 // exercises the real group dispatch and review with synthetic-only fixtures.
 await click(q('home-nav-home'));
 await click('[data-testid=home-project-card-current] button');
 await mustWait(()=>exists(q('agent-workspace')),'packaged project editor');
 assert.equal(await ev('document.querySelector("[data-testid=agent-workspace]").dataset.viewMode'),'create');
 assert.equal(await ev('document.querySelector("[data-testid=agent-timeline-dock]").dataset.open'),'true');
 await click(q('btn-specialist-open'));
 assert(await exists(q('specialist-prompt')));assert(!await exists(q('specialist-preparation')));
 for(const [w,h] of [[1440,900],[910,680]]){await viewport(w,h);await sleep(200);assert.equal(await ev('document.querySelectorAll("[data-testid=specialist-prompt]").length'),1);assert(!await exists(q('specialist-preparation')));await shot('specialist-chat-'+w);}
 await ev(`(()=>{const e=document.querySelector('[data-testid=specialist-prompt]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'请优化声音与素材');e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);await sleep(100);
 await click(q('specialist-prepare'));assert(await exists(q('specialist-preparation')));assert(await ev('document.querySelector("[data-testid=specialist-start]").disabled'));
 assert(!(await ev('window.vectrail.specialistGetActive()')));await shot('specialist-no-authorization');
 await click(q('specialist-prepare-back'));assert(!await exists(q('specialist-preparation')));
 await viewport(1440,900);await click('[data-testid=agent-studio-panel] button[aria-controls=agent-chat-content]');
 await mustWait(()=>ev('document.querySelector("[data-testid=agent-workspace]").dataset.viewMode==="watch"'),'watch mode');
 assert.equal(await ev('document.querySelector("[data-testid=agent-timeline-dock]").dataset.open'),'false');
 await click('[data-testid=agent-panel-collapsed] button');await mustWait(()=>ev('document.querySelector("[data-testid=agent-workspace]").dataset.viewMode==="create"'),'create mode');
 assert.equal(await ev('document.querySelector("[data-testid=agent-timeline-dock]").dataset.open'),'true');pass('packaged specialist chat-first opt-in, no automatic model/scope approval, create/watch two-state layout');
 result.ok=true;
}catch(e){console.error(e.stack||e);process.exitCode=1;result.ok=false;}
finally{
  ws?.close();
  if(!lastExit&&child.pid){
    if(process.platform==='win32'){try{await exec('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:5000});}catch{child.kill();}}
    else child.kill('SIGTERM');
    const until=Date.now()+5000;while(!lastExit&&Date.now()<until)await sleep(100);
    if(!lastExit){child.kill('SIGKILL');process.exitCode=1;result.ok=false;}
  }
  log.end();
  fs.writeFileSync(path.join(run,'result.json'),JSON.stringify(result,null,2)+'\n');
}
