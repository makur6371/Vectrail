import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {spawn,spawnSync} from 'node:child_process';import {once} from 'node:events';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {UserDataBackupService,verifyRestoredProfileIntegrity}=require('../dist-electron/main/backup/userDataBackup.cjs');
const {ProfileActivationService,ProfilePointerStore,PROFILE_POINTER}=require('../dist-electron/main/storage/profileActivation.js');
const {registerProfileActivationIpc,PROFILE_IPC}=require('../dist-electron/main/storage/profileActivationIpc.js');
const {BackupWriteLease}=require('../dist-electron/main/storage/backupWriteLease.js');
const profileMod=require.resolve('../dist-electron/main/storage/profileActivation.js');
const leaseMod=require.resolve('../dist-electron/main/storage/backupWriteLease.js');
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'vt-profile-integrity-'));const cleanup=[];t.after(async()=>{for(const fn of cleanup.reverse())await fn();await fs.rm(root,{recursive:true,force:true})});
 const old=path.join(root,'original-profile'),dest=path.join(root,'destination'),workspace=path.join(root,'project');
 await fs.mkdir(old);await fs.mkdir(dest);await fs.mkdir(workspace);
 const put=async(f,v)=>{await fs.mkdir(path.dirname(f),{recursive:true});await fs.writeFile(f,typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v))};
 const settings={autoSave:false,cloudAi:{apiKey:'FAKE LOCAL KEY',model:'mock',baseUrl:'https://example.invalid/v1'},pluginsEnabled:{'media-import':true}};
 await put(path.join(old,'Config/settings.json'),settings);await put(path.join(old,'Templates/user-templates.json'),[{name:'Mock',prompt:'Only synthetic'}]);await put(path.join(old,'Skills/test.md'),'# test');
 for(const d of ['Input','Assets','Output','Scripts','Cache','Temp'])await fs.mkdir(path.join(workspace,d));
 const media=path.join(workspace,'Input','source.mp4');await put(media,Buffer.alloc(2*1024*1024,77));await put(path.join(workspace,'Scripts','brief.md'),'brief');await put(path.join(workspace,'Output','render.mp4'),'fake output');
 const projectFile=path.join(workspace,'project.vectrail');await put(projectFile,{version:1,width:1920,height:1080,fps:30,workspace:{id:'p',name:'Synthetic',layoutVersion:1},assets:[{id:'media',path:media,kind:'video'}],videoTracks:[],audioTracks:[],clips:[]});
 const b=new UserDataBackupService({dataRoot:old,resolveProject:id=>({workspaceId:id,canonicalProjectPath:projectFile,managed:true,displayName:'Synthetic'}),acquire:()=>()=>{},registeredPlugins:()=>[{id:'media-import',version:'1.0.0'}]});
 const bp=await b.planBackup({selection:{categories:['settings','projects','templates','skills','plugins','scripts','outputs'],projects:['p']},destinationParent:dest}),bundle=await b.runBackup(bp.planId);
 const rp=await b.planRestore({bundle:bundle.directory,destinationParent:dest}),r=await b.runRestore(rp.planId);
 return{root,old,dest,ready:r.directory,project:r.projectPaths[0],data:path.join(r.directory,'Data'),originalSettings:JSON.stringify(settings),onCleanup:fn=>cleanup.push(fn),receipt:path.join(r.directory,'restore-receipt.json'),media:JSON.parse(await fs.readFile(r.projectPaths[0],'utf8')).assets[0].path,put};
}
function makeHost(root,{progress}={}){
 const lease=new BackupWriteLease(root,'desktop');let sealed=false,restarted=false;
 return {lease,status:()=>({sealed,restarted,busy:lease.busy}),proveIdle:()=>lease.inFlight===0,acquireExclusive(proof){return lease.acquireExclusive(()=>({verified:proof(),reasons:[]}))},sealWrites:async()=>{sealed=true;return()=>{sealed=false}},restart(release){assert(sealed);assert(lease.busy);restarted=true;release();lease.close()},verificationProgress:progress,close:()=>{if(!restarted)lease.close()}};
}
async function child(root){
 const script="const {BackupWriteLease}=require(process.argv[1]); const {processProfile}=require(process.argv[2]); const lease=new BackupWriteLease(process.argv[3],'cli');const p=processProfile(process.argv[3]);console.log(JSON.stringify(p)); process.stdin.on('data',()=>{lease.close();process.exit(0)});";
 const proc=spawn(process.execPath,['-e',script,leaseMod,profileMod,root],{stdio:['pipe','pipe','pipe']});
 let buf='',err='';proc.stderr.on('data',x=>err+=x);const profile=await new Promise((resolve,reject)=>{proc.stdout.on('data',d=>{buf+=d;if(buf.includes('\n'))resolve(JSON.parse(buf.split('\n')[0]))});proc.once('exit',c=>reject(Error('child exit '+c+': '+err)))});
 return{proc,profile,close:async()=>{if(proc.exitCode!==null)return;const done=once(proc,'exit');proc.stdin.write('close');await done;}};
}
const exists=async p=>fs.access(p).then(()=>true,()=>false);
test('restored integrity receipt binds every original, project, template, script, output; activation and rollback use actual common lease across separate processes',async t=>{
 const f=await fixture(t);const integrity=await verifyRestoredProfileIntegrity(f.ready);assert(integrity.files>=7);
 const h=makeHost(f.old),svc=new ProfileActivationService(new ProfilePointerStore(f.old),h);f.onCleanup(()=>h.close());
 const other=await child(f.old);f.onCleanup(()=>other.close());assert.equal(other.profile.dataRoot,f.old);
 const p=svc.prepareActivation(f.ready);await assert.rejects(svc.confirm(p.id,true),/Another writer/);assert(!await exists(path.join(f.old,PROFILE_POINTER)));
 await other.close();const fresh=svc.prepareActivation(path.dirname(f.ready));assert.equal(await svc.confirm(fresh.id,true),true);
 const activated=await child(f.old);assert.equal(activated.profile.dataRoot,f.data);await activated.close();
 assert.equal(await fs.readFile(path.join(f.old,'Config/settings.json'),'utf8'),f.originalSettings);
 const h2=makeHost(f.old),rollback=new ProfileActivationService(new ProfilePointerStore(f.old),h2);const prev=rollback.prepareRollback();assert.equal(await rollback.confirm(prev.id,true),true);
 const restored=await child(f.old);assert.equal(restored.profile.dataRoot,f.old);await restored.close();assert(await exists(f.media));
});
test('tampered same-size asset, template, script, output, project refs, missing file/symlink/new file all refuse activation; pointer unmodified',async t=>{
 const f=await fixture(t),h=makeHost(f.old),svc=new ProfileActivationService(new ProfilePointerStore(f.old),h);f.onCleanup(()=>h.close());
 const files=[f.media,path.join(f.data,'Templates/user-templates.json'),path.join(path.dirname(f.project),'Scripts/brief.md'),path.join(path.dirname(f.project),'Output/render.mp4')];
 for(const file of files){const before=await fs.readFile(file),changed=Buffer.from(before);changed[0]^=1;await fs.writeFile(file,changed);const p=svc.prepareActivation(f.ready);await assert.rejects(svc.confirm(p.id,true),/checksum/i);await fs.writeFile(file,before);assert(!await exists(path.join(f.old,PROFILE_POINTER)));assert.equal(h.status().sealed,false)}
 const pr=await fs.readFile(f.project);const invalid=JSON.parse(pr);invalid.assets[0].path=path.join(f.old,'Config/settings.json');await fs.writeFile(f.project,JSON.stringify(invalid));let p=svc.prepareActivation(f.ready);await assert.rejects(svc.confirm(p.id,true),/project changed/);await fs.writeFile(f.project,pr);
 const before=await fs.readFile(f.media);await fs.unlink(f.media);p=svc.prepareActivation(f.ready);await assert.rejects(svc.confirm(p.id,true),/missing/i);await fs.symlink(path.join(f.old,'Config/settings.json'),f.media);p=svc.prepareActivation(f.ready);await assert.rejects(svc.confirm(p.id,true),/symlink/i);await fs.unlink(f.media);await fs.writeFile(f.media,before);
 const extra=path.join(path.dirname(f.project),'Scripts','unexpected.txt');await fs.writeFile(extra,'not restored');p=svc.prepareActivation(f.ready);await assert.rejects(svc.confirm(p.id,true),/Unexpected restored file/);await fs.unlink(extra);
 assert(!await exists(path.join(f.old,PROFILE_POINTER)));assert.equal(await fs.readFile(path.join(f.old,'Config/settings.json'),'utf8'),f.originalSettings);
});
test('receipt inventory tamper and cancellation during stream verification fail safely, retry succeeds',async t=>{
 const f=await fixture(t);let svc,stop=false;const h=makeHost(f.old,{progress:v=>{if(stop&&v.bytesDone>0)svc.cancelVerification()}});svc=new ProfileActivationService(new ProfilePointerStore(f.old),h);f.onCleanup(()=>h.close());
 const inventory=path.join(f.ready,'restore-integrity.json'),before=await fs.readFile(inventory);await fs.appendFile(inventory,' ');let p=svc.prepareActivation(f.ready);await assert.rejects(svc.confirm(p.id,true),/manifest changed/);await fs.writeFile(inventory,before);
 stop=true;p=svc.prepareActivation(f.ready);assert.equal(await svc.confirm(p.id,true),false);assert(!await exists(path.join(f.old,PROFILE_POINTER)));assert.equal(h.status().sealed,false);assert.equal(h.status().busy,false);
 stop=false;p=svc.prepareActivation(f.ready);assert.equal(await svc.confirm(p.id,true),true);
});
test('chooser and native confirmation reentry rejected; decline/error clears preview; isolated pinned status',async t=>{
 const f=await fixture(t),h=makeHost(f.old),svc=new ProfileActivationService(new ProfilePointerStore(f.old),h);f.onCleanup(()=>h.close());
 let choose,approve,failConfirm,confirmCalls=0;
 const handlers=new Map();registerProfileActivationIpc(svc,{handle:(n,fn)=>handlers.set(n,fn),assertTrustedSender:e=>{if(e!=='trusted')throw Error('untrusted')},pickRestoredRoot:()=>new Promise(r=>{choose=r}),confirm:()=>{confirmCalls++;return new Promise((r,j)=>{approve=r;failConfirm=j})},status:()=>({mode:'isolated',dataRoot:'/fake/qa',rollbackAvailable:false})});
 const call=n=>handlers.get(n)('trusted');assert.equal(call(PROFILE_IPC.status).mode,'isolated');
 const first=call(PROFILE_IPC.activate);await assert.rejects(call(PROFILE_IPC.activate),/existing/);choose(f.ready);while(!approve)await new Promise(r=>setTimeout(r,1));await assert.rejects(call(PROFILE_IPC.rollback),/existing/);failConfirm(Error('dialog failed'));await assert.rejects(first,/dialog failed/);
 approve=undefined;const second=call(PROFILE_IPC.activate);choose(f.ready);while(!approve)await new Promise(r=>setTimeout(r,1));approve(false);assert.equal(await second,false);assert.equal(confirmCalls,2);assert(!await exists(path.join(f.old,PROFILE_POINTER)));
});
