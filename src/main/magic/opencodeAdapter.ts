import {spawn} from 'node:child_process';
import {StringDecoder} from 'node:string_decoder';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {AgentProviderStatus} from '../../shared/agentTypes';
import {getMcpStdioTarget, type McpStdioTargetInfo} from './agentConnect';
import {resolveRuntimeBinary,warmExecutableSearchCache} from './agentResolver';
import type {AdapterTurnRequest,AdapterTurnResult,CliRuntimeAdapter} from './cliAdapters';
import {hasScopedMcpCapability,SCOPED_MCP_UNAVAILABLE} from './scopedMcp';
import {probeOpenCodeVendorMcp} from './opencodeMcpReadiness';
import {OPEN_CODE_VERSION,OPEN_CODE_DOCS,OPEN_CODE_INSTALL,executablePath,openCodeV2ProfileEnvironment,shortOpenCode,parseAuth,parseModels,safeId,safeModel,record,safePrivateOpenCodeConfig,safeOpenCodeProfileSources,openCodeExecutableIdentity,buildOpenCodeV2Config,parseOpenCodeV2Export,verifyOpenCodeV2Reply} from './opencodeV2';

export interface OpencodeAdapterOptions {
  mode?:'production'|'isolated';
  /** Dedicated persistent OpenCode-owned profile, not vendor's unrelated global profile. */
  profileRoot?:string;
  projectRoot?:string;
  /** Previous options remain source-compatible, never bypass live discovery. */
  knownModels?:string[];
  resolveBinary?:()=>string|undefined;
  fixtureEnv?:NodeJS.ProcessEnv;
  fixtureMcpTarget?:McpStdioTargetInfo;
}
type ExternalRequest=AdapterTurnRequest&{
  externalScopeId?:string;
  externalBinding?:{runtimeId?:string;version?:string;executableIdentity?:string;providerModel?:string;configGeneration?:string|number;resolvedLaunchTarget?:{binaryPath:string;argsPrefix?:readonly string[]}};
};
const fail=(message:string):AdapterTurnResult=>({ok:false,summary:message,error:message});
const cancel=():AdapterTurnResult=>({ok:false,cancelled:true,summary:'OpenCode 已停止。'});
const versionMatch=(s:string|undefined)=>s?.trim()==='opencode v'+OPEN_CODE_VERSION;
const scopePattern=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/;
const scopeHash=(s:string)=>crypto.createHash('sha256').update(s).digest('hex');
const metadataArgs=['session','export'] as const;
type OpenCodeStatus=AgentProviderStatus;
const cleanMcpEnv=(t:McpStdioTargetInfo,req:AdapterTurnRequest):NodeJS.ProcessEnv=>({
  ...t.stdioEnv,
  VECTRAIL_MCP_PORT:String(req.mcpPort),
  ...(process.env.VECTRAIL_CACHE_DIR?{VECTRAIL_CACHE_DIR:process.env.VECTRAIL_CACHE_DIR}:{}),
  VECTRAIL_MCP_CLIENT:'OpenCode',
  VECTRAIL_MCP_DRAFT_CAPABILITY_FILE:req.mcpDraftCapabilityFile,
});
/** Read-only native bridge handshake. No model or draft writes. */
async function bridgeReady(target:McpStdioTargetInfo,env:NodeJS.ProcessEnv,cwd:string,signal:AbortSignal):Promise<boolean>{
  if(signal.aborted)return false;
  return new Promise(resolve=>{
    let settled=false, buf='', child:ReturnType<typeof spawn>|undefined;
    const finish=(ok:boolean)=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',onAbort);try{child?.kill();}catch{}resolve(ok);};
    const onAbort=()=>finish(false);
    const timer=setTimeout(()=>finish(false),7000);
    try{
      child=spawn(target.stdioCommand,target.stdioArgs,{cwd,env,shell:false,windowsHide:true,stdio:['pipe','pipe','pipe']});
      signal.addEventListener('abort',onAbort,{once:true});
      child.stderr?.resume();
      child.on('error',()=>finish(false));child.on('close',()=>finish(false));
      const send=(obj:unknown)=>child?.stdin?.write(JSON.stringify(obj)+'\n');
      child.stdin?.on('error',()=>finish(false));
      child.stdout?.on('data',(c:Buffer)=>{
        if(settled)return;
        buf+=c.toString('utf8');if(buf.length>1024*1024){finish(false);return;}
        let nl:number;
        while((nl=buf.indexOf('\n'))>=0){
          const line=buf.slice(0,nl);buf=buf.slice(nl+1);
          try{
            const m=record(JSON.parse(line));if(m.error){finish(false);return;}
            if(m.id===1&&typeof record(m.result).protocolVersion==='string'){
              send({jsonrpc:'2.0',method:'notifications/initialized'});
              send({jsonrpc:'2.0',id:2,method:'tools/list',params:{}});
            }else if(m.id===2){const tools=record(m.result).tools;finish(Array.isArray(tools)&&tools.length>0);return;}
          }catch{finish(false);return;}
        }
      });
      send({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'Vectrail OpenCode readiness',version:'2'}}});
      if(signal.aborted)onAbort();
    }catch{finish(false);}
  });
}

