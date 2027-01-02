import type {AgentModelOption,AgentProviderStatus,AgentProviderId,AgentRuntimeId} from './agentTypes';
import type {PluginSummary} from './djiTypes';

/** External-only setup. Existing runtime IDs are preserved; new adapters add
 * their identifiers in agentTypes before product integration. */
export type ExternalRecommendationId='opencode'|'qwen'|'codebuddy';
export type ExternalRuntimeId=AgentRuntimeId|ExternalRecommendationId;
export const EXTERNAL_RECOMMENDATIONS=[
 {id:'opencode',label:'OpenCode',docsUrl:'https://opencode.ai/docs/',zh:'开源多模型 CLI',en:'Open source, many models'},
 {id:'qwen',label:'Qwen Code',docsUrl:'https://qwenlm.github.io/qwen-code-docs/zh/users/quickstart/',zh:'千问原生终端与国内账号',en:'Qwen terminal and account'},
 {id:'codebuddy',label:'CodeBuddy Code',docsUrl:'https://www.codebuddy.cn/docs/cli/installation',zh:'腾讯原生终端与账号',en:'Tencent terminal and account'},
] as const;
export interface ExternalRuntimeCandidate{
 candidateId:string;runtimeId:ExternalRuntimeId;label:string;version?:string;
 identity:'verified'|'unknown'|'mismatch';configured:boolean;auth:'verified'|'required'|'unknown';
 models:AgentModelOption[];selectedModel?:string;modelReadiness:'ready'|'known'|'missing'|'unknown';
 mcpReadiness:'verified'|'unverified'|'failed';turnSupported:boolean;verificationSupported?:boolean;checkedAt:number;error?:string;
}
/** Version presence, login, model metadata and MCP handshake are independent.
 * No stage derives a successful model call or completed edit from metadata. */
export function externalCandidateReady(c?:ExternalRuntimeCandidate):boolean {
 return !!c&&c.identity==='verified'&&c.configured&&c.auth==='verified'&&c.turnSupported&&
  c.modelReadiness==='ready'&&!!c.selectedModel&&c.models.some(m=>m.id===c.selectedModel)&&c.mcpReadiness==='verified';
}
export function externalCandidateCanVerify(c?:ExternalRuntimeCandidate):boolean{
 return !!c&&c.identity==='verified'&&(c.verificationSupported===true||c.turnSupported)&&c.auth!=='required'&&!!c.selectedModel&&c.models.some(m=>m.id===c.selectedModel)&&(c.modelReadiness==='known'||c.modelReadiness==='ready');
}
export type ExternalInstallPhase='awaiting-approval'|'downloading'|'verifying'|'extracting'|'installing'|'installed';
export interface ExternalInstallProgress {
 phase:ExternalInstallPhase;bytesDone?:number;bytesTotal?:number;filesDone?:number;filesTotal?:number;
}
export type ExternalSetupPhase='idle'|'scanning'|'selection-required'|'installing'|'installed'|'identity-required'|'auth-required'|'model-required'|'mcp-checking'|'mcp-required'|'ready'|'failed'|'cancelled';
export type ExternalSetupRecommendation={
 id:ExternalRecommendationId;label:string;version?:string;platform:string;arch:string;
 sources:Array<{id:string;label:string;bytes?:number}>;automatic:boolean;docsUrl:string;
};
export interface ExternalSetupSnapshot{
 revision:number;phase:ExternalSetupPhase;busy:boolean;operationId?:string;
 candidates:ExternalRuntimeCandidate[];recommendations:ExternalSetupRecommendation[];
 selectedCandidateId?:string;selectedRuntimeId?:ExternalRuntimeId;install?:ExternalInstallProgress;
 error?:string;/** Recovered operation record is guidance, never an authorization. */interrupted?:boolean;cancelRequested?:boolean;
}
export interface ExternalSetupCompletion{
 provider:ExternalRuntimeId;model:string;candidateId:string;bindingGeneration:number;
 plugins:PluginSummary[];statuses:Record<AgentProviderId,AgentProviderStatus>;
}
export interface ExternalSetupBridge{
 externalSetupStatus:()=>Promise<ExternalSetupSnapshot>;
 externalSetupScan:()=>Promise<ExternalSetupSnapshot>;
 externalSetupSelect:(candidateId:string,expectedRevision:number)=>Promise<ExternalSetupSnapshot>;
 externalSetupInstall:(runtimeId:ExternalRecommendationId,expectedRevision:number,sourceId?:string)=>Promise<ExternalSetupSnapshot>;
 externalSetupOpenOfficial:(runtimeId:ExternalRecommendationId)=>Promise<void>;
 externalSetupLogin:(candidateId:string,expectedRevision:number)=>Promise<ExternalSetupSnapshot>;
 externalSetupChooseModel:(candidateId:string,modelId:string,expectedRevision:number)=>Promise<ExternalSetupSnapshot>;
 externalSetupVerify:(candidateId:string,expectedRevision:number)=>Promise<ExternalSetupSnapshot>;
 externalSetupCancel:(operationId:string)=>Promise<ExternalSetupSnapshot>;
 externalSetupContinue:(candidateId:string,expectedRevision:number)=>Promise<ExternalSetupCompletion>;
}
export function externalCandidatePhase(c?:ExternalRuntimeCandidate):ExternalSetupPhase{
 if(!c)return 'selection-required';
 if(c.identity!=='verified'||!c.turnSupported)return 'identity-required';
 if(c.auth==='required'||(c.auth==='unknown'&&!externalCandidateCanVerify(c)))return 'auth-required';
 if(!['known','ready'].includes(c.modelReadiness)||!c.selectedModel||!c.models.some(m=>m.id===c.selectedModel))return 'model-required';
 return externalCandidateReady(c)?'ready':'mcp-required';
}
const bounded=(x:unknown)=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
export function actualProgressCount(done?:number,total?:number):{done:number;total:number}|undefined{
 return typeof done==="number"&&typeof total==="number"&&bounded(done)&&bounded(total)&&total>0&&done<=total?{done,total}:undefined;
}

/** Boot routing relies only on current activation, never old localStorage markers. */
export function externalSetupPresentation(activationRequired:boolean,workspaceMode:'home'|'agent'|'edit',manualOpen:boolean,dismissedForBrowsing:boolean):'home'|'dialog'|'hidden'{
 if(manualOpen)return 'dialog';if(!activationRequired)return 'hidden';return workspaceMode==='home'?'home':dismissedForBrowsing?'hidden':'dialog';
}
