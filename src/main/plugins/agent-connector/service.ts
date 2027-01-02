import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentProviderId, AgentProviderStatus, AgentRuntimeId, ExternalAgentBinding } from '../../../shared/agentTypes';
import {
  AGENT_RUNTIMES,
  getRuntimeDescriptor,
  isRuntimeId,
  runtimeProviderMeta,
  type AgentProviderMeta,
} from '../../../shared/agentRuntimes';
import type { AgentConnector, AgentModelCatalog, AgentModelCatalogEntry, AgentModelTestResult } from '../../magic/agentConnector';
import { disabledProviderStatus } from '../../magic/agentConnector';
import {
  failedProviderStatus,
  probeRuntime,
  resolveWindowsShim,
  type RegistryProbeDeps,
} from '../../magic/agentRegistry';
import { ClaudeCliAdapter, CodexAppServerAdapter, type CliRuntimeAdapter, type AdapterTurnRequest, type AdapterTurnResult } from '../../magic/cliAdapters';
import { OpencodeCliAdapter } from '../../magic/opencodeAdapter';
import { probeAntigravityRuntime } from '../../magic/antigravityDiscovery';
import { PiCliAdapter } from '../../magic/piAdapter';
import {CodeBuddyAdapter, codeBuddyLaunch,codeBuddyManagedEnvironment,codeBuddyManagedRoot} from '../../magic/codebuddyAdapter';
import {checkedOwnedInstall,createExternalBinding,deriveExternalReadiness,externalCandidateId,externalExecutableIdentity,sameExternalBinding,privateProfileRecipient,verificationKey,type ExternalOwnedInstall,type ExternalLaunchTarget} from '../../magic/externalAgentBinding';
import {resolveRuntimeBinary} from '../../magic/agentResolver';
import {QwenCliAdapter,qwenProfileEnvironment,QWEN_SUPPORTED_VERSION,qwenProfilePolicyReady} from '../../magic/qwenAdapter';
import {openCodeV2ProfileEnvironment,OPEN_CODE_LOGIN_ARGS} from '../../magic/opencodeV2';
import {getDurableDataDir} from '../../engine/ffmpeg';
import {verifyExternalModelHealth,EXTERNAL_HEALTH_PROMPT} from '../../magic/externalAgentHealth';
import type { VectrailPlugin } from '../types';

export interface MagpieRunnerResult {
  stdout: string;
  code: number | null;
  error?: string;
}
export type MagpieRunner = (bin: string, args: string[], timeoutMs: number, signal?:AbortSignal) => Promise<MagpieRunnerResult>;

const defaultMagpieRunner: MagpieRunner = (bin, args, timeoutMs, signal) =>
  new Promise((resolve) => {
    let settled = false;
    const done = (r: MagpieRunnerResult) => {
      if (settled) return;
      settled = true;
      resolve(r);
    };
    try {
      const child = execFile(
        bin,
        args,
        { cwd: os.tmpdir(), windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, signal },
        (err, stdout, stderr) => {
          const code =
            err && typeof (err as NodeJS.ErrnoException).code === 'number'
              ? ((err as unknown as { code: number }).code as number)
              : err
              ? 1
              : 0;
          done({ stdout: stdout ?? '', code, error: code === 0 ? undefined : (stderr || '').slice(0, 200) });
        }
      );
      child.on('error', (e) => done({ stdout: '', code: null, error: e.message }));
    } catch (e) {
      done({ stdout: '', code: null, error: e instanceof Error ? e.message : String(e) });
    }
  });

function mapAgentLabelToRuntime(label: string): AgentRuntimeId | undefined {
  const l = label.toLowerCase();
  if (l.includes('claude')) return 'claude';
  if (l.includes('codex')) return 'codex';
  if (l.includes('opencode')) return 'opencode';
  if (l.includes('qwen')) return 'qwen';
  if (l.includes('antigravity')) return 'antigravity';
  if (l.includes('minimax')) return 'minimax';
  if (l.includes('cortex')) return 'cortex';
  if (l.includes('codebuddy') || l.includes('workbuddy')) return 'workbuddy';
  if (/(^|\s)pi(\s|$)/.test(l)) return 'pi';
  return undefined;
}

