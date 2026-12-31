/** New Agent route, deliberately separate from the manual global import queue.
 * Main process only. The trusted supervisor supplies the actual visible approval,
 * current workspace, and assets directory from the managed project registry. */
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import tls from 'node:tls';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {createHash, randomUUID} from 'node:crypto';
import {Readable, Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {FFPROBE_BIN} from '../../engine/ffmpeg';
import type {ProjectStore} from '../../state';
import {cloneProject,newId,standardFPS} from '../../../shared/project';
import type {MediaAsset} from '../../../shared/types';
import {detectPlatform,ENGINE_CAPABILITIES,resolveBugPkMedia} from './engine';
import type {ImportOwner} from '../importCapabilityBridge';

export interface ScopedLinkWorkspace {workspaceId:string;revision:string;assetRoot:string;store:ProjectStore}
export interface ScopedLinkRequest extends ImportOwner {requestId:string;url:string;route:'direct_https'|'bugpk'}
export interface LinkApproval {
  operationId:string;workspaceId:string;sessionId:string;phase:'resolve'|'download';url:string;recipient:string;
  maxBytes:number;requiresRightsConfirmation:true;
}
type LinkState='awaiting_approval'|'resolving'|'downloading'|'verifying'|'committing'|'imported'|'cancelled'|'failed'|'stale'|'receipt_unverified';
export interface ScopedLinkStatus {operationId:string;state:LinkState;processedBytes:number;totalBytes?:number;importedAssetIds:string[];errorCode?:'denied'|'stale'|'unavailable'|'invalid_media'|'transfer_failed'|'invalid_receipt'}
export interface ResponseBody {body:Readable;status:number;contentLength?:number;contentType:string;contentEncoding?:string}
type OpenResponse=(url:string,signal:AbortSignal)=>Promise<ResponseBody>;
type VideoMeta=Pick<MediaAsset,'width'|'height'|'duration'|'fps'|'hasAudio'>;
const MAX_MEDIA=500*1024*1024,MAX_JSON=1024*1024;
const exec=promisify(execFile);
function abortable<T>(promise:Promise<T>,signal:AbortSignal):Promise<T>{
  if(signal.aborted){void promise.catch(()=>undefined);return Promise.reject(signal.reason);}
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
    promise.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
  });
}
const validOpaque=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=256&&!/[\u0000\r\n]/.test(v);
export function exactHttpsUrl(input:string):URL {
  if(typeof input!=='string'||input.length>8192||/[\s\u0000-\u001f\u007f]/.test(input)||!input.startsWith('https://'))throw Error('Only one exact HTTPS URL is supported.');
  const url=new URL(input),host=url.hostname.toLowerCase();
  if(url.protocol!=='https:'||url.username||url.password||url.port||url.hash||isIP(host)||!host.includes('.')||host.endsWith('.')||
    /(?:^|\.)(localhost|local|internal|lan|home|test|invalid|example|onion)$/.test(host)||host.startsWith('['))throw Error('URL is not an approved public HTTPS target.');
  return url;
}
export function isPublicIpv4(address:string):boolean {
  if(isIP(address)!==4)return false;
  const [a,b,c]=address.split('.').map(Number);
  return a>0&&a<224&&a!==10&&a!==127&&!(a===100&&b>=64&&b<=127)&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&
    !(a===192&&(b===168||b===0||b===88&&c===99))&&!(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113);
}
/** Single HTTPS request, pinned public IPv4, original Host/SNI and strict TLS.
 * No proxy, cookies, credential headers, redirects, system downloader config. */
