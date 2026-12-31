import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
// This QA changes a disposable project; never point it at the ordinary user app.
assert(process.env.VECTRAIL_UI_QA_CONFIRM === '1', 'Set VECTRAIL_UI_QA_CONFIRM=1 for a fresh disposable QA instance.');
const cache=process.env.VECTRAIL_CACHE_DIR;
assert(cache && path.isAbsolute(cache) && /(?:^|[\\/])qa-cache(?:[\\/]|$)/i.test(cache), 'An isolated qa-cache path is required.');
const port=Number(process.env.VECTRAIL_CDP_PORT);
const mcpPort=Number(process.env.VECTRAIL_MCP_PORT);
assert(port>0 && mcpPort>0 && port!==mcpPort, 'Explicit distinct QA CDP and MCP ports are required.');
const runtime=JSON.parse(fs.readFileSync(path.join(cache,'Runtime','mcp-port.json'),'utf8'));
assert(runtime.port===mcpPort, 'The MCP port must match the isolated cache runtime.');
const out=path.join(cache,'layout-artifacts');
fs.mkdirSync(out,{recursive:true});
const [target]=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
assert(target.url===pathToFileURL(path.resolve('dist/index.html')).href,'CDP target must be this checkout’s built renderer.');
const ws=new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});
let id=0;const pending=new Map();
ws.onmessage=(event)=>{const msg=JSON.parse(event.data);const job=pending.get(msg.id);if(job){pending.delete(msg.id);msg.error?job.reject(msg.error):job.resolve(msg.result)}};
const cdp=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;const timer=setTimeout(()=>{pending.delete(n);reject(Error('CDP timeout: '+method))},10000);pending.set(n,{resolve:(v)=>{clearTimeout(timer);resolve(v)},reject:(e)=>{clearTimeout(timer);reject(e)}});ws.send(JSON.stringify({id:n,method,params}))});
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const evalJS=async(expr)=>{const r=await cdp('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value};
const click=async(q)=>{assert(await evalJS(`Boolean(document.querySelector(${JSON.stringify(q)}))`),q);await evalJS(`document.querySelector(${JSON.stringify(q)}).click()`);await sleep(350)};
const capture=async(name)=>{const {data}=await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(out,name+'.png'),Buffer.from(data,'base64'))};
const measure=async()=>evalJS(`(()=>{
 const box=(q)=>{const n=document.querySelector(q);if(!n)return null;const r=n.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,radius:getComputedStyle(n).borderRadius}};
 return {window:[innerWidth,innerHeight],chat:box('[data-testid=agent-studio-panel]'),preview:box('.agent-preview-card'),canvas:box('[data-magic-anchor=viewer]'),stage:box('[data-magic-anchor=viewer] > canvas'),collapsed:box('[data-testid=agent-panel-collapsed]'),timeline:box('[data-testid=timeline-a11y-overlay]'),bodyOverflow:document.body.scrollWidth>innerWidth}
})()`);
async function rpc(name,args={}){
 const response=await fetch(`http://127.0.0.1:${mcpPort}/mcp`,{method:'POST',headers:{'Content-Type':'application/json','X-Vectrail-Client':'Isolated UI QA'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',params:{name,arguments:args}})});
 const body=await response.json();assert(response.ok,JSON.stringify(body));assert(!body.error,JSON.stringify(body));assert(!body.result?.isError,JSON.stringify(body));return body.result;
}
await cdp('Page.enable');
await evalJS("window.vectrail.patchUiPreferences({'vectrail.locale.v1':'zh','vectrail.agentPreviewLeft':null,'vectrail.agentChatWidth':null})");
await cdp('Page.reload');await sleep(2500);
await cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
await sleep(500);
if(!await evalJS('!!document.querySelector("[data-testid=workspace-home]")')) await click('[data-testid=btn-mode-home]');await capture('01-home');
await click('[data-testid=home-nav-projects]');await capture('02-projects');
await click('[data-testid=home-nav-assets]');await capture('03-media');
await click('[data-testid=home-nav-explore]');
const count=await evalJS("document.querySelectorAll('main button').length");
await evalJS("Array.from(document.querySelectorAll('main button')).find(x=>x.textContent.includes('Show more')||x.textContent.includes('显示更多'))?.click(); true");
await sleep(300);const count2=await evalJS("document.querySelectorAll('main button').length");assert(count2>count,'resource pagination should reveal more');
await capture('04-resources');
if(await evalJS('!!document.querySelector("[data-testid=workspace-home]")')){await click('[data-testid=home-nav-home]');if(await evalJS('!!document.querySelector("[data-testid=home-project-card-current]")'))await click('[data-testid=home-project-card-current] button');else{await click('[data-testid=btn-home-open-timeline]');await click('[data-testid=btn-mode-agent]');}}else await click('[data-testid=btn-mode-agent]');
const menuClick=async(q)=>{await click('[data-testid=btn-titlebar-more]');await click(q)};
assert.equal(await evalJS("document.querySelector('[data-testid=titlebar]').querySelectorAll('button').length"),5,'focused titlebar contains only back, more and window controls');
assert(await evalJS("!document.querySelector('[data-testid=btn-save-project]') && !document.querySelector('[data-testid=btn-export]')"),'file operations must not be visible by default');
assert(await evalJS("document.querySelector('[data-testid=agent-workspace]').dataset.viewMode==='create' && !!document.querySelector('[data-testid=timeline-panel]')"),'default creator has a timeline');

await rpc('set_sequence',{width:1920,height:1080,fps:30});
await rpc('add_solid',{color:'#172C34',start:0,duration:3,track:'V1'});
await rpc('add_title',{text:'VECTRAIL / 2.0',start:0,duration:3,size:82,color:'#FFFFFF',x:0.5,y:0.48});
await rpc('add_title',{text:'REALTIME PREVIEW',start:0,duration:3,size:36,color:'#FFB88A',x:0.5,y:0.57});
await sleep(600);
let landscape=await measure();console.log('landscape',landscape);
assert(landscape.chat && landscape.preview && landscape.canvas);
assert(landscape.chat.x > landscape.preview.x);
assert(Math.abs(landscape.canvas.w/landscape.canvas.h-16/9)<.02,'landscape ratio');
await capture('05-agent-landscape');
await rpc('set_sequence',{width:1080,height:1920,fps:30});await sleep(600);
let portrait=await measure();console.log('portrait',portrait);
assert(Math.abs(portrait.canvas.w/portrait.canvas.h-9/16)<.02,'portrait ratio');
await capture('06-agent-portrait');
await evalJS("Array.from(document.querySelectorAll('[data-testid=agent-studio-panel] button')).find(b=>b.title.includes('Collapse panel')||b.title.includes('折叠面板')).click()");await sleep(400);
let collapsed=await measure();console.log('collapsed',collapsed);
assert(collapsed.collapsed && collapsed.preview.w>portrait.preview.w+200);
assert(await evalJS("document.querySelector('.agent-preview-card').dataset.immersive==='true' && !document.querySelector('[data-testid=timeline-panel]')"),'watching hides and releases timeline');
assert(!await evalJS("document.querySelector('.viewer-resolution-label') && getComputedStyle(document.querySelector('.viewer-resolution-label')).display!=='none'"),'resolution overlay hidden while watching');
await capture('07-agent-collapsed');
await click('[data-testid=agent-panel-collapsed] button');
await menuClick('[data-testid=btn-agent-toggle-all-panels]');
let expanded=await measure();console.log('expanded',expanded);
assert(expanded.timeline && expanded.canvas);
assert(Math.abs(expanded.canvas.w/expanded.canvas.h-9/16)<.03,'expanded ratio');
await capture('08-agent-professional');
await cdp('Emulation.setDeviceMetricsOverride',{width:1080,height:680,deviceScaleFactor:1,mobile:false});await sleep(400);
const narrow=await measure();console.log('narrow',narrow);
assert(!narrow.bodyOverflow);assert(narrow.chat.w>=285);
assert(Math.abs(narrow.canvas.w/narrow.canvas.h-9/16)<.04,'narrow ratio');
assert(await evalJS("(()=>{const outer=document.querySelector('[data-testid=agent-media-panel]')?.getBoundingClientRect();const inner=document.querySelector('[data-testid=library-panel]')?.getBoundingClientRect();return !!outer&&!!inner&&inner.width<=outer.width+1})()"),'media library should fit within its drawer');
await capture('09-agent-narrow');
await menuClick('[data-testid=btn-agent-toggle-all-panels]');
assert(await evalJS("!!document.querySelector('[data-testid=timeline-panel]')"),'closing optional professional panels keeps basic timeline');
await capture('10-agent-narrow-focus');
await click('[data-testid=btn-titlebar-more]');
assert(await evalJS("!!document.querySelector('[data-testid=btn-command-palette]')"));
await capture('11-more-tools');
assert(await evalJS("!!document.querySelector('[data-testid=btn-save-as-project]') && !!document.querySelector('[data-testid=btn-export]')"),'save as and export in menu');
await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await sleep(250);
assert(!await evalJS("!!document.querySelector('[data-testid=immersive-more-menu]')"),'Escape closes menu');
// Open real settings and export dialogs via the consolidated menu without modifying
// config or subscribing to a provider.
await menuClick('[data-testid=btn-settings]');
assert(await evalJS("!!document.querySelector('[data-testid=settings-dialog]')"),'settings action opens real dialog');
await evalJS("document.querySelector('[data-testid=settings-dialog] button[title]')?.focus()");
await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await sleep(250);
if(await evalJS("!!document.querySelector('[data-testid=settings-dialog]')")) {
 await evalJS("Array.from(document.querySelector('[data-testid=settings-dialog]').querySelectorAll('button')).find(b=>/Close|关闭/.test(b.title||b.getAttribute('aria-label')||''))?.click()");await sleep(100);
}
assert(!await evalJS("!!document.querySelector('[data-testid=settings-dialog]')"),'settings closed');
await menuClick('[data-testid=btn-export]');
assert(await evalJS("!!document.querySelector('[data-testid=export-dialog]')"),'export action opens real dialog');
await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await sleep(250);
if(await evalJS("!!document.querySelector('[data-testid=export-dialog]')")) {
 await evalJS("Array.from(document.querySelector('[data-testid=export-dialog]').querySelectorAll('button')).find(b=>/Close|关闭/.test(b.title||b.getAttribute('aria-label')||''))?.click()");await sleep(100);
}
assert(!await evalJS("!!document.querySelector('[data-testid=export-dialog]')"),'export closed');
await click('[data-testid=btn-agent-model-config]');
assert(await evalJS("!!document.querySelector('[data-testid=agent-provider-select]')"),'model provider choices remain accessible');
await click('[data-testid=btn-agent-model-config]');
const projectPath=path.join(cache,'immersive-qa.vectrail');
await rpc('save_project',{path:projectPath});await sleep(200);
await rpc('set_sequence',{width:720,height:1280,fps:30});await sleep(350);
assert(await evalJS("document.querySelector('[data-testid=project-title]').textContent.includes('未保存')"),'dirty state visible');
await evalJS("document.querySelector('[data-testid=btn-titlebar-more]').focus()");
await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'s',code:'KeyS',windowsVirtualKeyCode:83,modifiers:2});
await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'s',code:'KeyS',windowsVirtualKeyCode:83,modifiers:2});await sleep(700);
assert(!await evalJS("document.querySelector('[data-testid=project-title]').textContent.includes('未保存')"),'Ctrl+S saved the isolated project');
assert(fs.existsSync(projectPath),'isolated save file exists');
// Keyboard focus reveals the hidden transport, and full manual mode preserves toolbar.
await evalJS("document.querySelector('[data-testid=btn-play-pause]').focus()");await sleep(200);
assert.equal(await evalJS("getComputedStyle(document.querySelector('.viewer-transport')).opacity"),'1','keyboard reveals transport');
await menuClick('[data-testid=btn-mode-edit]');
assert(await evalJS("!!document.querySelector('[data-testid=btn-save-project]') && !!document.querySelector('[data-testid=btn-export]')"),'professional mode retains ordinary toolbar');
if(await evalJS('!!document.querySelector("[data-testid=workspace-home]")')){await click('[data-testid=home-nav-home]');if(await evalJS('!!document.querySelector("[data-testid=home-project-card-current]")'))await click('[data-testid=home-project-card-current] button');else{await click('[data-testid=btn-home-open-timeline]');await click('[data-testid=btn-mode-agent]');}}else await click('[data-testid=btn-mode-agent]');
assert.equal(await evalJS("document.querySelector('[data-testid=titlebar]').dataset.immersive"),'true','switch back to focused Agent');

fs.writeFileSync(path.join(out,'layout-metrics.json'),JSON.stringify({landscape,portrait,collapsed,expanded,narrow},null,2));
ws.close();
console.log('isolated UI layout checks passed');
