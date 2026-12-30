import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { AfcClient } from './usb/afc';
import { LockdownClient, loadPairRecord } from './usb/lockdown';
import { listDevices as discoverUsbDevices, type DeviceRecord } from './usb/usbmux';

export interface UsbDevice { id:string; name:string; connection:'usb' }
export interface UsbMedia { id:string; name:string; size:number; kind:'video'|'image'; modifiedAt?:number }
export interface UsbProgress { jobId:string; id:string; bytes:number; size:number; completed:number; total:number; status:'copying'|'done'|'error'|'cancelled' }
export interface UsbCopyRequest {deviceId:string; ids:string[]; directory:string; jobId:string}
export interface UsbCopyResult { files:{id:string;path:string;size:number}[]; errors:{id:string;error:string}[]; cancelled:boolean }
export interface UsbStat {size:number;isDirectory:boolean;isSymlink:boolean;mtime:number}
export interface UsbAfcSession {
 readDirectory(remotePath:string):Promise<string[]>;
 stat(remotePath:string):Promise<UsbStat>;
 streamFile(remotePath:string,onChunk:(chunk:Buffer)=>void|Promise<void>,options?:{signal?:AbortSignal;chunkSize?:number}):Promise<number>;
 close():void;
}
export interface UsbTransport {listDevices():Promise<UsbDevice[]>;open(deviceId:string):Promise<UsbAfcSession>}
const USB_HELP='Connect an unlocked iPhone/iPad by USB; select Trust This Computer and ensure Apple Devices or iTunes is installed.';
const VIDEO=new Set(['.mov','.mp4','.m4v','.avi']);
const IMAGE=new Set(['.heic','.heif','.jpeg','.jpg','.png','.dng','.tiff','.tif','.webp','.gif']);
function localName(name:string):boolean {
 return typeof name==='string'&&name.length>0&&name.length<=240&&name!=='.'&&name!=='..'&&
 !/[<>:"/\\|?*\x00-\x1f]/.test(name)&&!/[. ]$/.test(name)&&
 !/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name);
}
function kindFor(name:string):UsbMedia['kind']|undefined{
 const ext=path.extname(name).toLowerCase();return VIDEO.has(ext)?'video':IMAGE.has(ext)?'image':undefined;
}
function usableSize(size:number){return Number.isSafeInteger(size)&&size>0;}
function deviceKey(udid:string){return createHash('sha256').update('vectrail-usb:'+udid).digest('hex').slice(0,32);}
class AppleUsbTransport implements UsbTransport {
 private devices=new Map<string,DeviceRecord>();
 async listDevices():Promise<UsbDevice[]>{
   if(process.platform!=='win32')throw new Error('This USB driver integration is for Windows.');
   const records=await discoverUsbDevices();
   this.devices.clear();
   const found:UsbDevice[]=[];
   for(const record of records){
     if(record.connectionType!=='USB'||!Number.isInteger(record.deviceId)||record.deviceId<=0||!/^[a-zA-Z0-9-]{8,128}$/.test(record.udid))continue;
     const id=deviceKey(record.udid);this.devices.set(id,record);found.push({id,name:'iPhone / iPad (USB '+(found.length+1)+')',connection:'usb'});
   }
   return found;
 }
 async open(id:string):Promise<UsbAfcSession>{
   await this.listDevices();const record=this.devices.get(id);
   if(!record)throw new Error('The selected USB device is disconnected.');
   // Pair credentials are consumed only within this process, from the existing
   // Apple mux service; never exposed to IPC, written, or logged.
   const pairing=await loadPairRecord(record.udid);
   const client=await LockdownClient.connect(record.deviceId,pairing);
   try {
     const afc=new AfcClient(await client.openServiceStream('com.apple.afc'));
     return {readDirectory:p=>afc.readDirectory(p),stat:p=>afc.stat(p),streamFile:(p,write,opts)=>afc.streamFile(p,write,opts),close(){afc.close();client.close();}};
   } catch(err){client.close();throw err;}
 }
}
type Stored={item:UsbMedia;remote:string;folder:string};
function userMessage(err:unknown):string {
 const kind=(err as {kind?:string;code?:string|number})?.kind;
 if(kind==='pair-mismatch'||kind==='not-paired'||kind==='InvalidHostID'||kind==='PasswordProtected'||kind==='PairingDialogResponsePending'||kind==='UserDeniedPairing')return USB_HELP;
 const code=(err as {code?:string|number})?.code;
 if(code==='ENOSPC')return 'Not enough space on the destination disk.';
 if(code==='EACCES'||code==='EPERM')return 'Permission denied. Check the destination directory or unlock the device.';
 return 'USB transfer failed. Reconnect and unlock the device, then retry.';
}
function known(msg:string){return Object.assign(new Error(msg),{safeUsb:true});}
function safeMessage(err:unknown){return (err as {safeUsb?:boolean})?.safeUsb===true?(err as Error).message:userMessage(err);}
async function directoryRoot(dir:string):Promise<string>{
 if(typeof dir!=='string'||!path.isAbsolute(dir)||dir.includes('\0'))throw known('Select a valid local directory.');
 const full=path.resolve(dir);
 const info=await fs.lstat(full);
 if(info.isSymbolicLink()||!info.isDirectory())throw known('Destination must be a real local directory.');
 const actual=await fs.realpath(full);
 if(process.platform==='win32'&&(actual.startsWith('\\\\')||full.startsWith('\\\\')))throw known('Select a local disk directory.');
 return actual;
}
async function publish(part:string,dir:string,name:string):Promise<string>{
 const ext=path.extname(name),base=path.basename(name,ext);
 // An NTFS hard link atomically publishes the verified part without overwrite.
 // Refuse rather than falling back to racy rename-over-existing on another filesystem.
 for(let i=0;i<10000;i++){
   const final=path.join(dir,i?base+' ('+i+')'+ext:name);
   if(path.dirname(final)!==dir)throw known('Unsafe output filename.');
   try {await fs.link(part,final);return final;}
   catch(err){const code=(err as NodeJS.ErrnoException).code;if(code==='EEXIST')continue;if(code==='ENOTSUP'||code==='EXDEV'||code==='ENOSYS')throw known('Destination filesystem must support safe atomic file publication (for example NTFS).');throw err;}
 }throw known('Too many copies with the same filename.');
}
export class IosUsbService {
 private cache=new Map<string,Map<string,Stored>>();
 private jobs=new Map<string,{controller:AbortController;session?:UsbAfcSession}>();
 constructor(private transport:UsbTransport=new AppleUsbTransport()){}
 async listDevices():Promise<{driverAvailable:boolean;devices:UsbDevice[];message?:string}>{
   try{
     const devices=await this.transport.listDevices();const ids=new Set(devices.map(x=>x.id));
     for(const key of this.cache.keys())if(!ids.has(key))this.cache.delete(key);
     return {driverAvailable:true,devices,message:devices.length?undefined:USB_HELP};
   }catch{this.cache.clear();return {driverAvailable:false,devices:[],message:USB_HELP};}
 }
 async listMedia(deviceId:string):Promise<UsbMedia[]>{
   this.cache.delete(deviceId);
   let afc:UsbAfcSession|undefined;
   try{
     const devices=await this.transport.listDevices();if(!devices.some(x=>x.id===deviceId&&x.connection==='usb'))throw known('Select a connected USB iPhone/iPad.');
     afc=await this.transport.open(deviceId);
     const stored=new Map<string,Stored>();
     const root=await afc.stat('/DCIM');if(!root.isDirectory||root.isSymlink)throw known('Camera DCIM folder is unavailable.');
     const add=async(folder:string,name:string)=>{
       const kind=kindFor(name);if(!kind||!localName(name))return;
       const remote=folder+'/'+name;const s=await afc!.stat(remote);
       if(s.isDirectory||s.isSymlink||!usableSize(s.size))return;
       const id=randomUUID(),item:UsbMedia={id,name,size:s.size,kind,modifiedAt:Number.isFinite(s.mtime)&&s.mtime>0?s.mtime:undefined};
       stored.set(id,{item,remote,folder});
       if(stored.size>100000)throw known('Too many media files to list safely.');
     };
     for(const entry of await afc.readDirectory('/DCIM')){
       if(!localName(entry))continue;
       const remote='/DCIM/'+entry;const s=await afc.stat(remote);
       if(s.isSymlink)continue;
       if(s.isDirectory){
         for(const name of await afc.readDirectory(remote)){if(localName(name))await add(remote,name);}
       }else if(kindFor(entry))await add('/DCIM',entry);
     }
     this.cache.set(deviceId,stored);return Array.from(stored.values(),s=>s.item);
   }catch(err){throw new Error(safeMessage(err));}finally{afc?.close();}
 }
 async copySelected(req:UsbCopyRequest,onProgress?:(p:UsbProgress)=>void):Promise<UsbCopyResult>{
   if(!req||typeof req.jobId!=='string'||!req.jobId||req.jobId.length>128||this.jobs.has(req.jobId))throw known('Duplicate or invalid transfer job.');
   const index=this.cache.get(req.deviceId);
   if(!index||!Array.isArray(req.ids)||!req.ids.length||req.ids.length>100000)throw known('List the device media and choose files first.');
   const selected=Array.from(new Set(req.ids));
   if(selected.some(id=>typeof id!=='string'||!index.has(id)))throw known('Invalid or expired media selection; refresh the listing.');

   const active:{controller:AbortController;session?:UsbAfcSession}={controller:new AbortController()};
   this.jobs.set(req.jobId,active);
   const result:UsbCopyResult={files:[],errors:[],cancelled:false};let completed=0;
   const emit=(s:Stored,bytes:number,status:UsbProgress['status'])=>{try{onProgress?.({jobId:req.jobId,id:s.item.id,bytes,size:s.item.size,completed,total:selected.length,status});}catch{/* UI callbacks cannot disrupt copying */}};
   try {
     const dir=await directoryRoot(req.directory);if(active.controller.signal.aborted)return {...result,cancelled:true};
     active.session=await this.transport.open(req.deviceId);const afc=active.session;
     for(const id of selected){
       const s=index.get(id)!;if(active.controller.signal.aborted)break;
       let part:string|undefined,fd:Awaited<ReturnType<typeof fs.open>>|undefined,bytes=0;
       try{
         if(await fs.realpath(dir)!==dir)throw known('Destination directory changed.');
         const folder=await afc.stat(s.folder);if(folder.isSymlink||!folder.isDirectory)throw known('Source folder changed.');
         const meta=await afc.stat(s.remote);if(meta.isDirectory||meta.isSymlink||meta.size!==s.item.size||!usableSize(meta.size)||(s.item.modifiedAt!==undefined&&s.item.modifiedAt!==meta.mtime))throw known('Source file changed; refresh the media list.');
         part=path.join(dir,'.vectrail-'+randomUUID()+'.part');fd=await fs.open(part,'wx');emit(s,0,'copying');
         const got=await afc.streamFile(s.remote,async(chunk)=>{
           if(active.controller.signal.aborted)throw known('Transfer cancelled.');
           if(!Buffer.isBuffer(chunk)||bytes+chunk.length>s.item.size)throw known('Received more data than expected.');
           let at=0;while(at<chunk.length){const w=await fd!.write(chunk,at,chunk.length-at,null);if(!w.bytesWritten)throw known('Could not write destination file.');at+=w.bytesWritten;}
           bytes+=chunk.length;emit(s,bytes,'copying');
         },{chunkSize:512*1024,signal:active.controller.signal});
         if(got!==s.item.size||bytes!==s.item.size)throw known('Incomplete transfer: source and local file sizes differ.');
         if(active.controller.signal.aborted)throw known('Transfer cancelled.');
         const after=await afc.stat(s.remote);if(after.isSymlink||after.isDirectory||after.size!==meta.size||(meta.mtime>0&&after.mtime!==meta.mtime))throw known('Source changed while copying.');
         await fd.sync();await fd.close();fd=undefined;
         if((await fs.stat(part)).size!==s.item.size)throw known('Local size verification failed.');
         if(active.controller.signal.aborted)throw known('Transfer cancelled.');
         if(await fs.realpath(dir)!==dir)throw known('Destination directory changed.');
         const final=await publish(part,dir,s.item.name);
         if(active.controller.signal.aborted){await fs.unlink(final);throw known('Transfer cancelled.');}
         result.files.push({id,path:final,size:bytes});completed++;emit(s,bytes,'done');
       }catch(err){
         const cancelled=active.controller.signal.aborted;
         if(!cancelled){result.errors.push({id,error:safeMessage(err)});completed++;}
         emit(s,bytes,cancelled?'cancelled':'error');
       }finally{await fd?.close().catch(()=>{});if(part)await fs.unlink(part).catch(()=>{});}
     }
   }catch(err){if(!active.controller.signal.aborted)for(const id of selected)if(!result.files.some(f=>f.id===id)&&!result.errors.some(f=>f.id===id))result.errors.push({id,error:safeMessage(err)});}
   finally{result.cancelled=active.controller.signal.aborted;active.session?.close();this.jobs.delete(req.jobId);}
   return result;
 }
 cancel(jobId:string):boolean{
   const job=this.jobs.get(jobId);if(!job)return false;
   job.controller.abort();job.session?.close();return true;
 }
}
export const iosUsbService=new IosUsbService();
