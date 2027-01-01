/** Host-only lifecycle for an explicitly approved *official local* full Pi
 * runtime. Separate from packaged/CLI runtime; does not read external Pi/Node
 * config or scan user files. Product integration must supply app-owned trusted
 * expected manifest + trusted deployed npm CLI + real policy and approval.
 * Never enable this route just to bypass distribution/license review. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import type {FullPiNpmDiagnostic,FullPiInventoryDiagnostic} from '../../shared/fullPiRuntimeTypes';
export type RuntimeFile={path:string;sha256:string;size:number};
export type RuntimeExpected={sdkVersion:string;platform:NodeJS.Platform;arch:string;lockSha256:string;files:ReadonlyArray<RuntimeFile>};
export type TrustedLocalInstallPlan={expected:RuntimeExpected;packageJson:Buffer;lockfile:Buffer;worker:Buffer;notices:Buffer};
export type OfficialTarball={url:string;integrity:string};
export type TrustedPackageManager={node:string;npmCli:string;verifyTrustedToolchain:()=>boolean};
export type LocalInstallApproval={operation:'download-and-local-install';sdkVersion:string;registry:'registry.npmjs.org';tarballs:number;installedBytes:number;offline:boolean;lockSha256:string};
export type LocalRuntimeReceipt={id:string;manifestSha256:string;lockSha256:string;sdkVersion:string;platform:NodeJS.Platform;arch:string;origin:'official-user-approved-local';validatedAt:string};
type LocalPointer={current:LocalRuntimeReceipt|null;previous:LocalRuntimeReceipt|null};
type InstallInput={root:string;plan:TrustedLocalInstallPlan;manager:TrustedPackageManager;offline:boolean;approve:(a:Readonly<LocalInstallApproval>)=>Promise<boolean>;signal:AbortSignal;isCurrent:()=>boolean;fetchTarball:(t:Readonly<OfficialTarball>,target:string,signal:AbortSignal)=>Promise<void>;selfTest:(runtime:string,signal:AbortSignal)=>Promise<boolean>;progress?:(p:{phase:'downloading'|'offline-install'|'verifying'|'self-test';done:number;total:number})=>void;npmDiagnostic?:(d:FullPiNpmDiagnostic)=>void;inventoryDiagnostic?:(d:FullPiInventoryDiagnostic)=>void;};
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');const safePath=(x:string)=>typeof x==='string'&&x.length<=500&&!x.startsWith('/')&&!x.includes('\\')&&!x.split('/').some(p=>!p||p==='.'||p==='..');
const norm=(p:string)=>process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p);
function rootPath(root:string){const r=fs.realpathSync(root);if(norm(r)!==norm(root)||!fs.lstatSync(root).isDirectory()||fs.lstatSync(root).isSymbolicLink())throw Error('Local runtime root must be a real app-owned directory.');return r;}
function readFile(p:string,max=350*1024*1024){const s=fs.lstatSync(p);if(!s.isFile()||s.isSymbolicLink()||s.size>max)throw Error('Untrusted local runtime path');return fs.readFileSync(p);}
function hashManifest(e:RuntimeExpected){return sha(Buffer.from(JSON.stringify({...e,files:[...e.files].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)})));}
function receiptId(s:string){return /^[A-Za-z0-9_-]{10,150}$/.test(s);}
function versionPath(root:string,id:string){if(!receiptId(id))throw Error('Invalid runtime receipt id');return path.join(rootPath(path.join(rootPath(root),'versions')),id);}
export function validateRuntimeInventory(runtime:string,expected:RuntimeExpected,diagnostic?:(d:FullPiInventoryDiagnostic)=>void){
 // Diagnostic reporting is advisory and cannot turn any failed verification
 // into success. Never include the actual filesystem name of an unexpected
 // entry, raw errors, absolute paths or file contents.
 const entries=new Map<string,RuntimeFile>();
 const fail=(code:FullPiInventoryDiagnostic['code'],relative?:string,extra:Partial<FullPiInventoryDiagnostic>={}):false=>{
  const pinned=relative===undefined?undefined:entries.get(relative);
  const expectedPath=pinned&&/^[A-Za-z0-9@._+/-]{1,500}$/.test(pinned.path)?pinned.path:undefined;
  try{diagnostic?.({code,...(relative!==undefined?{pathIdentity:sha(Buffer.from(relative))}:{}),...(expectedPath?{expectedPath}:{}),...(pinned?{expectedBytes:pinned.size,expectedSha256:pinned.sha256}:{}),...extra});}catch{/* No callback can change validation. */}return false;
 };
 if(!expected||expected.platform!==process.platform||expected.arch!==process.arch||expected.sdkVersion!=='1.12.0'||!Array.isArray(expected.files)||expected.files.length>22000||!/^([a-f0-9]{64})$/.test(expected.lockSha256))return fail('invalid-target');
 for(const f of expected.files){if(!f||!safePath(f.path)||entries.has(f.path)||!/^([a-f0-9]{64})$/.test(f.sha256)||!Number.isSafeInteger(f.size)||f.size<0)return fail('invalid-inventory');entries.set(f.path,f);}
 for(const name of ['package.json','package-lock.json','full-session-worker.mjs','THIRD_PARTY_NOTICES.txt'])if(!entries.has(name))return fail('missing-required',name);
 let r:string;try{r=rootPath(runtime);}catch{return fail('root-invalid');}
 let count=0,total=0,current:string|undefined;const seen=new Set<string>();
 const walk=(dir:string):boolean=>{for(const name of fs.readdirSync(dir)){const p=path.join(dir,name),rel=path.relative(r,p).split(path.sep).join('/');if(rel==='runtime.json')continue;current=rel;const st=fs.lstatSync(p);
  if(st.isSymbolicLink())return fail('link',rel,{actualType:'link'});if(st.isDirectory()){if(!walk(p))return false;continue;}
  const f=entries.get(rel);if(!f)return fail('unexpected-file',rel,{actualType:st.isFile()?'file':'other',actualBytes:st.size});
  if(!st.isFile())return fail('not-regular',rel,{actualType:'other'});if(++count>entries.size)return fail('count-limit',rel);
  if(st.size!==f.size)return fail('size-mismatch',rel,{actualType:'file',actualBytes:st.size});if((total+=st.size)>350*1024*1024)return fail('byte-limit',rel);
  const actualSha256=sha(readFile(p));if(actualSha256!==f.sha256)return fail('hash-mismatch',rel,{actualType:'file',actualBytes:st.size,actualSha256});seen.add(rel);
 }return true;};
 try{if(!walk(r))return false;if(count!==entries.size)return fail('missing-file',[...entries.keys()].find(k=>!seen.has(k)));
  current='package-lock.json';const actualSha256=sha(readFile(path.join(r,current)));return actualSha256===expected.lockSha256||fail('lock-mismatch',current,{actualSha256});
 }catch{return fail('read-error',current);}
}
function parsePinnedLock(plan:TrustedLocalInstallPlan):OfficialTarball[]{
 if(sha(plan.lockfile)!==plan.expected.lockSha256)throw Error('Official dependency lock changed');const lock=JSON.parse(plan.lockfile.toString('utf8'));if(lock.lockfileVersion!==3||lock.packages?.['node_modules/@earendil-works/pi-coding-agent']?.version!==plan.expected.sdkVersion)throw Error('Not the trusted full SDK lock');const m=new Map<string,string>();
 for(const [name,x] of Object.entries(lock.packages) as Array<[string,{resolved?:string;integrity?:string}]>){if(!name)continue;if(!safePath(name)||!name.startsWith('node_modules/')||typeof x.resolved!=='string'||typeof x.integrity!=='string')throw Error('Invalid lock dependency');const u=new URL(x.resolved);if(u.protocol!=='https:'||u.host!=='registry.npmjs.org'||u.username||u.password||u.hash||u.search||!u.pathname.endsWith('.tgz')||!/^sha512-[A-Za-z0-9+/]+=*$/.test(x.integrity)||Buffer.from(x.integrity.slice(7),'base64').length!==64)throw Error('Unapproved official registry tarball');const prior=m.get(u.href);if(prior&&prior!==x.integrity)throw Error('Conflicting registry integrity');m.set(u.href,x.integrity);}
 if(!m.size||m.size>150)throw Error('Runtime dependency graph exceeds bound');return [...m].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([url,integrity])=>({url,integrity}));
}
export function verifyOfficialTarball(file:string,t:OfficialTarball){try{const b=readFile(file,32*1024*1024);return 'sha512-'+createHash('sha512').update(b).digest('base64')===t.integrity;}catch{return false;}}
/** Trusted integration supplies the same direct pinned HTTPS transport as
 * publicWeb.makePinnedWebTransport (no credential argument). The package URL
 * comes from the app-pinned lock only. Do not let model select it. */
