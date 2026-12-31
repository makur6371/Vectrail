import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import type {Project,MediaAsset} from '../../shared/types';
import type {RecentProjectCard} from '../../shared/agentTypes';
import type {ProjectCoverResult} from '../../shared/projectWorkspace';
import {FFMPEG_BIN,fileHashKey} from './ffmpeg';
import {writeDurableJson} from '../storage/durableJson';
import {clipSourceTimeAt} from '../../shared/speedRamp';

const MAX_JPEG=96*1024,MAX_RECORD=140*1024,MAX_CACHE=128,MAX_QUEUE=4;
const digest=(v:string)=>createHash('sha256').update(v).digest('hex');
const mediaFormats:Record<string,string>={'.mp4':'mov','.mov':'mov','.m4v':'mov','.mkv':'matroska','.webm':'matroska','.avi':'avi','.wmv':'asf','.ts':'mpegts','.mts':'mpegts','.m2ts':'mpegts','.jpg':'jpeg_pipe','.jpeg':'jpeg_pipe','.png':'png_pipe','.webp':'webp_pipe','.bmp':'bmp_pipe','.gif':'gif','.tif':'tiff_pipe','.tiff':'tiff_pipe'};
const unavailable:ProjectCoverResult={status:'unavailable'};
function regular(file:string,maxBytes?:number):boolean {try{const s=fs.lstatSync(file);return s.isFile()&&!s.isSymbolicLink()&&(maxBytes===undefined||s.size<=maxBytes);}catch{return false;}}
/** Only explicitly registered local project media, never URLs/UNC, symlinks,
 * arbitrary renderer paths or FFmpeg playlist/network protocols. */
