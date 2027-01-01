/** Isolated hosted-Windows QA transport only, not an application capability.
 * The official lock fixes all recipients. curl supplies OS TLS; the existing
 * production downloader independently validates response and SHA512 bytes. */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {lookup} from 'node:dns/promises';
import {Readable} from 'node:stream';
import {publicWebIpv4} from '../src/main/magic/publicWeb.ts';
const HOST='registry.npmjs.org', CAP=32*1024*1024, HEADER_CAP=16*1024;
const acceptedMime=/^application\/(?:octet-stream|gzip|x-gzip|x-tar)(?:;|$)/i;
function exactRegistryUrl(raw){
 assert(typeof raw==='string'&&raw.length<=2048&&!/[\s\u0000-\u001f\u007f\\]/.test(raw),'Invalid registry URL');
 const u=new URL(raw);assert.equal(u.href,raw);assert.equal(u.origin,'https://'+HOST);
 assert(!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&u.pathname.endsWith('.tgz'),'Non-pinned registry URL');
 return u.href;
}
export function selectPublicIpv4(addresses){
 assert(Array.isArray(addresses)&&addresses.length>0&&addresses.length<=32&&addresses.every(publicWebIpv4),'Restricted or unavailable registry IPv4');
 return addresses[0];
}
export function curlArgs(url,address){
 // Keep hostname in URL (TLS SNI & certificate name), only pin transport IP.
 // -q MUST be first; never read user curlrc or environment proxy; no -L,
 // --insecure, --ssl-no-revoke, retries, arbitrary headers or extra URL.
 return ['-q','--silent','--show-error','--fail','--http1.1','--proto','=https','--proto-redir','=https',
  '--tlsv1.2','--noproxy','*','--resolve',HOST+':443:'+selectPublicIpv4([address]),
  '--connect-timeout','15','--max-time','30','--max-filesize',String(CAP),
  '--header','Accept-Encoding: identity','--include','--url',exactRegistryUrl(url)];
}
export function parseCurlResponse(raw){
 assert(Buffer.isBuffer(raw)&&raw.length<=CAP+HEADER_CAP,'Registry response exceeded bound');
 const split=raw.indexOf('\r\n\r\n');assert(split>=0&&split+4<=HEADER_CAP,'Malformed or oversized registry headers');
 const lines=raw.subarray(0,split).toString('latin1').split('\r\n');
 assert(/^HTTP\/1\.1 200(?: [\x20-\x7e]*)?$/.test(lines.shift()??''),'Registry response/redirect refused');
 const headers=new Map();
 for(const line of lines){
  const m=/^([!#$%&'*+.^_`|~0-9A-Za-z-]+):[ \t]*([^\r\n]*)$/.exec(line);
  assert(m&&!/[\u0000-\u0008\u000a-\u001f\u007f]/.test(m[2]),'Malformed registry header');
  const name=m[1].toLowerCase(),value=m[2].trim();
  // Multiple irrelevant headers are permitted; security-sensitive fields cannot be ambiguous.
  if(['content-type','content-length','content-encoding','transfer-encoding','location'].includes(name)){
   assert(!headers.has(name),'Ambiguous registry header');headers.set(name,value);
  }
 }
 assert(!headers.has('location'),'Registry redirect refused');
 const contentType=headers.get('content-type')??'',contentEncoding=(headers.get('content-encoding')??'identity').toLowerCase();
 assert(acceptedMime.test(contentType)&&contentEncoding==='identity','Registry MIME or encoding refused');
 const length=headers.get('content-length'),transfer=headers.get('transfer-encoding');
 assert(!(length!==undefined&&transfer!==undefined)&&(!transfer||transfer.toLowerCase()==='chunked'),'Ambiguous content framing');
 const body=raw.subarray(split+4);
 assert(body.length>0&&body.length<=CAP,'Registry body size invalid');
 if(length!==undefined){assert(/^\d+$/.test(length)&&Number.isSafeInteger(Number(length))&&Number(length)===body.length,'Registry declared length mismatch');}
 return {status:200,contentType,contentEncoding,contentLength:body.length,body:Readable.from([body])};
}
export async function runCurlCommand(executable,args,{cwd,env,tag,checkpoint,signal,timeout=35000,cap=CAP+HEADER_CAP}){
 signal.throwIfAborted();const start=Date.now();
 return await new Promise((resolve,reject)=>{
  let child;try{child=spawn(executable,args,{cwd,env,stdio:['ignore','pipe','ignore'],windowsHide:true,shell:false});}catch(e){checkpoint.emit({event:'child-spawn-failed',tag,errorCode:e?.code??null});reject(e);return;}
  let bytes=0,chunks=[],failure=null,timer,killTimer,deadline=false,spawnError;
  function stop(reason){if(!failure)failure=reason;try{child.kill('SIGTERM')}catch{}if(!killTimer){killTimer=setTimeout(()=>{try{child.kill('SIGKILL')}catch{}},3000);killTimer.unref?.();}}
  const abort=()=>stop('aborted');
  checkpoint.emit({event:'child-start',tag,pid:child.pid??null,transport:'system-curl'});
  child.once('error',e=>{spawnError=e;failure??='spawn error';});
  child.stdout.on('data',b=>{if(failure)return;bytes+=b.length;if(bytes>cap){stop('output bound');return;}chunks.push(b);});
  child.stdout.once('error',()=>stop('stdout error'));
  child.once('close',(code,sig)=>{
   clearTimeout(timer);clearTimeout(killTimer);signal.removeEventListener('abort',abort);
   const exitHex=typeof code==='number'?'0x'+(code>>>0).toString(16).padStart(8,'0'):null;
   checkpoint.emit({event:'child-exit',tag,pid:child.pid??null,exitCode:code,exitHex,signal:sig??null,elapsedMs:Date.now()-start,deadline,errorCode:spawnError?.code??null,transport:'system-curl',outputBoundExceeded:failure==='output bound'});
   if(failure||spawnError||code!==0||sig||signal.aborted)reject(Error('QA curl child failed: '+tag+' '+(failure??exitHex??sig??'unknown')));
   else resolve(Buffer.concat(chunks,bytes));
  });
  timer=setTimeout(()=>{deadline=true;checkpoint.emit({event:'child-deadline',tag,pid:child.pid??null});stop('deadline');},timeout);timer.unref?.();
  signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
 });
}
/** One stage resolves and validates all public A records; every curl call
 * receives a fixed IP and exact HTTPS URI. Dependencies injected only in tests. */
export async function createCurlTransport({executable,cwd,env,checkpoint,signal,resolve=async()=> (await lookup(HOST,{all:true,family:4})).map(x=>x.address),invoke=runCurlCommand}){
 signal.throwIfAborted();
 const answers=await new Promise((ok,fail)=>{
  const abort=()=>fail(signal.reason);signal.addEventListener('abort',abort,{once:true});
  if(signal.aborted)abort();
  Promise.resolve().then(()=>resolve(HOST,signal)).then(ok,fail).finally(()=>signal.removeEventListener('abort',abort));
 });
 const address=selectPublicIpv4(answers);signal.throwIfAborted();
 checkpoint.emit({event:'official-registry-pinned',host:HOST,address,transport:'system-curl'});
 return async(url,requestSignal,tag)=>{
  const args=curlArgs(url,address);signal.throwIfAborted();requestSignal.throwIfAborted();
  const raw=await invoke(executable,args,{cwd,env,tag,checkpoint,signal:AbortSignal.any([signal,requestSignal])});
  return parseCurlResponse(raw);
 };
}
