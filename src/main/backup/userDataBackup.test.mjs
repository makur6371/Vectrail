import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import { UserDataBackupService,CATEGORIES } from './userDataBackup.cjs';
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'vt-data-proof-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const data=path.join(root,'appdata'),dest=path.join(root,'destination');await fs.mkdir(data);await fs.mkdir(dest);
 const put=async(f,v)=>{await fs.mkdir(path.dirname(f),{recursive:true});await fs.writeFile(f,typeof v==='string'?v:JSON.stringify(v))};
 const settings={autoSave:true,magicAnimated:false,cloudAi:{baseUrl:'https://example.test/v1',apiKey:'sk-DO_NOT_COPY_12345678',asrApiKey:'DO_NOT_COPY_ASR',model:'example'},providerDirectory:{profiles:[{id:'p',name:'Mock API',baseUrl:'https://example.test/v1',protocol:'openai-chat',authKind:'api-key',models:['x','y'],encrypted:'DO_NOT_COPY_CIPHERTEXT'}]},pluginsEnabled:{'media-import':true},mediaImport:{cookiesFilePath:'C:\\secret.txt',downloadDir:'/home/private/downloads',preferredEngine:'auto',concurrentDownloads:2,publicFallbackConsent:'granted'}};
 const putData=(p,v)=>put(path.join(data,p),v);
 await putData('Config/settings.json',settings);await putData('Config/ui-preferences.json',{version:1,values:{'vectrail.locale.v1':'zh','vectrail.theme.v1':'grey','vectrail.agentChatWidth':'350','vectrail.workbench.session.v1':'old-session'}});await putData('Config/shortcuts.json',{playPause:'Space'});await putData('Templates/user-templates.json',[{name:'Demo',prompt:'Original style'}]);
 await putData('Skills/demo.md','# Demo skill');await putData('Skills/.env.md','DO_NOT_COPY_ENV');await putData('Toolchain/ffmpeg/active.json',{mode:'managed',version:'8.0',binDir:'/home/private/ffmpeg'});
 await putData('AgentSessions/sessions.json',[{id:'s',status:'running',projectKey:'/home/private/a',externalSessionId:'external-123',items:[{kind:'user',text:'apiKey=sk-DO_NOT_COPY_12345678'}]}]);
 await putData('AgentSessions/durable-v1/pages/session-page-'+'a'.repeat(64)+'.json',{version:1,payload:{status:'waiting_approval',apiKey:'DO_NOT_COPY'}});
 await putData('WorkMemory/'+('a'.repeat(64))+'.json',{scope:{kind:'home',homeId:'supervisor'},tasks:[{status:'running',brief:'Synthetic long task'}]});
 await putData('SupervisorWorkbench/home-notifications.json',{version:1,rows:[{kind:'saved',id:'synthetic-notification'}]});
 await putData('SupervisorWorkbench/task-activity.json',{version:1,events:[{kind:'running',source:'trusted-task',eventId:'synthetic-activity'}]});
 await putData('SupervisorWorkbench/home-sessions.json',[{id:'home',binding:{providerId:'p'},messages:[{content:'See /home/private/image.png'}]}]);
 await putData('SupervisorWorkbench/index/supervisor-index.json',{tasks:[{state:'running',instruction:'token=DO_NOT_COPY'}]});
 await putData('Recovery/recovery-'+'b'.repeat(64)+'.json',{filePath:'/home/private/project.vectrail',project:{assets:[]},title:'Recovery'});await putData('SpecialistWorkbench/12345678-1234-1234-1234-123456789abc.json',{status:'committing'});
 await putData('Plugins/media-import/bin/yt-dlp.exe','DO_NOT_COPY_BINARY');await putData('Voiceovers/v.wav','referenced synthesis');
 const shared=path.join(data,'Voiceovers','v.wav'),refs=new Map();
 for(const id of ['first','second']){const r=path.join(root,id);for(const n of ['Input','Assets','Output','Scripts','Cache','Temp'])await fs.mkdir(path.join(r,n),{recursive:true});
   const asset=path.join(r,'Input','same.png');await put(asset,'image-'+id);await put(path.join(r,'Output','final.mp4'),'synthetic output-'+id);await put(path.join(r,'Scripts','brief.md'),'brief '+id);await put(path.join(r,'Cache','proxy.mp4'),'DO_NOT_COPY_PROXY');
   const p=path.join(r,'project.vectrail');await put(p,{version:1,width:1920,height:1080,fps:30,workspace:{id,name:id,layoutVersion:1},assets:[{id:'asset',path:asset,kind:'image'},{id:'shared',path:shared,kind:'audio',playablePath:'oldproxy'}],videoTracks:[],audioTracks:[],clips:[]});refs.set(id,{workspaceId:id,canonicalProjectPath:p,managed:true,displayName:id});
 }
 let busy=false,lease=false,progress=[];
 let service;service=new UserDataBackupService({dataRoot:data,resolveProject:id=>refs.get(id),isIdle:()=>!busy,acquire:()=>{if(lease)throw Error('lease');lease=true;return()=>{lease=false}},registeredPlugins:()=>[{id:'media-import',version:'1.0.0'}],readPreferences:()=>({'vectrail.theme.v1':'light','vectrail.agentPreviewLeft':'1','unrelated-secret':'DO_NOT_COPY'}),progress:x=>progress.push(x)});
 const args={selection:{projects:['first','second'],categories:CATEGORIES},destinationParent:dest,approvedExternal:[shared]};
 return {root,data,dest,shared,refs,service,args,progress,setBusy:v=>{busy=v},put};
}
test('all selected categories, two projects, referenced generated asset dedup, safe restore',async t=>{
 const f=await fixture(t),plan=await f.service.planBackup(f.args);assert.equal(Object.keys(plan.byCategory).length,9);assert(plan.restoreBytes>plan.bytes);
 const b=await f.service.runBackup(plan.planId);assert.equal(b.status,'completed');const m=JSON.parse(await fs.readFile(path.join(b.directory,'manifest.json'),'utf8'));assert.equal(m.projects.length,2);assert.equal(m.files.filter(e=>e.path.startsWith('Objects/')).length,3);
 const plan2=await f.service.planRestore({bundle:b.directory,destinationParent:f.dest});const r=await f.service.runRestore(plan2.planId);assert.equal(r.status,'completed');assert.equal(r.projectPaths.length,2);
 const s=JSON.parse(await fs.readFile(path.join(r.directory,'Data/Config/settings.json'),'utf8'));assert.equal(s.providerDirectory.profiles[0].enabled,false);assert.equal(s.cloudAi.apiKey,'');assert.equal(s.pluginsEnabled['media-import'],false);
 const prefs=JSON.parse(await fs.readFile(path.join(r.directory,'Data/Config/ui-preferences.json'),'utf8'));assert.equal(prefs.values['vectrail.locale.v1'],'zh');assert.equal(prefs.values['vectrail.theme.v1'],'dark');assert(!prefs.values['vectrail.workbench.session.v1']);assert.equal(s.workspaceProjects.length,2);for(const p of r.projectPaths){const pr=JSON.parse(await fs.readFile(p,'utf8'));assert.equal(pr.workspace.layoutVersion,1);assert.equal(await fs.readFile(pr.assets[1].path,'utf8'),'referenced synthesis');assert(pr.assets[0].path.startsWith(r.directory));assert((await fs.readFile(path.join(path.dirname(p),'Output','final.mp4'),'utf8')).startsWith('synthetic output'));assert((await fs.readFile(path.join(path.dirname(p),'Scripts','brief.md'),'utf8')).startsWith('brief'))}
 const history=await fs.readFile(path.join(r.directory,'Data/BackupHistory/ordinary-legacy.json'),'utf8');assert(history.includes('interrupted'));assert(!history.includes('DO_NOT_COPY'));assert(!history.includes('/home/private'));assert(!history.includes('external-123'));
 const noticeArchive=JSON.parse(await fs.readFile(path.join(r.directory,'Data/BackupHistory/supervisor-notifications.json'),'utf8'));assert.equal(noticeArchive.rows[0].kind,'saved');await assert.rejects(fs.access(path.join(r.directory,'Data/SupervisorWorkbench/home-notifications.json')));
 const activityArchive=JSON.parse(await fs.readFile(path.join(r.directory,'Data/BackupHistory/supervisor-task-activity.json'),'utf8'));assert.equal(activityArchive.events[0].eventId,'synthetic-activity');await assert.rejects(fs.access(path.join(r.directory,'Data/SupervisorWorkbench/task-activity.json')));
 const rawSettings=await fs.readFile(path.join(f.data,'Config/settings.json'),'utf8');assert(rawSettings.includes('DO_NOT_COPY_CIPHERTEXT'));
 for(const e of m.files){assert(!e.path.includes('proxy'));assert(!e.path.includes('yt-dlp'));assert(!e.path.includes('.env'))}
 const rr=await f.service.planRestore({bundle:b.directory,destinationParent:f.dest});const r2=await f.service.runRestore(rr.planId);assert.notEqual(r.directory,r2.directory)
});
test('unapproved/missing external media blocks preview',async t=>{const f=await fixture(t);await assert.rejects(f.service.planBackup({...f.args,approvedExternal:[]}),/Unapproved/);await fs.unlink(f.shared);await assert.rejects(f.service.planBackup(f.args));assert.deepEqual(await fs.readdir(f.dest),[])});
test('stale source bytes after preview aborts backup and no partial stage',async t=>{const f=await fixture(t),p=await f.service.planBackup(f.args);await fs.appendFile(f.shared,'changed');await assert.rejects(f.service.runBackup(p.planId),/changed/);assert.deepEqual(await fs.readdir(f.dest),[])});
test('tamper, missing entry, traversal, symlink blocked before restore',async t=>{
 const f=await fixture(t),p=await f.service.planBackup(f.args),b=await f.service.runBackup(p.planId);const manifestPath=path.join(b.directory,'manifest.json'),m=JSON.parse(await fs.readFile(manifestPath,'utf8'));
 const original=m.files.find(e=>e.path.startsWith('Objects/')),fp=path.join(b.directory,original.path),data=await fs.readFile(fp);
 const corrupt=Buffer.from(data);corrupt[0]^=1;await fs.writeFile(fp,corrupt);const r=await f.service.planRestore({bundle:b.directory,destinationParent:f.dest});await assert.rejects(f.service.runRestore(r.planId),/checksum/);
 await fs.unlink(fp);await assert.rejects(f.service.planRestore({bundle:b.directory,destinationParent:f.dest}));await fs.symlink(f.shared,fp);await assert.rejects(f.service.planRestore({bundle:b.directory,destinationParent:f.dest}),/Symlink/);await fs.unlink(fp);await fs.writeFile(fp,data);
 const bad=structuredClone(m);bad.files[0].path='Data/Config/../../bad.json';await fs.writeFile(manifestPath,JSON.stringify(bad));await assert.rejects(f.service.planRestore({bundle:b.directory,destinationParent:f.dest}),/Invalid manifest|Unsafe/);
 assert((await fs.readdir(f.dest)).every(n=>n===path.basename(path.dirname(b.directory))))
});
test('explicit cancellation, busy guard, cancelled plan, independent original files',async t=>{
 const f=await fixture(t);f.setBusy(true);await assert.rejects(f.service.planBackup(f.args),/busy/);f.setBusy(false);
 const p=await f.service.planBackup(f.args);assert(f.service.cancelPlan(p.planId));await assert.rejects(f.service.runBackup(p.planId),/expired/);
 let service;service=new UserDataBackupService({dataRoot:f.data,resolveProject:id=>f.refs.get(id),acquire:()=>()=>{},progress:x=>{if(x.phase==='copying')service.cancel(x.operationId)}});
 const q=await service.planBackup(f.args),b=await service.runBackup(q.planId);assert.equal(b.status,'cancelled');assert.deepEqual(await fs.readdir(f.dest),[]);assert.equal(await fs.readFile(f.shared,'utf8'),'referenced synthesis')
});
test('permission/storage error rejects missing or non-directory destination',async t=>{const f=await fixture(t);await assert.rejects(f.service.planBackup({...f.args,destinationParent:f.shared}),/directory/);await assert.rejects(f.service.planBackup({...f.args,destinationParent:path.join(f.root,'missing')}));assert.deepEqual(await fs.readdir(f.dest),[])});
test('remote pointer explicit and never auto-fetched; signed links fail',async t=>{
 const f=await fixture(t),project=f.refs.get('first').canonicalProjectPath,p=JSON.parse(await fs.readFile(project,'utf8'));p.assets.push({id:'remote',kind:'video',path:'https://example.invalid/demo.mp4'});await f.put(project,p);
 await assert.rejects(f.service.planBackup(f.args),/pointer-only/);
 const bp=await f.service.planBackup({...f.args,selection:{...f.args.selection,allowExternalPointers:true}});assert(bp.issues.some(i=>i.code==='REMOTE_POINTER'));
 const b=await f.service.runBackup(bp.planId),rp=await f.service.planRestore({bundle:path.dirname(b.directory),destinationParent:f.dest}),r=await f.service.runRestore(rp.planId);
 const rec=JSON.parse(await fs.readFile(path.join(r.directory,'restore-receipt.json'),'utf8'));assert.equal(rec.remotePointers[0].pointer,'https://example.invalid/demo.mp4');const restored=JSON.parse(await fs.readFile(r.projectPaths[0],'utf8'));assert(restored.assets[2].path.endsWith('.missing'));await assert.rejects(fs.access(restored.assets[2].path));
 p.assets[2].path='https://example.invalid/demo.mp4?apiKey=SECRET';await f.put(project,p);await assert.rejects(f.service.planBackup({...f.args,selection:{...f.args.selection,allowExternalPointers:true}}),/Signed/);
});
test('actual destination write failure leaves no backup',async t=>{
 const f=await fixture(t);
 // POSIX permissions are exercised as before. NTFS ACL behavior on the hosted
 // runner did not actually deny mkdtemp despite a successful icacls command;
 // never equate chmod/icacls success with a denied write on Windows.
 if(process.platform!=='win32'&&process.getuid?.()!==0){
  await fs.chmod(f.dest,0o500);try{await assert.rejects(f.service.planBackup(f.args),/EACCES|permission/i)}finally{await fs.chmod(f.dest,0o700)}
 }
 // A real destination storage failure after an otherwise valid preview,
 // independently reproducible on both POSIX and Windows. No ACL changes.
 // Replace only the empty per-test destination with a caller-owned file.
 assert.equal(path.dirname(f.dest),f.root);assert(path.basename(f.root).startsWith('vt-data-proof-'));assert.equal(path.basename(f.dest),'destination');
 const plan=await f.service.planBackup(f.args),parked=path.join(f.root,'destination-original');
 assert.deepEqual(await fs.readdir(f.dest),[]);await assert.rejects(fs.lstat(parked),{code:'ENOENT'});
 await fs.rename(f.dest,parked);const marker=Buffer.from('synthetic destination obstruction; must never be overwritten');let created=false;
 const blocked=e=>['ENOTDIR','ENOENT','EEXIST','EINVAL','EPERM','EACCES'].includes(e?.code);
 try{
  await fs.writeFile(f.dest,marker,{flag:'wx'});created=true;
  // Fail closed if the actual filesystem does not reject the attempted create.
  await assert.rejects(fs.mkdtemp(path.join(f.dest,'write-probe-')),blocked);
  await assert.rejects(f.service.runBackup(plan.planId),blocked);
  assert.deepEqual(await fs.readFile(f.dest),marker);assert.deepEqual(await fs.readdir(parked),[]);
  assert.equal((await fs.readdir(f.root)).some(n=>n.startsWith('Vectrail-backup-')),false);
 }finally{
  if(created){assert.deepEqual(await fs.readFile(f.dest),marker);await fs.unlink(f.dest)}
  await fs.rename(parked,f.dest);
 }
 assert.deepEqual(await fs.readdir(f.dest),[]);
});
test('bounded data overview and actual read-only restored history',async t=>{
 const f=await fixture(t),{inspectDataOverview,listRestoredHistory,readRestoredHistory}=await import('./userDataBackup.cjs');
 const overview=await inspectDataOverview({dataRoot:f.data,defaultProjectRoot:f.root,electronPreferencesRoot:f.data});assert(overview.usage.some(x=>x.id==='generated'&&x.kind==='project'&&x.bytes>0));assert(overview.usage.some(x=>x.id==='projects'&&x.status==='unknown'));
 const p=await f.service.planBackup(f.args),b=await f.service.runBackup(p.planId),rp=await f.service.planRestore({bundle:b.directory,destinationParent:f.dest}),r=await f.service.runRestore(rp.planId);
 const records=await listRestoredHistory(r.directory);assert(records.some(x=>x.name==='ordinary-legacy.json'));assert(records.some(x=>x.name==='work-memory-'+('a'.repeat(64))+'.json'));const work=await readRestoredHistory(r.directory,'work-memory-'+('a'.repeat(64))+'.json');assert.equal(work.tasks[0].status,'interrupted');await assert.rejects(fs.stat(path.join(r.directory,'Data/WorkMemory')),/ENOENT/);const page=await readRestoredHistory(r.directory,'ordinary-legacy.json');assert.equal(page[0].status,'interrupted');await assert.rejects(readRestoredHistory(r.directory,'../../settings.json'),/Invalid history/);
});
test('IPC opaque native grants, untrusted sender refusal, explicit confirm',async t=>{
 const f=await fixture(t);const {registerBackupIpc,BACKUP_IPC}=await import('./backupIpc.ts');
 const handlers=new Map();let confirmed=false,dialogs=0;registerBackupIpc({dataRoot:f.data,defaultProjectRoot:f.root,electronPreferencesRoot:f.data,resolveProject:id=>f.refs.get(id),acquire:()=>()=>{},assertTrustedSender:event=>{if(event!=='trusted')throw Error('Untrusted sender')},
 handle:(channel,fn)=>handlers.set(channel,fn),pickDirectory:async()=>{dialogs++;return f.dest},pickExternalFiles:async()=>[f.shared],confirm:async()=>confirmed});
 const invoke=(name,...args)=>handlers.get(name)('trusted',...args);
 assert.throws(()=>handlers.get(BACKUP_IPC.pickDestination)('unsafe'),/Untrusted/);assert.equal(dialogs,0);
 await assert.rejects(invoke(BACKUP_IPC.planBackup,f.args.selection,f.dest),/Choose files/);
 const d=await invoke(BACKUP_IPC.pickDestination),e=await invoke(BACKUP_IPC.pickExternal),p=await invoke(BACKUP_IPC.planBackup,{...f.args.selection,externalMediaIds:[e.id]},d.id);
 const cancelled=await invoke(BACKUP_IPC.runBackup,p.planId);assert.equal(cancelled.status,'cancelled');assert.deepEqual(await fs.readdir(f.dest),[]);
 const d2=await invoke(BACKUP_IPC.pickDestination),e2=await invoke(BACKUP_IPC.pickExternal),p2=await invoke(BACKUP_IPC.planBackup,{...f.args.selection,externalMediaIds:[e2.id]},d2.id);confirmed=true;
 assert.equal((await invoke(BACKUP_IPC.runBackup,p2.planId)).status,'completed');
});
test('IPC rejects concurrent previews and duplicate confirmation; approval error releases lock',async t=>{
 const f=await fixture(t);const {registerBackupIpc,BACKUP_IPC}=await import('./backupIpc.ts');const handlers=new Map();
 let resolveConfirm,rejectConfirm,confirmStarted=false;
 const confirmation=new Promise((resolve,reject)=>{resolveConfirm=resolve;rejectConfirm=reject});
 registerBackupIpc({dataRoot:f.data,defaultProjectRoot:f.root,electronPreferencesRoot:f.data,resolveProject:id=>f.refs.get(id),acquire:()=>()=>{},assertTrustedSender:()=>{},
 handle:(ch,fn)=>handlers.set(ch,fn),pickDirectory:async()=>f.dest,pickExternalFiles:async()=>[f.shared],confirm:()=>{confirmStarted=true;return confirmation}});
 const invoke=(name,...args)=>handlers.get(name)('trusted',...args);
 const d=await invoke(BACKUP_IPC.pickDestination),e=await invoke(BACKUP_IPC.pickExternal),d2=await invoke(BACKUP_IPC.pickDestination),e2=await invoke(BACKUP_IPC.pickExternal);
 assert.equal(d.displayName,f.dest);assert.equal(e.displayName,path.basename(f.shared));
 const plan=invoke(BACKUP_IPC.planBackup,{...f.args.selection,externalMediaIds:[e.id]},d.id);
 await assert.rejects(invoke(BACKUP_IPC.planBackup,{...f.args.selection,externalMediaIds:[e2.id]},d2.id),/Finish or cancel/);
 const p=await plan,run=invoke(BACKUP_IPC.runBackup,p.planId);
 while(!confirmStarted)await new Promise(r=>setTimeout(r,1));
 await assert.rejects(invoke(BACKUP_IPC.runBackup,p.planId),/No matching/);
 await assert.rejects(invoke(BACKUP_IPC.planBackup,{...f.args.selection,externalMediaIds:[e2.id]},d2.id),/Finish or cancel/);
 assert.equal(invoke(BACKUP_IPC.cancelPlan,p.planId),false);rejectConfirm(Error('Native confirmation failed'));await assert.rejects(run,/Native confirmation failed/);resolveConfirm(false);
 const second=await invoke(BACKUP_IPC.planBackup,{...f.args.selection,externalMediaIds:[e2.id]},d2.id);
 assert(invoke(BACKUP_IPC.cancelPlan,second.planId));assert.deepEqual(await fs.readdir(f.dest),[]);
});
test('P1 recovery status delegated to actual host; absent callback is unknown',async t=>{
 const f=await fixture(t),{inspectDataOverview}=await import('./userDataBackup.cjs');
 const p={dataRoot:f.data,defaultProjectRoot:f.root,electronPreferencesRoot:f.data};
 assert.equal((await inspectDataOverview(p)).recoveryAvailable,undefined);
 assert.equal((await inspectDataOverview({...p,recoveryAvailable:()=>true})).recoveryAvailable,true);
});
