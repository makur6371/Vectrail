import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';
import { isIP } from 'node:net';
export type WireRequest={url:URL;method:'GET'|'POST';headers:Record<string,string>;body?:Buffer;maxBytes:number;timeoutMs?:number;allowLoopback?:boolean;signal?:AbortSignal};
export type WireResponse={status:number;headers:Record<string,unknown>;body:Buffer};
export type MediaTransport=(request:WireRequest)=>Promise<WireResponse>;
export function isPublicIPv4(address:string):boolean {
  if(isIP(address)!==4)return false;
  const [a,b,c]=address.split('.').map(Number);
  return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(b===168||b===0||b===2||b===88&&c===99)||a===100&&b>=64&&b<=127||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
}
// IPv4 only intentionally; no proxy or redirect, DNS lookup pinned to verified address.
export const mediaTransport:MediaTransport=async input=>{
  const u=input.url;
  if(u.username||u.password||u.hash||!Number.isInteger(input.maxBytes)||input.maxBytes<1||input.maxBytes>210*1024*1024)throw Error('Unsafe media request');
  const local=input.allowLoopback===true&&u.hostname==='127.0.0.1'&&u.protocol==='http:';
  if(!local&&u.protocol!=='https:')throw Error('Media requires HTTPS');
  const signal=AbortSignal.any([AbortSignal.timeout(Math.min(120_000,Math.max(1000,input.timeoutMs??30_000))),...(input.signal?[input.signal]:[])]);
  signal.throwIfAborted();
  const addresses=local?[{address:'127.0.0.1'}]:await Promise.race([lookup(u.hostname,{family:4,all:true}),new Promise<never>((_,reject)=>signal.addEventListener('abort',()=>reject(Error('Media request timed out')),{once:true}))]);
  if(!addresses.length||(!local&&addresses.some(a=>!isPublicIPv4(a.address))))throw Error('Unapproved network address');
  const address=addresses[0].address;
  return new Promise((resolve,reject)=>{
    const chunks:Buffer[]=[];let bytes=0;
    const req=(local?httpRequest:httpsRequest)(u,{method:input.method,headers:{...input.headers,'accept-encoding':'identity'},agent:false,signal,lookup:(_hostname,opts,cb)=>{if(opts.all)cb(null,[{address,family:4}]);else cb(null,address,4)}},res=>{
      const status=res.statusCode||0;
      if(status<200||status>=300){res.destroy();reject(Error('Media HTTP '+status));return;}
      if(res.headers['content-encoding']&&res.headers['content-encoding']!=='identity'){res.destroy();reject(Error('Unsupported response encoding'));return;}
      if(Number(res.headers['content-length'])>input.maxBytes){res.destroy();reject(Error('Media response too large'));return;}
      res.on('data',(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>input.maxBytes){res.destroy(Error('Media response too large'));return}chunks.push(chunk)});
      res.on('end',()=>resolve({status,headers:res.headers,body:Buffer.concat(chunks,bytes)}));res.on('error',reject);res.on('aborted',()=>reject(Error('Media response aborted')));
    });req.on('error',reject);req.end(input.body);
  });
};
