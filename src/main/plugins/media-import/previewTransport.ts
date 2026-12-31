import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {publicWebIpv4} from '../../magic/publicWeb';

export function publicPreviewUrl(raw:string):URL{
 if(typeof raw!=='string'||raw.length>8192||/[\s\u0000-\u001f\u007f\\]/.test(raw))throw Error('Invalid media preview URL');
 const u=new URL(raw),h=u.hostname.toLowerCase();
 if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.port||u.hash||isIP(h)||h.startsWith('[')||!h.includes('.')||h.endsWith('.')||/(?:^|\.)(localhost|local|internal|lan|home|test|invalid|example|onion)$/.test(h))throw Error('Media preview requires a public host');
 return u;
}
type Resolve=(hostname:string)=>Promise<string[]>;
const resolveDefault:Resolve=async h=>(await lookup(h,{all:true,family:4})).map(x=>x.address);
type Pinned={url:URL;address:string;range?:string;signal:AbortSignal;referer?:string};
type PreviewResponse={status:number;body:http.IncomingMessage;contentType:string;contentLength?:string;contentRange?:string;acceptRanges?:string;location?:string};
type Dial=(target:Pinned)=>Promise<PreviewResponse>;
const dialDefault:Dial=({url,address,range,signal,referer})=>new Promise((resolve,reject)=>{
 const headers:Record<string,string>={Host:url.host,'User-Agent':'Vectrail/2.0 media-preview','Accept':'video/*,audio/*,application/octet-stream','Accept-Encoding':'identity'};
 if(range)headers.Range=range;if(referer)headers.Referer=referer;
 const secure=url.protocol==='https:',client=secure?https:http,agent=secure?new https.Agent({keepAlive:false}):new http.Agent({keepAlive:false});
 const req=client.get({hostname:address,port:secure?443:80,path:url.pathname+url.search,headers,agent,signal,maxHeaderSize:16*1024,...(secure?{servername:url.hostname,rejectUnauthorized:true,minVersion:'TLSv1.2',checkServerIdentity:(_name:string,cert:tls.PeerCertificate)=>tls.checkServerIdentity(url.hostname,cert)}:{})},res=>{
  res.once('close',()=>agent.destroy());
  resolve({status:res.statusCode??0,body:res,contentType:String(res.headers['content-type']??''),contentLength:typeof res.headers['content-length']==='string'?res.headers['content-length']:undefined,contentRange:typeof res.headers['content-range']==='string'?res.headers['content-range']:undefined,acceptRanges:typeof res.headers['accept-ranges']==='string'?res.headers['accept-ranges']:undefined,location:typeof res.headers.location==='string'?res.headers.location:undefined});
 });
 req.setTimeout(15000,()=>req.destroy(Error('Media preview timed out')));req.on('error',e=>{agent.destroy();reject(e);});
});
async function resolveBounded(host:string,signal:AbortSignal,resolver:Resolve){
 return new Promise<string[]>((resolve,reject)=>{const abort=()=>reject(Error('Media preview cancelled'));if(signal.aborted){abort();return;}signal.addEventListener('abort',abort,{once:true});resolver(host).then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));});
}
/** Exact initial URL must already have a main-owned resolver grant.
 * Signed CDN parameters remain opaque and are never logged. Redirects only
 * follow public DNS-pinned standard origins with no credential headers. */
export function makeMediaPreviewTransport(resolve:Resolve=resolveDefault,dial:Dial=dialDefault){
 return async(raw:string,range:string|undefined,signal:AbortSignal,referer?:(url:string)=>string|undefined):Promise<PreviewResponse>=>{
  if(range!==undefined&&!/^bytes=[0-9]{0,20}-[0-9]{0,20}$/.test(range))throw Error('Unsupported preview byte range');
  let url=publicPreviewUrl(raw);
  for(let hop=0;hop<=3;hop++){
   signal.throwIfAborted();const addresses=await resolveBounded(url.hostname,AbortSignal.any([signal,AbortSignal.timeout(10000)]),resolve);
   if(!addresses.length||addresses.length>32||addresses.some(a=>!publicWebIpv4(a)))throw Error('Media preview DNS address is restricted');
   const result=await dial({url,address:addresses[0],range,signal,referer:referer?.(url.href)});
   if(result.status>=300&&result.status<400){result.body.destroy();if(!result.location||hop===3)throw Error('Media preview redirect limit reached');const next=publicPreviewUrl(new URL(result.location,url).href);if(url.protocol==='https:'&&next.protocol!=='https:')throw Error('Media preview HTTPS downgrade denied');url=next;continue;}
   if(![200,206].includes(result.status)||! /^(?:video\/|audio\/|application\/octet-stream)/i.test(result.contentType)){result.body.destroy();throw Error('Unsupported media preview response');}
   return result;
  }throw Error('Media preview failed');
 };
}
