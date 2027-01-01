/** One bounded saved preview, not an editor, writer, daemon or model session. */
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {cloneProject,sanitizeProject} from '../../../shared/project';
import {DETACHED_MEDIA_PREFIX,type DetachedProjectView,type DetachedProjectViewRequest} from '../../../shared/detachedProjectView';
import {authorizeProjectFile} from '../../projectMediaAccess';
import type {ProjectWorkspaceService} from '../../projectWorkspace';
import {MEDIA_MIME_TYPES as MIME} from '../../../cli/mediaWhitelist';
type Pin={path:string;stat:fs.Stats;kind:'media'|'lut'};
type Active={id:string;homeId:string;workspaceId:string;files:Map<string,Pin>;streams:Set<fs.ReadStream>;expires:number};
const same=(a:fs.Stats,b:fs.Stats)=>a.isFile()&&b.isFile()&&a.ino===b.ino&&a.dev===b.dev&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
const pathEqual=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const invalid=()=>new Response('Not Found',{status:404,headers:{'Cache-Control':'no-store'}});
export class DetachedSavedProjectViews{
 private active?:Active;
 constructor(private readonly workspace:ProjectWorkspaceService,private readonly canView:(homeId:string,workspaceId:string)=>{linked:boolean}|undefined,private readonly now=Date.now){}
 open(raw:DetachedProjectViewRequest):DetachedProjectView{
  if(!raw||typeof raw!=='object'||Object.keys(raw).length!==3||Object.keys(raw).some(k=>!['workspaceId','revision','homeId'].includes(k))||typeof raw.homeId!=='string'||raw.homeId.length>200||typeof raw.workspaceId!=='string'||typeof raw.revision!=='string'||!/^([a-f0-9]{64})$/.test(raw.revision))throw Error('Invalid saved preview scope');
  const association=this.canView(raw.homeId,raw.workspaceId);if(!association)throw Error('Choose current Little V session.');
  const {ref,project:original}=this.workspace.readSavedView(raw.workspaceId,raw.revision);
  if(original.assets.length>300||original.clips.length>1500||original.videoTracks.length>32||original.audioTracks.length>32||original.width>4096||original.height>4096||original.fps>120)throw Error('Project exceeds preview budget.');
  const view:Active={id:randomUUID(),homeId:raw.homeId,workspaceId:raw.workspaceId,files:new Map(),streams:new Set(),expires:this.now()+20*60*1000};
  const project=cloneProject(original);
  const register=(candidate:string|undefined,kind:Pin['kind'])=>{
   if(!candidate||!path.isAbsolute(candidate)||/^(?:\\\\|\/\/)/.test(candidate))return '';
   const file=authorizeProjectFile(candidate,[original],{},kind==='lut'?'lut':'media');if(!file)return '';
   const ext=path.extname(file).toLowerCase();if(kind==='media'?!MIME[ext]:ext!=='.cube')return '';
   try{if(!pathEqual(fs.realpathSync(file),file))return '';
    const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size<=0||(kind==='lut'&&stat.size>2*1024*1024))return '';
    const token=randomUUID();view.files.set(token,{path:file,stat,kind});return DETACHED_MEDIA_PREFIX+view.id+'/'+token+(kind==='lut'?'.cube':'');
   }catch{return '';}
  };
  const missingAssetIds:string[]=[];
  for(const a of project.assets){const playable=register(a.playablePath,'media'),source=register(a.path,'media');
   a.path=source||playable;if(playable)a.playablePath=playable;else delete a.playablePath;
   delete a.relativePath;delete a.folder;a.name=String(a.name??'Media').split(/[\\/]/).at(-1)!.slice(0,160);if(!a.path)missingAssetIds.push(a.id);}
  for(const c of project.clips)if(c.grade?.look&&c.grade.look.toLowerCase().endsWith('.cube'))c.grade.look=register(c.grade.look,'lut')||'';
  delete project.exportDir;delete project.exportName;delete project.magicHistory;
  sanitizeProject(project);this.closeCurrent();this.active=view;
  return {viewId:view.id,kind:'saved',workspaceId:ref.workspaceId,revision:ref.revision,capturedAt:this.now(),title:ref.displayName,project,missingAssetIds,director:{linked:association.linked===true}};
 }
 close(homeId:string,viewId:string){if(this.active?.homeId!==homeId||this.active?.id!==viewId)return false;this.closeCurrent();return true;}
 closeCurrent(){const old=this.active;this.active=undefined;if(old)for(const s of old.streams)s.destroy();}
 private lookup(token:string,purpose:Pin['kind']){
  const m=typeof token==='string'&&token.match(/^vectrail-savedview:\/\/([a-f0-9-]{36})\/([a-f0-9-]{36})(\.cube)?$/i),v=this.active;
  if(!m||!v||m[1]!==v.id||this.now()>=v.expires||(purpose==='lut')!==!!m[3])return;
  try{if(!this.canView(v.homeId,v.workspaceId))return;}catch{return;}
  const pin=v.files.get(m[2]);if(!pin||pin.kind!==purpose)return;return {pin,v};
 }
 private openPin(pin:Pin){let fd:number|undefined;try{if(!pathEqual(fs.realpathSync(pin.path),pin.path)||!same(pin.stat,fs.lstatSync(pin.path)))return;
  fd=fs.openSync(pin.path,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));if(!same(pin.stat,fs.fstatSync(fd))){fs.closeSync(fd);return;}return fd;
  }catch{if(fd!==undefined)try{fs.closeSync(fd);}catch{}return;}}
 readLut(token:string){const row=this.lookup(token,'lut');if(!row)return;const fd=this.openPin(row.pin);if(fd===undefined)return;
  try{const data=fs.readFileSync(fd);return data.length===row.pin.stat.size?data.toString('utf8'):undefined;}finally{fs.closeSync(fd);}}
 /** Only the exact view's known media, opening and pinning the actual FD. */
 serve(req:Request,token:string):Response{
  const row=this.lookup(token,'media');if(!row||!['GET','HEAD'].includes(req.method)||req.signal.aborted||row.v.streams.size>=6)return invalid();
  const {pin,v}=row,fd=this.openPin(pin);if(fd===undefined)return invalid();
  const size=pin.stat.size,headers:Record<string,string>={'Content-Type':MIME[path.extname(pin.path).toLowerCase()]!,'Accept-Ranges':'bytes','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Access-Control-Allow-Origin':'*'};
  let start=0,end=size-1,status=200;const range=req.headers.get('range');
  if(range){const m=range.match(/^bytes=(\d*)-(\d*)$/i);if(m&&(m[1]||m[2])){start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));end=m[1]&&m[2]?Math.min(size-1,Number(m[2])):size-1;}
   if(!m||(!m[1]&&!m[2])||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=size||end<start){fs.closeSync(fd);return new Response(null,{status:416,headers:{...headers,'Content-Range':'bytes */'+size}});}
   status=206;headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
  }
  headers['Content-Length']=String(end-start+1);if(req.method==='HEAD'){fs.closeSync(fd);return new Response(null,{status,headers});}
  let stream:fs.ReadStream;
  try{stream=fs.createReadStream(pin.path,{fd,autoClose:true,start,end});}catch{fs.closeSync(fd);return invalid();}
  v.streams.add(stream);const abort=()=>stream.destroy();req.signal.addEventListener('abort',abort,{once:true});
  stream.once('close',()=>{v.streams.delete(stream);req.signal.removeEventListener('abort',abort);});
  return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>,{status,headers});
 }
}