export type OfficialRegistryTransport=(url:string,signal:AbortSignal)=>Promise<{status:number;contentType:string;contentEncoding?:string;contentLength?:number;body:Readable}>;
export async function downloadOfficialTarball(t:OfficialTarball,target:string,signal:AbortSignal,transport:OfficialRegistryTransport){
 const u=new URL(t.url);if(u.protocol!=='https:'||u.host!=='registry.npmjs.org'||u.username||u.password||u.search||u.hash||!u.pathname.endsWith('.tgz')||!/^sha512-[A-Za-z0-9+/]+=*$/.test(t.integrity)||Buffer.from(t.integrity.slice(7),'base64').length!==64)throw Error('Unapproved registry tarball');
 signal.throwIfAborted();const r=await transport(u.href,signal);let owned=false;
 try{signal.throwIfAborted();if(r.status!==200||r.contentEncoding&&r.contentEncoding!=='identity'||!/^application\/(?:octet-stream|gzip|x-gzip|x-tar)(?:;|$)/i.test(r.contentType)||r.contentLength!==undefined&&(!Number.isSafeInteger(r.contentLength)||r.contentLength<1||r.contentLength>32*1024*1024))throw Error('Official registry response/redirect refused');
 const fd=fs.openSync(target,'wx',0o600);owned=true;const h=createHash('sha512');let bytes=0;const meter=new Transform({transform(chunk:Buffer,_encoding,cb){bytes+=chunk.length;if(bytes>32*1024*1024||r.contentLength!==undefined&&bytes>r.contentLength)return cb(Error('Registry file exceeded declared size'));h.update(chunk);cb(null,chunk);}});await pipeline(r.body,meter,fs.createWriteStream(target,{fd,autoClose:true}),{signal});signal.throwIfAborted();if(bytes===0||r.contentLength!==undefined&&bytes!==r.contentLength||'sha512-'+h.digest('base64')!==t.integrity)throw Error('Official registry SRI mismatch');owned=false;
 }finally{if(!r.body.readableEnded)r.body.destroy();if(owned)fs.rmSync(target,{force:true});}
}
/** Offline mode only accepts each exact user-approved local tarball selected
 * by the trusted host; no scan of npm caches or another agent's files. */