export const openScopedHttps:OpenResponse=async(raw,signal)=>{
  const url=exactHttpsUrl(raw);
  signal.throwIfAborted();
  const addresses=await abortable(lookup(url.hostname,{all:true,family:4}),signal);
  signal.throwIfAborted();
  if(!addresses.length||addresses.some(a=>!isPublicIpv4(a.address)))throw Error('DNS resolved to a restricted or unavailable address.');
  return new Promise((resolve,reject)=>{
    const req=https.request({hostname:addresses[0].address,servername:url.hostname,port:443,path:url.pathname+url.search,method:'GET',agent:false,
      headers:{Host:url.host,'Accept-Encoding':'identity','User-Agent':'Vectrail/2.0 scoped import'},
      rejectUnauthorized:true,checkServerIdentity:(_name,cert)=>tls.checkServerIdentity(url.hostname,cert),signal},res=>{
      const length=res.headers['content-length'];
      const contentLength=typeof length==='string'&&/^\d+$/.test(length)?Number(length):undefined;
      resolve({body:res,status:res.statusCode??0,contentLength,contentType:String(res.headers['content-type']??''),contentEncoding:String(res.headers['content-encoding']??'identity')});
    });
    req.setTimeout(20000,()=>req.destroy(Error('Connection timed out')));
    req.on('error',reject);req.end();
  });
};
function requireResponse(res:ResponseBody,max:number,requireLength:boolean) {
  if(res.status!==200||(res.contentEncoding&&res.contentEncoding!=='identity')||
    (res.contentLength!==undefined&&(!Number.isSafeInteger(res.contentLength)||res.contentLength<=0||res.contentLength>max))||
    (requireLength&&res.contentLength===undefined)){res.body.destroy();throw Error('Response status, encoding or length is not supported.');}
}
async function boundedJson(open:OpenResponse,url:string,signal:AbortSignal):Promise<unknown>{
  const parsed=exactHttpsUrl(url);
  if(parsed.hostname!=='api.bugpk.com'||!parsed.pathname.startsWith('/api/'))throw Error('Resolver recipient changed.');
  const res=await open(parsed.href,signal);requireResponse(res,MAX_JSON,false);
  if(!/^application\/(?:json|[^;]+\+json)(?:;|$)/i.test(res.contentType)){res.body.destroy();throw Error('Invalid resolver response content type');}
  const chunks:Buffer[]=[];let n=0;
  try{for await(const data of res.body){signal.throwIfAborted();const chunk=Buffer.from(data);n+=chunk.length;if(n>MAX_JSON)throw Error('Resolver response too large');chunks.push(chunk);}
    if(res.contentLength!==undefined&&res.contentLength!==n)throw Error('Incomplete resolver response');
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }finally{if(!res.body.readableEnded)res.body.destroy();}
}
async function downloadOne(open:OpenResponse,url:string,target:string,signal:AbortSignal,progress:(n:number,total:number)=>void,maxBytes:number):Promise<{bytes:number;sha256:string}>{
  const res=await open(exactHttpsUrl(url).href,signal);requireResponse(res,maxBytes,true);
  if(!/^(?:video\/(?:mp4|quicktime)|application\/octet-stream)(?:;|$)/i.test(res.contentType)){res.body.destroy();throw Error('This route imports MP4/MOV video only.');}
  let n=0;const hash=createHash('sha256'),total=res.contentLength!;
  const meter=new Transform({transform(chunk:Buffer,_enc,cb){n+=chunk.length;if(n>total||n>maxBytes)return cb(Error('Response exceeded approved size'));
    hash.update(chunk);progress(n,total);cb(null,chunk);}});
  await pipeline(res.body,meter,fs.createWriteStream(target,{flags:'wx',mode:0o600}),{signal});
  if(n!==total)throw Error('Incomplete media transfer');
  return {bytes:n,sha256:hash.digest('hex')};
}
/** Only a real, local ISO BMFF video is accepted. Restrict protocols and demuxer;
 * no external MOV data references. Verification is bounded; no media code/plugins. */
