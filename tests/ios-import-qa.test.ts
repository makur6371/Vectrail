import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalSendReceiver, type LocalSendEvent } from '../src/main/plugins/ios-import/wireless';
import { ProjectStore } from '../src/main/state';
import { createEmptyProject } from '../src/shared/project';
import { verifyIosTransferFile, importVerifiedIosFiles } from '../src/main/plugins/ios-import/service';
import { IosUsbService, type UsbTransport } from '../src/main/plugins/ios-import/usbService';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
const exec = promisify(execFile);
const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-ios-qa-'));
const previousCache=process.env.VECTRAIL_CACHE_DIR;
const source=path.join(root,'source'),destination=path.join(root,'received');
let mov:Buffer,jpg:Buffer,baseMov:string,baseJpg:string;
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const wait=async (pred:()=>boolean)=>{for(let i=0;i<100;i++){if(pred())return;await new Promise(r=>setTimeout(r,25));}throw Error('Timed out awaiting event');};
beforeAll(async()=>{
 process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');fs.mkdirSync(source,{recursive:true}); fs.mkdirSync(destination,{recursive:true});
 await exec(FFMPEG_BIN,['-v','error','-y','-f','lavfi','-i','testsrc2=size=160x90:rate=12:duration=1.5','-c:v','libx264','-pix_fmt','yuv420p',path.join(source,'IMG_0001.MOV')],{windowsHide:true});
 await exec(FFMPEG_BIN,['-v','error','-y','-f','lavfi','-i','color=orange:size=120x80','-frames:v','1','-threads','1',path.join(source,'IMG_0002.JPG')],{windowsHide:true});
 mov=fs.readFileSync(path.join(source,'IMG_0001.MOV'));jpg=fs.readFileSync(path.join(source,'IMG_0002.JPG'));baseMov=sha(mov);baseJpg=sha(jpg);
},30000);
afterAll(()=>{if(previousCache===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=previousCache;expect(sha(fs.readFileSync(path.join(source,'IMG_0001.MOV')))).toBe(baseMov);expect(sha(fs.readFileSync(path.join(source,'IMG_0002.JPG')))).toBe(baseJpg);});
function request(port:number,route:string,body?:Buffer|object){
 return new Promise<{status:number,data:any}>((resolve,reject)=>{
  const payload=body===undefined?undefined:Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body));
  const req=https.request({hostname:'127.0.0.1',port,path:'/api/localsend/v2/'+route,method:payload===undefined?'GET':'POST',rejectUnauthorized:false,headers:payload?{'Content-Type':Buffer.isBuffer(body)?'application/octet-stream':'application/json','Content-Length':payload.length}:{}},res=>{
   const chunks:Buffer[]=[];res.on('data',c=>chunks.push(c));res.on('end',()=>{const raw=Buffer.concat(chunks).toString();let data:any=raw;try{data=JSON.parse(raw);}catch{/* empty response */}resolve({status:res.statusCode??0,data});});
  });req.on('error',reject);req.end(payload);
 });
}
const metadata=(id:string,name:string,b:Buffer)=>({id,fileName:name,size:b.length,fileType:name.toLowerCase().endsWith('.jpg')?'image/jpeg':'video/quicktime',sha256:sha(b)});
const prepareBody=(files:Record<string,unknown>)=>({info:{alias:'Synthetic local iPhone sender',version:'2.2',deviceType:'mobile',deviceModel:'Fixture',fingerprint:'fixture',port:53317,protocol:'https',download:false},files});
const route=(sessionId:string,fileId:string,token:string)=>'upload?'+new URLSearchParams({sessionId,fileId,token});
describe('Independent iPhone import wire QA (localhost only)',()=>{
 it('receives actual TLS protocol, requires explicit consent, stages atomically and preserves both SHA-256s',async()=>{
  const events:LocalSendEvent[]=[];const receiver=new LocalSendReceiver(e=>events.push(e));
  try{
   const status=await receiver.start({host:'127.0.0.1',port:0,destinationDir:destination,alias:'Vectrail QA'});const port=status.port!;
   expect(status.host).toBe('127.0.0.1');expect(status.running).toBe(true);expect(port).toBeGreaterThan(0);
   const info=await request(port,'info');expect(info.status).toBe(200);expect(info.data).toMatchObject({alias:'Vectrail QA',version:'2.2',port,protocol:'https'});
   const reg=await request(port,'register',{alias:'Fixture'});expect(reg.status).toBe(200);expect(reg.data.fingerprint).toBe(info.data.fingerprint);
   const pendingRequest=request(port,'prepare-upload',prepareBody({v:metadata('v','IMG_0001.MOV',mov),p:metadata('p','IMG_0002.JPG',jpg)}));
   await wait(()=>Boolean(receiver.getStatus().pending));const pending=receiver.getStatus().pending!;
   expect(pending.files.map(f=>f.name)).toEqual(['IMG_0001.MOV','IMG_0002.JPG']);
   expect((await request(port,route(pending.sessionId,'v','a'.repeat(64)),mov)).status).toBe(403);
   expect(fs.readdirSync(destination)).toEqual([]);
   expect(receiver.approve('wrong-id')).toBe(false);expect(receiver.approve(pending.sessionId)).toBe(true);expect(receiver.approve(pending.sessionId)).toBe(false);
   const permission=await pendingRequest;expect(permission.status).toBe(200);const token=permission.data.files;
   expect((await request(port,route(pending.sessionId,'v','b'.repeat(64)),mov)).status).toBe(403);
   const first=await request(port,route(pending.sessionId,'v',token.v),mov);expect(first.status).toBe(200);
   expect(fs.existsSync(path.join(destination,'IMG_0001.MOV'))).toBe(false);
   expect(fs.readdirSync(destination).every(s=>s.endsWith('.part'))).toBe(true);
   expect((await request(port,route(pending.sessionId,'v',token.v),mov)).status).toBe(409);
   expect((await request(port,route(pending.sessionId,'p',token.p),jpg)).status).toBe(200);
   await wait(()=>events.some(e=>e.type==='completed'));expect(events.filter(e=>e.type==='completed')).toHaveLength(1);
   expect(sha(fs.readFileSync(path.join(destination,'IMG_0001.MOV')))).toBe(baseMov);
   expect(sha(fs.readFileSync(path.join(destination,'IMG_0002.JPG')))).toBe(baseJpg);
   expect(fs.readdirSync(destination).sort()).toEqual(['IMG_0001.MOV','IMG_0002.JPG']);
   expect((await request(port,route(pending.sessionId,'v',token.v),mov)).status).toBe(403);
   expect(events.some(e=>e.type==='progress')).toBe(true);
  }finally{await receiver.stop();expect(receiver.getStatus().running).toBe(false);}
 },30000);
 it('rejects traversal, conflicting filename, oversized declared bytes, explicit rejection and sender cancellation',async()=>{
  const events:LocalSendEvent[]=[];const receiver=new LocalSendReceiver(e=>events.push(e));const dest=path.join(root,'invalid');fs.mkdirSync(dest);
  fs.writeFileSync(path.join(dest,'reserved.MOV'),mov);
  try{
   const {port}=await receiver.start({host:'127.0.0.1',port:0,destinationDir:dest});const p=port!;
   for(const info of [{...metadata('v','../escape.MOV',mov)},{...metadata('v','RESERVED.MOV',mov)},{...metadata('v','huge.MOV',mov),size:4*1024**3+1}]) {
    const r=await request(p,'prepare-upload',prepareBody({v:info}));expect(r.status).toBeGreaterThanOrEqual(400);expect(receiver.getStatus().pending).toBeUndefined();
   }
   expect(fs.existsSync(path.join(root,'escape.MOV'))).toBe(false);
   const pending=request(p,'prepare-upload',prepareBody({v:metadata('v','new.MOV',mov)}));await wait(()=>!!receiver.getStatus().pending);
   expect(receiver.reject(receiver.getStatus().pending!.sessionId)).toBe(true);expect((await pending).status).toBe(403);
   const next=request(p,'prepare-upload',prepareBody({v:metadata('v','new.MOV',mov),j:metadata('j','new.JPG',jpg)}));await wait(()=>!!receiver.getStatus().pending);
   const id=receiver.getStatus().pending!.sessionId;expect(receiver.approve(id)).toBe(true);
   const permission=await next;expect((await request(p,route(id,'v',permission.data.files.v),mov)).status).toBe(200);
   expect(fs.existsSync(path.join(dest,'new.MOV'))).toBe(false);
   expect((await request(p,'cancel?'+new URLSearchParams({sessionId:id}),{})).status).toBe(200);
   await wait(()=>events.some(e=>e.type==='cancelled'));
   expect(fs.readdirSync(dest)).toEqual(['reserved.MOV']);expect(sha(fs.readFileSync(path.join(dest,'reserved.MOV')))).toBe(baseMov);
  }finally{await receiver.stop();}
 },30000);
 it('bad checksum, corrupt signature or byte length rejects whole batch; no part file survives',async()=>{
  const events:LocalSendEvent[]=[];const receiver=new LocalSendReceiver(e=>events.push(e));const dest=path.join(root,'corrupt');
  try{
   const {port}=await receiver.start({host:'127.0.0.1',port:0,destinationDir:dest});const p=port!;
   for(const mode of ['checksum','length','signature']){
    const content=mode==='signature'?Buffer.alloc(jpg.length,42):mode==='length'?jpg.subarray(0,jpg.length-1):jpg;
    const j={...metadata('j','bad.JPG',mode==='signature'?content:jpg),...(mode==='checksum'?{sha256:'0'.repeat(64)}:{})};
    const pending=request(p,'prepare-upload',prepareBody({v:metadata('v','good.MOV',mov),j}));await wait(()=>!!receiver.getStatus().pending);
    const id=receiver.getStatus().pending!.sessionId;receiver.approve(id);const permission=await pending;
    expect((await request(p,route(id,'v',permission.data.files.v),mov)).status).toBe(200);
    expect((await request(p,route(id,'j',permission.data.files.j),content)).status).toBe(422);
    await wait(()=>fs.readdirSync(dest).length===0);expect(events.some(e=>e.type==='error'&&e.sessionId===id)).toBe(true);
   }
   expect(events.some(e=>e.type==='completed')).toBe(false);
  }finally{await receiver.stop();}
 },30000);
});