/** Parse `magpie ls` text into a flat, credential-free model catalog. */
export function parseMagpieCatalog(text: string): AgentModelCatalogEntry[] {
  const entries: AgentModelCatalogEntry[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /CLI not found|not detected/i.test(line)) continue;
    const tokens = [...line.matchAll(/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+)/g)].map((m) => m[1]);
    if (!tokens.length) continue;
    const firstIdx = line.indexOf(tokens[0]);
    const agent = (firstIdx > 0 ? line.slice(0, firstIdx) : 'Unknown').trim();
    const runtimeId = mapAgentLabelToRuntime(agent);
    for (const modelId of tokens) {
      const key = `${agent}|${modelId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        runtimeId,
        agent,
        modelId,
        provider: modelId.split('/')[0],
        free: /-free\b|\/free\b|-zen-free|free$/i.test(modelId),
        source: 'magpie',
      });
    }
  }
  return entries;
}

/**
 * Official technical plugin: external agent runtime discovery + model/Provider
 * catalog + run bridging. Disabled by default; enable from Plugin Center. It
 * never reads/copies credentials, never edits global config, and never triggers
 * Plus inference — it only runs documented local CLI probes and reads Magpie's
 * own model catalog.
 */
export class AgentConnectorPlugin implements VectrailPlugin, AgentConnector {
  readonly id = 'agent-connector';
  readonly pluginId = 'agent-connector';
  readonly name = 'Agent Connector & Model Access';
  readonly nameZh = 'Agent 连接器与模型接入';
  readonly version = '2.0.0';
  readonly description =
    'Official technical plugin. Discovers local agent runtimes (Codex, Claude, OpenCode, Pi, Antigravity, …), lists real model catalogs including the Magpie gateway, and bridges runs into Vectrail. No credentials are read or copied; no Plus inference is started.';
  readonly descriptionZh =
    '官方技术插件。发现本机 Agent 运行时（Codex、Claude、OpenCode、Pi、Antigravity 等），列出真实模型目录（含 Magpie 网关），并桥接在 Vectrail 内运行。不读取或复制任何凭据，不启动 Plus 推理。';
  readonly defaultEnabled = false;
  readonly recommended = true;
  readonly permissions = ['spawn-local-cli', 'read-model-catalog'];

  private active = false;
  private lifecycle=0;
  private controller?:AbortController;
  private onDisabled?:()=>void;
  private probing=new Map<string,Promise<AgentProviderStatus>>();
  private agyAccountCache?:{status:AgentProviderStatus;expires:number};
  setOnDisabled(onDisabled:()=>void):void{this.onDisabled=onDisabled;}
  private readonly opencodeMode: 'production' | 'isolated';
  private verifiedModels=new Map<string,ExternalAgentBinding>();
  private verificationTickets=new Map<string,{expiresAt:number;binding:ExternalAgentBinding}>();
  private activeBindings=new Map<string,ExternalAgentBinding>();
  private qwen?:QwenCliAdapter;
  private qwenRoot?:string;
  private ownedInstalls = new Map<AgentRuntimeId,ExternalOwnedInstall>();
  private readonly adapters: Partial<Record<AgentRuntimeId,CliRuntimeAdapter>> = {
    codex: new CodexAppServerAdapter(),
    claude: new ClaudeCliAdapter(),
    opencode: new OpencodeCliAdapter({ mode: 'production' }),
    pi: new PiCliAdapter({ mode: 'production' }),
    workbuddy: new CodeBuddyAdapter(),
  };

  constructor(
    private readonly probeDeps?: RegistryProbeDeps,
    private readonly magpieRunner: MagpieRunner = defaultMagpieRunner,
    options: { opencodeMode?: 'production' | 'isolated' } = {}
  ) {
    this.opencodeMode = options.opencodeMode ?? 'production';
    this.adapters.opencode = new OpencodeCliAdapter({ mode: this.opencodeMode, resolveBinary:()=>this.ownedInstalls.get('opencode')?.binaryPath??resolveRuntimeBinary('opencode') });
    this.qwenRoot=undefined; // lazy app-owned creation on actual managed install scan

  }

  async init(): Promise<void> {
    if(this.active)return;
    this.active = true;this.lifecycle++;this.controller=new AbortController();
  }
  async dispose(): Promise<void> {
    const wasActive=this.active;this.active = false;this.lifecycle++;
    this.controller?.abort();this.probing.clear();this.agyAccountCache=undefined;this.verifiedModels.clear();this.verificationTickets.clear();this.activeBindings.clear();
    if(wasActive)this.onDisabled?.();
  }
  async onEnabledChange(enabled: boolean): Promise<void> {
    if(enabled&&!this.active)await this.init();
    else if(!enabled&&this.active)await this.dispose();
  }
  getHealth(): { healthy: boolean; error?: string; state?: 'unverified' } {
    return { healthy: true, state: 'unverified' };
  }

  isEnabled(): boolean {
    return this.active;
  }

  runtimeMeta(): AgentProviderMeta[] {
    return this.active ? runtimeProviderMeta() : [];
  }

  setAdapterOverride(provider: 'codex' | 'claude' | 'pi', adapter: CliRuntimeAdapter): void {
    this.adapters[provider] = adapter;
  }

  registerExternalOwnedInstalls(installs:readonly ExternalOwnedInstall[]):void {
    const next=new Map<AgentRuntimeId,ExternalOwnedInstall>();
    for(const install of installs){
      const safe=checkedOwnedInstall(install);
      const receiptPath=path.join(safe.root,'receipt.json');
      if(fs.realpathSync(receiptPath)!==receiptPath||!fs.lstatSync(receiptPath).isFile()||fs.statSync(receiptPath).size>32*1024*1024||require('node:crypto').createHash('sha256').update(fs.readFileSync(receiptPath)).digest('hex')!==safe.receiptHash)throw Error('Managed install receipt is missing or changed.');
      if(next.has(safe.runtimeId))throw Error('Multiple managed executables for one runtime.');
      next.set(safe.runtimeId,safe);
    }
    if(next.size===this.ownedInstalls.size&&[...next].every(([id,r])=>{const prev=this.ownedInstalls.get(id);return prev?.receiptHash===r.receiptHash&&prev.root===r.root&&prev.binaryPath===r.binaryPath&&JSON.stringify(prev.argsPrefix)===JSON.stringify(r.argsPrefix);}))return;
    this.ownedInstalls=next;
    if(next.has('qwen')){
      this.qwenRoot=getDurableDataDir('ExternalQwen');
      if(fs.realpathSync(this.qwenRoot)!==path.resolve(this.qwenRoot))throw Error('Unsafe Qwen profile root.');
      this.qwen=new QwenCliAdapter({profileRoot:this.qwenRoot,resolveLaunchTarget:()=>this.qwenLaunchTarget(),
        validateBinding:async req=>Boolean(req.externalBinding&&this.activeBindings.get(req.externalBinding.bindingId)&&await this.validateBinding(req.externalBinding)),
        verifyScopedMcp:(req,signal)=>req.verifyScopedMcp?.(signal)??Promise.resolve(false)});
      this.adapters.qwen=this.qwen;
    }else{delete this.adapters.qwen;this.qwen=undefined;}
    this.verifiedModels.clear();this.verificationTickets.clear();this.activeBindings.clear();
    this.lifecycle++;
    this.probing.clear();
  }
  private async qwenLaunchTarget(){
    try{
      const owned=this.ownedInstalls.get('qwen');if(!owned||owned.version!==QWEN_SUPPORTED_VERSION)return;
      const checked=checkedOwnedInstall(owned),target={binaryPath:checked.binaryPath,argsPrefix:checked.argsPrefix},identity=await externalExecutableIdentity(target);
      if(identity)return {...target,executableIdentity:identity,version:owned.version};
    }catch{return;}
  }
  private async recipient(provider:AgentRuntimeId):Promise<{fingerprint:string;resumeVerified:boolean}|undefined>{
    const direct=this.adapters[provider]?.recipientEvidence?.();if(direct)return direct;
    let root:string|undefined,files:string[]=[];
    if(provider==='workbuddy'){root=codeBuddyManagedRoot();files=['config/settings.json','config/config.json'];}
    else if(provider==='opencode'){root=(this.adapters.opencode as OpencodeCliAdapter).profileRoot;files=['config/opencode/opencode.json','config/opencode/opencode.jsonc','config/opencode.json'];}
    else if(provider==='qwen'){root=this.qwenRoot;files=['home/settings.json'];}
    if(!root)return;
    const fingerprint=await privateProfileRecipient(root,files);return fingerprint?{fingerprint,resumeVerified:false}:undefined;
  }
  private async launchTarget(provider:AgentRuntimeId,status:AgentProviderStatus):Promise<ExternalLaunchTarget|undefined>{
    try{
      if(!status.binaryPath||!path.isAbsolute(status.binaryPath))return;
      const owned=this.ownedInstalls.get(provider);
      if(owned){
        const checked=checkedOwnedInstall(owned);
        if(checked.binaryPath!==status.binaryPath||checked.version!==status.version)return;
        return {binaryPath:checked.binaryPath,argsPrefix:checked.argsPrefix};
      }
      if(provider==='workbuddy'){
        const launch=codeBuddyLaunch(status.binaryPath);
        return {binaryPath:launch.bin,argsPrefix:launch.args};
      }
      const target=resolveWindowsShim(status.binaryPath);
      if(target.shell)return;
      return {binaryPath:fs.realpathSync(target.bin),argsPrefix:target.prefixArgs.map(p=>fs.realpathSync(p))};
    }catch{return;}
  }
  private async withEvidence(provider:AgentProviderId,status:AgentProviderStatus):Promise<AgentProviderStatus>{
    if(!isRuntimeId(provider))return {...status,turnSupported:false,availability:'missing'};
    const target=await this.launchTarget(provider,status);
    const identity=target?await externalExecutableIdentity(target):undefined;
    // If a vendor independently supplies identity, require agreement with
    // the canonical host hash. An install scan can't substitute proof.
    const validIdentity=identity&&(!status.executableIdentity||status.executableIdentity===identity)?identity:undefined;
    const candidateId=status.version&&validIdentity?externalCandidateId(provider,status.version,validIdentity):undefined;
    const staged={...status,executableIdentity:validIdentity,candidateId,
      ...(provider==='workbuddy'&&status.turnSupported===true&&status.availability==='available'?{readiness:{stage:'mcp-verified' as const,mcpVerified:true}}:{})};
    const readiness=deriveExternalReadiness(staged);
    const recipient=await this.recipient(provider);
    const verificationSupported=Boolean(this.adapters[provider]&&recipient&&validIdentity&&status.invocable&&status.models.length&&
      (provider==='qwen'&&this.qwenRoot&&qwenProfilePolicyReady(this.qwenRoot)||provider==='opencode'&&readiness.mcpVerified||provider==='workbuddy'&&readiness.mcpVerified||provider==='codex'&&recipient.resumeVerified||provider==='claude'&&status.loggedIn));
    const verifiedModelIds=verificationSupported&&recipient?status.models.filter(m=>[...this.verifiedModels.values()].some(b=>b.runtimeId===provider&&b.candidateId===candidateId&&b.providerModel===m.id&&b.recipientFingerprint===recipient.fingerprint&&this.verifiedModels.has(verificationKey(b)))).map(m=>m.id):[];
    const safe=verifiedModelIds.length>0;
    return {...staged,...(safe?{loggedIn:true,configured:true,authKnown:true}:{}),verifiedModelIds,readiness:safe?{...readiness,stage:'mcp-verified',authVerified:true,modelCatalogVerified:true,mcpVerified:true,modelExecutionVerified:true}:readiness,turnSupported:safe,verificationSupported,availability:!status.installed?'missing':safe?'available':'installed',discoveryError:status.discoveryError??(!verificationSupported&&status.installed?'已发现 Agent，但安全外置会话、认证或工具连接尚不能验证。不会自动切换其他 Agent。':undefined)};
  }
  async bindRuntime(provider:AgentProviderId,model:string,configGeneration:number,options:{verificationOnly?:boolean}={}):Promise<ExternalAgentBinding>{
    if(!this.active||!isRuntimeId(provider)||!this.adapters[provider])throw Error('External Agent is not enabled or supported.');
    const status=await this.discover(provider,true,true),target=await this.launchTarget(provider,status),recipient=await this.recipient(provider);
    if(!target||!recipient||!this.active)throw Error('External Agent executable or recipient identity is unavailable.');
    const proof=createExternalBinding(status,target,model,configGeneration,{verificationOnly:true,recipientFingerprint:recipient.fingerprint,resumeVerified:recipient.resumeVerified});
    if(await externalExecutableIdentity(target)!==proof.executableIdentity)throw Error('External Agent changed while binding.');
    if(options.verificationOnly){this.verificationTickets.set(proof.bindingId,{expiresAt:Date.now()+90_000,binding:proof});return proof;}
    if(!this.verifiedModels.has(verificationKey(proof)))throw Error('Actual scoped model verification is required first.');
    const binding=createExternalBinding({...status,turnSupported:true,readiness:{...status.readiness,stage:'mcp-verified',mcpVerified:true}},target,model,configGeneration,{recipientFingerprint:recipient.fingerprint,resumeVerified:recipient.resumeVerified});
    this.activeBindings.set(binding.bindingId,binding);return binding;
  }
  async validateBinding(binding:ExternalAgentBinding):Promise<boolean>{
    try{
      // Recompute executable and non-secret recipient evidence without creating a fresh ticket.
      if(!this.active||!this.adapters[binding.runtimeId]||!this.activeBindings.has(binding.bindingId))return false;
      const target=await this.launchTarget(binding.runtimeId,{binaryPath:binding.binaryPath,version:binding.version} as AgentProviderStatus);
      if(!target||await externalExecutableIdentity(target)!==binding.executableIdentity)return false;
      const recipient=await this.recipient(binding.runtimeId);
      if(!recipient||recipient.fingerprint!==binding.recipientFingerprint)return false;
      return sameExternalBinding(binding,this.activeBindings.get(binding.bindingId)!)&&(binding.verificationOnly===true||this.verifiedModels.has(verificationKey(binding)));
    }catch{return false;}
  }
  async verifyExternalModel(binding:ExternalAgentBinding,signal:AbortSignal,explicitApproval:boolean):Promise<{ok:boolean;detail:string}>{
    const ticket=this.verificationTickets.get(binding.bindingId);
    if(!explicitApproval||signal.aborted||binding.verificationOnly!==true||!ticket||ticket.expiresAt<=Date.now()||!sameExternalBinding(binding,ticket.binding))return {ok:false,detail:'需用户明确确认实际模型验证；本次可能使用该 Agent 的额度。'};
    this.verificationTickets.delete(binding.bindingId);
    // Only the host isolates the project and fixes prompt/capability; no renderer receipt.
    this.activeBindings.set(binding.bindingId,binding);
    try{
      if(!await this.validateBinding(binding))return {ok:false,detail:'Agent 安装或供应商配置已变化，请重新扫描。'};
      const receipt=await verifyExternalModelHealth(binding,signal,req=>this.runBoundTurn(binding,req));
      if(!receipt||!await this.validateBinding(binding)||signal.aborted)return {ok:false,detail:'实际模型或私有 MCP 只读验证未完成，不会标为可用，也不会重试。'};
      this.verifiedModels.set(verificationKey(binding),binding);
      return {ok:true,detail:'已验证指定模型响应及私有 MCP get_project 只读回执；尚未验证实际剪辑质量。'};
    }finally{this.activeBindings.delete(binding.bindingId);}
  }
  async externalLoginTarget(provider:AgentRuntimeId,candidateId:string){
    const status=await this.discover(provider,true,false);
    if(!this.active||!status.invocable||status.candidateId!==candidateId)return;
    const target=await this.launchTarget(provider,status);if(!target)return;
    if(provider==='opencode'){
      const root=(this.adapters.opencode as OpencodeCliAdapter).profileRoot,env=openCodeV2ProfileEnvironment(root);
      return {executable:target.binaryPath,args:[...target.argsPrefix,...OPEN_CODE_LOGIN_ARGS],env,cwd:root};
    }
    if(provider==='workbuddy'){const root=codeBuddyManagedRoot();return {executable:target.binaryPath,args:target.argsPrefix,env:codeBuddyManagedEnvironment(root),cwd:root};}
    if(provider==='qwen'&&this.qwenRoot){
      const root=this.qwenRoot,home=path.join(root,'home');fs.mkdirSync(home,{recursive:true,mode:0o700});
      if(fs.realpathSync(home)!==home)return;
      const settings=path.join(home,'settings.json');
      if(!fs.existsSync(settings))fs.writeFileSync(settings,JSON.stringify({ui:{enableFollowupSuggestions:false,enableSpeculation:false,enableCacheSharing:false},telemetry:{enabled:false,logPrompts:false},modelFallbacks:[]}),{flag:'wx',mode:0o600});
      if(!qwenProfilePolicyReady(root))return;
      return {executable:target.binaryPath,args:target.argsPrefix,env:qwenProfileEnvironment(root),cwd:root};
    }
    return;
  }
  async runBoundTurn(binding:ExternalAgentBinding,req:AdapterTurnRequest):Promise<AdapterTurnResult>{
    const fail=(summary:string):AdapterTurnResult=>({ok:false,summary,error:summary});
    if(req.signal.aborted)return {ok:false,cancelled:true,summary:'Stopped.'};
    const scope=req.scope;
    if(!this.active||!scope||!req.externalScopeId||scope.logicalSessionId!==req.externalScopeId||!scope.allowedTools.length||scope.deadline<=Date.now()||req.model!==binding.providerModel||req.externalBinding?.bindingId!==binding.bindingId)return fail('Missing or inconsistent main-owned external scope/binding.');
    if(binding.verificationOnly&&(req.prompt!==EXTERNAL_HEALTH_PROMPT||req.externalSessionId||scope.allowedTools.length!==1||scope.allowedTools[0]!=='get_project'||scope.deadline>Date.now()+60_000||!req.mcpTargetOverride||!req.verifyScopedMcp))return fail('Verification requires a new, isolated read-only host scope.');
    if(req.externalSessionId&&!binding.resumeVerified&&!req.resumeApproved)return fail('Confirm continuing this native session under the same current Agent configuration.');
    if(!await this.validateBinding(binding))return fail('External Agent binding changed or became unavailable; reselect it explicitly.');
    if(binding.runtimeId==='codex'||binding.runtimeId==='claude'){await this.discover(binding.runtimeId,true,false);if(!await this.validateBinding(binding))return fail('External Agent account or route changed; reselect it explicitly.');}
    const adapter=this.adapters[binding.runtimeId];if(!adapter||adapter.id!==binding.runtimeId||req.signal.aborted)return fail('External Agent adapter unavailable.');
    try{return await adapter.runTurn({...req,externalBinding:binding,model:binding.providerModel,roleAllowedTools:[...scope.allowedTools],autoApprove:false});}
    catch{return fail('External Agent execution failed. No automatic retry or alternate backend.');}
  }
  getAdapter(provider: AgentProviderId): CliRuntimeAdapter | undefined {
    if (!this.active||!isRuntimeId(provider)||!this.adapters[provider]) return undefined;
    return {id:provider,discoverStatus:()=>this.discover(provider,true,false),runTurn:req=>req.externalBinding&&req.externalBinding.runtimeId===provider?this.runBoundTurn(req.externalBinding,req):Promise.resolve({ok:false,summary:'Main-owned external binding required.',error:'Main-owned external binding required.'})};
  }

  async discover(provider: AgentProviderId, force = false, includeAccount = true): Promise<AgentProviderStatus> {
    if(!this.active)return disabledProviderStatus(provider,'Agent Connector plugin is disabled. Enable it in Plugin Center.');
    // Startup/background sweeps never query Antigravity account data. Reuse an
    // explicit earlier query's short-lived result, and bound rapid refresh clicks.
    const agy=provider==='antigravity';
    const activeAccountProbe=agy&&includeAccount;
    const now=Date.now();
    if(agy&&this.agyAccountCache&&this.agyAccountCache.expires>now&&(!force||!includeAccount||this.agyAccountCache.expires-now>58_000))return this.agyAccountCache.status;
    const probeKey=agy?provider+':'+(activeAccountProbe?'account':'install'):provider;
    const existing=this.probing.get(probeKey);if(existing)return existing;
    const generation=this.lifecycle;
    const task=(async()=>{
      let status:AgentProviderStatus;
      try{
        if(provider==='qwen'&&this.qwen&&!this.probeDeps){
          status=this.annotate(await this.qwen.discoverStatus());
          if(status.invocable&&this.qwenRoot&&qwenProfilePolicyReady(this.qwenRoot)){const account=await this.qwen.probeConfiguredSession();status={...status,loggedIn:false,authKnown:account.auth==='required',configured:account.auth==='configured',models:account.modelIds.map(id=>({id,displayName:id,source:'cli-config' as const})),currentModel:account.currentModelId};}
        }else if(isRuntimeId(provider)&&this.adapters[provider]&&!this.probeDeps)status=this.annotate(await this.adapters[provider]!.discoverStatus());
        else if(agy)status=await probeAntigravityRuntime(this.probeDeps,activeAccountProbe,this.controller?.signal);
        else if(isRuntimeId(provider))status=await probeRuntime(getRuntimeDescriptor(provider)!,this.probeDeps);
        else status=failedProviderStatus(provider,new Error('Unknown Agent runtime.'));
      }catch(err){status=failedProviderStatus(provider,err);}
      if(!this.active||generation!==this.lifecycle)return disabledProviderStatus(provider,'Agent Connector probe stopped.');
      const result=await this.withEvidence(provider,status);
      if(!this.active||generation!==this.lifecycle)return disabledProviderStatus(provider,'Agent Connector probe stopped.');
      if(activeAccountProbe)this.agyAccountCache={status:result,expires:Date.now()+60_000};
      // A slow startup version check must not overwrite a newly completed
      // explicit account query with incomplete status.
      else if(agy&&this.agyAccountCache&&this.agyAccountCache.expires>Date.now())return this.agyAccountCache.status;
      return result;
    })();
    this.probing.set(probeKey,task);try{return await task;}finally{if(this.probing.get(probeKey)===task)this.probing.delete(probeKey);}
  }

  async discoverAll(force = false): Promise<Record<string, AgentProviderStatus>> {
    if (!this.active) return {};
    const generation=this.lifecycle;
    const ids = AGENT_RUNTIMES.map((r) => r.id);
    const settled = await Promise.allSettled(ids.map((id) => this.discover(id, force, force)));
    if(!this.active||generation!==this.lifecycle)return {};
    const out: Record<string, AgentProviderStatus> = {};
    ids.forEach((id, i) => {
      const r = settled[i];
      out[id] = r.status === 'fulfilled' ? r.value : failedProviderStatus(id, r.reason);
    });
    return out;
  }

  async catalog(): Promise<AgentModelCatalog> {
    if (!this.active) {
      return { generatedAt: Date.now(), source: 'none', entries: [], error: 'Agent Connector plugin is disabled.' };
    }
    const generation=this.lifecycle;
    const res = await this.magpieRunner('magpie', ['ls'], 8000,this.controller?.signal);
    if(!this.active||generation!==this.lifecycle)return {generatedAt:Date.now(),source:'none',entries:[],error:'Agent Connector catalog cancelled.'};
    if (!res.stdout.trim()) {
      return { generatedAt: Date.now(), source: 'none', entries: [], error: res.error || 'Magpie catalog unavailable.' };
    }
    const entries = parseMagpieCatalog(res.stdout);
    return { generatedAt: Date.now(), source: 'magpie', entries };
  }

  /** Inventory only. Real inference belongs to explicit, budgeted role-broker consent. */
  async testModel(provider:AgentProviderId,model?:string,effort?:string):Promise<AgentModelTestResult>{
    const status=await this.discover(provider,true,false);
    const selected=model?.trim()||status.currentModel;
    const base={provider,model:selected,effort,models:status.models.map(m=>({id:m.id,displayName:m.displayName})),availability:status.availability,mode:'availability' as const,ok:false};
    if(!status.installed)return {...base,detail:status.discoveryError??'Runtime not installed.'};
    if(!selected||!status.models.some(m=>m.id===selected))return {...base,detail:'Select an exact discovered model.'};
    if(status.readiness?.modelExecutionVerified&&status.availability==='available'&&[...this.verifiedModels.values()].some(b=>b.runtimeId===provider&&b.candidateId===status.candidateId&&b.providerModel===selected))return {...base,ok:true,detail:'Actual model and private read-only MCP were verified for the selected binding.'};
    if(status.readiness?.stage!=='mcp-verified')return {...base,detail:'Authentication, model catalog or scoped MCP connection is not verified.'};
    return {...base,detail:'CLI, account metadata, exact model and MCP connection verified. Actual model execution is untested; a separately approved test may consume your provider quota.'};
  }

  private annotate(status: AgentProviderStatus): AgentProviderStatus {
    const desc = getRuntimeDescriptor(status.provider as string);
    if (!desc) return status;
    const available = status.installed && (status.loggedIn || status.models.some((m) => m.id));
    return {
      ...status,
      runtimeId: desc.id,
      protocol: status.protocol ?? desc.protocol,
      modelProvider: status.modelProvider ?? desc.modelProvider,
      modelSource: status.modelSource ?? (status.models.length ? 'discovered' : 'none'),
      availability: status.availability ?? (!status.installed ? 'missing' : available ? 'available' : 'installed'),
      authKnown: status.authKnown ?? status.installed,
      turnSupported: status.turnSupported ?? desc.turnSupport === 'native',
      installHint: status.installHint ?? desc.installHint,
      docsUrl: status.docsUrl ?? desc.docsUrl,
    };
  }
}