export class OpencodeCliAdapter implements CliRuntimeAdapter {
  readonly id='opencode' as const;
  readonly profileRoot:string;
  private readonly active=new Set<string>();
  private lastStatus?:OpenCodeStatus;
  constructor(private readonly options:OpencodeAdapterOptions={}){
    this.profileRoot=path.resolve(options.profileRoot??(options.projectRoot?path.join(options.projectRoot,'.profile'):path.join(os.homedir(),'.vectrail','ExternalAgents','OpenCode')));
  }
  private async binary():Promise<string|undefined>{
    await warmExecutableSearchCache();
    return executablePath(this.options.resolveBinary?.()??resolveRuntimeBinary('opencode'));
  }
  private env(){return openCodeV2ProfileEnvironment(this.profileRoot,this.options.mode==='isolated'?this.options.fixtureEnv:{});}
  private metadataDir(){
    fs.mkdirSync(this.profileRoot,{recursive:true,mode:0o700});
    return fs.mkdtempSync(path.join(this.profileRoot,'metadata-'));
  }
  private baseStatus():AgentProviderStatus{
    return {provider:'opencode',runtimeId:'opencode',installed:false,loggedIn:false,models:[],discoveryStatus:'error',checkedAt:Date.now(),availability:'missing',configured:false,invocable:false,authKnown:false,turnSupported:false,docsUrl:OPEN_CODE_DOCS,installHint:OPEN_CODE_INSTALL};
  }
  /** Inventory means credentials present, not a paid/live model call or validity test. */
  async discoverStatus():Promise<OpenCodeStatus>{
    this.lastStatus=undefined;
    const base=this.baseStatus();
    let dir:string|undefined;
    try{
      const bin=await this.binary();
      if(!bin)return {...base,discoveryError:'未找到可直接运行的 OpenCode 可执行文件（Windows 需要 .exe，而非 .cmd 包装器）。'};
      dir=this.metadataDir();
      const env=this.env();
      if(!safeOpenCodeProfileSources(this.profileRoot,dir,env))return {...base,installed:true,binaryPath:bin,availability:'installed',discoveryError:'OpenCode 专用配置存在未经核验的外部工具、插件或系统规则；未执行认证/模型探测。'};
      const ver=await shortOpenCode(bin,['--version'],dir,env);
      const version=ver?.trim().match(/^(?:opencode\s+)?v?(\d+\.\d+\.\d+)$/)?.[1];
      if(!versionMatch(ver))return {...base,installed:true,binaryPath:bin,version,availability:'installed',discoveryError:'当前仅验证 OpenCode 2.7.0；旧版和其他版本不会自动使用。请安装已验证官方版本。'};
      const help=await shortOpenCode(bin,['run','--help'],dir,env);
      if(!help||!['--standalone','--session','--format','--model'].every(s=>help.includes(s)))return {...base,installed:true,binaryPath:bin,version,availability:'installed',discoveryError:'OpenCode CLI 协议与已验证版本不一致。'};
      const identity=await openCodeExecutableIdentity(bin);
      if(!identity)return {...base,installed:true,binaryPath:bin,version,availability:'installed',discoveryError:'无法确认 OpenCode 可执行文件身份。'};
      const auth=parseAuth(await shortOpenCode(bin,['auth','list','--format','json','--standalone'],dir,env));
      const models=parseModels(await shortOpenCode(bin,['models','--standalone'],dir,env));
      const choices=models.filter(m=>auth?.has(m.split('/')[0])||/^opencode\/.+-free$/.test(m));
      const modelKnown=Boolean(auth&&choices.length);
      const mcpVerified=modelKnown&&await probeOpenCodeVendorMcp(bin);
      const configured=modelKnown&&mcpVerified;
      const readiness=modelKnown?{stage:mcpVerified?'mcp-verified' as const:'model-known' as const,versionVerified:true,authVerified:true,modelCatalogVerified:true,mcpVerified}:undefined;
      const result:OpenCodeStatus={...base,installed:true,invocable:true,turnSupported:true,binaryPath:bin,version,executableIdentity:identity,readiness,authKnown:auth!==undefined,loggedIn:Boolean(auth?.size),configured,availability:configured?'available':'installed',modelSource:choices.length?'cli-config':'none',models:choices.map(id=>({id,displayName:id.slice(id.indexOf('/')+1),source:'cli-config' as const})),discoveryStatus:configured?'ready':'error',authSummary:auth===undefined?'认证状态无法确认':auth.size?'OpenCode 已保存登录连接（未调用模型）':'未登录；免费目录不代表在线可用性',discoveryError:configured?undefined:modelKnown?'OpenCode 模型目录已确认，但实际 MCP 协议握手未通过，暂不可开始编辑。':'请使用 OpenCode 官方登录流程，或检查模型目录网络连接。'};
      this.lastStatus=result;return result;
    }catch{return {...base,discoveryError:'OpenCode 探测未完成。请检查权限、安装或配置。'};}
    finally{if(dir)try{fs.rmSync(dir,{recursive:true,force:true});}catch{}}
  }

