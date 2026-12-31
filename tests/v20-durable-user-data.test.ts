import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
import { getDurableDataDir,resolveVectrailAppDataRoot,findFfmpegBinary } from '../src/main/engine/ffmpeg';
import { getAutoSaveEnabled,getPluginEnabledState,getCloudAiConfig,setAutoSaveEnabled,setPluginEnabledState,addRecentProject,saveCloudAiConfig } from '../src/main/settings';
import { listProviders,unlockNativeProvider,saveProvider,selectProvider,setProviderSecretStorage,clearTemporaryProviderKeys } from '../src/main/providerProfiles';
import { listUserTemplates,saveUserTemplate,importUserTemplates,deleteUserTemplate } from '../src/main/engine/templateStore';
import { ProjectStore } from '../src/main/state';
import { ProjectWorkspaceService } from '../src/main/projectWorkspace';

let root:string, old:Record<string,string|undefined>;
const envKeys=['VECTRAIL_CACHE_DIR','EDITROOM_CACHE_DIR','APPDATA','XDG_DATA_HOME'] as const;
beforeEach(()=>{root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-durable-audit-'));old=Object.fromEntries(envKeys.map(k=>[k,process.env[k]]));
 process.env.VECTRAIL_CACHE_DIR=path.join(root,'user-data');clearTemporaryProviderKeys();setProviderSecretStorage(undefined);});
