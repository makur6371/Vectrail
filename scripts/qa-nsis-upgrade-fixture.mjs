// Actual installed EXEs only. All fixture content is synthetic, no external model.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import {spawn,spawnSync,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import assert from 'node:assert/strict';
const exec=promisify(execFile),[phase,exeArg,profileArg,qaArg]=process.argv.slice(2);
const phases=['legacy-seed','seed-v20-clean','verify-upgraded','seed-v20-dpapi','verify-default-uninstall-preservation','verify-reinstalled'];
assert(process.platform==='win32'&&process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.RUNNER_OS==='Windows'&&process.env.GITHUB_REF==='refs/heads/qa/v20-new-home-review-20261231'&&process.env.VECTRAIL_NSIS_QA==='1','Hosted, dedicated NSIS QA only');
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
 add('AgentSessions/durable-v1/migration-complete.json');add('AgentSessions/durable-v1/index.json');
 const pages=fs.readdirSync(path.join(root,'pages')).filter(x=>/^session-page-[0-9a-f]{64}\.json$/.test(x));assert(pages.length>0,'No durable native session page');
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
   const result=spawnSync(process.execPath,[bridge],{env:bridgeEnv,encoding:'utf8',windowsHide:true,timeout:30000,input:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{}})+'\n'});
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
  await fn({call,rpc,snapshot,evaluate,preview});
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
 try{await fn(()=>calls);assert(calls>0&&authorized===calls&&!unexpected,'Real loopback model authentication was not verified');console.log('PASS synthetic loopback model Authorization matched (value not logged)')}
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
async function run(){
 if(phase==='seed-v20-clean'){
  assert(state.fresh&&!fs.existsSync(settingsPath)&&!fs.existsSync(templatePath)&&!fs.existsSync(state.project),'Fresh profile fixture must not be preseeded');
  fs.mkdirSync(path.dirname(state.project),{recursive:true});
  await exec('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:rate=30:duration=3','-f','lavfi','-i','sine=frequency=440:duration=3','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',state.media],{timeout:30000});
  await app(false,async c=>{
   const {call,rpc,snapshot,preview}=c;await call('setAutoSave',false);await call('setMagicAnimated',false);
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
  await app(false,async c=>{await checkLegacy(c);await c.preview()});projectPreserved();console.log('PASS actual 2.0 upgrade preserves original project/media bytes and legacy semantics')
 }else if(phase==='seed-v20-dpapi'){
  await withMock(async()=>app(false,async c=>{
   await checkLegacy(c);const {call}=c,draft={name:'QA Native DPAPI',baseUrl:'http://127.0.0.1:'+state.mockPort+'/v1',apiKey:state.key,protocol:'openai-chat',models:[modernModel],authKind:'api-key',source:'manual',enabled:true};
   const p=await call('saveProvider',draft);assert(p.id&&p.credentialStatus==='configured'&&!JSON.stringify(p).includes(state.key),'Real Windows secure storage required; session-only not acceptance');
   state.providerId=p.id;const directory=await call('selectProvider',p.id,modernModel);assert(directory.secureStorageAvailable===true&&directory.selected?.providerId===p.id&&!JSON.stringify(directory).includes(state.key),'Provider key exposed or secure storage missing');
   const prompt='Synthetic actual native DPAPI history marker';const session=await call('agentSendTurn',{provider:'cloud',model:'vp:'+encodeURIComponent(p.id)+':'+encodeURIComponent(modernModel),prompt,selectedClipIds:[],reviewBeforeCommit:true});
   assert(session.status==='idle'&&session.items.some(i=>i.kind==='user'&&i.text===prompt)&&session.items.some(i=>i.kind==='assistant'&&i.text.includes('Synthetic NSIS local session ready.')),'Actual native session absent');
   state.sessionId=session.id;assert((await call('saveUserTemplate',{id:modernTemplate,name:'2.0 fixture',prompt:'Synthetic 2.0 style'})).some(t=>t.id===modernTemplate));await call('setPluginEnabled','rembg-matting',false);
  }));
  const raw=fs.readFileSync(settingsPath,'utf8'),p=JSON.parse(raw).providerDirectory.profiles.find(x=>x.id===state.providerId);assert(p?.encrypted&&typeof p.encrypted==='string'&&!raw.includes(state.key),'New DPAPI credential not encrypted in persisted settings');
  state.durable=snapshotDurable();projectPreserved();saveState();console.log('PASS actual Windows DPAPI ciphertext, full native session page and durable files recorded (no raw key output)');
 }else if(phase==='verify-default-uninstall-preservation'){
  assert(!fs.existsSync(exe),'Actual installed executable still present');projectPreserved();checkDurable();assertAdmissionEmpty();console.log('PASS actual default uninstall leaves project, media and durable profile byte-for-byte intact')
 }else if(phase==='verify-reinstalled'){
  projectPreserved();checkDurable();await withMock(async modelCount=>app(false,async c=>{
   await checkLegacy(c);const {call,rpc,snapshot,preview}=c;
   const metadata=await call('listProviders');assert(metadata.profiles.find(x=>x.id===state.providerId)?.credentialStatus==='locked'&&metadata.secureStorageStatus==='unknown','Restart must not read DPAPI eagerly');const directory=await call('unlockProvider',state.providerId),p=directory.profiles.find(x=>x.id===state.providerId);assert(p?.credentialStatus==='configured'&&directory.secureStorageAvailable===true&&directory.selected?.providerId===state.providerId&&!JSON.stringify(directory).includes(state.key),'Reinstalled DPAPI account missing or exposed');
   const old=await call('agentGetSession',state.sessionId);assert(old?.items.some(i=>i.kind==='user'&&i.text==='Synthetic actual native DPAPI history marker'),'Reinstalled native conversation missing');
   const replay=await call('agentSendTurn',{provider:'cloud',sessionId:state.sessionId,model:'vp:'+encodeURIComponent(state.providerId)+':'+encodeURIComponent(modernModel),prompt:'Read-only reinstall credential proof',selectedClipIds:[],reviewBeforeCommit:true});
   assert(replay.status==='idle'&&replay.items.some(i=>i.kind==='user'&&i.text==='Read-only reinstall credential proof')&&replay.id===state.sessionId,'Reinstalled native session continuation failed');
   assert((await call('listUserTemplates')).some(t=>t.id===modernTemplate),'2.0 template lost');await preview();
   const before=(await snapshot()).project.clips.length;await rpc('add_title',{text:'REINSTALLED QA',start:.2,duration:1,track:'V3',size:40});assert.equal((await snapshot()).project.clips.length,before+1);
   await call('undo');assert.equal((await snapshot()).project.clips.length,before);await call('redo');assert.equal((await snapshot()).project.clips.length,before+1);
   await rpc('export',{name:'NSIS-reinstalled-render',wait:true,format:'video',height:180,codec:'h264',quality:'web',include_audio:true});
   const output=path.join(path.dirname(state.project),'NSIS-reinstalled-render.mp4');assert(fs.existsSync(output),'Actual export missing');const probe=JSON.parse((await exec('ffprobe',['-v','error','-show_format','-show_streams','-of','json',output],{timeout:20000})).stdout);
   assert(probe.streams.some(s=>s.codec_type==='video'&&s.codec_name==='h264')&&probe.streams.some(s=>s.codec_type==='audio')&&Number(probe.format.duration)>=2.9,'Actual reinstalled export invalid');
   await rpc('save_project');console.log('PASS actual reinstalled model session, preview, edit, undo, redo, verified video/audio export and save')
   const {evaluate}=c;
   if(!await evaluate('!!document.querySelector("[data-testid=workspace-home]")')){
     await until(async()=>evaluate('(()=>{const b=document.querySelector("[data-testid=btn-mode-home]");if(!b)return false;b.click();return true})()'),15000,'Installed return to supervisor unavailable');
   }
   await until(async()=>evaluate('!!document.querySelector("[data-testid=workspace-home]")&&!!document.querySelector("[data-testid=home-task-input]")&&!!document.querySelector("[data-testid=home-nav-home]")'),30000,'Installed new supervisor homepage unavailable');
   assert(await evaluate('!document.querySelector("[data-testid=workbench-new-chat]")&&!document.querySelector("[data-testid=workbench-project]")'),'New compact supervisor controls not loaded');
   assert(await evaluate('document.querySelector("[data-testid=workbench-model]")?.tagName==="BUTTON"&&!document.querySelector("[data-testid=workbench-model-menu]")&&!document.querySelector("[data-testid=workbench-mode]")'),'Custom picker/closed scope controls unavailable');
   await until(async()=>evaluate('(()=>{const b=document.querySelector("[data-testid=workbench-model]");if(!b||b.disabled)return false;b.click();return true})()'),15000,'Native picker unavailable');
   await until(async()=>evaluate('!!document.querySelector("[data-testid=workbench-model-menu] [role=option]")'),15000,'Native provider option unavailable');
   const expectedModel='vp:'+encodeURIComponent(state.providerId)+':'+encodeURIComponent(modernModel);
   assert(await evaluate('Array.from(document.querySelectorAll("[data-model-option]")).some(x=>x.dataset.modelOption==='+JSON.stringify(expectedModel)+')'),'Reinstalled configured model missing from new picker');
   assert(await evaluate('(()=>{const b=Array.from(document.querySelectorAll("[data-model-option]")).find(x=>x.dataset.modelOption===' + JSON.stringify(expectedModel) + ');if(!b||b.disabled)return false;b.click();return true})()'));
   await evaluate('document.querySelector("[data-testid=workbench-actions]").click();true');
   await until(async()=>evaluate('document.querySelector("[data-testid=workbench-mode]")?.value==="auto"'),15000,'Default Auto mode unavailable');
   await evaluate('document.querySelector("[data-testid=workbench-actions]").click();true');
   console.log('PASS actual installed new supervisor homepage, Auto default, configured provider picker and compact composer on native default profile');
   const uiClick=async id=>{await until(async()=>evaluate('(()=>{const b=document.querySelector('+JSON.stringify('[data-testid='+id+']')+');if(!b||b.disabled)return false;b.click();return true})()'),15000,'Native UI click '+id);await wait(200);};
   const sendText=async text=>{
      assert(await evaluate('(()=>{const e=document.querySelector("[data-testid=home-task-input]");if(!e)return false;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,'+JSON.stringify(text)+');e.dispatchEvent(new Event("input",{bubbles:true}));return true})()'));
      await uiClick('btn-home-start-agent');
   };
   await until(()=>evaluate('!!document.querySelector("[data-testid=home-role-avatar] [data-testid=mascot-status] img")?.naturalWidth'),15000,'Actual decoded installed supervisor role avatar');
   const countBefore=modelCount(),projectsBefore=await call('listProjectWorkspaces'),savedBeforeAuto=hash(state.project);
   const noticeIds=()=>evaluate('Array.from(document.querySelectorAll("[data-testid=home-host-notice]")).map(x=>x.dataset.noticeId)');
   const beforeNotices=await noticeIds();
   await sendText('Describe a safe read-only planning approach. Do not create or change anything.');
   await until(()=>evaluate('document.querySelector("[data-testid=workbench-conversation]")?.textContent.includes("Synthetic NSIS local session ready.")&&!document.querySelector("[data-testid=home-reply-pending]")'),60000,'Actual installed Home Auto read-only reply');
   assert.equal(modelCount(),countBefore+1,'Home Auto ordinary turn should make exactly one local inference');
   assert.deepEqual((await call('listProjectWorkspaces')).map(r=>[r.workspaceId,r.filePath,r.title]).sort(),projectsBefore.map(r=>[r.workspaceId,r.filePath,r.title]).sort(),'Read-only Home conversation modified workspace identity');assert.equal(hash(state.project),savedBeforeAuto,'Read-only Home changed saved project bytes');
   await until(async()=>{const rows=await noticeIds();return rows.length>beforeNotices.length&&new Set(rows).size===rows.length},15000,'Actual independent host notification');
   assert(await evaluate('!!document.querySelector("[data-testid=home-process-notices] [data-testid=home-host-notice][data-kind=received]")&&!document.querySelector("[data-testid=workbench-conversation] [data-kind=received]")&&!document.querySelector("[data-testid=home-reply-pending]")'),'True received host receipt remains in Activity without a stale chat bubble');
   const directCount=modelCount(),name='Native Review Empty '+crypto.randomUUID().slice(0,8);
   const context=await call('getProjectWorkspaceContext'),relative=path.relative(process.env.USERPROFILE,context.defaultParent);
   assert(relative&&!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative),'Refusing fixture create outside hosted runner profile');
   await sendText('Create a new empty project named '+name);
   let direct;await until(async()=>{const refs=await call('listProjectWorkspaces');direct=refs.find(x=>x.title===name);return !!direct?.filePath},30000,'Real installed direct project creation');
   const loc=path.relative(context.defaultParent,direct.filePath);assert(loc&&!loc.startsWith('..'+path.sep)&&loc!=='..'&&!path.isAbsolute(loc));
   const bytes=fs.readFileSync(direct.filePath),empty=JSON.parse(bytes.toString());assert.deepEqual(empty.clips,[]);assert.deepEqual(empty.assets,[]);
   await until(()=>evaluate('document.querySelector("[data-testid=workbench-conversation]")?.textContent.includes("No model was called.")&&!document.querySelector("[data-testid=home-reply-pending]")'),15000,'Real saved direct creation receipt');
   assert.equal(modelCount(),directCount);assert.equal((await call('listProjectWorkspaces')).length,projectsBefore.length+1);
   await sendText('Create a new empty project named '+name);
   await until(()=>evaluate('document.querySelector("[data-testid=workbench-conversation]")?.textContent.includes("Could not confirm creation of the empty project:")&&!document.querySelector("[data-testid=home-reply-pending]")'),15000,'Real installed duplicate refuses');
   assert.equal(modelCount(),directCount);assert.equal((await call('listProjectWorkspaces')).length,projectsBefore.length+1);assert.deepEqual(fs.readFileSync(direct.filePath),bytes);
   const setField=async(id,value)=>assert(await evaluate('(()=>{const e=document.querySelector('+JSON.stringify('[data-testid='+id+']')+');if(!e||e.disabled)return false;Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),"value").set.call(e,'+JSON.stringify(value)+');e.dispatchEvent(new Event(e.tagName==="SELECT"?"change":"input",{bubbles:true}));return true})()'));
   const beforeDraft=modelCount();
   await uiClick('workbench-actions');await setField('workbench-mode','handoff');
   await until(()=>evaluate('!!document.querySelector("[data-testid=workbench-project]")'),15000,'Installed real manual handoff scope');
   await setField('workbench-project',direct.workspaceId);await setField('home-task-input','Synthetic explicit manual project edit preparation');
   await until(()=>evaluate('!document.querySelector("[data-testid=btn-home-start-agent]").disabled'),15000,'Actual selected manual project ready');
   assert.equal(modelCount(),beforeDraft,'Manual scope selection alone must not request a model');
   await uiClick('workbench-actions');await setField('home-task-input','');
   await until(()=>evaluate('!document.querySelector("[data-testid=workbench-project]")'),15000,'Manual scope closes');
   const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP47yUDAAOxAWaGCzHaAAAAAElFTkSuQmCC','base64');
   const attachmentContext=await call('composerAttachmentContext','home',expectedModel);assert.equal(attachmentContext.imageSendReady,false,'No verified vision capability in minimal synthetic profile');
   await until(()=>evaluate('!document.querySelector("[data-testid=home-attachment]").disabled'),15000,'Actual installed attachment composer');
   const paste=async(name,mime,bytes)=>assert(await evaluate('(()=>{const e=document.querySelector("[data-testid=home-task-input]");if(!e)return false;const b=Uint8Array.from(atob('+JSON.stringify(bytes.toString('base64'))+'),c=>c.charCodeAt(0));const dt=new DataTransfer();dt.items.add(new File([b],'+JSON.stringify(name)+',{type:'+JSON.stringify(mime)+'}));e.dispatchEvent(new ClipboardEvent("paste",{clipboardData:dt,bubbles:true,cancelable:true}));return true})()'));
   await paste('fixture-pixel.png','image/png',png);
   await until(()=>evaluate('document.querySelectorAll("[data-testid=home-attachment-item]").length===1&&document.querySelector("[data-testid=home-attachment-item] img")?.naturalWidth===1'),20000,'Actual local attachment thumbnail decode');
   await setField('home-task-input','Never submit this synthetic image');
   assert.equal(attachmentContext.creativeIntakeReady,true,'Auto local project intake must not be confused with vision capability');
   assert.match(attachmentContext.scopeKey,/^[a-f0-9]{64}$/);const inboxScope=path.join(profile,'ComposerInbox',attachmentContext.scopeKey);const items=fs.readdirSync(inboxScope);assert.equal(items.length,1);
   const staged=()=>{assert.deepEqual(fs.readFileSync(path.join(inboxScope,items[0],'data.bin')),png);assert(!fs.existsSync(path.join(inboxScope,items[0],'claimed')));};
   staged();const beforeImageWorkspaces=(await call('listProjectWorkspaces')).map(r=>[r.workspaceId,r.filePath,r.title]).sort(),beforeImageProject=hash(state.project);
   // Explicit discussion is direct model delivery: text-only runtime must block the image.
   await uiClick('workbench-actions');await setField('workbench-mode','discuss');
   await until(()=>evaluate('document.querySelector("[data-testid=btn-home-start-agent]").disabled'),15000,'Minimal unverified model must block direct image discussion');
   const canonical=(await call('workbenchListSessions'))[0];assert(canonical?.id);
   await assert.rejects(call('workbenchSend',{sessionId:canonical.id,mode:'discuss',modelSelection:expectedModel,prompt:'Never submit this synthetic image',composerAttachments:{scopeKey:attachmentContext.scopeKey,ids:[items[0]]}}),'Trusted main handler must also refuse non-text direct model delivery');
   assert.equal(modelCount(),beforeDraft,'Direct image send refusal must make zero requests');staged();
   // Auto is deliberately different: it may accept local project inputs, but
   // an ambiguous/negative user prompt must clarify, keep raw bytes and make
   // zero requests/changes rather than upload or silently create a project.
   await uiClick('workbench-actions');
   await until(()=>evaluate('!document.querySelector("[data-testid=btn-home-start-agent]").disabled&&/not automatically uploaded|不自动上传/.test(document.querySelector("[data-testid=home-attachment-status]")?.textContent||"")'),15000,'Auto local-only intake affordance');
   await uiClick('btn-home-start-agent');
   await until(()=>evaluate('document.querySelector("[data-testid=home-turn-notification]")?.textContent.includes("附件已留在本机")&&!document.querySelector("[data-testid=home-reply-pending]")'),15000,'Auto ambiguous input clarified without upload');
   assert(await evaluate('document.querySelector("[data-testid=home-task-input]")?.value==="Never submit this synthetic image"&&document.querySelectorAll("[data-testid=home-attachment-item]").length===1'),'Clarification must retain prompt and attachment');
   staged();assert.equal(modelCount(),beforeDraft,'Auto clarification must make zero model requests');
   assert.deepEqual((await call('listProjectWorkspaces')).map(r=>[r.workspaceId,r.filePath,r.title]).sort(),beforeImageWorkspaces,'Ambiguous intake cannot create/rename a workspace');assert.equal(hash(state.project),beforeImageProject,'Ambiguous intake cannot change saved project');
   await uiClick('home-attachment-remove');await until(()=>evaluate('!document.querySelector("[data-testid=home-attachment-item]")'),15000,'Local image removed');
   await setField('home-task-input','');assert.equal(modelCount(),beforeDraft,'Attachment staging/removal must make zero requests');
   await uiClick('home-nav-settings');await uiClick('settings-nav-providers');await until(()=>evaluate('!!document.querySelector("[data-testid=public-web-settings]")'),15000,'Real public search settings installed');
   const search=await call('getPublicSearchConfig');assert.equal(search.enabled,false);assert.equal(search.configured,false);assert(await evaluate('document.querySelector("[data-testid=public-search-key]")?.value===""'));assert.equal(modelCount(),beforeDraft);
   console.log('PASS actual manual project scope selection without a model call, genuine local image bytes/thumbnail/direct vision send refused/Auto clarification retained bytes/no egress/removal, public search disabled and empty key setting; no external HTTP');
   await until(()=>evaluate('!!document.querySelector("[data-testid=media-capability-settings]")'),15000,'Real installed media capability settings');
   assert.deepEqual(await call('listMediaCapabilities'),[],'No unrequested media capabilities');
   await uiClick('media-capability-add');
   await until(()=>evaluate('document.querySelector("[data-testid=media-capability-save]")?.disabled===true'),15000,'Media generation configuration requires explicit model');
   await until(()=>evaluate('Array.from(document.querySelector("[data-testid=media-capability-model]").options).some(o=>o.value==='+JSON.stringify(expectedModel)+')'),15000,'Actual configured synthetic provider in media picker');
   await setField('media-capability-model',expectedModel);await setField('media-capability-sizes','32x24');
   await uiClick('media-capability-save');
   let configured;await until(async()=>{configured=await call('listMediaCapabilities');return configured.length===1},15000,'Actual saved media capability');
   assert.equal(configured[0].verification,'configured');assert.equal(configured[0].binding.providerId,state.providerId);assert.deepEqual(configured[0].sizes,['32x24']);assert.equal(configured[0].operation,'image.generate');assert.equal(modelCount(),beforeDraft,'Configuring a capability must not send an inference request');
   await call('removeMediaCapability',configured[0].id);assert.deepEqual(await call('listMediaCapabilities'),[]);assert.equal(modelCount(),beforeDraft,'Removing a capability must not send an inference request');
   console.log('PASS actual installed media capability picker, explicit configuration and removal, no inference or paid media request');
   await until(()=>evaluate('!!document.querySelector("[data-testid=full-pi-runtime-settings]")'),15000,'Actual installed optional full runtime settings');
   const fullRuntime=await call('getFullPiRuntimeStatus');assert.equal(fullRuntime.selected,'minimal');assert.equal(fullRuntime.downloadAllowed,false);assert.equal(fullRuntime.activationAllowed,false);assert.equal(fullRuntime.canDownload,false);assert.equal(fullRuntime.canActivate,false);assert.equal(modelCount(),beforeDraft);
   console.log('PASS actual installed optional full runtime remains unapproved; lightweight default, no automatic installation');
   await uiClick('settings-nav-general');await uiClick('settings-theme-light');
   await until(()=>evaluate('getComputedStyle(document.documentElement).colorScheme==="light"'),15000,'Actual installed light theme');
   await uiClick('settings-theme-dark');await until(()=>evaluate('getComputedStyle(document.documentElement).colorScheme==="dark"'),15000,'Actual installed dark theme');
   assert(await evaluate('!!document.querySelector("[data-testid=settings-theme-light]")&&!!document.querySelector("[data-testid=settings-theme-dark]")'),'Two theme choices absent');
   console.log('PASS actual installed Home role art, Auto read-only localhost reply and received notice, local direct create and duplicate safeguards with zero model calls, real dual themes');

  }));
  sameFile(state.media,state.mediaHash,'Original media');console.log(state.fresh?'PASS Windows default AppData actual fresh 2.0→uninstall→reinstall including DPAPI and real project (legacy upgrade not tested)':'PASS Windows default AppData actual 1.3.2→2.0→uninstall→reinstall including DPAPI and real project');
 }
}
try{await run()}catch(error){console.error('NSIS fixture failed:',error instanceof Error?error.message.replaceAll(state.key,'[fixture]').replaceAll(state.legacyKey,'[fixture]').replaceAll(state.legacyAsrKey,'[fixture]'):'Unknown fixture failure');process.exitCode=1}
