// Actual installed EXEs only. All fixture content is synthetic, no external model.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import {spawn,spawnSync,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const exec=promisify(execFile),[phase,exeArg,profileArg,qaArg]=process.argv.slice(2);
const phases=['legacy-seed','seed-v20-clean','verify-upgraded','seed-v20-dpapi','verify-default-uninstall-preservation','verify-reinstalled'];
assert(process.platform==='win32'&&process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.RUNNER_OS==='Windows'&&process.env.GITHUB_REF==='refs/heads/qa/v20-external-only-r20-20270102'&&process.env.VECTRAIL_NSIS_QA==='1','Hosted, dedicated NSIS QA only');
assert(phases.includes(phase));assert(!process.env.VECTRAIL_CACHE_DIR&&!process.env.EDITROOM_CACHE_DIR,'No cache override for native preservation');
const qa=path.resolve(qaArg),profile=path.resolve(profileArg),exe=path.resolve(exeArg),receipt=path.join(qa,'synthetic-fixture.json');
const samePath=(a,b)=>path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase();
assert(samePath(profile,path.join(process.env.APPDATA,'Vectrail')),'Must use actual default AppData profile');
const qaRel=path.relative(path.resolve(process.env.RUNNER_TEMP),qa);
assert(/^VectrailNsisQA-[a-f0-9]{32}$/i.test(qaRel)&&samePath(exe,path.join(qa,'install','Vectrail.exe')),'Unexpected owned QA path');
assert(samePath(fs.realpathSync(qa),qa),'QA path must not be a link');
const admission=path.join(profile,'.vectrail-writer-admission-v1'),legacyPrompt='Legacy actual saved Magic history marker',legacyTitle='LEGACY INSTALL QA',legacyTemplate='nsis-legacy-template',modernTemplate='nsis-v20-template',legacyModel='legacy-local-fixture',modernModel='nsis-local-fixture'; // all keys below are fake
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const state=phase==='legacy-seed'||phase==='seed-v20-clean'?{fresh:phase==='seed-v20-clean',legacyKey:'FAKE-LEGACY-'+crypto.randomUUID(),legacyAsrKey:'FAKE-ASR-'+crypto.randomUUID(),key:'FAKE-DPAPI-'+crypto.randomUUID(),mockPort:49173,project:path.join(qa,'project',phase==='seed-v20-clean'?'fresh.vectrail':'legacy.vectrail'),media:path.join(qa,'project','source.mp4')}:read(receipt);
const settingsPath=path.join(profile,'Config/settings.json'),templatePath=path.join(profile,'Templates/user-templates.json'),shortcutsPath=path.join(profile,'Config/shortcuts.json');
function saveState(){fs.writeFileSync(receipt,JSON.stringify(state),{mode:0o600})}
function sameFile(file,expected,label){assert(fs.existsSync(file),label+' missing');assert(hash(file)===expected,label+' bytes changed')}
function projectPreserved(){sameFile(state.project,state.legacyProjectHash,'Original project');sameFile(state.media,state.mediaHash,'Original media')}
function snapshotDurable(){
 const result={};
 const add=(rel)=>{const file=path.join(profile,rel);assert(fs.existsSync(file),'Required durable file missing');const st=fs.lstatSync(file);assert(st.isFile()&&!st.isSymbolicLink());result[rel.split(path.sep).join('/')]=hash(file)};
 add('Config/settings.json');add('Config/shortcuts.json');add('Templates/user-templates.json');
 const prefs=path.join(profile,'Config','ui-preferences.json');if(fs.existsSync(prefs))add('Config/ui-preferences.json');
 const root=path.join(profile,'AgentSessions','durable-v1');assert(fs.existsSync(root),'Native session archive absent');
 if(state.fresh){add('ExternalAgentRuntime/opencode-2.7.0-win32-x64-00e438daf7c5/receipt.json');add('ExternalAgentRuntime/opencode-2.7.0-win32-x64-00e438daf7c5/content/package/bin/opencode.exe');}
 add('AgentSessions/durable-v1/migration-complete.json');add('AgentSessions/durable-v1/index.json');
 const pages=fs.readdirSync(path.join(root,'pages')).filter(x=>/^session-page-[0-9a-f]{64}\.json$/.test(x));assert(pages.length>0,'No durable explicitly created empty native session page');
 for(const n of pages)add('AgentSessions/durable-v1/pages/'+n);
 return result;
}
function checkDurable(){for(const [name,sha]of Object.entries(state.durable??{}))sameFile(path.join(profile,name),sha,'Preserved '+name);assert(Object.keys(state.durable??{}).length>=6)}
function assertAdmissionEmpty(){if(fs.existsSync(admission)){assert.deepEqual(fs.readdirSync(admission),[],'Admission record must naturally clear')};assert(!fs.existsSync(state.project+'.lock'),'Saved project lock still present')}
const alive=pid=>{try{process.kill(pid,0);return true}catch(e){if(e.code==='ESRCH')return false;throw e}};
async function until(fn,ms,label){const deadline=Date.now()+ms;while(Date.now()<deadline){if(await fn())return;await wait(150)}throw Error(label)}
async function app(isLegacy,fn){
 assert(fs.existsSync(exe)&&samePath(fs.realpathSync(exe),exe));assertAdmissionEmpty();
 const env={...process.env,VECTRAIL_CDP_PORT:'47786',VECTRAIL_MCP_PORT:'47920',VECTRAIL_SKIP_CLOSE_PROMPT:'1',VECTRAIL_DISABLE_A11Y:'1'};
 assert(!env.VECTRAIL_CACHE_DIR&&!env.EDITROOM_CACHE_DIR);
 let ws,child,closed=false,exited=false,exitCode,signal,spawnError;
 // Installed app itself; no portable launcher, no executable redirection, no isolated userdata.
 child=spawn(exe,[...(isLegacy?[]:[state.project])],{env,stdio:['ignore','ignore','ignore'],windowsHide:false});
 child.on('exit',(code,sig)=>{exited=true;exitCode=code;signal=sig});child.on('error',e=>{spawnError=e});
 try{
  let targets;
  await until(async()=>{if(exited||spawnError)throw Error('Installed app failed before CDP');try{targets=await(await fetch('http://127.0.0.1:47786/json/list',{signal:AbortSignal.timeout(900)})).json();return targets.some(x=>x.type==='page'&&x.webSocketDebuggerUrl)}catch{return false}},75000,'Actual renderer unavailable');
  ws=new WebSocket(targets.find(x=>x.type==='page'&&x.webSocketDebuggerUrl).webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
  let id=0;const pending=new Map();
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error('CDP command failed')):p.resolve(m.result)}};
  function send(method,params={}){return new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});ws.send(JSON.stringify({id:n,method,params}));setTimeout(()=>{if(pending.delete(n))reject(Error('CDP timed out: '+method))},90000).unref()})}
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error('Installed app renderer operation failed');return r.result.value};
  await until(async()=>{try{return await evaluate('!!window.vectrail&&!!document.body&&document.body.children.length>0')}catch{return false}},30000,'Actual preload missing');
  if(!isLegacy){
   const page=await evaluate('({bridge:!!window.vectrail,requireType:typeof require,processType:typeof process})');
   assert.deepEqual(page,{bridge:true,requireType:'undefined',processType:'undefined'},'Actual installed renderer must not expose Node integration');
   console.log('PASS actual installed isolated renderer page (preload bridge only); source sandbox proof independent');
   if(process.env.VECTRAIL_FINAL_MATRIX==='1'){
    const root=path.dirname(exe);
    const listed=await exec('pwsh.exe',['-NoProfile','-NonInteractive','-File',path.resolve('scripts/qa-win-owned-renderer-sandbox.ps1'),'-MainPid',String(child.pid),'-ExpectedExe',exe],{windowsHide:true,timeout:30000,maxBuffer:65536});
    const tokenProof=JSON.parse(listed.stdout.trim());assert.equal(tokenProof.mainPid,child.pid);assert.equal(tokenProof.unsafeFlags,false);assert(tokenProof.renderers.length>0&&tokenProof.renderers.every(r=>r.integrityRid<8192&&(r.restricted||r.appContainer)));
    console.log('PASS actual installed native renderer Windows token isolation',JSON.stringify(tokenProof));
   }
  }
  const call=(name,...args)=>evaluate('window.vectrail['+JSON.stringify(name)+'](...'+JSON.stringify(args)+')');
  let rpcId=0;
  const rpc=async(name,args={})=>{const res=await fetch('http://127.0.0.1:47920/mcp',{method:'POST',headers:{'content-type':'application/json','x-vectrail-client':'NSIS Synthetic QA'},body:JSON.stringify({jsonrpc:'2.0',id:++rpcId,method:'tools/call',params:{name,arguments:args}}),signal:AbortSignal.timeout(90000)});assert(res.ok,'Actual MCP HTTP failed');const v=await res.json();assert(!v.error&&!v.result?.isError,'Actual MCP tool failed: '+name);return v.result?.content??[]};
  // Wait for actual main server; never assert based only on a listening port.
  await until(async()=>{try{const res=await fetch('http://127.0.0.1:47920/mcp',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:0,method:'tools/list',params:{}}),signal:AbortSignal.timeout(900)});const v=await res.json();return v.result?.tools?.some(t=>t.name==='get_project')}catch{return false}},30000,'Actual MCP service unavailable');
  if(!isLegacy){
   const bridge=path.join(profile,'Runtime','vectrail-mcp-bridge.js');
   const sidecar=JSON.parse(fs.readFileSync(path.join(profile,'Runtime','mcp-port.json'),'utf8'));
   assert.equal(sidecar.port,47920);assert.match(sidecar.runtimeId,/^[0-9a-f]{32}$/);
   assert(fs.lstatSync(bridge).isFile()&&!fs.lstatSync(bridge).isSymbolicLink());
   const bridgeEnv={...env,VECTRAIL_MCP_CLIENT:'NSIS Synthetic copied bridge QA'};
   delete bridgeEnv.VECTRAIL_MCP_DRAFT_CAPABILITY_FILE;
   const result=spawnSync(exe,[bridge],{env:{...bridgeEnv,ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',windowsHide:true,timeout:30000,input:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{}})+'\n'});
   assert.equal(result.status,0,result.error?.message??result.stderr);
   const reply=JSON.parse(result.stdout.trim());assert(!reply.error&&reply.result?.tools?.some(x=>x.name==='get_project'));
   console.log('PASS actual installed standalone copied bridge Node tool catalog (active-profile runtime identity)');
  }
  const snapshot=()=>call('getSnapshot');
  const preview=async()=>{
   // Existing project open is a native IPC; ensure actual timeline frame and renderer canvas.
   await call('setPlayhead',1);await wait(500);
   if(!await evaluate('!![...document.querySelectorAll("canvas")].find(c=>c.width>0&&c.height>0&&c.getBoundingClientRect().width>0)')){
    await evaluate('(()=>{const e=document.querySelector("[data-testid=btn-home-open-timeline]");if(e)e.click();return true})()');await wait(400);
    await evaluate('(()=>{const e=document.querySelector("[data-testid=btn-mode-agent]");if(e)e.click();return true})()');await wait(400);
   }
   const frame=await rpc('get_frame',{time:1});assert(frame.some(x=>{if(x.type!=='image'||typeof x.data!=='string')return false;const bytes=Buffer.from(x.data,'base64');return bytes.length>100&&((bytes[0]===0xff&&bytes[1]===0xd8)||(bytes[0]===0x89&&bytes[1]===0x50))}),'Actual decoded frame image missing');
   const shot=await send('Page.captureScreenshot',{format:'png'});assert(Buffer.from(shot.data,'base64').length>1000,'No actual renderer screenshot');
   console.log('PASS actual installed renderer and timeline frame');
  };
  await fn({call,rpc,snapshot,evaluate,preview,childPid:child.pid});
  assert(await evaluate('window.vectrail.getSnapshot().then(s=>s.isDirty===false)'), 'Fixture project must be saved before normal exit');
  const owners=fs.existsSync(admission)?fs.readdirSync(admission):[];
  let ownerPid;
  if(!isLegacy){assert.equal(owners.length,1,'Expected one actual default-root writer');const name=owners[0];assert(/^writer-[-a-f0-9]{36}\.json$/.test(name));const owner=read(path.join(admission,name));assert(owner.kind==='desktop'&&owner.pid>0&&alive(owner.pid));ownerPid=owner.pid}
  await Promise.race([evaluate('window.vectrail.closeWindow();true').catch(()=>false),wait(3000)]);
  await until(()=>exited,90000,'Installed app did not close normally');assert(exitCode===0&&signal===null,'Installed app abnormal exit');
  if(ownerPid)await until(()=>!alive(ownerPid),15000,'Desktop writer process still live');
  await until(()=>{try{assertAdmissionEmpty();return true}catch{return false}},15000,'Admission or project lock did not release');
  closed=true;console.log('PASS real normal installed app exit; actual default profile admission naturally cleared');
 }finally{try{ws?.close()}catch{};if(!closed&&!exited){try{await exec(path.join(process.env.SystemRoot,'System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:5000})}catch{/* test fails; no lock removal */}}}
}
async function withMock(fn){
 let calls=0,authorized=0,unexpected=false;
 const server=http.createServer(async(req,res)=>{try{let raw='';for await(const chunk of req){raw+=String(chunk);if(raw.length>512000){res.writeHead(413).end();return}}
   calls++;if(req.method!=='POST'||req.url!=='/v1/chat/completions'||req.headers.authorization!=='Bearer '+state.key){unexpected=true;res.writeHead(401).end();return}
   authorized++;const body=JSON.parse(raw);if(body.model!==modernModel){unexpected=true;res.writeHead(400).end();return}
   res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive'});
   const emit=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({id:'nsis-local',object:'chat.completion.chunk',created:1,model:modernModel,choices:[{index:0,delta,finish_reason}]})+'\n\n');
   emit({role:'assistant',content:'Synthetic NSIS local session ready.'});emit({},'stop');res.end('data: [DONE]\n\n')
  }catch{unexpected=true;res.writeHead(400).end()}});
 await new Promise((r,j)=>{server.once('error',j);server.listen(state.mockPort,'127.0.0.1',r)});
 try{await fn(()=>calls);assert.equal(calls,0,'Unapproved public package must never contact synthetic loopback provider');assert.equal(authorized,0);assert(!unexpected);console.log('PASS unapproved public package: zero inference; actual authenticated Full wire proof separate')}
 finally{server.closeAllConnections();await new Promise(r=>server.close(r))}
}
function oldFacts(s){assert(s.project.assets.some(a=>samePath(a.path,state.media)),'Imported original reference lost');assert(s.project.clips.some(c=>c.kind==='text'&&(c.text?.string===(state.fresh?'FRESH INSTALL QA':legacyTitle)||c.text===(state.fresh?'FRESH INSTALL QA':legacyTitle))),'Actual original title lost');if(!state.fresh)assert(s.project.magicHistory?.some(x=>x.text===legacyPrompt),'Old persisted Magic history lost')}
async function checkLegacy(c){
 const {call,evaluate,snapshot}=c;await call('openProjectPath',state.project);const s=await snapshot();oldFacts(s);
 const d=await call('listProviders');const legacy=d.profiles.find(p=>p.id==='legacy-default');
 if(!state.fresh){
  assert(await evaluate('window.vectrail.getCloudAiConfig().then(c=>c.model==="legacy-local-fixture"&&c.asrModel==="legacy-asr-model"&&c.apiKey===""&&c.apiKeyConfigured===true&&c.asrApiKeyConfigured===true)'),'Legacy settings or secret masking changed');
  assert(legacy?.models.includes(legacyModel),'Legacy account metadata migration missing');
 }else assert(!legacy?.models.includes(legacyModel),'Clean 2.0 test must not pretend that a legacy migration occurred');
 assert((await call('listUserTemplates')).some(t=>t.id===legacyTemplate),'Legacy template missing');
 assert((await call('listPlugins')).find(p=>p.id==='rembg-matting')?.enabled===false,'Legacy plugin state lost');
 assert(await call('getAutoSave')===false);assert(await call('getMagicAnimated')===false);
 assert((await call('getShortcuts')).playPause==='Ctrl+Shift+9','Legacy shortcuts lost');
 assert((await call('getRecentProjects')).some(x=>samePath(x,state.project)),'Legacy project index missing');
}

async function verifyExternalWizard(c, install=false){
 const {call,evaluate,childPid}=c;
 await until(()=>evaluate('!!document.querySelector("[data-testid=external-agent-setup]")'),30000,'External setup not presented on actual startup');
 let setup;const idle=async()=>{setup=await call('externalSetupStatus');return !setup.busy&&setup.phase!=='idle';};
 await until(idle,180000,'Actual original CLI scan did not settle');
 assert(setup.recommendations.some(r=>r.id==='opencode'&&r.automatic)&&setup.recommendations.some(r=>r.id==='qwen'&&r.automatic)&&setup.recommendations.some(r=>r.id==='codebuddy'&&!r.automatic),'Official platform install choices missing');
 const canEnter=()=>evaluate('Array.from(document.querySelectorAll("[data-testid=external-agent-setup] footer button")).some(b=>!b.disabled)');
 assert.equal(await canEnter(),false,'Unauthenticated installation must not activate');
 if(install){
  const clicked=await evaluate('(()=>{const a=Array.from(document.querySelectorAll("[data-testid=external-agent-setup] article")).find(a=>a.textContent.includes("OpenCode"));const b=Array.from(a?.querySelectorAll("button")??[]).find(b=>b.textContent.includes("Official npm registry"));if(!b||b.disabled)return false;b.click();return true})()');
  assert(clicked,'OpenCode actual download UI button unavailable');
  await until(async()=>{setup=await call('externalSetupStatus');return setup.install?.phase==='awaiting-approval'&&setup.busy},15000,'Actual native install confirmation missing');
  await exec('pwsh.exe',['-NoProfile','-NonInteractive','-File',path.resolve('scripts/qa-external-click-install.ps1'),'-AppPid',String(childPid)],{timeout:25000});
  const phases=new Set();await until(async()=>{setup=await call('externalSetupStatus');if(setup.install?.phase)phases.add(setup.install.phase);return !setup.busy;},480000,'Official verified external installer timed out');
  assert(setup.phase!=='failed',setup.error??'External install failed');assert(phases.has('downloading')&&phases.has('installed'),'Actual download/completion progress missing');
  const candidate=setup.candidates.find(c=>c.runtimeId==='opencode'&&c.version==='2.7.0');assert(candidate?.identity==='verified','Actual pinned OpenCode binary not verified after install');
  setup=await call('externalSetupSelect',candidate.candidateId,setup.revision);
  assert(!setup.busy&&setup.phase!=='ready'&&candidate.modelReadiness!=='ready','Unauthenticated installed binary must not be considered model-ready');
  await assert.rejects(call('externalSetupContinue',candidate.candidateId,setup.revision));assert.equal(await canEnter(),false);
  console.log('PASS real Windows OpenCode official archive download, unpack/validate/install states, version and readiness gate; no login or model call');
 }
 const modal=await evaluate('(()=>{const b=document.querySelector("[data-testid=external-setup-browse-only]");if(b){b.click();return true}return false})()');
 if(!modal)await evaluate('(()=>{const b=document.querySelector("[data-testid=btn-mode-agent]");if(b)b.click();return true})()');
 console.log('PASS actual external-only startup selection and blocked non-ready activation');
}

async function run(){
 if(phase==='seed-v20-clean'){
  assert(state.fresh&&!fs.existsSync(settingsPath)&&!fs.existsSync(templatePath)&&!fs.existsSync(state.project),'Fresh profile fixture must not be preseeded');
  fs.mkdirSync(path.dirname(state.project),{recursive:true});
  await exec('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:rate=30:duration=3','-f','lavfi','-i','sine=frequency=440:duration=3','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',state.media],{timeout:30000});
  await app(false,async c=>{
   await verifyExternalWizard(c,true);const {call,rpc,snapshot,preview}=c;await call('setAutoSave',false);await call('setMagicAnimated',false);
   const imported=await call('importPaths',[state.media]);const asset=imported.project.assets.find(a=>samePath(a.path,state.media));assert(asset?.id,'Clean installation failed actual media import');
   await rpc('add_clip',{asset_id:asset.id,start:0,track:'V1',duration:3});await rpc('add_title',{text:'FRESH INSTALL QA',start:.1,duration:2.5,track:'V2',size:48});
   await rpc('save_project',{path:state.project});oldFacts(await snapshot());await preview();
   assert((await call('saveUserTemplate',{id:legacyTemplate,name:'Fresh fixture',prompt:'Synthetic 2.0 editing preference',aspect:'16:9'})).some(t=>t.id===legacyTemplate));
   assert((await call('setPluginEnabled','rembg-matting',false)).find(p=>p.id==='rembg-matting')?.enabled===false);
   await call('saveShortcuts',{playPause:'Ctrl+Shift+9'});
  });
  state.legacyProjectHash=hash(state.project);state.mediaHash=hash(state.media);state.legacyTemplateHash=hash(templatePath);state.legacyShortcutsHash=hash(shortcutsPath);
  saveState();console.log('PASS actual fresh 2.0 import/edit/save/frame/template/plugin/shortcut persistence (not a 1.3.2 upgrade)');
 }else if(phase==='legacy-seed'){
  assert(!fs.existsSync(settingsPath)&&!fs.existsSync(templatePath)&&!fs.existsSync(state.project),'Legacy profile fixture must not be preseeded');
  fs.mkdirSync(path.dirname(state.project),{recursive:true});
  await exec('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:rate=30:duration=3','-f','lavfi','-i','sine=frequency=440:duration=3','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',state.media],{timeout:30000});
  await app(true,async c=>{
   const {call,rpc,snapshot,evaluate,preview}=c;await call('setAutoSave',false);await call('setMagicAnimated',false);
   const imported=await call('importPaths',[state.media]);const asset=imported.project.assets.find(a=>samePath(a.path,state.media));assert(asset?.id,'Old installation failed real media import');
   await rpc('add_clip',{asset_id:asset.id,start:0,track:'V1',duration:3});await rpc('add_title',{text:legacyTitle,start:.1,duration:2.5,track:'V2',size:48});
   // Old 1.3.2 exposes Magic project history but not AgentSessionManager. Use its
   // actual supported commit IPC, then real save; do not forge new-version sessions.json.
   await call('commitMagic',(await snapshot()).project,legacyPrompt,'local');await rpc('save_project',{path:state.project});
   const cfg={baseUrl:'http://127.0.0.1:49174/v1',apiKey:state.legacyKey,model:legacyModel,asrBaseUrl:'http://127.0.0.1:49174/v1',asrApiKey:state.legacyAsrKey,asrModel:'legacy-asr-model'};
   assert(await evaluate('window.vectrail.saveCloudAiConfig('+JSON.stringify(cfg)+').then(c=>c.model==="legacy-local-fixture"&&c.asrModel==="legacy-asr-model")'));
   assert((await call('saveUserTemplate',{id:legacyTemplate,name:'Legacy fixture',prompt:'Synthetic legacy editing preference',aspect:'16:9'})).some(t=>t.id===legacyTemplate));
   assert((await call('setPluginEnabled','rembg-matting',false)).find(p=>p.id==='rembg-matting')?.enabled===false);
   await call('saveShortcuts',{playPause:'Ctrl+Shift+9'});oldFacts(await snapshot());await preview();
  });
  state.legacyProjectHash=hash(state.project);state.mediaHash=hash(state.media);state.legacyTemplateHash=hash(templatePath);state.legacyShortcutsHash=hash(shortcutsPath);
  const cfg=read(settingsPath);assert(cfg.cloudAi.apiKey===state.legacyKey&&cfg.cloudAi.asrApiKey===state.legacyAsrKey,'Old actual settings not persisted');saveState();console.log('PASS official 1.3.2 actual native import/edit/Magic history/settings/template/plugin/shortcut persistence');
 }else if(phase==='verify-upgraded'){
  projectPreserved();sameFile(templatePath,state.legacyTemplateHash,'Legacy template');sameFile(shortcutsPath,state.legacyShortcutsHash,'Legacy shortcuts');
  await app(false,async c=>{await verifyExternalWizard(c);await checkLegacy(c);await c.preview()});projectPreserved();console.log('PASS actual 2.0 upgrade preserves original project/media bytes and legacy semantics')
 }else if(phase==='seed-v20-dpapi'){
  await withMock(async()=>app(false,async c=>{
   await checkLegacy(c);const {call}=c,draft={name:'QA Native DPAPI',baseUrl:'http://127.0.0.1:'+state.mockPort+'/v1',apiKey:state.key,protocol:'openai-chat',models:[modernModel],authKind:'api-key',source:'manual',enabled:true};
   const p=await call('saveProvider',draft);assert(p.id&&p.credentialStatus==='configured'&&!JSON.stringify(p).includes(state.key),'Real Windows secure storage required; session-only not acceptance');
   state.providerId=p.id;const directory=await call('selectProvider',p.id,modernModel);assert(directory.secureStorageAvailable===true&&directory.selected?.providerId===p.id&&!JSON.stringify(directory).includes(state.key),'Provider key exposed or secure storage missing');
   const model='vp:'+encodeURIComponent(p.id)+':'+encodeURIComponent(modernModel);
   await assert.rejects(call('agentCreateSession','cloud',model));
   await assert.rejects(call('downloadFullPiRuntime'));await assert.rejects(call('installFullPiRuntimeOffline'));
   assert.equal((await call('agentDiscoverProvider','cloud',true)).turnSupported,false);await call('agentListSessions',false);
   state.sessionId='synthetic-retired-'+crypto.randomUUID();
   assert((await call('saveUserTemplate',{id:modernTemplate,name:'2.0 fixture',prompt:'Synthetic 2.0 style'})).some(t=>t.id===modernTemplate));await call('setPluginEnabled','rembg-matting',false);
  }));
  const raw=fs.readFileSync(settingsPath,'utf8'),p=JSON.parse(raw).providerDirectory.profiles.find(x=>x.id===state.providerId);assert(p?.encrypted&&typeof p.encrypted==='string'&&!raw.includes(state.key),'New DPAPI credential not encrypted in persisted settings');
  const require=createRequire(import.meta.url),{OrdinarySessionArchive}=require('../dist-electron/main/magic/ordinarySessionArchive.js');
  assert(fs.existsSync(path.join(profile,'AgentSessions')),'Actual archive directory missing');
  const archive=new OrdinarySessionArchive(fs.realpathSync(path.join(profile,'AgentSessions')),s=>s);
  archive.save({id:state.sessionId,title:'Retired synthetic session',provider:'cloud',model:modernModel,projectKey:state.project,status:'idle',createdAt:1,updatedAt:2,items:[{id:'old-user',kind:'user',timestamp:1,text:'Retired historical fixture'}],draft:{status:'none',summary:'',changedClips:0,changedAssets:0}});
  state.durable=snapshotDurable();projectPreserved();saveState();console.log('PASS actual Windows DPAPI ciphertext, synthetic retired archive and durable files recorded; native route refused before inference');
 }else if(phase==='verify-default-uninstall-preservation'){
  assert(!fs.existsSync(exe),'Actual installed executable still present');projectPreserved();checkDurable();assertAdmissionEmpty();console.log('PASS actual default uninstall leaves project, media and durable profile byte-for-byte intact')
 }else if(phase==='verify-reinstalled'){
  projectPreserved();checkDurable();await withMock(async modelCount=>app(false,async c=>{
   await checkLegacy(c);const {call,rpc,snapshot,preview}=c;
   const metadata=await call('listProviders');assert(metadata.profiles.find(x=>x.id===state.providerId)?.credentialStatus==='locked'&&metadata.secureStorageStatus==='unknown','Restart must not read DPAPI eagerly');const directory=await call('unlockProvider',state.providerId),p=directory.profiles.find(x=>x.id===state.providerId);assert(p?.credentialStatus==='configured'&&directory.secureStorageAvailable===true&&directory.selected?.providerId===state.providerId&&!JSON.stringify(directory).includes(state.key),'Reinstalled DPAPI account missing or exposed');
   const old=await call('agentGetSession',state.sessionId);assert(old?.id===state.sessionId&&old.readOnly===true&&old.items[0].text==='Retired historical fixture','Retired archive must stay read-only');
   await assert.rejects(call('agentSendTurn',{provider:'cloud',sessionId:state.sessionId,model:'vp:'+encodeURIComponent(state.providerId)+':'+encodeURIComponent(modernModel),prompt:'Retired engine must reject before inference',selectedClipIds:[],reviewBeforeCommit:true}));
   await assert.rejects(call('agentDeleteSession',state.sessionId));assert.deepEqual((await call('agentGetSession',state.sessionId)).items,old.items);assert.equal(modelCount(),0);
   await verifyExternalWizard(c);if(state.fresh){const status=await call('externalSetupStatus');assert(status.candidates.some(x=>x.runtimeId==='opencode'&&x.version==='2.7.0'),'Actual installed external CLI not rediscovered after reinstall');}
   assert((await call('listUserTemplates')).some(t=>t.id===modernTemplate),'2.0 template lost');await preview();
   const before=(await snapshot()).project.clips.length;await rpc('add_title',{text:'REINSTALLED QA',start:.2,duration:1,track:'V3',size:40});assert.equal((await snapshot()).project.clips.length,before+1);
   await call('undo');assert.equal((await snapshot()).project.clips.length,before);await call('redo');assert.equal((await snapshot()).project.clips.length,before+1);
   await rpc('export',{name:'NSIS-reinstalled-render',wait:true,format:'video',height:180,codec:'h264',quality:'web',include_audio:true});
   const output=path.join(path.dirname(state.project),'NSIS-reinstalled-render.mp4');assert(fs.existsSync(output),'Actual export missing');const probe=JSON.parse((await exec('ffprobe',['-v','error','-show_format','-show_streams','-of','json',output],{timeout:20000})).stdout);
   assert(probe.streams.some(s=>s.codec_type==='video'&&s.codec_name==='h264')&&probe.streams.some(s=>s.codec_type==='audio')&&Number(probe.format.duration)>=2.9,'Actual reinstalled export invalid');
   await rpc('save_project');console.log('PASS actual reinstalled retired read-only archive, denied inference, preview, edit, undo, redo, verified video/audio export and save')
   console.log('PASS external-only installed app project/media/DPAPI/retired history preservation and zero inference');

  }));
  sameFile(state.media,state.mediaHash,'Original media');console.log(state.fresh?'PASS Windows default AppData actual fresh 2.0→uninstall→reinstall including DPAPI and real project (legacy upgrade not tested)':'PASS Windows default AppData actual 1.3.2→2.0→uninstall→reinstall including DPAPI and real project');
 }
}
try{await run()}catch(error){console.error('NSIS fixture failed:',error instanceof Error?error.message.replaceAll(state.key,'[fixture]').replaceAll(state.legacyKey,'[fixture]').replaceAll(state.legacyAsrKey,'[fixture]'):'Unknown fixture failure');process.exitCode=1}
