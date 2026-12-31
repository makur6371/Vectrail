import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import {spawn,spawnSync} from 'node:child_process';import {randomBytes} from 'node:crypto';import assert from 'node:assert/strict';import {fileURLToPath} from 'node:url';
const mac=process.platform==='darwin'&&process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.GITHUB_REF==='refs/heads/qa/v20-new-home-review-20261231';
const linux=process.platform==='linux'&&process.env.VECTRAIL_DOT_LINUX_QA==='1';assert(mac||linux,'Isolated QA only');
const root=fs.realpathSync(process.cwd()),run=fs.mkdtempSync(path.join(root,'qa-cache','probe-'));fs.chmodSync(run,0o700);
for(const p of ['home','home/Videos','home/config','home/cache','docs','data','electron-default'])fs.mkdirSync(path.join(run,p),{recursive:true});
const log=(event,detail={})=>{console.log(event,JSON.stringify(detail));fs.appendFileSync(path.join(run,'parent-events.ndjson'),JSON.stringify({event,time:Date.now(),...detail})+'\n');};
const delay=ms=>new Promise(r=>setTimeout(r,ms));const until=async(fn,ms=15000)=>{const end=Date.now()+ms;while(Date.now()<end){try{const x=fn();if(x)return x}catch{}await delay(100)}throw Error('bounded wait expired')};
const read=file=>JSON.parse(fs.readFileSync(path.join(run,file),'utf8'));
const token=randomBytes(32).toString('hex');const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!['home','userprofile','appdata','localappdata','vectrail_cache_dir','editroom_cache_dir','electron_run_as_node','vite_dev_server_url','vectrail_cdp_port'].includes(k.toLowerCase())));
Object.assign(env,{HOME:path.join(run,'home'),XDG_DATA_HOME:path.join(run,'data'),XDG_CONFIG_HOME:path.join(run,'home/config'),XDG_CACHE_HOME:path.join(run,'home/cache'),QA_PROBE_ROOT:run,QA_PROBE_TOKEN:token,VECTRAIL_SKIP_CLOSE_PROMPT:'1',VECTRAIL_DISABLE_A11Y:'1'});
const exe=path.join(root,mac?'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron':'node_modules/electron/dist/electron');const launcher=fileURLToPath(new URL('./qa-segmented-source-probe.cjs',import.meta.url));
const child=spawn(exe,[...(linux?['--ozone-platform=headless','--headless']:[]),'--user-data-dir='+path.join(run,'electron-default'),launcher],{env,stdio:['ignore','pipe','pipe']});
const out=fs.createWriteStream(path.join(run,'electron.log'));child.stdout.pipe(out,{end:false});child.stderr.pipe(out,{end:false});child.on('error',e=>log('spawn-error',{error:e.message}));child.on('exit',(code,signal)=>log('exit',{code,signal}));
log('started',{fixture:run,pid:child.pid});let seq=0;
async function mailbox(method,auth=token){const id=++seq,name='request-'+id+'.json';fs.writeFileSync(path.join(run,name+'.tmp'),JSON.stringify({seq:id,token:auth,method}),{flag:'wx',mode:0o600});fs.renameSync(path.join(run,name+'.tmp'),path.join(run,name));return await until(()=>read('reply-'+id+'.json'),6000);}
const httpRequest=(port,method,url,input,auth=token)=>new Promise((resolve,reject)=>{const body=input?Buffer.from(JSON.stringify(input)):null;const req=http.request({hostname:'127.0.0.1',port,path:url,method,agent:false,headers:{'x-vectrail-qa-token':auth,...(body?{'Content-Length':body.length}:{}),Connection:'close'}},res=>{let s='';res.on('data',b=>s+=b);res.on('end',()=>{try{resolve({code:res.statusCode,body:JSON.parse(s)})}catch(e){reject(e)}})});req.setTimeout(6000,()=>req.destroy(Error('HTTP timeout')));req.on('error',reject);req.end(body)});
async function measure(name,fn){const start=Date.now();try{const result=await fn();log(name,{ms:Date.now()-start,result});return result}catch(e){log(name,{ms:Date.now()-start,error:e.message});return null}}
try{
 const port=await until(()=>read('port.json').port);await until(()=>read('heartbeat.json').ready,60000);assert(read('heartbeat.json').pid===child.pid);
 const h=await measure('heartbeat-file',()=>read('heartbeat.json'));
 const wrong=(token[0]==='0'?'1':'0')+token.slice(1);
 let sampled=false;
 const captureStall=()=>{
   if(!mac||sampled||child.exitCode!==null||child.signalCode!==null||!Number.isSafeInteger(child.pid)||child.pid<2)return;
   sampled=true;
   const status=spawnSync('/bin/ps',['-p',String(child.pid),'-o','pid=,ppid=,state=,%cpu=,etime='],{encoding:'utf8',timeout:3000,maxBuffer:65536});
   if(status.status!==0||!new RegExp('^\\s*'+child.pid+'\\s').test(status.stdout||'')){log('owned-sample-skipped',{status:status.status});return;}
   fs.writeFileSync(path.join(run,'owned-main-status.txt'),status.stdout,{mode:0o600});
   const sample=spawnSync('/usr/bin/sample',[String(child.pid),'3','1','-file',path.join(run,'owned-main-sample.txt')],{encoding:'utf8',timeout:12000,maxBuffer:65536});
   log('owned-main-sample',{status:sample.status,error:sample.error?.code??null});
 };

 // Run HTTP and mailbox independently; never abort the latter when the former times out.
 const get=await measure('parent-http-get',()=>httpRequest(port,'GET','/ready'));
 const ping=await measure('mailbox-ping',()=>mailbox('heartbeat'));if(!get||!ping)captureStall();
 const post=await measure('parent-http-post-ping',()=>httpRequest(port,'POST','/probe',{method:'heartbeat'}));
 const exec=await measure('mailbox-execute',()=>mailbox('execute'));
 const dbg=await measure('mailbox-debugger',()=>mailbox('debugger'));
 const ev=await measure('parent-http-post-execute',()=>httpRequest(port,'POST','/probe',{method:'execute'}));
 const dp=await measure('parent-http-post-debugger',()=>httpRequest(port,'POST','/probe',{method:'debugger'}));
 const denied=await measure('wrong-http-token',()=>httpRequest(port,'GET','/ready',null,wrong));const rejected=await measure('wrong-mailbox-token',()=>mailbox('heartbeat',wrong));const blocked=await measure('non-whitelist-mailbox',()=>mailbox('arbitrary'));
 // Fixed product data root resolves via HOME on macOS and XDG_DATA_HOME
 // on Linux. Check the real current writer before normal close, then ensure
 // the exact previously observed admission directory naturally empties.
 const profile=mac?path.join(run,'home','Library','Application Support','Vectrail'):path.join(run,'data','Vectrail');
 const actual=path.join(profile,'.vectrail-writer-admission-v1');assert(fs.existsSync(actual),'Actual platform-specific synthetic writer root missing');
 assert(fs.realpathSync(actual).startsWith(fs.realpathSync(run)+path.sep),'Refuse profile outside owned fixture');
 const writers=fs.readdirSync(actual).filter(x=>x.startsWith('writer-'));assert.equal(writers.length,1);
 const writer=JSON.parse(fs.readFileSync(path.join(actual,writers[0]),'utf8'));assert.equal(writer.pid,child.pid);assert.equal(writer.kind,'desktop');
 log('actual-fixed-root-writer',{pid:writer.pid,kind:writer.kind});
 await measure('normal-close-request',()=>mailbox('close'));
 await until(()=>child.exitCode!==null||child.signalCode,30000);assert.equal(child.exitCode,0);
 assert(fs.existsSync(actual));assert(!fs.readdirSync(actual).some(x=>x.startsWith('writer-')||x==='exclusive.json'||x==='gate'));
 log('actual-writer-released',{pid:writer.pid,natural:true});
 assert.equal(denied?.code,403);assert.match(rejected?.error||'',/auth/);assert.match(blocked?.error||'',/refused/);
 assert(get?.body.ready&&post?.body.result.pid===child.pid&&ping?.result.pid===child.pid);
 assert(exec?.result.api&&exec?.result.root&&dbg?.result?.result?.value?.api&&dbg?.result?.result?.value?.root);
 assert(ev?.body.result.api&&dp?.body?.result?.result?.value?.api);
 assert(h.pid===child.pid);
 console.log('PASS segmented actual source renderer+preload transport, auth boundaries, normal shutdown and writer released');
}catch(e){console.error(e.stack);process.exitCode=1;if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');}
finally{await delay(500);out.end();}