export function copyVerifiedOfficialTarball(t:OfficialTarball,approvedSource:string,target:string){const b=readFile(approvedSource,32*1024*1024);if('sha512-'+createHash('sha512').update(b).digest('base64')!==t.integrity)throw Error('Offline tarball SRI mismatch');fs.writeFileSync(target,b,{flag:'wx',mode:0o600});}
function npmEnv(home:string,cache:string,manager:TrustedPackageManager):NodeJS.ProcessEnv{
 const env:NodeJS.ProcessEnv={PATH:path.dirname(manager.node),HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,XDG_CONFIG_HOME:home,XDG_CACHE_HOME:cache,TMPDIR:home,TMP:home,TEMP:home,NPM_CONFIG_CACHE:cache,NPM_CONFIG_USERCONFIG:path.join(home,'user.npmrc'),NPM_CONFIG_GLOBALCONFIG:path.join(home,'global.npmrc'),NPM_CONFIG_OFFLINE:'true',NPM_CONFIG_IGNORE_SCRIPTS:'true',NPM_CONFIG_REGISTRY:'https://registry.npmjs.org',NPM_CONFIG_AUDIT:'false',NPM_CONFIG_FUND:'false',NPM_CONFIG_UPDATE_NOTIFIER:'false',NPM_CONFIG_BIN_LINKS:'false'};
 // Only OS fundamentals required to start a trusted subprocess on Windows.
 if(process.platform==='win32'&&process.env.SystemRoot)env.SystemRoot=process.env.SystemRoot;
 return env;
}
const npmArgs=['--offline','--ignore-scripts','--no-audit','--no-fund','--no-progress','--registry=https://registry.npmjs.org','--update-notifier=false','--bin-links=false','--loglevel=silly'];
const npmCodes=new Set(['EACCES','EPERM','ENAMETOOLONG','ENOENT','ENOSPC','EINVAL','EIO','EEXIST','ENOTEMPTY','EBUSY','EINTEGRITY','EOFFLINE','ENOTCACHED','ENOMEM','ERR_INVALID_ARG_VALUE','ERR_CHILD_PROCESS_STDIO_MAXBUFFER']);
function safeNpmCode(code:unknown){return typeof code==='string'&&npmCodes.has(code)?code:undefined;}
export class LocalInstallDeclinedError extends Error {constructor(){super('User declined optional full SDK installation');}}
export class NpmOfflineProcessError extends Error {readonly diagnostic:FullPiNpmDiagnostic;constructor(d:FullPiNpmDiagnostic){super('Offline npm '+d.stage+' '+d.state);this.diagnostic=d;}}
type NpmContext={stage:'cache-add'|'ci';batch?:number;batches?:number};
type NpmLimits={hardMs:number;idleMs:number;killGraceMs:number};
/** Main-host-only process runner. Optional short limits are used by native
 * synthetic fixtures; the install path sets policy itself, never IPC/model. */
