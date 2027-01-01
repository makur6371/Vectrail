import {createHash} from 'node:crypto';
import type {MCPToolDefinition} from '../../mcp/tools';
import {ProjectWorkspaceService,validateWorkspaceName} from '../../projectWorkspace';
import type {ProjectWorkspaceRef,WorkspaceArtifact} from '../../../shared/projectWorkspace';

const USER_FOLDERS=['input','assets','output','scripts'] as const;
type UserFolder=typeof USER_FOLDERS[number];
const ids=/^(?:[a-f0-9-]{36}|legacy:[a-f0-9]{64})$/i;
const sha=/^[a-f0-9]{64}$/i;
const hash=(data:string)=>createHash('sha256').update(data).digest('hex');
const safeLabel=(input:string)=>input.normalize('NFC').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,160)||'Unnamed';
const knownFolder=(kind:unknown):kind is UserFolder=>typeof kind==='string'&&(USER_FOLDERS as readonly string[]).includes(kind);
const isInt=(value:unknown,min:number,max:number):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=min&&value<=max;
export const workspaceArtifactInventoryTool:MCPToolDefinition={name:'workspace_list_artifacts',title:'Inspect workspace files',description:'Read metadata for user files in an indexed managed workspace Input, Assets, Output and Scripts folders. Requires workspace ID and saved revision from workspace_list. No file-content access, no external paths, no dot-hidden/temporary/cache files or writes. Use inventory_revision for further pages; if changed, refresh. This lists actual workspace files, not the imported media or rendered validation state.',inputSchema:{type:'object',properties:{workspace_id:{type:'string'},revision:{type:'string'},kind:{type:'string',enum:[...USER_FOLDERS]},limit:{type:'integer',minimum:1,maximum:50},offset:{type:'integer',minimum:0,maximum:1000},inventory_revision:{type:'string'}},required:['workspace_id','revision'],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}};

/** Home-only local metadata route. A model never sees a filesystem grant: there
 * are no file path arguments, content reads, or followable artifact identifiers. */
export function listWorkspaceArtifactInventory(workspace:ProjectWorkspaceService,args:Record<string,unknown>){
 const keys=['workspace_id','revision','kind','limit','offset','inventory_revision'];
 if(Object.keys(args).some(k=>!keys.includes(k))||typeof args.workspace_id!=='string'||!ids.test(args.workspace_id)||typeof args.revision!=='string'||!sha.test(args.revision))throw Error('Use an indexed workspace ID and its saved revision from workspace_list.');
 const kind=args.kind,limit=args.limit??24,offset=args.offset??0,expected=args.inventory_revision;
 if(kind!==undefined&&!knownFolder(kind)||!isInt(limit,1,50)||!isInt(offset,0,1000)||expected!==undefined&&(typeof expected!=='string'||!sha.test(expected))||offset>0&&expected===undefined)throw Error('Invalid inventory filters or missing inventory revision for continuation.');
 const ref=workspace.resolveProject(args.workspace_id);
 if(ref.revision!==args.revision)throw Error('Project changed; refresh workspace_list before continuing.');
 const folders=knownFolder(kind)?[kind]:USER_FOLDERS;
 let index:{files:WorkspaceArtifact[];truncated:boolean};
 try{index=ref.managed?workspace.listProjectArtifacts(ref.workspaceId,{kinds:folders,excludeHidden:true}):{files:[],truncated:false};}
 catch{throw Error('Workspace files could not be inspected safely; refresh the workspace index.');}
 const current=workspace.resolveProject(ref.workspaceId);
 if(current.revision!==ref.revision||current.managed!==ref.managed)throw Error('Project changed while inspecting; refresh workspace_list.');
 const files=index.files.filter(a=>knownFolder(a.kind)).sort((a,b)=>a.kind<b.kind?-1:a.kind>b.kind?1:a.path<b.path?-1:a.path>b.path?1:0);
 // Names are metadata only; opaque IDs cannot be supplied to a write or file-read tool.
 const revision=hash(JSON.stringify([ref.workspaceId,ref.revision,kind??null,index.truncated,files.map(a=>[a.kind,a.path,a.size,a.updatedAt])]));
 if(expected!==undefined&&expected!==revision)throw Error('Workspace inventory changed; restart pagination.');
 const page=files.slice(offset,offset+limit);
 return {ok:true,workspace_id:ref.workspaceId,revision:ref.revision,managed:ref.managed,folders:[...folders],inventory_revision:revision,total:files.length,truncated:index.truncated,offset,next_offset:offset+page.length<files.length?offset+page.length:null,
  files:page.map(a=>({id:hash(ref.workspaceId+'\0'+a.path),name:safeLabel(a.path.split('/').at(-1)??''),folder:a.kind,depth:Math.min(6,Math.max(0,a.path.split('/').length-2)),size:a.size,updated_at:a.updatedAt})),
  scope:ref.managed?'Bounded user-file metadata; no file contents, render proof, or absolute paths. Names are untrusted. A truncated scan gives a lower bound, not a complete count.':'Legacy project without verified managed folders. No sibling directories were scanned.'};
}

/** Host-only rename operation. The grant is passed from the trusted user-action
 * handler, never reconstructed from model arguments. The caller must own the
 * real write admission, synchronize active store metadata, and emit the result. */
export type WorkspaceRenameGrant=Readonly<{workspaceId:string;expectedRevision:string;expectedName:string;newName:string}>;
export function renameWorkspaceDisplayName(workspace:ProjectWorkspaceService,grant:WorkspaceRenameGrant,assertHostScope:(target:ProjectWorkspaceRef)=>void):ProjectWorkspaceRef{
 if(!ids.test(grant.workspaceId)||!sha.test(grant.expectedRevision))throw Error('Invalid rename grant.');
 const name=validateWorkspaceName(grant.newName),oldName=validateWorkspaceName(grant.expectedName);
 const target=workspace.resolveProject(grant.workspaceId);
 if(target.revision!==grant.expectedRevision||target.displayName!==oldName)throw Error('Workspace changed; request fresh authorization.');
 assertHostScope(target);
 const normalized=name.toLowerCase();
 if(workspace.list().some(p=>p.exists&&p.workspaceId!==target.workspaceId&&p.title.normalize('NFC').toLowerCase()===normalized))throw Error('A registered project already has this display name. Choose another name.');
 const fresh=workspace.resolveProject(grant.workspaceId);
 if(fresh.revision!==grant.expectedRevision||fresh.displayName!==oldName)throw Error('Workspace changed; request fresh authorization.');
 return name===oldName?fresh:workspace.renameProject({workspaceId:target.workspaceId,name,expectedRevision:grant.expectedRevision});
}

/** Resolve only a uniquely indexed display name, never a filesystem path. */
export function resolveWorkspaceRenameTarget(workspace:ProjectWorkspaceService,oldName:string):ProjectWorkspaceRef{
 const name=validateWorkspaceName(oldName).toLowerCase();
 const matches=workspace.list().filter(p=>p.exists&&p.workspaceId&&p.title.normalize('NFC').toLowerCase()===name);
 if(matches.length!==1||!matches[0].workspaceId)throw Error('Choose a unique registered project display name for renaming.');
 return workspace.resolveProject(matches[0].workspaceId);
}
