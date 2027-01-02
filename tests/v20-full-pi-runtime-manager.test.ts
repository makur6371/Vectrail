import {createHash} from 'node:crypto';import {gunzipSync} from 'node:zlib';import {validateRuntimeInventory,type RuntimeExpected} from '../src/main/magic/fullPiLocalInstall';import type {FullPiInventoryDiagnostic} from '../src/shared/fullPiRuntimeTypes';
import {describe,it,expect} from 'vitest';import {spawn,spawnSync} from 'node:child_process';import http from 'node:http';import readline from 'node:readline';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {FullPiRuntimeManager,fullPiRuntimeReleasePolicy} from '../src/main/magic/fullPiRuntimeManager';import {registerFullPiRuntimeIpc} from '../src/main/ipc/fullPiRuntimeIpc';import {BackupWriteLease} from '../src/main/storage/backupWriteLease';
const actualBundle=process.env.VECTRAIL_TEST_OFFICIAL_FULL_PI_TARBALLS;const actualNode=process.env.VECTRAIL_TEST_BUNDLED_NODE;
const shortHostedRoot=process.platform==='win32'&&process.env.VECTRAIL_TEST_OFFICIAL_SHORT_ROOT==='1';
function hostFixture(){const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),shortHostedRoot?'v':'vectrail-official-runtime-manager-'));const profile=path.join(root,'profile');fs.mkdirSync(profile);const sessions=path.join(profile,'FullPiSessions');fs.mkdirSync(sessions);fs.writeFileSync(path.join(sessions,'existing.jsonl'),'existing fixture history');const lease=new BackupWriteLease(profile,'desktop');let selected:'minimal'|'full-sdk'='minimal',idle=true,approved=true,permits=false,downloads=0;const approvals:unknown[]=[];
 const host={runtimeRoot:()=>path.join(profile,'Runtime','FullPiLocal'),planDirectory:()=>path.resolve('resources/full-pi-plan'),bundledNode:()=>actualNode,getSelected:()=>selected,setSelected:(v:'minimal'|'full-sdk')=>{selected=v;},isAgentIdle:()=>idle,isProfileCurrent:()=>true,beginInstall:()=>lease.enter(),acquireExclusive:async()=>lease.acquireExclusive(()=>({verified:idle,reasons:idle?[]:['busy']})),policy:()=>permits?{downloadAllowed:true,activationAllowed:true,reason:'synthetic test authorization only; product policy remains blocked'}:fullPiRuntimeReleasePolicy(),approveInstall:async(d:unknown)=>{approvals.push(d);return approved;},selectOfflineDirectory:async()=>actualBundle,approveAction:async()=>approved,transport:async()=>{downloads++;throw Error('No network in offline fixture');}};
 const manager=new FullPiRuntimeManager(host);const routes=new Map<string,(event:unknown,...args:unknown[])=>unknown>(),trusted={editor:true};registerFullPiRuntimeIpc({manager,handle:(ch,fn)=>routes.set(ch,fn),assertTrustedSender:event=>{if(event!==trusted)throw Error('Untrusted sender');}});
 const call=(ch:string,...args:unknown[])=>routes.get('vectrail:full-pi-runtime-'+ch)!(trusted,...args);return {root,profile,sessions,lease,manager,call,routes,trusted,approvals,get downloads(){return downloads;},setPermits(v:boolean){permits=v;},setApproved(v:boolean){approved=v;},setIdle(v:boolean){idle=v;},cleanup:()=>{lease.close();fs.rmSync(root,{recursive:true,force:true});}};}
/** Strict redaction: parse a bounded stderr prefix in memory; emit only
 * fixed class/code/message labels, exact known audited module basenames, and
 * digests. Unknown text, arbitrary filenames, stack lines and env values never
 * leave this synthetic fixture (even if they contain credentials). */