export async function probeScopedMp4(file:string,signal:AbortSignal):Promise<VideoMeta>{
  const fd=fs.openSync(file,'r');
  try{const header=Buffer.alloc(16);if(fs.readSync(fd,header,0,16,0)!==16||header.toString('ascii',4,8)!=='ftyp')throw Error('Not an ISO BMFF video');}
  finally{fs.closeSync(fd);}
  const {stdout}=await exec(FFPROBE_BIN,['-v','error','-protocol_whitelist','file','-enable_drefs','0','-use_absolute_path','0','-f','mov','-show_format','-show_streams','-of','json',file],
    {timeout:20000,maxBuffer:1024*1024,windowsHide:true,signal});
  const info=JSON.parse(stdout) as {format?:{duration?:string};streams?:Array<{codec_type?:string;width?:number;height?:number;duration?:string;avg_frame_rate?:string;disposition?:{attached_pic?:number}}>};
  const stream=info.streams?.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
  const width=Number(stream?.width),height=Number(stream?.height),duration=Number(stream?.duration||info.format?.duration);
  const [n,d]=(stream?.avg_frame_rate??'0/0').split('/').map(Number),fps=n/d;
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>8192||height>8192||
    !Number.isFinite(duration)||duration<=0||duration>3600||!Number.isFinite(fps)||fps<=0||fps>240)throw Error('Invalid or unsupported video stream');
  return {width,height,duration,fps:standardFPS(fps),hasAudio:Boolean(info.streams?.some(s=>s.codec_type==='audio'))};
}
interface Job {request:ScopedLinkRequest;status:ScopedLinkStatus;controller:AbortController;promise:Promise<ScopedLinkStatus>;committed:boolean}
const done=new Set<LinkState>(['imported','cancelled','failed','stale','receipt_unverified']);
const publicStatus=(s:ScopedLinkStatus):ScopedLinkStatus=>({...s,importedAssetIds:[...s.importedAssetIds]});
export class ScopedLinkImportService {
  private jobs=new Map<string,Job>();
  constructor(private getWorkspace:()=>ScopedLinkWorkspace|undefined,private enabled:()=>boolean,private publicAllowed:()=>boolean,
    private approve:(request:Readonly<LinkApproval>)=>Promise<boolean>,private open:OpenResponse=openScopedHttps,
    private probe:typeof probeScopedMp4=probeScopedMp4,private maxBytes=MAX_MEDIA,private assertHostCommit?:()=>void){}
  private match(r:ImportOwner,strict=true):ScopedLinkWorkspace|undefined{
    const current=this.getWorkspace();return current?.workspaceId===r.workspaceId&&(!strict||current.revision===r.revision)?current:undefined;
  }
  private owned(owner:ImportOwner,id:string):Job{
    const job=this.jobs.get(id);if(!job||job.request.sessionId!==owner.sessionId||job.request.workspaceId!==owner.workspaceId||job.request.revision!==owner.revision)throw Error('Unknown link import operation.');
    return job;
  }
  /** Trusted host starts the approved request; never call from a raw Agent tool.
   * The returned job ID is opaque, and progress/status never contains source URL. */
  start(input:ScopedLinkRequest):ScopedLinkStatus{
    if(Object.keys(input).some(k=>!['sessionId','workspaceId','revision','requestId','url','route'].includes(k))||
      !validOpaque(input.sessionId)||!validOpaque(input.workspaceId)||!validOpaque(input.revision)||!validOpaque(input.requestId)||
      !['direct_https','bugpk'].includes(input.route))throw Error('Invalid scoped link import request.');
    const url=exactHttpsUrl(input.url).href;
    if(input.route==='bugpk'&&(detectPlatform(url)==='generic'||!ENGINE_CAPABILITIES.bugpk.platforms.includes(detectPlatform(url))))throw Error('No scoped resolver for this source; provide an authorized direct video URL instead.');
    const request=Object.freeze({...input,url});
    for(const job of this.jobs.values())if(job.request.sessionId===request.sessionId&&job.request.workspaceId===request.workspaceId&&job.request.requestId===request.requestId){
      if(job.request.revision!==request.revision||job.request.url!==url||job.request.route!==request.route)throw Error('Conflicting link import request ID.');
      return this.status(request,job.status.operationId);
    }
    if(this.jobs.size>=128||[...this.jobs.values()].some(j=>!done.has(j.status.state)))throw Error('Only one scoped link import may be active.');
    if(!this.match(request)||!this.enabled())throw Error('Project or plugin is unavailable.');
    const status:ScopedLinkStatus={operationId:randomUUID(),state:'awaiting_approval',processedBytes:0,importedAssetIds:[]};
    const job:Job={request,status,controller:new AbortController(),promise:Promise.resolve(status),committed:false};
    this.jobs.set(status.operationId,job);
    job.promise=this.run(job);
    return publicStatus(job.status);
  }
  status(owner:ImportOwner,id:string):ScopedLinkStatus{
    const j=this.owned(owner,id),live=this.match(owner,false);
    if(!live)return {operationId:id,state:'stale',processedBytes:0,importedAssetIds:[],errorCode:'stale'};
    if(j.status.state==='imported'&&!j.status.importedAssetIds.every(id=>live.store.project.assets.some(a=>a.id===id)))
      return {...publicStatus(j.status),state:'receipt_unverified',importedAssetIds:[],errorCode:'invalid_receipt'};
    return publicStatus(j.status);
  }
  wait(owner:ImportOwner,id:string):Promise<ScopedLinkStatus>{return this.owned(owner,id).promise.then(()=>this.status(owner,id));}
  cancel(owner:ImportOwner,id:string):ScopedLinkStatus{
    const j=this.owned(owner,id);if(!done.has(j.status.state)&&!j.committed)j.controller.abort();return this.status(owner,id);
  }
  cancelAll():void{for(const j of this.jobs.values())if(!done.has(j.status.state)&&!j.committed)j.controller.abort();}
  private async run(job:Job):Promise<ScopedLinkStatus>{
    const {request:r,controller,status:s}=job,signal=controller.signal;
    let temp:string|undefined,finalDir:string|undefined,attempted:{store:ProjectStore;asset:MediaAsset}|undefined;
    const failure:{code:ScopedLinkStatus['errorCode']}={code:'transfer_failed'};
    const guard=()=>{signal.throwIfAborted();if(!this.enabled()||!this.match(r)||r.route==='bugpk'&&!this.publicAllowed())throw Error('Stale project or revoked permission');};
    const ensureApproval=async(phase:LinkApproval['phase'],url:string,recipient:string,maxBytes:number)=>{
      guard();s.state='awaiting_approval';
      // Host is responsible for visible exact source/recipient and rights confirmation.
      if(!await abortable(this.approve(Object.freeze({operationId:s.operationId,workspaceId:r.workspaceId,sessionId:r.sessionId,phase,url,recipient,maxBytes,requiresRightsConfirmation:true})),signal)) {failure.code='denied';throw Error('Approval denied');}
      guard();
    };
    // Active job only; stop transfer promptly on context/permission change. Idle has no timers.
    const watchdog=setInterval(()=>{if(!job.committed&&(!this.enabled()||!this.match(r)||r.route==='bugpk'&&!this.publicAllowed()))controller.abort();},250);
    const deadline=setTimeout(()=>controller.abort(),180000);watchdog.unref?.();deadline.unref?.();
    try{
      guard();let direct=r.url;
      if(r.route==='bugpk'){
        if(!this.publicAllowed()){failure.code='unavailable';throw Error('Public resolver disabled');}
        await ensureApproval('resolve',r.url,'api.bugpk.com',MAX_JSON);
        s.state='resolving';
        const result=await resolveBugPkMedia(r.url,signal,(url,sig)=>boundedJson(this.open,url,sig??signal));
        guard();const format=result.formats.find(f=>f.hasVideo&&f.extension==='mp4'&&f.url);
        if(!format?.url)throw Error('No supported video format');
        direct=exactHttpsUrl(format.url).href;
      }
      await ensureApproval('download',direct,new URL(direct).hostname,this.maxBytes);
      const context=this.match(r)!;
      const original=context.store.project,signature=JSON.stringify(original),filePath=context.store.filePath;
      const root=fs.realpathSync(context.assetRoot);
      const canonical=(p:string)=>process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p);
      if(!fs.lstatSync(context.assetRoot).isDirectory()||fs.lstatSync(context.assetRoot).isSymbolicLink()||canonical(root)!==canonical(context.assetRoot))throw Error('Project asset root is not a real approved directory');
      temp=fs.mkdtempSync(path.join(root,'.link-staging-'));
      const file=path.join(temp,'reference.mp4');s.state='downloading';
      const transfer=await downloadOne(this.open,direct,file,signal,(n,total)=>{s.processedBytes=n;s.totalBytes=total;},this.maxBytes);
      guard();s.state='verifying';failure.code='invalid_media';
      const meta=await this.probe(file,signal);
      guard();
      const stat=fs.lstatSync(file);
      if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==transfer.bytes)throw Error('Staged file changed');
      const hash=createHash('sha256');for await(const chunk of fs.createReadStream(file)){guard();hash.update(chunk);}
      if(hash.digest('hex')!==transfer.sha256)throw Error('Staged content changed after download');
      guard();
      // Recheck live store identity and content immediately before synchronous commit.
      if(this.match(r)?.store!==context.store||context.store.project!==original||context.store.filePath!==filePath||JSON.stringify(context.store.project)!==signature)throw Error('Project changed during import');
      const destination=path.join(root,'link-'+s.operationId);if(fs.existsSync(destination))throw Error('Import destination already exists');
      fs.renameSync(temp,destination);finalDir=destination;temp=undefined;
      const asset:MediaAsset={id:newId(),path:path.join(finalDir,'reference.mp4'),name:'Reference video',kind:'video',...meta};
      const draft=cloneProject(original);draft.assets.push(asset);
      if(!draft.settingsLocked&&draft.clips.length===0){draft.width=meta.width;draft.height=meta.height;draft.fps=meta.fps;}
      guard();this.assertHostCommit?.();s.state='committing';
      attempted={store:context.store,asset};
      context.store.replaceProject(draft,true,{label:'Import authorized reference video',role:'User',actor:'Link Import'});
      job.committed=context.store.project.assets.some(a=>a.id===asset.id&&a.path===asset.path);
      if(!job.committed)throw Error('No committed media receipt');
      s.state='imported';s.importedAssetIds=[asset.id];s.errorCode=undefined;
      // Warmup remains the existing editor's responsibility; scoped import does not start another heavy job.
    }catch{
      // A listener may throw *after* replaceProject has installed the asset.
      // Do not delete the referenced media or report a failed uncommitted job.
      if(attempted?.store.project.assets.some(a=>a.id===attempted!.asset.id&&a.path===attempted!.asset.path)){
        job.committed=true;s.state='imported';s.importedAssetIds=[attempted.asset.id];s.errorCode=undefined;
      }
      if(!job.committed){
        if(!this.match(r)){s.state='stale';s.errorCode='stale';}
        else if(signal.aborted||failure.code==='denied'){s.state='cancelled';if(failure.code==='denied')s.errorCode='denied';}
        else{s.state='failed';s.errorCode=failure.code;}
        s.importedAssetIds=[];
      }
    }finally{
      clearInterval(watchdog);clearTimeout(deadline);
      // Only remove directories created by this single operation, never existing project/user media.
      for(const dir of [temp,!job.committed?finalDir:undefined])if(dir){try{fs.rmSync(dir,{recursive:true,force:true});}catch{/* report failed, never claim imported */}}
    }
    return publicStatus(s);
  }
}