export async function runOfflineNpmProcess(manager:TrustedPackageManager,args:string[],cwd:string,env:NodeJS.ProcessEnv,signal:AbortSignal,context:NpmContext,limits:NpmLimits,report?:(d:FullPiNpmDiagnostic)=>void){
 if(!manager.verifyTrustedToolchain()||!path.isAbsolute(manager.node)||!path.isAbsolute(manager.npmCli)||!path.isAbsolute(cwd))throw Error('No trusted pinned Node/npm toolchain.');
 if(context.stage==='cache-add'){if(args[0]!=='cache'||args[1]!=='add'||args.length<3||args.length>10||args.slice(2).some(x=>!path.isAbsolute(x)))throw Error('Untrusted offline tarball paths');}
 else if(JSON.stringify(args)!==JSON.stringify(['ci','--omit=dev']))throw Error('Unsupported offline npm operation');
 const started=performance.now();let progressEvents=0,errorCode:string|undefined,lastReport=started;
 const emit=(state:FullPiNpmDiagnostic['state'],code?:number|null,sig?:NodeJS.Signals|null)=>{const d:FullPiNpmDiagnostic={...context,state,elapsedMs:Math.round(performance.now()-started),progressEvents,...(typeof code==='number'?{exitCode:code}:{}),...(sig?{signal:sig==='SIGTERM'||sig==='SIGKILL'?sig:'other' as const}:{}),...(errorCode?{errorCode}:{})};report?.(d);return d;};
 if(signal.aborted)throw new NpmOfflineProcessError(emit('cancelled'));
 if(limits.hardMs<=0||limits.idleMs<=0)throw new NpmOfflineProcessError(emit('deadline'));
 emit('running');
 await new Promise<void>((resolve,reject)=>{
  let child:ReturnType<typeof spawn>;try{child=spawn(manager.node,[manager.npmCli,...npmArgs,...args],{cwd,env,stdio:['ignore','pipe','pipe'],windowsHide:true,shell:false});}catch(e){errorCode=safeNpmCode((e as NodeJS.ErrnoException).code);reject(new NpmOfflineProcessError(emit('spawn-failed')));return;}
  let terminal:FullPiNpmDiagnostic['state']|undefined,exited=false,spawnError=false,killTimer:ReturnType<typeof setTimeout>|undefined,idleTimer:ReturnType<typeof setTimeout>|undefined,hardTimer:ReturnType<typeof setTimeout>|undefined;
  const stop=(state:FullPiNpmDiagnostic['state'])=>{if(terminal||exited)return;terminal=state;try{child.kill('SIGTERM');}catch{}killTimer=setTimeout(()=>{if(!exited)try{child.kill('SIGKILL');}catch{}},limits.killGraceMs);killTimer.unref?.();};
  const refreshIdle=()=>{if(idleTimer)clearTimeout(idleTimer);idleTimer=setTimeout(()=>stop('idle-timeout'),limits.idleMs);};
  const abort=()=>stop('cancelled');
  // Consume pipes, retain at most one bounded partial line per pipe. Only exact
  // known npm process markers influence the idle deadline; raw logs can contain
  // local paths and must never enter UI, persisted records or QA evidence.
  const monitor=(stream:NodeJS.ReadableStream|null)=>{if(!stream)return;let pending='',dropping=false;stream.setEncoding('utf8');stream.on('data',(chunk:string)=>{for(const part of chunk.split(/(\n)/)){if(part==='\n'){if(!dropping){const line=pending.replace(/\r$/,'');const c=line.match(/^npm (?:error|ERR!) code ([A-Z0-9_]+)\s*$/);if(c)errorCode=safeNpmCode(c[1])??'OTHER';if(/^npm (?:http cache|silly (?:tarball|reify|ADD)|timing reify)(?:\s|$)/.test(line)&&!terminal){progressEvents++;refreshIdle();const now=performance.now();if(now-lastReport>=2000){lastReport=now;emit('running');}}}pending='';dropping=false;}else if(!dropping){if(pending.length+part.length>1024){pending='';dropping=true;}else pending+=part;}}});stream.on('error',()=>{});};
  monitor(child.stdout);monitor(child.stderr);child.on('error',e=>{spawnError=true;errorCode=safeNpmCode((e as NodeJS.ErrnoException).code)??errorCode;});child.on('exit',()=>{exited=true;});
  const cleanup=()=>{signal.removeEventListener('abort',abort);if(killTimer)clearTimeout(killTimer);if(idleTimer)clearTimeout(idleTimer);if(hardTimer)clearTimeout(hardTimer);};
  child.on('close',(code,sig)=>{exited=true;cleanup();const state=terminal??(signal.aborted?'cancelled':spawnError?'spawn-failed':code!==0?'exit-failed':'completed');const diagnostic=emit(state,code,sig);if(state==='completed')resolve();else reject(new NpmOfflineProcessError(diagnostic));});
  signal.addEventListener('abort',abort,{once:true});hardTimer=setTimeout(()=>stop('deadline'),limits.hardMs);refreshIdle();if(signal.aborted)abort();
 });
}
async function npmRun(manager:TrustedPackageManager,args:string[],cwd:string,env:NodeJS.ProcessEnv,signal:AbortSignal,context:NpmContext,overallDeadline:number,report?:InstallInput['npmDiagnostic']){
 const win=process.platform==='win32',ci=context.stage==='ci',hardMs=Math.min(win?(ci?420000:180000):120000,Math.floor(overallDeadline-performance.now()));
 const idleMs=Math.min(win?(ci?180000:120000):120000,hardMs);
 return runOfflineNpmProcess(manager,args,cwd,env,signal,context,{hardMs,idleMs,killGraceMs:3000},report);
}
const excluded=['node_modules/.bin','node_modules/.package-lock.json','node_modules/@earendil-works/pi-coding-agent/examples'];
function rmScoped(stage:string,relative:string){const base=rootPath(stage),parts=relative.split('/'),p=path.join(base,relative);if(!safePath(relative)||!norm(p).startsWith(norm(base)+path.sep))throw Error('Unsafe staging cleanup');let parent=base;for(const name of parts.slice(0,-1)){parent=path.join(parent,name);if(!fs.existsSync(parent))return;rootPath(parent);}try{fs.lstatSync(p);fs.rmSync(p,{recursive:true,force:true});}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}}
function guard(input:InstallInput){input.signal.throwIfAborted();if(!input.isCurrent())throw Error('Installation scope superseded');}
function atomicJson(dst:string,record:unknown){const scratch=dst+'.'+randomUUID()+'.tmp';try{const fd=fs.openSync(scratch,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(record)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(scratch,dst);if(process.platform!=='win32'){const d=fs.openSync(path.dirname(dst),'r');try{fs.fsyncSync(d);}finally{fs.closeSync(d);}}}finally{if(fs.existsSync(scratch))fs.unlinkSync(scratch);}}
/** Creates a fully verified but INACTIVE candidate. Explicit user consent is
 * evaluated before any registry traffic. Fetch callback belongs to main host:
 * official registry direct with pinned DNS/TLS or manually supplied offline
 * tarball. It cannot receive arbitrary paths from model/renderer. */
export async function prepareOfficialLocalRuntime(input:InstallInput):Promise<LocalRuntimeReceipt>{
 const root=rootPath(input.root),e=input.plan.expected,tarballs=parsePinnedLock(input.plan),total=e.files.reduce((n,f)=>n+f.size,0);if(e.sdkVersion!=='1.12.0'||e.platform!==process.platform||e.arch!==process.arch||!Number.isSafeInteger(total)||total<=0||total>350*1024*1024)throw Error('Unapproved full SDK manifest');
 const disk=fs.statfsSync(root);const requiredFree=Math.max(512*1024*1024,Math.ceil(total*1.7)+2*160*1024*1024+64*1024*1024);if(Number(disk.bavail)*Number(disk.bsize)<requiredFree)throw Error('Insufficient free space for optional local SDK plus isolated cache and rollback reserve');
 guard(input);if(!await input.approve(Object.freeze({operation:'download-and-local-install',sdkVersion:e.sdkVersion,registry:'registry.npmjs.org',tarballs:tarballs.length,installedBytes:total,offline:input.offline,lockSha256:e.lockSha256})))throw new LocalInstallDeclinedError();guard(input);
 if(!input.manager.verifyTrustedToolchain())throw Error('Trusted Node/npm toolchain missing');
 const installLock=path.join(root,'.install.lock'),lockNonce=randomUUID();let lockFd:number|undefined;try{lockFd=fs.openSync(installLock,'wx',0o600);fs.writeFileSync(lockFd,JSON.stringify({pid:process.pid,nonce:lockNonce}));fs.fsyncSync(lockFd);}catch{if(lockFd!==undefined){fs.closeSync(lockFd);try{fs.unlinkSync(installLock);}catch{}}throw Error('Another local SDK installation is active or needs explicit recovery');}finally{if(lockFd!==undefined)try{fs.closeSync(lockFd);}catch{}}
 const releaseLock=()=>{try{const record=JSON.parse(readFile(installLock,4096).toString('utf8'));if(record.nonce===lockNonce&&record.pid===process.pid)fs.unlinkSync(installLock);}catch{}};
 const versions=path.join(root,'versions');let stage:string;try{fs.mkdirSync(versions,{recursive:true});rootPath(versions);stage=fs.mkdtempSync(path.join(root,'.install-'));}catch(e){releaseLock();throw e;}const runtime=path.join(stage,'runtime'),home=path.join(stage,'home'),cache=path.join(stage,'cache'),downloads=path.join(stage,'tarballs');const files:string[]=[];let downloadedBytes=0;
 try{
  for(const d of [runtime,home,cache,downloads])fs.mkdirSync(d);for(const n of ['user.npmrc','global.npmrc'])fs.writeFileSync(path.join(home,n),'',{flag:'wx'});
  for(const [i,t] of tarballs.entries()){guard(input);const file=path.join(downloads,createHash('sha256').update(t.url).digest('hex')+'.tgz');await input.fetchTarball(Object.freeze(t),file,input.signal);guard(input);if(!verifyOfficialTarball(file,t))throw Error('Official npm tarball integrity mismatch');downloadedBytes+=fs.lstatSync(file).size;if(downloadedBytes>160*1024*1024)throw Error('Official npm downloads exceeded approved limit');files.push(file);input.progress?.({phase:'downloading',done:i+1,total:tarballs.length});}
  // Trusted fixture/full production locks are copied from app resources, not
  // npm registry metadata, and all package operations are OFFLINE.
  for(const [name,body] of [['package.json',input.plan.packageJson],['package-lock.json',input.plan.lockfile],['full-session-worker.mjs',input.plan.worker],['THIRD_PARTY_NOTICES.txt',input.plan.notices]] as const)fs.writeFileSync(path.join(runtime,name),body,{flag:'wx'});
  const env=npmEnv(home,cache,input.manager),overallDeadline=performance.now()+(process.platform==='win32'?900000:600000);input.progress?.({phase:'offline-install',done:0,total:files.length});
  for(let i=0;i<files.length;i+=8){guard(input);await npmRun(input.manager,['cache','add',...files.slice(i,i+8)],runtime,env,input.signal,{stage:'cache-add',batch:Math.floor(i/8)+1,batches:Math.ceil(files.length/8)},overallDeadline,input.npmDiagnostic);input.progress?.({phase:'offline-install',done:Math.min(i+8,files.length),total:files.length});}
  await npmRun(input.manager,['ci','--omit=dev'],runtime,env,input.signal,{stage:'ci'},overallDeadline,input.npmDiagnostic);guard(input);for(const x of excluded)rmScoped(runtime,x);
  input.progress?.({phase:'verifying',done:0,total:e.files.length});if(!validateRuntimeInventory(runtime,e,d=>input.inventoryDiagnostic?.({...d,stage:'before-self-test'})))throw Error('Installed runtime does not match the app-pinned inventory');guard(input);
  input.progress?.({phase:'self-test',done:0,total:1});if(!await input.selfTest(runtime,input.signal))throw Error('Full SDK local synthetic handshake failed');guard(input);
  if(!validateRuntimeInventory(runtime,e,d=>input.inventoryDiagnostic?.({...d,stage:'after-self-test'})))throw Error('Runtime altered during synthetic handshake');
  const receipt:LocalRuntimeReceipt={id:'pi-'+e.sdkVersion.replaceAll('.','_')+'-'+randomUUID(),manifestSha256:hashManifest(e),lockSha256:e.lockSha256,sdkVersion:e.sdkVersion,platform:e.platform,arch:e.arch,origin:'official-user-approved-local',validatedAt:new Date().toISOString()};
  const destination=versionPath(root,receipt.id);fs.mkdirSync(destination);try{fs.renameSync(runtime,path.join(destination,'runtime'));atomicJson(path.join(destination,'receipt.json'),receipt);}catch(e){fs.rmSync(destination,{recursive:true,force:true});throw e;}
  // No runtime.json activation sentinel yet, no active pointer modification.
  return receipt;
 }finally{try{fs.rmSync(stage,{recursive:true,force:true});}finally{releaseLock();}}
}
function readPointer(root:string):LocalPointer{const file=path.join(rootPath(root),'active.json');try{const value=JSON.parse(readFile(file,64*1024).toString('utf8'));const valid=(r:unknown)=>r===null||!!r&&typeof r==='object'&&'id' in r&&typeof r.id==='string'&&receiptId(r.id)&&'origin' in r&&r.origin==='official-user-approved-local'&&'manifestSha256' in r&&typeof r.manifestSha256==='string'&&/^[a-f0-9]{64}$/.test(r.manifestSha256);if(!value||!valid(value.current)||!valid(value.previous)||value.current&&value.previous&&value.current.id===value.previous.id)throw Error('Invalid pointer');return value;}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return {current:null,previous:null};throw Error('Active local runtime pointer is unreadable; do not overwrite.');}}
export const readLocalRuntimePointer=readPointer;
function exactReceipt(root:string,r:LocalRuntimeReceipt,expected:RuntimeExpected){const d=versionPath(root,r.id),stored=JSON.parse(readFile(path.join(d,'receipt.json'),64*1024).toString('utf8'));if(JSON.stringify(stored)!==JSON.stringify(r)||r.manifestSha256!==hashManifest(expected)||r.lockSha256!==expected.lockSha256||r.origin!=='official-user-approved-local'||!validateRuntimeInventory(path.join(d,'runtime'),expected))throw Error('Local runtime receipt or manifest unverifiable');return path.join(d,'runtime');}
export type ActivationHost={policyAllowsOfficialLocal:()=>boolean;isIdle:()=>boolean;lookupExpected:(manifestSha256:string)=>RuntimeExpected|undefined;exclusive:<T>(work:()=>T)=>T};
/** Only main host's explicit policy + already-approved user selection. Host
 * must supply a global writer/agent-idle exclusive lease, never model input.
 * Stage pointer written atomically after verify; old release kept for rollback. */
