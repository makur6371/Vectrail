import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { ProjectStore } from '../../state';
import type { MediaAsset, Project } from '../../../shared/types';
import { cloneProject } from '../../../shared/project';
import type { IosImportState,IosReceiveRequest,IosStagedFile } from '../../../shared/iosImportTypes';
import type { VectrailPlugin } from '../types';
import { extractThumbnailStrip } from '../../engine/ffmpeg';
import { iosUsbService } from './usbService';
import { NekoDropWatcher, type NekoDropEvent } from './nekodrop';
import { LocalSendReceiver,getLocalSendInterfaceStatus,type LocalSendEvent } from './wireless';

export interface VerifiedIosFile {id:string;path:string;name:string;size:number}
const importUnsupportedExtensions=new Set(['.heic','.heif','.dng']);
const allowedExtensions=new Set(['.mov','.mp4','.m4v','.avi','.mkv','.webm','.jpg','.jpeg','.png','.webp','.heic','.heif','.tiff','.tif','.bmp','.gif','.dng']);
export function verifyIosTransferFile(root:string,file:VerifiedIosFile):VerifiedIosFile {
  const parent=fs.realpathSync(root), resolved=fs.realpathSync(file.path);
  const relative=path.relative(parent,resolved), stat=fs.statSync(resolved);
  if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative)||!stat.isFile()||
    !Number.isSafeInteger(file.size)||file.size<=0||stat.size!==file.size||!allowedExtensions.has(path.extname(resolved).toLowerCase()))
    throw new Error('Transferred file is outside the import folder, unsupported, incomplete or changed');
  return {...file,path:resolved,name:path.basename(resolved)};
}
class ImportDraft extends ProjectStore {
  constructor(){super(true);}
  override async warmAsset(_asset:MediaAsset):Promise<void>{}
}
/** Probe through the existing import engine without mutating the open project until all selected files are valid. */
export async function importVerifiedIosFiles(store:ProjectStore,files:VerifiedIosFile[],assertCurrent:()=>boolean=()=>true) {
  if(!files.length)throw new Error('Select at least one verified file');
  if(files.some(f=>importUnsupportedExtensions.has(path.extname(f.path).toLowerCase())))throw new Error('Some originals are not supported for direct editor import; files retained');
  const signatures=files.map(f=>{
    const stat=fs.statSync(f.path);
    if(!stat.isFile()||stat.size!==f.size||!allowedExtensions.has(path.extname(f.path).toLowerCase()))throw new Error('Copied file is missing, changed or unsupported');
    return {size:stat.size,mtimeMs:stat.mtimeMs};
  });
  const original=store.project, signature=JSON.stringify(original),filePath=store.filePath;
  const draft=new ImportDraft();draft.project=cloneProject(original);
  try {
    const result=await draft.importFiles(files.map(f=>f.path));
    if(files.some(file=>!result.some(asset=>path.resolve(asset.path)===path.resolve(file.path))))
      throw new Error('Some originals are not supported by the current media engine; originals retained on disk, no timeline or library changes made');
    if(files.some((f,i)=>{const stat=fs.statSync(f.path);return !stat.isFile()||stat.size!==signatures[i].size||stat.mtimeMs!==signatures[i].mtimeMs;}))
      throw new Error('Copied original changed during verification; no library changes made');
    if(!assertCurrent()||store.project!==original||store.filePath!==filePath||JSON.stringify(store.project)!==signature)
      throw new Error('Project changed during import; no library changes were made');
    if(JSON.stringify(draft.project)!==signature) {
      store.replaceProject(draft.project,true,{label:'Import iPhone originals',role:'User',actor:'iPhone Import'});
      for(const asset of result)if(!original.assets.some(a=>a.id===asset.id))void store.warmAsset(asset).catch(()=>{});
    }
    return result;
  } finally { draft.dispose(); }
}
type Staged=IosStagedFile&VerifiedIosFile&{root:string};
export class IosImportPlugin implements VectrailPlugin {
  readonly id='apple-ios-import'; readonly name='iPhone / iPad Direct Import (Beta)'; readonly nameZh='iPhone / iPad 原片导入（Beta）';
  readonly version='0.1.0-beta'; readonly description='USB media copy and explicitly approved local LocalSend transfers';
  readonly descriptionZh='USB 原片拷贝及手动批准的局域网 LocalSend 传输'; readonly defaultEnabled=true;
  private enabled=false;private opened=false;private generation=0;private openedProject?:Project;private openedPath?:string;
  private devices:IosImportState['devices']=[];private media:IosImportState['media']=[];private driverAvailable?:boolean;private usbMessage?:string;private selectedDevice?:string;
  private usbJobId?:string;private usbProgress?:IosImportState['usbProgress'];private wifiDir?:string;private request?:IosReceiveRequest;private receiving=false;
  private wifiStarting=false;private wifiReceived=0;private wifiTotal=0;private progressFiles=new Map<string,number>();
  private staged=new Map<string,Staged>();private errors:string[]=[];private busyImport=false;private readonly wireless:LocalSendReceiver;
  private readonly nekodrop:NekoDropWatcher;
  private nekodropStagingDir?:string;
  private nekodropInboxDir:string;
  private nekodropDetected=0;
  private nekodropDuplicates=0;
  private nekodropStarting=false;
  constructor(private store:ProjectStore,private root:string,private onState:(state:IosImportState)=>void=()=>{}) {
    this.wireless=new LocalSendReceiver(event=>this.handleWifi(event));
    this.nekodropInboxDir=path.join(this.root,'NekoDrop-Inbox');
    this.nekodrop=new NekoDropWatcher(event=>this.handleNekodrop(event));
  }
  init(){this.enabled=true;}
  async dispose(){this.enabled=false;await this.closeDialog();}
  getHealth():{healthy:boolean;state:'busy'|'ready'|'unverified'} {
    // Read cached flags only: plugin list must not scan USB or enumerate LAN.
    if(this.usbJobId||this.receiving||this.wireless.getStatus().running||this.nekodrop.isWatching()||this.busyImport)return {healthy:true,state:'busy'};
    return {healthy:true,state:this.driverAvailable&&this.devices.length?'ready':'unverified'};
  }
  hasPendingWrites():boolean {return Boolean(this.opened||this.usbJobId||this.receiving||this.wifiStarting||this.nekodropStarting||this.wireless.getStatus().running||this.nekodrop.isWatching()||this.busyImport);}
  private requireOpen(){if(!this.enabled||!this.opened)throw new Error('Open the enabled iPhone import plugin first');}
  private transferDir(){fs.mkdirSync(this.root,{recursive:true});const dir=path.join(this.root,randomUUID());fs.mkdirSync(dir);return dir;}
  private publish(){this.onState(this.snapshot());}
  private addError(e:unknown){this.errors=[...this.errors.slice(-29),e instanceof Error?e.message:String(e)];}
  private sameProject(){return this.openedProject===this.store.project&&this.openedPath===this.store.filePath;}
  snapshot():IosImportState {
    const status=this.wireless.getStatus();
    const lan=this.opened?getLocalSendInterfaceStatus():{interfaces:[]};
    const routes:IosImportState['routes']={
      usb:process.platform!=='win32'?'unsupported':!this.enabled?'disabled':this.usbJobId?'receiving':this.driverAvailable===false?'dependency_missing':this.driverAvailable===undefined?'unchecked':this.devices.length?'available':'waiting_device',
      wifi:!this.enabled?'disabled':this.receiving?'receiving':status.running?'listening':!this.opened?'unchecked':'error' in lan&&lan.error?'blocked':lan.interfaces.length?'available':'blocked',
      nekodrop:!this.enabled?'disabled':this.nekodrop.isWatching()?'listening':'external_unverified'
    };
    return {routes,opened:this.opened,enabled:this.enabled,destinationRoot:this.root,projectTitle:this.store.snapshot().title,projectChanged:this.opened&&!this.sameProject(),
      driverAvailable:this.driverAvailable,usbMessage:this.usbMessage,devices:this.devices,media:this.media,selectedDevice:this.selectedDevice,usbJobId:this.usbJobId,usbProgress:this.usbProgress,
      interfaces:lan.interfaces,wifi:{interfaceError:'error' in lan?lan.error:undefined,running:status.running,host:status.host,port:status.port,alias:status.alias,
        request:this.request,receiving:this.receiving,received:this.wifiReceived,total:this.wifiTotal},
      nekodrop:{
        watching:this.nekodrop.isWatching(),
        inboxDir:this.nekodrop.getInboxDir()||this.nekodropInboxDir,
        detectedFiles:this.nekodropDetected,
        skippedDuplicates:this.nekodropDuplicates,
      },
      staged:Array.from(this.staged.values(),({id,name,size,source,imported,importSupported,savedPath,sha256,thumbDataUrl})=>({id,name,size,source,imported,importSupported,savedPath,sha256,thumbDataUrl})),errors:this.errors,busyImport:this.busyImport};
  }
  openDialog(){if(!this.enabled)throw new Error('Enable the iPhone import plugin first');if(!this.opened){this.opened=true;this.generation++;this.openedProject=this.store.project;this.openedPath=this.store.filePath;this.errors=[];}this.publish();return this.snapshot();}
  async closeDialog(){
    this.opened=false;this.generation++;
    if(this.usbJobId)iosUsbService.cancel(this.usbJobId);
    this.usbJobId=undefined;this.usbProgress=undefined;this.devices=[];this.media=[];this.selectedDevice=undefined;this.driverAvailable=undefined;this.usbMessage=undefined;
    await this.stopNekodrop();
    await this.stopWifi();this.publish();return this.snapshot();
  }
  async scanUsb(){
    this.requireOpen();if(this.usbJobId)throw new Error('USB copy is running');
    const gen=this.generation;const list=await iosUsbService.listDevices();
    if(this.opened&&gen===this.generation){this.devices=list.devices;this.driverAvailable=list.driverAvailable;this.usbMessage=list.message;this.media=[];this.selectedDevice=undefined;this.publish();}
    return this.snapshot();
  }
  async listUsbMedia(deviceId:string){
    this.requireOpen();if(this.usbJobId)throw new Error('USB copy is running');
    if(!this.devices.some(d=>d.id===deviceId))throw new Error('Select a discovered USB device');
    const gen=this.generation;this.selectedDevice=deviceId;this.media=[];this.publish();
    const media=await iosUsbService.listMedia(deviceId);
    if(this.opened&&gen===this.generation&&this.selectedDevice===deviceId){this.media=media;this.publish();}
    return this.snapshot();
  }
  private computeSha256Sync(filePath:string):string|undefined {
    try {
      const fd=fs.openSync(filePath,'r');
      try {
        const hasher=createHash('sha256');
        const buf=Buffer.allocUnsafe(256*1024);
        let pos=0;
        while(true){
          const read=fs.readSync(fd,buf,0,buf.length,pos);
          if(read<=0)break;
          hasher.update(buf.subarray(0,read));
          pos+=read;
        }
        return hasher.digest('hex');
      } finally {fs.closeSync(fd);}
    } catch {return undefined;}
  }
  private stage(root:string,file:VerifiedIosFile,source:'usb'|'wifi'|'nekodrop',explicitSha256?:string){
    try {
      const verified=verifyIosTransferFile(root,file);
      const sha256=explicitSha256 ?? (verified.size>=512 ? this.computeSha256Sync(verified.path) : undefined);
      if(sha256 && verified.size>=512 && [...this.staged.values()].some(s=>s.sha256===sha256)){
        if(source==='nekodrop') this.nekodropDuplicates++;
        return;
      }
      const id=randomUUID();
      const ext=path.extname(verified.path).toLowerCase();
      const importSupported=!importUnsupportedExtensions.has(ext);
      this.staged.set(id,{...verified,id,root,source,imported:false,savedPath:verified.path,importSupported,sha256});
      if(importSupported && verified.size>=256){
        const isVideo=ext==='.mov'||ext==='.mp4'||ext==='.m4v'||ext==='.avi'||ext==='.mkv'||ext==='.webm';
        void extractThumbnailStrip({id,path:verified.path,name:verified.name,kind:isVideo?'video':'image',duration:1,width:0,height:0,fps:30,hasAudio:false},1)
          .then(strip=>{
            const item=this.staged.get(id);
            if(item && strip[0]){item.thumbDataUrl=strip[0];this.publish();}
          })
          .catch(()=>{});
      }
    }catch(e){this.addError(e);}
  }
  async startNekodrop(inboxDir?:string){
    this.requireOpen();
    if(this.nekodropStarting||this.nekodrop.isWatching())throw new Error('Stop the existing NekoDrop folder watcher first');
    const gen=this.generation;this.nekodropStarting=true;
    try{
    const targetInbox=(inboxDir?.trim()||this.nekodropInboxDir);
    this.nekodropInboxDir=path.resolve(targetInbox);
    this.nekodropStagingDir=this.transferDir();
    const existingHashes=[...this.staged.values()].map(s=>s.sha256).filter((h):h is string=>Boolean(h));
    this.nekodrop.seedKnownHashes(existingHashes);
    await this.nekodrop.start(this.nekodropInboxDir,this.nekodropStagingDir);if(!this.opened||gen!==this.generation)await this.nekodrop.stop();}finally{this.nekodropStarting=false;}
    this.publish();
    return this.snapshot();
  }
  async scanNekodrop(){
    this.requireOpen();
    await this.nekodrop.scanOnce();
    this.publish();
    return this.snapshot();
  }
  async stopNekodrop(){
    await this.nekodrop.stop();
    this.publish();
    return this.snapshot();
  }
  private handleNekodrop(event:NekoDropEvent){
    if(!this.opened||!this.enabled)return;
    if(event.type==='staged'&&this.nekodropStagingDir){
      this.nekodropDetected++;
      this.stage(this.nekodropStagingDir,event.file,'nekodrop',event.file.sha256);
    } else if(event.type==='duplicate'){
      this.nekodropDuplicates++;
    } else if(event.type==='rejected'){
      this.addError(`NekoDrop rejected ${event.name}: ${event.reason}`);
    }
    this.publish();
  }
  async copyUsb(deviceId:string,ids:string[]){
    this.requireOpen();if(this.usbJobId)throw new Error('USB copy already running');
    if(deviceId!==this.selectedDevice||!Array.isArray(ids)||!ids.length||ids.length>1000||new Set(ids).size!==ids.length||ids.some(id=>!this.media.some(m=>m.id===id)))
      throw new Error('Select media from the current USB listing');
    const jobId=randomUUID(),root=this.transferDir(),selected=new Map(this.media.filter(m=>ids.includes(m.id)).map(m=>[m.id,m]));
    this.usbJobId=jobId;this.usbProgress=undefined;this.publish();
    try{
      const result=await iosUsbService.copySelected({deviceId,ids,directory:root,jobId},p=>{if(this.usbJobId===jobId){this.usbProgress=p;this.publish();}});
      for(const f of result.files){const original=selected.get(f.id);if(original&&original.size===f.size)this.stage(root,{...f,name:original.name},'usb');else this.addError('USB transfer size did not match selected media');}
      for(const err of result.errors)this.addError(err.error);
      if(result.cancelled)this.addError('USB copy cancelled; verified copies retained.');
    }catch(e){this.addError(e);}
    finally{if(this.usbJobId===jobId)this.usbJobId=undefined;this.publish();}
    return this.snapshot();
  }
  cancelUsb(){if(this.usbJobId)iosUsbService.cancel(this.usbJobId);return this.snapshot();}
  async startWifi(host:string){
    this.requireOpen();if(this.wifiStarting||this.wireless.getStatus().running)throw new Error('Stop the existing receiver first');
    const lan=getLocalSendInterfaceStatus();
    if(lan.error)throw new Error(lan.error);
    if(!lan.interfaces.some(i=>i.address===host))throw new Error('Select an available private LAN address');
    this.wifiDir=this.transferDir();this.request=undefined;this.receiving=false;this.wifiReceived=0;this.wifiTotal=0;
    const gen=this.generation;this.wifiStarting=true;
    try{await this.wireless.start({host,destinationDir:this.wifiDir,alias:'Vectrail'});if(!this.opened||gen!==this.generation)await this.stopWifi();}finally{this.wifiStarting=false;}
    this.publish();return this.snapshot();
  }
  confirmWifi(sessionId:string,approved:boolean){
    this.requireOpen();if(this.request?.sessionId!==sessionId||this.receiving)throw new Error('Receive request expired');
    const ok=approved?this.wireless.approve(sessionId):this.wireless.reject(sessionId);
    if(!ok)throw new Error('Receive request expired');
    if(approved){this.receiving=true;this.wifiReceived=0;this.wifiTotal=this.request.files.reduce((n,f)=>n+f.size,0);this.progressFiles.clear();}
    else this.request=undefined;
    this.publish();return this.snapshot();
  }
  async stopWifi(){await this.wireless.stop();this.request=undefined;this.receiving=false;this.wifiDir=undefined;this.publish();return this.snapshot();}
  private handleWifi(event:LocalSendEvent){
    if(event.type==='pending'){
      if(!this.opened||!this.enabled){this.wireless.reject(event.sessionId);return;}
      this.request={sessionId:event.sessionId,sender:event.sender,files:event.files};this.receiving=false;
    } else if(event.type==='progress'&&this.request?.sessionId===event.sessionId){
      this.progressFiles.set(event.fileId,event.received);this.wifiReceived=[...this.progressFiles.values()].reduce((n,v)=>n+v,0);
    } else if(event.type==='completed'){
      if(this.receiving&&this.request?.sessionId===event.sessionId&&this.wifiDir){
        const originals=new Map(this.request.files.map(f=>[f.id,f]));
        for(const f of event.files){const original=originals.get(f.id);if(original?.size===f.size)this.stage(this.wifiDir,f,'wifi');else this.addError('Wireless transfer size did not match approved file');}
      }
      this.request=undefined;this.receiving=false;
    } else if(event.type==='rejected'||event.type==='error'||event.type==='cancelled'){
      if(this.request?.sessionId===event.sessionId){this.request=undefined;this.receiving=false;}if(event.type!=='rejected')this.addError(event.message);
    }
    this.publish();
  }
  async importSelected(ids:string[]){
    return (await this.importSelectedWithReceipt(ids)).state;
  }
  /** Trusted host adapter for already copied, explicitly selected originals.
   * The guard executes synchronously at the existing atomic project commit boundary. */
  async importSelectedWithReceipt(ids:string[],assertAuthorized:()=>boolean=()=>true):Promise<{state:IosImportState;importedAssetIds:string[]}> {
    this.requireOpen();if(this.busyImport)throw new Error('Import already running');
    if(!this.sameProject())throw new Error('Project changed; close and reopen to explicitly select this project');
    if(!Array.isArray(ids)||!ids.length||ids.length>1000||new Set(ids).size!==ids.length)throw new Error('Select copied media');
    const files=ids.map(id=>{const f=this.staged.get(id);if(!f||f.imported||!f.importSupported)throw new Error('Unknown, already imported, or not directly supported by the editor');return verifyIosTransferFile(f.root,f);});
    const gen=this.generation;this.busyImport=true;this.publish();
    let importedAssetIds:string[]=[];
    try{
      const imported=await importVerifiedIosFiles(this.store,files,()=>this.opened&&this.enabled&&gen===this.generation&&assertAuthorized());
      importedAssetIds=imported.map(asset=>asset.id);
      this.openedProject=this.store.project;this.openedPath=this.store.filePath;
      for(const id of ids)this.staged.get(id)!.imported=true;
    }finally{this.busyImport=false;this.publish();}
    return {state:this.snapshot(),importedAssetIds};
  }
}
