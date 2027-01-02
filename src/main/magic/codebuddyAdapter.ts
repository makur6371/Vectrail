import {externalExecutableIdentity} from './externalAgentBinding';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn,execFile, type ChildProcess} from 'node:child_process';
import {StringDecoder} from 'node:string_decoder';
import {promisify} from 'node:util';
import {resolveRuntimeBinary,resolveAgentExecutable} from './agentResolver';
import {getMcpStdioTarget} from './agentConnect';
import {getDurableDataDir} from '../engine/ffmpeg';
import {hasScopedMcpCapability,SCOPED_MCP_UNAVAILABLE} from './scopedMcp';
import type {AdapterTurnRequest,AdapterTurnResult} from './cliAdapters';
import type {AgentProviderStatus,AgentModelOption} from '../../shared/agentTypes';

const docs='https://www.codebuddy.cn/docs/cli/installation';
const cliHelpDocs='https://www.codebuddy.cn/docs/cli/quickstart';
const PACKAGE='@tencent-ai/codebuddy-code';
const RPC_LIMIT=4*1024*1024;
const idSafe=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_.:-]{1,200}$/.test(v);
const toolSafe=(v:unknown):v is string=>typeof v==='string'&&/^mcp__vectrail__[a-zA-Z0-9_]{1,100}$/.test(v);
const obj=(v:unknown)=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const trim=(v:unknown,max=120)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,max):'';
const exec=promisify(execFile);
type Launch={bin:string;args:string[]};
type McpServer={name:string;command:string;args:string[];env:{name:string;value:string}[]};
export type CodeBuddyTurnScope={role:'supervisor'|'director'|'specialist';workspaceId?:string;revision?:string;logicalSessionId:string;attempt:number;allowedTools:readonly string[];deadline:number;issuedCapability?:string};
/** Only app-owned directory; do not use/copy arbitrary vendor settings or
 * credentials. Official CodeBuddy browser login is performed in this profile. */
function safeDirectory(parent:string,child:string):string {
 const base=fs.realpathSync(parent),candidate=path.join(base,child);
 fs.mkdirSync(candidate,{recursive:false,mode:0o700});
 const st=fs.lstatSync(candidate);
 if(!st.isDirectory()||st.isSymbolicLink()||fs.realpathSync(candidate)!==candidate)throw Error('CodeBuddy managed directory is unsafe.');
 return candidate;
}
function ownedDirectory(parent:string,child:string):string{
 const base=fs.realpathSync(parent),dir=path.join(base,child);
 try{return safeDirectory(base,child);}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}
 const st=fs.lstatSync(dir);
 if(!st.isDirectory()||st.isSymbolicLink()||fs.realpathSync(dir)!==dir)throw Error('CodeBuddy managed directory is unsafe.');
 return dir;
}
export function codeBuddyManagedRoot():string{
 const root=getDurableDataDir('ExternalCodeBuddy');
 const st=fs.lstatSync(root);
 if(!st.isDirectory()||st.isSymbolicLink())throw Error('CodeBuddy managed directory is unsafe.');
 return fs.realpathSync(root);
}
export function codeBuddyManagedEnvironment(root=codeBuddyManagedRoot()):NodeJS.ProcessEnv{
 const env:NodeJS.ProcessEnv={};
 // Official login credentials are vendor-owned inside the dedicated config
 // directory; never import tokens, hooks, injected Node flags or API keys.
 for(const key of ['PATH','Path','SystemRoot','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','LANG','LC_ALL','XDG_RUNTIME_DIR','HTTPS_PROXY','HTTP_PROXY','NO_PROXY']){
   if(process.env[key]!==undefined)env[key]=process.env[key];
 }
 for(const [key,leaf] of Object.entries({HOME:'home',USERPROFILE:'home',APPDATA:'appdata',LOCALAPPDATA:'localappdata',XDG_CONFIG_HOME:'xdg-config',XDG_DATA_HOME:'xdg-data',XDG_CACHE_HOME:'xdg-cache'}))env[key]=ownedDirectory(root,leaf);
 env.CODEBUDDY_CONFIG_DIR=ownedDirectory(root,'config');
 env.DISABLE_AUTOUPDATER='1';env.CODEBUDDY_CODE_DISABLE_BACKGROUND_TASKS='1';env.CODEBUDDY_DISABLE_TELEMETRY='1';
 return env;
}