describe('Independent iPhone verified project import',()=>{
 it('retains original verified bytes, rejects outside paths and size changes, one undo and deduplicates',async()=>{
  const store=new ProjectStore();store.replaceProject(createEmptyProject(640,360,24),false);
  const before=JSON.stringify(store.project);const f1={id:'v',path:path.join(destination,'IMG_0001.MOV'),name:'IMG_0001.MOV',size:mov.length};
  const f2={id:'j',path:path.join(destination,'IMG_0002.JPG'),name:'IMG_0002.JPG',size:jpg.length};
  // Independent fixture so this test also runs when selected individually.
  fs.copyFileSync(path.join(source,'IMG_0001.MOV'),f1.path);fs.copyFileSync(path.join(source,'IMG_0002.JPG'),f2.path);
  expect(()=>verifyIosTransferFile(destination,{...f1,path:path.join(source,'IMG_0001.MOV')})).toThrow();
  expect(()=>verifyIosTransferFile(destination,{...f1,size:f1.size+1})).toThrow();
  const v1=verifyIosTransferFile(destination,f1),v2=verifyIosTransferFile(destination,f2);
  const result=await importVerifiedIosFiles(store,[v1,v2]);
  expect(result.map(a=>a.kind).sort()).toEqual(['image','video']);expect(store.project.assets).toHaveLength(2);expect(store.project.clips).toHaveLength(0);
  expect(sha(fs.readFileSync(v1.path))).toBe(baseMov);expect(sha(fs.readFileSync(v2.path))).toBe(baseJpg);
  expect(store.undoStack).toHaveLength(1);
  const imported=JSON.stringify(store.project);
  await importVerifiedIosFiles(store,[v1,v2]);expect(JSON.stringify(store.project)).toBe(imported);expect(store.undoStack).toHaveLength(1);
  expect(store.undo()).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
  expect(fs.existsSync(v1.path)).toBe(true);expect(fs.existsSync(v2.path)).toBe(true);await store.waitForIdle();
 },60000);
 it('verified paths alone do not import corrupt media or a cancelled transaction, no partial assets or undo',async()=>{
  const store=new ProjectStore();store.replaceProject(createEmptyProject(640,360,24),false);const before=JSON.stringify(store.project);
  const goodPath=path.join(destination,'IMG_good.MOV'),badPath=path.join(destination,'IMG_bad.MOV');
  fs.copyFileSync(path.join(source,'IMG_0001.MOV'),goodPath);fs.writeFileSync(badPath,Buffer.alloc(60,42));
  const f1=verifyIosTransferFile(destination,{id:'v',path:goodPath,name:'IMG_good.MOV',size:mov.length});
  const f2=verifyIosTransferFile(destination,{id:'b',path:badPath,name:'IMG_bad.MOV',size:60});
  await expect(importVerifiedIosFiles(store,[f1,f2])).rejects.toThrow();expect(JSON.stringify(store.project)).toBe(before);expect(store.undoStack).toHaveLength(0);
  await expect(importVerifiedIosFiles(store,[f1],()=>false)).rejects.toThrow();expect(JSON.stringify(store.project)).toBe(before);expect(store.undoStack).toHaveLength(0);
  expect(sha(fs.readFileSync(goodPath))).toBe(baseMov);expect(fs.existsSync(badPath)).toBe(true);
 },60000);
});


