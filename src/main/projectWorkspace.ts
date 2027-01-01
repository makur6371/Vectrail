import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createEmptyProject, projectDuration } from '../shared/project';
import type { Project,MediaAsset } from '../shared/types';
import type { RecentProjectCard } from '../shared/agentTypes';
import { WORKSPACE_FOLDERS, type ProjectCreateRequest, type ProjectRenameRequest, type ProjectWorkspaceMetadata, type ProjectWorkspaceRef, type WorkspaceArtifact, type WorkspaceArtifactIndex } from '../shared/projectWorkspace';
import { getWorkspaceProjectPaths, addRecentProject } from './settings';

const digest = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');
const manifestName='.vectrail-workspace.json';
const samePath=(a:string,b:string)=>process.platform==='win32'?path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase():path.resolve(a)===path.resolve(b);
const extensions = new Set(['.vectrail','.editroom','.json']);
export function validateWorkspaceName(input: string): string {
  if (typeof input !== 'string') throw new Error('Project name is required.');
  const name=input.normalize('NFC').trim();
  if(!name || name.length>80 || /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[ .]$/.test(name) ||
    name==='.' || name==='..' || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name))
    throw new Error('Choose a valid project name (1–80 characters, no path separators or reserved names).');
  return name;
}
/** Refuse symlink/junction ancestors and non-directory intermediates. */
function assertSafePath(target:string, allowMissingLeaf=false):void {
  const resolved=path.resolve(target), parsed=path.parse(resolved);
  const parts=resolved.slice(parsed.root.length).split(path.sep).filter(Boolean);
  let current=parsed.root;
  for(let i=0;i<parts.length;i++){
    current=path.join(current,parts[i]);
    let stat:fs.Stats;
    try {stat=fs.lstatSync(current);}catch(err){
      if(allowMissingLeaf&&(err as NodeJS.ErrnoException).code==='ENOENT')return;
      throw err;
    }
    if(stat.isSymbolicLink())throw new Error('Symbolic links or junctions are not allowed in workspace paths.');
    if(i<parts.length-1&&!stat.isDirectory())throw new Error('Workspace path contains a non-directory parent.');
  }
}
function validateRoot(dir:string):string {
  const full=path.resolve(dir);assertSafePath(full);
  if(!fs.lstatSync(full).isDirectory())throw new Error('Choose an existing parent folder.');
  return fs.realpathSync(full);
}
function validateFile(filePath:string) {
  const full=path.resolve(filePath);
  if(!extensions.has(path.extname(full).toLowerCase()))throw new Error('Select a Vectrail project file.');
  assertSafePath(full);const stat=fs.lstatSync(full);
  if(!stat.isFile()||stat.size>32*1024*1024)throw new Error('Project must be a regular JSON file (up to 32 MB).');
  return {full:fs.realpathSync(full),stat};
}
function readProject(filePath:string): {full:string;project:Project;revision:string;stat:fs.Stats} {
  const {full,stat}=validateFile(filePath);
  const fd=fs.openSync(full,fs.constants.O_RDONLY|(process.platform==='win32'?0:fs.constants.O_NOFOLLOW));
  try {
    const opened=fs.fstatSync(fd);
    if(!opened.isFile()||opened.ino!==stat.ino||opened.dev!==stat.dev||opened.size>32*1024*1024)throw new Error('Project changed while it was being opened.');
    const data=fs.readFileSync(fd);if(data.length>32*1024*1024)throw Error('Project is too large.');const project=JSON.parse(data.toString('utf8')) as Project;
    if(!project||typeof project.version!=='number'||![project.width,project.height,project.fps].every(v=>Number.isFinite(v)&&v>0)||!Array.isArray(project.assets)||!project.assets.every(a=>a&&typeof a.path==='string')||!Array.isArray(project.clips)||!project.clips.every(c=>c&&Number.isFinite(c.start)&&Number.isFinite(c.duration))||!Array.isArray(project.videoTracks)||!Array.isArray(project.audioTracks))
      throw new Error('Invalid Vectrail project structure.');
    return {full,project,revision:digest(data),stat};
  }finally{fs.closeSync(fd);}
}
function getMeta(project:Project,full:string):ProjectWorkspaceMetadata {
  const m=project.workspace;
  if(m&&typeof m.id==='string'&&/^(?:[a-f0-9-]{36}|legacy:[a-f0-9]{64})$/i.test(m.id)&&typeof m.name==='string'){
    try{return {id:m.id,name:validateWorkspaceName(m.name),...(m.layoutVersion===1?{layoutVersion:1 as const}:{})};}catch{ /* legacy fallback */ }
  }
  return {id:'legacy:'+digest(process.platform==='win32'?full.toLowerCase():full),name:path.basename(full,path.extname(full))||'Untitled'};
}
function workspaceRef(record:ReturnType<typeof readProject>):ProjectWorkspaceRef {
  const {full,project,revision}=record,meta=getMeta(project,full),rootPath=path.dirname(full);
  const folders={input:path.join(rootPath,WORKSPACE_FOLDERS.input),assets:path.join(rootPath,WORKSPACE_FOLDERS.assets),output:path.join(rootPath,WORKSPACE_FOLDERS.output),scripts:path.join(rootPath,WORKSPACE_FOLDERS.scripts),cache:path.join(rootPath,WORKSPACE_FOLDERS.cache),temp:path.join(rootPath,WORKSPACE_FOLDERS.temp)};
  let managed=meta.layoutVersion===1&&path.basename(full)==='project.vectrail';
  if(managed){try{for(const folder of Object.values(folders)){assertSafePath(folder);if(!fs.lstatSync(folder).isDirectory())throw Error('invalid folder');}const mf=path.join(rootPath,manifestName);assertSafePath(mf);const ms=fs.lstatSync(mf);if(!ms.isFile()||ms.size>64000||JSON.parse(fs.readFileSync(mf,'utf8')).workspaceId!==meta.id)throw Error('invalid manifest');}catch{managed=false;}}
  return {workspaceId:meta.id,canonicalProjectPath:full,rootPath,displayName:meta.name,revision,managed,...(managed?{folders}:{})};
}
function writeNewAtomic(file:string,content:string):void {
  const tmp=path.join(path.dirname(file),'.vectrail-create-'+randomUUID()+'.tmp');
  let fd:number|undefined,owned=false;
  try{fd=fs.openSync(tmp,'wx',0o600);owned=true;fs.writeFileSync(fd,content);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
    // An atomic hardlink publishes the complete file without overwriting even a racing target.
    fs.linkSync(tmp,file);
  }finally{if(fd!==undefined)fs.closeSync(fd);if(owned)try{fs.unlinkSync(tmp);}catch{/* nothing remains */}}
}

