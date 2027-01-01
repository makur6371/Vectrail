#!/usr/bin/env node
// Tests actual packaged Electron entry with a disposable profile, no mock loader,
// only a no-key loopback model, no consent override or external media, on CI or Dot Linux.
import {assertQaProfileReady,closeNativeQaApp,cleanupFailedNativeQaApp} from './qa-native-clean-exit.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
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
assertQaProfileReady(cache);
const child=spawn(exe,args,{env,stdio:['ignore','pipe','pipe'],windowsHide:true});
child.stdout.pipe(log);child.stderr.pipe(log);
let ws,lastExit,spawnError,discussionServer;
child.on('error',err=>{spawnError=err;});
child.on('exit',(code,signal)=>{lastExit={code,signal};});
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
 await ev("window.vectrail.patchUiPreferences({'vectrail.locale.v1':'zh','vectrail.workspaceMode.v1':'home'})");
 await send('Page.reload');await mustWait(()=>exists(q('home-workbench')),'Home workbench');
 for(const [w,h] of [[1440,900],[910,680]]){
   await viewport(w,h);await sleep(200);
   assert(await exists(q('home-task-input')));assert(await exists(q('workbench-history-list')));
   assert(await exists(q('workbench-model')));assert(await exists(q('home-nav-settings')));
   assert(!await exists(q('agent-workspace')));await shot('home-'+w);
 }
 pass('native home responsive and workbench conversation controls');
 await mustWait(()=>exists(q('agent-setup-wizard')),'fresh profile setup choices');
 assert(await exists(q('agent-setup-external'))&&await exists(q('agent-setup-auto'))&&await exists(q('agent-setup-internal')));
 await click(q('agent-setup-internal'));await mustWait(()=>ev('document.querySelector("[data-testid=full-pi-download]")?.disabled===true'),'first-run full engine remains gated');
 await shot('fresh-setup-gated');await click(q('agent-setup-later'));
 await mustWait(async()=>!await exists(q('agent-setup-wizard')),'later preserves selection and closes onboarding');
 assert.equal((await ev('window.vectrail.getFullPiRuntimeStatus()')).selected,'minimal');
 assert.equal((await ev('window.vectrail.agentGetConnectorState()')).enabled,false);
 pass('native first-run setup has three choices and preserves current engine/connector on later');

 await click(q('home-nav-settings'));assert(await exists(q('settings-dialog')));await shot('settings');
 await click(q('settings-nav-providers'));await mustWait(()=>exists(q('full-pi-runtime-settings')),'native full runtime settings');
 const fullRuntime=await ev('window.vectrail.getFullPiRuntimeStatus()');assert.equal(fullRuntime.selected,'minimal');assert.equal(fullRuntime.downloadAllowed,false);assert.equal(fullRuntime.activationAllowed,false);assert.equal(fullRuntime.canDownload,false);assert.equal(fullRuntime.canActivate,false);
 pass('actual packaged optional SDK remains unapproved; lightweight default, no automatic installation');
 await click(q('agent-setup-reopen'));await mustWait(()=>exists(q('agent-setup-wizard')),'reopen setup from Settings');
 await click(q('agent-setup-later'));await mustWait(async()=>!await exists(q('agent-setup-wizard')),'reopened setup later');
 await click(q('home-nav-settings'));await click(q('settings-nav-providers'));
 pass('native setup can be reopened from settings after dismissing first run');

 await click(q('settings-nav-storage'));await mustWait(()=>exists(q('data-management-panel')),'native data storage panel');
 await mustWait(()=>ev('!document.querySelector("[data-testid=data-refresh]").disabled'),'bounded data overview');
 assert(await ev('!!document.querySelector("[data-testid=data-backup-open]")&&!!document.querySelector("[data-testid=data-restore-open]")&&!!document.querySelector("[data-testid=settings-autosave]")'));assert(!await exists(q('data-error')));await shot('data-storage');
 await click(q('data-backup-open'));assert(await exists(q('data-backup-form')));assert(await ev('document.querySelector("[data-testid=data-plan]").disabled&&!document.querySelector("[data-testid=data-include-history]").checked'));await click(q('data-plan-dismiss'));
 pass('actual packaged data settings and explicit scope; no data operation without native selection');
 // Prove the actual packaged preload and main process reject forged folder/plan grants.
 // These calls must reject without triggering a native picker or writing files.
 const refused=await ev(`(async()=>{const v=window.vectrail;const trials=[()=>v.backupPlan({projects:[],categories:['settings']},'qa-forged-destination'),()=>v.restorePlan('qa-forged-bundle','qa-forged-destination'),()=>v.backupRun('qa-forged-plan'),()=>v.restoreRun('qa-forged-plan')];const out=[];for(const call of trials){try{await call();out.push(false)}catch(e){out.push(/Choose files or folders again|No matching approved preview/.test(String(e)))}}return out})()`);
 assert.deepEqual(refused,[true,true,true,true]);
 pass('actual packaged main/preload deny fabricated backup folder/restore bundle/plan grants');

 await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
 await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
 await mustWait(async()=>!await exists(q('settings-dialog')),'settings close');
 await viewport(1440,900);await click(q('home-nav-plugins'));
 await mustWait(()=>exists(q('home-full-pi-extension')),'native optional runtime extension on Home plugin list');
 await mustWait(()=>ev('document.querySelector("[data-testid=home-full-pi-state]")?.textContent.includes("平台暂不可安装")'),'Home card reflects actual runtime gate');
 await click(q('home-full-pi-open'));
 await mustWait(()=>exists(q('plugin-card-full-pi-runtime')),'native optional runtime extension card');
 await mustWait(()=>ev('document.querySelector("[data-testid=full-pi-card-state]")?.textContent.includes("平台暂不可安装")'),'native managed runtime gate');
 assert(!await ev('!!document.querySelector("[data-testid=plugin-card-full-pi-runtime] input[type=checkbox]")'));
 await mustWait(()=>exists(q('full-pi-runtime-settings')),'native runtime management detail');
 await mustWait(()=>ev('document.querySelector("[data-testid=full-pi-download]")?.disabled===true'),'blocked download remains unavailable from plugin centre');
 await click(q('full-pi-refresh'));await mustWait(()=>ev('document.querySelector("[data-testid=full-pi-selected]")?.textContent.includes("轻量版")'),'runtime selection unchanged after refresh');
 await shot('managed-runtime-extension');
 assert.deepEqual(await ev('window.vectrail.getFullPiRuntimeStatus()'),fullRuntime);
 await click('[aria-label="关闭插件市场"]');await mustWait(async()=>!await exists(q('marketplace-dialog')),'marketplace close');
 pass('native plugin marketplace managed optional runtime: actual status, detail, refresh, gate, no registry toggle');
 await click(q('home-nav-explore'));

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
 await click(q('btn-mode-home'));await mustWait(()=>exists(q('home-workbench')),'return Home for scoped discussion');
 // Actual bundled native Pi worker and UI: ordinary Home discussion is scoped
 // read-only. The localhost responder cannot acquire write permissions, and
 // a native approval dialog would prevent the bounded turn from completing.
 let discussionCalls=0,discussionToolNames=[],invalidDiscussion=false;
 discussionServer=http.createServer(async(req,res)=>{
   if(req.method!=='POST'||req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
   try{let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);discussionCalls++;const names=(body.tools??[]).map(t=>t.function.name);discussionToolNames.push(...names);if(body.model!=='qa-home-local'||!Array.isArray(body.messages)||!names.includes('workspace_list')||names.some(n=>['workspace_create','workspace_write_brief','workspace_handoff','workspace_import_reference','add_title','download_media'].includes(n))){invalidDiscussion=true;res.writeHead(400).end('QA scoped model/palette mismatch');return;}
     res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
     const packet=(delta,reason=null)=>res.write('data: '+JSON.stringify({id:'qa-read-only',object:'chat.completion.chunk',created:1,model:'qa-home-local',choices:[{index:0,delta,finish_reason:reason}]})+'\n\n');
     packet({role:'assistant',content:'QA read-only discussion complete.'});packet({},'stop');res.end('data: [DONE]\n\n');
   }catch(e){res.writeHead(500).end();}
 });
 await new Promise((resolve,reject)=>{discussionServer.once('error',reject);discussionServer.listen(0,'127.0.0.1',resolve);});
 const mockEndpoint='http://127.0.0.1:'+discussionServer.address().port+'/v1';
 const saved=await ev('window.vectrail.saveProvider('+JSON.stringify({name:'QA Home Local',baseUrl:mockEndpoint,protocol:'openai-chat',models:['qa-home-local'],authKind:'none-loopback',source:'manual',enabled:true})+')');
 assert.equal(saved.authKind,'none-loopback');assert.equal(saved.protocol,'openai-chat');assert.equal(saved.credentialStatus,'not-required');
 const native=await ev("window.vectrail.agentDiscoverProvider('cloud',true)");const option=native.models.find(m=>m.id==='vp:'+encodeURIComponent(saved.id)+':'+encodeURIComponent('qa-home-local'));assert(option,'Exact namespaced no-key model missing');
 const beforeDiscussion=JSON.stringify((await snap()).project);
 const beforeSessions=await ev('window.vectrail.workbenchListSessions()');
 await click(q('workbench-model'));
 await mustWait(()=>ev(`Array.from(document.querySelectorAll('[data-model-option]')).some(o=>o.dataset.modelOption===${JSON.stringify(option.id)})`),'actual Home model option');
 await ev(`Array.from(document.querySelectorAll('[data-model-option]')).find(o=>o.dataset.modelOption===${JSON.stringify(option.id)}).click();true`);
 await ev(`(()=>{const e=document.querySelector('[data-testid=home-task-input]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'Discuss synthetic workspace only');e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
 await mustWait(()=>ev('!document.querySelector("[data-testid=btn-home-start-agent]").disabled'),'actual ordinary discussion enabled');
 await click(q('btn-home-start-agent'));
 await mustWait(async()=>{const sessions=await ev('window.vectrail.workbenchListSessions()');if(sessions.length!==beforeSessions.length+1)return false;const created=sessions.find(s=>!beforeSessions.some(old=>old.id===s.id));if(!created)return false;const current=await ev('window.vectrail.workbenchGetSession('+JSON.stringify(created.id)+')');return !!current?.messages?.some(m=>m.role==='assistant'&&m.content.includes('QA read-only discussion complete.'))&&!await ev('window.vectrail.workbenchGetActive()');},'read-only discussion completes without native approval',60000);
 assert(discussionCalls>=1);assert(!invalidDiscussion);assert(discussionToolNames.includes('workspace_list'));
 assert(!discussionToolNames.some(n=>['workspace_create','workspace_write_brief','workspace_handoff','workspace_import_reference','add_title','download_media'].includes(n)));
 assert.equal(JSON.stringify((await snap()).project),beforeDiscussion);
 pass('actual packaged bundled Pi ordinary read-only Home turn completed without native approval, write tools or project mutation');
 const beforeGoalCalls=discussionCalls,goal='Synthetic packaged QA goal';
 await mustWait(()=>exists(q('work-memory-toggle')),'packaged durable memory panel');
 await click(q('work-memory-toggle'));await click(q('work-memory-edit-goal'));
 await ev(`(()=>{const e=document.querySelector('[data-testid=work-memory-goal-input]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(goal)});e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
 await mustWait(()=>ev('!document.querySelector("[data-testid=work-memory-save-goal]").disabled'),'explicit goal save');
 await click(q('work-memory-save-goal'));
 await mustWait(()=>ev('window.vectrail.workMemoryGet({kind:"home",homeId:"supervisor"}).then(m=>m?.goal?.value==='+JSON.stringify(goal)+')'),'actual durable goal readback');
 assert.equal(discussionCalls,beforeGoalCalls);assert.equal(JSON.stringify((await snap()).project),beforeDiscussion);
 await shot('packaged-longline-goal');pass('actual packaged longline durable goal and explicit save without additional model or write request');

 const beforeIntakeCalls=discussionCalls,intakeName='QA 本机素材入口';
 await ev(`(()=>{const target=document.querySelector('[data-testid=home-task-composer]');const bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP47yUDAAOxAWaGCzHaAAAAAElFTkSuQmCC'),x=>x.charCodeAt(0));const dt=new DataTransfer();dt.items.add(new File([bytes],'qa-local.png',{type:'image/png'}));target.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}));return true})()`);
 await mustWait(()=>exists(q('home-attachment-status')),'staged local image via composer drop');
 await ev(`(()=>{const e=document.querySelector('[data-testid=home-task-input]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'把这张图片导入新建项目叫「'+${JSON.stringify(intakeName)}+'」');e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
 await mustWait(()=>ev('!document.querySelector("[data-testid=btn-home-start-agent]").disabled'),'creative attachment send enabled');await click(q('btn-home-start-agent'));
 await mustWait(async()=>{const cards=await ev('window.vectrail.listProjectWorkspaces()');return cards.some(c=>c.title===intakeName&&c.assetCount===1)&&!await ev('window.vectrail.workbenchGetActive()');},'local project and attachment saved',60000);
 assert.equal(discussionCalls,beforeIntakeCalls);assert.equal(JSON.stringify((await snap()).project),beforeDiscussion);const intakeCard=(await ev('window.vectrail.listProjectWorkspaces()')).find(c=>c.title===intakeName);const intakeProject=JSON.parse(fs.readFileSync(intakeCard.filePath,'utf8'));assert.equal(intakeProject.assets.length,1);assert.equal(intakeProject.clips.length,0);assert(fs.existsSync(path.join(path.dirname(intakeCard.filePath),intakeProject.assets[0].relativePath)));
 await shot('packaged-local-creative-intake');pass('actual packaged Home drop and explicit local media intake saved one new project, zero provider calls, current project unchanged');
 await mustWait(()=>exists(q('home-creative-intake-open')),'prepared project action');await click(q('home-creative-intake-open'));await mustWait(async()=>await exists(q('agent-workspace'))&&(await snap()).filePath===intakeCard.filePath,'enter independent prepared project');
 await click(q('btn-mode-home'));await mustWait(()=>exists(q('home-workbench')),'return to same Home conversation');assert.equal((await ev('window.vectrail.workbenchListSessions()')).length,beforeSessions.length+1);pass('prepared project opens separately; return keeps original personal conversation');
 discussionServer.closeAllConnections();await new Promise(r=>discussionServer.close(r));discussionServer=undefined;
 await closeNativeQaApp({child,cache,evaluate:ev,exe,projects:[first.filePath,intakeCard.filePath]});
 result.ok=true;
}catch(e){console.error(e.stack||e);process.exitCode=1;result.ok=false;try{await cleanupFailedNativeQaApp(child)}catch(cleanup){console.error(cleanup.message)}}
finally{
  ws?.close();
  if(discussionServer){discussionServer.closeAllConnections();await new Promise(r=>discussionServer.close(r));}
  log.end();
  fs.writeFileSync(path.join(run,'result.json'),JSON.stringify(result,null,2)+'\n');
}
