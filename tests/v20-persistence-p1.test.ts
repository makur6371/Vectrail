import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {getDurableDataDir} from '../src/main/engine/ffmpeg';
import {getMediaNotesPath,readAllMediaNotes,saveMediaNote} from '../src/main/engine/analyzer';
import {loadSavedShortcuts,saveShortcutsConfig,ProjectStore} from '../src/main/state';
import {loadTransferHistory,recordTransferSuccess} from '../src/main/plugins/dji-wireless-import/integrity';
import {getUserDataDirectoryPolicy,userDataRetention} from '../src/main/storage/userDataPolicy';
import {readUiPreferences,patchUiPreferences} from '../src/main/storage/uiPreferencesStore';
import {saveRecoveryRecord,newestRecoveryRecord,clearRecoveryRecord,recoveryRecordKey} from '../src/main/storage/recoveryStore';
import {createEmptyProject} from '../src/shared/project';
import {setAutoSaveEnabled} from '../src/main/settings';

let root:string,old:string|undefined;
beforeEach(()=>{root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-p1-'));old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=root;});
afterEach(()=>{vi.restoreAllMocks();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});});
describe('persistent paths, recovery, retention and benign prefs',()=>{
 it('notes and shortcut valid data survive updates; corrupt originals refuse overwrite',()=>{
   const reference=path.join(root,'video.mp4');saveMediaNote(reference,'Keep note');expect(readAllMediaNotes()[reference].text).toBe('Keep note');
   saveShortcutsConfig({play:'Space'});expect(loadSavedShortcuts()).toEqual({play:'Space'});
   const notes=getMediaNotesPath(),shortcuts=path.join(getDurableDataDir('Config'),'shortcuts.json');
   fs.writeFileSync(notes,'{');fs.writeFileSync(shortcuts,'{');
   expect(()=>saveMediaNote(reference,'Discard old')).toThrow(/unreadable/);
   expect(()=>saveShortcutsConfig({play:'X'})).toThrow(/unreadable/);
   expect(fs.readFileSync(notes,'utf8')).toBe('{');expect(fs.readFileSync(shortcuts,'utf8')).toBe('{');
 });
 it('notes and DJI history writes are atomic; bad history cannot become empty',()=>{
   const file=path.join(root,'a.wav');saveMediaNote(file,'Original');const original=fs.readFileSync(getMediaNotesPath(),'utf8'),rename=fs.renameSync;
   const spy=vi.spyOn(fs,'renameSync').mockImplementation((from,to)=>{if(to===getMediaNotesPath())throw Error('simulated denied');return rename(from,to);});
   expect(()=>saveMediaNote(file,'Overwrite')).toThrow('simulated denied');spy.mockRestore();
   expect(fs.readFileSync(getMediaNotesPath(),'utf8')).toBe(original);
   const record={mediaPath:'test',storage:0 as const,size:3,hashHex:'hash',localPath:file,importedAt:1};recordTransferSuccess(record);
   expect(loadTransferHistory()).toEqual([record]);
   const history=path.join(root,'Plugins','dji-wireless-import','history.json');fs.writeFileSync(history,'broken');
   expect(()=>recordTransferSuccess({...record,mediaPath:'other'})).toThrow(/unreadable/);expect(fs.readFileSync(history,'utf8')).toBe('broken');
 });
 it('retention policy never labels project-generated media or unknown dirs as disposable',()=>{
   for(const sub of ['Voiceovers','Cutouts','CodeMotion','Boards','SFX','Recovery','Config','Templates','Skills','unknown/dir'])expect(userDataRetention(sub)).toBe('preserve');
   expect(userDataRetention('Thumbs')).toBe('regenerable-reference-check');expect(userDataRetention('Analysis')).toBe('expensive-recompute');
   fs.mkdirSync(path.join(root,'Boards'));const policy=getUserDataDirectoryPolicy();
   expect(policy.root).toBe(root);expect(policy.directories.find(x=>x.id==='Boards')).toMatchObject({state:'present',retention:'preserve',automaticCleanup:false});
   expect(policy.actualUninstallVerified).toBe(false);expect(policy.directories.every(x=>x.automaticCleanup===false)).toBe(true);
 });
 it('allowlisted benign prefs survive mock origin/renderer restart; no arbitrary secrets or conversation export',()=>{
   expect(readUiPreferences()).toEqual({ok:true,values:{}});
   expect(patchUiPreferences({'vectrail.locale.v1':'zh','vectrail.theme.v1':'dark','vectrail.layout.v1':JSON.stringify({libraryW:300,timelineH:220})})).toMatchObject({ok:true});
   expect(patchUiPreferences({'vectrail.agentChatWidth':'320'})).toMatchObject({ok:true});
   const snapshot=readUiPreferences();expect(snapshot).toMatchObject({ok:true,values:{'vectrail.locale.v1':'zh','vectrail.theme.v1':'dark','vectrail.agentChatWidth':'320'}});
   expect(patchUiPreferences({'vectrail.magicRecords.v1':'private chat'})).toMatchObject({ok:false});
   expect(patchUiPreferences({'apiKey':'fake secret'})).toMatchObject({ok:false});
   expect(patchUiPreferences({'vectrail.theme.v1':'fake secret'})).toMatchObject({ok:false});
   expect(readUiPreferences()).toEqual(snapshot);
   expect(patchUiPreferences({'vectrail.agentChatWidth':null})).toMatchObject({ok:true,values:{'vectrail.agentChatWidth':null}});
   expect(fs.readFileSync(path.join(root,'Config','ui-preferences.json'),'utf8')).not.toContain('fake secret');
 });
 it('corrupt preference record refuses patch and preserves bytes',()=>{
   const file=path.join(getDurableDataDir('Config'),'ui-preferences.json');fs.writeFileSync(file,'{');
   expect(readUiPreferences()).toMatchObject({ok:false});expect(patchUiPreferences({'vectrail.locale.v1':'zh'})).toMatchObject({ok:false});
   expect(fs.readFileSync(file,'utf8')).toBe('{');
 });
 it('legacy recovery migration keeps separate projects; only matching explicit discard removes one',()=>{
   const recovery=getDurableDataDir('Recovery'),legacy=path.join(recovery,'autosave-recovery.json');
   const a={filePath:path.join(root,'a.vectrail'),title:'A',savedAt:1,project:createEmptyProject()};
   fs.writeFileSync(legacy,JSON.stringify(a));
   const b={filePath:path.join(root,'b.vectrail'),title:'B',savedAt:2,project:createEmptyProject()};
   saveRecoveryRecord(b);expect(newestRecoveryRecord()?.title).toBe('B');
   clearRecoveryRecord(recoveryRecordKey(b));expect(newestRecoveryRecord()?.title).toBe('A');
   clearRecoveryRecord(recoveryRecordKey(a));expect(newestRecoveryRecord()).toBeUndefined();
 });
 it('corrupt legacy recovery bytes retained, new project still has separate recovery',()=>{
   const legacy=path.join(getDurableDataDir('Recovery'),'autosave-recovery.json');fs.writeFileSync(legacy,'{bad legacy');
   const record={filePath:path.join(root,'x.vectrail'),title:'New',savedAt:2,project:createEmptyProject()};
   expect(()=>saveRecoveryRecord(record)).toThrow(/retained/);expect(fs.readFileSync(legacy,'utf8')).toBe('{bad legacy');
   expect(newestRecoveryRecord()?.title).toBe('New');
 });
 it('real project save/open cannot clear unrelated unsaved recovery; saving own clears only matching',async()=>{
   setAutoSaveEnabled(false);
   const store=new ProjectStore();vi.spyOn(store,'warmAsset').mockResolvedValue(undefined);
   try{
     const a=path.join(root,'a.vectrail'),b=path.join(root,'b.vectrail');
     store.saveToFile(a);store.mutate(p=>{p.exportName='unsaved A';});await new Promise(r=>setTimeout(r,1350));
     store.newProject();store.saveToFile(b);
     expect(store.getRecoveryInfo()?.filePath).toBe(a);
     store.mutate(p=>{p.exportName='unsaved B';});await new Promise(r=>setTimeout(r,1350));
     store.saveToFile();expect(store.getRecoveryInfo()?.filePath).toBe(a);
     expect(store.restoreRecoverySnapshot()).toBe(true);expect(store.project.exportName).toBe('unsaved A');
     store.saveToFile();expect(store.getRecoveryInfo()).toBeNull();
   }finally{store.dispose();}
 },10000);
});

