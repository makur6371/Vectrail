import { describe, expect, it } from 'vitest';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Duplex } from 'node:stream';
import { AfcClient, AfcOp } from '../src/main/plugins/ios-import/usb/afc';
import { IosUsbService, type UsbTransport, type UsbAfcSession, type UsbStat } from '../src/main/plugins/ios-import/usbService';
const media=Buffer.from('0123456789abcdef');
const meta=(isDirectory=false,isSymlink=false,size=media.length):UsbStat=>({size,mtime:123,isDirectory,isSymlink});
function fixture(options:{short?:boolean;oversize?:boolean;delay?:boolean}={}){
 const requested:string[]=[];
 const tree:Record<string,string[]>={'/DCIM':['100APPLE','../../escape','root.mov'],'/DCIM/100APPLE':['IMG_001.MOV','IMG_002.HEIC','evil.mov','../evil.mp4','CON.jpg','unsupported.txt']};
 const session=():UsbAfcSession=>({
  readDirectory:async p=>tree[p]??[],
  stat:async p=>p==='/DCIM'||p==='/DCIM/100APPLE'?meta(true):p.endsWith('/evil.mov')?meta(false,true):meta(),
  streamFile:async(p,write,opt)=>{
    requested.push(p);
    if(options.delay)await new Promise<void>((resolve)=>{if(opt?.signal?.aborted)resolve();else opt?.signal?.addEventListener('abort',()=>resolve(),{once:true})});
    if(opt?.signal?.aborted)throw new Error('cancelled');
    const data=options.short?media.subarray(0,5):options.oversize?Buffer.concat([media,media]):media;
    for(let i=0;i<data.length;i+=4)await write(data.subarray(i,i+4));
    return data.length;
  },close(){}
 });
 const transport:UsbTransport={listDevices:async()=>[{id:'fake',name:'iPhone fixture',connection:'usb'}],open:async()=>session()};
 return {service:new IosUsbService(transport),requested};
}
describe('USB camera import service',()=>{
 it('lists only allowed DCIM originals, copies selected ID only, retains collisions, checks size',async()=>{
  const {service,requested}=fixture();const dir=await mkdtemp(path.join(os.tmpdir(),'vectrail-ios-usb-test-'));
  try{
   const devices=await service.listDevices();expect(devices.driverAvailable).toBe(true);
   expect(requested).toEqual([]);const items=await service.listMedia('fake');
   expect(items.map(x=>x.name).sort()).toEqual(['IMG_001.MOV','IMG_002.HEIC','root.mov'].sort());expect(requested).toEqual([]);
   const selected=items.find(x=>x.name==='IMG_001.MOV')!;
   await writeFile(path.join(dir,selected.name),'leave untouched');
   const progress:string[]=[];
   const result=await service.copySelected({deviceId:'fake',ids:[selected.id],directory:dir,jobId:'copy'},p=>progress.push(p.status));
   expect(result.errors).toEqual([]);expect(result.files[0].size).toBe(media.length);expect(requested).toEqual(['/DCIM/100APPLE/IMG_001.MOV']);
   expect(await readFile(result.files[0].path)).toEqual(media);expect(await readFile(path.join(dir,selected.name),'utf8')).toBe('leave untouched');
   expect((await readdir(dir)).some(f=>f.endsWith('.part'))).toBe(false);expect(progress).toContain('done');
   await expect(service.copySelected({deviceId:'fake',ids:['/DCIM/100APPLE/IMG_002.HEIC'],directory:dir,jobId:'escape'})).rejects.toThrow(/Invalid/);
  }finally{await rm(dir,{recursive:true,force:true})}
 });
 for(const option of ['short','oversize'] as const)it('rejects '+option+' reads and never publishes part files',async()=>{
  const {service}=fixture({[option]:true});const dir=await mkdtemp(path.join(os.tmpdir(),'vectrail-ios-usb-test-'));
  try{
   const selected=(await service.listMedia('fake'))[0];const result=await service.copySelected({deviceId:'fake',ids:[selected.id],directory:dir,jobId:option});
   expect(result.files).toHaveLength(0);expect(result.errors).toHaveLength(1);expect(await readdir(dir)).toEqual([]);
  }finally{await rm(dir,{recursive:true,force:true})}
 });
 it('cancels selected stream and removes incomplete staging file',async()=>{
  const {service}=fixture({delay:true});const dir=await mkdtemp(path.join(os.tmpdir(),'vectrail-ios-usb-test-'));
  try{
   const selected=(await service.listMedia('fake'))[0];
   const result=await service.copySelected({deviceId:'fake',ids:[selected.id],directory:dir,jobId:'cancel'},p=>{if(p.status==='copying')service.cancel('cancel');});
   expect(result.cancelled).toBe(true);expect(result.files).toHaveLength(0);expect(await readdir(dir)).toEqual([]);
  }finally{await rm(dir,{recursive:true,force:true})}
 });
 it('reports driver unavailable without scanning media',async()=>{
  const service=new IosUsbService({listDevices:async()=>{throw Error('no driver')},open:async()=>{throw Error('no device')}});
  expect((await service.listDevices()).driverAvailable).toBe(false);
 });
});

