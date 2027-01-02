import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {EXTERNAL_RECOMMENDATIONS,externalCandidatePhase,externalCandidateReady,externalCandidateCanVerify,type ExternalSetupBridge,type ExternalSetupSnapshot,type ExternalRuntimeCandidate,type ExternalSetupCompletion,type ExternalRecommendationId} from '../../shared/externalAgentOnboarding';
import {externalPlanFor,externalSetupRecommendations,VERIFIED_EXTERNAL_INSTALL_PLANS,type ExternalInstallPlan} from './externalAgentInstallPlans';
import {installVerifiedExternalAgent,listVerifiedExternalInstalls,type ExternalOwnedInstall} from './externalAgentInstaller';

export interface ExternalOnboardingHost{
 scan(signal:AbortSignal,installed:ExternalOwnedInstall[]):Promise<ExternalRuntimeCandidate[]>;
 confirmInstall(plan:ExternalInstallPlan):Promise<boolean>;
 launchLogin(candidateId:string,signal:AbortSignal):Promise<void>;
 chooseModel(candidateId:string,modelId:string,signal:AbortSignal):Promise<void>;
 verify(candidateId:string,signal:AbortSignal):Promise<ExternalRuntimeCandidate>;
 recheck?(candidateId:string,signal:AbortSignal):Promise<ExternalRuntimeCandidate>;
 complete(candidateId:string,modelId:string,signal:AbortSignal):Promise<ExternalSetupCompletion>;
 openOfficial(url:string):Promise<void>;
}
const cookie=(s:unknown):s is string=>typeof s==='string'&&/^[a-zA-Z0-9._:-]{1,200}$/.test(s);
const clone=<T>(x:T):T=>JSON.parse(JSON.stringify(x));
/** Only host-side trusted callbacks can resolve executable paths or activate a binding.
 * The persisted record is a resume hint; readiness is never persisted as authority. */