afterEach(()=>{vi.restoreAllMocks();clearTemporaryProviderKeys();setProviderSecretStorage(undefined);for(const k of envKeys){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}fs.rmSync(root,{recursive:true,force:true});});
const settings=()=>path.join(getDurableDataDir('Config'),'settings.json');
const templates=()=>path.join(getDurableDataDir('Templates'),'user-templates.json');
const validTemplate={id:'custom-one',name:'My template',prompt:'Make a simple video',aspect:'16:9'};
const fakeProvider={name:'Synthetic provider',baseUrl:'https://fixture.invalid/v1',apiKey:'synthetic-not-a-real-key',protocol:'openai-chat' as const,authKind:'api-key' as const,source:'manual',models:['synthetic-model']};
const fakeVault=()=>setProviderSecretStorage({available:()=>true,encrypt:s=>'fixture:'+Buffer.from(s).toString('base64'),decrypt:s=>Buffer.from(s.slice(8),'base64').toString()});
describe('durable user record safety, fixtures only',()=>{
 it('same platform appdata root is independent of installation directory; isolate override separate',()=>{
   expect(resolveVectrailAppDataRoot('win32',{APPDATA:'W:/UserData'},'/home/test')).toBe(path.join('W:/UserData','Vectrail'));
   expect(resolveVectrailAppDataRoot('darwin',{},'/home/test')).toBe(path.join('/home/test','Library','Application Support','Vectrail'));
   expect(resolveVectrailAppDataRoot('linux',{XDG_DATA_HOME:'/fixture-data'},'/home/test')).toBe(path.join('/fixture-data','Vectrail'));
   expect(getDurableDataDir('Config')).toBe(path.join(root,'user-data','Config'));
 });
 it('valid previous settings preserve all known and unknown fields across upgrade writes',()=>{
   const legacy={cloudAi:{baseUrl:'https://old.invalid/v1',apiKey:'fixture-only',model:'old'},autoSave:false,pluginsEnabled:{'dji-wireless-import':false},futureField:{untouched:true}};
   fs.writeFileSync(settings(),JSON.stringify(legacy));expect(getAutoSaveEnabled()).toBe(false);
   setPluginEnabledState('apple-ios-import',true);expect(getCloudAiConfig().model).toBe('old');
   const after=JSON.parse(fs.readFileSync(settings(),'utf8'));expect(after.futureField).toEqual(legacy.futureField);expect(after.pluginsEnabled).toMatchObject({'dji-wireless-import':false,'apple-ios-import':true});
 });
 it('truncated and valid-but-invalid settings remain byte-identical after all attempted mutations',()=>{
   vi.spyOn(console,'warn').mockImplementation(()=>undefined);
   for(const corrupt of ['{"cloudAi":', 'null', '[]','{"providerDirectory":{"profiles":"bad"}}','{"workspaceProjects":"bad"}']){
     fs.writeFileSync(settings(),corrupt);
     expect(getAutoSaveEnabled()).toBe(false);expect(getPluginEnabledState('agent-connector')).toBe(false);
     for(const change of [()=>setAutoSaveEnabled(true),()=>setPluginEnabledState('dji-wireless-import',true),()=>addRecentProject(path.join(root,'fake.vectrail')),()=>saveCloudAiConfig({model:'new'}),()=>listProviders()])expect(change).toThrow(/settings are unreadable/);
     expect(fs.readFileSync(settings(),'utf8')).toBe(corrupt);
   }
 });
 it('permission/read failure blocks overwrite and does not consume or replace the original file',()=>{
   fs.writeFileSync(settings(),JSON.stringify({autoSave:false}));
   const original=fs.readFileSync(settings(),'utf8'),read=fs.readFileSync;
   const mock=vi.spyOn(fs,'readFileSync').mockImplementation(((file:any,...args:any[])=>{
     if(file===settings())throw Object.assign(new Error('fixture permission denied'),{code:'EACCES'});
     return (read as any)(file,...args);
   }) as typeof fs.readFileSync);
   expect(()=>setAutoSaveEnabled(true)).toThrow(/settings are unreadable/);mock.mockRestore();
   expect(fs.readFileSync(settings(),'utf8')).toBe(original);
 });
 it('normal durable app data blocked by file refuses tmp fallback and keeps existing bytes',()=>{
   // This fixture overrides the normal root before removing the QA override.
   const xdg=path.join(root,'normal-parent');fs.mkdirSync(xdg);fs.writeFileSync(path.join(xdg,'Vectrail'),'not a directory');
   process.env.XDG_DATA_HOME=xdg;process.env.APPDATA=xdg;delete process.env.VECTRAIL_CACHE_DIR;delete process.env.EDITROOM_CACHE_DIR;
   // Platform XDG/APPDATA handling here is local Linux/Windows; macOS is verified by pure resolver test.
   if(process.platform==='darwin')return;
   expect(()=>getDurableDataDir('Config')).toThrow(/unavailable/);
   expect(()=>setAutoSaveEnabled(true)).toThrow(/unavailable/);
   expect(()=>saveUserTemplate(validTemplate)).toThrow(/unreadable/);
   expect(fs.readFileSync(path.join(xdg,'Vectrail'),'utf8')).toBe('not a directory');
 });
 it('existing provider metadata survives restart, secure vault unavailable declares missing, never writes recovered plaintext',()=>{
   fakeVault();const actual=saveProvider(fakeProvider);selectProvider(actual.id,'synthetic-model');
   clearTemporaryProviderKeys();setProviderSecretStorage(undefined);
   expect(listProviders().profiles.find(p=>p.id===actual.id)).toMatchObject({credentialStatus:'locked',models:['synthetic-model']});
   const stored=fs.readFileSync(settings(),'utf8');expect(stored).not.toContain(fakeProvider.apiKey);
   // Known-good synthetic backup restoration, no production credential access.
   const backup=path.join(root,'fixture-backup.json');fs.writeFileSync(backup,stored);
   fs.writeFileSync(settings(),'{');
   expect(()=>listProviders()).toThrow(/unreadable/);
   fs.copyFileSync(backup,settings());fakeVault();
   expect(listProviders().profiles.find(p=>p.id===actual.id)?.credentialStatus).toBe('locked');
   expect(unlockNativeProvider(actual.id).profiles.find(p=>p.id===actual.id)?.credentialStatus).toBe('configured');
   expect(listProviders().selected?.providerId).toBe(actual.id);
   setProviderSecretStorage({available:()=>true,encrypt:s=>s,decrypt:()=>{throw Error('wrong OS vault');}});
   expect(listProviders().profiles.find(p=>p.id===actual.id)?.credentialStatus).toBe('locked');
   expect(()=>unlockNativeProvider(actual.id)).toThrow(/could not be unlocked/);
 });
 it('valid custom templates survive reread; invalid or truncated existing file never overwritten',()=>{
   saveUserTemplate(validTemplate);expect(listUserTemplates()[0].id).toBe(validTemplate.id);
   const backup=fs.readFileSync(templates(),'utf8');for(const corrupt of ['[{"id":','{}','[{"name":"bad"}]','[{"id":"x","name":"a","prompt":"b"},{"id":"x","name":"a","prompt":"b"}]']){
     fs.writeFileSync(templates(),corrupt);
     expect(()=>listUserTemplates()).toThrow(/unreadable/);
     for(const edit of [()=>saveUserTemplate({...validTemplate,id:'new'}),()=>deleteUserTemplate('x'),()=>importUserTemplates([validTemplate])])expect(edit).toThrow(/unreadable/);
     expect(fs.readFileSync(templates(),'utf8')).toBe(corrupt);
   }
   fs.writeFileSync(templates(),backup);expect(listUserTemplates()[0].id).toBe(validTemplate.id);
 });
 it('atomic template rename failure retains existing valid data and cleans only own temporary file',()=>{
   saveUserTemplate(validTemplate);const target=templates(),before=fs.readFileSync(target,'utf8'),rename=fs.renameSync;
   const mock=vi.spyOn(fs,'renameSync').mockImplementation((a,b)=>{if(b===target)throw Object.assign(Error('fixture rename denied'),{code:'EACCES'});return rename(a,b);});
   expect(()=>saveUserTemplate({...validTemplate,id:'new'})).toThrow('rename denied');mock.mockRestore();
   expect(fs.readFileSync(target,'utf8')).toBe(before);expect(fs.readdirSync(path.dirname(target))).toEqual(['user-templates.json']);
 });
 it('relocated managed workspace keeps copied originals and relative paths; index needs reopen',()=>{
   const svc=new ProjectWorkspaceService(path.join(root,'Projects')),ref=svc.createProject({name:'Fixture Project'});
   const asset=path.join(ref.folders!.assets,'owned.txt');fs.writeFileSync(asset,'fixture');
   const store=new ProjectStore();vi.spyOn(store,'warmAsset').mockResolvedValue(undefined);
   try{
     store.openFromFile(ref.canonicalProjectPath);
     store.mutate(p=>p.assets.push({id:'asset-fixture',path:asset,name:'owned.txt',kind:'image',duration:5,width:64,height:64,fps:24,hasAudio:false}));
     store.saveToFile();const moved=path.join(root,'moved-project');fs.renameSync(ref.rootPath,moved);
     expect(svc.list().some(x=>!x.exists)).toBe(true);
     store.openFromFile(path.join(moved,'project.vectrail'));
     expect(store.project.assets[0].path).toBe(path.join(moved,'Assets','owned.txt'));expect(store.project.workspace?.id).toBe(ref.workspaceId);
     expect(fs.readFileSync(store.project.assets[0].path,'utf8')).toBe('fixture');expect(store.undoStack).toHaveLength(0);
   }finally{store.dispose();}
 });
 it('managed FFmpeg pointer reuses saved absolute runtime, moving runtime requires reinstall/reselection',()=>{
   const dir=path.join(getDurableDataDir('Toolchain'),'ffmpeg');fs.mkdirSync(dir,{recursive:true});
   const bin=path.join(dir,'test-bin');fs.mkdirSync(bin);const executable=path.join(bin,process.platform==='win32'?'ffmpeg.exe':'ffmpeg');fs.writeFileSync(executable,'not executable fixture');
   fs.writeFileSync(path.join(dir,'active.json'),JSON.stringify({mode:'managed',binDir:bin}));
   expect(findFfmpegBinary('ffmpeg')).toBe(executable);fs.renameSync(bin,path.join(dir,'different'));
   expect(findFfmpegBinary('ffmpeg')).not.toBe(executable);
 });
});
