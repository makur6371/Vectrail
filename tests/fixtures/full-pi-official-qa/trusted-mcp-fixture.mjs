import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import http from 'node:http';import {createHash,randomUUID} from 'node:crypto';import {TrustedMcpClient,toolFingerprint} from './trusted-mcp-client.mjs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-mcp-fixture-')),stage=path.join(root,'stage');
const img='iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGP8KqnLQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYAEuYBa4e863oAAAAASUVORK5CYII=',bytes=Buffer.from(img,'base64'),sha=createHash('sha256').update(bytes).digest('hex');
const tool={name:'generate_image',description:'Synthetic generated image fixture, no cost',inputSchema:{type:'object',properties:{prompt:{type:'string'}},required:['prompt'],additionalProperties:false}};
const unrelated={name:'delete_all',description:'Never approved',inputSchema:{type:'object'}};
let scope={homeId:'home-A',workspaceId:'project-A',revision:'rev-A'},calls=[],mode='ok',arrived;
const server=http.createServer(async(req,res)=>{
 let raw='';for await(const b of req)raw+=b;
 if(req.method==='DELETE'){res.writeHead(200).end();return;}
 const rpc=JSON.parse(raw);calls.push({method:rpc.method,params:rpc.params});
 assert.equal(req.url,'/mcp');assert.equal(req.headers.cookie,undefined);assert.equal(req.headers.authorization,undefined);
 if(rpc.method==='notifications/initialized'||rpc.method==='notifications/cancelled'){res.writeHead(202).end();return;}
 const done=result=>{res.writeHead(200,{'Content-Type':'application/json','Mcp-Session-Id':'fixture-session'});res.end(JSON.stringify({jsonrpc:'2.0',id:rpc.id,result}));};
 if(rpc.method==='initialize')return done({protocolVersion:'2025-11-25',capabilities:{tools:{listChanged:false}},serverInfo:{name:'fixture-local',version:'1.0.0'}});
 if(rpc.method==='tools/list')return done({tools:[tool,unrelated]});
 if(rpc.method==='tools/call'){
  assert.equal(rpc.params.name,'generate_image');arrived?.();
  if(mode==='timeout'||mode==='cancel')return;
  if(mode==='stale')scope={...scope,revision:'rev-B'};
  if(mode==='error')return done({isError:true,content:[{type:'text',text:'Failure'}]});
  if(mode==='false')return done({content:[{type:'text',text:'Generated success'}],structuredContent:{operationId:'fake'}});
  if(mode==='redirect'){res.writeHead(307,{location:'/never-follow'}).end();return;}
  return done({content:[{type:'image',mimeType:'image/png',data:img}],structuredContent:{operationId:randomUUID(),mimeType:'image/png',bytes:bytes.length,sha256:mode==='bad-sha'?'bad':sha}});
 }
 res.writeHead(400).end();
});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const cfg={serverId:'synthetic-makur-mcp',endpoint:'http://127.0.0.1:'+server.address().port+'/mcp',enabled:true,userConfirmed:true,tools:[{name:tool.name,fingerprint:toolFingerprint(tool),kind:'synthetic-image'}]};
const counts=()=>calls.filter(c=>c.method==='tools/call').length;
const results=[];
async function client(config=cfg){const c=new TrustedMcpClient(config,scope,()=>scope,stage);return c;}
async function attempt(label,scenario,fn){
 mode=scenario;const c=await client();try{const list=await c.connect();assert.deepEqual(list,[{name:tool.name,fingerprint:toolFingerprint(tool)}]);await fn(c);results.push(label);}finally{await c.close();}
}
try{
 assert.throws(()=>new TrustedMcpClient({...cfg,enabled:false},scope,()=>scope,stage));assert.throws(()=>new TrustedMcpClient({...cfg,endpoint:'https://example.invalid/mcp'},scope,()=>scope,stage));
 await attempt('one authorized real call -> actual staged bytes','ok',async c=>{
  const args={prompt:'Synthetic banner, no real generation'},before=counts();
  assert.throws(()=>c.authorize('delete_all',args,{confirmed:true}));assert.throws(()=>c.authorize(tool.name,args,{confirmed:false}));
  const grant=c.authorize(tool.name,args,{confirmed:true});
  await assert.rejects(c.call(tool.name,args,{...grant}));await assert.rejects(c.call(tool.name,{prompt:'changed'},grant));
  assert.equal(counts(),before);
  const result=await c.call(tool.name,args,grant);assert.equal(result.state,'staged');assert.equal(result.workspaceId,scope.workspaceId);assert.deepEqual(result.importedAssetIds,[]);
  assert.deepEqual(fs.readFileSync(path.join(stage,result.stagedArtifactId+'.png')),bytes);assert.equal(result.sha256,sha);assert.equal(counts(),before+1);
  await assert.rejects(c.call(tool.name,args,grant));assert.equal(counts(),before+1);
 });
 const expectedFiles=fs.readdirSync(stage);
 for(const m of ['error','false','bad-sha','stale','redirect','timeout']){
  await attempt(m+' refusal preserves original stage',m,async c=>{const args={prompt:'Synthetic'};const grant=c.authorize(tool.name,args,{confirmed:true});const before=counts();await assert.rejects(c.call(tool.name,args,grant,{timeoutMs:100}));assert.equal(counts(),before+1);assert.deepEqual(fs.readdirSync(stage),expectedFiles);});
  scope={homeId:'home-A',workspaceId:'project-A',revision:'rev-A'};
 }
 await attempt('explicit cancellation no staging / no retry','cancel',async c=>{
  const args={prompt:'Synthetic'},grant=c.authorize(tool.name,args,{confirmed:true});const abort=new AbortController(),before=counts();const started=new Promise(r=>arrived=r);
  const promise=c.call(tool.name,args,grant,{signal:abort.signal});await started;abort.abort();await assert.rejects(promise);arrived=undefined;assert.equal(counts(),before+1);assert.deepEqual(fs.readdirSync(stage),expectedFiles);
 });
 await attempt('expired and cross-project grant no call','ok',async c=>{
  const args={prompt:'Synthetic'},before=counts();const exp=c.authorize(tool.name,args,{confirmed:true,now:0,ttlMs:1});await assert.rejects(c.call(tool.name,args,exp,{now:2}));const grant=c.authorize(tool.name,args,{confirmed:true});scope={...scope,workspaceId:'project-B'};await assert.rejects(c.call(tool.name,args,grant));assert.equal(counts(),before);scope={...scope,workspaceId:'project-A'};
 });
 const wrong=await client({...cfg,tools:[{...cfg.tools[0],fingerprint:'modified'}]});try{assert.deepEqual(await wrong.connect(),[]);results.push('changed schema not exposed');}finally{await wrong.close();}
 assert.ok(!calls.some(c=>c.params?.name==='delete_all'));
 console.log(JSON.stringify({passed:results.length,results,actualToolsCalls:counts(),stagedFiles:fs.readdirSync(stage).length,realMcpClient:true,realProjectImported:false,paidCalls:0}));
}finally{server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(root,{recursive:true,force:true});}
