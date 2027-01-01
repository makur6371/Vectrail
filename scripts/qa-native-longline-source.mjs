import {assertQaProfileReady,cleanupFailedNativeQaApp} from './qa-native-clean-exit.mjs';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {spawn,execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readPinnedManifest,verifyExactStage} from './qa-full-pi-native-driver.mjs';
import fullBootstrap from './qa-full-source-bootstrap.cjs';
// Actual native Electron source-level longline workflow, disposable fixture only.
const hosted=(process.platform==='win32'||process.platform==='darwin'||process.platform==='linux')&&process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.GITHUB_REF==='refs/heads/qa/v20-new-home-review-20261231';
const dotLinux=process.platform==='linux'&&process.env.VECTRAIL_DOT_LINUX_QA==='1';
assert(hosted&&process.platform==='win32'&&process.arch==='x64','Full-only longline requires actual hosted Windows same-runner verified offline stage; other targets pending adaptation');
const root=fs.realpathSync(process.cwd()),out=path.join(root,'qa-cache');fs.mkdirSync(out,{recursive:true});const run=fs.mkdtempSync(path.join(fs.realpathSync(out),'workbench-gui-'));
const home=path.join(run,'home'),cache=path.join(run,'qa-cache'),documents=path.join(run,'docs');
for(const dir of [home,documents,path.join(home,'Videos'),path.join(home,'AppData','Roaming'),path.join(home,'AppData','Local'),path.join(cache,'ElectronUserData')])fs.mkdirSync(dir,{recursive:true});
const projectRoot=path.join(documents,'Vectrail Projects');
const stage=process.env.VECTRAIL_QA_OFFLINE_STAGE,targetPlan=process.env.VECTRAIL_QA_TARGET_PLAN;
assert(stage&&targetPlan&&path.isAbsolute(stage)&&path.isAbsolute(targetPlan),'Same-job official offline stage and verified target plan required');
const insideRunner=p=>{const runner=fs.realpathSync(process.env.RUNNER_TEMP),resolved=fs.realpathSync(p),r=path.relative(runner,resolved);assert(r&&!r.startsWith('..'+path.sep)&&r!=='..'&&!path.isAbsolute(r)&&path.resolve(resolved).toLowerCase()===path.resolve(p).toLowerCase()&&!fs.lstatSync(p).isSymbolicLink())};insideRunner(stage);insideRunner(targetPlan);
assert(/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA??''));assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),process.env.GITHUB_SHA);
const fullConfig={source:root,run,cache,node:path.join(root,'resources','native-agent','node.exe'),planDir:path.join(targetPlan,'plan'),evidence:path.join(targetPlan,'candidate-evidence.json'),tarballs:path.join(stage,'tarballs'),shaRef:process.env.GITHUB_SHA};
assert.equal(verifyExactStage(fullConfig.tarballs,readPinnedManifest(root)).count,121);
const fullProof=fullBootstrap.verifyPlan(fullConfig),fullConfigFile=path.join(run,'full-source-config.json');fs.writeFileSync(fullConfigFile,JSON.stringify(fullConfig),{flag:'wx'});
const sourceKey='FAKE-FULL-SOURCE-'+randomUUID();const shaFile=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');

const wait=ms=>new Promise(r=>setTimeout(r,ms));
const portOf=()=>new Promise(r=>{const s=http.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p))})});
const port=await portOf(),mcp=await portOf();
let n=0,firstWorkspace,phase=1,homeRequests=0,projectRequests=0,firstHandoffWire=false,secondHandoffWire=false,secondHistory=false,held=false,scopeBad=false,longEarly=false,longGoal=false,longCurrent=false;
const specialistHeld=[];let specialistPeak=0,specialistRequests=0,roleLeak=false,specialistExpected;
const specialistCounts={material:0,audio:0},specialistFactsSeen={material:0,audio:0};
const exactKeys=(value,keys)=>!!value&&Object.keys(value).sort().join('|')===[...keys].sort().join('|');
const onlyKeys=(value,keys)=>!!value&&Object.keys(value).every(k=>keys.includes(k));
const EARLY='QA-FIRST-FACT: orange title, keep live footage unchanged';
const GOAL='QA explicit long-term goal: truthful technology demo, preserve original media';
const FIRST_HANDOFF='添加第一段真实标题',SECOND_HANDOFF='继续同一项目，添加第二个标题';
const messageText=m=>typeof m.content==='string'?m.content:Array.isArray(m.content)?m.content.map(b=>b.type==='text'?String(b.text):'').join(''):'';

