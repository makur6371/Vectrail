/** P0 host-owned MCP client. Loopback-only proof of actual pinned Pi McpClient
 * over Streamable HTTP. Not general external tool permission, not auto config.
 * Production public HTTPS transport still needs the host's DNS pinning and
 * credential vault; never pass through SDK's default MCP extension. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {resizeImage} from '@earendil-works/pi-coding-agent';
import {McpClient,StreamableHttpTransport} from '@earendil-works/pi-mcp';
const hash=value=>createHash('sha256').update(value).digest('hex');
const sameScope=(a,b)=>!!a&&!!b&&a.homeId===b.homeId&&a.workspaceId===b.workspaceId&&a.revision===b.revision;
const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
export const toolFingerprint=tool=>hash(JSON.stringify(stable({name:tool.name,inputSchema:tool.inputSchema,description:tool.description??''})));
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(x);
function exactEndpoint(raw){
 const u=new URL(raw),literal=/^http:\/\/(127\.0\.0\.1|localhost)(?::[0-9]+)?\//.exec(raw)?.[1];
 if(!literal||u.hostname!==literal||u.protocol!=='http:'||u.username||u.password||u.search||u.hash||!u.port||u.pathname!=='/mcp')throw Error('P0 only permits a manually confirmed literal loopback endpoint.');
 return u.href;
}
/** One instance per explicit active project scope. All effects are single
 * approved calls, with no implicit fallback/retry/default extension. */