function classifyHostProbeStderr(prefix:Buffer,totalBytes:number,knownFiles:ReadonlySet<string>){
 if(!prefix.length)return null;
 const raw=prefix.toString('utf8'),errorLine=raw.split(/\r?\n/).find(line=>/^\s*(?:Error|TypeError|RangeError|ReferenceError|SyntaxError|AggregateError|URIError|EvalError)(?: \[ERR_[A-Z0-9_]+\])?:/.test(line))??'';
 const errorClass=/^\s*(Error|TypeError|RangeError|ReferenceError|SyntaxError|AggregateError|URIError|EvalError)\b/.exec(errorLine)?.[1]??null;
 const allowedCodes=new Set(['ERR_MODULE_NOT_FOUND','MODULE_NOT_FOUND','ERR_PACKAGE_PATH_NOT_EXPORTED','ERR_PACKAGE_IMPORT_NOT_DEFINED','ERR_UNSUPPORTED_DIR_IMPORT','ERR_INVALID_ARG_TYPE','ERR_INVALID_ARG_VALUE','ERR_UNKNOWN_FILE_EXTENSION','ERR_DLOPEN_FAILED','ERR_UNSUPPORTED_ESM_URL_SCHEME','ERR_INVALID_URL','ERR_INVALID_PACKAGE_CONFIG','ERR_INVALID_PACKAGE_TARGET','ERR_REQUIRE_ESM','ERR_UNHANDLED_ERROR','ERR_ASSERTION','ENOENT','ENOTDIR','EISDIR','EPERM','EACCES','EINVAL','ENAMETOOLONG','ELOOP','EEXIST','EBUSY','ENOMEM','EMFILE','ENFILE','UNKNOWN']);
 const codeCandidates=[/\[([A-Z0-9_]+)\]/.exec(errorLine)?.[1],/\bcode:\s*['"]([A-Z0-9_]+)['"]/.exec(raw)?.[1],/^(?:\s*Error:\s*)?([A-Z0-9_]+):/.exec(errorLine)?.[1]];
 const errorCode=codeCandidates.find((c):c is string=>!!c&&allowedCodes.has(c))??null;
 const templates:Array<[RegExp,string]>=[
  [/Cannot find package/i,'Cannot find package'],[/Cannot find module/i,'Cannot find module'],
  [/Package import specifier.*is not defined/i,'Package import specifier is not defined'],[/not defined by "exports"/i,'Package exports path not defined'],[/Directory import.*not supported/i,'Directory import unsupported'],
  [/No bash shell found/i,'No bash shell found'],[/No PowerShell executable found/i,'No PowerShell executable found'],
  [/uv_os_homedir/i,'uv_os_homedir failed'],[/uv_os_tmpdir/i,'uv_os_tmpdir failed'],
  [/must be of type (?:string|object|number|function).*Received (?:undefined|null)/i,'Invalid argument type; received undefined or null'],
  [/Cannot read properties of (?:undefined|null)/i,'Cannot read properties of undefined or null'],
  [/is not a function/i,'Value is not a function'],[/is not defined/i,'Reference is not defined'],
  [/no such file or directory/i,'No such file or directory'],[/operation not permitted/i,'Operation not permitted'],[/permission denied/i,'Permission denied'],
  [/name too long|path too long|file name too long/i,'Path or filename too long'],[/not a directory/i,'Not a directory'],
  [/unknown error/i,'Unknown operating system error'],[/invalid argument/i,'Invalid argument'],
  [/dynamic link library|native binding|not a valid Win32 application/i,'Native module or DLL load failed'],
  [/Unexpected token/i,'Unexpected token'],[/Cannot use import statement outside a module/i,'Import outside a module'],
  [/Invalid URL/i,'Invalid URL'],[/Unable to resolve|Failed to resolve/i,'Module resolution failed'],
 ];
 const message=templates.find(([pattern])=>pattern.test(errorLine))?.[1]??(errorLine?'Unrecognized error; content withheld':'No recognized error header');
 // Relative installed paths must exactly match the pinned runtime inventory.
 // Never echo a raw stack string, external/private path, or unknown basename.
 const stackModules:string[]=[];
 for(const line of raw.split(/\r?\n/).slice(0,80)){
  if(!/^\s*at\s/.test(line))continue;
  const normalized=line.replace(/\\/g,'/');const rel=/node_modules\/[^\s()?#:]+?\.(?:mjs|cjs|js):\d+:\d+/.exec(normalized)?.[0].replace(/:\d+:\d+$/,'');
  let module:string|undefined;
  if(rel&&knownFiles.has(rel))module=path.posix.basename(rel);
  else if(/(?:^|[/(])full-session-worker\.mjs:\d+:\d+/.test(normalized)&&knownFiles.has('full-session-worker.mjs'))module='full-session-worker.mjs';
  else if(/node:internal\/[a-z0-9_/-]+:\d+:\d+/.test(normalized))module='node:internal';
  if(module&&!stackModules.includes(module)&&stackModules.length<6)stackModules.push(module);
 }
 const digest=(v:Buffer|string)=>createHash('sha256').update(v).digest('hex');
 return {errorClass,errorCode,message,stackModules,prefixSha256:digest(prefix),errorLineSha256:errorLine?digest(errorLine):null,truncated:totalBytes>prefix.length};
}
/** Native diagnostic: same exact Node, same synthetic package and restrictive
 * environment; only package location differs. The long probe is evidence,
 * not a required failure or a replacement for the original full host gates.
 * Never edit the real pinned SDK tree or print any path or raw stderr. */
function probePackageImportPath(node:string,root:string,baseEnv:NodeJS.ProcessEnv){
 const base=path.join(root,'ip');fs.mkdirSync(base);
 const padding=252-base.length-1;if(padding<1||padding>240)throw Error('Synthetic Windows import probe path budget unavailable');
 const env:NodeJS.ProcessEnv={PATH:''};for(const n of ['SystemRoot','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR'])if(baseEnv[n])env[n]=baseEnv[n];for(const n of ['HOME','USERPROFILE','XDG_CONFIG_HOME','XDG_CACHE_HOME','PI_CODING_AGENT_DIR'])env[n]=base;
 const runAt=(dir:string)=>{
  const source=path.join(dir,'source');fs.mkdirSync(source,{recursive:true});const entry=path.join(source,'index.js'),meta=path.join(dir,'package.json');
  fs.writeFileSync(meta,JSON.stringify({name:'synthetic-import-qa',type:'module',imports:{'#ansi-styles':'./source/marker.js'}}));
  fs.writeFileSync(entry,"import marker from '#ansi-styles'; console.log(marker);\n");fs.writeFileSync(path.join(source,'marker.js'),"export default 'QA_IMPORT_PATH_OK';\n");
  const run=spawnSync(node,[entry],{cwd:base,env,windowsHide:true,shell:false,timeout:15000,maxBuffer:65536});
  const stderr=run.stderr??Buffer.alloc(0);return {packageChars:meta.length,entryChars:entry.length,exit:run.status,signal:run.signal,stderrBytes:stderr.length,stderr:classifyHostProbeStderr(stderr.subarray(0,8192),stderr.length,new Set()),passed:run.status===0&&!run.error&&run.stdout?.toString('utf8').trim()==='QA_IMPORT_PATH_OK'};
 };
 const short=runAt(path.join(base,'s'));let long:ReturnType<typeof runAt>|{fixtureErrorCode:string;passed:false};try{long=runAt(path.join(base,'x'.repeat(padding)));}catch(e){const code=(e as NodeJS.ErrnoException).code??'';long={fixtureErrorCode:/^[A-Z0-9_]{1,40}$/.test(code)?code:'UNKNOWN',passed:false};}return {short,long};
}
/** Native QA diagnostic only, no product admission/fallback. Two actual
 * subprocesses execute the same installed bytes with identical restricted
 * host env, synthetic loopback model, and independent disposable scopes.
 * Never retain stdout/stderr, raw paths, archive contents or credentials. */
async function probeHostWorker(node:string,worker:string,root:string,baseEnv:NodeJS.ProcessEnv,knownFiles:ReadonlySet<string>){
 const profile=path.join(root,'profile'),id='diagnostic-host-path',privateHome=path.join(profile,id,'sandbox-home');fs.mkdirSync(privateHome,{recursive:true});
 const env:NodeJS.ProcessEnv={PATH:''};for(const n of ['SystemRoot','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','SSL_CERT_FILE','SSL_CERT_DIR','NODE_EXTRA_CA_CERTS','HTTP_PROXY','HTTPS_PROXY','NO_PROXY'])if(baseEnv[n])env[n]=baseEnv[n];for(const n of ['HOME','USERPROFILE','XDG_CONFIG_HOME','XDG_CACHE_HOME','PI_CODING_AGENT_DIR'])env[n]=privateHome;
 let requests=0,unexpected=false,ready=false,done=false,malformed=false,spawnError:string|null=null,stderrBytes=0,deadline=false,archive=false,stdinError=false,stderrPrefix=Buffer.alloc(0);
 const server=http.createServer(async(req,res)=>{try{let raw='';for await(const b of req){raw+=String(b);if(raw.length>512*1024){unexpected=true;res.destroy();return;}}const d=JSON.parse(raw);requests++;if(requests!==1||req.method!=='POST'||req.url!=='/v1/chat/completions'||d.model!=='qa-host-path'||!JSON.stringify(d.messages).includes('QA_HOST_PATH')){unexpected=true;res.writeHead(400).end();return;}res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});for(const [delta,finish_reason] of [[{role:'assistant',content:'QA_HOST_PATH_OK'},null],[{},'stop']])res.write('data: '+JSON.stringify({id:'qa-host-path',object:'chat.completion.chunk',created:1,model:d.model,choices:[{index:0,delta,finish_reason}],usage:{prompt_tokens:10,completion_tokens:4,total_tokens:14}})+'\n\n');res.end('data: [DONE]\n\n');}catch{unexpected=true;res.destroy();}});
 await new Promise<void>((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r);});
 try{
  const address=server.address();if(!address||typeof address==='string')throw Error('Synthetic QA listener unavailable');
  const result=await new Promise<{code:number|null;signal:NodeJS.Signals|null}>(resolve=>{
   const child=spawn(node,[worker],{cwd:path.dirname(worker),env,stdio:['pipe','pipe','pipe'],windowsHide:true,shell:false});const lines=readline.createInterface({input:child.stdout});
   child.stderr.on('data',(b:Buffer)=>{stderrBytes=Math.min(1048576,stderrBytes+b.length);if(stderrPrefix.length<8192)stderrPrefix=Buffer.concat([stderrPrefix,b.subarray(0,8192-stderrPrefix.length)]);});
   child.on('error',(e:NodeJS.ErrnoException)=>{spawnError=/^[A-Z0-9_]{1,40}$/.test(e.code??'')?e.code!: 'UNKNOWN';});
   child.stdin.on('error',()=>{stdinError=true;});
   const timer=setTimeout(()=>{deadline=true;child.kill();},20000);
   lines.on('line',line=>{try{if(line.length>65536)throw Error('Bound exceeded');const m=JSON.parse(line);if(m.type==='ready')ready=true;else if(m.type==='done'){done=m.ok===true&&m.summary==='QA_HOST_PATH_OK';child.stdin.end();}else if(m.type==='event'&&['agent_start','agent_end','turn_start','turn_end'].includes(m.event)){/* expected lifecycle, no content */}else if(m.type!=='delta'){malformed=true;child.kill();}}catch{malformed=true;child.kill();}});
   child.on('close',(code,signal)=>{clearTimeout(timer);lines.close();resolve({code,signal});});
   child.stdin.write(JSON.stringify({type:'run',scope:{root:profile,id},config:{providerKey:'qa-host-path',model:'qa-host-path',revision:1,bindingVersion:0,protocol:'openai-chat',baseUrl:`http://127.0.0.1:${address.port}/v1`,apiKey:'synthetic-qa-host-path',authKind:'api-key',imageCapability:'unknown'},tools:[],skills:[],systemPrompt:'Synthetic QA only.',prompt:'QA_HOST_PATH'})+'\n');
  });
  try{const dir=path.join(profile,id),binding=JSON.parse(fs.readFileSync(path.join(dir,'session-binding.json'),'utf8'));if(binding.scopeId===id&&typeof binding.file==='string'&&/^[-a-zA-Z0-9_.:]+\.jsonl$/.test(binding.file)&&path.basename(binding.file)===binding.file){const st=fs.lstatSync(path.join(dir,'sessions',binding.file));archive=st.isFile()&&!st.isSymbolicLink()&&st.size>0&&!fs.existsSync(path.join(dir,'run-intent.json'));}}catch{/* Missing proof is diagnostic false. */}
  return {...result,unsignedExit:result.code===null?null:'0x'+(result.code>>>0).toString(16).padStart(8,'0'),spawnError,stdinError,stderrBytes,stderr:classifyHostProbeStderr(stderrPrefix,stderrBytes,knownFiles),environment:{systemRoot:!!env.SystemRoot,uppercaseSystemRoot:!!env.SYSTEMROOT,windir:!!env.WINDIR,appdata:!!env.APPDATA,pathBytes:Buffer.byteLength(env.PATH??''),tempChars:env.TEMP?.length??null,tmpChars:env.TMP?.length??null,tmpdirChars:env.TMPDIR?.length??null,privateHomeChars:privateHome.length,workerChars:worker.length},deadline,ready,done,requests,unexpected,malformed,archive,passed:result.code===0&&result.signal===null&&!spawnError&&!stdinError&&!deadline&&ready&&done&&requests===1&&!unexpected&&!malformed&&archive};
 }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
}
describe('Bounded installed inventory diagnostics are fail-closed',()=>{
 it('reports exact trusted mismatch and anonymously identifies unexpected names; no contents or paths leak',()=>{
  // Exercise the actual diagnostic parser even when the native offline
  // runtime gate is not enabled. Unknown error content must never escape.
  const known=new Set(['node_modules/@earendil-works/pi-coding-agent/dist/config.js','full-session-worker.mjs']);
  const error=Buffer.from("Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'SECRET_TEST_TOKEN' imported from D:/PrivateUser/secret.js\n at xyz (file:///D:/PrivateUser/node_modules/@earendil-works/pi-coding-agent/dist/config.js:12:1)\n at xyz (file:///D:/PrivateUser/full-session-worker.mjs:17:1)\n at xyz (node:internal/modules/esm/resolve:10:1)\n at xyz (file:///D:/PrivateUser/node_modules/unknown/SECRET_TEST_TOKEN.js:1:1)");
  const parsed=classifyHostProbeStderr(error,error.length+2,known);expect(parsed).toMatchObject({errorClass:'Error',errorCode:'ERR_MODULE_NOT_FOUND',message:'Cannot find package',stackModules:['config.js','full-session-worker.mjs','node:internal'],truncated:true});expect(JSON.stringify(parsed)).not.toContain('SECRET_TEST_TOKEN');expect(JSON.stringify(parsed)).not.toContain('PrivateUser');
  const importError=Buffer.from('TypeError [ERR_PACKAGE_IMPORT_NOT_DEFINED]: Package import specifier "#ansi-styles" is not defined imported from PRIVATE_TEST_PATH\ncode: \'ERR_PACKAGE_IMPORT_NOT_DEFINED\'');const importMissing=classifyHostProbeStderr(importError,importError.length,known);expect(importMissing).toMatchObject({errorClass:'TypeError',errorCode:'ERR_PACKAGE_IMPORT_NOT_DEFINED',message:'Package import specifier is not defined'});expect(JSON.stringify(importMissing)).not.toContain('PRIVATE_TEST_PATH');
  const unknown=classifyHostProbeStderr(Buffer.from('TypeError: SECRET_TEST_TOKEN private provider response\n at D:/Private/secret.js:1:1'),100,known);expect(unknown).toMatchObject({errorClass:'TypeError',message:'Unrecognized error; content withheld',stackModules:[]});expect(JSON.stringify(unknown)).not.toContain('SECRET_TEST_TOKEN');expect(classifyHostProbeStderr(Buffer.alloc(0),0,known)).toBeNull();
  const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'vt-inventory-diagnostic-'));const sha=(b:Buffer|string)=>createHash('sha256').update(b).digest('hex');
  const names=['package.json','package-lock.json','full-session-worker.mjs','THIRD_PARTY_NOTICES.txt'],body=Buffer.from('SYNTHETIC_LOCAL_CONTENT'),changed=Buffer.from('SYNTHETIC_LOCAL_TAMPER_');expect(body.length).toBe(changed.length);
  for(const n of names)fs.writeFileSync(path.join(root,n),body);
  const expected:RuntimeExpected={platform:process.platform,arch:process.arch,sdkVersion:'1.12.0',lockSha256:sha(body),files:names.map(n=>({path:n,size:body.length,sha256:sha(body)}))};let seen:FullPiInventoryDiagnostic[]=[];const check=(e=expected)=>{seen=[];return validateRuntimeInventory(root,e,d=>seen.push(d))};
  try{expect(check()).toBe(true);expect(seen).toEqual([]);const worker=path.join(root,'full-session-worker.mjs');
   fs.writeFileSync(worker,Buffer.concat([body,Buffer.from('x')]));expect(check()).toBe(false);expect(seen).toEqual([{code:'size-mismatch',pathIdentity:sha('full-session-worker.mjs'),expectedPath:'full-session-worker.mjs',expectedBytes:body.length,expectedSha256:sha(body),actualType:'file',actualBytes:body.length+1}]);expect(JSON.stringify(seen)).not.toContain('SYNTHETIC_LOCAL_CONTENT');
   fs.writeFileSync(worker,changed);expect(check()).toBe(false);expect(seen[0]).toMatchObject({code:'hash-mismatch',expectedPath:'full-session-worker.mjs',expectedSha256:sha(body),actualSha256:sha(changed)});expect(JSON.stringify(seen)).not.toContain('SYNTHETIC_LOCAL_TAMPER_');expect(validateRuntimeInventory(root,expected,()=>{throw Error('diagnostic observer failed')})).toBe(false);
   fs.writeFileSync(worker,body);const extra='UNEXPECTED_PRIVATE_FILENAME_TOKEN';fs.writeFileSync(path.join(root,extra),'DO_NOT_READ_UNEXPECTED_CONTENT');expect(check()).toBe(false);expect(seen[0]).toMatchObject({code:'unexpected-file',pathIdentity:sha(extra),actualType:'file'});expect(seen[0].actualSha256).toBeUndefined();expect(JSON.stringify(seen)).not.toContain(extra);expect(JSON.stringify(seen)).not.toContain(root);fs.unlinkSync(path.join(root,extra));
   fs.unlinkSync(worker);expect(check()).toBe(false);expect(seen[0]).toMatchObject({code:'missing-file',expectedPath:'full-session-worker.mjs'});fs.writeFileSync(worker,body);
   expect(check({...expected,lockSha256:'0'.repeat(64)})).toBe(false);expect(seen[0]).toMatchObject({code:'lock-mismatch',actualSha256:sha(body)});
   const link=path.join(root,'fixture-link');const target=path.join(root,'fixture-target');fs.mkdirSync(target);fs.symlinkSync(target,link,process.platform==='win32'?'junction':'dir');expect(check()).toBe(false);expect(seen[0]).toMatchObject({code:'link',actualType:'link'});expect(seen[0].expectedPath).toBeUndefined();fs.rmSync(link,{recursive:true,force:true});expect(fs.lstatSync(target).isDirectory()).toBe(true);fs.rmdirSync(target);expect(check()).toBe(true);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
 });
});
describe('Trusted runtime manager IPC and product gates',()=>{
 it('normal shipping policy stays blocked; trusted-only IPC cannot inject parameters',()=>{const f=hostFixture();try{const s=f.manager.status();expect(s.selected).toBe('minimal');expect(s.downloadAllowed).toBe(false);expect(s.activationAllowed).toBe(false);expect(()=>f.call('download')).toThrow(/unavailable/);expect(()=>f.routes.get('vectrail:full-pi-runtime-status')!({})).toThrow(/Untrusted/);expect(()=>f.call('status',{overridePolicy:true})).toThrow(/no external/);expect(f.approvals).toHaveLength(0);expect(f.downloads).toBe(0);expect(f.lease.inFlight).toBe(0);}finally{f.cleanup();}});
 it.skipIf(!actualBundle||!actualNode)('actual official full runtime from fixed offline tarballs, existing bundled Node/npm bootstrap, real SDK session health, writer admission, activation/reopen, explicit deactivation preserves history',async()=>{const f=hostFixture();try{
   // This host policy is injected only into isolated test; actual production
   // fullPiRuntimeReleasePolicy remains false and is tested above.
   f.setPermits(true);f.setApproved(false);f.call('offline');expect(f.lease.inFlight,JSON.stringify({phase:f.manager.status().phase,message:f.manager.status().message,npmDiagnostic:f.manager.status().npmDiagnostic})).toBe(1);await f.manager.wait();expect(f.manager.status().phase).toBe('cancelled');expect(f.lease.inFlight).toBe(0);expect(f.manager.status().selected).toBe('minimal');
   f.setApproved(true);f.call('offline');expect(f.lease.inFlight).toBe(1);expect(()=>f.lease.acquireExclusive(()=>({verified:true,reasons:[]}))).toThrow();await f.manager.wait();const s=f.manager.status();console.log('OFFICIAL_FULL_PI_INSTALL_EVIDENCE',JSON.stringify({phase:s.phase,npmDiagnostic:s.npmDiagnostic,inventoryDiagnostic:s.inventoryDiagnostic,done:s.done,total:s.total,message:s.message,selected:s.selected}));expect(s.phase).toBe('active');expect(s.selected).toBe('full-sdk');expect(s.candidateAvailable).toBe(true);expect(f.downloads).toBe(0);expect(f.lease.inFlight).toBe(0);const worker=f.manager.resolveWorker();expect(worker).toBeTruthy();expect(fs.existsSync(worker!)).toBe(true);expect(fs.readFileSync(path.join(f.sessions,'existing.jsonl'),'utf8')).toBe('existing fixture history');
   if(process.env.VECTRAIL_TEST_OFFICIAL_HOST_INTEGRATIONS==='1'){
    // Test-only bridge for complete official SDK production host tests. The
    // driver has copied their exact source and linked the actual target's
    // packaged Node bootstrap into this disposable checkout. No production
    // policy/renderer change; no copy of the complete SDK dependency tree.
    const fixedFfmpegBin=process.env.VECTRAIL_TEST_OFFICIAL_FFMPEG_BIN;if(!fixedFfmpegBin||!path.isAbsolute(fixedFfmpegBin))throw Error('Explicit trusted FFmpeg path is required');
    const native=path.resolve('native-agent-full');fs.mkdirSync(native);fs.copyFileSync(worker!,path.join(native,'full-session-worker.mjs'));fs.symlinkSync(path.join(path.dirname(worker!),'node_modules'),path.join(native,'node_modules'),process.platform==='win32'?'junction':'dir');
    const home=path.join(f.root,'host-qa-home');fs.mkdirSync(home);const env:NodeJS.ProcessEnv={VECTRAIL_TEST_BUNDLED_NODE:actualNode!,PATH:[path.dirname(actualNode!),fixedFfmpegBin].join(path.delimiter),HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,XDG_CONFIG_HOME:home,XDG_CACHE_HOME:home,TMPDIR:home,TMP:home,TEMP:home};if(process.platform==='win32'&&process.env.SystemRoot)env.SystemRoot=process.env.SystemRoot;
    // Record discriminating evidence before the full host suite. The
    // original suite remains the gate, even if either preflight fails.
    const junctionNode=path.resolve('resources/native-agent',process.platform==='win32'?'node.exe':'node'),copiedWorker=path.join(native,'full-session-worker.mjs');const shaFile=(f:string)=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    expect(shaFile(junctionNode)).toBe(shaFile(actualNode!));expect(shaFile(copiedWorker)).toBe(shaFile(worker!));
    const inventory=JSON.parse(gunzipSync(fs.readFileSync(path.resolve('resources/full-pi-plan/runtime-expected.json.gz'))).toString('utf8')) as RuntimeExpected;const knownFiles=new Set(inventory.files.map(r=>r.path));
    if(shortHostedRoot){
     const runtime=path.dirname(worker!),maxInventoryPathChars=Math.max(...inventory.files.map(r=>path.join(runtime,r.path).length)),budget={runtimeChars:runtime.length,workerChars:worker!.length,maxInventoryPathChars,chalkPackageChars:path.join(runtime,'node_modules/chalk/package.json').length,chalkEntryChars:path.join(runtime,'node_modules/chalk/source/index.js').length};
     console.log('FULL_HOST_PATH_BUDGET',JSON.stringify(budget));expect(knownFiles.has('node_modules/chalk/package.json')).toBe(true);expect(knownFiles.has('node_modules/chalk/source/index.js')).toBe(true);expect(maxInventoryPathChars).toBeLessThan(260);
     const imports=probePackageImportPath(actualNode!,f.root,env);console.log('FULL_HOST_PACKAGE_IMPORT_PATH_CONTROL',JSON.stringify(imports));expect(imports.short.passed).toBe(true);
    }
    const direct=await probeHostWorker(actualNode!,worker!,path.join(f.root,'direct-host-path-probe'),env,knownFiles);
    const copied=await probeHostWorker(junctionNode,copiedWorker,path.join(f.root,'junction-host-path-probe'),env,knownFiles);
    console.log('FULL_HOST_PATH_PREFLIGHT',JSON.stringify({direct,copied,disposition:direct.passed&&!copied.passed?'direct-only':direct.passed&&copied.passed?'both-pass':!direct.passed&&!copied.passed?'both-fail':'copied-only'}));
    const names=['v20-full-sdk-workbench-host.test.ts','v20-full-sdk-host-image-compaction.test.ts','v20-full-sdk-stop-proof.test.ts','v20-director-specialist-consultation.test.ts','v20-native-agent.test.ts','v20-full-only-admission.test.ts','v20-full-sdk-provider-recovery.test.ts'];for(const file of names)expect(fs.existsSync(path.resolve('tests',file))).toBe(true);
    const before=Date.now(),run=spawnSync(actualNode!,[path.resolve('node_modules/vitest/vitest.mjs'),'run',...names.map(file=>'tests/'+file),'--maxWorkers=1','--minWorkers=1','--reporter=verbose'],{cwd:process.cwd(),env,encoding:'utf8',timeout:180000,maxBuffer:16*1024*1024});const text=(run.stdout??'').replace(/\x1b\[[0-9;]*m/g,'');
    if(run.status!==0||/\b[1-9]\d*\s+(?:skipped|todo)\b/i.test(text)||!/Test Files\s+7 passed/.test(text)||!/Tests\s+15 passed/.test(text))throw Error('Actual Full-only host integrations did not all run/pass: '+(run.stderr??'').slice(-3000)+' '+text.slice(-8000));
    // The old tests keep their own assertions and Vitest-only worker injection;
    // no test skip/placeholder is accepted as a green result.
    console.log('ACTUAL_FULL_ONLY_HOST_INTEGRATIONS_PASS',Date.now()-before,text.slice(-10000));
    // Run all migrated real-model source regressions separately against the
    // same actually installed SDK and isolated host. No old minimal fixture,
    // skipped tests, or source-only passing fallback. Any genuine Full
    // runtime difference remains a failure needing review, not weakened asserts.
    const extendedNames=['v20-manual-handoff-durable-history.test.ts','v20-director-partial-stream.test.ts','v20-terminal-director-retry.test.ts','v20-native-provider-directory.test.ts','v20-director-partial-timeout.test.ts','workbenchPermissionGate.test.ts','specialistCollaboration.test.ts','supervisorWorkbench.test.ts','v20-director-inline-team.test.ts','v20-director-native-rebind.test.ts','v20-home-inventory.test.ts','v20-home-model-inventory.test.ts','v20-public-web-native-workbench.test.ts','v20-director-compaction.test.ts'];for(const n of [...extendedNames,'fullPiNativeQaFixture.ts'])expect(fs.existsSync(path.resolve('tests',n))).toBe(true);
    const extendedStart=Date.now(),extended=spawnSync(actualNode!,[path.resolve('node_modules/vitest/vitest.mjs'),'run',...extendedNames.map(n=>'tests/'+n),'--maxWorkers=1','--minWorkers=1','--reporter=verbose'],{cwd:process.cwd(),env,encoding:'utf8',timeout:720000,maxBuffer:16*1024*1024});const extendedText=(extended.stdout??'').replace(/\x1b\[[0-9;]*m/g,'');
    if(extended.status!==0||/\b[1-9]\d*\s+(?:skipped|todo)\b/i.test(extendedText)||!/Test Files\s+14 passed/.test(extendedText)||!/Tests\s+31 passed/.test(extendedText))throw Error('Actual migrated Full-only regression suites did not all run/pass: '+(extended.stderr??'').slice(-5000)+' '+extendedText.slice(-16000));
    console.log('ACTUAL_FULL_MIGRATED_REGRESSIONS_PASS',Date.now()-extendedStart,extendedText.slice(-16000));

   }
   if(process.env.VECTRAIL_TEST_OFFICIAL_DEEP==='1'){
    // Test-only: independently run the original full SDK fixture suite against
    // the *actual newly installed product worker*, not a system Pi CLI.
    const qa=path.join(f.root,'deep-qa'),actualRuntime=path.dirname(worker!);fs.mkdirSync(qa);
    for(const name of ['adapter-fixture.mjs','protocol-image-fixture.mjs','crash-intent-fixture.mjs','trusted-mcp-fixture.mjs','pi-mcp-combined-fixture.mjs','trusted-mcp-client.mjs'])fs.copyFileSync(path.resolve('tests/fixtures/full-pi-official-qa',name),path.join(qa,name));
    fs.copyFileSync(worker!,path.join(qa,'full-session-worker.mjs'));fs.symlinkSync(path.join(actualRuntime,'node_modules'),path.join(qa,'node_modules'),process.platform==='win32'?'junction':'dir');
    const tempHome=path.join(f.root,'qa-home');fs.mkdirSync(tempHome);const env:NodeJS.ProcessEnv={PATH:path.dirname(actualNode!),HOME:tempHome,USERPROFILE:tempHome,APPDATA:tempHome,XDG_CONFIG_HOME:tempHome,TMPDIR:tempHome,TMP:tempHome,TEMP:tempHome};if(process.platform==='win32'&&process.env.SystemRoot)env.SystemRoot=process.env.SystemRoot;
    for(const script of ['adapter-fixture.mjs','protocol-image-fixture.mjs','crash-intent-fixture.mjs','trusted-mcp-fixture.mjs','pi-mcp-combined-fixture.mjs']){const before=Date.now(),p=spawnSync(actualNode!,[script],{cwd:qa,env,encoding:'utf8',timeout:90000,maxBuffer:8*1024*1024});if(p.status!==0)throw Error('Deep installed SDK fixture failed: '+script+' '+(p.stderr||'').slice(0,500));console.log('DEEP_ACTUAL_RUNTIME_PASS',script,'ms',Date.now()-before,(p.stdout||'').trim().slice(-400));}
    // Prepare another official identical version to establish a REAL rollback
    // target. Explicit install permission each time; no model or network.
    const oldWorker=worker;f.call('offline');await f.manager.wait();const nextStatus=f.manager.status();console.log('OFFICIAL_FULL_PI_REINSTALL_EVIDENCE',JSON.stringify({phase:nextStatus.phase,npmDiagnostic:nextStatus.npmDiagnostic,inventoryDiagnostic:nextStatus.inventoryDiagnostic,done:nextStatus.done,total:nextStatus.total,message:nextStatus.message,selected:nextStatus.selected}));expect(nextStatus.phase).toBe('active');const next=f.manager.resolveWorker();expect(next).toBeTruthy();expect(next).not.toBe(oldWorker);await f.manager.rollback();expect(f.manager.resolveWorker()).toBe(oldWorker);console.log('REAL_OFFICIAL_RUNTIME_ROLLBACK_OK');
   }
   f.setIdle(false);await expect(f.manager.minimal()).rejects.toThrow();f.setIdle(true);await f.manager.minimal();expect(f.manager.status().selected).toBe('minimal');expect(f.manager.resolveWorker()).toBeUndefined();expect(fs.existsSync(worker!)).toBe(true);expect(fs.readFileSync(path.join(f.sessions,'existing.jsonl'),'utf8')).toBe('existing fixture history');expect(f.lease.inFlight).toBe(0);console.log('ACTUAL_OFFICIAL_OFFLINE_MANAGER_HEALTH_AND_ACTIVATION_OK',JSON.stringify({phase:s.phase,selected:s.selected,actualExternalModelCalls:0,writerAdmissionReleased:true,sessionFilesPreserved:true,nodeSource:'existing bundled Node'}));
  }finally{await f.manager.wait();f.cleanup();}},process.platform==='win32'?2400000:1500000);
});