describe('Independent AFC USB fixture (no real iPhone)',()=>{
 function fixture(){
  const calls:string[]=[];let closes=0;let mode:'normal'|'short'|'changed'='normal';let statCalls=0;
  const files=new Map([['/DCIM/100APPLE/IMG_0001.MOV',mov],['/DCIM/100APPLE/IMG_0002.JPG',jpg]]);
  const transport:UsbTransport={
   listDevices:async()=>[{id:'fixture-ios',name:'Fixture iPhone',connection:'usb'}],
   open:async()=>({
    readDirectory:async(p)=>{calls.push('list '+p);return p==='/DCIM'?['.','..','100APPLE','../private','linkfolder']:['IMG_0001.MOV','IMG_0002.JPG','../private.MOV','link.JPG','note.txt','CON.JPG'];},
    stat:async(p)=>{calls.push('stat '+p);if(p==='/DCIM'||p==='/DCIM/100APPLE')return {size:0,isDirectory:true,isSymlink:false,mtime:0};if(p==='/DCIM/linkfolder'||p.endsWith('/link.JPG'))return {size:10,isDirectory:false,isSymlink:true,mtime:1};const f=files.get(p);if(!f)throw Error('Unexpected AFC stat '+p);statCalls++;return {size:f.length,isDirectory:false,isSymlink:false,mtime:mode==='changed'&&statCalls>1?2:1};},
    streamFile:async(p,onChunk,opts)=>{calls.push('stream '+p);const buf=files.get(p)!;const chosen=mode==='short'?buf.subarray(0,buf.length-1):buf;for(let i=0;i<chosen.length;i+=1024){if(opts?.signal?.aborted)throw Error('Cancelled');await onChunk(chosen.subarray(i,i+1024));}return chosen.length;},
    close:()=>{closes++;},
   })
  };
  return {transport,calls,get closes(){return closes;},setMode:(m:typeof mode)=>{mode=m;statCalls=0;}};
 }
 it('lists two media only (no paths/symlinks), copies selection read-only and resolves collision without overwrite',async()=>{
  const f=fixture();const service=new IosUsbService(f.transport);const dest=path.join(root,'usb');fs.mkdirSync(dest);
  const devices=await service.listDevices();expect(devices.driverAvailable).toBe(true);expect(devices.devices).toHaveLength(1);
  const media=await service.listMedia('fixture-ios');expect(media.map(m=>m.name)).toEqual(['IMG_0001.MOV','IMG_0002.JPG']);
  expect(media.every(m=>!m.id.includes('/')&&!('path' in m))).toBe(true);
  expect(f.calls.some(c=>c.includes('private'))).toBe(false);
  await expect(service.copySelected({deviceId:'fixture-ios',ids:['/DCIM/100APPLE/IMG_0001.MOV'],directory:dest,jobId:'rogue'})).rejects.toThrow();
  fs.writeFileSync(path.join(dest,'IMG_0002.JPG'),Buffer.from('existing'));
  const progress:any[]=[];const result=await service.copySelected({deviceId:'fixture-ios',ids:[media[1].id],directory:dest,jobId:'copy-select'},v=>progress.push(v));
  expect(result.errors).toEqual([]);expect(result.files).toHaveLength(1);expect(path.basename(result.files[0].path)).toBe('IMG_0002 (1).JPG');
  expect(sha(fs.readFileSync(result.files[0].path))).toBe(baseJpg);expect(fs.readFileSync(path.join(dest,'IMG_0002.JPG'),'utf8')).toBe('existing');
  expect(f.calls.filter(c=>c.startsWith('stream '))).toEqual(['stream /DCIM/100APPLE/IMG_0002.JPG']);
  expect(fs.readdirSync(dest).every(n=>!n.endsWith('.part'))).toBe(true);expect(progress.at(-1).status).toBe('done');expect(f.closes).toBeGreaterThanOrEqual(2);
 },30000);
 it('truncated AFC stream, source mutation and user cancellation leave no output or partial',async()=>{
  const f=fixture();const service=new IosUsbService(f.transport);const dest=path.join(root,'usb-bad');fs.mkdirSync(dest);
  const media=await service.listMedia('fixture-ios');const id=media[0].id;
  for(const mode of ['short','changed'] as const){
   f.setMode(mode);const result=await service.copySelected({deviceId:'fixture-ios',ids:[id],directory:dest,jobId:mode});
   expect(result.files).toEqual([]);expect(result.errors).toHaveLength(1);expect(fs.readdirSync(dest)).toEqual([]);
  }
  f.setMode('normal');let triggered=false;const result=await service.copySelected({deviceId:'fixture-ios',ids:[id],directory:dest,jobId:'cancel'},p=>{if(!triggered&&p.bytes>0){triggered=true;expect(service.cancel('cancel')).toBe(true);}});
  expect(triggered).toBe(true);expect(result.cancelled).toBe(true);expect(result.files).toEqual([]);expect(fs.readdirSync(dest)).toEqual([]);
 },30000);
});
