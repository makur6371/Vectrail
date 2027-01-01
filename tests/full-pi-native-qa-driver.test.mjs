import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import {readPinnedManifest,verifyPinnedFile,verifyExactStage,openCheckpoint,runChild} from '../scripts/qa-full-pi-native-driver.mjs';
import {downloadOfficialTarball} from '../src/main/magic/fullPiLocalInstall.ts';
const sha=(b,a='sha256',enc='hex')=>createHash(a).update(b).digest(enc);
const row=(url,b)=>({url,integrity:'sha512-'+sha(b,'sha512','base64'),filename:sha(Buffer.from(url))+'.tgz'});
function temporary(fn){return async()=>{const d=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'vectrail-fullqa-unit-'));try{return await fn(d);}finally{fs.rmSync(d,{recursive:true,force:true});}};}
test('exact official lock manifest: 121 unique pinned URL, SRI and output pairs',()=>{
 const rows=readPinnedManifest(fs.realpathSync(process.cwd()));assert.equal(rows.length,121);assert.equal(new Set(rows.map(x=>x.url)).size,121);assert.equal(new Set(rows.map(x=>x.filename)).size,121);assert.equal(rows.at(-1).url,'https://registry.npmjs.org/npm/-/npm-11.21.3.tgz');assert.equal(rows[100].url,'https://registry.npmjs.org/retry/-/retry-0.12.0.tgz');assert.equal(rows[109].url,'https://registry.npmjs.org/signal-exit/-/signal-exit-3.0.7.tgz');
});
test('controlled stage validates actual bytes, exact names/count, rejects wrong bytes/extra/missing/link',temporary(async d=>{
 const b=Buffer.from('synthetic test-only bytes'),a=row('https://registry.npmjs.org/fixture/-/fixture-1.tgz',b),f=path.join(d,a.filename);
 fs.writeFileSync(f,b,{flag:'wx'});assert.deepEqual(verifyPinnedFile(d,a),{bytes:b.length,sha256:sha(b)});assert.deepEqual(verifyExactStage(d,[a],b.length),{count:1,bytes:b.length});
 assert.throws(()=>verifyExactStage(d,[a],b.length+1),/Unexpected total/);fs.writeFileSync(f,Buffer.from('wrong'),{flag:'w'});assert.throws(()=>verifyPinnedFile(d,a),/integrity mismatch/);fs.writeFileSync(f,b,{flag:'w'});
 const extra=path.join(d,'extra');fs.writeFileSync(extra,b,{flag:'wx'});assert.throws(()=>verifyExactStage(d,[a],b.length),/Missing or extra/);fs.unlinkSync(extra);fs.unlinkSync(f);assert.throws(()=>verifyExactStage(d,[a],b.length),/Missing or extra/);
 if(process.platform!=='win32'){const linkTarget=path.join(d,'link-target');fs.writeFileSync(linkTarget,b,{flag:'wx'});fs.symlinkSync(linkTarget,f);assert.throws(()=>verifyPinnedFile(d,a),/Unsafe or oversized/);fs.unlinkSync(f);fs.unlinkSync(linkTarget);}
 fs.mkdirSync(f);assert.throws(()=>verifyPinnedFile(d,a),/Unsafe or oversized/);
}));
test('same actual production downloader rejects redirects/SRI and removes only newly-owned bad output; no network',temporary(async d=>{
 const b=Buffer.from('synthetic official gzip candidate bytes'),a=row('https://registry.npmjs.org/fixture/-/fixture-1.tgz',b),file=path.join(d,a.filename);
 const response=(status,bytes)=>async(url)=>{assert.equal(url,a.url);return {status,contentType:'application/octet-stream',contentLength:bytes.length,body:Readable.from([bytes])};};
 await assert.rejects(downloadOfficialTarball(a,file,AbortSignal.timeout(1000),response(302,b)),/response\/redirect refused/);assert(!fs.existsSync(file));
 await assert.rejects(downloadOfficialTarball(a,file,AbortSignal.timeout(1000),response(200,Buffer.from('wrong'))),/SRI mismatch/);assert(!fs.existsSync(file));
 await downloadOfficialTarball(a,file,AbortSignal.timeout(1000),response(200,b));assert.equal(verifyPinnedFile(d,a).bytes,b.length);
 await assert.rejects(downloadOfficialTarball(a,file,AbortSignal.timeout(1000),response(200,b)),/EEXIST/);assert.deepEqual(fs.readFileSync(file),b);
 await assert.rejects(downloadOfficialTarball({...a,url:'https://example.invalid/wrong.tgz'},file,AbortSignal.timeout(1000),async()=>{throw Error('must not call transport')}),/Unapproved registry tarball/);
}));
test('checkpoint exclusive and durable, subprocess failure captured once with exit hex; unrelated output file never overwritten',temporary(async d=>{
 const file=path.join(d,'safe-progress.jsonl'),cp=openCheckpoint(file);
 try{cp.emit({event:'fixture-start'});assert.equal(JSON.parse(fs.readFileSync(file,'utf8').trim()).event,'fixture-start');assert.throws(()=>openCheckpoint(file),/EEXIST/);
  await runChild(process.execPath,['-e','process.exit(0)'],{cwd:d,env:{PATH:path.dirname(process.execPath),...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})},timeout:5000,tag:'test-success',checkpoint:cp});
  await assert.rejects(runChild(process.execPath,['-e','process.exit(7)'],{cwd:d,env:{PATH:path.dirname(process.execPath),...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{})},timeout:5000,tag:'test-fail',checkpoint:cp}),/0x00000007/);
 }finally{cp.close();}
 const rows=fs.readFileSync(file,'utf8').trim().split('\n').map(JSON.parse);assert.equal(rows.filter(x=>x.event==='child-start').length,2);assert.equal(rows.filter(x=>x.event==='child-exit').length,2);const fail=rows.at(-1);assert.equal(fail.exitCode,7);assert.equal(fail.exitHex,'0x00000007');assert.equal(fail.deadline,false);assert(fail.pid>0);assert.equal(rows.filter(x=>x.tag==='test-fail'&&x.event==='child-start').length,1);
}));
