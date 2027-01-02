import { ChildProcess, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { AdapterTurnRequest, AdapterTurnResult } from './cliAdapters';
import type { AgentProviderStatus, AgentProviderId } from '../../shared/agentTypes';
import { getMcpStdioTarget } from './agentConnect';
import { hasScopedMcpCapability } from './scopedMcp';

export const QWEN_SUPPORTED_VERSION='0.36.1';
/** Exact upstream v0.36.1 tools/tool-names.ts. A new Qwen version needs a new
 * review of its tools and wire fixtures, not a permissive version fallback. */
export const QWEN_DENIED_NATIVE_TOOLS=Object.freeze('exec edit write_file read_file zoom_image grep_search glob run_shell_command todo_write save_memory manage_memory search_memory agent skill exit_plan_mode enter_plan_mode web_fetch web_search image_gen video_gen list_directory lsp ask_user_question ask_user_question_async wait_for_user_input cron_create cron_list cron_delete autofix_pr loop_wakeup create_sub_session list_sub_sessions wait_sub_sessions list_agents get_context_remaining task_stop task_create task_update task_list team_create team_delete team_plan_approval request_shutdown send_message structured_output monitor notebook_edit tool_call tool_search read_mcp_resource mcp_events subscribe_mcp_event advisor enter_worktree exit_worktree workflow artifact record_artifact record_source report_findings get_goal update_goal omni_downsample_image omni_downscale_video omni_downsample_audio omni_extract_keyframes omni_extract_audio omni_clip_video omni_convert_image omni_transcribe_audio omni_clip_image omni_clip_audio omni_caption_image omni_caption_audio omni_ocr_image omni_understand_video_segments omni_recall_media_memory propose_goal display_image prune_tool_result create_project'.split(' '));
export interface QwenLaunchTarget {
  binaryPath:string;
  argsPrefix:readonly string[];
  executableIdentity:string;
  version:string;
}
export interface QwenExternalBinding {
  runtimeId:string; executableIdentity:string; version:string; providerModel:string; configGeneration:string|number;
}
export type QwenTurnRequest=AdapterTurnRequest & {
  externalScopeId?:string;
  externalBinding?:QwenExternalBinding;
  roleAllowedTools?:readonly string[];
  scope?:{deadline?:number};
};
export interface QwenAdapterOptions {
  /** An app-owned directory, separately configured through native Qwen login. */
  profileRoot?:string;
  resolveLaunchTarget?:()=>Promise<QwenLaunchTarget|undefined>;
  /** Revalidate host-owned recipient/config/auth/model authorization before
   * each launch and permission request. No reading or returning secrets. */
  validateBinding?:(req:QwenTurnRequest)=>Promise<boolean>;
  /** Actual authenticated scoped MCP initialize and tools/list receipt; do
   * not use Qwen's bootstrap MCP status (false-negative for session injection). */
  verifyScopedMcp?:(req:QwenTurnRequest,signal:AbortSignal)=>Promise<boolean>;
  /** Optional dependency injection for an isolated offline test only. */
  testMcpTarget?:()=>{command:string;args:string[];env:Record<string,string>};
  /** Set only by synthetic fixtures. Never take env from user input/renderer. */
  testLoopbackCatalog?:string;
}
const digest=(s:string)=>crypto.createHash('sha256').update(s).digest('hex');
const recordDigest=(b:QwenExternalBinding)=>digest(JSON.stringify([b.runtimeId,b.executableIdentity,b.version,b.providerModel,b.configGeneration]));
function isOwnDir(p:string):boolean {try{return path.resolve(p)===fs.realpathSync(p)&&fs.lstatSync(p).isDirectory();}catch{return false;}}
function ownDir(p:string):string {
  fs.mkdirSync(p,{recursive:true,mode:0o700});
  if(!isOwnDir(p))throw Error('Qwen private directory is not canonical.');
  return p;
}
export function qwenLaunchArgs():string[] {
  return ['--acp','--safe-mode','--approval-mode','default','--advisor','off','--telemetry=false','--telemetry-log-prompts=false','--allowed-mcp-server-names','vectrail','--exclude-tools',...QWEN_DENIED_NATIVE_TOOLS];
}
export function qwenProfileEnvironment(root:string, source:NodeJS.ProcessEnv=process.env):NodeJS.ProcessEnv {
  const env:NodeJS.ProcessEnv={};
  for(const key of ['PATH','Path','SystemRoot','WINDIR','ComSpec','SYSTEMDRIVE','PATHEXT','LANG','LC_ALL','TZ'])if(source[key])env[key]=source[key];
  const home=path.join(root,'home'), runtime=path.join(root,'runtime'), temp=path.join(root,'tmp');
  return {...env,HOME:home,USERPROFILE:home,QWEN_HOME:home,QWEN_RUNTIME_DIR:runtime,TMPDIR:temp,TMP:temp,TEMP:temp,
    QWEN_DISABLE_AUTO_TITLE:'1',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null'};
}

export function qwenProfilePolicyReady(root:string):boolean {
  try{
    const p=path.join(root,'home','settings.json');
    if(fs.realpathSync(p)!==p||!fs.lstatSync(p).isFile()||fs.statSync(p).size>1_000_000)return false;
    const s=JSON.parse(fs.readFileSync(p,'utf8'));
    return s.ui?.enableFollowupSuggestions===false&&s.ui?.enableSpeculation===false&&s.ui?.enableCacheSharing===false&&
      (!s.modelFallbacks||Array.isArray(s.modelFallbacks)&&s.modelFallbacks.length===0)&&(!s.model?.fallbackModels||Array.isArray(s.model.fallbackModels)&&s.model.fallbackModels.length===0)&&
      (!s.model?.fastModel||s.model.fastModel==='')&&s.telemetry?.enabled===false&&s.telemetry?.logPrompts===false;
  }catch{return false;}
}
function verifiedTarget(target:QwenLaunchTarget):boolean {
  try{
    if(target.version!==QWEN_SUPPORTED_VERSION||!target.executableIdentity||!path.isAbsolute(target.binaryPath)||fs.realpathSync(target.binaryPath)!==target.binaryPath||!fs.statSync(target.binaryPath).isFile()) return false;
    if(/\.(cmd|bat|ps1)$/i.test(target.binaryPath))return false;
    // Standalone official archive: absolute bundled Node and cli-entry
    // beneath the same pinned installation. No shell or arbitrary argv prefix.
    if(target.argsPrefix.length!==1)return false;
    const entry=target.argsPrefix[0];
    if(!path.isAbsolute(entry)||fs.realpathSync(entry)!==entry||!fs.statSync(entry).isFile()||path.basename(entry)!=='cli-entry.js'||path.basename(path.dirname(entry))!=='lib')return false;
    const base=path.dirname(path.dirname(entry));
    const expected=path.join(base,'node',...(process.platform==='win32'?['node.exe']:['bin','node']));
    return path.resolve(expected)===target.binaryPath;
  }catch{return false;}
}
type Json=Record<string,any>;
/** Bounded newline JSON RPC; raw logs and provider details never leave this adapter. */
class AcpClient {
  private proc:ChildProcess;
  private seq=0;
  private pending=new Map<number,{resolve:(x:Json)=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>}>();
  private stopped=false;
  private exited=false;
  private closePromise:Promise<void>;
  private buffer='';
  private decoder=new StringDecoder('utf8');
  notify?:(msg:Json)=>void;
  request?:(msg:Json)=>Promise<Json>;
  constructor(target:QwenLaunchTarget,cwd:string,env:NodeJS.ProcessEnv){
    this.proc=spawn(target.binaryPath,[...target.argsPrefix,...qwenLaunchArgs()],{cwd,env,shell:false,windowsHide:true,detached:process.platform!=='win32',stdio:['pipe','pipe','pipe']});
    this.closePromise=new Promise(resolve=>{
      this.proc.once('close',()=>{this.exited=true;this.fail('Qwen process ended.');resolve();});
      this.proc.once('error',()=>{this.exited=true;this.fail('Qwen could not start.');resolve();});
    });
    this.proc.stderr?.resume(); // never relay raw secret-bearing vendor logs
    this.proc.stdin?.on('error',()=>this.fail('Qwen pipe closed.'));
    this.proc.stdout?.on('data',(chunk:Buffer)=>{
      if(this.stopped)return;
      this.buffer+=this.decoder.write(chunk);
      if(this.buffer.length>2_000_000){this.fail('Qwen protocol exceeded the stream limit.');return;}
      for(;;){const i=this.buffer.indexOf('\n');if(i<0)break;const line=this.buffer.slice(0,i);this.buffer=this.buffer.slice(i+1);if(!line.trim())continue;
        try{const j=JSON.parse(line) as Json;if(j.jsonrpc!=='2.0')throw Error();this.receive(j);}catch{this.fail('Invalid Qwen ACP stream.');return;}
      }
    });
  }
  private send(x:Json){if(this.stopped||!this.proc.stdin?.writable)throw Error('Qwen transport closed.');this.proc.stdin.write(JSON.stringify({jsonrpc:'2.0',...x})+'\n');}
  private receive(j:Json){
    if(j.method&&j.id!==undefined){
      const reply=this.request?.(j)??Promise.resolve({error:{code:-32601,message:'Unsupported host request'}});
      void reply.then(x=>{try{this.send({id:j.id,...x});}catch{/* transport closed */}}).catch(()=>{try{this.send({id:j.id,error:{code:-32603,message:'Request denied'}});}catch{/* transport closed */}});return;
    }
    if(j.method){this.notify?.(j);return;}
    if(typeof j.id!=='number')return;
    const q=this.pending.get(j.id);if(!q)return;
    this.pending.delete(j.id);clearTimeout(q.timer);
    if(j.error)q.reject(Error(j.error.code===-32000&&/Authentication required/i.test(String(j.error.message))?'Qwen authentication required.':'Qwen ACP request failed.'));
    else q.resolve(j.result??{});
  }
  rpc(method:string,params:Json,timeoutMs=30000):Promise<Json>{
    return new Promise((resolve,reject)=>{
      const id=++this.seq;const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('Qwen ACP request timed out.'));this.fail('Qwen ACP request timed out.');},Math.max(1,timeoutMs));
      this.pending.set(id,{resolve,reject,timer});
      try{this.send({id,method,params});}catch(e){clearTimeout(timer);this.pending.delete(id);reject(e);}
    });
  }
  cancel(sessionId?:string){if(sessionId)try{this.send({method:'session/cancel',params:{sessionId}});}catch{/* stopped */}}
  private fail(reason:string){if(this.stopped)return;this.stopped=true;for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(Error(reason));}this.pending.clear();}
  async stop():Promise<boolean>{
    this.fail('Qwen session closed.');
    const kill=(signal:NodeJS.Signals)=>{try{if(process.platform!=='win32'&&this.proc.pid)process.kill(-this.proc.pid,signal);else this.proc.kill(signal);}catch{/* already exited */}};
    if(this.exited)return true;
    kill('SIGTERM');
    let timer:ReturnType<typeof setTimeout>|undefined;
    await Promise.race([this.closePromise,new Promise<void>(resolve=>{timer=setTimeout(()=>{kill('SIGKILL');resolve();},1500);})]);
    if(timer)clearTimeout(timer);
    if(!this.exited){
      await Promise.race([this.closePromise,new Promise<void>(resolve=>{timer=setTimeout(resolve,1500);})]);
      if(timer)clearTimeout(timer);
    }
    return this.exited;
  }
}
function scopedToolName(value:unknown,allowed:Set<string>):string|undefined {
  if(typeof value!=='string'||!value.startsWith('mcp__vectrail__'))return;
  const n=value.slice('mcp__vectrail__'.length);return allowed.has(n)?n:undefined;
}
function safeError(e:unknown):string {
  const s=e instanceof Error?e.message:'';
  // The adapter creates these bounded errors, never vendor/provider text.
  return /^Qwen [A-Za-z0-9 .-]{1,180}$/.test(s)?s:'Qwen turn failed; no automatic retry.';
}
export class QwenCliAdapter {
  readonly id='qwen' as const;
  constructor(private readonly options:QwenAdapterOptions={}){}
  private async launch():Promise<{target:QwenLaunchTarget;root:string;env:NodeJS.ProcessEnv}>{
    const target=await this.options.resolveLaunchTarget?.();
    const root=this.options.profileRoot;
    if(!target||!verifiedTarget(target)||!root||!isOwnDir(root))throw Error('Qwen verified installation or private profile is unavailable.');
    for(const d of ['home','runtime','tmp','scopes','probe','receipts'])ownDir(path.join(root,d));
    const env=qwenProfileEnvironment(root);
    if(this.options.testLoopbackCatalog){if(!/^http:\/\/127\.0\.0\.1:\d+\//.test(this.options.testLoopbackCatalog))throw Error('Qwen invalid offline fixture endpoint.');
      env.QWEN_CODE_MODELS_DEV_URL=this.options.testLoopbackCatalog;}
    return{target,root,env};
  }
  private async init(client:AcpClient){
    const init=await client.rpc('initialize',{protocolVersion:1,clientCapabilities:{},clientInfo:{name:'vectrail',version:'2.0.0'}});
    if(init.protocolVersion!==1||init.agentInfo?.name!=='qwen-code'||init.agentInfo?.version!==QWEN_SUPPORTED_VERSION||init.agentCapabilities?.loadSession!==true)throw Error('Qwen protocol identity is unsupported.');
  }
  async discoverStatus():Promise<AgentProviderStatus>{
    let client:AcpClient|undefined;
    const base={provider:'qwen' as AgentProviderId,installed:false,loggedIn:false,models:[],discoveryStatus:'error' as const,checkedAt:Date.now()};
    try{
      const {target,root,env}=await this.launch();
      client=new AcpClient(target,path.join(root,'probe'),env);await this.init(client);
      // No implicit session/new or authenticate; discovery is not login or inference.
      return {...base,installed:true,invocable:true,configured:false,version:target.version,binaryPath:target.binaryPath,
        discoveryStatus:'ready',authSummary:'Verified Qwen CLI. Sign in and verify model and MCP separately.'};
    }catch(e){return {...base,discoveryError:safeError(e)};}
    finally{await client?.stop();}
  }
  /** Explicit user-requested local auth/model check. Never authenticate or prompt. */
  async probeConfiguredSession():Promise<{auth:'configured'|'required'|'unknown';modelIds:string[];currentModelId?:string}>{
    let client:AcpClient|undefined;
    try{const {target,root,env}=await this.launch();client=new AcpClient(target,path.join(root,'probe'),env);await this.init(client);
      const s=await client.rpc('session/new',{cwd:path.join(root,'probe'),mcpServers:[]});
      const modelIds=Array.isArray(s.models?.availableModels)?s.models.availableModels.map((m:Json)=>m.modelId).filter((m:unknown):m is string=>typeof m==='string'&&m.length<=300):[];
      if(typeof s.sessionId==='string')await client.rpc('session/close',{sessionId:s.sessionId},3000).catch(()=>undefined);
      return {auth:modelIds.length?'configured':'unknown',modelIds,currentModelId:typeof s.models?.currentModelId==='string'?s.models.currentModelId:undefined};
    }catch(e){return {auth:safeError(e)==='Qwen authentication required.'?'required':'unknown',modelIds:[]};}
    finally{await client?.stop();}
  }
  async runTurn(req:QwenTurnRequest):Promise<AdapterTurnResult>{
    let client:AcpClient|undefined, sessionId:string|undefined, active=false, aborted=false;
    let summary='', failure:string|undefined;
    const tools=new Map<string,string>();
    const allowed=new Set(req.roleAllowedTools??[]);
    const abort=()=>{aborted=true;client?.cancel(sessionId);void client?.stop();};
    try{
      const b=req.externalBinding,scope=req.externalScopeId;
      if(req.signal.aborted)return {ok:false,cancelled:true,summary:'Stopped.'};
      if(!req.prompt.trim()||!b||b.runtimeId!=='qwen'||!scope||scope.length>512||b.providerModel!==req.model||!b.configGeneration||!allowed.size||[...allowed].some(n=>!/^\w{1,120}$/.test(n))||!hasScopedMcpCapability(req)||!this.options.validateBinding||!this.options.verifyScopedMcp||!await this.options.validateBinding(req))
        throw Error('Qwen scoped binding or tool authorization is unavailable.');
      const {target,root,env}=await this.launch();
      if(target.executableIdentity!==b.executableIdentity||target.version!==b.version)throw Error('Qwen installation identity changed.');
      if(!qwenProfilePolicyReady(root))throw Error('Qwen private profile policy is not verified.');
      const cwd=ownDir(path.join(root,'scopes',digest(scope))), mark=path.join(root,'receipts',digest(scope)+'.json');
      if(fs.existsSync(mark)&&(!fs.lstatSync(mark).isFile()||fs.realpathSync(mark)!==mark))throw Error('Qwen receipt path is not canonical.');
      // Keep the vendor workspace inert. Never use real project paths or
      // import old global Qwen sessions; only resume this exact clean receipt.
      const identity=recordDigest(b);
      if(req.externalSessionId){
        let m:Json|undefined;try{m=JSON.parse(fs.readFileSync(mark,'utf8'));}catch{/* no receipt */}
        if(m?.scope!==scope||m.identity!==identity||m.sessionId!==req.externalSessionId||m.clean!==true)throw Error('Qwen session binding is not clean or does not match.');
      }
      const stdio=this.options.testMcpTarget?.()??(()=>{const t=req.mcpTargetOverride??getMcpStdioTarget();return {command:t.stdioCommand,args:t.stdioArgs,env:{...(t.stdioEnv??{}),
        VECTRAIL_MCP_PORT:String(req.mcpPort),VECTRAIL_MCP_CLIENT:'Qwen Code',VECTRAIL_MCP_DRAFT_CAPABILITY_FILE:req.mcpDraftCapabilityFile!,...(process.env.VECTRAIL_CACHE_DIR?{VECTRAIL_CACHE_DIR:process.env.VECTRAIL_CACHE_DIR}:{})}};})();
      if(!path.isAbsolute(stdio.command))throw Error('Qwen scoped bridge executable is unavailable.');
      const mcpServers=[{name:'vectrail',command:stdio.command,args:stdio.args,env:Object.entries(stdio.env).map(([name,value])=>({name,value}))}];
      req.signal.addEventListener('abort',abort,{once:true});
      client=new AcpClient(target,cwd,env);await this.init(client);
      const session=await client.rpc(req.externalSessionId?'session/load':'session/new',{cwd,mcpServers,...(req.externalSessionId?{sessionId:req.externalSessionId}:{})});
      sessionId=req.externalSessionId??session.sessionId;
      if(typeof sessionId!=='string'||!sessionId||session.sessionId&&session.sessionId!==sessionId||
        session.models?.currentModelId!==b.providerModel||session.modes?.currentModeId!=='default')
        throw Error('Qwen session or selected model did not match verified binding.');
      if(req.signal.aborted||!await this.options.verifyScopedMcp(req,req.signal)||!await this.options.validateBinding(req))throw Error('Qwen scoped MCP did not become ready.');
      // Revoke the clean receipt before the prompt. A crash, cancellation or
      // incomplete tool turn must never silently replay an interrupted native session.
      fs.writeFileSync(mark,JSON.stringify({scope,identity,sessionId,clean:false}),{mode:0o600});
      const deadline=Math.min(Date.now()+15*60_000,req.scope?.deadline??Date.now()+15*60_000);
      if(deadline<=Date.now())throw Error('Qwen turn deadline expired.');
      client.request=async(j)=>{
        if(j.method!=='session/request_permission'||!active||req.signal.aborted||j.params?.sessionId!==sessionId||!await this.options.validateBinding!(req))return {error:{code:-32601,message:'Host request denied'}};
        const t=j.params?.toolCall??{}, n=scopedToolName(t._meta?.toolName??(tools.has(t.toolCallId)?'mcp__vectrail__'+tools.get(t.toolCallId):undefined),allowed);
        const options=Array.isArray(j.params?.options)?j.params.options:[];
        const once=options.find((o:Json)=>o.kind==='allow_once'&&typeof o.optionId==='string');
        // The broker already authorizes the exact operation scope. Never
        // select permanent vendor approvals or approve native shell/filesystem.
        return {result:{outcome:n&&once?{outcome:'selected',optionId:once.optionId}:{outcome:'cancelled'}}};
      };
      client.notify=(j)=>{
        if(!active||j.method!=='session/update'||j.params?.sessionId!==sessionId)return;
        const u=j.params?.update??{};
        if(u.sessionUpdate==='agent_message_chunk'&&u.content?.type==='text'&&typeof u.content.text==='string'){
          const delta=u.content.text;if(summary.length+delta.length>1_000_000){failure='Qwen text output exceeded the safe bound.';abort();return;}
          summary+=delta;req.callbacks.onAssistantDelta(delta);
        } else if(['tool_call','tool_call_update'].includes(u.sessionUpdate)&&typeof u.toolCallId==='string'){
          const n=scopedToolName(u._meta?.toolName,allowed)??tools.get(u.toolCallId);
          if(u._meta?.toolName&&!n){failure='Qwen attempted an unapproved native tool.';abort();return;}
          if(!n)return;
          tools.set(u.toolCallId,n);
          if(u.status==='pending'||u.status==='in_progress')req.callbacks.onToolEvent?.({id:u.toolCallId,toolName:n,status:'running'});
          else if(u.status==='completed'||u.status==='failed')req.callbacks.onToolEvent?.({id:u.toolCallId,toolName:n,status:u.status==='completed'?'done':'error'});
        }
      };
      active=true;req.callbacks.onStage?.('thinking','Qwen Code');
      const done=await client.rpc('session/prompt',{sessionId,prompt:[{type:'text',text:'Vectrail workspace request:\n'+req.prompt}]},deadline-Date.now());
      active=false;
      if(failure||aborted||req.signal.aborted||done.stopReason!=='end_turn')throw Error(failure??'Qwen did not complete the turn.');
      if(!await client.stop())throw Error('Qwen process did not settle.');client=undefined;
      if(req.signal.aborted||!await this.options.validateBinding(req))throw Error('Qwen scope changed during the turn.');
      // Atomically publish a clean receipt only when the native process stopped.
      const temp=mark+'.'+crypto.randomUUID()+'.tmp';fs.writeFileSync(temp,JSON.stringify({scope,identity,sessionId,clean:true}),{mode:0o600,flag:'wx'});fs.renameSync(temp,mark);
      req.callbacks.onExternalSessionId(sessionId);req.callbacks.onResolvedModel?.(b.providerModel);
      return {ok:true,externalSessionId:sessionId,resolvedModel:b.providerModel,summary:summary.trim()};
    }catch(e){const err=failure??safeError(e);return {ok:false,cancelled:aborted||req.signal.aborted,summary:aborted?'Stopped.':err,error:err};}
    finally{active=false;req.signal.removeEventListener('abort',abort);await client?.stop();}
  }
}
