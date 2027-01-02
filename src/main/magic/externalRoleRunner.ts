import type {CliRuntimeAdapter} from './cliAdapters';
import type {ExternalAgentBinding,RoleMcpCapability,RoleMcpReceipt,RoleMcpRequest} from './roleMcp';

export interface ExternalRoleMcpPort {
  readonly listeningPort?:number;
  openRoleScope(request:RoleMcpRequest):RoleMcpCapability;
  closeRoleScope(token:string,cancelled?:boolean):Promise<RoleMcpReceipt>;
  verifyScopedMcp?(capabilityFile:string,signal:AbortSignal,expectedTools?:readonly string[]):Promise<boolean>;
}
export type ExternalRoleResume={
  binding:ExternalAgentBinding;
  logicalSessionId:string;
  /** Obtained from a prior successful external run of this exact binding. */
  externalSessionId:string;
};
export interface ExternalRoleRunInput extends RoleMcpRequest {
  adapter:CliRuntimeAdapter;
  mcp:ExternalRoleMcpPort;
  /** Current scoped user request only, not the raw historical native transcript. */
  currentPrompt:string;
  /** Trusted role instructions. */
  systemPrompt:string;
  resume?:ExternalRoleResume;
  onText?:(delta:string)=>void;
}
export type ExternalRoleRunResult={
  ok:boolean;cancelled:boolean;summary:string;error?:string;externalSessionId?:string;
  receipt:RoleMcpReceipt;modelCalls:'unknown';
};
const eq=(a:ExternalAgentBinding,b:ExternalAgentBinding)=>a.runtimeId===b.runtimeId&&a.executableIdentity===b.executableIdentity&&a.version===b.version&&a.providerModel===b.providerModel&&a.configGeneration===b.configGeneration;
const bounded=(x:unknown,max:number):x is string=>typeof x==='string'&&!!x.trim()&&x.length<=max;
const noReceipt=(cancelled=false):RoleMcpReceipt=>({closed:false,authenticated:false,calls:0,inFlight:0,failed:true,cancelled});
/** Main entrypoint for new EXTERNAL Home/specialist turns only.
 * No raw native history, credential copy, unbounded auto-approve or
 * fallback provider. Unlike native Full Pi, CLI model requests are not
 * counted or capped here; time, role tools and host authorization are.
 */