export function activateLocalRuntime(root:string,receipt:LocalRuntimeReceipt,host:ActivationHost){return host.exclusive(()=>{
 if(!host.policyAllowsOfficialLocal()||!host.isIdle())throw Error('Local SDK activation not authorized or active session busy');const expected=host.lookupExpected(receipt.manifestSha256);if(!expected)throw Error('No app-pinned compatible runtime manifest');const runtime=exactReceipt(root,receipt,expected),old=readPointer(root);
 atomicJson(path.join(runtime,'runtime.json'),{sdkVersion:expected.sdkVersion,platform:expected.platform,arch:expected.arch,files:expected.files.map(({path,sha256})=>({path,sha256}))});
 if(!host.isIdle()||!host.policyAllowsOfficialLocal())throw Error('Activation became unavailable');if(old.current?.id===receipt.id)return receipt;atomicJson(path.join(rootPath(root),'active.json'),{current:receipt,previous:old.current});return receipt;
 });}
export function rollbackLocalRuntime(root:string,host:ActivationHost){return host.exclusive(()=>{if(!host.isIdle()||!host.policyAllowsOfficialLocal())throw Error('Rollback not authorized or busy');const old=readPointer(root);if(!old.previous)throw Error('No verified previous local SDK runtime');const expected=host.lookupExpected(old.previous.manifestSha256);if(!expected)throw Error('Prior runtime unsupported by this app');exactReceipt(root,old.previous,expected);atomicJson(path.join(rootPath(root),'active.json'),{current:old.previous,previous:old.current});return old.previous;});}
/** User explicitly chooses lightweight runtime. No silent fallback; keeps all
 * prior runtime files and all FullPiSessions. Only main host invokes this. */
