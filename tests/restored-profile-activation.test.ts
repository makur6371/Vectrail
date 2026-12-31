import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import ts from 'typescript';
import {describe,it,expect} from 'vitest';
import {UserDataBackupService} from '../src/main/backup/userDataBackup.cjs';
import {ProfilePointerStore,ProfileActivationService,processProfile,PROFILE_POINTER} from '../src/main/storage/profileActivation';
import {registerProfileActivationIpc,PROFILE_IPC} from '../src/main/storage/profileActivationIpc';
async function fixture(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-profile-')),old=path.join(root,'default-profile'),dest=path.join(root,'restored');
 fs.mkdirSync(old);fs.mkdirSync(dest);fs.mkdirSync(path.join(old,'Config'));const oldSettings=JSON.stringify({autoSave:false,cloudAi:{baseUrl:'https://mock.invalid/v1',apiKey:'FAKE_LOCAL_TEST_ONLY',model:'mock'},pluginsEnabled:{'media-import':true}});
 fs.writeFileSync(path.join(old,'Config','settings.json'),oldSettings);fs.mkdirSync(path.join(old,'AgentSessions'));fs.writeFileSync(path.join(old,'AgentSessions','sessions.json'),JSON.stringify([{id:'historic',status:'running'}]));
 const backup=new UserDataBackupService({dataRoot:old,resolveProject:()=>{throw Error('No projects selected in fixture')},isIdle:()=>true,acquire:()=>()=>{},registeredPlugins:()=>[{id:'media-import',version:'1.0.0'}]});
 const plan=await backup.planBackup({selection:{projects:[],categories:['settings','histories','plugins']},destinationParent:dest});
 const bundle=await backup.runBackup(plan.planId),r=await backup.planRestore({bundle:bundle.directory!,destinationParent:dest}),restored=await backup.runRestore(r.planId);
 const ready=restored.directory!,data=path.join(ready,'Data');
 // Fresh child Node process evaluates exactly the same profile resolver. This
 // proves the next normal startup rather than mutating process.env in place.
 const build=path.join(root,'transpile');fs.mkdirSync(build);
 for(const file of ['profileActivation','durableJson']){const source=fs.readFileSync(path.resolve('src/main/storage/'+file+'.ts'),'utf8');fs.writeFileSync(path.join(build,file+'.js'),ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText);}
 fs.writeFileSync(path.join(build,'child.js'),"const p=require('./profileActivation').processProfile(process.argv[2],process.argv[3]); console.log(JSON.stringify(p));");
 const launch=(override?:string)=>{const result=spawnSync(process.execPath,[path.join(build,'child.js'),old,...(override?[override]:[])],{encoding:'utf8'});if(result.status!==0)throw Error(result.stderr);return JSON.parse(result.stdout);};
 return {root,old,ready,data,oldSettings,launch,close:()=>fs.rmSync(root,{recursive:true,force:true})};
}
function host(){let exclusive=false,sealed=false,restarts=0,idle=true;return {state:()=>({exclusive,sealed,restarts}),setIdle:(v:boolean)=>{idle=v;},proveIdle:()=>idle,acquireExclusive(proveIdle:()=>boolean){if(exclusive||!proveIdle())throw Error('writer busy');exclusive=true;return()=>{exclusive=false;}},sealWrites:async()=>{sealed=true;return()=>{sealed=false;}},restart(release:()=>void){expect(sealed).toBe(true);expect(exclusive).toBe(true);restarts++;release();}};}
describe('Restored data profile activation',()=>{
 it('activates an actual schema2 backup restore, persists across independent process restart, preserves old data, rolls back',async()=>{
  const f=await fixture();try{
   const store=new ProfilePointerStore(f.old),h=host(),service=new ProfileActivationService(store,h);
   expect(f.launch().dataRoot).toBe(f.old);expect(processProfile(f.old).dataRoot).toBe(f.old);
   const preview=service.prepareActivation(f.ready);expect(preview.dataRoot).toBe(f.data);expect(preview.credentials).toBe('reauthorize');
   expect(await service.confirm(preview.id,true)).toBe(true);expect(h.state().restarts).toBe(1);expect(processProfile(f.old).dataRoot).toBe(f.old);
   expect(f.launch().dataRoot).toBe(f.data);expect(f.launch().mode).toBe('restored');expect(f.launch(path.join(f.root,'isolated')).mode).toBe('isolated');
   expect(JSON.parse(fs.readFileSync(path.join(f.data,'Config','settings.json'),'utf8')).cloudAi.apiKey).toBe('');
   expect(fs.existsSync(path.join(f.data,'AgentSessions'))).toBe(false);expect(fs.existsSync(path.join(f.data,'BackupHistory','ordinary-legacy.json'))).toBe(true);
   expect(fs.readFileSync(path.join(f.old,'Config','settings.json'),'utf8')).toBe(f.oldSettings);
   // A new process/user may now write its own new settings; startup does not
   // re-sanitize deliberate post-activation changes.
   fs.mkdirSync(path.join(f.data,'AgentSessions'));fs.writeFileSync(path.join(f.data,'AgentSessions','sessions.json'),'[]');
   expect(f.launch().dataRoot).toBe(f.data);
   const rollback=new ProfileActivationService(new ProfilePointerStore(f.old),host()),p=rollback.prepareRollback();expect(p.dataRoot).toBe(f.old);expect(await rollback.confirm(p.id,true)).toBe(true);
   expect(f.launch().dataRoot).toBe(f.old);expect(fs.existsSync(path.join(f.data,'AgentSessions','sessions.json'))).toBe(true);expect(fs.readFileSync(path.join(f.old,'Config','settings.json'),'utf8')).toBe(f.oldSettings);
  }finally{f.close();}
 },30000);
 it('trusted picker/denial, busy lock and changed receipt fail without pointer overwrite; isolated activation rejected',async()=>{
  const f=await fixture();try{
   const h=host(),store=new ProfilePointerStore(f.old),svc=new ProfileActivationService(store,h),handlers=new Map<string,(e:unknown)=>unknown>();let picks=0,approval=false;
   registerProfileActivationIpc(svc,{handle:(k,fn)=>{handlers.set(k,fn);},assertTrustedSender:e=>{if(e!=='trusted')throw Error('untrusted');},pickRestoredRoot:async()=>{picks++;return f.ready;},confirm:async()=>approval});
   expect(()=>handlers.get(PROFILE_IPC.activate)!('other')).toThrow(/untrusted/);expect(picks).toBe(0);
   expect(await handlers.get(PROFILE_IPC.activate)!('trusted')).toBe(false);expect(fs.existsSync(path.join(f.old,PROFILE_POINTER))).toBe(false);
   h.setIdle(false);approval=true;await expect(handlers.get(PROFILE_IPC.activate)!('trusted')).rejects.toThrow(/busy/);h.setIdle(true);
   const p=svc.prepareActivation(f.ready),file=path.join(f.ready,'restore-receipt.json');fs.appendFileSync(file,' ');
   await expect(svc.confirm(p.id,true)).rejects.toThrow(/changed/);expect(h.state()).toEqual({exclusive:false,sealed:false,restarts:0});expect(fs.existsSync(path.join(f.old,PROFILE_POINTER))).toBe(false);
   expect(()=>new ProfileActivationService(store,h,true).prepareActivation(f.ready)).toThrow(/isolated/);
  }finally{f.close();}
 },30000);
 it('rejects unexpected runtime data, enabled provider/plugin, link or tampered active pointer',async()=>{
  const f=await fixture();try{
   const store=new ProfilePointerStore(f.old),h=host(),service=new ProfileActivationService(store,h);
   fs.mkdirSync(path.join(f.data,'AgentSessions'));expect(()=>service.prepareActivation(f.ready)).toThrow(/runtime data/);fs.rmdirSync(path.join(f.data,'AgentSessions'));
   const settings=path.join(f.data,'Config','settings.json'),before=fs.readFileSync(settings,'utf8');fs.writeFileSync(settings,JSON.stringify({...JSON.parse(before),pluginsEnabled:{'media-import':true}}));expect(()=>service.prepareActivation(f.ready)).toThrow(/plugins/);fs.writeFileSync(settings,before);
   if(process.platform!=='win32'){fs.symlinkSync(f.old,path.join(f.data,'Runtime'));expect(()=>service.prepareActivation(f.ready)).toThrow(/Linked/);fs.unlinkSync(path.join(f.data,'Runtime'));}
   const p=service.prepareActivation(f.ready);await service.confirm(p.id,true);const pointer=path.join(f.old,PROFILE_POINTER),oldPointer=fs.readFileSync(pointer,'utf8'),bad=JSON.parse(oldPointer);bad.active.readyRoot=f.old;fs.writeFileSync(pointer,JSON.stringify(bad));
   expect(()=>new ProfilePointerStore(f.old).status()).toThrow();expect(()=>f.launch()).toThrow();expect(fs.readFileSync(path.join(f.old,'Config','settings.json'),'utf8')).toBe(f.oldSettings);
  }finally{f.close();}
 },30000);
});