function safeVisualPath(file:string):boolean {
 if(!path.isAbsolute(file)||/^[/\\]{2}/.test(file)||!mediaFormats[path.extname(file).toLowerCase()])return false;
 try {let current=path.resolve(file);while(true){const st=fs.lstatSync(current);if(st.isSymbolicLink())return false;const parent=path.dirname(current);if(parent===current)break;current=parent;}return regular(file);}catch{return false;}
}
function jpeg(v:Buffer):boolean {
 if(v.length<16||v.length>MAX_JPEG||v[0]!==0xff||v[1]!==0xd8||v[v.length-2]!==0xff||v[v.length-1]!==0xd9)return false;
 // Validate dimensions before exposing even an old cached JPEG to Chromium.
 for(let i=2;i+4<v.length;){if(v[i++]!==0xff)return false;while(v[i]===0xff)i++;const marker=v[i++];if(marker===0xda||marker===0xd9||i+2>v.length)return false;
  const length=v.readUInt16BE(i);if(length<2||i+length>v.length)return false;
  if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)){if(length<8)return false;const h=v.readUInt16BE(i+3),w=v.readUInt16BE(i+5);return h>0&&w>0&&h<=320&&w<=320;}i+=length;}
 return false;
}
function localAsset(asset:MediaAsset,projectFile:string):string|undefined {
 if(safeVisualPath(asset.path))return path.resolve(asset.path);
 // Portable references are allowed only within the saved project folder.
 const root=path.dirname(projectFile),relative=asset.relativePath;
 if(!relative||path.isAbsolute(relative))return;
 const local=path.resolve(root,relative.replace(/[\\/]/g,path.sep)),rel=path.relative(root,local);
 if(rel.startsWith('..'+path.sep)||rel==='..'||path.isAbsolute(rel)||!safeVisualPath(local))return;return local;
}
function captureLocalFrame(file:string,time:number,timeoutMs:number):Promise<Buffer|undefined>{
 return new Promise(resolve=>{
  const fmt=mediaFormats[path.extname(file).toLowerCase()];if(!fmt||timeoutMs<=0){resolve(undefined);return;}
  const args=['-nostdin','-v','error','-protocol_whitelist','file,pipe','-threads','1','-ss',Math.max(0,time).toFixed(3),'-f',fmt,...(fmt==='mov'?['-enable_drefs','0','-use_absolute_path','0']:[]),'-i',file,'-map','0:v:0','-frames:v','1','-filter_threads','1','-vf',"scale='min(320,iw)':'min(320,ih)':force_original_aspect_ratio=decrease",'-threads','1','-f','image2','-vcodec','mjpeg','-q:v','5','pipe:1'];
  let child:ReturnType<typeof spawn>;try{child=spawn(FFMPEG_BIN,args,{windowsHide:true,stdio:['ignore','pipe','ignore']});}catch{resolve(undefined);return;}
  let count=0,stopped=false;const chunks:Buffer[]=[];const timer=setTimeout(()=>{stopped=true;child.kill('SIGKILL');},timeoutMs);
  child.stdout?.on('data',(v:Buffer)=>{count+=v.length;if(count>MAX_JPEG){stopped=true;child.kill('SIGKILL');}else chunks.push(v);});
  child.once('error',()=>{clearTimeout(timer);resolve(undefined);});child.once('close',code=>{clearTimeout(timer);const out=Buffer.concat(chunks);resolve(!stopped&&code===0&&jpeg(out)?out:undefined);});
 });
}
interface Entry{version:1;key:string;revision:string;updatedAt:number;jpeg:string}
type SourceReader=()=>Project|undefined;
type CurrentCheck=()=>boolean;
export class ProjectCoverCache {
 private readonly root:string;private readonly thumbs:string;
 private readonly pending=new Map<string,Promise<ProjectCoverResult>>();private tail:Promise<unknown>=Promise.resolve();private readonly failedAt=new Map<string,number>();
 constructor(private readonly dataRoot:string,private readonly capture= captureLocalFrame){this.root=path.join(dataRoot,'ProjectCovers');this.thumbs=path.join(dataRoot,'Thumbs');}
 private cacheRoot(create:boolean):boolean{try{if(create)fs.mkdirSync(this.root,{mode:0o700});}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')return false;}try{const s=fs.lstatSync(this.root);return s.isDirectory()&&!s.isSymbolicLink()&&fs.realpathSync(path.dirname(this.root))===fs.realpathSync(this.dataRoot);}catch{return false;}}
 private key(card:RecentProjectCard){return digest((card.workspaceId??'')+'\0'+(process.platform==='win32'?card.filePath.toLowerCase():card.filePath));}
 private read(key:string,revision:string):Buffer|undefined {
  if(!this.cacheRoot(false))return;
  const file=path.join(this.root,key+'.json');if(!regular(file,MAX_RECORD))return;
  try{const r=JSON.parse(fs.readFileSync(file,'utf8')) as Entry;if(r.version!==1||r.key!==key||r.revision!==revision||typeof r.jpeg!=='string'||r.jpeg.length>MAX_RECORD)return;const bytes=Buffer.from(r.jpeg,'base64');if(jpeg(bytes))return bytes;}catch{/* corrupt regenerable cache */}
 }
 private ready(bytes:Buffer):ProjectCoverResult{return {status:'ready',imageUrl:'data:image/jpeg;base64,'+bytes.toString('base64')};}
 private save(key:string,revision:string,bytes:Buffer):void {
  if(!jpeg(bytes)||!this.cacheRoot(true))return;const file=path.join(this.root,key+'.json');
  try{const names=fs.readdirSync(this.root).filter(n=>/^[a-f0-9]{64}\.json$/.test(n));
   // Only generated cover cache records; do not delete original assets or unknown files.
   if(!fs.existsSync(file)&&names.length>=MAX_CACHE){const oldest=names.map(n=>path.join(this.root,n)).filter(f=>regular(f,MAX_RECORD)).sort((a,b)=>fs.statSync(a).mtimeMs-fs.statSync(b).mtimeMs)[0];if(!oldest)return;const value=JSON.parse(fs.readFileSync(oldest,'utf8')) as Entry;if(value.version!==1||value.key+'.json'!==path.basename(oldest)||typeof value.jpeg!=='string')return;fs.unlinkSync(oldest);}
   writeDurableJson(file,{version:1,key,revision,updatedAt:Date.now(),jpeg:bytes.toString('base64')} satisfies Entry);
  }catch{/* Cache failure must not make a project or save fail. */}
 }
 private existingThumb(asset:MediaAsset,file:string,time:number,minTime:number,maxTime:number):Buffer|undefined{
  const count=asset.kind==='image'?1:8;const index=asset.kind==='image'?0:Math.max(0,Math.min(7,Math.round(time/Math.max(.1,asset.duration)*count-.5)));
  const stamp=asset.kind==='image'?0:(index+.5)/count*Math.max(.1,asset.duration);
  if(asset.kind!=='image'&&(stamp<minTime||stamp>maxTime))return;
  const dir=path.join(this.thumbs,fileHashKey(file)+'-'+count);const thumb=path.join(dir,`f${index}.jpg`);
  try{for(const p of [this.thumbs,dir]){const st=fs.lstatSync(p);if(!st.isDirectory()||st.isSymbolicLink())return;}if(!regular(thumb,MAX_JPEG))return;const bytes=fs.readFileSync(thumb);return jpeg(bytes)?bytes:undefined;}catch{return;}
 }
 request(card:RecentProjectCard,readSource:SourceReader,isCurrent:CurrentCheck):Promise<ProjectCoverResult> {
  if(!card.exists||!card.workspaceId||!card.revision||!/^[a-f0-9]{64}$/.test(card.revision)||!card.clipCount)return Promise.resolve(unavailable);
  const key=this.key(card),revision=card.revision,runKey=key+':'+revision;
  const cached=this.read(key,revision);if(cached)return Promise.resolve(this.ready(cached));
  const lastFailure=this.failedAt.get(runKey);if(lastFailure&&Date.now()-lastFailure<60000)return Promise.resolve(unavailable);
  const same=this.pending.get(runKey);if(same)return same;
  if(this.pending.size>=MAX_QUEUE)return Promise.resolve({status:'deferred'});
  const work=this.tail.then(async()=>{
   try{if(!isCurrent())return unavailable;const again=this.read(key,revision);if(again)return this.ready(again);const project=readSource();if(!project)return unavailable;
    const deadline=Date.now()+2000;const trackIds=new Set(project.videoTracks.filter(t=>!t.hidden).map(t=>t.id));const assets=new Map(project.assets.map(a=>[a.id,a]));
    const clips=project.clips.filter(c=>trackIds.has(c.trackID)&&['video','image'].includes(c.kind)&&c.duration>0&&c.transform?.opacity!==0).sort((a,b)=>a.start-b.start);
    let attempted=0,scanned=0;
    for(const clip of clips){if(Date.now()>=deadline||attempted>=2||scanned++>=12)break;const asset=clip.assetID?assets.get(clip.assetID):undefined;if(!asset||asset.kind==='audio'||(asset.kind==='video'&&(!Number.isFinite(asset.duration)||asset.duration<=0)))continue;const file=localAsset(asset,card.filePath);if(!file)continue;attempted++;
     const sourceAt=(local:number)=>{const t=clipSourceTimeAt(clip,clip.start+local);return Math.max(0,Math.min(Math.max(0,asset.duration-.02),clip.reversed?asset.duration-t:t));};
     const a=asset.kind==='image'?0:sourceAt(0),b=asset.kind==='image'?0:sourceAt(clip.duration),time=asset.kind==='image'?0:sourceAt(Math.min(clip.duration*.35,.6));
     const bytes=this.existingThumb(asset,file,time,Math.min(a,b),Math.max(a,b))??await this.capture(file,time,Math.max(0,deadline-Date.now()));
     if(bytes&&jpeg(bytes)&&isCurrent()){this.save(key,revision,bytes);return this.ready(bytes);}
    }
    if(this.failedAt.size>=MAX_CACHE)this.failedAt.delete(this.failedAt.keys().next().value!);this.failedAt.set(runKey,Date.now());return unavailable;
   }catch{return unavailable;}finally{this.pending.delete(runKey);}
  });this.pending.set(runKey,work);this.tail=work;return work;
 }
}