export function codeBuddyLaunch(executable:string,platform=process.platform):Launch{
 if(!path.isAbsolute(executable))throw Error('CodeBuddy executable must be an absolute path.');
 const real=fs.realpathSync(executable),name=path.basename(real).toLowerCase();
 const npmRoot=path.join(path.dirname(executable),'node_modules',PACKAGE);
 const script=path.join(npmRoot,'bin','codebuddy');
 if(platform==='win32'&&/\.(cmd|bat|ps1)$/i.test(name)){
  // Official npm layout only; do not execute arbitrary command shims.
  const manifest=JSON.parse(fs.readFileSync(path.join(npmRoot,'package.json'),'utf8'));
  if(manifest.name!==PACKAGE||manifest.bin?.codebuddy!=='bin/codebuddy'||!fs.statSync(script).isFile())throw Error('Unrecognized CodeBuddy npm launcher.');
  const node=resolveAgentExecutable({cmd:'node',extraDirs:[path.dirname(executable)]});
  if(!node||!/\.exe$/i.test(node.path))throw Error('CodeBuddy npm installation requires the official Node executable.');
  return {bin:fs.realpathSync(node.path),args:[fs.realpathSync(script)]};
 }
 if(platform==='win32'&&!name.endsWith('.exe'))throw Error('Unsupported CodeBuddy CLI entry.');
 return {bin:real,args:[]};
}
function safeArgs(mcp:readonly McpServer[],probe:boolean,model?:string){
 const cfg=Object.fromEntries(mcp.map(x=>[x.name,{command:x.command,args:x.args,env:Object.fromEntries(x.env.map(e=>[e.name,e.value]))}]));
 return ['--acp','--acp-transport','stdio','--tools','','--strict-mcp-config','--setting-sources','',
   '--permission-mode','default','--max-turns','12',
   '--settings',JSON.stringify({disableAllHooks:true,daemonAutoConnectChannels:false,permissions:{disableBypassPermissionsMode:'disable',allow:[],deny:[],ask:[],additionalDirectories:[]}}),
   '--mcp-config',JSON.stringify({mcpServers:cfg}),...(probe?['--no-session-persistence']:[]),...(model?['--model',model]:[])];
}
export const codeBuddySafeArgs=safeArgs;
const initializeParams={protocolVersion:1,clientCapabilities:{},clientInfo:{name:'Vectrail',version:'2.0.0'}};
type RpcMessage={jsonrpc?:unknown;id?:unknown;method?:unknown;params?:unknown;result?:unknown;error?:unknown};
class AcpError extends Error{constructor(readonly category:string){super(category);}}
export class CodeBuddyAcp {
 private counter=0;private waiting=new Map<number,{resolve:(v:Record<string,unknown>)=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>}>();
 private decoder=new StringDecoder('utf8');private buffer='';private closed=false;private pendingPermissions=new Set<string|number>();
 constructor(private readonly child:ChildProcess,private readonly notify:(method:string,params:Record<string,unknown>)=>void,private readonly decide:(params:Record<string,unknown>)=>Promise<Record<string,unknown>>){
  child.stdout?.on('data',(chunk:Buffer)=>this.read(this.decoder.write(chunk)));
  // Never surface raw vendor stderr as it can contain user config/credentials.
  child.stderr?.resume();child.stdin?.on('error',()=>this.fail('CodeBuddy transport closed.'));
  child.on('error',()=>this.fail('CodeBuddy transport could not start.'));
  child.on('close',()=>this.fail('CodeBuddy transport ended without completing the request.'));
 }
 private send(x:Record<string,unknown>){if(!this.closed)this.child.stdin?.write(JSON.stringify({jsonrpc:'2.0',...x})+'\n');}
 private fail(message:string){this.closed=true;for(const x of this.waiting.values()){clearTimeout(x.timer);x.reject(Error(message));}this.waiting.clear();}
 private read(chunk:string){
  if(this.closed)return;this.buffer+=chunk;
  if(Buffer.byteLength(this.buffer)>RPC_LIMIT){this.fail('CodeBuddy protocol frame exceeded the limit.');this.stop();return;}
  const lines=this.buffer.split(/\r?\n/);this.buffer=lines.pop()!;
  for(const line of lines){if(!line.trim())continue;
   let msg:RpcMessage;try{msg=JSON.parse(line);if(msg.jsonrpc!=='2.0')throw Error();}catch{this.fail('Invalid CodeBuddy ACP frame.');this.stop();return;}
   if(typeof msg.method==='string'){
    if(typeof msg.id==='number'||typeof msg.id==='string'){
     if(msg.method!=='session/request_permission'){this.send({id:msg.id,error:{code:-32601,message:'Operation not available in this Vectrail scope'}});continue;}
     const rid=msg.id;this.pendingPermissions.add(rid);
     void this.decide(obj(msg.params)).then(result=>{if(this.pendingPermissions.delete(rid))this.send({id:rid,result});},()=>{if(this.pendingPermissions.delete(rid))this.send({id:rid,result:{outcome:{outcome:'cancelled'}}});});
    }else {try{this.notify(msg.method,obj(msg.params));}catch{this.fail('CodeBuddy update rejected.');this.stop();return;}}
   }else if(typeof msg.id==='number'){
    const q=this.waiting.get(msg.id);if(!q)continue;this.waiting.delete(msg.id);clearTimeout(q.timer);
    if(msg.error){const e=obj(msg.error),data=obj(e.data);q.reject(new AcpError(e.code===-32000&&data.category==='auth'?'Authentication required':'CodeBuddy ACP request failed.'));}
    else if(msg.result&&typeof msg.result==='object')q.resolve(obj(msg.result));else q.reject(Error('Missing CodeBuddy response.'));
   }
  }
 }
 ask(method:string,params:Record<string,unknown>,timeout=15000):Promise<Record<string,unknown>>{
  if(this.closed)return Promise.reject(Error('CodeBuddy ACP is closed.'));
  const id=++this.counter;
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{this.waiting.delete(id);reject(Error('CodeBuddy ACP request timed out.'));},timeout);
   this.waiting.set(id,{resolve,reject,timer});this.send({id,method,params});
  });
 }
 cancel(sessionId?:string){
  for(const id of this.pendingPermissions)this.send({id,result:{outcome:{outcome:'cancelled'}}});
  this.pendingPermissions.clear();if(sessionId)this.send({method:'session/cancel',params:{sessionId}});
 }
 stop(){
  this.cancel();this.fail('CodeBuddy ACP stopped.');
  this.child.stdin?.end();
  const child=this.child;
  if(child.exitCode===null&&child.pid){
   try{if(process.platform!=='win32') process.kill(-child.pid,'SIGTERM');else child.kill();}catch{try{child.kill();}catch{}}
   const timer=setTimeout(()=>{if(child.exitCode===null){try{if(process.platform!=='win32')process.kill(-child.pid!,'SIGKILL');else child.kill();}catch{}}},2500);timer.unref();
  }
 }
}
export function codeBuddyModelOptions(setup:Record<string,unknown>):{models:AgentModelOption[];current?:string}{
 const list=obj(setup.models);const models=new Map<string,AgentModelOption>();let current=idSafe(list.currentModelId)?list.currentModelId:undefined;
 const add=(raw:unknown,idKey:string,nameKey:string)=>{const m=obj(raw),id=m[idKey];if(idSafe(id)&&!models.has(id)&&models.size<200)models.set(id,{id,displayName:trim(m[nameKey])||id,source:'discovered'});};
 if(Array.isArray(list.availableModels)) for(const m of list.availableModels)add(m,'modelId','name');
 if(Array.isArray(setup.configOptions))for(const raw of setup.configOptions){
  const c=obj(raw);if(c.id!=='model'&&c.category!=='model')continue;
  if(idSafe(c.currentValue))current=c.currentValue;
  if(Array.isArray(c.options))for(const o of c.options)add(o,'value','name');
 }
 if(current&&models.has(current))models.set(current,{...models.get(current)!,isDefault:true});
 return {models:[...models.values()],...(current&&models.has(current)?{current}:{})};
}
function acceptedMode(setup:Record<string,unknown>):boolean{
 const modes=obj(setup.modes);if(typeof modes.currentModeId==='string'&&!['default','dontAsk'].includes(modes.currentModeId))return false;
 // If exposed, require explicit normal/default permission; do not switch on
 // background team or PTC settings from an old external session.
 for(const raw of Array.isArray(setup.configOptions)?setup.configOptions:[]){
  const c=obj(raw);if(c.id==='multitask'&&c.currentValue!==false||c.id==='codeMode'&&c.currentValue!=='off')return false;
 }
 return true;
}
function mcpPermissionName(p:Record<string,unknown>){const t=obj(p.toolCall);return toolSafe(t.name)?t.name:undefined;}
export async function codeBuddyPermission(p:Record<string,unknown>,sessionId:string|undefined,scope:CodeBuddyTurnScope|undefined,req:AdapterTurnRequest):Promise<Record<string,unknown>>{
 const cancel={outcome:{outcome:'cancelled'}},name=mcpPermissionName(p);
 if(req.signal.aborted||!scope||Date.now()>=scope.deadline||p.sessionId!==sessionId||!name||!scope.allowedTools.some(t=>name===t||name==='mcp__vectrail__'+t))return cancel;
 const choices=Array.isArray(p.options)?p.options.map(obj):[];
 const once=choices.filter(o=>o.kind==='allow_once'&&idSafe(o.optionId));
 if(once.length!==1)return cancel;
 const decision=await req.callbacks.requestApproval({requestId:crypto.randomUUID(),kind:'permission',title:'确认本次 CodeBuddy 剪辑工具',detail:name,status:'pending'});
 if(decision!=='approved'||req.signal.aborted||Date.now()>=scope.deadline)return cancel;
 return {outcome:{outcome:'selected',optionId:once[0].optionId}};
}
type ProbeEvidence={authKnown:boolean;loggedIn:boolean;models:AgentModelOption[];current?:string;mcpVerified:boolean;reason?:string};
// Minimal fakeable IO ports are intentionally constructor-only; renderer or
// model messages cannot select a binary, profile, MCP executable or scope.
export interface CodeBuddyPorts {
 resolve:()=>string|undefined;
 root:()=>string;
 launch:(path:string)=>Launch;
 short:(launch:Launch,args:string[],cwd:string,env:NodeJS.ProcessEnv)=>Promise<string>;
 connect:(launch:Launch,args:string[],cwd:string,env:NodeJS.ProcessEnv,notify:(m:string,p:Record<string,unknown>)=>void,decide:(p:Record<string,unknown>)=>Promise<Record<string,unknown>>)=>CodeBuddyAcp;
 verifyProbe:(launch:Launch,root:string,env:NodeJS.ProcessEnv)=>Promise<ProbeEvidence>;
 target:typeof getMcpStdioTarget;
 validateCapability:typeof hasScopedMcpCapability;
}
const cancelled={outcome:{outcome:'cancelled'}};
const portConnect:CodeBuddyPorts['connect']=(launch,args,cwd,env,notify,decide)=>new CodeBuddyAcp(spawn(launch.bin,[...launch.args,...args],{cwd,env,shell:false,windowsHide:true,detached:process.platform!=='win32',stdio:['pipe','pipe','pipe']}),notify,decide);
function buildProbeServer(root:string):{server:McpServer;verify:()=>boolean}{
 const dir=fs.mkdtempSync(path.join(root,'probe-')),marker=path.join(dir,'receipt.jsonl'),script=path.join(dir,'server.cjs');
 const source="const fs=require('node:fs'),rl=require('node:readline').createInterface({input:process.stdin});rl.on('line',l=>{let m;try{m=JSON.parse(l)}catch{return}if(m.method==='initialize'||m.method==='tools/list')fs.appendFileSync(process.argv[2],m.method+'\\n');if(m.id==null)return;const r=m.method==='initialize'?{protocolVersion:m.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'vectrail-readiness',version:'1.0.0'}}:m.method==='tools/list'?{tools:[]}:{};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:r})+'\\n')});";
 fs.writeFileSync(script,source,{flag:'wx',mode:0o600});
 return {server:{name:'vectrail_readiness_probe',command:process.execPath,args:[script,marker],env:[{name:'ELECTRON_RUN_AS_NODE',value:'1'}]},verify:()=>{try{const s=fs.readFileSync(marker,'utf8').split(/\r?\n/);return s.includes('initialize')&&s.includes('tools/list');}catch{return false;}}};
}
async function realProbe(launch:Launch,root:string,env:NodeJS.ProcessEnv):Promise<ProbeEvidence>{
 const cwd=ownedDirectory(root,'readiness'),probe=buildProbeServer(cwd);
 // One explicit stdio server, no project files, no prompt.
 const client=portConnect(launch,safeArgs([probe.server],true),cwd,env,()=>{},async()=>cancelled);
 try{
  const init=await client.ask('initialize',initializeParams);
  if(init.protocolVersion!==1||obj(init.agentCapabilities).loadSession!==true)throw Error('Unsupported CodeBuddy ACP protocol.');
  const setup=await client.ask('session/new',{cwd,mcpServers:[probe.server]});
  if(!idSafe(setup.sessionId)||!acceptedMode(setup))throw Error('Unsafe CodeBuddy session.');
  const models=codeBuddyModelOptions(setup);
  for(let i=0;i<10&&!probe.verify();i++)await new Promise(r=>setTimeout(r,100));
  return {authKnown:true,loggedIn:true,...models,mcpVerified:probe.verify(),reason:'Authenticated metadata; no model call.'};
 }catch(e){return {authKnown:e instanceof AcpError&&e.category==='Authentication required',loggedIn:false,models:[],mcpVerified:false,reason:e instanceof AcpError?e.category:'Safe ACP/MCP readiness could not be confirmed.'};}
 finally{client.stop();}
}
const defaultPorts:CodeBuddyPorts={
 resolve:()=>resolveRuntimeBinary('workbuddy'),root:codeBuddyManagedRoot,launch:codeBuddyLaunch,
 short:async(l,args,cwd,env)=>(await exec(l.bin,[...l.args,...args],{cwd,env,shell:false,windowsHide:true,timeout:10000,maxBuffer:512*1024})).stdout,
 connect:portConnect,verifyProbe:realProbe,target:getMcpStdioTarget,validateCapability:hasScopedMcpCapability
};
const baseStatus=():AgentProviderStatus=>({provider:'workbuddy',runtimeId:'workbuddy',installed:false,invocable:false,configured:false,loggedIn:false,models:[],authKnown:false,availability:'missing',discoveryStatus:'ready',checkedAt:Date.now(),protocol:'acp',turnSupported:false,docsUrl:docs,installHint:'Install CodeBuddy Code from the official CLI guide. Native installer is Beta; no bundled model runtime.'});
export class CodeBuddyAdapter {
 readonly id='workbuddy' as const;
 constructor(private readonly ports:CodeBuddyPorts=defaultPorts){}
 private verified?:{binary:string;version:string};
 async discoverStatus():Promise<AgentProviderStatus>{
  const status=baseStatus();this.verified=undefined;
  try{
   const binary=this.ports.resolve();if(!binary)return status;
   status.installed=true;status.binaryPath=binary;status.availability='installed';
   const root=this.ports.root(),cwd=ownedDirectory(root,'readiness'),env=codeBuddyManagedEnvironment(root),launch=this.ports.launch(binary);
   const version=(await this.ports.short(launch,['--version'],cwd,env)).trim(),help=await this.ports.short(launch,['--help'],cwd,env);
   if(version!=='2.193.0'||!/CodeBuddy Code/i.test(help)||!['--acp','--acp-transport','--tools','--strict-mcp-config','--setting-sources','--permission-mode','--max-turns','--no-session-persistence','--mcp-config'].every(a=>help.includes(a)))throw Error('CodeBuddy identity or required scoped options unavailable.');
   status.version=version;status.invocable=true;
   const evidence=await this.ports.verifyProbe(launch,root,env);
   status.authKnown=evidence.authKnown;status.loggedIn=evidence.loggedIn;status.authSummary=evidence.reason;status.models=evidence.models;status.currentModel=evidence.current;
   status.modelSource=evidence.models.length?'discovered':'none';status.configured=evidence.loggedIn&&evidence.models.length>0;
   if(evidence.loggedIn&&evidence.mcpVerified&&status.configured){
    status.availability='available';status.turnSupported=true;this.verified={binary,version};
   }else status.discoveryError=evidence.loggedIn?'Authenticated, but the scoped MCP handshake/model metadata has not been verified.':'Complete official browser login in the Vectrail-managed CodeBuddy profile, then retry discovery. '+cliHelpDocs;
   return status;
  }catch{status.discoveryStatus='error';status.discoveryError='CodeBuddy identity, safe settings, or MCP readiness unavailable. Use official installation/login help.';return status;}
 }
 async runTurn(req:AdapterTurnRequest & {scope?:CodeBuddyTurnScope}):Promise<AdapterTurnResult>{
  const failed=(summary:string):AdapterTurnResult=>({ok:false,summary,error:summary});
  if(!this.ports.validateCapability(req))return failed(SCOPED_MCP_UNAVAILABLE);
  const scope=req.scope;
  if(!scope||!['supervisor','director','specialist'].includes(scope.role)||scope.role!=='supervisor'&&(!idSafe(scope.workspaceId)||typeof scope.revision!=='string'||!scope.revision)||!idSafe(scope.logicalSessionId)||!Array.isArray(scope.allowedTools)||!scope.allowedTools.length||scope.allowedTools.some(t=>typeof t!=='string'||!(/^[a-zA-Z0-9_]{1,100}$/.test(t)||toolSafe(t)))||!Number.isFinite(scope.deadline)||scope.deadline<=Date.now()||!Number.isSafeInteger(scope.attempt)||scope.attempt<1)return failed('CodeBuddy requires a main-owned turn scope.');
  if(req.signal.aborted)return {ok:false,cancelled:true,summary:'Stopped.'};
  // Re-check identity and the exact account before each external turn.
  const status=await this.discoverStatus();if(!status.turnSupported||!this.verified)return failed('CodeBuddy authentication or scoped MCP readiness has not been verified.');
  const selectedModel=req.model??status.currentModel;
  const external=req.externalBinding;
  const launchNow=this.ports.launch(this.verified.binary);
  if(external&&(external.runtimeId!==this.id||external.version!==this.verified.version||external.providerModel!==selectedModel||external.resolvedLaunchTarget.binaryPath!==launchNow.bin||JSON.stringify(external.resolvedLaunchTarget.argsPrefix)!==JSON.stringify(launchNow.args)||await externalExecutableIdentity({binaryPath:launchNow.bin,argsPrefix:launchNow.args})!==external.executableIdentity))return failed('CodeBuddy executable or configuration binding changed.');
  if(!selectedModel||!status.models.some(m=>m.id===selectedModel))return failed('The selected CodeBuddy model is unavailable.');
  if(req.externalSessionId&&!idSafe(req.externalSessionId))return failed('Invalid CodeBuddy session identity.');
  const root=this.ports.root(),sessionKey=crypto.createHash('sha256').update(scope.role+'\0'+(scope.workspaceId??'')+'\0'+scope.logicalSessionId).digest('hex'),cwd=ownedDirectory(ownedDirectory(root,'sessions'),sessionKey),env=codeBuddyManagedEnvironment(root);
  const bindingFile=path.join(cwd,'session-binding.json');
  if(req.externalSessionId){
   try{const original=JSON.parse(fs.readFileSync(bindingFile,'utf8'));if(original.sessionId!==req.externalSessionId||original.logicalSessionId!==scope.logicalSessionId||original.role!==scope.role||original.workspaceId!==(scope.workspaceId??null)||original.model!==selectedModel||original.clean!==true||external&&original.bindingId!==external.bindingId)throw Error('Binding changed.');}
   catch{return failed('CodeBuddy session is not bound to this Vectrail scope. Start a fresh explicit session.');}
  }else if(fs.existsSync(bindingFile))return failed('An existing CodeBuddy session is bound to this scope; explicit recovery is required.');
  const target=req.mcpTargetOverride??this.ports.target();
  if(!path.isAbsolute(target.stdioCommand)||!req.mcpDraftCapabilityFile||!path.isAbsolute(req.mcpDraftCapabilityFile))return failed('Private MCP bridge executable or capability path is unavailable.');
  const mcp:McpServer={name:'vectrail',command:target.stdioCommand,args:target.stdioArgs,env:Object.entries({...target.stdioEnv,VECTRAIL_MCP_PORT:String(req.mcpPort),VECTRAIL_MCP_CLIENT:'CodeBuddy',VECTRAIL_MCP_DRAFT_CAPABILITY_FILE:req.mcpDraftCapabilityFile,...(process.env.VECTRAIL_CACHE_DIR?{VECTRAIL_CACHE_DIR:process.env.VECTRAIL_CACHE_DIR}:{})}).map(([name,value])=>({name,value}))};
  const launch=this.ports.launch(this.verified.binary);
  let sessionId:string|undefined,phase:'setup'|'prompt'|'done'='setup',summary='',abort=false,toolCalls=0;
  const client=this.ports.connect(launch,safeArgs([mcp],false,selectedModel),cwd,env,
    (m,p)=>{if(phase!=='prompt'||req.signal.aborted||m!=='session/update'||p.sessionId!==sessionId)return;const u=obj(p.update),c=obj(u.content);if(u.sessionUpdate==='tool_call'&&++toolCalls>48)throw Error('CodeBuddy tool-event budget exceeded.');if(u.sessionUpdate==='agent_message_chunk'&&c.type==='text'&&typeof c.text==='string'){
      if(summary.length+c.text.length>100000)throw Error('CodeBuddy output limit reached.');
      summary+=c.text;req.callbacks.onAssistantDelta(c.text);
    }},
    p=>phase==='prompt'?codeBuddyPermission(p,sessionId,scope,req):Promise.resolve(cancelled));
  const stop=()=>{abort=true;client.cancel(sessionId);client.stop();};
  req.signal.addEventListener('abort',stop,{once:true});const timer=setTimeout(stop,Math.max(1,Math.min(120000,scope.deadline-Date.now())));
  try{
   if(req.signal.aborted)throw Error('Stopped.');
   const init=await client.ask('initialize',initializeParams);
   if(init.protocolVersion!==1||obj(init.agentCapabilities).loadSession!==true)throw Error('CodeBuddy protocol mismatch.');
   const params={cwd,mcpServers:[mcp]};
   const setup=req.externalSessionId?await client.ask('session/load',{...params,sessionId:req.externalSessionId}):await client.ask('session/new',params);
   // Load response may omit ID; request ID is trusted existing logical binding.
   sessionId=req.externalSessionId??(idSafe(setup.sessionId)?setup.sessionId:undefined);
   if(!sessionId||setup.sessionId!==undefined&&setup.sessionId!==sessionId||!acceptedMode(setup))throw Error('CodeBuddy session binding could not be verified.');
   if(req.signal.aborted||Date.now()>=scope.deadline||!this.ports.validateCapability(req))throw Error('CodeBuddy scope expired.');
   const model=codeBuddyModelOptions(setup).current;
   if(model!==selectedModel)throw Error('CodeBuddy selected model could not be verified for this session.');
   const receipt={sessionId,logicalSessionId:scope.logicalSessionId,role:scope.role,workspaceId:scope.workspaceId??null,model:selectedModel,...(external?{bindingId:external.bindingId}:{})};
   if(external&&(!req.verifyScopedMcp||!await req.verifyScopedMcp(req.signal)))throw Error('CodeBuddy scoped vendor MCP failed.');
   fs.writeFileSync(bindingFile,JSON.stringify({...receipt,clean:false}),{flag:req.externalSessionId?'w':'wx',mode:0o600});
   if(model)req.callbacks.onResolvedModel?.(model);
   phase='prompt';const result=await client.ask('session/prompt',{sessionId,prompt:[{type:'text',text:req.prompt}]},Math.max(1,Math.min(120000,scope.deadline-Date.now())));
   phase='done';
   if(abort||req.signal.aborted||result.stopReason==='cancelled')return {ok:false,cancelled:true,summary:'Stopped.',externalSessionId:sessionId};
   if(result.stopReason!=='end_turn')return failed('CodeBuddy did not complete this turn: '+trim(result.stopReason,40));
   // A completed end_turn only; interrupted/failed receipts stay dirty.
   const temp=bindingFile+'.'+crypto.randomUUID()+'.tmp';
   fs.writeFileSync(temp,JSON.stringify({...receipt,clean:true}),{flag:'wx',mode:0o600});fs.renameSync(temp,bindingFile);
   req.callbacks.onExternalSessionId(sessionId);
   return {ok:true,summary,externalSessionId:sessionId,resolvedModel:model};
  }catch{if(abort||req.signal.aborted)return {ok:false,cancelled:true,summary:'Stopped.',externalSessionId:sessionId};return failed('CodeBuddy ACP failed or the exact session could not be restored. No automatic retry or model switch.');}
  finally{phase='done';clearTimeout(timer);req.signal.removeEventListener('abort',stop);client.stop();}
 }
}