export class ExternalOnboardingManager implements ExternalSetupBridge{
 private state:ExternalSetupSnapshot;
 private op?:AbortController;
 private completing=false;
 private task:Promise<void>=Promise.resolve();
 private readonly prefs:string;
 constructor(private readonly root:string,private readonly host:ExternalOnboardingHost,private readonly plans=VERIFIED_EXTERNAL_INSTALL_PLANS,
  private readonly install=installVerifiedExternalAgent,private readonly receipts=listVerifiedExternalInstalls,private readonly guard:<T>(fn:()=>Promise<T>)=>Promise<T>=fn=>fn()){
  this.prefs=path.join(root,'external-setup.json');
  this.state={revision:0,phase:'idle',busy:false,candidates:[],recommendations:externalSetupRecommendations(process.platform,process.arch,plans)};
  try{const st=fs.lstatSync(this.prefs);if(!st.isFile()||st.isSymbolicLink()||st.size>4096)throw Error('unsafe record');
   const p=JSON.parse(fs.readFileSync(this.prefs,'utf8'));if(p.schemaVersion===1){this.state.selectedCandidateId=cookie(p.selectedCandidateId)?p.selectedCandidateId:undefined;this.state.selectedRuntimeId=cookie(p.selectedRuntimeId)?p.selectedRuntimeId:undefined;this.state.interrupted=p.busy===true;}}
  catch{/* no trusted persisted readiness */}
 }
 private change(p:Partial<ExternalSetupSnapshot>){this.state={...this.state,...p,revision:this.state.revision+1};}
 private persist(){const temp=this.prefs+'.'+randomUUID();try{fs.writeFileSync(temp,JSON.stringify({schemaVersion:1,selectedCandidateId:this.state.selectedCandidateId,selectedRuntimeId:this.state.selectedRuntimeId,busy:this.state.busy}),{flag:'wx',mode:0o600});fs.renameSync(temp,this.prefs);}finally{fs.rmSync(temp,{force:true});}}
 private admit(rev?:number){if(this.op||this.state.busy)throw Error('Another setup operation is running');if(rev!==undefined&&rev!==this.state.revision)throw Error('Setup changed; refresh and try again');}
 private candidate(id:string){const c=this.state.candidates.find(c=>c.candidateId===id);if(!c)throw Error('Candidate unavailable; rescan');return c;}
 private selected(id:string){if(this.state.selectedCandidateId!==id)throw Error('Select this Agent first');return this.candidate(id);}
 private put(c:ExternalRuntimeCandidate){if(!cookie(c.candidateId))throw Error('Invalid candidate receipt');const safe:ExternalRuntimeCandidate={candidateId:c.candidateId,runtimeId:c.runtimeId,label:c.label,version:c.version,identity:c.identity,configured:c.configured,auth:c.auth,models:clone(c.models),selectedModel:c.selectedModel,modelReadiness:c.modelReadiness,mcpReadiness:c.mcpReadiness,turnSupported:c.turnSupported,verificationSupported:c.verificationSupported,checkedAt:c.checkedAt,error:c.error};
  this.change({candidates:[...this.state.candidates.filter(x=>x.candidateId!==safe.candidateId),safe],phase:externalCandidatePhase(safe)});}
 private async refresh(signal:AbortSignal){const cs=await this.host.scan(signal,this.receipts(this.root,this.plans,signal));signal.throwIfAborted();this.change({candidates:[]});for(const c of cs)this.put(c);const selected=this.state.candidates.find(c=>c.candidateId===this.state.selectedCandidateId);this.change({phase:externalCandidatePhase(selected),selectedCandidateId:selected?.candidateId,selectedRuntimeId:selected?.runtimeId,interrupted:false});}
 private begin(phase:ExternalSetupSnapshot['phase'],fn:(signal:AbortSignal)=>Promise<void>){
  const op=new AbortController();this.op=op;this.change({phase,busy:true,operationId:randomUUID(),error:undefined,install:undefined,cancelRequested:false});try{this.persist();}catch(e){this.op=undefined;this.change({busy:false,phase:'failed',error:'Unable to save setup state'});throw e;}
  this.task=this.guard(async()=>{try{await fn(op.signal);op.signal.throwIfAborted();}catch(e){this.change({phase:op.signal.aborted?'cancelled':'failed',error:op.signal.aborted?undefined:(e instanceof Error?e.message:'Operation failed')});}
   finally{this.op=undefined;this.change({busy:false,operationId:undefined,cancelRequested:false});try{this.persist();}catch{this.change({phase:'failed',error:'Unable to save setup state'});}}});
  return this.externalSetupStatus();
 }
 async waitForOperation(){await this.task;return this.externalSetupStatus();}
 externalSetupStatus=async()=>clone(this.state);
 externalSetupScan=async()=>{this.admit();return this.begin('scanning',s=>this.refresh(s));};
 externalSetupSelect=async(id:string,rev:number)=>{this.admit(rev);const c=this.candidate(id);this.change({selectedCandidateId:id,selectedRuntimeId:c.runtimeId,phase:externalCandidatePhase(c),error:undefined,install:undefined});this.persist();return this.externalSetupStatus();};
 externalSetupInstall=async(id:ExternalRecommendationId,rev:number,sourceId?:string)=>{this.admit(rev);const plan=externalPlanFor(id,process.platform,process.arch,this.plans);if(!plan)throw Error('Automatic installation unavailable on this platform');
  const source=plan.sources.find(s=>s.id===(sourceId??plan.sources[0]?.id));if(!source)throw Error('Unknown official source');
  return this.begin('installing',async signal=>{this.change({selectedCandidateId:undefined,selectedRuntimeId:id,install:{phase:'awaiting-approval'}});if(!await this.host.confirmInstall(plan)){this.change({phase:'cancelled'});return;}
   signal.throwIfAborted();await this.install(this.root,plan,source.id,signal,p=>this.change({install:p}));
   this.change({phase:'installed'});await this.refresh(signal);
  });};
 externalSetupOpenOfficial=async(id:ExternalRecommendationId)=>{this.admit();const r=EXTERNAL_RECOMMENDATIONS.find(r=>r.id===id);if(!r)throw Error('Unknown official documentation');await this.host.openOfficial(r.docsUrl);};
 externalSetupLogin=async(id:string,rev:number)=>{this.admit(rev);const c=this.selected(id);if(c.identity!=='verified')throw Error('Unverified identity');return this.begin('auth-required',async signal=>{await this.host.launchLogin(id,signal);await this.refresh(signal);});};
 externalSetupChooseModel=async(id:string,model:string,rev:number)=>{this.admit(rev);const c=this.selected(id);if(c.auth==='required'||!c.models.some(x=>x.id===model))throw Error('Choose a verified available model');return this.begin('model-required',async signal=>{await this.host.chooseModel(id,model,signal);await this.refresh(signal);});};
 externalSetupVerify=async(id:string,rev:number)=>{this.admit(rev);const c=this.selected(id);if(!externalCandidateCanVerify(c))throw Error('Complete identity, login and model selection first');
  return this.begin('mcp-checking',async signal=>{const fresh=await this.host.verify(id,signal);signal.throwIfAborted();if(fresh.candidateId!==id||fresh.selectedModel!==c.selectedModel)throw Error('Binding changed; rescan');this.put(fresh);});};
 externalSetupCancel=async(operationId:string)=>{if(!this.op||this.state.operationId!==operationId||this.completing)throw Error('Operation is no longer cancellable');this.change({cancelRequested:true});this.op.abort();return this.externalSetupStatus();};
 externalSetupContinue=async(id:string,rev:number)=>{this.admit(rev);const c=this.selected(id);if(!externalCandidateReady(c)||this.state.phase!=='ready')throw Error('Agent is not ready');
  const op=new AbortController();this.op=op;this.change({busy:true,operationId:randomUUID(),phase:'mcp-checking'});try{this.persist();const fresh=await (this.host.recheck?.bind(this.host)??this.host.verify.bind(this.host))(id,op.signal);op.signal.throwIfAborted();
   if(fresh.candidateId!==id||fresh.selectedModel!==c.selectedModel||!externalCandidateReady(fresh))throw Error('Readiness changed; rescan or reconfigure');
   this.completing=true;const result=await this.host.complete(id,c.selectedModel!,op.signal);op.signal.throwIfAborted();
   if(result.candidateId!==id||result.provider!==c.runtimeId||result.model!==c.selectedModel||!Number.isSafeInteger(result.bindingGeneration)||result.bindingGeneration<1)throw Error('Binding receipt mismatch');this.put(fresh);return result;
  }catch(e){this.change({phase:op.signal.aborted?'cancelled':'failed',error:e instanceof Error?e.message:'Activation failed'});throw e;}
  finally{this.completing=false;this.op=undefined;this.change({busy:false,operationId:undefined,cancelRequested:false});this.persist();}};
}
