import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {curlArgs,selectPublicIpv4,parseCurlResponse,createCurlTransport,runCurlCommand} from '../scripts/qa-full-pi-curl-transport.mjs';
import {downloadOfficialTarball} from '../src/main/magic/fullPiLocalInstall.ts';
import {openCheckpoint,verifyPinnedFile} from '../scripts/qa-full-pi-native-driver.mjs';
const url='https://registry.npmjs.org/@smithy/node-http-handler/-/node-http-handler-4.12.1.tgz';
const ipv4='104.16.24.34',body=Buffer.from('synthetic test-only tarball bytes'),sha=(b,a='sha256',encoding='hex')=>createHash(a).update(b).digest(encoding);
const row={url,integrity:'sha512-'+sha(body,'sha512','base64'),filename:sha(Buffer.from(url))+'.tgz'};
const response=(status='200 OK',fields=['Content-Type: application/octet-stream','Content-Length: '+body.length],bytes=body)=>Buffer.concat([Buffer.from('HTTP/1.1 '+status+'\r\n'+fields.join('\r\n')+'\r\n\r\n'),bytes]);
function temporary(fn){return async()=>{const d=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'vectrail-curlfixture-'));try{return await fn(d);}finally{fs.rmSync(d,{recursive:true,force:true});}};}
test('curl argument pin is exact official HTTPS hostname with SNI preserved, no redirect/proxy/weak TLS/retry/options',()=>{
 const args=curlArgs(url,ipv4);
 assert.equal(args[0],'-q');assert.deepEqual(args.slice(-2),['--url',url]);assert.equal(args[args.indexOf('--resolve')+1],'registry.npmjs.org:443:'+ipv4);
 assert.equal(args[args.indexOf('--proto')+1],'=https');assert.equal(args[args.indexOf('--proto-redir')+1],'=https');
 assert.equal(args[args.indexOf('--noproxy')+1],'*');assert(args.includes('--tlsv1.2'));assert(args.includes('--fail'));assert.equal(args[args.indexOf('--max-filesize')+1],String(32*1024*1024));
 for(const flag of ['--insecure','-k','--ssl-no-revoke','--location','-L','--retry','--proxy','--connect-to','--config','-K','--user','--netrc'])assert(!args.includes(flag));
 for(const bad of ['https://example.com/x.tgz','http://registry.npmjs.org/x.tgz','https://user:pass@registry.npmjs.org/x.tgz','https://registry.npmjs.org/x.tgz?token=x','https://registry.npmjs.org/x.tgz#frag','https://registry.npmjs.org:444/x.tgz','https://registry.npmjs.org/x.tgz\n--insecure','https://registry.npmjs.org/x\\x.tgz','https://registry.npmjs.org/x.zip'])assert.throws(()=>curlArgs(bad,ipv4));
 for(const ips of [[],['127.0.0.1'],[ipv4,'192.168.0.1'],['198.18.0.79'],['169.254.169.254'],['::1'],['1.1.1.1,evil'],Array(33).fill(ipv4)])assert.throws(()=>selectPublicIpv4(ips),/Restricted/);
 assert.equal(selectPublicIpv4([ipv4,'104.16.25.34']),ipv4);
});
test('response parser accepts exact 200/identity binary body and rejects redirect/status/MIME/malformed/framing/size',async()=>{
 const result=parseCurlResponse(response());assert.equal(result.status,200);assert.equal(result.contentLength,body.length);
 const bytes=[];for await(const chunk of result.body)bytes.push(chunk);assert.deepEqual(Buffer.concat(bytes),body);
 const goodChunked=parseCurlResponse(response('200 OK',['Content-Type: application/gzip','Transfer-Encoding: chunked']));assert.equal(goodChunked.contentLength,body.length);
 for(const bad of [
  response('302 Found',['Location: https://registry.npmjs.org/else.tgz']),response('404 Not Found'),response('200 OK',['Content-Type: text/html']),
  response('200 OK',['Content-Type: application/octet-stream','Content-Encoding: gzip']),response('200 OK',['Content-Type: application/octet-stream','Location: https://registry.npmjs.org/x.tgz']),
  response('200 OK',['Content-Type: application/octet-stream','Content-Type: text/html']),response('200 OK',['Content-Type: application/octet-stream','Content-Length: 1']),
  response('200 OK',['Content-Type: application/octet-stream','Content-Length: '+body.length,'Transfer-Encoding: chunked']),
  response('200 OK',['Content-Type: application/octet-stream','Content-Length: '+body.length,'Content-Length: '+body.length]),
  response('200 OK',['Content-Type: application/octet-stream'],Buffer.alloc(0)),response('200 OK',['Content-Type: application/octet-stream','x-big: '+'x'.repeat(17000)]),
  Buffer.from('HTTP/1.1 200 OK\r\nno-boundary'),response('200 OK',['bad header']),
  Buffer.alloc(32*1024*1024+16*1024+1)
 ])assert.throws(()=>parseCurlResponse(bad));
});
test('actual production downloader validates injected curl response bytes and SRI; restricted DNS and failures do not retry or create output',temporary(async d=>{
 const events=[],cp={emit:e=>events.push(e)},signal=AbortSignal.timeout(5000),exe=path.join(d,'synthetic-curl'),target=path.join(d,row.filename),calls=[];
 const make=(resolve,raw)=>createCurlTransport({executable:exe,cwd:d,env:{},checkpoint:cp,signal,resolve,invoke:async(executable,args,options)=>{calls.push({executable,args,tag:options.tag});if(raw instanceof Error)throw raw;return raw;}});
 await assert.rejects(make(async()=>[ipv4,'10.0.0.1'],response()),/Restricted/);assert.equal(calls.length,0);
 let transport=await make(async host=>{assert.equal(host,'registry.npmjs.org');return [ipv4];},response('302 Found',['Location: https://registry.npmjs.org/else.tgz']));
 await assert.rejects(downloadOfficialTarball(row,target,signal,(u,s)=>transport(u,s,'tarball-1')),/redirect/);assert(!fs.existsSync(target));assert.equal(calls.length,1);
 transport=await make(async()=>[ipv4],response('200 OK',['Content-Type: application/octet-stream'],Buffer.from('bad SRI')));
 await assert.rejects(downloadOfficialTarball(row,target,signal,(u,s)=>transport(u,s,'tarball-2')),/SRI mismatch/);assert(!fs.existsSync(target));assert.equal(calls.length,2);
 transport=await make(async()=>[ipv4],Error('synthetic child failed'));
 await assert.rejects(downloadOfficialTarball(row,target,signal,(u,s)=>transport(u,s,'tarball-3')),/child failed/);assert(!fs.existsSync(target));assert.equal(calls.length,3);
 transport=await make(async()=>[ipv4],response());
 await downloadOfficialTarball(row,target,signal,(u,s)=>transport(u,s,'tarball-4'));assert.deepEqual(verifyPinnedFile(d,row),{bytes:body.length,sha256:sha(body)});
 assert.equal(calls.length,4);assert(calls.every(c=>c.executable===exe&&c.args.includes('registry.npmjs.org:443:'+ipv4)));
 await assert.rejects(downloadOfficialTarball(row,target,signal,(u,s)=>transport(u,s,'tarball-5')),/EEXIST/);assert.deepEqual(fs.readFileSync(target),body);
 assert(events.some(e=>e.event==='official-registry-pinned'));
 const short=AbortSignal.timeout(20);const keepAlive=setInterval(()=>{},50);try{await assert.rejects(createCurlTransport({executable:exe,cwd:d,env:{},checkpoint:cp,signal:short,resolve:()=>new Promise(()=>{})}),/timeout|aborted/i);}finally{clearInterval(keepAlive);}
}));
test('real subprocess output, nonzero failure, deadline and size are captured once with fsynced checkpoint; no retries',temporary(async d=>{
 const log=path.join(d,'curl-fixture.jsonl'),cp=openCheckpoint(log);
 const base={cwd:d,env:{PATH:path.dirname(process.execPath),...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})},checkpoint:cp,signal:AbortSignal.timeout(8000)};
 try{
  const out=await runCurlCommand(process.execPath,['-e','process.stdout.write("ok")'],{...base,tag:'success'});assert.equal(out.toString(),'ok');
  await assert.rejects(runCurlCommand(process.execPath,['-e','process.exit(9)'],{...base,tag:'failure'}),/0x00000009/);
  await assert.rejects(runCurlCommand(process.execPath,['-e','process.stdout.write("1234567890");setTimeout(()=>{},1000)'],{...base,tag:'bound',cap:4}),/output bound/);
  await assert.rejects(runCurlCommand(process.execPath,['-e','setTimeout(()=>{},5000)'],{...base,tag:'deadline',timeout:80}),/deadline/);
 }finally{cp.close();}
 const rows=fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);
 for(const tag of ['success','failure','bound','deadline']){assert.equal(rows.filter(x=>x.tag===tag&&x.event==='child-start').length,1);assert.equal(rows.filter(x=>x.tag===tag&&x.event==='child-exit').length,1);}
 assert(rows.some(x=>x.tag==='failure'&&x.exitCode===9));assert(rows.some(x=>x.tag==='bound'&&x.outputBoundExceeded));assert(rows.some(x=>x.tag==='deadline'&&x.deadline));
}));
