import { describe,it,expect } from 'vitest';
import { request } from 'node:https';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { LocalSendReceiver, type LocalSendEvent } from '../src/main/plugins/ios-import/wireless';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/fV8AAAAASUVORK5CYII=','base64');
const api='/api/localsend/v2';
function metadata(name='frame.png',bytes=png){return {info:{alias:'iPhone fixture',version:'2.2',deviceType:'mobile',protocol:'https'},files:{one:{id:'one',fileName:name,size:bytes.length,fileType:'image/png',sha256:createHash('sha256').update(bytes).digest('hex')}}};}
function waitFor(predicate:()=>boolean){return new Promise<void>((resolve,reject)=>{const start=Date.now();const t=setInterval(()=>{if(predicate()){clearInterval(t);resolve();}else if(Date.now()-start>3000){clearInterval(t);reject(Error('Event wait timed out'));}},10);});}
describe('LocalSend HTTPS receiver (loopback only)',()=>{
  it('discovery, explicit approval, validated transfer, duplicate and bad inputs, cancellation and cleanup',async()=>{
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vectrail-localsend-'));const events:LocalSendEvent[]=[];const rx=new LocalSendReceiver(e=>events.push(e));
    try{
      const status=await rx.start({host:'127.0.0.1',port:0,destinationDir:dir});const port=status.port!;
      const send=(url:string,data?:Buffer|Record<string,unknown>,method='POST')=>new Promise<{status:number;body:string;fingerprint:string}>((resolve,reject)=>{const b=data===undefined?undefined:Buffer.isBuffer(data)?data:Buffer.from(JSON.stringify(data));const req=request({hostname:'127.0.0.1',port,path:api+url,method,agent:false,rejectUnauthorized:false,headers:b?{'content-length':b.length}:{}},res=>{const chunks:Buffer[]=[];const fingerprint=(res.socket as import('node:tls').TLSSocket).getPeerCertificate().fingerprint256?.replace(/:/g,'').toLowerCase();res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode!,body:Buffer.concat(chunks).toString(),fingerprint}));});req.on('error',reject);req.end(b);});
      const info=await send('/info',undefined,'GET');expect(info.status).toBe(200);expect(JSON.parse(info.body)).toMatchObject({version:'2.2',protocol:'https',port,fingerprint:info.fingerprint});
      expect((await send('/register',{alias:'iPhone'})).status).toBe(200);
      const draft=send('/prepare-upload',metadata());await waitFor(()=>!!rx.getStatus().pending);const pending=rx.getStatus().pending!;
      expect(pending.sender.alias).toBe('iPhone fixture');expect(await fs.readdir(dir)).toEqual([]);
      expect((await send('/prepare-upload',metadata('second.png'))).status).toBe(409);expect(rx.approve('invalid')).toBe(false);expect(rx.approve(pending.sessionId)).toBe(true);
      const accepted=await draft;expect(accepted.status).toBe(200);const {sessionId,files}=JSON.parse(accepted.body);const url='/upload?sessionId='+sessionId+'&fileId=one&token=';
      expect((await send(url+'bad',png)).status).toBe(403);expect((await send(url+files.one,png)).status).toBe(200);expect(await fs.readFile(path.join(dir,'frame.png'))).toEqual(png);expect(events.some(e=>e.type==='completed')).toBe(true);
      expect((await send(url+files.one,png)).status).toBe(403);expect((await send('/prepare-upload',metadata())).status).toBe(409);
      expect((await send('/prepare-upload',metadata('../x.png'))).status).toBe(400);expect((await send('/prepare-upload',metadata('test.exe'))).status).toBe(400);expect((await send('/prepare-upload',metadata('CON.png'))).status).toBe(400);
      const rejected=send('/prepare-upload',metadata('reject.png'));await waitFor(()=>!!rx.getStatus().pending);expect(rx.reject(rx.getStatus().pending!.sessionId)).toBe(true);expect((await rejected).status).toBe(403);
      const bad=send('/prepare-upload',metadata('bad.png'));await waitFor(()=>!!rx.getStatus().pending);rx.approve(rx.getStatus().pending!.sessionId);const b=JSON.parse((await bad).body);expect((await send('/upload?sessionId='+b.sessionId+'&fileId=one&token='+b.files.one,Buffer.alloc(png.length))).status).toBe(422);expect((await fs.readdir(dir))).toEqual(['frame.png']);
      const pendingCancel=send('/prepare-upload',metadata('cancel.png'));await waitFor(()=>!!rx.getStatus().pending);const id=rx.getStatus().pending!.sessionId;expect((await send('/cancel?sessionId='+id)).status).toBe(200);expect((await pendingCancel).status).toBe(403);
      const disconnectedBody=Buffer.from(JSON.stringify(metadata('disconnect.png')));
      const disconnected=request({hostname:'127.0.0.1',port,path:api+'/prepare-upload',method:'POST',agent:false,rejectUnauthorized:false,headers:{'content-length':disconnectedBody.length}});disconnected.on('error',()=>{});disconnected.end(disconnectedBody);
      await waitFor(()=>!!rx.getStatus().pending);const disconnectId=rx.getStatus().pending!.sessionId;disconnected.destroy();await waitFor(()=>!rx.getStatus().pending);expect(events).toContainEqual(expect.objectContaining({type:'cancelled',sessionId:disconnectId}));
      const contention=new LocalSendReceiver(()=>{});await expect(contention.start({host:'127.0.0.1',port,destinationDir:dir})).rejects.toThrow();expect(contention.getStatus().running).toBe(false);await contention.stop();
      await rx.stop();expect(rx.getStatus().running).toBe(false);
    }finally{await rx.stop();await fs.rm(dir,{recursive:true,force:true});}
  },15000);
  it('stops promptly during startup and can restart; rejects concurrent starts',async()=>{
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vectrail-localsend-lifecycle-'));const rx=new LocalSendReceiver(()=>{});
    try{
      const options={host:'127.0.0.1',port:0,destinationDir:dir};
      const starting=rx.start(options);const result=starting.then(()=>true,()=>false);
      await expect(rx.start(options)).rejects.toThrow();await rx.stop();expect(await result).toBe(false);expect(rx.getStatus().running).toBe(false);
      const status=await rx.start(options);expect(status.running).toBe(true);await rx.stop();expect(rx.getStatus().running).toBe(false);
    }finally{await rx.stop();await fs.rm(dir,{recursive:true,force:true});}
  },10000);
});
