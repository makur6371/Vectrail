#!/usr/bin/env node
// Isolated source-Electron only. Real renderer/preload/main and bundled native Pi,
// synthetic localhost SSE only. Native write confirmation is exercised separately
// through WorkbenchPermissionGate's controlled test approval host.
import {assertQaProfileReady,closeNativeQaApp,cleanupFailedNativeQaApp} from './qa-native-clean-exit.mjs';
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';
import {spawn,execFileSync} from 'node:child_process';import assert from 'node:assert/strict';
assert.equal(process.platform,'linux');
assert.equal(process.env.VECTRAIL_DOT_LINUX_QA,'1');
assert.equal(process.env.VECTRAIL_NATIVE_QA_ALLOWED,'1');
const cwd=process.cwd(),exe=fs.realpathSync(path.join(cwd,'node_modules/electron/dist/electron'));
const qa=path.resolve('qa-cache');fs.mkdirSync(qa,{recursive:true});
const run=fs.mkdtempSync(path.join(qa,'canonical-home-')),cache=path.join(run,'profile'),home=path.join(run,'home');
fs.mkdirSync(path.join(home,'.config'),{recursive:true});
fs.writeFileSync(path.join(home,'.config/user-dirs.dirs'),'XDG_DOCUMENTS_DIR="$HOME/Documents"\n');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const getPort=()=>new Promise((r,j)=>{const s=http.createServer();s.on('error',j);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
const checks=[];const pass=name=>{checks.push(name);console.log('PASS '+name);};
const observations=[];const server=http.createServer(async(req,res)=>{
 if(req.method!=='POST'||!['/v1/chat/completions','/v2/chat/completions'].includes(req.url)){res.writeHead(404).end();return;}
 let raw='';for await(const c of req)raw+=c;const body=JSON.parse(raw);
 observations.push({url:req.url,model:body.model,names:(body.tools??[]).map(t=>t.function.name)});
 if(body.model!==(req.url==='/v1/chat/completions'?'canonical-test':'canonical-test-b')||!observations.at(-1).names.includes('workspace_list')||observations.at(-1).names.some(n=>/workspace_(create|write_brief|handoff|import_reference)/.test(n))){res.writeHead(400).end();return;}
 if(observations.length===1)await pause(1400);
 res.writeHead(200,{'Content-Type':'text/event-stream'});
 const packet=(delta,reason=null)=>res.write('data: '+JSON.stringify({id:'qa',object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason:reason}]})+'\n\n');
 if(observations.at(-1).names.includes('workspace_propose_action')&&body.messages.at(-1)?.role!=='tool'){
  packet({role:'assistant',tool_calls:[{index:0,id:'list-'+observations.length,type:'function',function:{name:'workspace_list',arguments:'{}'}}]});packet({},'tool_calls');res.end('data: [DONE]\n\n');return;
 }
 packet({role:'assistant',content:'Synthetic global discussion '+observations.length+'\n\n| Project | Status | Size |\n| :--- | --- | ---: |\n| Example \u007c item | **Ready** | 7 |\n| <img src=x onerror=alert(1)> | literal | 8 |' .replace('Example | item','Example \\| item')+'\n\n'+('Long discussion line without fabricated tasks.\n\n'.repeat(36))});packet({},'stop');res.end('data: [DONE]\n\n');
});
await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
const endpoint='http://127.0.0.1:'+server.address().port+'/v1';
let child,ws,closeLog,ev,cmd,mcpPort;const projects=[];
const find=async(fn,label,ms=30000)=>{let end=Date.now()+ms;while(Date.now()<end){if(child?.exitCode!==null)throw Error('Source app exited '+child.exitCode);if(await fn())return;await pause(100);}throw Error('Timed out: '+label);};
const q=id=>'[data-testid="'+id+'"]';
const exists=id=>ev('!!document.querySelector('+JSON.stringify(q(id))+')');
let serial=0;
async function start(number){
 const cdp=await getPort(),mcp=await getPort();mcpPort=mcp;assertQaProfileReady(cache,projects);
 const log=fs.createWriteStream(path.join(run,'electron-'+number+'.log'));closeLog=()=>log.end();
 child=spawn(exe,['--ozone-platform=headless','--headless',cwd],{cwd,env:{...process.env,HOME:home,XDG_CONFIG_HOME:path.join(home,'.config'),VECTRAIL_CACHE_DIR:cache,VECTRAIL_CDP_PORT:String(cdp),VECTRAIL_MCP_PORT:String(mcp),VECTRAIL_SKIP_CLOSE_PROMPT:'1',VECTRAIL_DISABLE_A11Y:'1'},stdio:['ignore','pipe','pipe']});
 child.stdout.pipe(log);child.stderr.pipe(log);
 let page;await find(async()=>{try{page=(await(await fetch('http://127.0.0.1:'+cdp+'/json/list',{signal:AbortSignal.timeout(800)})).json()).find(t=>t.type==='page');return !!page}catch{return false}},'CDP');
 ws=new WebSocket(page.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 const pending=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);if(pending.has(m.id)){const {r,j}=pending.get(m.id);pending.delete(m.id);m.error?j(Error(JSON.stringify(m.error))):r(m.result);}};
 cmd=(method,params={})=>new Promise((r,j)=>{const id=++serial;pending.set(id,{r,j});ws.send(JSON.stringify({id,method,params}));setTimeout(()=>{if(pending.delete(id))j(Error('CDP timeout '+method));},30000).unref();});
 ev=async expression=>{const r=await cmd('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 await find(()=>ev('!!window.vectrail&&!!document.querySelector("[data-testid=vectrail-app]")'),'renderer');
 await ev("window.vectrail.patchUiPreferences({'vectrail.locale.v1':'zh','vectrail.workspaceMode.v1':'home'})");await cmd('Page.reload');await find(()=>exists('home-task-input'),'Home');
}
async function finish(){await ev('window.vectrail.getFfmpegStatus()');await pause(2500);await closeNativeQaApp({child,cache,evaluate:ev,exe,projects});ws.close();closeLog();child=undefined;}
async function click(id){await find(async()=>{try{return await ev('(()=>{const el=document.querySelector('+JSON.stringify(q(id))+');if(!el||el.disabled)return false;el.click();return true})()')}catch{return false}},id);await pause(120);}
async function value(id,v){
 assert(await ev('(()=>{const el=document.querySelector('+JSON.stringify(q(id))+');if(!el||el.disabled)return false;Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,'+JSON.stringify(v)+');el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}));return true})()'),id);await pause(120);
}
async function shot(name){const r=await cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(run,name+'.png'),Buffer.from(r.data,'base64'));}
try{
 await start(1);
 assert(!(await exists('workbench-new-chat')));assert(!(await exists('workbench-project')));assert(await exists('home-nav-home'));assert(!(await exists('workbench-scope-summary')));
 pass('main Home has one long conversation entry and no mandatory project or scope picker');
 const saved=await ev('window.vectrail.saveProvider('+JSON.stringify({name:'Synthetic local',baseUrl:endpoint,protocol:'openai-chat',models:['canonical-test'],authKind:'none-loopback',source:'manual',enabled:true})+')');
 const option='vp:'+encodeURIComponent(saved.id)+':canonical-test';
 const secondProvider=await ev('window.vectrail.saveProvider('+JSON.stringify({name:'Synthetic second',baseUrl:endpoint.replace(/\/v1$/,'/v2'),protocol:'openai-chat',models:['canonical-test-b'],authKind:'none-loopback',source:'manual',enabled:true})+')');
 const optionB='vp:'+encodeURIComponent(secondProvider.id)+':canonical-test-b';
 const chooseModel=async(option)=>{await click('workbench-model');await find(()=>ev('Array.from(document.querySelectorAll("[data-model-option]")).some(o=>o.dataset.modelOption==='+JSON.stringify(option)+')'),'model option');
   await ev('Array.from(document.querySelectorAll("[data-model-option]")).find(o=>o.dataset.modelOption==='+JSON.stringify(option)+').click();true');await pause(160);};
 await ev("window.vectrail.agentDiscoverProvider('cloud',true)");
 await chooseModel(option);
 await find(()=>ev('document.querySelector("[data-testid=work-memory-panel]")?.dataset.variant==="compact"'),'quiet goal entry');
 assert(!(await exists('work-memory-details')));assert(!(await exists('workbench-action-scope')));
 const viewport=(width,height)=>cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
 for(const [w,h] of [[1440,900],[910,680]]){
  await viewport(w,h);await pause(150);
  assert(await ev('document.querySelector("[data-testid=home-task-composer]").getBoundingClientRect().height<180'));
  assert(await ev('document.querySelector("[data-testid=work-memory-panel]").getBoundingClientRect().height<40'));
  assert(await ev('document.querySelector("[data-testid=workbench-fixed-composer]").getBoundingClientRect().bottom<=innerHeight+2'));
  await shot('welcome-clean-'+w);
  // Browser-computed style and actual mouse/keyboard transitions. A focus-within
  // ring is required for the outer rounded card; an orange inner rectangle is not.
  const focusState=()=>ev(`(()=>{const ta=document.querySelector('[data-testid=home-task-input]'),c=document.querySelector('[data-testid=home-task-composer]'),a=document.activeElement,cs=getComputedStyle(c),ts=getComputedStyle(ta),as=getComputedStyle(a);return {active:a?.dataset?.testid||'',within:c.matches(':focus-within'),outline:ts.outlineStyle,innerShadow:ts.boxShadow,border:cs.borderColor,radius:cs.borderTopLeftRadius,shadow:cs.boxShadow,activeOutline:as.outlineStyle,activeOutlineWidth:as.outlineWidth}})()`);
  await ev("document.activeElement.blur();true");const rest=await focusState();
  const rect=await ev(`(()=>{const r=document.querySelector('[data-testid=home-task-input]').getBoundingClientRect();return {x:r.left+30,y:r.top+18}})()`);
  await cmd('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...rect});
  await cmd('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...rect});
  const pointer=await focusState();
  assert.equal(pointer.active,'home-task-input');assert(pointer.within);assert.equal(pointer.outline,'none');assert.equal(pointer.innerShadow,'none');assert.notEqual(pointer.border,rest.border);assert.notEqual(pointer.shadow,'none');assert(parseFloat(pointer.radius)>=12);
  await shot('composer-focused-'+w);
  const tab=async(reverse=false)=>{for(const type of ['keyDown','keyUp'])await cmd('Input.dispatchKeyEvent',{type,key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:reverse?8:0});await pause(100);};
  await tab();const modelFocus=await focusState();assert.equal(modelFocus.active,'workbench-model');assert(modelFocus.within);assert.equal(modelFocus.activeOutline,'solid');assert(parseFloat(modelFocus.activeOutlineWidth)>0);
  await tab(true);const keyFocus=await focusState();assert.equal(keyFocus.active,'home-task-input');assert(keyFocus.within);assert.equal(keyFocus.outline,'none');assert.equal(keyFocus.border,pointer.border);assert.notEqual(keyFocus.shadow,'none');
  await shot('composer-keyboard-focused-'+w);
  await ev("document.activeElement.blur();true");const blurred=await focusState();assert(!blurred.within);assert.equal(blurred.border,rest.border);assert.equal(blurred.shadow,'none');await shot('composer-unfocused-'+w);
 }
 await viewport(1440,900);await ev('document.querySelector("[data-testid=home-open-project-menu] summary").click();true');await pause(100);
 assert(await ev('document.querySelector("[data-testid=home-open-project-menu]").open&&!!document.querySelector("[data-testid=home-open-project-file]")&&!!document.querySelector("[data-testid=home-open-project-directory]")'));
 assert(await exists('btn-home-open-timeline'));await shot('open-project-menu');
 await ev('document.querySelector("[data-testid=home-open-project-menu] summary").click();true');
 await click('work-memory-toggle');await find(()=>exists('work-memory-edit-goal'),'goal editor');
 await click('work-memory-edit-goal');await value('work-memory-goal-input','Synthetic enduring creative goal');await click('work-memory-save-goal');
 await find(()=>ev('window.vectrail.workMemoryGet({kind:"home",homeId:"supervisor"}).then(x=>x.goal?.value==="Synthetic enduring creative goal")'),'actual retained goal');
 await click('work-memory-toggle');await find(()=>ev('document.querySelector("[data-testid=work-memory-panel]").dataset.variant==="compact"'),'quiet goal remains');assert.equal(observations.length,0);
 pass('wide and narrow welcome stay compact, pointer/Tab focus uses rounded outer ring, keyboard select retains focus, blur clears ring; project menu and goal save without model calls');
 await value('home-task-input','Global discussion without a project');
 await click('btn-home-start-agent');
 await find(()=>exists('home-reply-pending'),'real pending request indicator');
 assert.equal(await ev('document.querySelector("[data-testid=home-task-input]").value'),'');
 const pendingHome=(await ev('window.vectrail.workbenchListSessions()'))[0].id;
 assert(await ev('document.querySelector("[data-testid=workbench-model]").disabled'));
 assert(await ev('window.vectrail.workbenchRebindSession('+JSON.stringify(pendingHome)+','+JSON.stringify(optionB)+',0,'+secondProvider.revision+').then(()=>false,()=>true)'));
 await shot('personal-chat-pending');
 await cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 assert(await ev('getComputedStyle(document.querySelector("[data-testid=home-reply-pending] i")).animationName==="none"'));
 await cmd('Emulation.setEmulatedMedia',{features:[]});
 await find(()=>ev("(async()=>{const l=await window.vectrail.workbenchListSessions();return l.length===1&&(await window.vectrail.workbenchGetSession(l[0].id)).messages.length===2&&!await window.vectrail.workbenchGetActive()})()"),'first actual turn');
 const main=(await ev('window.vectrail.workbenchListSessions()'))[0].id;
 assert.equal(observations.length,2);
 await find(()=>exists('home-chat-assistant'),'natural message bubble');
 await find(async()=>!(await exists('home-reply-pending')),'remove real pending indicator after result');
 assert(await ev('document.querySelectorAll("[data-testid=home-chat-user]").length===1&&document.querySelectorAll("[data-testid=home-chat-assistant]").length===1'));
 assert(await ev('getComputedStyle(document.querySelector("[data-testid=home-chat-user]")).backgroundColor!==getComputedStyle(document.querySelector("[data-testid=home-chat-assistant]")).backgroundColor'));
 pass('real pending indicator/low motion ends on reply, natural message boundaries and role-specific bubbles');
 assert(observations.every(o=>o.names.includes('workspace_propose_action')));
 await find(()=>ev('!!document.querySelector("[data-testid=home-public-tool-cards] [data-status=complete]")'),'actual public tool receipt');
 assert(await ev('document.querySelector("[data-testid=home-public-tool-cards]").textContent.includes("读取项目列表")'));
 assert(!(await ev('document.querySelector("[data-testid=workbench-conversation]").textContent.includes("读取项目列表")')));
 pass('default Auto invokes read-only project tool and actual completion card is visible only in activity panel');
 await find(()=>exists('home-markdown-table'),'real model Markdown table');
 assert(await ev('document.querySelector("[data-testid=home-markdown-table] table").rows.length===3'));
 assert(await ev('document.querySelector("[data-testid=home-markdown-table]").textContent.includes("<img src=x onerror=alert(1)>")&&!document.querySelector("[data-testid=home-markdown-table] img")'));
 assert(await ev('document.querySelector("[data-testid=home-markdown-table] th:last-child").style.textAlign==="right"'));
 assert(await ev('document.querySelector("[data-testid=home-activity-side]").contains(document.querySelector("[data-testid=work-memory-panel]"))'));
 const beforeFooter=await ev('document.querySelector("[data-testid=workbench-fixed-composer]").getBoundingClientRect().bottom');
 await ev('document.querySelector("[data-testid=workbench-conversation-scroll]").scrollTop=0;true');
 assert.equal(await ev('document.querySelector("[data-testid=workbench-fixed-composer]").getBoundingClientRect().bottom'),beforeFooter);
 await shot('personal-home-table-wide');
 await viewport(910,680);await pause(200);
 assert(await ev('document.querySelector("[data-testid=home-activity-side]").hidden'));
 await click('home-activity-toggle');assert(await ev('!document.querySelector("[data-testid=home-activity-side]").hidden'));
 await ev('document.querySelector("#home-activity-side button").focus();true');
 for(const type of ['keyDown','keyUp'])await cmd('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
 assert(await ev('document.querySelector("#home-activity-side").hidden&&document.activeElement.dataset.testid==="home-activity-toggle"'));
 await shot('personal-home-table-narrow');await viewport(1440,900);await pause(200);
 pass('real model table, escaped HTML literal, fixed footer during history scroll, narrow collapse/keyboard return focus');
 pass('actual native Pi read-only discussion with no project created a single durable main session');
 // Explicit real UI selection changes the same long-running conversation,
 // not its history or global provider selection. No model request on choice.
 const beforeSwitch=await ev('window.vectrail.workbenchGetSession('+JSON.stringify(main)+')');
 await click('workbench-model');
 await find(()=>exists('workbench-model-menu'),'grouped model list');
 assert(await ev('document.querySelector("[data-testid=workbench-model-menu]").textContent.includes("Synthetic local")&&document.querySelector("[data-testid=workbench-model-menu]").textContent.includes("Synthetic second")'));
 await shot('model-picker-grouped');
 await ev('Array.from(document.querySelectorAll("[data-model-option]")).find(o=>o.dataset.modelOption==='+JSON.stringify(optionB)+').click();true');
 await find(()=>ev('window.vectrail.workbenchGetSession('+JSON.stringify(main)+').then(s=>s.bindingVersion===1&&s.binding.model==="canonical-test-b")'),'same canonical session rebound to B');
 await find(()=>ev('document.querySelector("[data-testid=workbench-model]").textContent.includes("canonical-test-b")'),'B compact selection');
 const afterSwitch=await ev('window.vectrail.workbenchGetSession('+JSON.stringify(main)+')');
 assert.deepEqual(afterSwitch.messages,beforeSwitch.messages);assert.equal(afterSwitch.id,beforeSwitch.id);assert.equal(observations.length,2);
 assert(!(await ev('document.querySelector("[data-testid=workbench-model]").textContent.includes("Synthetic second")')));
 pass('real grouped model picker changes idle canonical binding without request, history or project migration; active rebind denied');
 // Actual light theme via persisted UI preferences, same conversation/table.
 await ev("window.vectrail.patchUiPreferences({'vectrail.theme.v1':'light'})");await cmd('Page.reload');
 await find(()=>ev('!!document.documentElement&&getComputedStyle(document.documentElement).colorScheme==="light"&&!!document.querySelector("[data-testid=home-markdown-table]")'),'light theme and preserved table');
 for(const [w,h] of [[1440,900],[910,680]]){await viewport(w,h);await pause(150);assert(await ev('document.querySelector("[data-testid=workbench-fixed-composer]").getBoundingClientRect().bottom<=innerHeight+2'));await ev('document.querySelector("[data-testid=workbench-conversation-scroll]").scrollTop=0;true');await shot('light-chat-'+w);}
 await viewport(1440,900);await ev("window.vectrail.patchUiPreferences({'vectrail.theme.v1':'dark'})");await cmd('Page.reload');await find(()=>ev('!!document.documentElement&&getComputedStyle(document.documentElement).colorScheme==="dark"&&document.querySelector("[data-testid=workbench-model]")?.textContent.includes("canonical-test-b")'),'dark theme with rebound model');
 pass('actual light and dark layouts at wide and narrow sizes, model selection and table preserved');
 for(const n of ['Synthetic project A','Synthetic project B']){
  const {defaultParent}=await ev('window.vectrail.getProjectWorkspaceContext()');
  assert(path.relative(home,defaultParent)&&!path.relative(home,defaultParent).startsWith('..')&&!path.isAbsolute(path.relative(home,defaultParent)));
  // Real project service with synthetic source owned by this QA profile.
  const snap=await ev('window.vectrail.createProjectWorkspace('+JSON.stringify({name:n})+')');
  assert(snap.filePath.includes(home));projects.push(snap.filePath);
  // Actual managed projects have distinct source-frame covers, never a fake placeholder.
  const media=path.join(path.dirname(snap.filePath),'Assets','fixture-color.mp4'),color=n.endsWith('A')?'red':'blue';
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c='+color+':s=96x64:r=12:d=1','-threads','1','-c:v','libx264','-pix_fmt','yuv420p',media],{timeout:10000});
  const imported=await ev('window.vectrail.importPaths('+JSON.stringify([media])+')');assert.equal(imported.project.assets.length,1);
  const tool=await (await fetch('http://127.0.0.1:'+mcpPort+'/mcp',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:41,method:'tools/call',params:{name:'add_clip',arguments:{asset_id:imported.project.assets[0].id,start:0,track:'V1'}}})})).json();
  assert(!tool.error&&!tool.result?.isError,JSON.stringify(tool));await ev('window.vectrail.saveProjectDialog()');
 }
 await cmd('Page.reload');await find(()=>exists('home-nav-projects'),'home before project cover check');
 const beforeCover=await ev('window.vectrail.getSnapshot().then(s=>s.filePath)');
 await click('home-nav-projects');
 await find(()=>ev(`(()=>{const a=[...document.querySelectorAll('[data-testid^=home-project-card-] img')].filter(i=>i.complete&&i.naturalWidth>0);return a.length>=2&&new Set(a.map(i=>i.src)).size>=2})()`),'two distinct actual project images',20000);
 // Confirm both saved cover receipts are real data JPEGs and no project was switched.
 const refs=await ev('window.vectrail.listProjectWorkspaces()');const distinct=[];
 for(const file of projects){const card=refs.find(p=>p.filePath===file);assert(card?.revision);const cover=await ev('window.vectrail.getProjectCover('+JSON.stringify(file)+','+JSON.stringify(card.revision)+')');assert.equal(cover.status,'ready');assert(cover.imageUrl.startsWith('data:image/jpeg;base64,'));distinct.push(cover.imageUrl);}
 assert.notEqual(distinct[0],distinct[1]);assert.equal(await ev('window.vectrail.getSnapshot().then(s=>s.filePath)'),beforeCover);
 assert.equal(fs.readdirSync(path.join(cache,'ProjectCovers')).filter(n=>n.endsWith('.json')).length,2);await shot('actual-project-covers');
 await click('home-nav-home');
 pass('actual native project gallery renders two distinct saved-media covers without opening or mutating the other project');
 // Reload to refresh global project index; no project selection is persisted.
 await cmd('Page.reload');await find(()=>exists('home-task-input'),'Home after two projects');
 assert(!(await exists('workbench-project')));
 await find(async()=>{if(await exists('workbench-mode'))return true;await click('workbench-actions');return await exists('workbench-mode');},'manual advanced scope panel');await value('workbench-mode','handoff');
 await find(()=>ev('document.querySelector("[data-testid=workbench-project]").options.length>=3'),'two distinct project choices');
 const opts=await ev('Array.from(document.querySelector("[data-testid=workbench-project]").options).filter(o=>o.value).map(o=>({id:o.value,title:o.textContent}))');
 assert.equal(new Set(opts.map(o=>o.id)).size,2);assert.equal(await ev('document.querySelector("[data-testid=workbench-project]").value'),'');
 await value('home-task-input','Synthetic edit explicit scope');assert(await ev('document.querySelector("[data-testid=btn-home-start-agent]").disabled'));
 await value('workbench-project',opts[0].id);assert.equal(await ev('document.querySelector("[data-testid=workbench-project]").value'),opts[0].id);
 await value('workbench-mode','brief');assert.equal(await ev('document.querySelector("[data-testid=workbench-project]").value'),'');
 await value('workbench-project',opts[1].id);await shot('explicit-project-scope');assert.equal(observations.length,2);
 await click('workbench-actions');assert(!(await exists('workbench-project')));
 await value('home-task-input','Continue global discussion');await click('btn-home-start-agent');
 await find(()=>ev('window.vectrail.workbenchGetSession('+JSON.stringify(main)+').then(s=>s.messages.length===4)'),'second turn');
 pass('write project field is delayed and scope does not survive action change or hiding; two projects do not authorize each other');
 // Simulate preexisting archive via existing legacy IPC, NOT an exposed UI control.
 const old=await ev('window.vectrail.workbenchCreateSession('+JSON.stringify(option)+')');
 await ev('window.vectrail.workbenchSend('+JSON.stringify({sessionId:old.id,prompt:'Archived old discussion',mode:'discuss',modelSelection:option})+')');
 const savedMain=await ev('window.vectrail.workbenchGetSession('+JSON.stringify(main)+')');
 const savedOld=await ev('window.vectrail.workbenchGetSession('+JSON.stringify(old.id)+')');
 await cmd('Page.reload');await find(()=>exists('home-task-input'),'canonical reload');
 assert(await ev('document.body.textContent.includes("Global discussion without a project")'));
 assert(!(await ev('document.querySelector("[data-testid=workbench-conversation]").textContent.includes("Archived old discussion")')));
 await ev('document.querySelector("[data-testid=workbench-history-list] details").open=true');
 await click('workbench-history-'+old.id);await find(()=>exists('workbench-archive-readonly'),'archive read only');
 assert(!(await exists('home-task-input')));assert(await ev('document.body.textContent.includes("Archived old discussion")'));
 await shot('archive-record');await click('workbench-return-main');await find(()=>exists('home-task-input'),'main restored');await shot('canonical-main');
 await viewport(910,680);await pause(150);
 assert(await ev('document.querySelector("[data-testid=workbench-fixed-composer]").getBoundingClientRect().bottom<=innerHeight+2'));
 assert(await ev('getComputedStyle(document.querySelector("[data-testid=workbench-conversation-scroll]")).overflowY==="auto"'));
 await shot('canonical-main-narrow');await viewport(1440,900);
 assert.deepEqual(await ev('window.vectrail.workbenchGetSession('+JSON.stringify(old.id)+')'),savedOld);
 assert.deepEqual(await ev('window.vectrail.workbenchGetSession('+JSON.stringify(main)+')'),savedMain);
 pass('existing archived conversation remains readable and unchanged while the canonical chat resumes');
 await finish();await start(2);
 await find(()=>ev('!!document.querySelector("[data-testid=workbench-conversation]")&&document.querySelector("[data-testid=workbench-conversation]").textContent.includes("Global discussion without a project")'),'canonical main restored after actual process restart');
 assert.equal((await ev('window.vectrail.workbenchListSessions()')).length,2);
 assert(await ev('window.vectrail.workMemoryGet({kind:"home",homeId:"supervisor"}).then(x=>x.goal?.value==="Synthetic enduring creative goal")'));
 await find(()=>ev('document.querySelector("[data-testid=work-memory-panel]").dataset.variant==="compact"'),'saved goal remains compact after actual restart');
 assert.deepEqual(await ev('window.vectrail.workbenchGetSession('+JSON.stringify(old.id)+')'),savedOld);
 assert.deepEqual(await ev('window.vectrail.workbenchGetSession('+JSON.stringify(main)+')'),savedMain);
 assert.equal(observations.length,5);assert(observations.slice(0,2).every(o=>o.url==='/v1/chat/completions'&&o.model==='canonical-test'));assert(observations.slice(2,4).every(o=>o.url==='/v2/chat/completions'&&o.model==='canonical-test-b'));assert(observations[4].model==='canonical-test');assert(observations.every(o=>o.names.includes('workspace_list')&&!o.names.some(n=>/workspace_(create|write_brief|handoff|import_reference)/.test(n))));
 pass('actual restart reopens the same supervisor, retains old history and uses only read tools');
 await finish();
}catch(e){console.error(e.stack||e);process.exitCode=1;if(child)await cleanupFailedNativeQaApp(child);ws?.close();closeLog?.();}
finally{server.closeAllConnections();await new Promise(r=>server.close(r));fs.writeFileSync(path.join(run,'result.json'),JSON.stringify({checks,ok:!process.exitCode},null,2));console.log('Evidence directory',run);}
