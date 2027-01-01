/** Standalone Windows hosted QA only. No application entry point, no product
 * policy modification. Official tarballs stay in the disposable runner TEMP;
 * only metadata/status/checkpoint reports may be uploaded. Each official HTTPS
 * fetch uses one isolated signed Windows System32 curl process. No retries. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {createCurlTransport} from './qa-full-pi-curl-transport.mjs';
const sha=(b,alg='sha256',encoding='hex')=>createHash(alg).update(b).digest(encoding);
const PLAN_SHA='a83e3891bd27324132d0bc30523abfe690d2dff31616388182f8893e4e22b425';
const LOCK_SHA='c1d689504c7e95093c9500c8f4c8aa56a618105fd0ec966bf48179db3b67364a';
const WIN_NODE_SHA='3331e1ffe19874215472217c5e94f5a0c6d8e18c4ac7111d3937aa0ad5e9b4a5';
const DOWNLOAD_BYTES=29967069, FILE_CAP=32*1024*1024, STAGE_MS=600000;
const norm=p=>process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p);
const same=(a,b)=>norm(a)===norm(b);
function regular(file,cap){const s=fs.lstatSync(file);assert(s.isFile()&&!s.isSymbolicLink()&&s.size>0&&s.size<=cap,'Unsafe or oversized file');assert(same(fs.realpathSync(file),file),'Noncanonical file');const fd=fs.openSync(file,fs.constants.O_RDONLY|(process.platform==='win32'?0:fs.constants.O_NOFOLLOW));try{const opened=fs.fstatSync(fd);assert(opened.isFile()&&opened.size===s.size&&opened.ino===s.ino&&opened.dev===s.dev,'File changed');const b=fs.readFileSync(fd);assert.equal(b.length,s.size);return b;}finally{fs.closeSync(fd);}}
function realDir(dir){assert(path.isAbsolute(dir),'Expected absolute directory');const s=fs.lstatSync(dir);assert(s.isDirectory()&&!s.isSymbolicLink()&&same(fs.realpathSync(dir),dir),'Unsafe directory');return dir;}
function under(root,file){const part=path.relative(root,file);assert(part&&part!=='..'&&!part.startsWith('..'+path.sep)&&!path.isAbsolute(part),'Outside owned directory');}
function freshPath(file,dir){assert(path.isAbsolute(file));under(realDir(dir),file);realDir(path.dirname(file));assert(!fs.existsSync(file),'No pre-existing path allowed');}
function writeExclusive(file,text){const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,text);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
export function readPinnedManifest(source){
 const base=path.join(realDir(source),'resources','full-pi-plan'),lockBytes=regular(path.join(base,'package-lock.json'),1024*1024),planBytes=regular(path.join(base,'plan.json'),128*1024);
 assert.equal(sha(lockBytes),LOCK_SHA,'Unexpected pinned lock');assert.equal(sha(planBytes),PLAN_SHA,'Unexpected base plan');
 const plan=JSON.parse(planBytes.toString('utf8')),lock=JSON.parse(lockBytes.toString('utf8'));assert.equal(plan.files['package-lock.json'],LOCK_SHA);assert.equal(plan.sdkVersion,'1.12.0');assert.equal(plan.npmVersion,'11.21.3');assert.equal(plan.downloadBytes,DOWNLOAD_BYTES);assert.equal(lock.lockfileVersion,3);assert.equal(lock.packages['node_modules/@earendil-works/pi-coding-agent'].version,plan.sdkVersion);
 const entries=new Map();function add(url,integrity){const u=new URL(url);assert.equal(u.href,url);assert.equal(u.origin,'https://registry.npmjs.org');assert(!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname.endsWith('.tgz'),'Unexpected registry URL');assert(/^sha512-[A-Za-z0-9+/]+=*$/.test(integrity)&&Buffer.from(integrity.slice(7),'base64').length===64,'Unexpected pinned SRI');if(entries.has(url))assert.equal(entries.get(url),integrity,'Conflicting pinned SRI');else entries.set(url,integrity);}
 for(const [name,x] of Object.entries(lock.packages)){if(!name)continue;assert(name.startsWith('node_modules/'));add(x.resolved,x.integrity);}
 assert.equal(entries.size,120);add(plan.npmTarball.url,plan.npmTarball.integrity);assert.equal(entries.size,121);
 const rows=[...entries.entries()].map(([url,integrity],i)=>({index:i+1,url,integrity,filename:sha(Buffer.from(url))+'.tgz'}));assert.equal(new Set(rows.map(x=>x.filename)).size,rows.length);return rows;
}
export function verifyPinnedFile(directory,row){
 const file=path.join(realDir(directory),row.filename);
 assert.equal(row.filename,sha(Buffer.from(row.url))+'.tgz');const bytes=regular(file,FILE_CAP);assert.equal('sha512-'+sha(bytes,'sha512','base64'),row.integrity,'Tarball integrity mismatch');return {bytes:bytes.length,sha256:sha(bytes)};
}
export function verifyExactStage(directory,rows,totalExpected=DOWNLOAD_BYTES){
 realDir(directory);const files=fs.readdirSync(directory).sort(),expected=rows.map(x=>x.filename).sort();assert.deepEqual(files,expected,'Missing or extra staged tarball');let bytes=0;for(const row of rows){bytes+=verifyPinnedFile(directory,row).bytes;assert(bytes<=160*1024*1024,'Total download bound exceeded');}
 assert.equal(bytes,totalExpected,'Unexpected total official bytes');return {count:files.length,bytes};
}
export function openCheckpoint(file){
 const fd=fs.openSync(file,'wx',0o600);let closed=false;
 return {emit(event){assert(!closed);const line=JSON.stringify({at:new Date().toISOString(),...event})+'\n';const bytes=Buffer.from(line);let off=0;while(off<bytes.length){const n=fs.writeSync(fd,bytes,off,bytes.length-off);assert(n>0,'Unable to write checkpoint');off+=n;}fs.fsyncSync(fd);process.stdout.write('FULL_PI_QA_CHECKPOINT '+line);},close(){if(!closed){closed=true;fs.closeSync(fd);}}};
}
const exitHex=code=>typeof code==='number'?'0x'+(code>>>0).toString(16).padStart(8,'0'):null;
export async function runChild(node,args,{cwd,env,timeout,tag,checkpoint}){
 const start=Date.now();return await new Promise((resolve,reject)=>{
  let child;try{child=spawn(node,args,{cwd,env,stdio:['ignore','inherit','inherit'],windowsHide:true,shell:false});}catch(e){checkpoint.emit({event:'child-spawn-failed',tag,errorCode:e?.code??null});reject(e);return;}
  let timer,killTimer,deadline=false,spawnError;
  checkpoint.emit({event:'child-start',tag,pid:child.pid??null});
  child.once('error',e=>{spawnError=e;});
  child.once('close',(code,signal)=>{clearTimeout(timer);clearTimeout(killTimer);const result={event:'child-exit',tag,pid:child.pid??null,exitCode:code,exitHex:exitHex(code),signal:signal??null,elapsedMs:Date.now()-start,deadline,errorCode:spawnError?.code??null};checkpoint.emit(result);if(deadline||spawnError||code!==0||signal)reject(Error('QA child failed: '+tag+' '+(result.exitHex??result.errorCode??signal??'unknown')));else resolve(result);});
  timer=setTimeout(()=>{deadline=true;checkpoint.emit({event:'child-deadline',tag,pid:child.pid??null});try{child.kill('SIGTERM')}catch{}killTimer=setTimeout(()=>{try{child.kill('SIGKILL')}catch{}},3000);killTimer.unref?.();},timeout);timer.unref?.();
 });
}
function args(){
 const a=process.argv.slice(2);assert(a.shift()==='--isolated-qa','Explicit QA-only invocation required');const m=new Map();while(a.length){const k=a.shift(),v=a.shift();assert(['--action','--source','--stage','--progress','--report','--ffmpeg-bin','--curl-sha256'].includes(k)&&v&&!m.has(k),'Unexpected QA argument');m.set(k,v);}
 const get=k=>m.get(k);assert(['stage','run-offline'].includes(get('--action')));return {action:get('--action'),source:get('--source'),stage:get('--stage'),progress:get('--progress'),report:get('--report'),ffmpeg:get('--ffmpeg-bin'),curlSha:get('--curl-sha256')};
}
function assertNative(){
 assert.equal(process.platform,'win32');assert.equal(process.arch,'x64');assert.equal(process.version,'v24.15.0');assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');assert.equal(process.env.GITHUB_REPOSITORY,'makur6371/Vectrail');assert.equal(process.env.GITHUB_REF,'refs/heads/qa/v20-new-home-review-20261231');
 assert.equal(sha(regular(process.execPath,100*1024*1024)),WIN_NODE_SHA,'Actual installed official Node hash mismatch');
}
const childEnv=(stage)=>({PATH:path.dirname(process.execPath),SystemRoot:process.env.SystemRoot,HOME:stage,USERPROFILE:stage,APPDATA:stage,LOCALAPPDATA:stage,TEMP:stage,TMP:stage,CI:'true',GITHUB_ACTIONS:'true',RUNNER_ENVIRONMENT:'github-hosted',GITHUB_REPOSITORY:process.env.GITHUB_REPOSITORY,GITHUB_REF:process.env.GITHUB_REF,RUNNER_TEMP:process.env.RUNNER_TEMP});
async function main(){
 const opt=args();assertNative();const source=realDir(opt.source),runner=realDir(process.env.RUNNER_TEMP),directory=path.join(opt.stage,'tarballs');under(runner,opt.stage);
 const rows=readPinnedManifest(source);
 assert(path.isAbsolute(opt.progress),'Expected checkpoint path');freshPath(opt.progress,path.join(source,'qa-cache'));const cp=openCheckpoint(opt.progress),deadline=Date.now()+STAGE_MS;
 try{
  cp.emit({event:'driver-start',action:opt.action,pid:process.pid,platform:process.platform,arch:process.arch,nodeVersion:process.version,nodeSha256:WIN_NODE_SHA,lockSha256:LOCK_SHA,basePlanSha256:PLAN_SHA});
  if(opt.action==='stage'){
   assert(!opt.report&&!opt.ffmpeg&&/^[a-f0-9]{64}$/.test(opt.curlSha),'System32 curl SHA required');freshPath(opt.stage,runner);fs.mkdirSync(opt.stage,{mode:0o700});fs.mkdirSync(directory,{mode:0o700});realDir(directory);let bytes=0;
   const curlExe=path.join(realDir(process.env.SystemRoot),'System32','curl.exe');
   assert.equal(sha(regular(curlExe,100*1024*1024)),opt.curlSha,'Authenticated System32 curl hash mismatch');
   cp.emit({event:'system-curl-pinned',sha256:opt.curlSha,transport:'system-curl'});
   const {downloadOfficialTarball,verifyOfficialTarball}=await import('../src/main/magic/fullPiLocalInstall.ts');
   const stageSignal=AbortSignal.timeout(STAGE_MS);
   const transport=await createCurlTransport({executable:curlExe,cwd:opt.stage,env:childEnv(opt.stage),checkpoint:cp,signal:stageSignal});
   for(const row of rows){const remaining=deadline-Date.now();assert(remaining>0,'Official staging deadline exceeded');cp.emit({event:'tarball-start',...row,total:rows.length});
    const target=path.join(directory,row.filename);freshPath(target,directory);
    assert.equal(sha(regular(curlExe,100*1024*1024)),opt.curlSha,'System32 curl changed');
    const requestSignal=AbortSignal.timeout(Math.min(remaining,35000));
    await downloadOfficialTarball(row,target,requestSignal,(url,signal)=>transport(url,signal,'tarball-'+row.index));
    assert(verifyOfficialTarball(target,row),'Pinned tarball SRI mismatch after download');
    const receipt=verifyPinnedFile(directory,row);bytes+=receipt.bytes;assert(bytes<=160*1024*1024,'Official staging total limit exceeded');cp.emit({event:'tarball-verified',...row,...receipt,verifiedCount:row.index});
   }
   const verified=verifyExactStage(directory,rows);cp.emit({event:'offline-stage-verified',...verified});
  }else{
   assert(!opt.curlSha,'Offline host must not receive curl configuration');realDir(opt.stage);const verified=verifyExactStage(directory,rows);cp.emit({event:'offline-stage-reverified',...verified});assert(opt.report&&opt.ffmpeg);freshPath(opt.report,path.join(source,'qa-cache'));realDir(opt.ffmpeg);
   await runChild(process.execPath,['--experimental-strip-types',path.join(source,'scripts','qa-full-pi-local-runtime.mjs'),'--isolated-qa','--source',source,'--bundled-node',process.execPath,'--offline',directory,'--deep','--host-integrations','--ffmpeg-bin',opt.ffmpeg,'--report',opt.report],{cwd:source,env:childEnv(opt.stage),timeout:2550000,tag:'full-pi-offline-native-manager',checkpoint:cp});
   assert(fs.lstatSync(opt.report).isFile(),'Actual Full Pi report missing');cp.emit({event:'driver-completed',reportSha256:sha(regular(opt.report,32*1024*1024))});
  }
 }catch(e){cp.emit({event:'driver-failed',action:opt.action,error:String(e).slice(0,500),errorCode:e?.code??null});process.exitCode=1;}
 finally{cp.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().catch(e=>{console.error('FULL_PI_QA_DRIVER_ERROR',String(e).slice(0,500));process.exitCode=1;});
