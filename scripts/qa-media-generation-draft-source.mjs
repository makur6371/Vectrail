#!/usr/bin/env node
import {createHash} from 'node:crypto';import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import {spawn} from 'node:child_process';import assert from 'node:assert/strict';
import {assertQaProfileReady,closeNativeQaApp,cleanupFailedNativeQaApp} from './qa-native-clean-exit.mjs';
assert(process.platform==='linux'&&process.env.VECTRAIL_DOT_LINUX_QA==='1'&&process.env.VECTRAIL_NATIVE_QA_ALLOWED==='1');
const cwd=process.cwd(),exe=fs.realpathSync(path.join(cwd,'node_modules/electron/dist/electron')),qa=path.resolve('qa-cache');
fs.mkdirSync(qa,{recursive:true});const root=fs.mkdtempSync(path.join(qa,'composer-attachment-')),cache=path.join(root,'profile'),home=path.join(root,'home');
fs.mkdirSync(path.join(home,'.config'),{recursive:true});fs.mkdirSync(path.join(home,'Documents'));fs.writeFileSync(path.join(home,'.config/user-dirs.dirs'),'XDG_DOCUMENTS_DIR="$HOME/Documents"\n');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP47yUDAAOxAWaGCzHaAAAAAElFTkSuQmCC','base64');
const pngPath=path.join(root,'upload.png');fs.writeFileSync(pngPath,png);
let requests=0,textWire=false,searchUnavailable=false,privateBlocked=false,generated=0,mediaCap='',draftAssetId='';
const mock=http.createServer(async(req,res)=>{let raw='';for await(const b of req)raw+=b;if(req.url==='/v1/images/generations'){generated++;const p=JSON.parse(raw);assert.equal(p.model,'qa-image');assert.equal(p.prompt,'QA synthetic image');res.setHeader('content-type','application/json');return res.end(JSON.stringify({data:[{b64_json:'iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGP8KqnLQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYAEuYBa4e863oAAAAASUVORK5CYII='}]}));}requests++;const body=JSON.parse(raw),messages=body.messages??[],joined=JSON.stringify(messages),names=(body.tools??[]).map(t=>t.function.name);textWire||=joined.includes('ROUND4_REAL_TEXT_938');assert(names.includes('web_fetch_public')&&names.includes('web_search_public'));res.writeHead(200,{'Content-Type':'text/event-stream'});
 const packet=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({id:'qa',object:'chat.completion.chunk',created:1,model:'qa-no-vision',choices:[{index:0,delta,finish_reason}]})+'\n\n');
 const tool=(name,args)=>{packet({role:'assistant',tool_calls:[{index:0,id:'r'+requests,type:'function',function:{name,arguments:JSON.stringify(args)}}]});packet({},'tool_calls');res.end('data: [DONE]\n\n');};
 const last=messages.at(-1),prior=messages.findLast(m=>m.tool_calls)?.tool_calls?.[0]?.function?.name;
 const user=JSON.stringify(messages.findLast(m=>m.role==='user')?.content??'');
 if(user.includes('QA_GENERATE_MEDIA')&&!user.includes('QA_RECOVER_MEDIA')){assert(names.includes('media_generate'));assert(!names.includes('media_script'));if(last?.role!=='tool')return tool('media_generate',{capabilityId:mediaCap,prompt:'QA synthetic image',size:'32x24'});const r=JSON.parse(last.content);if(prior==='media_generate')return tool('media_import',{jobId:r.jobId});if(prior==='media_import'){assert(r.draftOnly&&r.draftAssetId);draftAssetId=r.draftAssetId;return tool('add_clip',{asset_id:draftAssetId,start:0,duration:1,track:'V1'});}packet({role:'assistant',content:'Real generated fixture referenced only in draft.'});packet({},'stop');return res.end('data: [DONE]\n\n');}
 if(user.includes('QA_RECOVER_MEDIA')){assert(names.includes('media_archive_list')&&names.includes('media_archive_recover'));assert(!names.includes('media_generate'));if(last?.role!=='tool')return tool('media_archive_list',{});const r=JSON.parse(last.content);if(prior==='media_archive_list'){assert(r.jobs.length===1&&r.jobs[0].artifactState==='available'&&r.jobs[0].state==='verified');return tool('media_archive_recover',{jobId:r.jobs[0].jobId});}if(prior==='media_archive_recover'){assert(r.charged===false&&r.draftOnly&&r.draftAssetId);draftAssetId=r.draftAssetId;return tool('add_clip',{asset_id:draftAssetId,start:0,duration:1,track:'V1'});}packet({role:'assistant',content:'Retained local synthetic generated file recovered into review draft.'});packet({},'stop');return res.end('data: [DONE]\n\n');}
 if(user.includes('QA_SEARCH_UNAVAILABLE'))return tool('web_search_public',{query:'public docs'});
 if(user.includes('QA_PRIVATE_URL'))return tool('web_fetch_public',{url:'https://127.0.0.1/private'});
 packet({role:'assistant',content:'Actual received text attachment.'});packet({},'stop');res.end('data: [DONE]\n\n');
});await new Promise(r=>mock.listen(0,'127.0.0.1',r));
const port=()=>new Promise(r=>{const s=http.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));})});
const cdp=await port(),mcp=await port(),pause=ms=>new Promise(r=>setTimeout(r,ms));
const launch=path.join(root,'attachment-qa-launch.cjs');assertQaProfileReady(cache);
fs.writeFileSync(launch,`const {dialog}=require('electron');if(!process.env.VECTRAIL_CACHE_DIR.includes('qa-cache'))throw Error('Synthetic QA only');const original=dialog.showOpenDialog.bind(dialog);dialog.showOpenDialog=async(win,opts)=>{if(opts?.title==='添加附件 / Add attachments'){console.log('QA actual native attachment dialog requested');return {canceled:false,filePaths:[${JSON.stringify(pngPath)}]};}return original(win,opts);};const origBox=dialog.showMessageBox.bind(dialog);dialog.showMessageBox=async(win,opts)=>{if(opts?.title==='确认生成媒体 / Generate media'&&String(opts.detail).includes('qa-image')&&String(opts.detail).includes('QA synthetic image'))return {response:1};if(opts?.title==='恢复本地生成素材 / Recover generated media'&&String(opts.detail).includes('Attachment QA project')&&String(opts.detail).includes('SHA256:'))return {response:1};if(opts?.title==='确认发送附件 / Send attachments'&&String(opts.detail).includes('qa-no-vision')&&String(opts.detail).includes('notes.txt'))return {response:1,checkboxChecked:false};return origBox(win,opts);};require(${JSON.stringify(path.join(cwd,'dist-electron/main/index.js'))});`);
const log=fs.createWriteStream(path.join(root,'electron.log')),child=spawn(exe,['--ozone-platform=headless','--headless',launch],{cwd,env:{...process.env,HOME:home,XDG_CONFIG_HOME:path.join(home,'.config'),XDG_DATA_HOME:path.join(home,'.data'),XDG_CACHE_HOME:path.join(home,'.cache'),VECTRAIL_CACHE_DIR:cache,VECTRAIL_CDP_PORT:String(cdp),VECTRAIL_MCP_PORT:String(mcp),VECTRAIL_SKIP_CLOSE_PROMPT:'1',VECTRAIL_DISABLE_A11Y:'1'},stdio:['ignore','pipe','pipe']});child.stdout.pipe(log);child.stderr.pipe(log);
let ws,cmd,ev,serial=0;const projects=[];
const wait=async(fn,label,ms=30000)=>{const end=Date.now()+ms;while(Date.now()<end){if(child.exitCode!==null)throw Error('Source exited '+child.exitCode);try{if(await fn())return;}catch{}await pause(100);}throw Error('Timed out '+label);};
const q=id=>'[data-testid="'+id+'"]';const exists=id=>ev('!!document.querySelector('+JSON.stringify(q(id))+')');
const click=async id=>{assert(await ev('(()=>{const e=document.querySelector('+JSON.stringify(q(id))+');if(!e||e.disabled)return false;e.click();return true})()'),id);await pause(150)};
const value=async(id,s)=>{assert(await ev('(()=>{const e=document.querySelector('+JSON.stringify(q(id))+');if(!e)return false;Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),"value").set.call(e,'+JSON.stringify(s)+');e.dispatchEvent(new Event("input",{bubbles:true}));return true})()'));};
const count=id=>ev('document.querySelectorAll('+JSON.stringify(q(id))+').length');
const shot=async name=>{const s=await cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(root,name+'.png'),Buffer.from(s.data,'base64'));};
const chooseModel=async model=>{await click('workbench-model');await wait(()=>ev('Array.from(document.querySelectorAll("[data-model-option]")).some(o=>o.dataset.modelOption==='+JSON.stringify(model)+')'),'actual model chooser');await ev('Array.from(document.querySelectorAll("[data-model-option]")).find(o=>o.dataset.modelOption==='+JSON.stringify(model)+').click();true');};
const files=async(id,mode,name='paste.png',type='image/png',base64=png.toString('base64'))=>{
 const exp='(()=>{const e=document.querySelector('+JSON.stringify(q(id))+');if(!e)return false;const b=Uint8Array.from(atob('+JSON.stringify(base64)+'),c=>c.charCodeAt(0));const file=new File([b],'+JSON.stringify(name)+',{type:'+JSON.stringify(type)+'});const dt=new DataTransfer();dt.items.add(file);if('+JSON.stringify(mode)+'==="paste")e.dispatchEvent(new ClipboardEvent("paste",{clipboardData:dt,bubbles:true,cancelable:true}));else e.dispatchEvent(new DragEvent("drop",{dataTransfer:dt,bubbles:true,cancelable:true}));return true})()';
 assert(await ev(exp));
};
try{
 let page;await wait(async()=>{try{page=(await(await fetch('http://127.0.0.1:'+cdp+'/json/list',{signal:AbortSignal.timeout(800)})).json()).find(x=>x.type==='page');return !!page;}catch{return false}},'CDP');
 ws=new WebSocket(page.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});const pending=new Map();
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.j(Error(JSON.stringify(m.error))):p.r(m.result);}};
 cmd=(method,params={})=>new Promise((r,j)=>{const id=++serial;pending.set(id,{r,j});ws.send(JSON.stringify({id,method,params}));setTimeout(()=>{if(pending.delete(id))j(Error('CDP timeout '+method));},30000).unref()});
 ev=async expression=>{const result=await cmd('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text);return result.result.value;};
 await wait(()=>ev('!!window.vectrail&&!!document.querySelector("[data-testid=vectrail-app]")'),'renderer');
 await ev("window.vectrail.patchUiPreferences({'vectrail.locale.v1':'zh','vectrail.workspaceMode.v1':'home'})");await cmd('Page.reload');await wait(()=>exists('home-task-input'),'Home');
 const profile=await ev('window.vectrail.saveProvider('+JSON.stringify({name:'Synthetic no vision',baseUrl:'http://127.0.0.1:'+mock.address().port+'/v1',protocol:'openai-chat',models:['qa-no-vision','qa-image'],authKind:'none-loopback',source:'manual',enabled:true})+')');
 const model='vp:'+encodeURIComponent(profile.id)+':qa-no-vision';await ev('window.vectrail.agentDiscoverProvider("cloud",true)');await chooseModel(model);
 await wait(()=>ev('!document.querySelector("[data-testid=home-attachment]").disabled'),'home plus');
 // Native showOpenDialog is actually called by +; the isolated test
 // substitutes only the explicit selected synthetic file, never a model or write.
 await click('home-attachment');
 await wait(()=>count('home-attachment-item').then(n=>n===1),'file selected');
 await wait(()=>ev('document.querySelector("[data-testid=home-attachment-item] img")?.naturalWidth>0'),'actual local thumbnail decode');
 assert(await ev('document.querySelector("[data-testid=home-attachment-status]").innerText.includes("暂未验证")'));
 await value('home-task-input','Do not submit local screenshot without verified vision');
 assert(await ev('document.querySelector("[data-testid=btn-home-start-agent]").disabled'));assert.equal(requests,0);
 await shot('home-upload-preview-blocked');await click('home-attachment-remove');await wait(()=>count('home-attachment-item').then(n=>n===0),'removed');
 await files('home-task-input','paste');await wait(()=>count('home-attachment-item').then(n=>n===1),'pasted screenshot');
 await files('home-task-composer','drop','drop.png');await wait(()=>count('home-attachment-item').then(n=>n===2),'dropped screenshot');
 await shot('home-paste-drop');
 const local=path.join(cache,'ComposerInbox');assert.equal(fs.readdirSync(local).length,1);const scopeDir=path.join(local,fs.readdirSync(local)[0]);assert.equal(fs.readdirSync(scopeDir).length,2);
 for(const item of fs.readdirSync(scopeDir)){assert(fs.readFileSync(path.join(scopeDir,item,'data.bin')).equals(png));assert(!fs.existsSync(path.join(scopeDir,item,'claimed')));}
 const context=await ev('window.vectrail.composerAttachmentContext("home",'+JSON.stringify(model)+')');assert(!context.imageSendReady);assert.equal(context.scopeKey,path.basename(scopeDir));
 assert(await ev('window.vectrail.composerStageAttachment("home","'+('0'.repeat(64))+'",{name:"x.png",mime:"image/png",bytes:new Uint8Array([1])}).then(()=>false,()=>true)'));
 const selector='document.querySelector("[data-testid=home-attachment-remove]")';
 await ev(selector+'.click();true');await wait(()=>count('home-attachment-item').then(n=>n===1),'one removed');await ev(selector+'.click();true');await wait(()=>count('home-attachment-item').then(n=>n===0),'all removed');
 await files('home-task-input','paste','bad.exe','application/octet-stream',Buffer.from('bad').toString('base64'));await wait(()=>ev('!!document.querySelector("[data-testid=home-attachment-tray] [role=alert]")'),'invalid extension error');assert.equal(requests,0);
 await shot('home-invalid-message');
 const session=await ev('window.vectrail.workbenchCreateSession('+JSON.stringify(model)+')');
 assert(await ev('window.vectrail.workbenchSend('+JSON.stringify({sessionId:session.id,prompt:'Must not send',mode:'discuss',modelSelection:model,composerAttachments:{scopeKey:context.scopeKey,ids:['not-real']}})+').then(()=>false,()=>true)'));
 assert(fs.readFileSync(path.join(root,'electron.log'),'utf8').includes('QA actual native attachment dialog requested'));
 console.log('PASS actual Home + native chooser fixture selection, decoded local thumbnail, paste/drop, size/type guard, scoped stored bytes, remove; unavailable model prevents outbound requests');
 await cmd('Page.reload');await wait(()=>exists('home-task-input'),'home after existing session');
 await wait(()=>ev('!document.querySelector("[data-testid=home-attachment]").disabled'),'native home text ready');
 await files('home-task-input','paste','notes.txt','text/plain',Buffer.from('ROUND4_REAL_TEXT_938: exact original short document').toString('base64'));
 await wait(()=>count('home-attachment-item').then(n=>n===1),'short text staged');
 await value('home-task-input','Read this actual text and check a web source');
 await wait(()=>ev('!document.querySelector("[data-testid=btn-home-start-agent]").disabled'),'text send enabled');await click('btn-home-start-agent');
 await wait(()=>ev('document.querySelector("[data-testid=workbench-conversation]")?.textContent.includes("Actual received text attachment")'),'actual approved native model response',45000);
 assert(textWire);assert.equal(requests,1);
 await shot('actual-text-delivery');
 await value('home-task-input','QA_SEARCH_UNAVAILABLE');await wait(()=>ev('!document.querySelector("[data-testid=btn-home-start-agent]").disabled'),'next search turn');await click('btn-home-start-agent');
 await wait(()=>ev('document.querySelector("[data-testid=workbench-conversation]")?.textContent.includes("No explicitly enabled public search provider configured")'),'actual unconfigured search error');assert.equal(requests,2);
 await value('home-task-input','QA_PRIVATE_URL');await wait(()=>ev('!document.querySelector("[data-testid=btn-home-start-agent]").disabled'),'next private turn');await click('btn-home-start-agent');
 await wait(()=>ev('document.querySelector("[data-testid=workbench-conversation]")?.textContent.includes("Public hostname without credentials")'),'actual private URL refusal');assert.equal(requests,3);
 await click('home-nav-settings');await click('settings-nav-providers');await wait(()=>exists('public-web-settings'),'actual public web settings');await wait(()=>ev('document.querySelector("[data-testid=public-web-settings]")?.textContent.includes("未配置搜索供应商")'),'actual unconfigured status');assert.equal(requests,3);await shot('actual-search-settings');await wait(()=>exists('full-pi-runtime-settings'),'real optional runtime settings');
 const runtimeStatus=await ev('window.vectrail.getFullPiRuntimeStatus()');assert.equal(runtimeStatus.selected,'minimal');assert.equal(runtimeStatus.platformVerified,true);assert.equal(runtimeStatus.downloadAllowed,false);assert.equal(runtimeStatus.activationAllowed,false);assert.equal(runtimeStatus.canDownload,false);assert.equal(runtimeStatus.downloadBytes,29967069);
 await wait(()=>ev(`(()=>{const x=document.querySelector('[data-testid=full-pi-runtime-settings]');return x?.textContent.includes('尚未安装')&&[...x.querySelectorAll('button')].some(b=>b.disabled&&b.textContent.includes('下载并启用'))})()`),'actual fail-closed runtime gate');
 assert(await ev("window.vectrail.downloadFullPiRuntime().then(()=>false,()=>true)"));assert.equal((await ev('window.vectrail.getFullPiRuntimeStatus()')).selected,'minimal');assert.equal(requests,3);await shot('actual-full-runtime-gate');
 await wait(()=>exists('media-capability-settings'),'actual media config panel');await click('media-capability-add');await wait(()=>exists('media-capability-model'),'actual add config');
 const imageModel='vp:'+encodeURIComponent(profile.id)+':qa-image';assert(await ev('(()=>{const el=document.querySelector("[data-testid=media-capability-model]");Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,'+JSON.stringify(imageModel)+');el.dispatchEvent(new Event("change",{bubbles:true}));return true})()'));await value('media-capability-sizes','32x24');await click('media-capability-save');await wait(()=>ev('window.vectrail.listMediaCapabilities().then(x=>x.length===1)'),'real saved config');mediaCap=(await ev('window.vectrail.listMediaCapabilities()'))[0].id;assert.equal(generated,0);await shot('actual-media-config');assert(await ev(`(()=>{const b=document.querySelector('button[aria-label="关闭设置窗口"]');if(!b)return false;b.click();return true})()`));await wait(async()=>!(await exists('settings-dialog')),'close actual settings');
 await shot('actual-text-and-web-status');console.log('PASS actual selected UTF-8 bytes delivered to bound local mock with explicit native approval; actual search unavailable and private URL refused, no public network');

 // Project scope is from actual saved current project, never arbitrary user path.
 const project=await ev('window.vectrail.createProjectWorkspace({name:"Attachment QA project"})');projects.push(project.filePath);
 await ev('window.vectrail.patchUiPreferences({"vectrail.workspaceMode.v1":"agent"})');await cmd('Page.reload');await wait(()=>exists('agent-studio-panel'),'director visible');
 const pctx=await ev('window.vectrail.composerAttachmentContext("project",'+JSON.stringify(model)+')');assert(pctx.scopeKey&&pctx.scopeKey!==context.scopeKey);
 await wait(()=>ev('!document.querySelector("[data-testid=director-attachment]").disabled'),'director plus');
 await ev('window.vectrail.agentDiscoverProvider("cloud",true)');await click('btn-agent-model-config');
 await wait(()=>ev('Array.from(document.querySelectorAll("[data-model-option]")).some(o=>o.dataset.modelOption==='+JSON.stringify(model)+')'),'director model catalog');
 await ev('Array.from(document.querySelectorAll("[data-model-option]")).find(o=>o.dataset.modelOption==='+JSON.stringify(model)+').click();true');await pause(150);
 await value('agent-prompt-input','Synthetic prompt only');
 await wait(()=>ev('!document.querySelector("[data-testid=btn-agent-send]").disabled'),'director text-only enabled with configured model');

 await files('agent-prompt-input','paste','director.png');await wait(()=>count('director-attachment-item').then(n=>n===1),'director paste');
 await wait(()=>ev('document.querySelector("[data-testid=director-attachment-item] img")?.naturalWidth===1'),'director preview decode');
 const projectScope=path.join(local,pctx.scopeKey);assert.equal(fs.readdirSync(projectScope).length,1);const record=fs.readdirSync(projectScope)[0];
 assert(fs.readFileSync(path.join(projectScope,record,'data.bin')).equals(png));assert(!fs.existsSync(path.join(projectScope,record,'claimed')));
 await value('agent-prompt-input','Must not send unsupported image');
 assert(await ev('document.querySelector("[data-testid=btn-agent-send]").disabled'));await shot('director-attachment-preview');
 assert(await ev('window.vectrail.composerRemoveAttachment("home",'+JSON.stringify(context.scopeKey)+','+JSON.stringify(record)+').then(()=>false,()=>true)'));
 await click('director-attachment-import');await wait(()=>count('director-attachment-item').then(n=>n===0),'actual media import removed staged item');await wait(()=>exists('director-attachment-import-receipt'),'actual asset receipt');await shot('director-local-asset-import');
 await wait(()=>ev('!document.querySelector("[data-testid=btn-agent-send]").disabled'),'director text-only re-enabled after removal');
 const snap=await ev('window.vectrail.getSnapshot()');assert.equal(snap.project.assets.length,1);assert.equal(snap.project.clips.length,0);assert(snap.isDirty);assert(fs.existsSync(snap.project.assets[0].path));await ev('window.vectrail.saveProjectDialog()');
 assert.equal(requests,3);console.log('PASS actual director paste, correct fresh project inbox, no cross-scope removal, unavailable model blocks direct image send; explicit local asset import, no timeline change, no model requests');
 const beforeGenerate=await ev('window.vectrail.getSnapshot()');assert(!beforeGenerate.isDirty);
 await value('agent-prompt-input','QA_GENERATE_MEDIA real original synthetic image');await wait(()=>ev('!document.querySelector("[data-testid=btn-agent-send]").disabled'),'actual native director ready');await click('btn-agent-send');
 await wait(()=>exists('btn-agent-commit-draft'),'actual generated draft awaits review',45000);
 assert.equal(generated,1);assert(draftAssetId);const unchanged=await ev('window.vectrail.getSnapshot()');assert.equal(unchanged.project.assets.length,beforeGenerate.project.assets.length);assert.equal(unchanged.project.clips.length,0);
 const jobFile=path.join(cache,'MediaJobs','jobs.json'),beforeCommit=JSON.parse(fs.readFileSync(jobFile,'utf8')).jobs;assert.equal(beforeCommit[0].state,'verified');assert(!beforeCommit[0].receipt.assetId);
 await shot('generated-draft-review');
 const archiveDir=path.join(path.dirname(project.filePath),'Assets','.media-staging'),archiveFile=path.join(archiveDir,'jobs.json'),archive=JSON.parse(fs.readFileSync(archiveFile,'utf8')).jobs[0];
 const archivedBytes=fs.readFileSync(path.join(archiveDir,archive.id+'.png'));assert.equal(archive.state,'verified');assert.equal(archive.artifactState,'available');assert.equal(archive.receipt.sha256,createHash('sha256').update(archivedBytes).digest('hex'));
 await click('btn-agent-discard-draft');await wait(()=>ev('window.vectrail.getSnapshot().then(s=>!s.isDirty&&s.project.clips.length===0)'),'first draft discarded');
 assert(fs.readFileSync(path.join(archiveDir,archive.id+'.png')).equals(archivedBytes));assert.equal(JSON.parse(fs.readFileSync(archiveFile,'utf8')).jobs[0].state,'verified');
 await ev('window.vectrail.removeMediaCapability('+JSON.stringify(mediaCap)+')');assert.equal((await ev('window.vectrail.listMediaCapabilities()')).length,0);
 await value('agent-prompt-input','QA_RECOVER_MEDIA recover retained local original without a generation API');await wait(()=>ev('!document.querySelector("[data-testid=btn-agent-send]").disabled'),'recover send enabled');await click('btn-agent-send');
 await wait(()=>exists('btn-agent-commit-draft'),'recovered actual draft',45000);
 assert.equal(generated,1);assert.equal((await ev('window.vectrail.getSnapshot()')).project.clips.length,0);await shot('recovered-draft-review');
 await click('btn-agent-commit-draft');await wait(()=>ev('window.vectrail.getSnapshot().then(s=>s.isDirty&&s.project.clips.some(c=>c.assetID==='+JSON.stringify(draftAssetId)+'))'),'actual generated material live after review');
 const resultArchive=JSON.parse(fs.readFileSync(archiveFile,'utf8')).jobs[0];assert.equal(resultArchive.state,'imported');assert.equal(resultArchive.receipt.assetId,draftAssetId);assert(fs.readFileSync(path.join(archiveDir,archive.id+'.png')).equals(archivedBytes));
 await shot('generated-live-unsaved');await ev('window.vectrail.saveProjectDialog()');assert(JSON.parse(fs.readFileSync(project.filePath,'utf8')).assets.some(a=>a.id===draftAssetId));
 assert.equal(requests,11);assert.equal(generated,1);console.log('PASS actual paid media generation→durable archive→discard→remove media capability→native-approved local recovery (zero repeat generation)→real draft→commit and save');

 await ev('window.vectrail.getFfmpegStatus()');await pause(2500);await closeNativeQaApp({child,cache,evaluate:ev,exe,projects});
 console.log('PASS actual clean normal exit; evidence '+root);
}catch(e){console.error(e.stack??e);process.exitCode=1;await cleanupFailedNativeQaApp(child).catch(()=>{});}
finally{ws?.close();log.end();mock.closeAllConnections();await new Promise(r=>mock.close(r));}