export class TrustedMcpClient {
 #config;#scope;#current;#stage;#client;#transport;#list=[];#used=new Set();#grants=new Map();#calls=0;#pages=0;#active=false;
 constructor(config,scope,current,stage){
  if(!config?.enabled||!config.userConfirmed||!validId(config.serverId)||!Array.isArray(config.tools)||!config.tools.length||config.tools.length>20||!validId(scope.homeId)||!validId(scope.workspaceId)||!scope.revision)throw Error('Explicit MCP server configuration and workspace required.');
  this.#config=structuredClone(config);this.#config.endpoint=exactEndpoint(config.endpoint);this.#scope=Object.freeze({...scope});this.#current=current;this.#stage=path.resolve(stage);
  if(!sameScope(this.#current(),this.#scope))throw Error('Workspace scope stale.');
  fs.mkdirSync(this.#stage,{recursive:true,mode:0o700});if(fs.realpathSync(this.#stage)!==this.#stage||!fs.lstatSync(this.#stage).isDirectory())throw Error('Unsafe staging directory.');
 }
 #guard(){if(!sameScope(this.#current(),this.#scope))throw Error('Workspace changed before/after MCP operation.');}
 async connect(){
  this.#guard();if(this.#client)throw Error('Already connected.');
  const endpoint=this.#config.endpoint,config=this.#config;
  // Custom fetch never follows a redirect or changes endpoint/read cookies.
  // Bounded HTTP request method/JSON-RPC allowlist, no stateless retry/resend.
  const scopedFetch=async(input,init)=>{
   const req=new Request(input,init);
   if(req.url!==endpoint||!['POST','DELETE'].includes(req.method))throw Error('MCP request escaped configured endpoint.');
   if(req.method==='POST'){
    const raw=await req.clone().text();if(raw.length>65536)throw Error('MCP request too large.');
    const rpc=JSON.parse(raw);
    if(!['initialize','notifications/initialized','tools/list','tools/call','notifications/cancelled'].includes(rpc.method))throw Error('Unsupported MCP request method.');
    if(rpc.method==='tools/list'&&++this.#pages>3)throw Error('Tool listing pagination budget exceeded.');
    if(rpc.method==='tools/call'){
      this.#guard();
      if(!this.#active||++this.#calls>1||!config.tools.some(t=>t.name===rpc.params?.name))throw Error('Unapproved or repeated tool call refused.');
    }
   }
   const h=new Headers(req.headers);for(const n of ['cookie','authorization','proxy-authorization','x-api-key'])h.delete(n);
   const options={method:req.method,headers:h,redirect:'error',credentials:'omit',signal:req.signal};
   if(req.method==='POST'){options.body=req.body;options.duplex='half';}
   return fetch(new Request(endpoint,options));
  };
  this.#transport=new StreamableHttpTransport({url:endpoint,fetch:scopedFetch,openGetStream:false,maxMessageBytes:4*1024*1024,reconnect:{maxRetries:0}});
  this.#client=new McpClient({name:'Vectrail trusted fixture',version:'0.1.0',capabilities:{},roots:[],protocolVersion:'2025-11-25',connectTimeoutMs:2000,requestTimeoutMs:1500});
  const connected=await this.#client.connect(this.#transport);
  if(connected.protocolVersion!=='2025-11-25')throw Error('Unsupported MCP negotiated protocol.');
  this.#list=(await this.#client.listTools()).filter(t=>config.tools.some(a=>a.name===t.name&&a.fingerprint===toolFingerprint(t)));
  this.#guard();return this.#list.map(t=>({name:t.name,fingerprint:toolFingerprint(t)}));
 }
 /** Host user approval is separate from the model proposal. It pins exact
  * server, tool, args digest, workspace/revision, and expiry. */
 authorize(tool,args,{confirmed,now=Date.now(),ttlMs=10000}={}){
  this.#guard();if(!confirmed||!this.#list.some(t=>t.name===tool))throw Error('Tool unavailable or not explicitly approved.');
  const approved=this.#config.tools.find(t=>t.name===tool);
  // P0 only supports a configured approved bounded prompt field. The remote
  // schema is informational; host owns the actual argument policy.
  if(!args||typeof args.prompt!=='string'||!args.prompt.trim()||args.prompt.length>1000||Object.keys(args).length!==1||approved.kind!=='synthetic-image')throw Error('Invalid tool arguments or capability.');
  const grant=Object.freeze({id:randomUUID(),serverId:this.#config.serverId,tool,argsHash:hash(JSON.stringify(stable(args))),scope:this.#scope,expires:now+Math.min(10000,ttlMs)});this.#grants.set(grant.id,grant);return grant;
 }
 async call(tool,args,grant,{signal,timeoutMs=1500,now=Date.now()}={}){
  this.#guard();
  if(!grant||this.#grants.get(grant.id)!==grant||this.#used.has(grant.id)||grant.expires<=now||grant.serverId!==this.#config.serverId||grant.tool!==tool||!sameScope(grant.scope,this.#scope)||grant.argsHash!==hash(JSON.stringify(stable(args)))||!this.#list.some(t=>t.name===tool)||this.#active)throw Error('Missing, stale, or reused trusted MCP authorization.');
  if(signal?.aborted)throw Error('Cancelled before MCP call.');
  this.#used.add(grant.id);this.#grants.delete(grant.id);this.#active=true;this.#calls=0;
  const snapshot=structuredClone(args);let file,owned=false;
  try{
   const result=await this.#client.callTool(tool,snapshot,{signal,timeoutMs:Math.min(timeoutMs,1500)});
   this.#guard();if(signal?.aborted)throw Error('Cancelled; artifact not staged.');
   if(result.isError)throw Error('MCP server reported failure.');
   // Do not trust free-form success prose, arbitrary remote URLs, or reported
   // asset IDs. Require actual image bytes and matching structured receipt.
   const image=result.content?.find(x=>x.type==='image'),receipt=result.structuredContent;
   if(!image||image.mimeType!=='image/png'||typeof image.data!=='string'||image.data.length>2*1024*1024||!receipt||receipt.mimeType!=='image/png'||!validId(receipt.operationId))throw Error('MCP response has no verifiable generated image.');
   const bytes=Buffer.from(image.data,'base64');
   if(bytes.toString('base64')!==image.data||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||receipt.sha256!==hash(bytes)||receipt.bytes!==bytes.length||bytes.length<32)throw Error('MCP image receipt mismatch.');
   const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);
   if(!width||!height||width>4096||height>4096)throw Error('Unsupported image dimension.');
   if(!await resizeImage(bytes,'image/png'))throw Error('MCP image decoder rejected content.');
   if(fs.realpathSync(this.#stage)!==this.#stage||!fs.lstatSync(this.#stage).isDirectory())throw Error('Unsafe staging directory.');
   this.#guard();if(signal?.aborted)throw Error('Cancelled before stage.');
   const artifactId=randomUUID();file=path.join(this.#stage,artifactId+'.png');
   const fd=fs.openSync(file,'wx',0o600);owned=true;try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd)}finally{fs.closeSync(fd);}
   this.#guard();if(signal?.aborted)throw Error('Cancelled before staging receipt.');
   if(hash(fs.readFileSync(file))!==receipt.sha256)throw Error('Staged image verification failed.');
   // A staged artifact is not an imported timeline asset. The real app must
   // separately authorize and execute ProjectStore import + save + asset IDs.
   return {state:'staged',stagedArtifactId:artifactId,sha256:receipt.sha256,bytes:bytes.length,mimeType:'image/png',workspaceId:this.#scope.workspaceId,revision:this.#scope.revision,remoteOperationId:receipt.operationId,importedAssetIds:[]};
  }catch(e){if(file&&owned)try{if(fs.lstatSync(file).isFile()&&!fs.lstatSync(file).isSymbolicLink())fs.unlinkSync(file)}catch{}throw e;}finally{this.#active=false;}
 }
 async close(){await this.#client?.close();this.#client=undefined;}
}