function frame(op:number,body:Buffer,packet:bigint){
 const header=Buffer.alloc(40);header.write('CFA6LPAA',0,'ascii');header.writeBigUInt64LE(BigInt(body.length+40),8);header.writeBigUInt64LE(BigInt(body.length+40),16);header.writeBigUInt64LE(packet,24);header.writeBigUInt64LE(BigInt(op),32);return Buffer.concat([header,body]);
}
it('actual AFC parser streams fragmented short chunks through read-only operations',async()=>{
 const ops:number[]=[]; let offset=0;
 const fake=new Duplex({read(){},write(chunk:Buffer,_encoding,callback){
   const op=Number(chunk.readBigUInt64LE(32)),packet=chunk.readBigUInt64LE(24);ops.push(op);
   let body:Buffer,reply:number=AfcOp.Data;
   if(op===AfcOp.ReadDir){body=Buffer.from('100APPLE\0.\0..\0');}
   else if(op===AfcOp.GetFileInfo){body=Buffer.from(['st_size',String(media.length),'st_ifmt','S_IFREG','st_mtime','123000000',''].join('\x00'));}
   else if(op===AfcOp.FileOpen){expect(chunk.readBigUInt64LE(40)).toBe(1n);body=Buffer.alloc(8);body.writeBigUInt64LE(1n);reply=AfcOp.FileOpenResult;}
   else if(op===AfcOp.FileRead){body=media.subarray(offset,offset+3);offset+=body.length;}
   else if(op===AfcOp.FileClose){body=Buffer.alloc(8);reply=AfcOp.Status;}
   else throw Error('unexpected op '+op);
   const response=frame(reply,body,packet);callback();this.push(response.subarray(0,17));this.push(response.subarray(17));
 }});
 const client=new AfcClient(fake);
 expect(await client.readDirectory('/DCIM')).toEqual(['100APPLE']);
 const chunks:Buffer[]=[];expect(await client.streamFile('/DCIM/100APPLE/F.MOV',chunk=>{chunks.push(chunk);},{chunkSize:4})).toBe(media.length);
 expect(Buffer.concat(chunks)).toEqual(media);expect(ops).not.toContain(8);expect(ops).not.toContain(16);client.close();
});

it('rejects source replacement of equal size and invalidates stale selections after driver failure',async()=>{
  let mtime=123,connected=true,openCalls=0;
  const transport:UsbTransport={listDevices:async()=>{if(!connected)throw Error('disconnected');return [{id:'fake',name:'fixture',connection:'usb'}];},open:async()=>{
    openCalls++;return {readDirectory:async()=>['F.MOV'],stat:async(p)=>({...meta(p==='/DCIM'),mtime}),streamFile:async()=>{throw Error('should not stream changed source')},close(){}};
  }};
  const service=new IosUsbService(transport),dir=await mkdtemp(path.join(os.tmpdir(),'vectrail-ios-usb-test-'));
  try{
   let selected=(await service.listMedia('fake'))[0];mtime=130;
   const result=await service.copySelected({deviceId:'fake',ids:[selected.id],directory:dir,jobId:'changed'});
   expect(result.errors[0].error).toMatch(/Source file changed/);expect(await readdir(dir)).toEqual([]);
   selected=(await service.listMedia('fake'))[0];connected=false;expect((await service.listDevices()).driverAvailable).toBe(false);
   await expect(service.copySelected({deviceId:'fake',ids:[selected.id],directory:dir,jobId:'stale'})).rejects.toThrow(/List/);
   expect(openCalls).toBe(3);
  }finally{await rm(dir,{recursive:true,force:true})}
});
it('registers an abortable job before asynchronous destination resolution',async()=>{
  const {service,requested}=fixture();const dir=await mkdtemp(path.join(os.tmpdir(),'vectrail-ios-usb-test-'));
  try{
   const selected=(await service.listMedia('fake'))[0];
   const running=service.copySelected({deviceId:'fake',ids:[selected.id],directory:dir,jobId:'preflight'});
   expect(service.cancel('preflight')).toBe(true);
   expect((await running).cancelled).toBe(true);expect(requested).toEqual([]);expect(await readdir(dir)).toEqual([]);
  }finally{await rm(dir,{recursive:true,force:true})}
});