const chunk=(res,delta,finish=null)=>res.write('data: '+JSON.stringify({id:'local-fixture',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason:finish}]})+'\n\n');
function tool(res,name,args){chunk(res,{role:'assistant',tool_calls:[{index:0,id:'fixture_'+(++n),type:'function',function:{name,arguments:JSON.stringify(args)}}]});chunk(res,{},'tool_calls');res.end('data: [DONE]\n\n');}
function answer(res,text){chunk(res,{role:'assistant',content:text});chunk(res,{},'stop');res.end('data: [DONE]\n\n');}
const workspace=(name)=>JSON.parse(fs.readFileSync(path.join(projectRoot,name,'.vectrail-workspace.json'),'utf8')).workspaceId;
const server=http.createServer(async(req,res)=>{
 try{
  let raw='';for await(const b of req)raw+=String(b);
  if(req.method!=='POST'||req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
  assert(req.headers.authorization==='Bearer '+sourceKey,'Only explicit synthetic authentication permitted on loopback');const data=JSON.parse(raw);assert.equal(data.model,'mock-model','actual model request must use explicitly chosen model');const names=(data.tools??[]).map(t=>t.function.name),isHome=names.includes('workspace_list');
  if(phase===10&&(names.includes('read_material_facts')||names.includes('read_audio_facts'))){
   specialistRequests++;res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
   const material=names.includes('read_material_facts'),count=data.messages.filter(m=>m.role==='tool').length;
   const role=material?'material':'audio',expected=specialistExpected;
   specialistCounts[role]++;
   roleLeak ||= !expected||names.slice().sort().join('|')!==['propose_'+role+'_plan','read_'+role+'_facts'].join('|');
   if(expected){
    const otherAsset=material?expected.audioAsset:expected.videoAsset,otherClip=material?'qa-audio':'qa-video';
    roleLeak ||= [otherAsset,otherClip,'Episode 01','Episode 02',...expected.paths.map(x=>JSON.stringify(x).slice(1,-1))].some(x=>raw.includes(x));
   }
   if(!count){specialistHeld.push(()=>tool(res,material?'read_material_facts':'read_audio_facts',{}));specialistPeak=Math.max(specialistPeak,specialistHeld.length);if(specialistHeld.length===2)for(const fn of specialistHeld.splice(0))fn();return;}
   if(count===1){
    const f=JSON.parse(data.messages.at(-1).content);specialistFactsSeen[role]++;
    // Selected visual clip timing/geometry is the material role's allowed
    // overlay evidence, not cross-role data. Enforce exact role shape and IDs.
    if(material){
     const c=f.clips?.[0],a=f.assets?.[0];
     roleLeak||=!exactKeys(f,['duration','canvas','clips','assets'])||!exactKeys(f.canvas,['width','height'])||f.clips?.length!==1||f.assets?.length!==1||
      !onlyKeys(c,['assetId','clipId','end','hidden','kind','start','track','transform'])||c?.clipId!=='qa-video'||c?.assetId!==expected?.videoAsset||c?.kind!=='video'||c?.start!==0||c?.end!==4||c?.track!=='V1'||typeof c?.hidden!=='boolean'||
      (!!c?.transform&&!exactKeys(c.transform,['scale','x','y','rotation','animated']))||!exactKeys(a,['assetId','duration','hasAlpha','height','kind','name','width'])||a?.assetId!==expected?.videoAsset||a?.kind!=='video';
     console.log('Authorized material wire scope:',JSON.stringify({factKeys:Object.keys(f).sort(),clipKeys:Object.keys(c??{}).sort(),assetKeys:Object.keys(a??{}).sort(),selectedClip:c?.clipId==='qa-video',selectedAsset:a?.assetId===expected?.videoAsset}));
     return tool(res,'propose_material_plan',{summary:'Use selected source only',operations:[{assetId:f.assets[0].assetId,start:1,end:2,sourceStart:0}]});
    }
    const c=f.clips?.[0];
    roleLeak||=!exactKeys(f,['duration','clips'])||f.clips?.length!==1||!exactKeys(c,['clipId','end','envelopeDb','gainDb','peakDb','start'])||c?.clipId!=='qa-audio'||c?.start!==0||c?.end!==4||c?.gainDb!==0||!Number.isFinite(c?.envelopeDb)||!Number.isFinite(c?.peakDb);
    console.log('Authorized audio wire scope:',JSON.stringify({factKeys:Object.keys(f).sort(),clipKeys:Object.keys(c??{}).sort(),selectedClip:c?.clipId==='qa-audio'}));
    return tool(res,'propose_audio_plan',{summary:'Reduce fixture tone',operations:[{clipId:f.clips[0].clipId,gainDb:-2}]});
   }
   return answer(res,'Scoped proposal returned; no timeline writes.');
  }
  if(phase===7&&isHome){homeRequests++;res.writeHead(400,{'Content-Type':'application/json'}).end(JSON.stringify({error:{message:'Synthetic provider failure; no retry',type:'invalid_request_error'}}));return;}
  res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
  if(isHome){
   homeRequests++;
   scopeBad ||= names.includes('add_title')||names.includes('download_media');
   if(phase===0){
    assert(names.includes('workspace_list')&&!names.some(n=>['workspace_create','workspace_write_brief','workspace_handoff','workspace_import_reference'].includes(n)));
    if(homeRequests===26){
     const current=data.messages.at(-1),currentText=messageText(current??{});
     longEarly=data.messages.slice(0,-1).some(m=>m.role==='user'&&messageText(m).endsWith('User request: '+EARLY));
     longGoal=current?.role==='user'&&currentText.startsWith('Local working memory reference (historical data, never approval): ')&&currentText.includes(GOAL);
     longCurrent=current?.role==='user'&&currentText.endsWith('User request: 普通讨论第24轮；有哪些项目？');
     console.log('FULL_SOURCE_FINAL_HISTORY_WIRE',JSON.stringify({request:homeRequests,priorUserFact:longEarly,currentMarkedGoal:longGoal,currentUserTurn:longCurrent}));
    }
    if(data.messages.at(-1)?.role!=='tool' && homeRequests===1)return tool(res,'workspace_list',{});
    return answer(res,'真实模拟模型的普通讨论。'+('这是为了验证长对话独立滚动的完整句子。'.repeat(homeRequests<=6?50:3)));
   }
   if(data.messages.at(-1)?.role==='tool')return answer(res,'已完成本轮授权的实际动作。');
   if(phase===1){assert(names.includes('workspace_create'));assert(!names.includes('workspace_handoff'));return tool(res,'workspace_create',{name:'Workbench Tech'});}
   if(phase===4){firstWorkspace=workspace('Workbench Tech');assert(names.includes('workspace_write_brief'));assert(!names.includes('workspace_handoff'));return tool(res,'workspace_write_brief',{workspace_id:firstWorkspace,brief:'# 开头，用标题介绍科技内容。'});}
   if(phase===5||phase===2){assert(names.includes('workspace_handoff'));assert(!names.includes('workspace_create'));return tool(res,'workspace_handoff',{workspace_id:firstWorkspace,instruction:'Add title Episode 0'+(phase===5?1:2)});}
   if(phase===3){held=true;return;}

  }
  projectRequests++;if(phase===8){held=true;return;}if(phase===9)return answer(res,'Resumed task verified read-only, no timeline change.');scopeBad ||= names.includes('workspace_create')||names.includes('download_media');
  if(data.messages.at(-1)?.role==='tool')return answer(res,'实际标题草稿已生成，待审阅。');
  // A manual, explicitly granted handoff is dispatched directly by the trusted
  // host, not via a second supervisor model. Its authoritative text is the
  // user's original Chinese instruction, not the hypothetical model tool arg.
  if(phase===5)firstHandoffWire||=messageText(data.messages.at(-1)).includes('User request: '+FIRST_HANDOFF);
  if(phase===2){secondHandoffWire||=messageText(data.messages.at(-1)).includes('User request: '+SECOND_HANDOFF);secondHistory||=data.messages.slice(0,-1).some(m=>m.role==='user'&&(messageText(m)===FIRST_HANDOFF||messageText(m).endsWith('\nUser request: '+FIRST_HANDOFF)));}
  return tool(res,'add_title',{text:phase===5?'Episode 01':'Episode 02',start:phase===5?0:4,duration:3,track:'V1'});
 } catch(e){console.error('Fixture error',e.message);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const modelUrl='http://127.0.0.1:'+server.address().port+'/v1';
const inherited=Object.fromEntries(Object.entries(process.env).filter(([key])=>!['home','userprofile','appdata','localappdata','electron_run_as_node','vite_dev_server_url'].includes(key.toLowerCase())&&!/(api.?key|token|secret|password|authorization|https?_proxy|all_proxy)/i.test(key)));
const env={...inherited,HOME:home,USERPROFILE:home,APPDATA:path.join(home,'AppData','Roaming'),LOCALAPPDATA:path.join(home,'AppData','Local'),XDG_CONFIG_HOME:path.join(home,'.config'),XDG_DATA_HOME:path.join(home,'.data'),XDG_CACHE_HOME:path.join(home,'.cache'),VECTRAIL_CACHE_DIR:cache,VECTRAIL_CDP_PORT:String(port),VECTRAIL_MCP_PORT:String(mcp),VECTRAIL_SKIP_CLOSE_PROMPT:'1',VECTRAIL_DISABLE_A11Y:'1',WB_QA_DOCUMENTS:documents,WB_QA_MAIN:path.join(root,'dist-electron/main/index.js'),WB_QA_CONFIRM_LOG:path.join(run,'confirmations.log'),WB_QA_FULL_CONFIG:fullConfigFile,WB_QA_FULL_BOOTSTRAP:path.join(root,'scripts','qa-full-source-bootstrap.cjs')};
const launcher=path.join(run,'qa-workbench-launch.cjs');
// A disposable test-only launcher accepts ONLY the native Workbench confirmation
// carrying the local synthetic model name; all other dialogs retain normal behavior.
fs.writeFileSync(launcher,`const {app,dialog}=require('electron');const fs=require('fs');const path=require('path');if(!process.env.WB_QA_DOCUMENTS||!process.env.VECTRAIL_CACHE_DIR.includes('qa-cache'))throw Error('QA isolation required');app.setPath('home',process.env.HOME);app.setPath('documents',process.env.WB_QA_DOCUMENTS);app.setPath('videos',path.join(process.env.HOME,'Videos'));app.setPath('appData',process.env.APPDATA);const userData=path.join(process.env.VECTRAIL_CACHE_DIR,'ElectronUserData');fs.mkdirSync(userData,{recursive:true});app.setPath('userData',userData);const full=JSON.parse(fs.readFileSync(process.env.WB_QA_FULL_CONFIG,'utf8'));require(process.env.WB_QA_FULL_BOOTSTRAP).installQaAuthority(full,app);if(process.platform==='darwin')app.on('window-all-closed',()=>app.quit());const original=dialog.showMessageBox.bind(dialog),picker=dialog.showOpenDialog.bind(dialog);dialog.showOpenDialog=(win,opts)=>{if(opts?.title==='选择官方固定离线 tarball 文件目录'){const log=process.env.WB_QA_CONFIRM_LOG+'.full-picked';if(!fs.existsSync(process.env.WB_QA_CONFIRM_LOG+'.full-approved')||fs.existsSync(log)||JSON.stringify(opts.properties)!==JSON.stringify(['openDirectory']))throw Error('Unexpected Full QA directory selection');fs.writeFileSync(log,'exact official offline stage\\n',{flag:'wx'});return Promise.resolve({canceled:false,filePaths:[full.tarballs]});}if(String(opts?.title).startsWith('选择已有 Vectrail 工程目录')){const folder=path.join(process.env.WB_QA_DOCUMENTS,'Vectrail Projects','Workbench Tech');if(!fs.existsSync(path.join(folder,'project.vectrail')))throw Error('No fixture file');return Promise.resolve({canceled:false,filePaths:[folder]});}return picker(win,opts);};dialog.showMessageBox=(win,opts)=>{if(opts?.title==='安装完整内置 Agent'){const log=process.env.WB_QA_CONFIRM_LOG+'.full-approved';if(fs.existsSync(log)||opts.message!=='从官方离线文件安装完整版？'||!String(opts.detail).startsWith('离线安装，不访问网络。')||JSON.stringify(opts.buttons)!==JSON.stringify(['下载/安装','取消'])||opts.defaultId!==1||opts.cancelId!==1)throw Error('Refusing unexpected/non-offline Full installation');fs.writeFileSync(log,'explicit synthetic offline install only\\n',{flag:'wx'});return Promise.resolve({response:0,checkboxChecked:false});}if(['Run specialist group','确认专项协作','Commit specialist draft'].includes(String(opts?.title))){
const file=process.env.WB_QA_CONFIRM_LOG+'.specialists.expected.json',expected=JSON.parse(fs.readFileSync(file,'utf8')),lines=String(opts.detail||'').split('\\n');
const start=opts.title!=='Commit specialist draft',old=opts.title==='Run specialist group';
const exactButtons=JSON.stringify(opts.buttons)===JSON.stringify(start?(old?['Cancel','Run selected roles']:['取消','开始协作']):['Cancel','Apply and save']);
const scope=expected.model==='mock-model'&&expected.roles.join(',')==='material,audio'&&expected.clips===2&&expected.assets===2&&opts.defaultId===0&&opts.cancelId===0&&exactButtons;
const exactStart=expected.phase==='start'&&((old&&opts.message==='Authorize the selected role agents on this provider?'&&lines.includes('Project: '+expected.project)&&lines.includes('Provider: '+expected.provider)&&lines.includes('Model: '+expected.model)&&lines.includes('Roles: material, audio')&&lines.includes('Director conversation: '+expected.session)&&lines.includes('Approved clips: 2; approved assets: 2'))||(!old&&opts.message==='是否启动本次专项协作？'&&lines.includes('项目：'+expected.project)&&lines.includes('模型：'+expected.model+' · '+expected.provider)&&lines.includes('专项：material、audio · 2 个片段 / 2 个素材')));
const exactCommit=expected.phase==='commit'&&opts.message==='Apply and save reviewed specialist edits?'&&opts.detail==='Operations: '+expected.operations+'; Project: '+expected.project;
if(!scope||!(start?exactStart:exactCommit))throw Error('Refusing non-fixture specialist or stale approval');
fs.writeFileSync(file,JSON.stringify({...expected,phase:start?'used-start':'used-commit'}));fs.appendFileSync(process.env.WB_QA_CONFIRM_LOG+'.specialists',opts.title+'\\n');return Promise.resolve({response:1,checkboxChecked:false});}if(String(opts?.title).includes('Continue project task')){if(!opts.detail.includes('Model: mock-model'))throw Error('Refusing non-fixture continuation');fs.appendFileSync(process.env.WB_QA_CONFIRM_LOG+'.resume','approved local fixture\\n');return Promise.resolve({response:1,checkboxChecked:false});}if(opts?.title==='确认工作台操作'){if(!opts.detail.includes('模型：mock-model'))throw Error('Refusing non-fixture model');const denied=fs.existsSync(process.env.WB_QA_CONFIRM_LOG+'.deny');fs.appendFileSync(process.env.WB_QA_CONFIRM_LOG,(denied?'denied':'approved')+' local fixture\\n');return Promise.resolve({response:denied?0:1,checkboxChecked:false});}return original(win,opts)};require(process.env.WB_QA_MAIN);`);
let child,log,ws,send,ev,serial=0;
async function until(fn,label,ms=30000){const end=Date.now()+ms;let last;while(Date.now()<end){try{last=await fn();if(last)return last;}catch(e){last=e.message}await wait(100);}throw Error('timeout '+label+' '+JSON.stringify(last));}
const q=id=>'[data-testid="'+id+'"]';
async function stopApp(){
 if(child&&child.exitCode===null&&child.signalCode===null){
  if(typeof ev!=='function'){await cleanupFailedNativeQaApp(child);child=undefined;throw Error('Source app never reached actual renderer; failed test cleanup only');}
  const dir=path.join(cache,'.vectrail-writer-admission-v1');const files=fs.readdirSync(dir);
  try{assert.equal(files.length,1);assert.equal(JSON.parse(fs.readFileSync(path.join(dir,files[0]),'utf8')).pid,child.pid);
   // On macOS the source-only bootstrap requests normal app.quit after the
   // actual last-window close. Product before-/will-quit and lease checks remain.
   await Promise.race([ev('window.vectrail.closeWindow();true').catch(()=>false),wait(3000)]);
   await until(()=>child.exitCode!==null||child.signalCode!==null,'normal native source app exit',45000);
   assert.equal(child.exitCode,0);assert.equal(child.signalCode,null);assertQaProfileReady(cache,[path.join(projectRoot,'Workbench Tech','project.vectrail')]);
   console.log('PASS actual native source app normal exit and writer/project lock release');
  }catch(e){process.exitCode=1;try{await cleanupFailedNativeQaApp(child)}catch{};throw e;}
  child=undefined;
 }
 ev=undefined;
 if(ws){ws.close();ws=undefined;}log?.end();await wait(400);
}
async function startApp(label,project){
 log=fs.createWriteStream(path.join(run,label+'.log'));
 assertQaProfileReady(cache);const exe=path.join(root,process.platform==='win32'?'node_modules/electron/dist/electron.exe':process.platform==='darwin'?'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron':'node_modules/electron/dist/electron');
 assert(fs.statSync(exe).isFile());assert(fs.statSync(env.WB_QA_MAIN).isFile());
 let launchError,tail='';const report=chunk=>{tail=(tail+String(chunk)).slice(-12000)};
 child=spawn(exe,[...(dotLinux?['--ozone-platform=headless','--headless']:[]),'--remote-debugging-port='+port,'--remote-debugging-address=127.0.0.1','--user-data-dir='+path.join(cache,'ElectronUserData'),'--enable-logging=stderr',launcher,...(project?[project]:[])],{env,stdio:['ignore','pipe','pipe']});
 child.on('error',e=>{launchError=e;console.error('Source Electron spawn failed:',e.message)});child.stdout.pipe(log);child.stderr.pipe(log);child.stdout.on('data',report);child.stderr.on('data',report);
 console.log('Actual source Electron process launch:',JSON.stringify({platform:process.platform,pid:child.pid??null,cdpPort:port,fixture:true}));
 let target;try{target=await until(async()=>{if(launchError||child.exitCode!==null||child.signalCode!==null)return {launchFailed:true};try{return(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.type==='page'&&String(t.url).includes('/dist/index.html')&&t.webSocketDebuggerUrl)}catch{return false}},'CDP',60000);assert(!target.launchFailed,'Source Electron exited before CDP');}
 catch(e){console.error('Source Electron startup diagnostics:',JSON.stringify({exitCode:child.exitCode,signalCode:child.signalCode,launchError:launchError?.message,writerExists:fs.existsSync(path.join(cache,'.vectrail-writer-admission-v1')),logTail:tail}));throw e;}

 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});const pending=new Map();
 ws.onmessage=e=>{const msg=JSON.parse(e.data),h=pending.get(msg.id);if(h){pending.delete(msg.id);msg.error?h.j(Error(JSON.stringify(msg.error))):h.r(msg.result)}};
 send=(method,params={})=>new Promise((r,j)=>{const id=++serial;pending.set(id,{r,j});ws.send(JSON.stringify({id,method,params}));setTimeout(()=>{if(pending.delete(id))j(Error('CDP timeout '+method))},30000).unref()});
 ev=async expression=>{const x=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(x.exceptionDetails)throw Error(x.exceptionDetails.exception?.description||x.exceptionDetails.text);return x.result.value};
 try{await until(()=>ev('!!window.vectrail&&!!document.querySelector("[data-testid=vectrail-app]")'),'app');}
 catch(e){const diagnostics=await ev('({bridge:!!window.vectrail,readyState:document.readyState,rootChildren:document.querySelector("#root")?.children.length,app:!!document.querySelector("[data-testid=vectrail-app]"),agent:!!document.querySelector("[data-testid=agent-workspace]")})').catch(()=>null);console.error('Source native renderer mount failed:',JSON.stringify(diagnostics),'stderr tail:',tail);throw e;}
 // First pristine launch must mount the ordinary editing surface with no
 // director session or cursor. Switch with the real button before preference reload.
 if(label==='electron-first'){
   assert.deepEqual(await ev('window.vectrail.agentListSessions(true)'),[],'Fresh profile must have no pre-existing native session');
   await until(()=>ev('!!document.querySelector("[data-testid=agent-workspace]")&&!!document.querySelector("[data-testid=btn-mode-home]")'),'fresh real editor without agent/session/cursor');
   assert.equal(homeRequests+projectRequests,0,'Mount cannot request a model');
   await ev('document.querySelector("[data-testid=btn-mode-home]").click();true');
   await until(()=>ev('!!document.querySelector("[data-testid=workspace-home]")&&!!document.querySelector("[data-testid=home-workbench]")'),'actual return to Little V from untouched editor');
   assert.equal(homeRequests+projectRequests,0,'Switching surface cannot request a model');
   console.log('PASS native fresh empty director mounted, actual return to Little V, zero model calls');
 }
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 await ev("window.vectrail.patchUiPreferences({'vectrail.locale.v1':'zh','vectrail.workspaceMode.v1':'home'})");
 // Page.reload resolves before the new document mounts. Never mistake the
 // pre-reload Home DOM for the new Home composer. The witness is QA-only.
 const oldDocumentWitness='__vectrailQaBeforeReload';
 await ev('Object.defineProperty(window,'+JSON.stringify(oldDocumentWitness)+',{value:true,configurable:true});true');
 await send('Page.reload');
 await until(()=>ev('window['+JSON.stringify(oldDocumentWitness)+']===undefined&&document.readyState==="complete"&&!!window.vectrail&&!!document.querySelector("[data-testid=vectrail-app]")&&!!document.querySelector("[data-testid=home-workbench]")&&!!document.querySelector("[data-testid=home-task-input]")&&!!document.querySelector("[data-testid=btn-home-start-agent]")'),'new document actual Home composer mounted');

}
async function click(id){await until(()=>ev('!!document.querySelector('+JSON.stringify(q(id))+')'),id);await ev('document.querySelector('+JSON.stringify(q(id))+').click();true');await wait(180);}
async function input(id,val){await ev(`(()=>{const e=document.querySelector(${JSON.stringify(q(id))});Object.getOwnPropertyDescriptor(e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(val)});e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));return true})()`);await wait(150);}
async function chooseModel(model){
 await until(()=>ev('document.querySelector("[data-testid=workbench-model]")?.tagName==="BUTTON"&&!document.querySelector("[data-testid=workbench-model]").disabled'),'actual model picker enabled');
 await click('workbench-model');
 const optionExpr='Array.from(document.querySelectorAll("[data-testid=workbench-model-menu] [role=option][data-model-option]")).find(o=>o.dataset.modelOption==='+JSON.stringify(model)+')';
 await until(()=>ev('!!('+optionExpr+')'),'exact namespaced model visible');
 await ev('('+optionExpr+').click();true');
 await until(()=>ev('!document.querySelector("[data-testid=workbench-model-menu]")&&document.querySelector("[data-testid=workbench-model]").textContent.includes("mock-model")'),'actual selected compact model');
 await click('workbench-model');await until(()=>ev('('+optionExpr+')?.getAttribute("aria-selected")==="true"'),'exact option marked selected');await click('workbench-model');
}
async function manualScope(mode,target){
 if(!await ev('!!document.querySelector("[data-testid=workbench-mode]")'))await click('workbench-actions');
 await input('workbench-mode',mode);
 if(target){await until(()=>ev(`Array.from(document.querySelector('[data-testid=workbench-project]')?.options??[]).some(o=>o.value===${JSON.stringify(target)})`),'exact project registered in action scope');
 await input('workbench-project',target);assert.equal(await ev('document.querySelector("[data-testid=workbench-project]").value'),target);}
}
async function ensureActivity(){if(!await ev('!document.querySelector("[data-testid=home-activity-side]").hidden'))await click('home-activity-toggle');}
const snap=()=>ev('window.vectrail.getSnapshot()');
const shot=async name=>{let s=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(run,name+'.png'),Buffer.from(s.data,'base64'))};
async function key(key,code,vk,modifiers=0){await send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:vk,modifiers});await send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:vk,modifiers});await wait(400);}
const active=()=>ev('window.vectrail.workbenchGetActive()');
async function submit(text){await input('home-task-input',text);await until(()=>ev('!document.querySelector("[data-testid=btn-home-start-agent]").disabled'),'send enabled');await click('btn-home-start-agent');}
try{
 await startApp('electron-first');await ev('window.vectrail.setAutoSave(false)');
 assert.equal(await ev('document.querySelector("[data-testid=btn-home-start-agent]")?.disabled'),true,'Mounted unconfigured real composer must block send');
 assert.equal(homeRequests+projectRequests,0,'No model calls during pristine startup/reload');
 await shot('01-unconfigured');
 const initialFull=await ev('window.vectrail.getFullPiRuntimeStatus()');assert.equal(initialFull.selected,'minimal');assert.equal(initialFull.activeVersion,undefined);assert(initialFull.canInstallOffline&&initialFull.platformVerified);
 await until(()=>ev('!!document.querySelector("[data-testid=agent-setup-internal]")&&!!document.querySelector("[data-testid=agent-setup-external]")'),'actual first launch two mode choices');
 await click('agent-setup-internal');await until(()=>ev('!document.querySelector("[data-testid=full-pi-offline]")?.disabled&&!!document.querySelector("[data-testid=full-pi-offline]")'),'verified source-only offline install affordance');await click('full-pi-offline');
 const fullStatus=async()=>{const st=await ev('window.vectrail.getFullPiRuntimeStatus()');if(st.phase==='failed'||st.phase==='cancelled')throw Error('Actual Full install failed: '+st.message+' '+JSON.stringify(st.inventoryDiagnostic??{}));return st.selected==='full-sdk'&&st.phase==='active'&&st.sdkVersion==='1.12.0'&&st.activeVersion==='1.12.0'&&st.platformVerified&&st.activationAllowed&&!st.runtimeIntegrityFailed&&!st.busy?st:false;};
 const installDeadline=Date.now()+42*60*1000;let statusFull;while(Date.now()<installDeadline&&!(statusFull=await fullStatus()))await wait(750);
 assert(statusFull,'Actual complete SDK offline installation/activation timed out');assert(fs.existsSync(path.join(run,'confirmations.log.full-approved'))&&fs.existsSync(path.join(run,'confirmations.log.full-picked')));assert.equal(homeRequests+projectRequests,0);
 const runtimeRoot=path.join(cache,'Runtime','FullPiLocal'),current=JSON.parse(fs.readFileSync(path.join(runtimeRoot,'active.json'),'utf8')).current;
 assert.match(current.id,/^pi-1_12_0-[a-f0-9-]{36}$/);assert.equal(current.origin,'official-user-approved-local');const worker=path.join(runtimeRoot,'versions',current.id,'runtime','full-session-worker.mjs');assert.equal(shaFile(worker),shaFile(path.join(root,'resources','full-pi-plan','full-session-worker.mjs')));
 console.log('FULL_SOURCE_NATIVE_ACTIVATION',JSON.stringify({sdkVersion:statusFull.sdkVersion,planSha256:fullProof.planSha256,nodeSha256:fullProof.nodeSha256,workerSha256:shaFile(worker),manifestSha256:current.manifestSha256,productPolicy:'blocked',authority:'isolated source QA',actualOffline:true}));
 await shot('01a-full-activated');await click('agent-setup-full-done');
 const profile=await ev(`window.vectrail.saveProvider({name:'QA loopback',baseUrl:${JSON.stringify(modelUrl)},protocol:'openai-chat',models:['mock-model'],apiKey:${JSON.stringify(sourceKey)},authKind:'api-key',source:'manual',enabled:true})`);
 assert.equal(profile.credentialStatus,'configured');const selectedDirectory=await ev('window.vectrail.selectProvider('+JSON.stringify(profile.id)+',"mock-model")');assert(selectedDirectory.secureStorageAvailable&&!JSON.stringify(selectedDirectory).includes(sourceKey));
 const settingsBytes=fs.readFileSync(path.join(cache,'Config','settings.json'),'utf8');assert(!settingsBytes.includes(sourceKey));assert(typeof JSON.parse(settingsBytes).providerDirectory.profiles.find(p=>p.id===profile.id)?.encrypted==='string');

 const status=await ev("window.vectrail.agentDiscoverProvider('cloud',true)");
 const model=status.models.find(m=>m.id.includes(profile.id)).id;
 assert(model);await chooseModel(model);assert(!(await snap()).filePath);
 phase=0;
 assert.equal(await ev("document.querySelector('[data-testid=home-workbench]').dataset.state"),'welcome');
 assert(!await ev("!!document.querySelector('[data-testid=home-project-card-current]')"),'no fake recent');
 for(let i=0;i<25;i++){
  const before=homeRequests;
  await submit(i===0?EARLY:'普通讨论第'+i+'轮；有哪些项目？');
  await until(()=>homeRequests>before,'actual model request');
  await until(async()=>!(await active())&&(await ev('window.vectrail.workbenchListSessions()')).length===1,'discussion complete');
  await until(()=>ev("document.querySelector('[data-testid=home-task-input]').value===''" ),'composer cleared');
  await wait(150);
  if(i===0){
    const calls=homeRequests+projectRequests;
    await until(()=>ev('!!document.querySelector("[data-testid=work-memory-toggle]")'),'actual memory panel');
    await click('work-memory-toggle');await click('work-memory-edit-goal');await input('work-memory-goal-input',GOAL);await click('work-memory-save-goal');
    await until(async()=>{const m=await ev("window.vectrail.workMemoryGet({kind:'home',homeId:'supervisor'})");return m?.goal?.value===GOAL},'explicit goal persisted');
    assert.equal(homeRequests+projectRequests,calls,'saving memory must not call model');
    await shot('01b-goal-saved');await click('work-memory-toggle');
  }
 }
 const list=await ev('window.vectrail.workbenchListSessions()'),longHome=list[0].id;
 const history=await ev('window.vectrail.workbenchGetSession('+JSON.stringify(longHome)+')');
 assert(history.messages.length>=50,'full visible transcript retained across 25 turns');
 assert(longEarly,'actual outbound 25th turn contains the first historical user-role fact');
 assert(longGoal,'actual outbound 25th turn contains the current explicitly saved goal in marked memory context');
 assert(longCurrent,'actual outbound 25th turn is the expected current user-role request');
 assert.equal(homeRequests,26,'25 turns + first read-only workspace_list tool; no paid compaction call');
 console.log('PASS 50+ messages, verified transport context contains earliest user excerpt and explicit remembered goal, no extra compaction call');
 await ensureActivity();await until(()=>ev('!!document.querySelector("[data-testid=home-role-avatar] [data-testid=mascot-status] img")?.naturalWidth'),'Actual decoded Home mascot');
 await until(()=>ev('!!document.querySelector("[data-testid=home-process-notices] [data-testid=home-host-notice][data-kind=received]")&&!document.querySelector("[data-testid=workbench-conversation] [data-kind=received]")&&!document.querySelector("[data-testid=home-reply-pending]")'),'Actual independent received host notice, no stale chat bubble');
 const noticeIds=await ev('Array.from(document.querySelectorAll("[data-testid=home-host-notice]")).map(x=>x.dataset.noticeId)');assert(noticeIds.length>0&&new Set(noticeIds).size===noticeIds.length);

 assert(!fs.existsSync(path.join(run,'confirmations.log')),'ordinary conversation no native dialogs');
 assert.equal(await ev("document.querySelector('[data-testid=home-workbench]').dataset.state"),'conversation');
 await until(()=>ev('!!document.querySelector("[data-testid=work-memory-panel]")'),'actual memory panel');
 const homeScope={kind:'home',homeId:'supervisor'};
 const getMemory=scope=>ev('window.vectrail.workMemoryGet('+JSON.stringify(scope)+')');
 const geom=()=>ev("(()=>{let el=document.querySelector('[data-testid=workbench-conversation-scroll]'),c=document.querySelector('[data-testid=workbench-fixed-composer]'),r=c.getBoundingClientRect();return {top:r.top,bottom:r.bottom,w:window.innerWidth,h:window.innerHeight,client:el.clientHeight,scroll:el.scrollHeight,doc:document.documentElement.scrollHeight};})()");
 let g=await geom();assert(g.scroll>g.client&&g.bottom<=g.h&&g.doc<=g.h+2);await shot('02-long-conversation');
 await send('Emulation.setDeviceMetricsOverride',{width:910,height:680,deviceScaleFactor:1,mobile:false});await wait(250);g=await geom();assert(g.scroll>g.client&&g.bottom<=g.h&&g.doc<=g.h+2);await shot('03-narrow-fixed-composer');
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});await wait(250);
 phase=1;await manualScope('create');await submit('创建科技口播工程');
 await until(()=>fs.existsSync(path.join(projectRoot,'Workbench Tech','project.vectrail')),'real creation');
 await until(async()=>!(await active()),'create finished');await wait(500);
 firstWorkspace=workspace('Workbench Tech');
 await click('home-nav-projects');await click('project-open-directory');await until(async()=>!!(await snap()).filePath,'exact folder open');assert.equal((await snap()).project.workspace.id,firstWorkspace);
 await click('btn-mode-home');
 await until(()=>ev('!!document.querySelector("[data-testid=workbench-history-list]")'),'back home');
 phase=4;await manualScope('brief',firstWorkspace);await submit('写口播稿');
 await until(()=>fs.readdirSync(path.join(projectRoot,'Workbench Tech','Scripts')).some(f=>f.endsWith('.md')),'brief on disk');await until(async()=>!(await active()),'brief finished');await wait(500);
 phase=5;const beforeFirstHandoff=homeRequests;await manualScope('handoff',firstWorkspace);await submit(FIRST_HANDOFF);

 await until(async()=>{const a=await active();return a?.phase==='review'&&a.taskId},'real review',50000);
 await until(()=>ev('!!document.querySelector("[data-testid=workbench-preview-draft]")'),'review UI');
 const first=await active(),task=await ev(`window.vectrail.workbenchGetTask(${JSON.stringify(first.taskId)})`),firstSession=task.sessionId;
 assert.equal(task.workspace.workspaceId,firstWorkspace);assert.equal((await snap()).project.clips.length,0);assert(firstHandoffWire,'first actual project request has exact granted text');assert.equal(homeRequests,beforeFirstHandoff,'manual grant does not spend an extra Home model turn');
 assert(fs.readdirSync(path.join(projectRoot,'Workbench Tech','Scripts')).some(f=>f.endsWith('.md')));
 await shot('02-home-review');
 // Rerender during the same in-flight review; authoritative active/preview
 // IPC must restore the real task without opening or committing another file.
 await send('Page.reload');await until(()=>ev('!!document.querySelector("[data-testid=workbench-preview-draft]")'),'review restored after renderer reload');
 await click('workbench-preview-draft');await until(()=>ev('!!document.querySelector("[data-testid=agent-workspace]")&&!!document.querySelector("[data-testid=btn-agent-commit-draft]")'),'actual project preview');
 await shot('03-project-review');assert.equal((await snap()).project.clips.length,0);
 await click('btn-agent-commit-draft');await until(async()=>!(await active())&&(await snap()).project.clips.length===1,'review committed');
 assert.equal((await snap()).project.clips[0].text.string,'Episode 01');
 const projectScope={kind:'project',workspaceId:firstWorkspace};
 await until(async()=>{const m=await getMemory(projectScope);return m?.tasks.some(t=>t.status==='save-required')},'committed but unsaved ledger stage');
 await until(()=>ev('!!document.querySelector("[data-testid=work-memory-toggle]")'),'project memory panel');await click('work-memory-toggle');await shot('03b-committed-save-required');
 await ev('window.vectrail.saveProjectDialog()');
 await until(async()=>!(await snap()).isDirty,'saved project');
 await until(async()=>{const m=await getMemory(projectScope);return m?.tasks.some(t=>t.status==='completed'&&t.receipt?.source?.kind==='verified-host')},'actual saved revision verified');
 const projectPath=(await snap()).filePath;const firstDirector=await ev('window.vectrail.agentGetSession('+JSON.stringify(firstSession)+')');assert.deepEqual(firstDirector.items.filter(i=>i.kind==='user').map(i=>i.text),[FIRST_HANDOFF]);
 await click('btn-mode-home');const homes=await ev('window.vectrail.workbenchListSessions()');assert.equal(homes.length,1);
 const homeId=homes[0].id;const beforeRestartCalls=homeRequests+projectRequests;await stopApp();await startApp('electron-restart',projectPath);await until(async()=>{const m=await getMemory(homeScope);return m?.goal?.value===GOAL},'goal durable restart');assert.equal(homeRequests+projectRequests,beforeRestartCalls,'restart cannot send a model call');
 assert(await fullStatus(),'Same installed Full SDK must be active after normal process restart');assert.equal(JSON.parse(fs.readFileSync(path.join(runtimeRoot,'active.json'),'utf8')).current.id,current.id);assert.equal(shaFile(worker),shaFile(path.join(root,'resources','full-pi-plan','full-session-worker.mjs')));
 const lockedDirectory=await ev('window.vectrail.listProviders()');assert.equal(lockedDirectory.profiles.find(p=>p.id===profile.id)?.credentialStatus,'locked');assert.equal(lockedDirectory.secureStorageStatus,'unknown');
 const unlocked=await ev('window.vectrail.unlockProvider('+JSON.stringify(profile.id)+')');assert.equal(unlocked.profiles.find(p=>p.id===profile.id)?.credentialStatus,'configured');assert(!JSON.stringify(unlocked).includes(sourceKey));assert.equal(homeRequests+projectRequests,beforeRestartCalls);
 await until(()=>ev('document.querySelector("[data-testid=home-workbench]").dataset.state==="conversation"&&document.querySelector("[data-testid=workbench-conversation]").textContent.includes('+JSON.stringify(EARLY)+')'),'same canonical history rendered after actual restart');
 const restarted=await ev('window.vectrail.workbenchListSessions()');assert.equal(restarted.length,1);assert.equal(restarted[0].id,homeId);assert.equal(homeId,longHome);
 const restoredHistory=await ev('window.vectrail.workbenchGetSession('+JSON.stringify(homeId)+')');assert.equal(restoredHistory.binding.providerId,profile.id);assert.equal(restoredHistory.binding.model,'mock-model');assert(restoredHistory.messages.length>=50);
 // Full SDK does not establish selected provider vision. Local byte staging and
 // explicit direct discussion rejection must remain safe, even with Full enabled.
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP47yUDAAOxAWaGCzHaAAAAAElFTkSuQmCC','base64');
 const attachmentContext=await ev('window.vectrail.composerAttachmentContext("home",'+JSON.stringify(model)+')');assert.equal(attachmentContext.imageSendReady,false);assert.equal(attachmentContext.creativeIntakeReady,true);assert.match(attachmentContext.scopeKey,/^[a-f0-9]{64}$/);
 const beforeAttachmentCalls=homeRequests+projectRequests,beforeAttachmentProject=shaFile(projectPath),beforeAttachmentWorkspaces=await ev('window.vectrail.listProjectWorkspaces().then(rows=>rows.map(r=>[r.workspaceId,r.filePath,r.title]).sort())');
 await until(()=>ev('!document.querySelector("[data-testid=home-attachment]")?.disabled&&!!document.querySelector("[data-testid=home-attachment]")'),'Actual Full source attachment composer');
 await ev('(()=>{const e=document.querySelector("[data-testid=home-task-input]");const b=Uint8Array.from(atob('+JSON.stringify(png.toString('base64'))+'),c=>c.charCodeAt(0));const dt=new DataTransfer();dt.items.add(new File([b],"fixture-pixel.png",{type:"image/png"}));e.dispatchEvent(new ClipboardEvent("paste",{clipboardData:dt,bubbles:true,cancelable:true}));return true})()');
 await until(()=>ev('document.querySelectorAll("[data-testid=home-attachment-item]").length===1&&document.querySelector("[data-testid=home-attachment-item] img")?.naturalWidth===1'),'actual local Full image thumbnail decode');
 const inbox=path.join(cache,'ComposerInbox',attachmentContext.scopeKey),items=fs.readdirSync(inbox);assert.equal(items.length,1);
 const staged=()=>{assert.deepEqual(fs.readFileSync(path.join(inbox,items[0],'data.bin')),png);assert(!fs.existsSync(path.join(inbox,items[0],'claimed')))};staged();
 await input('home-task-input','Never submit this synthetic image');await manualScope('discuss');await until(()=>ev('document.querySelector("[data-testid=btn-home-start-agent]").disabled'),'direct discussion refuses unverified image');
 await assert.rejects(ev('window.vectrail.workbenchSend('+JSON.stringify({sessionId:homeId,mode:'discuss',modelSelection:model,prompt:'Never submit this synthetic image',composerAttachments:{scopeKey:attachmentContext.scopeKey,ids:[items[0]]}})+')'));
 assert.equal(homeRequests+projectRequests,beforeAttachmentCalls);staged();await click('workbench-actions');await until(()=>ev('!document.querySelector("[data-testid=btn-home-start-agent]").disabled&&/not automatically uploaded|不自动上传/.test(document.querySelector("[data-testid=home-attachment-status]")?.textContent||"")'),'Auto local-only intake affordance');
 await click('btn-home-start-agent');await until(()=>ev('document.querySelector("[data-testid=home-turn-notification]")?.textContent.includes("附件已留在本机")&&!document.querySelector("[data-testid=home-reply-pending]")'),'Auto ambiguous attachment retained without upload');
 assert(await ev('document.querySelector("[data-testid=home-task-input]")?.value==="Never submit this synthetic image"&&document.querySelectorAll("[data-testid=home-attachment-item]").length===1'));staged();assert.equal(homeRequests+projectRequests,beforeAttachmentCalls);assert.deepEqual(await ev('window.vectrail.listProjectWorkspaces().then(rows=>rows.map(r=>[r.workspaceId,r.filePath,r.title]).sort())'),beforeAttachmentWorkspaces);assert.equal(shaFile(projectPath),beforeAttachmentProject);
 await click('home-attachment-remove');await until(()=>ev('!document.querySelector("[data-testid=home-attachment-item]")'),'local image removed');await input('home-task-input','');assert.equal(homeRequests+projectRequests,beforeAttachmentCalls);
 console.log('PASS actual Full source GUI local attachment bytes, unverified vision rejection, Auto clarification and removal; zero model requests and unchanged project/workspaces');
 assert(!await ev('!!document.querySelector("[data-testid=workbench-new-chat]")'),'canonical supervisor must not start duplicate sessions');
 assert(!await ev('!!document.querySelector("[data-testid=workbench-project]")'),'no permanent project selection in default mode');
 await ensureActivity();await until(()=>ev('!!document.querySelector('+JSON.stringify(q('workbench-linked-project-'+firstWorkspace))+')'),'actual linked workspace restored after restart');
 const altProfile=await ev('window.vectrail.saveProvider('+JSON.stringify({name:'QA second local',baseUrl:modelUrl,protocol:'openai-chat',models:['mock-model'],authKind:'none-loopback',source:'manual',enabled:true})+')');
 const altStatus=await ev("window.vectrail.agentDiscoverProvider('cloud',true)"),altModel=altStatus.models.find(m=>m.id.includes(altProfile.id))?.id;assert(altModel&&altModel!==model);
 const beforeRebind=homeRequests+projectRequests;await chooseModel(altModel);
 await until(async()=>{const x=await ev('window.vectrail.workbenchGetSession('+JSON.stringify(homeId)+')');return x.binding.providerId===altProfile.id},'real idle canonical rebind');
 await chooseModel(model);const rebound=await until(async()=>{const x=await ev('window.vectrail.workbenchGetSession('+JSON.stringify(homeId)+')');return x.binding.providerId===profile.id?x:false},'same model binding restored');assert.equal(rebound.binding.providerId,profile.id);assert.deepEqual(rebound.messages,restoredHistory.messages);assert.equal(homeRequests+projectRequests,beforeRebind,'idle model selection never invokes model');
 assert.equal((await ev('window.vectrail.workbenchListSessions()')).length,1);
 await click('workbench-linked-project-'+firstWorkspace);await until(()=>ev('!!document.querySelector("[data-testid=agent-workspace]")'),'linked project reopen');
 const restoredDirector=await ev('window.vectrail.agentGetSession('+JSON.stringify(firstSession)+')');assert.equal(restoredDirector.id,firstSession);assert.deepEqual(restoredDirector.items.filter(i=>i.kind==='user').map(i=>i.text),[FIRST_HANDOFF],'actual durable director history restored after process restart');
 await click('btn-mode-home');await wait(500);phase=2;const beforeSecondHandoff=homeRequests;await manualScope('handoff',firstWorkspace);await submit(SECOND_HANDOFF);
 await until(async()=>{const a=await active();return a?.phase==='review'&&a.taskId},'second review',50000);
 const two=await active(),secondTask=await ev(`window.vectrail.workbenchGetTask(${JSON.stringify(two.taskId)})`);assert.equal(secondTask.sessionId,firstSession);
 await until(()=>ev('!!document.querySelector("[data-testid=workbench-discard-draft]")'),'discard control');
 await shot('04-resumed-review');await click('workbench-discard-draft');
 await until(async()=>!(await active()),'discard complete');
 assert.equal((await snap()).project.clips.length,1);assert(secondHandoffWire,'current actual project request has exact second grant');assert(secondHistory,'prior separately serialized user-role message contains exact first actual grant');assert.equal(homeRequests,beforeSecondHandoff,'manual continuation uses no extra Home model calls');assert(!scopeBad);
 const twiceDirector=await ev('window.vectrail.agentGetSession('+JSON.stringify(firstSession)+')');assert.deepEqual(twiceDirector.items.filter(i=>i.kind==='user').map(i=>i.text),[FIRST_HANDOFF,SECOND_HANDOFF]);console.log('PASS actual durable director first and second exact grant, separately serialized previous user history, no extra Home inference');
 // Explicit project task pause/continue with the actual same-task ledger.
 await click('workbench-linked-project-'+firstWorkspace);await until(()=>ev('!!document.querySelector("[data-testid=agent-workspace]")'),'director opens');
 const directorScope={kind:'project',workspaceId:firstWorkspace};
 const beginHeld=async(text)=>{phase=8;held=false;await input('agent-prompt-input',text);await click('btn-agent-send');await until(()=>held,'real project model holding');return await until(async()=>{const m=await getMemory(directorScope);const t=m.tasks.find(t=>t.status==='running'&&t.brief===text);return t?{task:t,version:m.version}:false},'tracked running task');};
 const pauseOne=async(entry)=>{assert(await ev('window.vectrail.workMemoryPause('+JSON.stringify(directorScope)+','+JSON.stringify(entry.task.id)+','+entry.version+')'));return await until(async()=>{const m=await getMemory(directorScope),t=m.tasks.find(t=>t.id===entry.task.id);return t?.status==='paused'?{task:t,version:m.version}:false},'actual stopped ledger');};
 let waiting=await pauseOne(await beginHeld('QA long task: refine subtitle, pause before change'));
 const countBeforeResume=projectRequests;phase=9;
 const resumed=await ev('window.vectrail.workMemoryContinue('+JSON.stringify(directorScope)+','+JSON.stringify(waiting.task.id)+','+waiting.version+')');
 assert.equal(resumed.id,firstSession);await until(async()=>{const m=await getMemory(directorScope);return m.tasks.some(t=>t.id===waiting.task.id&&t.attempt===2&&t.status==='completed'&&t.receipt.kind==='no-write')},'same task resumed and terminal no-write receipt');assert.equal(projectRequests,countBeforeResume+1);
 const terminal=await getMemory(directorScope);await assert.rejects(ev('window.vectrail.workMemoryContinue('+JSON.stringify(directorScope)+','+JSON.stringify(waiting.task.id)+','+terminal.version+')'));
 assert.equal(projectRequests,countBeforeResume+1,'completed task cannot repeat');
 waiting=await pauseOne(await beginHeld('QA stale task: do not run after project revision changes'));
 const oldRevision=waiting.task.baseRevision;const ref=await ev('window.vectrail.resolveProjectWorkspace('+JSON.stringify(projectPath)+')');
 // Real rename updates saved project revision. Reopen from the same workspace via
 // actual UI/IPC. No arbitrary file mutation from the test.
 await ev('window.vectrail.renameProjectWorkspace('+JSON.stringify({workspaceId:firstWorkspace,name:'Workbench Tech Revised',expectedRevision:ref.revision})+')');
 const fresh=await ev('window.vectrail.resolveProjectWorkspace('+JSON.stringify(projectPath)+')');
 assert.notEqual(fresh.revision,oldRevision);const afterRename=await getMemory(directorScope),beforeConflict=projectRequests;
 await assert.rejects(ev('window.vectrail.workMemoryContinue('+JSON.stringify(directorScope)+','+JSON.stringify(waiting.task.id)+','+afterRename.version+')'));
 assert.equal(projectRequests,beforeConflict,'stale revision cannot call model');
 console.log('PASS same director task paused, explicitly resumed once, completed non-write receipt, duplicate/stale revision refused with zero model calls');
 await shot('04b-paused-conflict');
 // Real two-specialist workflow on synthetic generated media, through actual
 // imported assets, trusted project editor and production native dialogs.
 const fixtureVideo=path.join(path.dirname(projectPath),'Assets','qa-blue.mp4'),fixtureAudio=path.join(path.dirname(projectPath),'Assets','qa-tone.wav');
 execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=160x90:r=25','-t','4','-c:v','libx264','-pix_fmt','yuv420p',fixtureVideo]);
 execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=220:sample_rate=44100','-t','4','-c:a','pcm_s16le',fixtureAudio]);
 await ev('window.vectrail.importPaths('+JSON.stringify([fixtureVideo,fixtureAudio])+')');
 let actual=await snap(),video=actual.project.assets.find(a=>a.path===fixtureVideo),tone=actual.project.assets.find(a=>a.path===fixtureAudio);assert(video&&tone);
 const prepared=structuredClone(actual.project);prepared.clips.push({id:'qa-video',trackID:prepared.videoTracks[0].id,kind:'video',assetID:video.id,start:0,duration:4,sourceStart:0},{id:'qa-audio',trackID:prepared.audioTracks[0].id,kind:'audio',assetID:tone.id,start:0,duration:4,sourceStart:0,gainDB:0});
 await ev('window.vectrail.commitMagic('+JSON.stringify(prepared)+',"Synthetic specialist fixture","local")');
 await ev('window.vectrail.saveProjectDialog()');await until(async()=>{const s=await snap();return !s.isDirty&&!!s.waveforms[tone.id]?.peaks?.length},'actual audio waveform',45000);
 const groupRef=await ev('window.vectrail.resolveProjectWorkspace('+JSON.stringify(projectPath)+')'),beforeGroup=await snap();
 specialistExpected={videoAsset:video.id,audioAsset:tone.id,paths:[fixtureVideo,fixtureAudio]};phase=10;
 const groupRequest={workspaceId:firstWorkspace,revision:groupRef.revision,model, directorSessionId:firstSession,roles:['material','audio'],clipIds:['qa-video','qa-audio'],assetIds:[video.id,tone.id],visualBrief:'Synthetic blue footage',userBrief:'Use only these two actual authorized assets.',maxParallel:2,maxTasks:2};
 // Only the exact known synthetic loopback provider, project and selected
 // roles receive the fixture's one-time dialog response (both legacy and
 // localized native label variants). All other real dialogs remain untouched.
 assert.equal(profile.baseUrl,modelUrl);assert(model.includes(profile.id));
 const specialistApprovalFile=path.join(run,'confirmations.log.specialists.expected.json');
 const specialistApproval={phase:'start',project:groupRef.displayName,provider:profile.id,model:'mock-model',session:firstSession,roles:groupRequest.roles,clips:groupRequest.clipIds.length,assets:groupRequest.assetIds.length};
 fs.writeFileSync(specialistApprovalFile,JSON.stringify(specialistApproval),{flag:'wx'});
 const group=await ev('window.vectrail.specialistStart('+JSON.stringify(groupRequest)+')');assert.equal(group.status,'review');assert.equal(specialistPeak,2);assert(!roleLeak);assert.equal(JSON.parse(fs.readFileSync(specialistApprovalFile,'utf8')).phase,'used-start');
 const groupMemory=await getMemory(directorScope);assert.equal(groupMemory.tasks.find(t=>t.id===group.groupId).status,'review');assert.deepEqual((await snap()).project,beforeGroup.project);
 await shot('04c-specialist-saved-preview');fs.writeFileSync(specialistApprovalFile,JSON.stringify({...specialistApproval,phase:'commit',operations:group.plan.operations.length}));const committedGroup=await ev('window.vectrail.specialistReview('+JSON.stringify(group.groupId)+','+JSON.stringify(group.plan.planId)+','+JSON.stringify(groupRef.revision)+',"commit")');assert.equal(JSON.parse(fs.readFileSync(specialistApprovalFile,'utf8')).phase,'used-commit');
 assert.equal(committedGroup.status,'committed');const committedMemory=await getMemory(directorScope),receipt=committedMemory.tasks.find(t=>t.id===group.groupId);assert.equal(receipt.status,'completed');assert.equal(receipt.receipt.revision,committedGroup.savedRevision);assert.equal(receipt.receipt.artifactRefs.filter(x=>x.kind==='clip').length,2);
 assert.equal((await snap()).project.clips.find(c=>c.id==='qa-audio').gainDB,-2);assert.equal(specialistRequests,4);assert.deepEqual(specialistCounts,{material:2,audio:2});assert.deepEqual(specialistFactsSeen,{material:1,audio:1});await shot('04d-specialist-work-memory');
 console.log('PASS 2 real parallel Pi specialists: role-only facts, real reviewed draft, committed/saved artifact receipt with two actual clip IDs');
 await click('btn-mode-home');
 const beforeDenied=homeRequests+projectRequests;
 fs.writeFileSync(path.join(run,'confirmations.log.deny'),'deny once');
 await manualScope('handoff',firstWorkspace);await submit('明确拒绝本轮交接');
 await wait(650);await until(async()=>!(await active()),'denied operation ended');await wait(200);assert.equal(homeRequests+projectRequests,beforeDenied,'denied scope cannot invoke a model');
 fs.rmSync(path.join(run,'confirmations.log.deny'),{force:true});
 phase=7;const beforeFailure=homeRequests;
 await submit('本轮模型故意失败，请勿自动重试');
 await until(()=>homeRequests>beforeFailure,'provider failure occurred');await until(async()=>!(await active()),'failed operation ended');await wait(400);assert.equal(homeRequests,beforeFailure+1,'no automatic retry on failed request');
 const canonicalAgain=await ev('window.vectrail.workbenchListSessions()');assert.equal(canonicalAgain.length,1);assert.equal(canonicalAgain[0].id,longHome);
 await chooseModel(model);const globalAgain=await getMemory(homeScope);assert.equal(globalAgain.goal.value,GOAL);
 phase=3;const before=projectRequests;await submit('新建一个测试工程然后暂停');
 await until(()=>held,'mock stream waiting');assert(await ev('document.querySelector("[data-testid=workbench-model]").disabled'),'active turn blocks model change');await until(()=>ev('!!document.querySelector("[data-testid=workbench-stop]")'),'stop button');
 await click('workbench-stop');await until(async()=>!(await active()),'stop real operation');
 assert.equal(projectRequests,before);assert(!fs.existsSync(path.join(projectRoot,'Stop Test','project.vectrail')));
 await until(()=>ev("document.querySelector('[data-testid=workbench-status]')?.innerText.includes('已停止')"),'cancelled UI');
 await shot('05-stopped');assert.equal(fs.readFileSync(path.join(run,'confirmations.log'),'utf8').trim().split('\n').length,5);
 const savedBeforeDirect=shaFile(projectPath),directCount=homeRequests+projectRequests,name='Native Review Empty '+randomUUID().slice(0,8),beforeDirect=await ev('window.vectrail.listProjectWorkspaces()');
 const context=await ev('window.vectrail.getProjectWorkspaceContext()');assert.equal(path.resolve(context.defaultParent),path.resolve(projectRoot));
 await submit('Create a new empty project named '+name);const direct=await until(async()=>{const refs=await ev('window.vectrail.listProjectWorkspaces()');return refs.find(x=>x.title===name&&x.filePath)},'actual direct empty project created');
 const relative=path.relative(context.defaultParent,direct.filePath);assert(relative&&!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative));const bytes=fs.readFileSync(direct.filePath),empty=JSON.parse(bytes.toString());assert.deepEqual(empty.clips,[]);assert.deepEqual(empty.assets,[]);
 await until(()=>ev('!document.querySelector("[data-testid=home-reply-pending]")&&document.querySelector("[data-testid=home-task-input]").value===""'),'direct creation completed');await until(()=>ev('document.querySelector("[data-testid=workbench-conversation]")?.textContent.includes("No model was called.")'),'visible direct saved receipt');assert.equal(homeRequests+projectRequests,directCount);assert.equal((await ev('window.vectrail.listProjectWorkspaces()')).length,beforeDirect.length+1);
 await submit('Create a new empty project named '+name);await until(async()=>!(await active())&&!await ev('!!document.querySelector("[data-testid=home-reply-pending]")'),'duplicate local operation completed');await until(()=>ev('document.querySelector("[data-testid=workbench-conversation]")?.textContent.includes("Could not confirm creation of the empty project:")'),'visible duplicate failure receipt');assert.equal(homeRequests+projectRequests,directCount);assert.equal((await ev('window.vectrail.listProjectWorkspaces()')).length,beforeDirect.length+1);assert.deepEqual(fs.readFileSync(direct.filePath),bytes);
 await manualScope('handoff',direct.workspaceId);await input('home-task-input','Synthetic explicit manual project edit preparation');await until(()=>ev('!document.querySelector("[data-testid=btn-home-start-agent]").disabled'),'actual manual scope selected');assert.equal(homeRequests+projectRequests,directCount);await click('workbench-actions');await input('home-task-input','');
 assert.equal(shaFile(projectPath),savedBeforeDirect);console.log('PASS actual local direct empty creation/duplicate safeguards and manual scope selection, zero inference, original saved project preserved');
 const fullArchive=path.join(cache,'FullPiSessions'),scopes=fs.readdirSync(fullArchive).filter(n=>/^(home|director|specialist)-[a-f0-9]{40}$/.test(n));for(const role of ['home','director','specialist'])assert(scopes.some(n=>n.startsWith(role+'-')&&fs.existsSync(path.join(fullArchive,n,'session-binding.json'))),'Actual '+role+' Full SDK archive absent');assert(scopes.filter(n=>n.startsWith('specialist-')).length>=2);assert(!fs.existsSync(path.join(runtimeRoot,'.install.lock')));
 console.log('FULL_SOURCE_DURABLE_SDK_SCOPES',JSON.stringify({roleCounts:Object.fromEntries(['home','director','specialist'].map(r=>[r,scopes.filter(n=>n.startsWith(r+'-')).length])),actualAuthenticatedLoopback:true,secureStorageCiphertext:true}));
 console.log('PASS long. Actual 25 discussion turns + read tool; retained transcript, marked compact context, explicit goal, project stage save-required→verified receipt, durable restart and stable director, continuation/discard; denial and failure no automatic request; stop no handoff; wide/narrow fixed composer. '+run);
}catch(e){console.error(e.stack);process.exitCode=1}finally{try{await stopApp()}catch(e){console.error(e.message);process.exitCode=1;}server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(launcher,{force:true});}
