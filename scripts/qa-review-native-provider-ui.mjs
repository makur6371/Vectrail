import http from 'node:http';
import {assertQaProfileReady,closeNativeQaApp,cleanupFailedNativeQaApp} from './qa-native-clean-exit.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
assert(process.env.VECTRAIL_UI_QA_CONFIRM==='1','Use a disposable independent checkout and set VECTRAIL_UI_QA_CONFIRM=1');
const root=process.cwd(), out=path.join(root,'qa-provider-ui','evidence');
fs.mkdirSync(out,{recursive:true});
const cache=fs.mkdtempSync(path.join(out,'qa-cache-'));
const configDir=path.join(cache,'Config');fs.mkdirSync(configDir,{recursive:true});
const cfg={cloudAi:{baseUrl:'https://legacy.invalid/v1',model:'legacy-model',asrProvider:'openai',asrBaseUrl:'https://asr.invalid/v1',asrModel:'speech-model'},pluginsEnabled:{"agent-connector":false}};
fs.writeFileSync(path.join(configDir,'settings.json'),JSON.stringify(cfg));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const port=()=>new Promise(r=>{const s=http.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p))})});
const cdpPort=await port(), mcpPort=await port();
const calls=[];
const mock=http.createServer(async(req,res)=>{
  let text='';for await(const c of req)text+=c;
  const {model,messages}=JSON.parse(text);calls.push({path:req.url,model,authorization:req.headers.authorization});
  if(req.headers.authorization==='Bearer fake-beta-key'){res.writeHead(401).end('Mock failed');return;}
  if(req.headers.authorization!=='Bearer fake-alpha-key'){res.writeHead(403).end('Mock invalid authorization');return;}
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const chunk=(delta,reason=null)=>res.write('data: '+JSON.stringify({id:'local-fixture',object:'chat.completion.chunk',created:1,model,choices:[{index:0,delta,finish_reason:reason}]})+'\n\n');
  if(messages.at(-1)?.role==='tool'){chunk({role:'assistant',content:'Tool verified'});chunk({},'stop');}
  else{chunk({role:'assistant',tool_calls:[{index:0,id:'tool-fixture',type:'function',function:{name:'get_project',arguments:'{}'}}]});chunk({},'tool_calls');}
  res.end('data: [DONE]\n\n');
});
await new Promise(r=>mock.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+mock.address().port+'/v1';
let child,ws,session,send,evaluate,serial=0;
const log=fs.createWriteStream(path.join(out,'electron.log'));
const exe=path.resolve(process.env.VECTRAIL_QA_EXE);
async function stop(){
  await closeNativeQaApp({child,cache,evaluate,exe});
  try{ws?.close()}catch{};child=undefined;ws=undefined;
}
async function start(){
  assertQaProfileReady(cache);
  child=spawn(exe,process.platform==="linux"&&process.env.VECTRAIL_QA_HEADLESS==="1"?["--ozone-platform=headless","--headless"]:[],{env:{...process.env,VECTRAIL_CACHE_DIR:cache,VECTRAIL_CDP_PORT:String(cdpPort),VECTRAIL_MCP_PORT:String(mcpPort),VECTRAIL_DISABLE_A11Y:'1'},stdio:['ignore','pipe','pipe']});
  child.stdout.pipe(log,{end:false});child.stderr.pipe(log,{end:false});
  let page;
  for(let i=0;i<300;i++){try{const list=await (await fetch('http://127.0.0.1:'+cdpPort+'/json/list',{signal:AbortSignal.timeout(500)})).json();page=list.find(t=>t.type==='page'&&t.url.includes('/dist/index.html'));if(page)break;}catch{}await sleep(200)}
  assert(page,'Electron page missing');
  ws=new WebSocket(page.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
  const pending=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const f=pending.get(m.id);pending.delete(m.id);m.error?f.reject(Error(JSON.stringify(m.error))):f.resolve(m.result)}};
  send=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));setTimeout(()=>{if(pending.delete(id))reject(Error('CDP timeout: '+method));},20000).unref()});
  evaluate=async(expression)=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value};
  await send('Page.enable');
  for(let i=0;i<90;i++){if(await evaluate('!!window.vectrail&&!!document.querySelector("[data-testid=vectrail-app]")'))break;await sleep(200)}
  assert(await evaluate('!!window.vectrail&&!!document.querySelector("[data-testid=vectrail-app]")'));
}
const q=id=>'[data-testid='+JSON.stringify(id)+']';
async function click(id){assert(await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(q(id))});if(!e||e.disabled)return false;e.click();return true;})()`),'missing or disabled: '+id);await sleep(250)}
async function input(id,value){assert(await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(q(id))});if(!e)return false;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`),'input missing: '+id);await sleep(100)}
const list=()=>evaluate('window.vectrail.listProviders()');
const row=(data,name)=>data.profiles.find(x=>x.name===name);
async function waitFor(fn,label){for(let i=0;i<120;i++){if(await fn())return;await sleep(150)}throw Error('Timed out: '+label)}
async function showSettings(theme='dark',width=1440,height=900){
  await evaluate(`window.vectrail.patchUiPreferences({'vectrail.locale.v1':'zh','vectrail.theme.v1':${JSON.stringify(theme)}})`);
  await send('Page.reload');await sleep(1800);
  await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  await waitFor(()=>evaluate('!!document.querySelector("[data-testid=vectrail-app]")'),'app');
  if(!await evaluate('!!document.querySelector("[data-testid=agent-workspace]")'))await (async()=>{if(await evaluate('!!document.querySelector("[data-testid=workspace-home]")')){await click('home-nav-home');if(await evaluate('!!document.querySelector("[data-testid=home-project-card-current]")')){await evaluate('document.querySelector("[data-testid=home-project-card-current] button").click(); true');await new Promise(r=>setTimeout(r,350));}else{await click('btn-home-open-timeline');await click('btn-mode-agent');}}else await click('btn-mode-agent');})();
  await click('btn-titlebar-more');await click('btn-settings');await click('settings-nav-providers');
  await waitFor(()=>evaluate('!!document.querySelector("[data-testid=native-providers-panel]")'),'settings provider panel');
  await sleep(400);
}
async function screenshot(name){await sleep(250);const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(out,name+'.png'),Buffer.from(shot.data,'base64'));}
async function add(name,key,models){
  await click('provider-add');await input('provider-name',name);await input('provider-url',url);await input('provider-key',key);
  for(const m of models){await input('provider-model-input',m);await click('provider-model-add');}
  await click('provider-save');await waitFor(async()=>Boolean(row(await list(),name)),'save '+name);
  // The stored API key is never returned by listProviders or entered in the saved detail.
  assert(!JSON.stringify(await list()).includes(key));
  await click('provider-back');return row(await list(),name);
}
try{
 await start();await showSettings();
 assert(await evaluate('!document.body.innerText.includes("Magpie")'),'No read-only Magpie catalog');
 assert(await evaluate('!document.querySelector("[data-testid=provider-detail]")'),'default list');
 assert.equal(calls.length,0);
 const a=await add('QA Alpha','fake-alpha-key',['workbuddy-DeepSeek-1024-free','claude-sonnet-4']);
 const b=await add('QA Beta','fake-beta-key',['workbuddy-DeepSeek-1024-free']);
 assert(a.id!==b.id);assert.equal(calls.length,0);
 await click('provider-open-'+a.id);
 // Actual installed provider UI: context presets, custom output, save and
 // restart persist metadata without invoking any completion.
 await click('provider-context-workbuddy-DeepSeek-1024-free');await click('provider-context-preset-1000000');await input('provider-max-output-tokens','16384');await click('provider-capability-manual');
 assert.equal(calls.length,0);await click('provider-save');await waitFor(async()=>row(await list(),'QA Alpha').modelCapabilities?.['workbuddy-DeepSeek-1024-free']?.contextWindow===1000000,'saved model context');
 assert.equal(row(await list(),'QA Alpha').modelCapabilities['workbuddy-DeepSeek-1024-free'].maxOutputTokens,16384);
 assert.equal(row(await list(),'QA Alpha').modelCapabilities['workbuddy-DeepSeek-1024-free'].source,'manual');
 assert.equal(row(await list(),'QA Beta').modelCapabilities?.['workbuddy-DeepSeek-1024-free'],undefined);
 assert.equal(calls.length,0);await screenshot('provider-context-configured');
 await click('provider-test-workbuddy-DeepSeek-1024-free');assert(await evaluate('!!document.querySelector("[role=alertdialog]")'));assert.equal(calls.length,0);await click('provider-confirm');
 await waitFor(async()=>row(await list(),'QA Alpha').modelVerification?.['workbuddy-DeepSeek-1024-free']==='verified','verified');
 await click('provider-use-workbuddy-DeepSeek-1024-free');await waitFor(async()=>(await list()).selected?.providerId===a.id,'selected');
 assert.equal(calls.filter(c=>c.authorization==='Bearer fake-alpha-key').length,2);
 assert(await evaluate('!!document.querySelector("[data-model-brand=deepseek]") && !!document.querySelector("[data-model-brand=claude]")'),'actual model family icons');
 await screenshot('wide-dark-detail');
 await click('provider-back');await click('provider-open-'+b.id);await click('provider-test-workbuddy-DeepSeek-1024-free');await click('provider-confirm');
 await waitFor(async()=>row(await list(),'QA Beta').modelVerification?.['workbuddy-DeepSeek-1024-free']==='failed','failed');
 await click('provider-back');await screenshot('wide-dark-list');
 // Real edit: update name, add model while leaving existing secret hidden/unchanged.
 await click('provider-open-'+b.id);await input('provider-name','QA Beta revised');await input('provider-model-input','extra-model');await click('provider-model-add');await click('provider-save');
 await waitFor(async()=>!!row(await list(),'QA Beta revised'),'edit');
 assert.equal(row(await list(),'QA Beta revised').models.length,2);
 assert.equal(row(await list(),'QA Beta revised').modelVerification?.['workbuddy-DeepSeek-1024-free'],'failed');
 await click('provider-back');
 // Enable/disable requires inline confirmation; this must not change selected Alpha.
 await click('provider-toggle-'+b.id);await click('provider-confirm');await waitFor(async()=>!row(await list(),'QA Beta revised').enabled,'disable');
 assert.equal((await list()).selected?.providerId,a.id);
 await click('provider-toggle-'+b.id);await waitFor(async()=>row(await list(),'QA Beta revised').enabled,'enable');
 await showSettings('light',1440,900);await screenshot('wide-light-list');await click('provider-open-'+a.id);await screenshot('wide-light-detail');
 await showSettings('dark',910,740);await screenshot('narrow-dark-list');await click('provider-open-'+a.id);await screenshot('narrow-dark-detail');
 assert(await evaluate('document.querySelector(".np-list")&&getComputedStyle(document.querySelector(".np-list")).display==="none"'),'narrow detail hides list');
 await showSettings('light',910,740);await screenshot('narrow-light-list');await click('provider-open-'+a.id);await screenshot('narrow-light-detail');
 const asr=await evaluate('window.vectrail.getCloudAiConfig()');assert.equal(asr.asrModel,'speech-model');assert.equal(asr.asrBaseUrl,'https://asr.invalid/v1');assert.equal(asr.apiKey,'');
 // Deleting Beta affects only Beta, not Alpha or the voice/ASR configuration.
 await click('provider-back');await click('provider-open-'+b.id);await click('provider-delete');await click('provider-confirm');await waitFor(async()=>!row(await list(),'QA Beta revised'),'delete');
 assert.equal((await list()).selected?.providerId,a.id);
 const stored=fs.readFileSync(path.join(configDir,'settings.json'),'utf8');assert(!stored.includes('fake-alpha-key')&&!stored.includes('fake-beta-key'));
 // Restart: metadata and selection are persisted; memory-only keys explicitly expire.
 const pre=await list(), previous=row(pre,'QA Alpha').credentialStatus;
 await stop();await start();await showSettings('dark',1440,900);
 const post=await list();assert.equal(row(post,'QA Alpha').modelCapabilities?.['workbuddy-DeepSeek-1024-free']?.contextWindow,1000000);assert.equal(row(post,'QA Alpha').id,a.id);assert.equal(post.selected.providerId,a.id);assert.equal(row(post,'QA Alpha').credentialStatus,previous==='session-only'?'missing':'locked');assert(!row(post,'QA Beta revised'));
 if(process.platform==='darwin'){
  assert.equal(previous,'configured','Native macOS Keychain permission required; session-only credentials are not full acceptance.');
  assert.equal(post.secureStorageStatus,'unknown','Ordinary restart must not access the vault');
  const beforeUnlock=calls.length;
  await click('provider-open-'+a.id);await click('provider-unlock');
  await waitFor(async()=>row(await list(),'QA Alpha').credentialStatus==='configured'&&(await list()).secureStorageStatus==='available','Explicit real Keychain unlock (no automatic authorization)');
  assert.equal(calls.length,beforeUnlock,'Unlock must not call a model');
  await click('provider-test-workbuddy-DeepSeek-1024-free');await click('provider-confirm');
  await waitFor(()=>calls.length===beforeUnlock+2,'Actual loopback verification after unlock');
  assert(calls.slice(beforeUnlock).every(c=>c.authorization==='Bearer fake-alpha-key'));
  assert(!JSON.stringify(await list()).includes('fake-alpha-key'));
  console.log('PASS actual macOS persistent secure storage, explicit real unlock and authenticated loopback use after restart');
 }
 await screenshot('restart-list');
 const integrity={wide:1440,narrow:910,providerIdsDistinct:true,modelBrandsVerified: true,addEditSelectDisableDelete:true,modelVerificationTrueAndFailure:true,ASRPreserved:true,rawKeyNeverReturnedOrStored:true,secretStorageAvailable:pre.secureStorageAvailable,afterRestartKey:row(post,'QA Alpha').credentialStatus,explicitMockCalls:calls.length,allLoopback:true};
 await stop();fs.writeFileSync(path.join(out,'qa-summary.json'),JSON.stringify(integrity,null,2));console.log('PASS REAL ELECTRON GUI',JSON.stringify(integrity));
}catch(e){console.error(e.stack);try{await screenshot('failure');console.error(await evaluate('document.body.innerText'))}catch{};process.exitCode=1;try{await cleanupFailedNativeQaApp(child)}catch(cleanup){console.error(cleanup.message)}}
finally{ws?.close();mock.closeAllConnections();mock.close();log.end();}