describe('reinstall simulation and preference origin migration',()=>{
 it('fake install/uninstall/reinstall leaves separate profile and owned assets unchanged; static NSIS policy agrees',()=>{
   const yaml=fs.readFileSync(path.resolve('electron-builder.yml'),'utf8');
   const installer=fs.readFileSync(path.resolve('node_modules/app-builder-lib/templates/nsis/include/installUtil.nsh'),'utf8');
   const uninstall=fs.readFileSync(path.resolve('node_modules/app-builder-lib/templates/nsis/uninstaller.nsh'),'utf8');
   expect(yaml).toMatch(/appId: com\.makur\.vectrail/);expect(yaml).toMatch(/deleteAppDataOnUninstall: false/);
   expect(installer).toContain('/KEEP_APP_DATA');expect(uninstall).toContain('--delete-app-data');
   const install=path.join(root,'simulated-install-folder'),reinstall=path.join(root,'simulated-new-install-folder');
   fs.mkdirSync(install);fs.writeFileSync(path.join(install,'app.exe'),'old test application');
   patchUiPreferences({'vectrail.locale.v1':'zh','vectrail.theme.v1':'grey'});
   const generated=path.join(getDurableDataDir('Voiceovers'),'synthetic.wav');fs.writeFileSync(generated,'test original');
   const owned=path.join(root,'owned-project');fs.mkdirSync(owned);fs.writeFileSync(path.join(owned,'video.mp4'),'synthetic original');
   // Fake removal only, explicitly created install dir. Never execute NSIS.
   fs.rmSync(install,{recursive:true,force:true});fs.mkdirSync(reinstall);fs.writeFileSync(path.join(reinstall,'app.exe'),'new test application');
   expect(readUiPreferences()).toEqual({ok:true,values:{'vectrail.locale.v1':'zh','vectrail.theme.v1':'grey'}});
   expect(fs.readFileSync(generated,'utf8')).toBe('test original');expect(fs.readFileSync(path.join(owned,'video.mp4'),'utf8')).toBe('synthetic original');
 });
 it('legacy browser preference migrates to fixed profile, then another origin sees same data; raw conversation excluded',async()=>{
   const makeLegacy=(starting:Record<string,string>)=>{
     const map=new Map(Object.entries(starting));
     return {map,getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};
   };
   const first=makeLegacy({'vectrail.theme.v1':'amber','vectrail.magicRecords.v1':'private history'});
   const listeners=new Map<string,()=>void>();
   const bind=(legacy:ReturnType<typeof makeLegacy>)=>vi.stubGlobal('window',{localStorage:legacy,vectrail:{
     readUiPreferences,patchUiPreferences:async(p:unknown)=>patchUiPreferences(p),flushUiPreferences:patchUiPreferences
   },setTimeout,clearTimeout,addEventListener:(key:string,fn:()=>void)=>{listeners.set(key,fn);},dispatchEvent:()=>true});
   try{
     bind(first);vi.resetModules();const a=await import('../src/renderer/uiPreferences');
     expect(a.durableLocalStorage.getItem('vectrail.theme.v1')).toBe('amber');
     expect(a.durableLocalStorage.getItem('vectrail.magicRecords.v1')).toBe('private history');
     listeners.get('beforeunload')?.(); // simulate closing old portable origin
     expect(readUiPreferences()).toEqual({ok:true,values:{'vectrail.theme.v1':'amber'}});
     const next=makeLegacy({});bind(next);vi.resetModules();const b=await import('../src/renderer/uiPreferences');
     expect(b.durableLocalStorage.getItem('vectrail.theme.v1')).toBe('amber');
     expect(b.durableLocalStorage.getItem('vectrail.magicRecords.v1')).toBeNull();
     b.durableLocalStorage.removeItem('vectrail.theme.v1');listeners.get('beforeunload')?.();
     expect(readUiPreferences()).toEqual({ok:true,values:{'vectrail.theme.v1':null}});
   }finally{vi.unstubAllGlobals();vi.resetModules();}
 });
});
