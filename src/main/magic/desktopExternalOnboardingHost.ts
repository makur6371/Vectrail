import fs from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import type {AgentProviderId,AgentProviderStatus,AgentRuntimeId,ExternalAgentBinding} from '../../shared/agentTypes';
import type {PluginSummary} from '../../shared/djiTypes';
import type {ExternalRuntimeCandidate,ExternalSetupCompletion} from '../../shared/externalAgentOnboarding';
import type {ExternalOwnedInstall} from './externalAgentInstaller';
import type {ExternalInstallPlan} from './externalAgentInstallPlans';
import {openOriginalCliTerminal,type OriginalCliLoginTarget} from './originalCliTerminal';
import type {ExternalOnboardingHost} from './externalAgentOnboardingManager';
import type {AdapterTurnRequest,AdapterTurnResult} from './cliAdapters';
/** Actual vendor readiness comes from the registry, not this UI projection.
 * Legacy R19 statuses cannot satisfy these new evidence requirements. */
export type SetupRegistryStatus=AgentProviderStatus;
export type SetupRegistryBinding=ExternalAgentBinding;
export interface SetupRegistry{
 registerExternalOwnedInstalls?(installs:readonly ExternalOwnedInstall[]):void;
 discoverAll(force?:boolean):Promise<Record<string,SetupRegistryStatus>>;
 discover(provider:AgentProviderId,force?:boolean):Promise<SetupRegistryStatus>;
 bindRuntime?(provider:AgentProviderId,model:string,configGeneration:number,options?:{verificationOnly?:boolean}):Promise<SetupRegistryBinding>;
 validateBinding?(binding:SetupRegistryBinding):Promise<boolean>;
 runBoundTurn?(binding:SetupRegistryBinding,request:AdapterTurnRequest):Promise<AdapterTurnResult>;
 /** Implemented by registry+role MCP broker, no renderer receipt input. */
 externalLoginTarget?(provider:AgentRuntimeId,candidateId:string):Promise<OriginalCliLoginTarget|undefined>;
 verifyExternalModel?(binding:SetupRegistryBinding,signal:AbortSignal,explicitApproval:boolean):Promise<{ok:boolean;detail:string}>;
}
export interface SetupDesktopHost {
 probe:()=>SetupRegistry&{init():Promise<void>;dispose():Promise<void>};
 activeRegistry:SetupRegistry;
 enableConnector():Promise<PluginSummary[]>;
 listPlugins():PluginSummary[];
 confirmInstall(plan:ExternalInstallPlan):Promise<boolean>;
 /** Vendor-specific original terminal handoff, no generic shell execution. */
 openLogin?(provider:AgentProviderId,candidate:SetupRegistryStatus,signal:AbortSignal):Promise<void>;
 confirmLogin?(label:string):Promise<boolean>;
 confirmModelCheck?(label:string,model:string):Promise<boolean>;
 verifyModel?(binding:SetupRegistryBinding,signal:AbortSignal):Promise<void>;
 openOfficial(url:string):Promise<void>;
 runtimeLabel(id:AgentProviderId):string;
}
function candidateKey(s:SetupRegistryStatus):string|undefined{
 if(s.candidateId&&/^[A-Za-z0-9._:-]{1,200}$/.test(s.candidateId))return s.candidateId;
 if(!s.binaryPath)return;
 try{const f=fs.realpathSync(s.binaryPath),st=fs.statSync(f);if(!st.isFile())return;return createHash('sha256').update(JSON.stringify([s.provider,f,st.dev,st.ino,st.size,st.mtimeMs,s.version])).digest('hex');}catch{return;}
}
function publicCandidate(s:SetupRegistryStatus,label:string,selected?:string):ExternalRuntimeCandidate|undefined{
 const candidateId=candidateKey(s);if(!s.installed||!candidateId||s.provider==='cloud'||s.provider==='local')return;
 const r=s.readiness,version=r?.versionVerified===true,auth=r?.authVerified===true,models=r?.modelCatalogVerified===true?s.models.map(m=>({id:m.id,displayName:m.displayName,source:m.source,group:m.group,description:m.description,isDefault:m.isDefault,supportedEfforts:m.supportedEfforts,defaultEffort:m.defaultEffort})):[],selectedModel=selected&&models.some(m=>m.id===selected)?selected:models.some(m=>m.id===s.currentModel)?s.currentModel:undefined;
 return {candidateId,runtimeId:s.provider,label,version:s.version,identity:version?'verified':s.invocable===false?'mismatch':'unknown',configured:auth&&s.configured===true,auth:auth?'verified':r?.stage==='auth-required'?'required':'unknown',
  models,selectedModel,modelReadiness:models.some(m=>m.id===selectedModel)?r?.modelExecutionVerified===true&&s.verifiedModelIds?.includes(selectedModel!)?'ready':'known':models.length?'missing':'unknown',mcpReadiness:r?.mcpVerified===true?'verified':'unverified',turnSupported:s.turnSupported===true,verificationSupported:s.verificationSupported===true,checkedAt:s.checkedAt};
}
type StoredActivation={candidateId:string;runtimeId:string;model:string;version:string;executableIdentity:string;generation:number};
export class DesktopExternalOnboardingHost implements ExternalOnboardingHost {
 private installed:ExternalOwnedInstall[]=[];
 private candidates=new Map<string,SetupRegistryStatus>();
 private selections=new Map<string,string>();
 private active?:SetupRegistryBinding;
 private verified?:{candidateId:string;model:string;generation:number;recipientFingerprint?:string};
 private generation=0;
 activeBinding(){return this.active;}
 constructor(private readonly host:SetupDesktopHost,private readonly activationFile?:string){
  if(!activationFile)return;
  try{const stat=fs.lstatSync(activationFile);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>4096)return;const x=JSON.parse(fs.readFileSync(activationFile,'utf8'));
   if(x.schema===1&&typeof x.candidateId==='string'&&typeof x.runtimeId==='string'&&typeof x.model==='string'&&typeof x.version==='string'&&typeof x.executableIdentity==='string'&&Number.isSafeInteger(x.generation)&&x.generation>=1){this.generation=x.generation;this.selections.set(x.candidateId,x.model);}}
  catch{/* no persisted active authority */}
 }
 private saveActivation(record:StoredActivation){if(!this.activationFile)return;const tmp=this.activationFile+'.'+randomUUID();try{fs.writeFileSync(tmp,JSON.stringify({schema:1,...record}),{flag:'wx',mode:0o600});fs.renameSync(tmp,this.activationFile);}finally{fs.rmSync(tmp,{force:true});}}

 private async withProbe<T>(fn:(r:SetupRegistry)=>Promise<T>):Promise<T>{
  const probe=this.host.probe();try{probe.registerExternalOwnedInstalls?.(this.installed);await probe.init();return await fn(probe);}finally{await probe.dispose();}
 }
 async scan(signal:AbortSignal,installed:ExternalOwnedInstall[]){
  this.installed=[...installed];signal.throwIfAborted();
  const statuses=this.active||this.verified?await this.host.activeRegistry.discoverAll(false):await this.withProbe(r=>r.discoverAll(false));signal.throwIfAborted();const found:ExternalRuntimeCandidate[]=[];const next=new Map<string,SetupRegistryStatus>();
  for(const status of Object.values(statuses)){const key=candidateKey(status),c=publicCandidate(status,this.host.runtimeLabel(status.provider),key?this.selections.get(key):undefined);if(c){found.push(c);next.set(c.candidateId,status);}}
  // Installed archives awaiting adapter recognition are displayed as identity
  // unverified, never inferred to be logged in, configured, or able to edit.
  for(const receipt of installed){if(found.some(x=>x.runtimeId===receipt.runtimeId))continue;const provider=receipt.runtimeId as AgentProviderId,key=createHash('sha256').update(receipt.receiptHash).digest('hex');found.push({candidateId:key,runtimeId:receipt.runtimeId,label:this.host.runtimeLabel(provider),version:receipt.version,identity:'unknown',configured:false,auth:'unknown',models:[],modelReadiness:'unknown',mcpReadiness:'unverified',turnSupported:false,checkedAt:Date.now(),error:'Official archive installed. Runtime integration has not verified its identity.'});}
  this.candidates=next;return found;
 }
 confirmInstall(plan:ExternalInstallPlan){return this.host.confirmInstall(plan);}
 openOfficial(url:string){return this.host.openOfficial(url);}
 async launchLogin(candidateId:string,signal:AbortSignal){const s=this.candidates.get(candidateId);if(!s||s.provider==='cloud'||s.provider==='local'||s.readiness?.versionVerified!==true)throw Error('Agent identity not verified');if(this.host.confirmLogin&&!await this.host.confirmLogin(this.host.runtimeLabel(s.provider)))throw Error('Login handoff declined.');signal.throwIfAborted();if(this.host.openLogin){await this.host.openLogin(s.provider,s,signal);return;}const target=await this.withProbe(r=>r.externalLoginTarget?.(s.provider as AgentRuntimeId,candidateId)??Promise.resolve(undefined));if(!target)throw Error('Official terminal launch is not available. Follow the official login instructions and rescan.');await openOriginalCliTerminal(target,signal);}
 async chooseModel(id:string,model:string,signal:AbortSignal){signal.throwIfAborted();const s=this.candidates.get(id);if(!s||!s.readiness?.modelCatalogVerified||!s.models.some(x=>x.id===model))throw Error('Model not in verified runtime catalog');this.selections.set(id,model);}
 async recheck(id:string,signal:AbortSignal){const s=this.candidates.get(id);if(!s)throw Error('Agent disappeared, please rescan');const fresh=this.verified?.candidateId===id||this.active?await this.host.activeRegistry.discover(s.provider,true):await this.withProbe(r=>r.discover(s.provider,true));signal.throwIfAborted();const c=publicCandidate(fresh,this.host.runtimeLabel(s.provider),this.selections.get(id));if(!c||c.candidateId!==id)throw Error('Runtime identity changed, rescan');this.candidates.set(id,fresh);return c;}
 async verify(id:string,signal:AbortSignal){
  const c=await this.recheck(id,signal),s=this.candidates.get(id);
  if(!s||!c.selectedModel||!c.models.some(m=>m.id===c.selectedModel)||c.auth==='required'||c.identity!=='verified'||!(c.verificationSupported||c.turnSupported))throw Error('Agent identity, login or model metadata is not yet sufficient.');
  if(this.verified?.candidateId===id&&this.verified.model===c.selectedModel&&c.modelReadiness==='ready'&&c.mcpReadiness==='verified'&&c.auth==='verified')return c;
  if(!this.host.confirmModelCheck||(!this.host.verifyModel&&!this.host.activeRegistry.verifyExternalModel))throw Error('Read-only actual model verification is unavailable in this build.');
  if(!await this.host.confirmModelCheck(c.label,c.selectedModel))throw Error('Model check declined; no model request was sent.');
  signal.throwIfAborted();await this.host.enableConnector();const r=this.host.activeRegistry;r.registerExternalOwnedInstalls?.(this.installed);signal.throwIfAborted();
  if(!r.bindRuntime||!r.validateBinding)throw Error('Agent registry verification bridge unavailable.');
  const generation=++this.generation;const binding=await r.bindRuntime(s.provider,c.selectedModel,generation,{verificationOnly:true});
  signal.throwIfAborted();if(binding.runtimeId!==s.provider||binding.providerModel!==c.selectedModel||binding.candidateId!==id||binding.executableIdentity!==s.executableIdentity)throw Error('Read-only test binding changed.');
  if(this.host.verifyModel)await this.host.verifyModel(binding,signal);else {const result=await r.verifyExternalModel!(binding,signal,true);if(!result.ok)throw Error('Read-only model verification failed. Check the original Agent login/model and retry.');}signal.throwIfAborted();
  this.verified={candidateId:id,model:c.selectedModel,generation,recipientFingerprint:binding.recipientFingerprint};const fresh=await this.recheck(id,signal);
  if(fresh.auth!=='verified'||fresh.mcpReadiness!=='verified'||fresh.modelReadiness!=='ready')throw Error('Actual model or tool verification was not confirmed.');
  return fresh;
 }
 async complete(id:string,model:string,signal:AbortSignal):Promise<ExternalSetupCompletion>{
  const s=this.candidates.get(id);if(!s||s.provider==='cloud'||s.provider==='local'||!s.readiness?.versionVerified||!s.readiness.authVerified||!s.readiness.modelCatalogVerified||!s.readiness.mcpVerified||!s.readiness.modelExecutionVerified||!s.turnSupported||!s.models.some(m=>m.id===model))throw Error('Runtime readiness not yet verified');
  const registry=this.host.activeRegistry;if(!registry.bindRuntime||!registry.validateBinding)throw Error('Runtime activation bridge not available in this build');
  signal.throwIfAborted();const plugins=await this.host.enableConnector();signal.throwIfAborted();
  // Identity of the executable and model alone does not establish the same
  // account/recipient. Persist only the last preferred model and generation
  // counter; require an explicit new actual verification before binding.
  if(this.verified?.candidateId!==id||this.verified.model!==model)throw Error('Explicitly verify the chosen model again before activating.');
  const generation=this.verified.generation;
  const binding=await registry.bindRuntime(s.provider,model,generation);signal.throwIfAborted();if(binding.runtimeId!==s.provider||binding.providerModel!==model||binding.candidateId!==id||binding.verificationOnly===true||binding.recipientFingerprint!==this.verified.recipientFingerprint||!(/^[A-Za-z0-9._:-]{1,256}$/).test(binding.executableIdentity)||binding.executableIdentity!==s.executableIdentity||!await registry.validateBinding(binding))throw Error('Agent binding changed');
  const statuses=await registry.discoverAll(false);statuses[s.provider]=await registry.discover(s.provider,true);signal.throwIfAborted();this.saveActivation({candidateId:id,runtimeId:binding.runtimeId,model:binding.providerModel,version:binding.version,executableIdentity:binding.executableIdentity,generation:binding.configGeneration});this.active=binding;const publicStatuses=Object.fromEntries(Object.entries(statuses).map(([id,status])=>{const {binaryPath:_binary,executableIdentity:_identity,candidateId:_candidate,authSummary:_auth,...rest}=status;return [id,rest];}));return {provider:s.provider,model,candidateId:id,bindingGeneration:binding.configGeneration,plugins,statuses:publicStatuses as Record<AgentProviderId,AgentProviderStatus>};
 }
 /** Every launch/use must recheck private exact binding. Never authorize old
  * cloud/local history, never reuse model choice across a different runtime. */
 async requireBinding(provider:AgentProviderId,model?:string){const b=this.active,r=this.host.activeRegistry;if(!b||provider==='cloud'||provider==='local'||b.runtimeId!==provider||!model||b.providerModel!==model||!r.validateBinding||!await r.validateBinding(b))throw Error('Connect and verify this exact external Agent/model first.');return b;}
}
