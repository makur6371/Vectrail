import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import http from 'node:http';import {spawn} from 'node:child_process';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-pi-crash-')),home=path.join(root,'home');fs.mkdirSync(home);
let requests=0,arrived;const server=http.createServer(async(req,res)=>{for await(const _ of req){}requests++;arrived?.();});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const dataDir=path.join(root,'profile'),message={type:'run',scope:{root:dataDir,id:'crash-fixture'},config:{providerKey:'fixture',model:'mock',revision:1,bindingVersion:0,protocol:'openai-chat',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',authKind:'api-key',apiKey:'fake-crash-only',imageCapability:'unknown'},tools:[],systemPrompt:'Synthetic crash test only',prompt:'Interrupt this synthetic task'};
function child(){return spawn(process.execPath,[path.resolve('full-session-worker.mjs')],{cwd:process.cwd(),env:{PATH:process.env.PATH,HOME:home,PI_CODING_AGENT_DIR:home,XDG_CONFIG_HOME:home,XDG_CACHE_HOME:home},stdio:['pipe','pipe','pipe']});}
try{
 const a=child();a.stderr.resume();a.stdout.resume();const got=new Promise(r=>arrived=r);a.stdin.write(JSON.stringify(message)+'\n');await Promise.race([got,new Promise((_,r)=>setTimeout(()=>r(Error('No loopback request')),15000))]);
 const marker=path.join(dataDir,'crash-fixture','run-intent.json'),original=fs.readFileSync(marker);assert.equal(requests,1);
 // Kill only this synthetic isolated worker to simulate abrupt host failure.
 const exited=new Promise(r=>a.on('close',r));a.kill('SIGKILL');await exited;
 const b=child();let out='',err='';b.stderr.on('data',c=>err+=c);b.stdout.on('data',c=>{out+=c;if(out.includes('"type":"done"'))b.stdin.end();});b.stdin.write(JSON.stringify(message)+'\n');const timer=setTimeout(()=>b.kill('SIGKILL'),15000);await new Promise(r=>b.on('close',r));clearTimeout(timer);
 const result=out.split('\n').filter(Boolean).map(l=>JSON.parse(l)).find(e=>e.type==='done');assert.ok(result,err);assert.equal(result.ok,false);assert.match(result.summary,/previous SDK turn may be interrupted/);assert.equal(requests,1);assert.deepEqual(fs.readFileSync(marker),original);
 console.log(JSON.stringify({abruptWorkerExit:true,retainedMarker:true,reopenRefused:true,requestsBeforeAfter:requests,automaticReplay:false}));
}finally{server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(root,{recursive:true,force:true});}