export function deactivateLocalRuntime(root:string,host:ActivationHost){return host.exclusive(()=>{if(!host.isIdle())throw Error('Active agent busy');const old=readPointer(root);atomicJson(path.join(rootPath(root),'active.json'),{current:null,previous:old.current??old.previous});});}
/** Explicit uninstall of an INACTIVE version only; never the session store.
 * Active pointer/rollback target require separate user decision. */
export function removeInactiveLocalRuntime(root:string,receiptIdToRemove:string,host:ActivationHost){return host.exclusive(()=>{if(!host.isIdle())throw Error('Active agent busy');const pointer=readPointer(root);if(pointer.current?.id===receiptIdToRemove||pointer.previous?.id===receiptIdToRemove)throw Error('Cannot remove active/rollback runtime');const dir=versionPath(root,receiptIdToRemove);rootPath(dir);const receipt=JSON.parse(readFile(path.join(dir,'receipt.json'),64*1024).toString('utf8'));if(receipt.id!==receiptIdToRemove||receipt.origin!=='official-user-approved-local')throw Error('Not an owned runtime directory');const expected=host.lookupExpected(receipt.manifestSha256);if(!expected)throw Error('Unknown runtime manifest; refuse automatic removal');exactReceipt(root,receipt,expected);fs.rmSync(dir,{recursive:true,force:true});});}

/** Resolve only the explicit active official-local runtime; verify app-pinned
 * inventory and activation sentinel before each on-demand use. Caller retains
 * session/runtime use lease until worker exits. No implicit lightweight switch. */
export function resolveActiveLocalRuntime(root:string,host:Pick<ActivationHost,'policyAllowsOfficialLocal'|'lookupExpected'>){
 if(!host.policyAllowsOfficialLocal())return undefined;const p=readPointer(root);if(!p.current)return undefined;const e=host.lookupExpected(p.current.manifestSha256);if(!e)throw Error('Active local SDK is no longer compatible');const d=exactReceipt(root,p.current,e);const m=JSON.parse(readFile(path.join(d,'runtime.json'),4*1024*1024).toString('utf8'));const actual={sdkVersion:e.sdkVersion,platform:e.platform,arch:e.arch,files:e.files.map(({path,sha256})=>({path,sha256}))};if(JSON.stringify(m)!==JSON.stringify(actual))throw Error('Local runtime activation manifest changed');return path.join(d,'full-session-worker.mjs');
}