export async function runExternalRoleTurn(input:ExternalRoleRunInput):Promise<ExternalRoleRunResult>{
  const {adapter,mcp}=input;
  const scope=structuredClone(input.scope);
  const failure=(error:string,receipt=noReceipt(),cancelled=false):ExternalRoleRunResult=>({ok:false,cancelled,summary:error,error,receipt,modelCalls:'unknown'});
  const hostCurrent=()=>{try{return input.isCurrent()===true;}catch{return false;}};
  const now=Date.now();
  if(!scope||scope.role==='director'||adapter.id!==scope.binding.runtimeId||
     !Number.isInteger(mcp.listeningPort)||mcp.listeningPort!<1||mcp.listeningPort!>65535||
     !bounded(input.currentPrompt,12000)||!bounded(input.systemPrompt,20000)||scope.deadline<=now||
     scope.deadline>now+15*60_000||input.signal.aborted||!hostCurrent())return failure('External role context is not ready.');
  if(input.resume&&(scope.role==='specialist'||input.resume.logicalSessionId!==scope.logicalSessionId||
      !eq(input.resume.binding,scope.binding)||!bounded(input.resume.externalSessionId,500)))
    return failure('Start a new external role session; the original conversation has been retained.');
  // A separate abort scope is shared by CLI and role MCP and survives caller
  // cancellation. The adapter itself must honor abort and close its child.
  const abort=new AbortController();
  const cancel=()=>abort.abort();
  input.signal.addEventListener('abort',cancel,{once:true});
  const deadline=setTimeout(cancel,Math.max(0,scope.deadline-Date.now()));deadline.unref?.();
  const current=()=>!abort.signal.aborted&&Date.now()<scope.deadline&&hostCurrent();
  let capability:RoleMcpCapability|undefined;
  let result:Awaited<ReturnType<CliRuntimeAdapter['runTurn']>>|undefined;
  let observedExternalId:string|undefined,resolved:string|undefined;
  let error:string|undefined,receipt=noReceipt();
  try{
    if(!current())return failure('External role was cancelled before launch.',noReceipt(true),true);
    capability=mcp.openRoleScope({scope,tools:input.tools,signal:abort.signal,isCurrent:current,callTool:input.callTool,onTool:input.onTool});
    // Scope and approval objects are never interpolated or supplied to the
    // external process; the only capability is its private bridge file.
    const request:Parameters<CliRuntimeAdapter['runTurn']>[0]&{verifyScopedMcp?:(signal:AbortSignal)=>Promise<boolean>}={
      prompt:input.systemPrompt+'\n\nCURRENT AUTHORIZED USER REQUEST:\n'+input.currentPrompt,
      externalSessionId:input.resume?.externalSessionId,
      model:scope.binding.providerModel,
      mcpPort:mcp.listeningPort,mcpDraftCapabilityFile:capability.capabilityFile,
      autoApprove:false,signal:abort.signal,
      verifyScopedMcp:mcp.verifyScopedMcp?(signal)=>current()&&capability?mcp.verifyScopedMcp!(capability.capabilityFile,signal,scope.roleAllowedTools):Promise.resolve(false):undefined,
      callbacks:{
        onExternalSessionId:id=>{if(!bounded(id,500)||!current())return;if((observedExternalId&&observedExternalId!==id)||(input.resume&&input.resume.externalSessionId!==id)){error='External runtime changed its session identity unexpectedly.';abort.abort();return;}observedExternalId=id;},
        onResolvedModel:model=>{if(!bounded(model,500)||!current())return;resolved=model;if(model!==scope.binding.providerModel){error='External runtime reported a different model.';abort.abort();}},
        onAssistantDelta:delta=>{if(current()&&typeof delta==='string')input.onText?.(delta);},
        // Runtime-wide filesystem/command permissions are NOT granted by a
        // role scope. Only explicitly supported scoped MCP tools are usable.
        requestApproval:async()=> 'declined'
      }
    };
    result=await adapter.runTurn(request);
    if(error){/* preserve an earlier identity/model mismatch */}
    else if(!current()||result.cancelled)error='External role was stopped or its scope changed.';
    else if(!result.ok)error='External role did not complete. No automatic retry was made.';
    else if((resolved!==undefined&&resolved!==scope.binding.providerModel)||(result.resolvedModel!==undefined&&result.resolvedModel!==scope.binding.providerModel))
      error='External runtime reported a different model. No successful role receipt was issued.';
    else if(result.externalSessionId!==undefined&&observedExternalId!==undefined&&result.externalSessionId!==observedExternalId)
      error='External runtime changed its session identity unexpectedly.';
    else if(input.resume&&(result.externalSessionId??observedExternalId)!==input.resume.externalSessionId)
      error='External runtime did not verify continuation of the original session.';
  }catch{
    // Runtime errors can include sensitive config details; send only a bounded
    // generic message here. Runtime-owned local diagnostics may be inspected
    // by the user under their own authority.
    error='The authorized external role could not be completed.';
  }finally{
    clearTimeout(deadline);input.signal.removeEventListener('abort',cancel);
    if(capability)receipt=await mcp.closeRoleScope(capability.token,abort.signal.aborted||Boolean(result?.cancelled));
  }
  const cancelled=abort.signal.aborted||receipt.cancelled||Boolean(result?.cancelled);
  if(cancelled||!current()||error||!receipt.closed||!receipt.authenticated||receipt.inFlight!==0||receipt.failed||!result?.ok)
    return failure(error??(cancelled?'External role was cancelled.':undefined)??'The scoped MCP connection did not complete.',receipt,cancelled);
  const externalSessionId=result.externalSessionId??observedExternalId;
  if((scope.role==='home'&&!externalSessionId)||(externalSessionId!==undefined&&!bounded(externalSessionId,500)))return failure('External runtime returned an invalid session identity.',receipt);
  return {ok:true,cancelled:false,summary:typeof result.summary==='string'?result.summary.slice(0,20000):'',...(externalSessionId?{externalSessionId}:{}),receipt,modelCalls:'unknown'};
}
