/** LocalSend protocol v2.2 interoperable receiver. Protocol reference: https://github.com/localsend/protocol (Apache-2.0). Independent implementation; no upstream application code copied. */
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createSocket, type Socket } from 'node:dgram';
import { promises as fs } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { isIPv4 } from 'node:net';
import path from 'node:path';
import { createLocalSendCertificate } from './wirelessCertificate';
const PORT=53317,GROUP='224.0.0.167',API='/api/localsend/v2';
const MAX_FILE=4*1024**3,MAX_BATCH=8*1024**3,MAX_FILES=100,MAX_JSON=4*1024**2;
const extensions=new Set(['.mp4','.mov','.m4v','.mkv','.webm','.avi','.jpg','.jpeg','.png','.webp','.gif','.heic','.heif','.tiff','.tif','.bmp']);
export interface LocalSendFile{id:string;name:string;size:number;mimeType:string;}
export interface LocalSendPending{sessionId:string;sender:{alias:string;ip:string};files:LocalSendFile[];}
export type LocalSendEvent=({type:'pending'}&LocalSendPending)|{type:'progress';sessionId:string;fileId:string;received:number;total:number}|{type:'completed';sessionId:string;files:Array<LocalSendFile&{path:string}>}|{type:'rejected'|'cancelled'|'error';sessionId:string;message:string};
export interface LocalSendStatus{running:boolean;host?:string;port?:number;alias?:string;pending?:LocalSendPending;discovery?:boolean;}
interface FileState extends LocalSendFile{sha256?:string;token:string;state:'waiting'|'uploading'|'staged';temp?:string;}
interface Session{pending:LocalSendPending;files:Map<string,FileState>;approved:boolean;response:ServerResponse;timer:ReturnType<typeof setTimeout>;cancelled:boolean;busy:number;requests:Set<IncomingMessage>;}
const local=(ip:string)=>{const [a,b]=ip.split('.').map(Number);return isIPv4(ip)&&(a===10||a===172&&b>=16&&b<=31||a===192&&b===168||a===169&&b===254||a===127);};
const ipv4num=(ip:string)=>ip.split('.').reduce((n,c)=>(n<<8)|Number(c),0);
export function getLocalSendInterfaceStatus(read:typeof networkInterfaces=networkInterfaces):{interfaces:{name:string;address:string;netmask:string}[];error?:string}{
  try{return {interfaces:Object.entries(read()).flatMap(([name,list])=>(list??[]).filter(n=>n.family==='IPv4'&&!n.internal&&local(n.address)).map(n=>({name,address:n.address,netmask:n.netmask})))};}
  catch(error){return {interfaces:[],error:'Unable to enumerate trusted LAN interfaces: '+(error instanceof Error?error.message:String(error))};}
}
export function listLocalSendInterfaces(){return getLocalSendInterfaceStatus().interfaces;}
function str(x:unknown,max=255):x is string{return typeof x==='string'&&x.length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);}
function obj(x:unknown):x is Record<string,unknown>{return !!x&&typeof x==='object'&&!Array.isArray(x);}
function safeName(name:unknown):name is string {return str(name,180)&&!/[<>:"/\\|?*]/.test(name)&&!/[. ]$/.test(name)&&!name.startsWith('.')&&!/^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(name)&&extensions.has(path.extname(name).toLowerCase());}
function signature(name:string,b:Buffer){
  const ext=path.extname(name).toLowerCase(),head=b.toString('ascii',0,12);const has=(s:string,at=0)=>b.subarray(at,at+s.length).equals(Buffer.from(s));
  if(['.mp4','.mov','.m4v','.heic','.heif'].includes(ext))return has('ftyp',4)||ext==='.mov'&&(has('moov',4)||has('mdat',4)||has('wide',4));
  if(ext==='.jpg'||ext==='.jpeg')return b[0]===255&&b[1]===216&&b[2]===255;
  if(ext==='.png')return b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'));
  if(ext==='.gif')return head.startsWith('GIF87a')||head.startsWith('GIF89a');
  if(ext==='.webp')return has('RIFF')&&has('WEBP',8);
  if(ext==='.tiff'||ext==='.tif')return b.subarray(0,4).equals(Buffer.from('49492a00','hex'))||b.subarray(0,4).equals(Buffer.from('4d4d002a','hex'));
  if(ext==='.bmp')return has('BM');
  if(ext==='.avi')return has('RIFF')&&has('AVI ',8);
  if(ext==='.mkv'||ext==='.webm')return b.subarray(0,4).equals(Buffer.from('1a45dfa3','hex'));
  return false;
}
function send(res:ServerResponse,status:number,payload?:unknown){if(res.destroyed||res.writableEnded)return;res.writeHead(status,payload===undefined?{}:{'content-type':'application/json'});res.end(payload===undefined?undefined:JSON.stringify(payload));}
async function json(req:IncomingMessage){let size=0;const chunks:Buffer[]=[];const deadline=setTimeout(()=>req.destroy(),15000);req.setTimeout(5000,()=>req.destroy());try{for await(const chunk of req){size+=chunk.length;if(size>MAX_JSON)throw Error('Metadata too large');chunks.push(chunk);}return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;}finally{clearTimeout(deadline);req.setTimeout(0);}}
const token=()=>randomBytes(32).toString('hex');
function equalToken(value:string|null,expected:string){return !!value&&/^[0-9a-f]{64}$/.test(value)&&timingSafeEqual(Buffer.from(value),Buffer.from(expected));}
export class LocalSendReceiver{
  private server?:Server;private udp?:Socket;private announceTimer?:ReturnType<typeof setInterval>;private session?:Session;private status:LocalSendStatus={running:false};private mask='';private destination='';private info?:Record<string,unknown>;private jobs=new Set<Promise<void>>();private epoch=0;private starting?:Promise<LocalSendStatus>;private stopping?:Promise<void>;
  constructor(private readonly onEvent:(event:LocalSendEvent)=>void){}
  private emit(e:LocalSendEvent){try{this.onEvent(e);}catch{/* observer failure must not alter transfer */}}
  getStatus():LocalSendStatus{return {...this.status,pending:this.session&&!this.session.approved?structuredClone(this.session.pending):undefined};}
  start(options:{host:string;port?:number;destinationDir:string;alias?:string}):Promise<LocalSendStatus>{
    if(this.starting||this.stopping||this.server||this.status.running)return Promise.reject(Error('Receiver already started or stopping'));
    const work=this.startImpl(options,++this.epoch);this.starting=work;void work.finally(()=>{if(this.starting===work)this.starting=undefined;}).catch(()=>{});return work;
  }
  private async startImpl(options:{host:string;port?:number;destinationDir:string;alias?:string},epoch:number):Promise<LocalSendStatus>{
    const host=options.host,port=options.port??PORT,alias=options.alias??'Vectrail';
    const iface=listLocalSendInterfaces().find(n=>n.address===host);if(!iface&&host!=='127.0.0.1')throw Error('Select a local private IPv4 interface');
    if(!Number.isInteger(port)||port<0||port>65535||port===0&&host!=='127.0.0.1'||!str(alias,64))throw Error('Invalid receiver settings');
    this.mask=iface?.netmask??'255.0.0.0';this.destination=path.resolve(options.destinationDir);await fs.mkdir(this.destination,{recursive:true});this.destination=await fs.realpath(this.destination);
    if(epoch!==this.epoch)throw Error('Receiver stopped');const tls=createLocalSendCertificate();
    const srv=createServer({cert:tls.cert,key:tls.key,minVersion:'TLSv1.2',maxHeaderSize:16384},(req,res)=>{
      const work=this.handle(req,res).catch(()=>send(res,500));this.jobs.add(work);void work.finally(()=>this.jobs.delete(work));
    });
    this.server=srv;srv.requestTimeout=0;srv.headersTimeout=15000;srv.keepAliveTimeout=5000;srv.maxConnections=16;
    try{await new Promise<void>((resolve,reject)=>{srv.once('error',reject);srv.listen(port,host,()=>{srv.off('error',reject);resolve();});});if(epoch!==this.epoch)throw Error('Receiver stopped');
      const actual=(srv.address() as {port:number}).port;this.info={alias,version:'2.2',deviceModel:'Vectrail',deviceType:'desktop',fingerprint:tls.fingerprint,port:actual,protocol:'https',download:false};
      this.status={running:true,host,port:actual,alias,discovery:false};srv.on('error',()=>{void this.stop();});
      if(host!=='127.0.0.1')this.discovery(host);
      return this.getStatus();
    }catch(e){if(this.server===srv)this.server=undefined;this.status={running:false};this.info=undefined;srv.closeAllConnections();await new Promise<void>(r=>srv.close(()=>r()));throw e;}
  }
  private peer(ip:string){return local(ip)&&!!this.status.host&&(ipv4num(ip)&ipv4num(this.mask))===(ipv4num(this.status.host)&ipv4num(this.mask));}
  private discovery(host:string){
    // Multicast sockets must bind wildcard on Windows; membership and outgoing traffic are selected-interface-only; incoming messages are additionally subnet-filtered.
    const udp=createSocket({type:'udp4',reuseAddr:true});this.udp=udp;
    const announce=(announce:boolean)=>{if(this.udp===udp&&this.info)udp.send(JSON.stringify({...this.info,announce}),PORT,GROUP,()=>{});};
    udp.on('error',()=>{if(this.udp===udp){this.udp=undefined;this.status.discovery=false;if(this.announceTimer)clearInterval(this.announceTimer);this.announceTimer=undefined;try{udp.close();}catch{}}});
    udp.on('message',(b,r)=>{if(!this.peer(r.address)||b.length>8192)return;try{const v=JSON.parse(b.toString());if(v.announce===true&&v.fingerprint!==this.info?.fingerprint)announce(false);}catch{}});
    udp.bind(PORT,'0.0.0.0',()=>{if(this.udp!==udp)return;try{udp.addMembership(GROUP,host);udp.setMulticastInterface(host);udp.setMulticastTTL(1);this.status.discovery=true;announce(true);this.announceTimer=setInterval(()=>announce(true),20000);}catch{try{udp.close();}catch{}this.udp=undefined;}});
  }
  approve(id:string){const s=this.session;if(!s||s.pending.sessionId!==id||s.approved||s.cancelled)return false;s.approved=true;clearTimeout(s.timer);s.timer=setTimeout(()=>{void this.abort(s,'error','Transfer timed out');},15*60*1000);const files=Object.fromEntries([...s.files].map(([key,f])=>[key,f.token]));send(s.response,200,{sessionId:id,files});return true;}
  reject(id:string){const s=this.session;if(!s||s.pending.sessionId!==id||s.approved)return false;void this.abort(s,'rejected','Rejected by receiver');return true;}
  stop():Promise<void>{if(this.stopping)return this.stopping;++this.epoch;const work=this.stopImpl();this.stopping=work;void work.finally(()=>{if(this.stopping===work)this.stopping=undefined;}).catch(()=>{});return work;}
  private async stopImpl(){await this.starting?.catch(()=>{});const srv=this.server;this.server=undefined;this.status={running:false};this.info=undefined;if(this.announceTimer)clearInterval(this.announceTimer);this.announceTimer=undefined;const udp=this.udp;this.udp=undefined;if(udp)try{udp.close();}catch{}if(this.session)await this.abort(this.session,'cancelled','Receiver stopped');if(srv){srv.closeAllConnections();await new Promise<void>(r=>srv.close(()=>r()));}await Promise.allSettled([...this.jobs]);}
  private async abort(s:Session,type:'rejected'|'cancelled'|'error',message:string,except?:IncomingMessage){if(s.cancelled)return;s.cancelled=true;for(const req of s.requests)if(req!==except)req.destroy();clearTimeout(s.timer);send(s.response,403);if(this.session===s)this.session=undefined;this.emit({type,sessionId:s.pending.sessionId,message});await Promise.allSettled([...s.files.values()].filter(f=>f.temp&&f.state==='staged').map(f=>fs.unlink(f.temp!)));}
  private async handle(req:IncomingMessage,res:ServerResponse){
    const ip=req.socket.remoteAddress??'';if(!this.peer(ip))return send(res,403);const u=new URL(req.url??'/', 'https://localhost');const route=u.pathname;
    if(route===API+'/info'&&req.method==='GET')return send(res,200,this.info);
    if(route===API+'/register'&&req.method==='POST'){try{const v=await json(req);if(!obj(v)||!str(v.alias,64))return send(res,400);return send(res,200,this.info);}catch{return send(res,400);}}
    if(req.method!=='POST')return send(res,404);
    if(route===API+'/prepare-upload')return this.prepare(req,res,ip);
    const s=this.session;if(route!==API+'/upload'&&route!==API+'/cancel')return send(res,404);
    if(!s||s.pending.sessionId!==u.searchParams.get('sessionId')||s.pending.sender.ip!==ip)return send(res,403);
    if(route===API+'/cancel'){await this.abort(s,'cancelled','Sender cancelled');return send(res,200);}
    const f=s.files.get(u.searchParams.get('fileId')??'');if(!s.approved||s.cancelled||!f||!equalToken(u.searchParams.get('token'),f.token))return send(res,403);
    if(f.state!=='waiting'||s.busy>=4)return send(res,409);
    return this.upload(req,res,s,f);
  }
  private async prepare(req:IncomingMessage,res:ServerResponse,ip:string){
    if(this.session)return send(res,409);let v:unknown;try{v=await json(req);}catch{return send(res,400);}if(!obj(v)||!obj(v.info)||!str(v.info.alias,64)||!obj(v.files))return send(res,400);
    const entries=Object.entries(v.files);if(!entries.length||entries.length>MAX_FILES)return send(res,400);
    const names=new Set((await fs.readdir(this.destination)).map(n=>n.toLowerCase())),files=new Map<string,FileState>();let total=0;
    for(const [id,item] of entries){if(!str(id,128)||!obj(item)||item.id!==id||!safeName(item.fileName)||typeof item.size!=='number'||!Number.isSafeInteger(item.size)||item.size<4||item.size>MAX_FILE||!str(item.fileType,128)||(!/^(image|video)\//i.test(item.fileType)&&item.fileType!=='application/octet-stream')||item.sha256!=null&&(typeof item.sha256!=='string'||!(/^[0-9a-f]{64}$/i.test(item.sha256))))return send(res,400);
      const name=item.fileName,size=item.size;total+=size;if(total>MAX_BATCH||names.has(name.toLowerCase()))return send(res,409);names.add(name.toLowerCase());files.set(id,{id,name,size,mimeType:item.fileType,sha256:typeof item.sha256==='string'?item.sha256.toLowerCase():undefined,token:token(),state:'waiting'});}
    if(this.session||!this.status.running)return send(res,409);
    const pending={sessionId:token(),sender:{alias:v.info.alias,ip},files:[...files.values()].map(({id,name,size,mimeType})=>({id,name,size,mimeType}))};
    const s:Session={pending,files,approved:false,response:res,timer:setTimeout(()=>{void this.abort(s,'rejected','Approval timed out');},60000),cancelled:false,busy:0,requests:new Set()};this.session=s;
    res.on('close',()=>{if(!s.approved)void this.abort(s,'cancelled','Sender disconnected');});this.emit({type:'pending',...structuredClone(pending)});
  }
  private async upload(req:IncomingMessage,res:ServerResponse,s:Session,f:FileState){
    const length=req.headers['content-length'];if(length!==undefined&&Number(length)!==f.size){await this.abort(s,'error','Unexpected file length',req);return send(res,422);}
    f.state='uploading';s.busy++;s.requests.add(req);let received=0,last=0,head=Buffer.alloc(0);const hash=createHash('sha256');const temp=path.join(this.destination,'.vectrail-'+token()+'.part');f.temp=temp;let handle:Awaited<ReturnType<typeof fs.open>>|undefined;
    try{handle=await fs.open(temp,'wx');req.setTimeout(30000,()=>req.destroy());for await(const chunk of req){if(s.cancelled)throw Error('Cancelled');received+=chunk.length;if(received>f.size)throw Error('Unexpected file length');hash.update(chunk);if(head.length<64)head=Buffer.concat([head,chunk.subarray(0,64-head.length)]);for(let i=0;i<chunk.length;){const result=await handle.write(chunk,i,chunk.length-i);if(!result.bytesWritten)throw Error('Write failed');i+=result.bytesWritten;}if(Date.now()-last>200||received===f.size){last=Date.now();this.emit({type:'progress',sessionId:s.pending.sessionId,fileId:f.id,received,total:f.size});}}
      if(s.cancelled||received!==f.size||f.sha256&&hash.digest('hex')!==f.sha256||!signature(f.name,head))throw Error('File length, checksum or media signature mismatch');await handle.sync();await handle.close();handle=undefined;f.state='staged';
      if([...s.files.values()].every(v=>v.state==='staged'))await this.finish(s);
      send(res,200);
    }catch(e){await handle?.close().catch(()=>{});await fs.unlink(temp).catch(()=>{});await this.abort(s,'error',e instanceof Error?e.message:'Upload failed',req);send(res,422);}finally{s.busy--;s.requests.delete(req);}
  }
  private async finish(s:Session){
    const placed:string[]=[];try{for(const f of s.files.values()){if(s.cancelled)throw Error('Cancelled');const dest=path.join(this.destination,f.name);await fs.link(f.temp!,dest);placed.push(dest);}if(s.cancelled)throw Error('Cancelled');}
    catch(e){await Promise.allSettled(placed.map(p=>fs.unlink(p)));throw e;}
    clearTimeout(s.timer);this.session=undefined;await Promise.allSettled([...s.files.values()].map(f=>fs.unlink(f.temp!)));this.emit({type:'completed',sessionId:s.pending.sessionId,files:[...s.files.values()].map(({id,name,size,mimeType})=>({id,name,size,mimeType,path:path.join(this.destination,name)}))});
  }
}