/** Shared project index and filesystem lifecycle, not a mutable editor or Agent runtime.
 * All paths supplied by non-UI callers must refer to an indexed project, and
 * custom parent folders must be authorized by the native directory picker.
 */
export class ProjectWorkspaceService {
  readonly defaultParent:string;
  private authorizedParents=new Set<string>();
  private cardsCache=new Map<string,{stamp:string;card:RecentProjectCard}>();
  constructor(defaultParent:string) {this.defaultParent=path.resolve(defaultParent);}
  authorizeParent(parent:string):string {
    const real=validateRoot(parent);this.authorizedParents.add(real);return real;
  }
  /** Explicit user file-open validation. Does not change current editor or register project. */
  inspectExplicitProject(filePath:string):ProjectWorkspaceRef {return workspaceRef(readProject(filePath));}
  list(paths:string[]=getWorkspaceProjectPaths()):RecentProjectCard[] {
    const unique=paths.filter((p,i)=>paths.findIndex(q=>samePath(p,q))===i);
    return unique.map(fp=>{
      try {
        const checked=validateFile(fp), stamp=[checked.stat.mtimeMs,checked.stat.size,checked.stat.ino].join(':');
        const cached=this.cardsCache.get(checked.full);
        if(cached?.stamp===stamp)return {...cached.card};
        const r=readProject(fp), ref=workspaceRef(r), p=r.project;
        const card:RecentProjectCard={filePath:r.full,title:ref.displayName,updatedAt:r.stat.mtimeMs,width:p.width||1920,height:p.height||1080,fps:p.fps||30,
          duration:p.clips.length?projectDuration(p):0,clipCount:p.clips.length,assetCount:p.assets.length,exists:true,
          workspaceId:ref.workspaceId,revision:ref.revision,rootPath:ref.rootPath,managed:ref.managed};
        this.cardsCache.set(r.full,{stamp,card});return {...card};
      }catch{
        return {filePath:fp,title:path.basename(fp,path.extname(fp)),updatedAt:0,width:1920,height:1080,fps:30,duration:0,clipCount:0,assetCount:0,exists:false,unavailableReason:'Project is missing, unreadable, or invalid.'};
      }
    });
  }
  /** Only indexed saved projects can request a local cover. Cached metadata
   * avoids rereading full JSON for each card refresh. */
  coverCard(filePath:string,expectedRevision:string):RecentProjectCard|undefined {
    if(typeof filePath!=='string'||!path.isAbsolute(filePath)||!getWorkspaceProjectPaths().some(p=>samePath(p,filePath)))return;
    const card=this.list([filePath])[0];if(card?.exists&&card.revision===expectedRevision)return card;
  }
  readCoverProject(card:RecentProjectCard):Project|undefined {
    if(!card.revision||!this.coverCard(card.filePath,card.revision))return;
    try {const saved=readProject(card.filePath);if(saved.revision===card.revision&&getMeta(saved.project,saved.full).id===card.workspaceId)return saved.project;}catch{/* missing or changed */}
  }
  resolveProject(knownPathOrId:string):ProjectWorkspaceRef {
    if(typeof knownPathOrId!=='string'||!knownPathOrId)throw Error('Project identity is required.');
    const known=getWorkspaceProjectPaths();
    if(path.isAbsolute(knownPathOrId)){
      const full=path.resolve(knownPathOrId);
      if(!known.some(p=>samePath(p,full)))throw new Error('Project is not in the saved project index.');
      return this.inspectExplicitProject(full);
    }
    const refs:ProjectWorkspaceRef[]=[];
    for(const p of known){try{const ref=this.inspectExplicitProject(p);if(ref.workspaceId===knownPathOrId&&!refs.some(x=>samePath(x.canonicalProjectPath,ref.canonicalProjectPath)))refs.push(ref);}catch{/* missing/unavailable */}}
    if(refs.length!==1)throw new Error(refs.length?'Workspace identity is ambiguous (duplicate copy). Open the intended file explicitly.':'Project not found in the saved project index.');
    return refs[0];
  }
  /** Exact indexed saved revision, independent of current editor/store. */
  readSavedView(workspaceId:string,revision:string){
    if(typeof workspaceId!=='string'||!/^(?:[a-f0-9-]{36}|legacy:[a-f0-9]{64})$/i.test(workspaceId)||typeof revision!=='string'||!/^([a-f0-9]{64})$/.test(revision))throw Error('Choose an indexed saved project and exact revision.');
    const known=getWorkspaceProjectPaths();if(known.length>50)throw Error('Too many indexed projects for quick preview.');
    let bytes=0;
    for(const fp of known){let st:fs.Stats;try{st=fs.lstatSync(fp);}catch{continue;}
      if(!st.isFile()||st.isSymbolicLink())continue;
      bytes+=st.size;if(st.size>8*1024*1024||bytes>32*1024*1024)throw Error('Saved preview exceeds read budget.');
    }
    const ref=this.resolveProject(workspaceId);if(ref.revision!==revision)throw Error('Saved revision changed.');
    const r=readProject(ref.canonicalProjectPath);
    if(r.revision!==revision||getMeta(r.project,r.full).id!==workspaceId||r.full!==ref.canonicalProjectPath)throw Error('Saved project identity changed.');
    return {ref,project:r.project};
  }
  /** Indexed, saved-project metadata only. No media file reads, probes, paths or
   * editor switching. A revision token prevents paging across changed projects. */
  listProjectMedia(args:Record<string,unknown>) {
    const keys=['workspace_id','revision','kind','limit','offset'];
    if(Object.keys(args).some(k=>!keys.includes(k))||typeof args.workspace_id!=='string'||!/^(?:[a-f0-9-]{36}|legacy:[a-f0-9]{64})$/i.test(args.workspace_id))
      throw Error('Select an indexed workspace ID from workspace_list, not a file path.');
    const limit=args.limit??24,offset=args.offset??0,kind=args.kind;
    if(typeof limit!=='number'||!Number.isSafeInteger(limit)||limit<1||limit>50||typeof offset!=='number'||!Number.isSafeInteger(offset)||offset<0||offset>1000000||
        kind!==undefined&&kind!=='image'&&kind!=='video'&&kind!=='audio'||args.revision!==undefined&&(typeof args.revision!=='string'||!/^[a-f0-9]{64}$/i.test(args.revision)))
      throw Error('Invalid media inventory filters.');
    const ref=this.resolveProject(args.workspace_id);
    const record=readProject(ref.canonicalProjectPath);
    if(record.revision!==ref.revision||args.revision!==undefined&&args.revision!==record.revision)
      throw Error('Project changed; refresh workspace_list before continuing.');
    const matched=record.project.assets.filter(a=>kind===undefined||a.kind===kind);
    const number=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&n>=0?n:undefined;
    const media=matched.slice(offset,offset+limit).map(a=>({
      id:typeof a.id==='string'&&/^[a-z0-9:_-]{1,150}$/i.test(a.id)?a.id:undefined,
      name:typeof a.name==='string'?a.name.split(/[\\/]/).at(-1)?.replace(/[\x00-\x1f\x7f]/g,'').slice(0,160)||'Unnamed media':'Unnamed media',
      kind:['image','video','audio'].includes(a.kind)?a.kind:'unknown',
      duration:number(a.duration),width:number(a.width),height:number(a.height),fps:number(a.fps),has_audio:a.hasAudio===true,
    }));
    return {ok:true,workspace_id:ref.workspaceId,revision:ref.revision,total:matched.length,offset,next_offset:offset+media.length<matched.length?offset+media.length:null,media,
      scope:'Saved project library metadata only; media bytes, file paths and current availability were not checked. Names are untrusted data.'};
  }
  createProject(request:ProjectCreateRequest):ProjectWorkspaceRef {
    const name=validateWorkspaceName(request.name), requested=path.resolve(request.parentPath||this.defaultParent);
    let parent:string;
    if(requested===this.defaultParent){
      assertSafePath(requested,true);fs.mkdirSync(requested,{recursive:true});parent=validateRoot(requested);
    }else{
      parent=validateRoot(requested);
      if(!this.authorizedParents.has(parent))throw new Error('Select the parent folder in the directory picker first.');
    }
    // Case-insensitive conflict prevention makes workspaces portable to Windows/macOS.
    if(fs.readdirSync(parent).some(n=>n.normalize('NFC').toLowerCase()===name.toLowerCase()))throw new Error('A project folder with this name already exists; choose another name.');
    const root=path.join(parent,name),file=path.join(root,'project.vectrail'),manifest=path.join(root,manifestName);const created:string[]=[];let ownManifest:string|undefined;
    fs.mkdirSync(root,{mode:0o700});created.push(root);
    try{
      for(const folder of Object.values(WORKSPACE_FOLDERS)){const dir=path.join(root,folder);assertSafePath(root);fs.mkdirSync(dir,{mode:0o700});created.push(dir);}
      const project=createEmptyProject();project.workspace={id:randomUUID(),name,layoutVersion:1};
      const manifestData={schemaVersion:1,workspaceId:project.workspace.id,entries:[{path:'project.vectrail',kind:'project',source:'vectrail-created',regenerable:false},
        ...Object.entries(WORKSPACE_FOLDERS).map(([kind,p])=>({path:p+'/',kind,source:'vectrail-created',regenerable:kind==='cache'||kind==='temp'}))]};
      assertSafePath(root);const manifestText=JSON.stringify(manifestData,null,2);writeNewAtomic(manifest,manifestText);ownManifest=digest(manifestText);
      writeNewAtomic(file,JSON.stringify(project,null,2));
      // If index persistence fails, keep the completed project and report the path; never delete it.
      try{addRecentProject(file);}catch{throw new Error('Project created at '+file+' but could not be indexed. Open the project file manually.');}
      return this.inspectExplicitProject(file);
    }catch(err){
      if(!fs.existsSync(file)){
        if(ownManifest){try{assertSafePath(manifest);if(fs.lstatSync(manifest).isFile()&&digest(fs.readFileSync(manifest))===ownManifest)fs.unlinkSync(manifest);}catch{/* never remove a changed or redirected manifest */}}
        for(const dir of created.reverse()){try{assertSafePath(dir);fs.rmdirSync(dir);}catch{/* remove only empty folders created by this operation */}}
      }
      throw err;
    }
  }
  /** Host-only append of verified local inbox assets to one exact managed saved
   * project. Does not change clips, existing assets or another editor state. */
  appendIntakeAssets(expected:ProjectWorkspaceRef,assets:readonly MediaAsset[]):ProjectWorkspaceRef {
    const current=this.resolveProject(expected.workspaceId);
    if(!current.managed||current.revision!==expected.revision||current.canonicalProjectPath!==expected.canonicalProjectPath||!assets.length||assets.length>4)throw Error('Project changed before media import.');
    const r=readProject(current.canonicalProjectPath);if(r.revision!==current.revision)throw Error('Project changed before media import.');
    const ids=new Set(r.project.assets.map(a=>a.id));
    for(const a of assets){if(ids.has(a.id)||!a.relativePath||!/^Assets\/Attachment-[a-f0-9-]{36}\.[a-z0-9]{2,5}$/i.test(a.relativePath)||this.resolveProjectPath(current.workspaceId,a.relativePath)!==a.path||r.project.assets.some(x=>samePath(x.path,a.path)))throw Error('Duplicate or out-of-scope intake asset');ids.add(a.id);r.project.assets.push(structuredClone(a));if(!r.project.settingsLocked&&!r.project.clips.length&&a.kind==='video'&&a.width>0&&a.height>0){r.project.width=a.width;r.project.height=a.height;r.project.fps=a.fps;}}
    const tmp=path.join(path.dirname(r.full),'.vectrail-intake-'+randomUUID()+'.tmp');let fd:number|undefined,owned=false;
    try{fd=fs.openSync(tmp,'wx',r.stat.mode&0o777);owned=true;fs.writeFileSync(fd,JSON.stringify(r.project,null,2));fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
      const fresh=this.resolveProject(expected.workspaceId);if(!fresh.managed||fresh.revision!==r.revision||fresh.canonicalProjectPath!==r.full)throw Error('Project changed before media import.');fs.renameSync(tmp,r.full);
      this.cardsCache.delete(r.full);const saved=readProject(r.full);if(saved.revision===r.revision||!assets.every(a=>saved.project.assets.some(x=>x.id===a.id&&x.relativePath===a.relativePath&&x.path===a.path)))throw Error('Media save could not be verified');return workspaceRef(saved);
    }finally{if(fd!==undefined)fs.closeSync(fd);if(owned)try{fs.unlinkSync(tmp);}catch{/* no owned temporary file */}}
  }
  renameProject(request:ProjectRenameRequest):ProjectWorkspaceRef {
    const name=validateWorkspaceName(request.name), ref=this.resolveProject(request.workspaceId);
    const r=readProject(ref.canonicalProjectPath);
    if(request.expectedRevision&&request.expectedRevision!==r.revision)throw new Error('Project changed on disk. Refresh before renaming.');
    r.project.workspace={...getMeta(r.project,r.full),name};
    assertSafePath(r.full);
    if(readProject(r.full).revision!==r.revision)throw new Error('Project changed on disk. Refresh before renaming.');
    // Persist the display name only; never move or rename the physical project file/folder.
    const tmp=path.join(path.dirname(r.full),'.vectrail-name-'+randomUUID()+'.tmp');
    let fd:number|undefined;
    try{fd=fs.openSync(tmp,'wx',r.stat.mode & 0o777);fs.writeFileSync(fd,JSON.stringify(r.project,null,2));fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
      assertSafePath(r.full);if(readProject(r.full).revision!==r.revision)throw Error('Project changed on disk. Refresh before renaming.');
      fs.renameSync(tmp,r.full);
    }finally{if(fd!==undefined)fs.closeSync(fd);try{fs.unlinkSync(tmp);}catch{/* already renamed */}}
    this.cardsCache.delete(r.full);return this.inspectExplicitProject(r.full);
  }
  /** Validate a relative path under one of the four explicitly managed folders.
   * Consumers must revalidate immediately before any filesystem operation.
   */
  resolveProjectPath(workspaceId:string,relativePath:string):string {
    const ref=this.resolveProject(workspaceId);
    if(!ref.managed||!ref.folders)throw new Error('This existing project has no managed workspace folders.');
    if(typeof relativePath!=='string'||path.isAbsolute(relativePath)||/^[a-z]:/i.test(relativePath)||relativePath.includes('\\')||relativePath.includes('\0'))throw new Error('Use a workspace-relative path.');
    const parts=relativePath.split('/');
    if(parts.some(p=>!p||p==='.'||p==='..'||/[<>:"|?*\x00-\x1f]/.test(p)||/[ .]$/.test(p)||/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(p))||!(Object.values(WORKSPACE_FOLDERS) as string[]).includes(parts[0]))throw new Error('Path must be within an existing managed workspace folder.');
    const resolved=path.resolve(ref.rootPath,...parts);
    const relative=path.relative(ref.rootPath,resolved);if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw new Error('Workspace traversal refused.');
    assertSafePath(resolved,true);return resolved;
  }
  /** Bounded read-only inventory; never follows symlinks or scans outside project folders. */
  listProjectArtifacts(workspaceId:string, options?:{kinds:readonly WorkspaceArtifact['kind'][];excludeHidden:boolean}):WorkspaceArtifactIndex {
    const ref=this.resolveProject(workspaceId);
    if(!ref.managed||!ref.folders)return {files:[],truncated:false};
    const files:WorkspaceArtifact[]=[];let truncated=false,visited=0;
    const walk=(dir:string,kind:WorkspaceArtifact['kind'],depth:number)=>{
      if(depth>6||visited>=2000||files.length>=1000){truncated=true;return;}
      assertSafePath(dir);
      const directory=fs.opendirSync(dir);
      try{let entry:fs.Dirent|null;while((entry=directory.readSync())!==null){
        if(++visited>=2000||files.length>=1000){truncated=true;return;}
        if(entry.isSymbolicLink()||options?.excludeHidden&&entry.name.startsWith('.')||kind==='assets'&&depth===0&&entry.name==='.media-staging')continue;
        const child=path.join(dir,entry.name);assertSafePath(child);
        if(entry.isDirectory())walk(child,kind,depth+1);
        else if(entry.isFile()){const stat=fs.lstatSync(child);files.push({path:path.relative(ref.rootPath,child).split(path.sep).join('/'),kind,source:'workspace-local',size:stat.size,updatedAt:stat.mtimeMs,regenerable:kind==='cache'||kind==='temp'});}
      }}finally{directory.closeSync();}
    };
    for(const [kind,folder] of Object.entries(ref.folders)){const typed=kind as WorkspaceArtifact['kind'];if(!options||options.kinds.includes(typed))walk(folder,typed,0);}
    return {files,truncated};
  }

}