  async runTurn(request:AdapterTurnRequest):Promise<AdapterTurnResult>{
    const req=request as ExternalRequest;
    if(req.signal.aborted)return cancel();
    if(!hasScopedMcpCapability(req))return fail(SCOPED_MCP_UNAVAILABLE);
    const scope=req.externalScopeId, model=req.model?.trim(), variant=req.effort?.trim()||undefined;
    if(!scope||!scopePattern.test(scope))return fail('缺少受信任的项目/角色会话范围，未启动 OpenCode。');
    if(!safeModel(model)||variant&&!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(variant))return fail('请明确选择可用的 OpenCode 模型。');
    if(typeof req.prompt!=='string'||!req.prompt.trim()||req.prompt.includes('\0')||Buffer.byteLength(req.prompt)>128*1024)return fail('OpenCode 请求为空或超过请求长度限制。');
    if(this.active.has(scope))return fail('当前 OpenCode 会话正在运行，请等待或停止。');
    this.active.add(scope);
    let configPath:string|undefined;
    let configCreated=false;
    try{
      const binding=req.externalBinding;
      if(!binding||binding.runtimeId!=='opencode'||binding.version!==OPEN_CODE_VERSION||binding.providerModel!==model||typeof binding.executableIdentity!=='string'||!/^[a-f0-9]{64}$/.test(binding.executableIdentity)||binding.configGeneration===undefined||!binding.resolvedLaunchTarget?.binaryPath||binding.resolvedLaunchTarget.argsPrefix?.length)return fail('缺少已核验的 OpenCode 提供商、版本和配置绑定。');
      const status=this.lastStatus&&Date.now()-this.lastStatus.checkedAt<60_000?this.lastStatus:await this.discoverStatus();
      if(req.signal.aborted)return cancel();
      if(!status.configured||!status.binaryPath||!status.models.some(m=>m.id===model))return fail('OpenCode 未就绪或模型不在已确认的列表内。请重新扫描或登录。');
      const bin=status.binaryPath,env=this.env();
      if(binding.resolvedLaunchTarget.binaryPath!==bin||status.executableIdentity!==binding.executableIdentity||await openCodeExecutableIdentity(bin)!==binding.executableIdentity)return fail('OpenCode 可执行文件已更换或不匹配，请重新扫描。');
      const cwd=path.join(this.profileRoot,'sessions',scopeHash(scope));
      fs.mkdirSync(cwd,{recursive:true,mode:0o700});
      if(fs.realpathSync(cwd)!==path.resolve(cwd)||!safeOpenCodeProfileSources(this.profileRoot,cwd,env))return fail('OpenCode 会话目录不安全，未启动。');
      const receiptPath=path.join(cwd,'vectrail-session.json');
      let previousUser:string|undefined;
      if(req.externalSessionId){
        if(!safeId(req.externalSessionId))return fail('OpenCode 会话绑定无效，旧会话未重放。');
        const saved=record(JSON.parse(fs.readFileSync(receiptPath,'utf8')));
        if(saved.sessionID!==req.externalSessionId||saved.scope!==scope||saved.model!==model||saved.variant!==(variant??'default')||saved.executableIdentity!==binding.executableIdentity||saved.version!==OPEN_CODE_VERSION||saved.configGeneration!==binding.configGeneration)return fail('OpenCode 本地会话收据不匹配，未继续旧会话。');
        const current=parseOpenCodeV2Export(await shortOpenCode(bin,[...metadataArgs,req.externalSessionId,'--standalone'],cwd,env,req.signal));
        if(!current||current.sessionID!==req.externalSessionId||current.model!==model||current.variant!==(variant??'default')||path.resolve(current.directory)!==cwd||current.lastUser!==saved.lastUser||!current.succeeded)return fail('原 OpenCode 会话未找到或上轮未完成，禁止隐式创建/重放。');
        previousUser=current.lastUser;
      }
      const mcpTarget=this.options.mode==='isolated'&&this.options.fixtureMcpTarget?this.options.fixtureMcpTarget:req.mcpTargetOverride??getMcpStdioTarget();
      const mcpEnv=cleanMcpEnv(mcpTarget,req);
      req.callbacks.onStage?.('looking','正在检查 OpenCode 私有剪辑工具连接');
      if(!req.externalBinding&&!await bridgeReady(mcpTarget,{...env,...mcpEnv},cwd,req.signal))return req.signal.aborted?cancel():fail('OpenCode 剪辑工具未连通，没有发送模型请求。');
      configPath=path.join(cwd,'opencode.json');
      if(fs.existsSync(configPath))return fail('存在未清理的 OpenCode 运行配置；上次操作状态需要检查，未发送模型请求。');
      fs.writeFileSync(configPath,JSON.stringify(buildOpenCodeV2Config(model,variant,{command:[mcpTarget.stdioCommand,...mcpTarget.stdioArgs],environment:mcpEnv})),{encoding:'utf8',flag:'wx',mode:0o600});
      configCreated=true;
      // Metadata probe must confirm native config source, not infer from exit code.
      // Refuse inherited project/system config rather than executing its plugins.
      const raw=await shortOpenCode(bin,['debug','config','--standalone'],cwd,env,req.signal);
      let configs:unknown;
      try{configs=JSON.parse(raw??'');}catch{return fail('OpenCode 无法读取私有运行配置。');}
      if(!Array.isArray(configs)||!configs.some(c=>record(c).path===configPath))return fail('OpenCode 没有加载本次剪辑工具配置。');
      for(const c of configs){
        const source=record(c), file=source.path;
        if(typeof file!=='string'||!path.resolve(file).startsWith(this.profileRoot+path.sep))return fail('检测到不属于专用配置的 OpenCode 配置来源；未执行外部模型或工具。');
        if(file===configPath)continue;
        const info=record(source.info);
        if(!safePrivateOpenCodeConfig(info))return fail('OpenCode 专用配置包含其他工具/插件或规则，请在官方客户端调整后重试。');
      }
      if(req.signal.aborted)return cancel();
      if(!safeOpenCodeProfileSources(this.profileRoot,cwd,env,configPath)||await openCodeExecutableIdentity(bin)!==binding.executableIdentity)return fail('OpenCode 配置或可执行文件已发生变化，未发送模型请求。');
      req.callbacks.onStage?.('thinking','OpenCode 正在处理本次任务');
      const args=['run','--standalone','--format','json','--model',model+(variant?'#'+variant:''),...(req.externalSessionId?['--session',req.externalSessionId]:[])];
      const run=await this.stream(bin,args,cwd,env,req);
      // Remove capability-bearing configuration before metadata export.
      fs.unlinkSync(configPath);configCreated=false;
      if(!run.ok)return run.result;
      const receipt=parseOpenCodeV2Export(await shortOpenCode(bin,[...metadataArgs,run.session,'--standalone'],cwd,env,req.signal));
      if(req.signal.aborted)return cancel();
      const text=verifyOpenCodeV2Reply(receipt,run.session,cwd,model,variant,previousUser,req.prompt,run.parts);
      if(!text)return fail('无法核验 OpenCode 本轮回复及会话归属；没有显示未确认的内容。');
      // Host validates the opaque scope and exact provider/config generation on subsequent requests.
      fs.writeFileSync(receiptPath,JSON.stringify({sessionID:run.session,scope,model,variant:variant??'default',executableIdentity:binding.executableIdentity,version:OPEN_CODE_VERSION,lastUser:receipt!.lastUser,configGeneration:binding.configGeneration}),{encoding:'utf8',mode:0o600});
      req.callbacks.onExternalSessionId(run.session);req.callbacks.onResolvedModel?.(model);
      req.callbacks.onAssistantDelta(text);
      return {ok:true,externalSessionId:run.session,resolvedModel:model,summary:text};
    }catch{return req.signal.aborted?cancel():fail('OpenCode 未完成本次操作；原项目和旧会话不会自动重放。');}
    finally{
      if(configCreated&&configPath)try{fs.unlinkSync(configPath);}catch{}
      this.active.delete(scope);
    }
  }

