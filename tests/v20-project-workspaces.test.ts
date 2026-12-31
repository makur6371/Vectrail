import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach,afterEach,describe,it,expect } from 'vitest';
import { ProjectWorkspaceService } from '../src/main/projectWorkspace';
import { addRecentProject, clearRecentProjects, getRecentProjects, getWorkspaceProjectPaths } from '../src/main/settings';
import { createEmptyProject } from '../src/shared/project';
import { ProjectStore } from '../src/main/state';
import { WORKSPACE_FOLDERS } from '../src/shared/projectWorkspace';

describe('Project workspace lifecycle',()=>{
  let tmp:string, oldCache:string|undefined,service:ProjectWorkspaceService;
  beforeEach(()=>{tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-workspace-'));oldCache=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'cache');service=new ProjectWorkspaceService(path.join(tmp,'Projects'));});
  afterEach(()=>{if(oldCache===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=oldCache;fs.rmSync(tmp,{recursive:true,force:true});});
  it('creates an indexed, stable named project with separate input/artifacts and a manifest',()=>{
    const ref=service.createProject({name:'我的科技口播'});
    expect(ref.managed).toBe(true);expect(ref.canonicalProjectPath).toBe(path.join(tmp,'Projects','我的科技口播','project.vectrail'));
    expect(Object.keys(ref.folders!)).toEqual(Object.keys(WORKSPACE_FOLDERS));
    for(const p of Object.values(ref.folders!))expect(fs.statSync(p).isDirectory()).toBe(true);
    const m=JSON.parse(fs.readFileSync(path.join(ref.rootPath,'.vectrail-workspace.json'),'utf8'));expect(m.workspaceId).toBe(ref.workspaceId);
    expect(m.entries.find((e:{kind:string})=>e.kind==='cache')).toMatchObject({source:'vectrail-created',regenerable:true});
    expect(service.list()[0]).toMatchObject({title:'我的科技口播',workspaceId:ref.workspaceId,managed:true,exists:true});
    expect(service.resolveProject(ref.workspaceId).revision).toBe(ref.revision);
  });
  it('blocks unapproved parent, reserved names, traversal and existing directories without clobbering',()=>{
    const custom=path.join(tmp,'custom');fs.mkdirSync(custom);
    expect(()=>service.createProject({name:'test',parentPath:custom})).toThrow(/picker/);
    service.authorizeParent(custom);
    const ref=service.createProject({name:'One',parentPath:custom});const before=fs.readFileSync(ref.canonicalProjectPath);
    expect(()=>service.createProject({name:'one',parentPath:custom})).toThrow(/already exists/);
    for(const name of ['../other','CON','aux.txt','name/other','bad\\other','.','..','bad:drive'])expect(()=>service.createProject({name,parentPath:custom})).toThrow();
    expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(before);
    expect(()=>service.resolveProject(path.join(tmp,'outside.vectrail'))).toThrow(/index/);
  });
  it('renames legacy display names atomically without relocating, changing assets or inventing folders',()=>{
    const media=path.join(tmp,'outside.wav');fs.writeFileSync(media,'external media');
    const file=path.join(tmp,'old.vectrail');
    const p=createEmptyProject();(p as unknown as {customField:string}).customField='preserved';
    fs.writeFileSync(file,JSON.stringify(p));addRecentProject(file);
    const original=service.resolveProject(file);expect(original.managed).toBe(false);
    const renamed=service.renameProject({workspaceId:original.workspaceId,name:'新版名称',expectedRevision:original.revision});
    expect(renamed).toMatchObject({workspaceId:original.workspaceId,canonicalProjectPath:file,displayName:'新版名称',managed:false});
    expect(renamed.revision).not.toBe(original.revision);
    expect(JSON.parse(fs.readFileSync(file,'utf8')).customField).toBe('preserved');
    expect(fs.readFileSync(media,'utf8')).toBe('external media');expect(fs.existsSync(path.join(tmp,'Input'))).toBe(false);
    expect(()=>service.renameProject({workspaceId:original.workspaceId,name:'conflict',expectedRevision:original.revision})).toThrow(/changed on disk/);
    expect(service.list()[0].title).toBe('新版名称');
  });
  it('refuses relative traversal and symlinks, lists only managed artifacts, and distinguishes regenerable files',()=>{
    const ref=service.createProject({name:'files'});const f=ref.folders!;
    fs.writeFileSync(path.join(f.output,'final.mp4'),'output');fs.writeFileSync(path.join(f.cache,'frame.bin'),'cache');
    const external=path.join(tmp,'external');fs.mkdirSync(external);fs.writeFileSync(path.join(external,'private.txt'),'private');
    fs.symlinkSync(external,path.join(f.scripts,'linked'),process.platform==='win32'?'junction':'dir');
    expect(()=>service.resolveProjectPath(ref.workspaceId,'Scripts/linked/private.txt')).toThrow(/links|junctions/);
    for(const bad of ['../external/private.txt','Scripts/../../external','/etc/passwd','Scripts\\..','project.vectrail','Scripts/../Output/a'])expect(()=>service.resolveProjectPath(ref.workspaceId,bad)).toThrow();
    expect(service.resolveProjectPath(ref.workspaceId,'Output/final.mp4')).toBe(path.join(f.output,'final.mp4'));
    const idx=service.listProjectArtifacts(ref.workspaceId);expect(idx.files).toHaveLength(2);
    expect(idx.files.find(a=>a.kind==='cache')).toMatchObject({regenerable:true,source:'workspace-local'});
    expect(idx.files.find(a=>a.kind==='output')).toMatchObject({regenerable:false});
    expect(idx.files.some(a=>a.path.includes('private'))).toBe(false);
    expect(()=>service.authorizeParent(path.join(f.scripts,'linked'))).toThrow(/links|junctions/);
  });
  it('keeps the all-project index beyond recents and keeps missing entries visible',()=>{
    for(let i=0;i<10;i++){const file=path.join(tmp,'old'+i+'.vectrail');fs.writeFileSync(file,JSON.stringify(createEmptyProject()));addRecentProject(file);}
    expect(getRecentProjects()).toHaveLength(8);expect(getWorkspaceProjectPaths()).toHaveLength(10);
    clearRecentProjects();expect(getRecentProjects()).toHaveLength(0);expect(service.list()).toHaveLength(10);
    fs.unlinkSync(path.join(tmp,'old0.vectrail'));expect(service.list().filter(x=>!x.exists)).toHaveLength(1);
  });
  it('keeps display name and workspace identity through edit history, and Save As is a distinct unmanaged copy',()=>{
    const ref=service.createProject({name:'Original'});const store=new ProjectStore();
    try{
      store.openFromFile(ref.canonicalProjectPath);store.mutate(p=>{p.width=720;});
      const renamed=service.renameProject({workspaceId:ref.workspaceId,name:'Renamed',expectedRevision:ref.revision});
      store.adoptWorkspaceMetadata({id:renamed.workspaceId,name:renamed.displayName,layoutVersion:1});
      expect(store.title).toBe('Renamed');expect(store.isDirty).toBe(true);expect(store.undo()).toBe(true);expect(store.title).toBe('Renamed');
      const attempted={...store.project,workspace:{id:'spoof',name:'fake'}};store.replaceProject(attempted);
      expect(store.title).toBe('Renamed');
      const copy=path.join(tmp,'Copy.vectrail');store.saveToFile(copy);
      const copied=service.resolveProject(copy);expect(copied.workspaceId).not.toBe(ref.workspaceId);expect(copied.managed).toBe(false);
      expect(service.resolveProject(ref.workspaceId).displayName).toBe('Renamed');
    }finally{store.dispose();}
  });
});
