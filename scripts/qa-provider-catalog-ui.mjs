import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
assert(process.env.VECTRAIL_UI_QA_CONFIRM==='1','Use a disposable independent checkout and set VECTRAIL_UI_QA_CONFIRM=1');
const root=process.cwd(), out=path.join(root,'qa-provider-catalog-ui','evidence');
fs.mkdirSync(out,{recursive:true});
const cache=fs.mkdtempSync(path.join(out,'qa-cache-'));
const configDir=path.join(cache,'Config');fs.mkdirSync(configDir,{recursive:true});
const cfg={cloudAi:{baseUrl:'https://legacy.invalid/v1',model:'legacy-model',asrProvider:'openai',asrBaseUrl:'https://asr.invalid/v1',asrModel:'speech-model'},pluginsEnabled:{"agent-connector":false}};
fs.writeFileSync(path.join(configDir,'settings.json'),JSON.stringify(cfg));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const port=()=>new Promise(r=>{const s=http.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p))})});
const cdpPort=await port(), mcpPort=await port();
const calls=[];
const catalogCalls=[];
const mock=http.createServer(async(req,res)=>{
  if(req.method==='GET'){
    catalogCalls.push({path:req.url,auth:req.headers.authorization||req.headers['x-api-key']||req.headers['x-goog-api-key']||null});
    if(req.headers.authorization==='Bearer catalog-fail'){res.writeHead(401).end('Not authorized');return;}
    if(req.headers.authorization==='Bearer catalog-slow'){await sleep(4000);if(res.destroyed)return;}
    const gemini=req.url.includes('/v1beta/');
    const ids=['workbuddy-DeepSeek-1024-free','claude-sonnet-4','qwen3.5','test-fail','workbuddy-DeepSeek-1024-free'];
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(gemini?{models:ids.map(id=>({name:'models/'+id,supportedGenerationMethods:['generateContent']}))}:{data:ids.map(id=>({id}))}));return;
  }
  let text='';for await(const c of req)text+=c;
  const {model,messages}=JSON.parse(text);calls.push({path:req.url,model,authorization:req.headers.authorization});
  if(req.headers.authorization==='Bearer fake-beta-key'||model==='test-fail'){res.writeHead(401).end('Mock failed');return;}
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
async function stop(){
  try{ws?.close()}catch{}
  if(child&&!child.killed){const gone=new Promise(r=>child.once('exit',r));child.kill('SIGTERM');await Promise.race([gone,sleep(2000)]);}
  child=undefined;ws=undefined;await sleep(350);
}
async function start(){
  child=spawn(path.join(root,'node_modules/electron/dist/electron'),['--ozone-platform=headless','--headless',root],{env:{...process.env,VECTRAIL_CACHE_DIR:cache,VECTRAIL_CDP_PORT:String(cdpPort),VECTRAIL_MCP_PORT:String(mcpPort),VECTRAIL_DISABLE_A11Y:'1'},stdio:['ignore','pipe','pipe']});
  child.stdout.pipe(log,{end:false});child.stderr.pipe(log,{end:false});
  let page;
  for(let i=0;i<80;i++){try{const list=await (await fetch('http://127.0.0.1:'+cdpPort+'/json/list',{signal:AbortSignal.timeout(500)})).json();page=list.find(t=>t.type==='page'&&t.url.includes('/dist/index.html'));if(page)break;}catch{}await sleep(200)}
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

async function select(id,value){assert(await evaluate('(()=>{const e=document.querySelector('+JSON.stringify(q(id))+');if(!e)return false;e.value='+JSON.stringify(value)+';e.dispatchEvent(new Event("change",{bubbles:true}));return true})()'));await sleep(150);}
async function enabled(id){return evaluate('!document.querySelector('+JSON.stringify(q(id))+').disabled');}
async function catalogCount(){return evaluate('document.querySelectorAll(".np-catalog-row").length');}
async function clickSelector(sel){assert(await evaluate('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');if(!e||e.disabled)return false;e.click();return true})()'),sel);await sleep(150);}
try{
 await start();await showSettings();
 await click('settings-nav-about');assert(await evaluate('!!document.querySelector("[data-testid=settings-check-update]")&&!document.querySelector("[data-testid=settings-open-plugin-center]")'));await screenshot('about-version-only');await click('settings-nav-providers');
 const originalDirectory=await list();
 // Preset is merely an unsaved template. No call and no automatic provider record.
 await click('provider-add');await click('provider-preset-makurapi');
 assert.equal(await evaluate('document.querySelector("[data-testid=provider-name]").value'),'MAKURAPI');
 assert.equal(await evaluate('document.querySelector("[data-testid=provider-url]").value'),'https://api.makur.top/v1');
 assert.equal(await evaluate('document.querySelector("[data-testid=provider-protocol]").value'),'openai-chat');
 assert.equal(await evaluate('document.querySelector("[data-testid=provider-key]").value'),'');
 assert.equal(await enabled('provider-catalog-load'),false);assert.equal(catalogCalls.length,0);
 assert.equal((await list()).profiles.length,originalDirectory.profiles.length);
 await screenshot('makurapi-preset');
 await click('provider-back');await click('provider-confirm');
 await click('provider-add');await input('provider-name','QA Catalog');await input('provider-url',url);await input('provider-key','fake-alpha-key');
 // Four explicit protocols; apparent selection must not invoke model or directory.
 const protocols=await evaluate('Array.from(document.querySelector("[data-testid=provider-protocol]").options).map(o=>[o.value,o.disabled])');
 assert.equal(protocols.length,4);
 for(const p of ['openai-responses','anthropic-messages','gemini-native','openai-chat']){
   const entry=protocols.find(x=>x[0]===p);if(entry[1])continue;
   await select('provider-protocol',p);assert.equal(await evaluate('document.querySelector("[data-testid=provider-key]").value'),'');
   assert.equal(catalogCalls.length,0);
 }
 // No-key is not accepted for a public URL; do not call it.
 await select('provider-auth','none-loopback');await input('provider-url','https://example.invalid/v1');assert.equal(await enabled('provider-catalog-load'),false);
 await input('provider-url',url);assert.equal(await enabled('provider-catalog-load'),true);assert.equal(await evaluate('!!document.querySelector("[data-testid=provider-key]")'),false);
 // Authorized key, catalog request uses exact user-provided endpoint.
 await select('provider-auth','api-key');await input('provider-key','fake-alpha-key');
 await input('provider-model-input','manual-existing');await click('provider-model-add');
 assert.equal(catalogCalls.length,0);assert.equal(calls.length,0);
 await click('provider-catalog-load');await waitFor(async()=>await catalogCount()===4,'model catalog');
 assert.equal(catalogCalls.length,1);assert.equal(catalogCalls[0].auth,'Bearer fake-alpha-key');
 assert.equal(calls.length,0);assert.equal((await list()).profiles.length,originalDirectory.profiles.length);
 assert(await evaluate('!!document.querySelector(".np-catalog [data-model-brand=deepseek]")'));
 await screenshot('catalog-wide-dark');
 // Filter by one brand, choose current results, then preserve selection across search.
 await input('provider-catalog-search','deepseek');assert.equal(await catalogCount(),1);await click('provider-catalog-all');
 await input('provider-catalog-search','qwen');assert.equal(await catalogCount(),1);await click('provider-catalog-all');
 await input('provider-catalog-search','test-fail');await click('provider-catalog-all');
 await click('provider-catalog-add');assert.equal(await catalogCount(),1);
 // Existing manual model and 3 selected unique model ids remain; remote directory doesn't save.
 assert.equal(await evaluate('document.querySelectorAll(".np-model-row").length'),4);
 await screenshot('batch-added');
 await click('provider-save');await waitFor(async()=>!!row(await list(),'QA Catalog'),'save catalog');
 const p=row(await list(),'QA Catalog');assert.deepEqual(p.models,['manual-existing','workbuddy-DeepSeek-1024-free','qwen3.5','test-fail']);
 assert.equal(calls.length,0);
 // Select exactly two models; no paid/real call until explicit confirmation.
 await clickSelector('.np-model-row input[aria-label="选择用于测试 workbuddy-DeepSeek-1024-free"]');
 await clickSelector('.np-model-row input[aria-label="选择用于测试 test-fail"]');
 await click('provider-test-selected');assert.equal(calls.length,0);
 await screenshot('confirm-selected');await click('provider-confirm');
 await waitFor(async()=>{const p0=row(await list(),'QA Catalog');return p0.modelVerification?.['workbuddy-DeepSeek-1024-free']==='verified'&&p0.modelVerification?.['test-fail']==='failed'},'selected tests');
 assert(!calls.some(c=>c.model==='qwen3.5'||c.model==='manual-existing'));
 await screenshot('selected-results');
 // Catalog GET uses same saved key; changing key triggers only user-requested GET, no inference.
 await click('provider-catalog-load');await waitFor(async()=>await catalogCount()===1,'saved key catalog');
 assert.equal(catalogCalls.at(-1).auth,'Bearer fake-alpha-key');
 await click('provider-key-edit');await input('provider-key','catalog-fail');await click('provider-catalog-load');await waitFor(()=>evaluate('document.querySelector("[data-testid=provider-notice]")?.innerText.includes("401")'),'error');
 assert.equal(row(await list(),'QA Catalog').models.length,4);assert.equal(await evaluate('document.querySelectorAll(".np-model-row").length'),4);
 await input('provider-key','catalog-slow');await click('provider-catalog-load');await click('provider-catalog-cancel');await sleep(500);assert.equal(await evaluate('!!document.querySelector("[data-testid=provider-catalog]")'),false);
 assert.equal(row(await list(),'QA Catalog').models.length,4);
 await input('provider-key','');await click('provider-back');await click('provider-confirm');
 // Capture actual narrow, light detail and on-demand directory; no persisted secrets leak.
 await showSettings('light',910,740);await click('provider-open-'+p.id);
 await click('provider-catalog-load');await waitFor(async()=>await catalogCount()===1,'narrow catalog');
 const geometry=await evaluate('(()=>{const c=document.querySelector(".np-catalog"),d=document.querySelector(".np-detail");const r=x=>({l:x.getBoundingClientRect().left,r:x.getBoundingClientRect().right});return {catalog:r(c),detail:r(d),width:innerWidth,body:document.documentElement.scrollWidth}})()');assert(geometry.catalog.l>=geometry.detail.l&&geometry.catalog.r<=geometry.detail.r+1&&geometry.body<=geometry.width);
 await screenshot('catalog-narrow-light');
 const summary={protocols,makurapiTemplateNoCalls:true,explicitCatalogCalls:catalogCalls.length,selectedTestsOnly:calls.map(c=>c.model),modelsSaved:p.models,noUnexpectedRequests:true,catalogFailurePreservesModels:true,cancelled:true,geometry};
 fs.writeFileSync(path.join(out,'qa-summary.json'),JSON.stringify(summary,null,2));console.log('PASS REAL ELECTRON CATALOG UI',JSON.stringify(summary));
}catch(e){console.error(e.stack);try{await screenshot('failure');console.error(await evaluate('document.body.innerText'))}catch{};process.exitCode=1}
finally{await stop();mock.closeAllConnections();mock.close();log.end();}
