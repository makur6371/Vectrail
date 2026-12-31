import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import http from 'node:http';import {spawn} from 'node:child_process';import {createHash,randomUUID} from 'node:crypto';import {TrustedMcpClient,toolFingerprint} from './trusted-mcp-client.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-combined-pi-mcp-')),home=path.join(root,'home');fs.mkdirSync(home);
const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGP8KqnLQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYAEuYBa4e863oAAAAASUVORK5CYII=','base64'),sha=createHash('sha256').update(image).digest('hex');
const scope={homeId:'home-combined',workspaceId:'project-combined',revision:'revision-1'},approvedPrompt='Synthetic red banner, fixture only';
const descriptor={name:'generate_image',description:'Synthetic image generation fixture',inputSchema:{type:'object',properties:{prompt:{type:'string'}},required:['prompt'],additionalProperties:false}};
let mcpRequests=0,modelRequests=0,receipt,actualOutput,summary;
const mcp=http.createServer(async(req,res)=>{
 let txt='';for await(const c of req)txt+=c;
 if(req.method==='DELETE'){res.writeHead(200).end();return;}
 const q=JSON.parse(txt);if(q.method.startsWith('notifications/')){res.writeHead(202).end();return;}
 const send=result=>{res.writeHead(200,{'Content-Type':'application/json','Mcp-Session-Id':'fixture'});res.end(JSON.stringify({jsonrpc:'2.0',id:q.id,result}));};
 if(q.method==='initialize')return send({protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}});
 if(q.method==='tools/list')return send({tools:[descriptor]});
 if(q.method==='tools/call'){mcpRequests++;assert.equal(q.params.name,descriptor.name);assert.equal(q.params.arguments.prompt,approvedPrompt);return send({content:[{type:'image',mimeType:'image/png',data:image.toString('base64')}],structuredContent:{operationId:randomUUID(),mimeType:'image/png',bytes:image.length,sha256:sha}});}
 res.writeHead(400).end();
});
const model=http.createServer(async(req,res)=>{
 let txt='';for await(const c of req)txt+=c;const q=JSON.parse(txt);modelRequests++;res.writeHead(200,{'Content-Type':'text/event-stream'});
 const data=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:'fixture',choices:[{index:0,delta,finish_reason}]})+'\n\n');
 if(modelRequests===1){assert.deepEqual(q.tools.map(t=>t.function.name),['mcp__fixture__generate_image']);data({role:'assistant',tool_calls:[{index:0,id:'mock-call',type:'function',function:{name:'mcp__fixture__generate_image',arguments:JSON.stringify({prompt:approvedPrompt})}}]});data({},'tool_calls');}
 else {
   assert.ok(receipt?.stagedArtifactId);const raw=JSON.stringify(q.messages);assert.ok(raw.includes(receipt.stagedArtifactId)&&raw.includes(sha));
   // Deliberately false model prose. Host receipt still says only staged.
   data({role:'assistant',content:'Video project was fully imported (false fixture prose).'});data({},'stop');
 }
 res.end('data: [DONE]\n\n');
});
await Promise.all([mcp,model].map(s=>new Promise(r=>s.listen(0,'127.0.0.1',r))));
const stage=path.join(root,'stage'),client=new TrustedMcpClient({serverId:'fixture',endpoint:'http://127.0.0.1:'+mcp.address().port+'/mcp',enabled:true,userConfirmed:true,tools:[{name:'generate_image',fingerprint:toolFingerprint(descriptor),kind:'synthetic-image'}]},scope,()=>scope,stage);
try{
 assert.equal((await client.connect()).length,1);
 const grant=client.authorize('generate_image',{prompt:approvedPrompt},{confirmed:true});
 const p={type:'run',scope:{root:path.join(root,'profile'),id:'combined'},config:{providerKey:'fixture-a',model:'fixture',revision:1,bindingVersion:0,protocol:'openai-chat',baseUrl:'http://127.0.0.1:'+model.address().port+'/v1',authKind:'api-key',apiKey:'fake-local-test',imageCapability:'unknown'},tools:[{...descriptor,name:'mcp__fixture__generate_image',title:'Approved synthetic generation'}],systemPrompt:'Use only the exact user-approved host tool. A stage receipt is not an import.',prompt:'Generate the approved synthetic banner.'};
 const child=spawn(process.execPath,[path.resolve('full-session-worker.mjs')],{cwd:process.cwd(),env:{PATH:process.env.PATH,HOME:home,PI_CODING_AGENT_DIR:home,XDG_CONFIG_HOME:home,XDG_CACHE_HOME:home},stdio:['pipe','pipe','pipe']});
 let pending='',err='';child.stderr.on('data',b=>err+=b);
 child.stdout.on('data',b=>{pending+=b;let i;while((i=pending.indexOf('\n'))>=0){const line=pending.slice(0,i);pending=pending.slice(i+1);if(!line)continue;const e=JSON.parse(line);
  if(e.type==='tool')void(async()=>{try{assert.equal(e.name,'mcp__fixture__generate_image');assert.deepEqual(e.args,{prompt:approvedPrompt});receipt=await client.call('generate_image',e.args,grant);child.stdin.write(JSON.stringify({type:'result',id:e.id,ok:true,text:JSON.stringify(receipt)})+'\n');}catch{child.stdin.write(JSON.stringify({type:'result',id:e.id,ok:false,text:'Host denied'})+'\n');}})();
  else if(e.type==='done'){summary=e;child.stdin.end();}
 }});
 child.stdin.write(JSON.stringify(p)+'\n');const timer=setTimeout(()=>child.kill('SIGKILL'),20000);await new Promise(r=>child.on('close',r));clearTimeout(timer);
 assert.ok(summary,err);assert.equal(summary.ok,true,JSON.stringify(summary));assert.equal(modelRequests,2);assert.equal(mcpRequests,1);assert.equal(receipt.state,'staged');assert.deepEqual(receipt.importedAssetIds,[]);
 actualOutput=fs.readFileSync(path.join(stage,receipt.stagedArtifactId+'.png'));assert.deepEqual(actualOutput,image);
 console.log(JSON.stringify({fullPiToHostToRealMcp:true,modelRequests,mcpRequests,stageVerified:true,receiptState:receipt.state,unknownImportClaimIgnored:true,importedAssetIds:receipt.importedAssetIds,paidCalls:0}));
}finally{await client.close();for(const s of [mcp,model]){s.closeAllConnections();await new Promise(r=>s.close(r));}fs.rmSync(root,{recursive:true,force:true});}
