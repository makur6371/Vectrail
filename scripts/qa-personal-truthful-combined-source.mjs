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
const observations=[];let handoffTarget='',consultAsset='',consultClip='';
const server=http.createServer(async(req,res)=>{
 if(req.method!=='POST'||!['/v1/chat/completions','/v2/chat/completions'].includes(req.url)){res.writeHead(404).end();return;}
 let raw='';for await(const c of req)raw+=c;const body=JSON.parse(raw),names=(body.tools??[]).map(t=>t.function.name);
 const user=JSON.stringify(body.messages?.findLast(m=>m.role==='user')?.content??'');
 const scenario=[...user.matchAll(/MASCOT_DENY_CREATE|MASCOT_APPROVE_CREATE|MASCOT_APPROVE_LOW|MASCOT_STOP|MASCOT_HANDOFF|MASCOT_NO_TOOL/g)].at(-1)?.[0]??'';
 assert(!JSON.stringify(body.messages).includes('本次剪辑结果已验证保存。'));assert(!JSON.stringify(body.messages).includes('Director task submitted; awaiting execution.'));
 observations.push({url:req.url,model:body.model,names,scenario});
 if(body.model!==(req.url==='/v1/chat/completions'?'canonical-test':'canonical-test-b')){res.writeHead(400).end();return;}
 if(!scenario&&(!names.includes('workspace_list')||names.some(n=>/workspace_(create|write_brief|handoff|import_reference)/.test(n)))){res.writeHead(400).end();return;}
 if(observations.length===1)await pause(1400);
 res.writeHead(200,{'Content-Type':'text/event-stream'});
 const packet=(delta,reason=null)=>res.write('data: '+JSON.stringify({id:'qa',object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason:reason}]})+'\n\n');
 const tool=(name,args)=>{packet({role:'assistant',tool_calls:[{index:0,id:'tool-'+observations.length,type:'function',function:{name,arguments:JSON.stringify(args)}}]});packet({},'tool_calls');res.end('data: [DONE]\n\n');};
 const answer=text=>{packet({role:'assistant',content:text});packet({},'stop');res.end('data: [DONE]\n\n');};
 const last=body.messages.at(-1)?.role,previous=body.messages.findLast(m=>Array.isArray(m.tool_calls))?.tool_calls?.[0]?.function?.name;
 if(scenario==='MASCOT_NO_TOOL'&&names.includes('add_title')&&!names.includes('workspace_list'))return answer('已经实际咨询专项，建立V3并新增第9片段，可以预览待审。');
 if(scenario==='MASCOT_STOP'){await pause(4000);res.end('data: [DONE]\n\n');return;}
 if(scenario&&names.includes('workspace_propose_action')){
  if(scenario==='MASCOT_HANDOFF'){
   if(last!=='tool')return tool('workspace_list',{});
   if(previous==='workspace_list')return tool('workspace_propose_action',{mode:'handoff',workspace_id:handoffTarget,project_name:'',plan:'Add one title in the exact synthetic project'});
  }else if(last!=='tool')return tool('workspace_propose_action',{mode:'create',workspace_id:'',project_name:scenario,plan:'One synthetic project only'});
  return answer('Proposal only; not performed.');
 }
 if(scenario&&names.includes('workspace_create')){
  if(last!=='tool')return tool('workspace_create',{name:scenario});return answer('Synthetic project creation returned.');
 }
 if(scenario==='MASCOT_HANDOFF'&&names.includes('workspace_handoff')){
  return answer('Intentionally refuses to call handoff. Host must dispatch.');
 }
 if(scenario==='MASCOT_HANDOFF'&&names.includes('read_material_facts')){if(last!=='tool')return tool('read_material_facts',{});if(previous==='read_material_facts'){const f=JSON.parse(body.messages.at(-1).content);assert(f.assets.some(a=>a.assetId===consultAsset));return tool('propose_material_plan',{summary:'Actual approved synthetic video referenced',operations:[{assetId:consultAsset,start:0,end:0.5,sourceStart:0}]});}return answer('Proposal only, not edited');}
 if(scenario==='MASCOT_HANDOFF'&&names.includes('add_title')&&!names.includes('workspace_list')){
  if(last!=='tool'){await pause(500);return tool('consult_specialists',{roles:['material'],clip_ids:[consultClip],asset_ids:[consultAsset],brief:'MASCOT_HANDOFF material consultation of selected synthetic video'});}
  if(previous==='consult_specialists'){assert(JSON.stringify(body.messages.at(-1)).includes('Actual approved synthetic video referenced'));return tool('add_title',{text:'Synthetic mascot title',start:0,duration:1,track:'V1'});}return answer('I saved the project (intentionally unsupported model prose).');
 }
 if(names.includes('workspace_propose_action')&&last!=='tool')return tool('workspace_list',{});
 return answer('Synthetic global discussion '+observations.length+'\n\n| Project | Status | Size |\n| :--- | --- | ---: |\n| Example \\| item | **Ready** | 7 |\n| <img src=x onerror=alert(1)> | literal | 8 |\n\n'+('Long discussion line without fabricated tasks.\n\n'.repeat(36)));
});
await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
const endpoint='http://127.0.0.1:'+server.address().port+'/v1';
const launcher=path.join(run,'maskot-qa-launch.cjs');
fs.writeFileSync(launcher,`const {dialog}=require('electron');if(!process.env.VECTRAIL_CACHE_DIR.includes('qa-cache'))throw Error('Synthetic QA only');const original=dialog.showMessageBox.bind(dialog);dialog.showMessageBox=async(win,opts)=>{if(opts?.title==='确认工作台操作'&&String(opts.detail).includes('模型：canonical-test-b')&&String(opts.detail).includes('MASCOT_')){await new Promise(r=>setTimeout(r,1100));return {response:String(opts.detail).includes('MASCOT_DENY_CREATE')?0:1,checkboxChecked:false};}return original(win,opts);};require(${JSON.stringify(path.join(cwd,'dist-electron/main/index.js'))});`);
let child,ws,closeLog,ev,cmd,mcpPort;const projects=[];
const find=async(fn,label,ms=30000)=>{let end=Date.now()+ms;while(Date.now()<end){if(child?.exitCode!==null)throw Error('Source app exited '+child.exitCode);if(await fn())return;await pause(100);}throw Error('Timed out: '+label);};
const q=id=>'[data-testid="'+id+'"]';
const exists=id=>ev('!!document.querySelector('+JSON.stringify(q(id))+')');
let serial=0;
async function start(number){
 const cdp=await getPort(),mcp=await getPort();mcpPort=mcp;assertQaProfileReady(cache,projects);
 const log=fs.createWriteStream(path.join(run,'electron-'+number+'.log'));closeLog=()=>log.end();
 child=spawn(exe,['--ozone-platform=headless','--headless',launcher],{cwd,env:{...process.env,HOME:home,XDG_CONFIG_HOME:path.join(home,'.config'),VECTRAIL_CACHE_DIR:cache,VECTRAIL_CDP_PORT:String(cdp),VECTRAIL_MCP_PORT:String(mcp),VECTRAIL_SKIP_CLOSE_PROMPT:'1',VECTRAIL_DISABLE_A11Y:'1'},stdio:['ignore','pipe','pipe']});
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
 fs.mkdirSync(path.join(cache,'Config'),{recursive:true});
 fs.writeFileSync(path.join(cache,'Config','ui-preferences.json'),JSON.stringify({version:1,values:{'vectrail.theme.v1':'amber','vectrail.lastDarkTheme.v1':'grey','vectrail.locale.v1':'zh'}}));
 await start(1);
 await find(()=>ev('getComputedStyle(document.documentElement).colorScheme==="dark"'),'legacy dark migration');
 await click('home-nav-settings');await click('settings-nav-general');
 assert.deepEqual(await ev('Array.from(document.querySelectorAll("[data-testid^=settings-theme-]")).map(e=>e.dataset.testid)'),['settings-theme-dark','settings-theme-light']);
 await click('settings-theme-light');await find(()=>ev('getComputedStyle(document.documentElement).colorScheme==="light"'),'settings light');
 await shot('settings-two-themes-light');
 await click('settings-theme-dark');await find(()=>ev('getComputedStyle(document.documentElement).colorScheme==="dark"'),'settings dark');
 await shot('settings-two-themes-dark');
 assert(await ev('(()=>{const b=document.querySelector("[aria-label=关闭设置窗口]");if(!b)return false;b.click();return true})()'));
 await find(async()=>!(await exists('settings-dialog')),'close settings');
 await pause(300);
 const migrated=JSON.parse(fs.readFileSync(path.join(cache,'Config','ui-preferences.json'),'utf8')).values;
 assert.equal(migrated['vectrail.theme.v1'],'dark');assert.equal(migrated['vectrail.lastDarkTheme.v1'],'dark');assert.equal(migrated['vectrail.locale.v1'],'zh');
 pass('actual old amber/grey preference migration, two real settings choices toggle dark/light, locale preserved');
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
  assert(await ev('(()=>{const n=document.querySelector("[data-testid=home-role-avatar]");if(!n)return false;const h=n.parentElement.getBoundingClientRect(),r=n.getBoundingClientRect();return Math.abs(r.left+r.width/2-(h.left+h.width/2))<3&&!!n.querySelector("[data-pose=idle][data-motion=static]")})()'));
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
  await tab();const attachmentFocus=await focusState();assert.equal(attachmentFocus.active,'home-attachment');assert(attachmentFocus.within);assert.equal(attachmentFocus.activeOutline,'solid');await tab();const modelFocus=await focusState();assert.equal(modelFocus.active,'workbench-model');assert(modelFocus.within);assert.equal(modelFocus.activeOutline,'solid');assert(parseFloat(modelFocus.activeOutlineWidth)>0);
  await tab(true);await tab(true);const keyFocus=await focusState();assert.equal(keyFocus.active,'home-task-input');assert(keyFocus.within);assert.equal(keyFocus.outline,'none');assert.equal(keyFocus.border,pointer.border);assert.notEqual(keyFocus.shadow,'none');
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
 await find(()=>ev('!!document.querySelector("[data-testid=home-reply-pending] [data-testid=mascot-status] img")?.naturalWidth'),'actual decoded 3D mascot on pending reply');
 assert(await ev('["plan","waiting","inspect"].includes(document.querySelector("[data-testid=home-reply-pending] [data-testid=mascot-status]").dataset.pose)'));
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
 await find(()=>ev('document.querySelector("[data-testid=workbench-conversation-header] [data-testid=mascot-status]")?.dataset.pose==="idle"'),'restored history stays static idle');
 assert(!(await ev('!!document.querySelector("[data-motion=once]")')));
 const projectCount=await ev('window.vectrail.listProjectWorkspaces().then(x=>x.length)');
 const sendFixture=async(text)=>{await value('home-task-input',text);await click('btn-home-start-agent');};
 const pose=(p)=>ev('!!document.querySelector("[data-testid=home-workbench] [data-testid=mascot-status][data-pose='+p+']")');
 const noticeKinds=()=>ev(`Array.from(document.querySelectorAll('[data-testid=home-host-notice]')).map(n=>n.dataset.kind)`);
 const noticeIds=()=>ev(`Array.from(document.querySelectorAll('[data-testid=home-host-notice]')).map(n=>n.dataset.noticeId)`);
 const noticeBefore=await noticeIds();
 await sendFixture('MASCOT_DENY_CREATE');
 await find(()=>ev('window.vectrail.workbenchGetActive().then(a=>a?.phase==="waiting_approval")'),'trusted host waiting authorization');
 await find(()=>pose('waiting'),'waiting mascot');assert(await ev('!!document.querySelector("[data-testid=home-role-avatar] [data-pose=waiting][data-motion=static]")'));
 await find(async()=> (await noticeIds()).length>noticeBefore.length,'durable received receipt while native confirmation pending');
 assert((await noticeKinds()).includes('received'));
 assert(await ev('!!document.querySelector("[data-testid=home-process-notices] [data-kind=received]")&&!document.querySelector("[data-testid=workbench-conversation] [data-kind=received]")'));
 await shot('notice-pending-authorization');
 await shot('mascot-approval');
 await find(()=>pose('cancel'),'actual denied action cancel mascot');
 await find(async()=> (await noticeKinds()).includes('not-authorized'),'denial independent bubble');
 assert.equal(await ev('window.vectrail.listProjectWorkspaces().then(x=>x.length)'),projectCount);
 assert(!observations.some(o=>o.scenario==='MASCOT_DENY_CREATE'&&o.names.includes('workspace_create')));
 await sendFixture('MASCOT_APPROVE_CREATE');
 await find(()=>pose('success'),'actual persisted creation success mascot');
 await find(()=>ev('!!document.querySelector("[data-pose=success][data-motion=once]")'),'actual one-shot success animation',2000);
 await shot('mascot-success');
 await find(()=>ev('!!document.querySelector("[data-pose=success][data-motion=static]")'),'success falls back to static');
 assert.equal(await ev('window.vectrail.listProjectWorkspaces().then(x=>x.length)'),projectCount+1);
 await cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
 await sendFixture('MASCOT_APPROVE_LOW');await find(()=>pose('success'),'verified low-motion real create');
 assert(await ev('!!document.querySelector("[data-pose=success][data-motion=static]")'));await shot('mascot-reduced');
 await cmd('Emulation.setEmulatedMedia',{features:[]});
 assert(!(await ev('!!document.querySelector("[data-pose=success][data-motion=once]")')));
 await sendFixture('MASCOT_STOP');await find(()=>exists('workbench-stop'),'actual stop control');await click('workbench-stop');await find(()=>pose('cancel'),'stopped model result mascot');await find(async()=> (await noticeKinds()).includes('cancelled'),'actual stop independent bubble');
 assert.equal(await ev('window.vectrail.listProjectWorkspaces().then(x=>x.length)'),projectCount+2);
 pass('verified host approval/denial/cancel and real saved creation success animation; reduced-motion static and no replay');
 handoffTarget=(await ev('window.vectrail.listProjectWorkspaces()')).find(x=>x.filePath===projects[1]).workspaceId;
 const selectedSaved=JSON.parse(fs.readFileSync(projects[1],'utf8'));consultAsset=selectedSaved.assets[0].id;consultClip=selectedSaved.clips[0].id;
 const beforeHandoff=observations.length;
 await sendFixture('MASCOT_HANDOFF');await find(()=>pose('handoff'),'actual task handoff pose');
 await find(async()=> (await noticeKinds()).includes('queued'),'durable queue notice before result');
 await find(async()=> (await noticeKinds()).includes('running'),'director running notice before result');
 await find(()=>exists('workbench-preview-draft'),'actual draft prepared',30000);
 await find(async()=> (await noticeKinds()).includes('review'),'actual review independent bubble');
 await shot('notification-review');
 assert(await pose('review'));assert(!(await pose('success')));
 assert(observations.slice(beforeHandoff).some(o=>o.names.includes('add_title')));assert(observations.slice(beforeHandoff).some(o=>o.names.includes('read_material_facts')));
 const consultGroups=await ev('window.vectrail.specialistList('+JSON.stringify(handoffTarget)+')');assert.equal(consultGroups[0].status,'proposed-only');assert.equal(consultGroups[0].attempts[0].artifact.operations[0].assetId,consultAsset);
 assert(!observations.slice(beforeHandoff).some(o=>o.names.includes('workspace_handoff')));
 const inReview=await ev('window.vectrail.workbenchGetActive()'),historyBeforePeek=await ev('window.vectrail.workbenchGetSession('+JSON.stringify(main)+')'),requestsBeforePeek=observations.length;
 await click('home-task-status-peek');await find(()=>ev('document.querySelector("[data-testid=home-task-status-peek-result]")?.textContent.includes("等待审阅")'),'actual read-only status during active review');
 assert.equal(observations.length,requestsBeforePeek);assert.deepEqual(await ev('window.vectrail.workbenchGetSession('+JSON.stringify(main)+')'),historyBeforePeek);assert.equal((await ev('window.vectrail.workbenchGetActive()')).taskId,inReview.taskId);
 await shot('mascot-truthful-review-status');
 await shot('mascot-handoff-review');await shot('actual-specialist-handoff-status');
 await click('workbench-preview-draft');await find(()=>exists('agent-studio-panel'),'actual director opens');
 await find(()=>ev('!!document.querySelector("[data-testid=agent-studio-panel] [data-pose=review]")'),'actual director draft mascot');
 await shot('mascot-director-review');await shot('actual-specialist-role-pane');if(await exists('specialist-close'))await click('specialist-close');await find(()=>ev('document.querySelector("[data-testid=agent-studio-panel]")?.textContent.includes("尚未应用正式时间线或保存")'),'actual director host draft truth after returning from team pane');
 const directorFocus=()=>ev(`(()=>{const t=document.querySelector('[data-testid=agent-prompt-input]'),c=document.querySelector('[data-testid=director-chat-composer]'),a=document.activeElement,cs=getComputedStyle(c),ts=getComputedStyle(t),as=getComputedStyle(a);return {active:a?.dataset?.testid||'',within:c.matches(':focus-within'),outline:ts.outlineStyle,innerShadow:ts.boxShadow,border:cs.borderColor,radius:cs.borderTopLeftRadius,shadow:cs.boxShadow,activeOutline:as.outlineStyle,activeOutlineWidth:as.outlineWidth,rect:c.getBoundingClientRect().toJSON()}})()`);
 const tab=async(reverse=false)=>{for(const type of ['keyDown','keyUp'])await cmd('Input.dispatchKeyEvent',{type,key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:reverse?8:0});await pause(100);};
 for(const theme of ['dark','light']){
   if(theme==='light'){await click('btn-titlebar-more');await click('btn-theme');await find(()=>ev('getComputedStyle(document.documentElement).colorScheme==="light"'),'actual director light theme');}
   for(const [w,h] of [[1440,900],[910,680]]){
     await viewport(w,h);await pause(160);await ev('document.activeElement.blur();true');const rest=await directorFocus();
     assert(rest.rect.bottom<=h+2);assert(parseFloat(rest.radius)>=12);assert(!rest.within);
     const point=await ev(`(()=>{const r=document.querySelector('[data-testid=agent-prompt-input]').getBoundingClientRect();return {x:r.left+25,y:r.top+15}})()`);
     await cmd('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});await cmd('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});await pause(100);
     const actual=await directorFocus();assert.equal(actual.active,'agent-prompt-input');assert.equal(actual.outline,'none');assert.equal(actual.innerShadow,'none');assert(actual.within);assert.notEqual(actual.border,rest.border);assert.notEqual(actual.shadow,'none');
     await shot('director-rounded-'+theme+'-'+w);
     await tab();const control=await directorFocus();assert(['director-attachment','agent-attach-toggle'].includes(control.active));assert.equal(control.activeOutline,'solid');assert(parseFloat(control.activeOutlineWidth)>0);assert(control.within);
     await tab(true);const keyboard=await directorFocus();assert.equal(keyboard.active,'agent-prompt-input');assert.equal(keyboard.outline,'none');assert.equal(keyboard.border,actual.border);
     await ev('document.activeElement.blur();true');const blurred=await directorFocus();assert(!blurred.within);assert.equal(blurred.border,rest.border);assert.equal(blurred.shadow,'none');
   }
 }
 await viewport(1440,900);await click('btn-titlebar-more');await click('btn-theme');await find(()=>ev('getComputedStyle(document.documentElement).colorScheme==="dark"'),'director dark restored');
 pass('actual director mouse/Tab/blur rounded outer focus, separate keyboard controls retained, both themes and wide/narrow windows');
 await click('btn-agent-discard-draft');await find(()=>ev('window.vectrail.workbenchGetActive().then(a=>!a)'),'draft discarded');
 assert(!(await ev('window.vectrail.getSnapshot().then(s=>s.project.clips.some(c=>c.text?.string==="Synthetic mascot title"))')));
 await click('btn-mode-home');await find(()=>exists('home-workbench'),'return to home');
 assert(!(await pose('success')));
 await find(async()=> (await noticeKinds()).includes('discarded'),'discard notice on returning Home');
 pass('actual supervisor handoff is not delivery; real director review pose and discarded draft never claim success');
 let countStatus=observations.length;const afterDiscard=await ev('window.vectrail.workbenchGetSession('+JSON.stringify(main)+')');
 await sendFixture('开始了吗');await find(()=>ev('document.querySelector("[data-testid=home-turn-notification]")?.textContent.includes("草稿已放弃")&&document.querySelector("[data-testid=home-turn-notification]")?.textContent.includes("只读")'),'actual status-only reply after discard');
 assert.equal(observations.length,countStatus);assert.deepEqual(await ev('window.vectrail.workbenchGetSession('+JSON.stringify(main)+')'),afterDiscard);assert(!(await pose('success')));
 pass('read-only progress while real review is active and after discard costs zero model calls, preserves exact task and history');
 // A second exact authorized director task is applied, but only a subsequent
 // actual save linked by the verified memory receipt can be called saved.

 // Optional R7 regression: recreate the old serialized terminal R5 history in
 // this synthetic isolated profile after genuine reviewed discard/clean exit.
 // The separate real host test creates an actual timeout; here we exercise
 // the actual Arrange UI on the precise old durable terminal shape.
 let legacyDirectorId,legacyItems;
 if(process.env.VECTRAIL_QA_TERMINAL_RETRY==='1'){
   const h=await ev('window.vectrail.workbenchGetSession('+JSON.stringify(main)+')');legacyDirectorId=h.workspaceSessions[handoffTarget];assert(legacyDirectorId);
   const before=observations.length;await finish();
   const pages=path.join(cache,'AgentSessions','durable-v1','pages');
   const file=fs.readdirSync(pages).map(n=>path.join(pages,n)).find(p=>p.endsWith('.json')&&JSON.parse(fs.readFileSync(p,'utf8')).payload?.id===legacyDirectorId);
   assert(file&&file.startsWith(path.join(run,'profile')),'synthetic profile only');
   const page=JSON.parse(fs.readFileSync(file,'utf8')),session=page.payload;assert.equal(session.draft.status,'discarded');assert(!session.draft.partialRecovery);
   session.status='error';session.activeRunId=undefined;
   const oldError={id:'synthetic-legacy-r5-timeout',kind:'error',timestamp:Date.now(),message:'Native Agent timed out; uncommitted changes were discarded.'};
   const filler=Array.from({length:Math.max(0,44-session.items.length)},(_,i)=>({id:'legacy-history-'+i,kind:'assistant',timestamp:i,text:'Synthetic old conversation '+i,streaming:false}));
   session.items=[...filler,...session.items,oldError];assert.equal(session.items.length,45);legacyItems=JSON.parse(JSON.stringify(session.items));
   fs.writeFileSync(file,JSON.stringify(page));await start(4);
   const loaded=await ev('window.vectrail.agentGetSession('+JSON.stringify(legacyDirectorId)+')');assert.equal(loaded.status,'error');assert.equal(loaded.draft.status,'discarded');assert.deepEqual(loaded.items,legacyItems);assert.equal(observations.length,before);pass('normal source app restart retains synthetic old R5 terminal director error and 45 historical items, no implicit model call');
 }
 if(legacyDirectorId&&process.env.VECTRAIL_QA_EXECUTION_PROOF==='1'){
   const before=observations.length,projectFile=(await ev('window.vectrail.listProjectWorkspaces()')).find(x=>x.workspaceId===handoffTarget).filePath,prior=await ev('window.vectrail.agentGetSession('+JSON.stringify(legacyDirectorId)+')');const bytes=fs.readFileSync(projectFile);
   if(!await exists('workbench-mode'))await click('workbench-actions');await value('workbench-mode','handoff');await find(()=>ev('document.querySelector("[data-testid=workbench-project]")?.options.length>=3'),'no-tool manual target');await value('workbench-project',handoffTarget);
   await sendFixture('MASCOT_NO_TOOL 执行剪辑');await find(async()=> (await noticeKinds()).includes('not-executed'),'actual no-tool durable notification',30000);
   await find(()=>ev('window.vectrail.workbenchGetActive().then(a=>!a)'),'no-tool task settled');assert.equal(observations.length,before+1);assert(!(await exists('workbench-preview-draft')));assert(!(await pose('success')));
   const after=await ev('window.vectrail.agentGetSession('+JSON.stringify(legacyDirectorId)+')');assert.deepEqual(after.items.slice(0,45),legacyItems);assert.deepEqual(after.draft,prior.draft);assert.equal(after.lastExecutionReceipt.kind,'text-only');assert.equal(after.status,'error');assert(after.items.slice(45).some(i=>i.kind==='assistant'&&i.executionClaim==='unverified'&&i.text.includes('未执行')));assert(!after.items.slice(45).some(i=>i.kind==='tool'||i.kind==='draft'));assert.deepEqual(fs.readFileSync(projectFile),bytes);await shot('truthful-no-tool');
   pass('old 45-item director sends invented specialist/V3/ninth-clip prose only: actual Home not-executed, no preview, no new tools/draft or project bytes, no extra model retry');
 }
 const secondHandoffCalls=observations.length;
 if(!await exists('workbench-mode'))await click('workbench-actions');await value('workbench-mode','handoff');
 await find(()=>ev('document.querySelector("[data-testid=workbench-project]")?.options.length>=3'),'manual handoff target choices');await value('workbench-project',handoffTarget);
 await sendFixture('MASCOT_HANDOFF commit verified');await find(()=>exists('workbench-preview-draft'),'second real director draft',30000);
 if(legacyDirectorId){const loaded=await ev('window.vectrail.agentGetSession('+JSON.stringify(legacyDirectorId)+')');assert.equal(loaded.id,legacyDirectorId);assert.deepEqual(loaded.items.slice(0,45),legacyItems);assert.equal(loaded.draft.status,'previewing');pass('actual Arrange UI reuses failed director with all 45 historical items, real new specialist and preview');}
 assert(!observations.slice(secondHandoffCalls).some(o=>o.names.includes('workspace_list')));assert(observations.slice(secondHandoffCalls).some(o=>o.names.includes('read_material_facts')));pass('manual Arrange invokes real director and scoped specialist with zero supervisor model calls even when model refuses handoff tool');
 await click('workbench-preview-draft');if(await exists('specialist-close'))await click('specialist-close');await find(()=>exists('btn-agent-commit-draft'),'second director review UI');
 if(legacyDirectorId&&process.env.VECTRAIL_QA_EXECUTION_PROOF==='1'){await find(()=>ev('Array.from(document.querySelectorAll("[data-testid=agent-unverified-model-prose]")).some(x=>x.parentElement.textContent.includes("未执行"))'),'actual director unverified historical model prose label');pass('director displays factual no-execution status and labels model prose as non-receipt');await shot('director-unverified-model-prose');}
 await click('btn-agent-commit-draft');await find(()=>ev('window.vectrail.getSnapshot().then(s=>s.isDirty&&s.project.clips.some(c=>c.text?.string==="Synthetic mascot title"))'),'real timeline committed, unsaved');
 await click('btn-mode-home');await find(()=>exists('home-workbench'),'home after commit');
 await find(()=>exists('home-task-status-peek'),'read-only progress button');
 countStatus=observations.length;await click('home-task-status-peek');
 await find(()=>ev('document.querySelector("[data-testid=home-task-status-peek-result]")?.textContent.includes("尚无保存确认")'),'actual unsaved status, not delivery');
 assert.equal(observations.length,countStatus);assert(!(await pose('success')));await find(async()=> (await noticeKinds()).includes('committed-unsaved'),'real unsaved notice');assert(!(await noticeKinds()).includes('saved'));await shot('truthful-committed-unsaved');
 await ev('window.vectrail.saveProjectDialog()');await find(()=>ev('window.vectrail.getSnapshot().then(s=>!s.isDirty)'),'real saved project');
 await find(async()=> (await noticeKinds()).includes('saved'),'actual saved notice without asking another question');await find(()=>ev('!!document.querySelector("[data-testid=home-role-avatar] [data-pose=success]")'),'saved receipt changes live avatar');await shot('notification-saved-before-question');
 await click('home-task-status-peek');await find(()=>ev('document.querySelector("[data-testid=home-task-status-peek-result]")?.textContent.includes("已验证本次剪辑保存")'),'exact verified save receipt status');
 assert.equal(observations.length,countStatus);await shot('truthful-saved-status');
 pass('actual authorized director direct dispatch, commit-unsaved vs saved receipt truth and untouched model counter');
 const beforeDirect=observations.length,beforeCount=await ev('window.vectrail.listProjectWorkspaces().then(x=>x.length)');
 const directName='Mascot Direct Local';await sendFixture('新建项目叫'+directName);
 await find(()=>pose('success'),'actual direct empty project receipt');
 assert.equal(observations.length,beforeDirect);
 const directRef=(await ev('window.vectrail.listProjectWorkspaces()')).find(r=>r.title===directName);
 assert(directRef?.filePath&&directRef.filePath.includes(home));projects.push(directRef.filePath);
 const directOriginal=fs.readFileSync(directRef.filePath);const directData=JSON.parse(directOriginal.toString());
 assert.deepEqual(directData.clips,[]);assert.deepEqual(directData.assets,[]);
 assert.equal(await ev('window.vectrail.listProjectWorkspaces().then(x=>x.length)'),beforeCount+1);
 assert(await ev('document.querySelector("[data-testid=workbench-conversation]").textContent.includes("本次没有调用模型")'));
 await shot('mascot-direct-create');
 await sendFixture('新建项目叫'+directName);await find(()=>pose('error'),'real same-name refused');
 assert.equal(observations.length,beforeDirect);assert.equal(await ev('window.vectrail.listProjectWorkspaces().then(x=>x.length)'),beforeCount+1);assert.deepEqual(fs.readFileSync(directRef.filePath),directOriginal);
 pass('direct precise empty project creation no model, no duplicate confirmation, actual receipt mascot; duplicate fails and preserves bytes');
 const beforeRestartNotices=await noticeIds();assert.equal(new Set(beforeRestartNotices).size,beforeRestartNotices.length);assert(beforeRestartNotices.length>=9);
 const archived=await ev('window.vectrail.workbenchGetSession('+JSON.stringify(old.id)+')');assert(!(archived.notices??[]).some(n=>beforeRestartNotices.includes(n.id)));
 await viewport(910,680);await shot('notification-narrow-dark');assert(await ev('document.querySelector("[data-testid=workbench-fixed-composer]").getBoundingClientRect().bottom<=innerHeight+2'));
 await click('home-nav-settings');await click('settings-nav-general');await click('settings-theme-light');await find(()=>ev('!!document.documentElement&&getComputedStyle(document.documentElement).colorScheme==="light"'),'light theme in settings');assert(await ev(`(()=>{const b=document.querySelector('button[aria-label="关闭设置窗口"]');if(!b)return false;b.click();return true})()`));await find(async()=>!(await exists('settings-dialog'))&&(await noticeIds()).length===beforeRestartNotices.length,'light notice history preserved');
 await shot('notification-narrow-light');assert.equal(new Set(await noticeIds()).size,beforeRestartNotices.length);
 await finish();await start(3);
 await find(async()=> (await noticeIds()).length===beforeRestartNotices.length,'actual restart exact notice history');
 assert(await ev('!!document.querySelector("[data-testid=home-role-avatar] [data-pose=idle][data-motion=static]")'));
 assert.deepEqual(await noticeIds(),beforeRestartNotices);
 assert(await ev('!!document.querySelector("[data-testid=home-process-notices] [data-kind=received]")&&!document.querySelector("[data-testid=workbench-conversation] [data-kind=received]")&&!document.querySelector("[data-testid=home-reply-pending]")'));assert.equal((await ev('window.vectrail.workbenchListSessions()'))[0].id,main);assert.equal(observations.length,beforeDirect);
 pass('real received/queued/running/review/declined/stopped/discarded/unsaved/saved notice bubbles, persisted unique IDs, archive isolation and restart with zero extra inference');
 await finish();
}catch(e){console.error(e.stack||e);process.exitCode=1;if(child)await cleanupFailedNativeQaApp(child);ws?.close();closeLog?.();}
finally{server.closeAllConnections();await new Promise(r=>server.close(r));fs.writeFileSync(path.join(run,'result.json'),JSON.stringify({checks,ok:!process.exitCode},null,2));console.log('Evidence directory',run);}
