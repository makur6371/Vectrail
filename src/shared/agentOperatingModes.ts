/** R16 migration candidate: product-level setup/readiness, not turn admission.
 * Runtime installers and role-specific hosts still enforce exact policy,
 * integrity, lease, scope, consent, selected provider and model each turn.
 * This contract has no filesystem, provider/network or settings side effects. */
import type {FullPiRuntimeStatus} from './fullPiRuntimeTypes';
import type {AgentProviderStatus,AgentRuntimeId} from './agentTypes';
import type {ProviderDirectory} from './providerProfiles';
import {eligibleSetupRuntime} from './agentOnboarding';
import {isRuntimeId} from './agentRuntimes';

export type ProductAgentMode='external'|'internal-full';
export type InternalModeState='unknown'|'install-blocked'|'install-required'|'activation-required'|'repair-required'|'model-required'|'credential-unlock-required'|'ready';
export type InternalModeReadiness={
  state:InternalModeState;
  selectedFullRetained:boolean;
  runtimeAvailableForExplicitAction:boolean;
  modelSelectionReady:boolean;
  busy:boolean;
};
export type ExternalModeReadiness={
  state:'unknown'|'connector-disabled'|'not-ready'|'ready';
  eligible:AgentRuntimeId[];
};
export interface ProductAgentReadinessInput {
  /** Current host read-only status: proof here is advisory, not validation of file bytes. */
  full?: FullPiRuntimeStatus;
  directory?: ProviderDirectory;
  connectorEnabled?:boolean;
  externalStatuses?:Partial<Record<AgentRuntimeId,AgentProviderStatus>>;
  /** Host actually has a runTurn adapter, not just a discovered executable. */
  adapterRuntimeIds?:readonly AgentRuntimeId[];
}
export interface ProductAgentReadiness {
  internal:InternalModeReadiness;
  external:ExternalModeReadiness;
  /** True for a configured path; host must still revalidate every action. */
  directorModes:ProductAgentMode[];
  /** Current R15 external bridge serves project directors only; never infer
   * global supervisor support merely from installed external CLI. */
  homeMode:'internal-full'|'unavailable';
  projectAccess:'always';
  repairSettingsAccess:'always';
}
const usableCredential=(s:unknown)=>s==='configured'||s==='session-only'||s==='not-required';
function internalReadiness(full?:FullPiRuntimeStatus,directory?:ProviderDirectory):InternalModeReadiness{
  const selectedFullRetained=full?.selected==='full-sdk';
  const current=directory?.selected;
  const profile=current?directory?.profiles.find(p=>p.id===current.providerId&&p.enabled&&p.models.includes(current.model)):undefined;
  const modelSelectionReady=!!profile&&usableCredential(profile.credentialStatus)&&(profile.credentialStatus!=='not-required'||profile.authKind==='none-loopback');
  const base={selectedFullRetained,modelSelectionReady,busy:full?.busy===true};
  if(!full||full.selected==='unknown') return {...base,state:'unknown',runtimeAvailableForExplicitAction:false};
  // Never migrate a previously selected full runtime to lightweight or another
  // Agent. Incomplete or policy-blocked full state stays selected, repairable.
  if(selectedFullRetained){
    if(full.runtimeIntegrityFailed||!full.platformVerified||!full.activationAllowed||!full.activeVersion||full.activeVersion!==full.sdkVersion)
      return {...base,state:'repair-required',runtimeAvailableForExplicitAction:false};
    if(profile?.credentialStatus==='locked')return {...base,state:'credential-unlock-required',runtimeAvailableForExplicitAction:true};
    if(!modelSelectionReady)return {...base,state:'model-required',runtimeAvailableForExplicitAction:true};
    return {...base,state:'ready',runtimeAvailableForExplicitAction:true};
  }
  // Legacy 'minimal' is not a product mode. Keep legacy storage untouched until
  // an explicit full activation; it means "internal is not activated" here.
  if(full.candidateAvailable&&full.activationAllowed&&full.platformVerified)return {...base,state:'activation-required',runtimeAvailableForExplicitAction:false};
  if(full.downloadAllowed&&full.platformVerified)return {...base,state:'install-required',runtimeAvailableForExplicitAction:false};
  return {...base,state:'install-blocked',runtimeAvailableForExplicitAction:false};
}
function externalReadiness(input:ProductAgentReadinessInput):ExternalModeReadiness{
 if(input.connectorEnabled===undefined)return {state:'unknown',eligible:[]};
 if(!input.connectorEnabled)return {state:'connector-disabled',eligible:[]};
 if(!input.externalStatuses||!input.adapterRuntimeIds)return {state:'unknown',eligible:[]};
 const eligible=[...new Set(input.adapterRuntimeIds)].filter(id=>{
   if(!isRuntimeId(id))return false;const status=input.externalStatuses?.[id];
   return !!status&&status.provider===id&&eligibleSetupRuntime(status);
 });
 return {state:eligible.length?'ready':'not-ready',eligible};
}
export function productAgentReadiness(input:ProductAgentReadinessInput):ProductAgentReadiness{
 const internal=internalReadiness(input.full,input.directory),external=externalReadiness(input);
 const directorModes:ProductAgentMode[]=[];
 if(external.state==='ready')directorModes.push('external');
 if(internal.state==='ready'&&!internal.busy)directorModes.push('internal-full');
 return {internal,external,directorModes,homeMode:directorModes.includes('internal-full')?'internal-full':'unavailable',projectAccess:'always',repairSettingsAccess:'always'};
}
/** Automatic means suggest only. No setting writes, installs, provider selection
 * or execution authorization. Unknown recent external activity stays unknown. */
export function recommendProductAgentMode(readiness:ProductAgentReadiness,activity:Readonly<Partial<Record<AgentRuntimeId,number>>>={}):{kind:'keep-current-full'|'external'|'choice'|'configure-full'|'blocked';candidates:AgentRuntimeId[]}{
 const available=readiness.external.eligible;
 if(readiness.internal.selectedFullRetained&&readiness.internal.state==='ready')return {kind:'keep-current-full',candidates:available};
 const familiar=available.filter(id=>(activity[id]??0)>=2);
 if(familiar.length)return {kind:'external',candidates:familiar};
 if(available.length)return {kind:readiness.internal.state==='install-blocked'||readiness.internal.state==='repair-required'?'external':'choice',candidates:available};
 if(['install-required','activation-required','model-required','credential-unlock-required'].includes(readiness.internal.state))return {kind:'configure-full',candidates:[]};
 return {kind:'blocked',candidates:[]};
}