  private stream(bin:string,args:string[],cwd:string,env:NodeJS.ProcessEnv,req:ExternalRequest):Promise<{ok:true;session:string;parts:Map<string,string[]>}|{ok:false;result:AdapterTurnResult}>{
    return new Promise(resolve=>{
      const proc=spawn(bin,args,{cwd,env,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']});
      const decoder=new StringDecoder('utf8');
      let failureCode='',buf='',size=0,invalid=false,terminal=false,session=req.externalSessionId,settled=false,stopped=false,timeout=false;
      let killTimer:ReturnType<typeof setTimeout>|undefined;
      const byPart=new Map<string,{message:string;text:string}>();
      const parts=new Map<string,string[]>();
      const finish=(r:{ok:true;session:string;parts:Map<string,string[]>}|{ok:false;result:AdapterTurnResult})=>{
        if(settled)return;settled=true;clearTimeout(deadline);if(killTimer)clearTimeout(killTimer);req.signal.removeEventListener('abort',onAbort);resolve(r);
      };
      const terminate=()=>{try{proc.kill();}catch{};if(!killTimer)killTimer=setTimeout(()=>{try{proc.kill('SIGKILL');}catch{}},1500);};
      const onAbort=()=>{stopped=true;terminate();};
      const deadline=setTimeout(()=>{timeout=true;terminate();},120_000);
      req.signal.addEventListener('abort',onAbort,{once:true});if(req.signal.aborted)onAbort();
      const line=(raw:string)=>{
        if(!raw.trim()||settled||invalid||stopped||timeout)return;
        try{
          const ev=record(JSON.parse(raw)),part=record(ev.part);
          if(ev.type==='error'){failureCode=typeof record(ev.error).type==='string'?String(record(ev.error).type):'';invalid=true;terminate();return;}
          if(!safeId(ev.sessionID)||part.sessionID!==ev.sessionID||session&&ev.sessionID!==session){invalid=true;terminate();return;}
          session=ev.sessionID;
          if(ev.type==='text'){
            if(part.type!=='text'||!safeId(part.id)||!safeId(part.messageID)||typeof part.text!=='string'){invalid=true;terminate();return;}
            const old=byPart.get(part.id);
            if(old&&(old.message!==part.messageID||old.text!==part.text)){invalid=true;terminate();return;}
            if(!old){byPart.set(part.id,{message:part.messageID,text:part.text});const list=parts.get(part.messageID)??[];list.push(part.text);parts.set(part.messageID,list);}
          }else if(ev.type==='tool_use'){
            const state=record(part.state);
            if(typeof part.tool!=='string'||!/^vectrail_[A-Za-z0-9_-]+$/.test(part.tool)||!safeId(part.id)){invalid=true;terminate();return;}
            req.callbacks.onStage?.('editing','OpenCode 正在调用 '+part.tool);
            req.callbacks.onToolEvent?.({id:part.id,toolName:part.tool,status:state.status==='completed'?'done':state.status==='error'?'error':'running'});
          }else if(ev.type==='step_finish'){
            terminal=part.reason==='stop';
          }else if(ev.type!=='step_start'&&ev.type!=='reasoning'){invalid=true;terminate();}
        }catch{invalid=true;terminate();}
      };
      proc.stderr?.resume();
      proc.stdin?.on('error',()=>{invalid=true;terminate();});
      proc.stdin?.end(req.prompt);
      proc.stdout?.on('data',(c:Buffer)=>{if(stopped||invalid||timeout)return;size+=c.byteLength;if(size>8*1024*1024){invalid=true;terminate();return;}buf+=decoder.write(c);const lines=buf.split(/\r?\n/);buf=lines.pop()??'';for(const l of lines)line(l);});
      proc.on('error',()=>finish({ok:false,result:stopped?cancel():fail('无法启动 OpenCode。')}));
      proc.on('close',code=>{
        if(stopped||req.signal.aborted){finish({ok:false,result:cancel()});return;}
        buf+=decoder.end();if(buf.trim())line(buf);
        if(code!==0||invalid||timeout||!terminal||!session){finish({ok:false,result:fail(timeout?'OpenCode 超时，已停止。':failureCode==='compaction.failed'?'OpenCode 上下文压缩失败；请检查模型窗口，原草稿未确认。':'OpenCode 输出不完整或协议异常，未确认本轮结果。')});return;}
        finish({ok:true,session,parts});
      });
    });
  }
}
