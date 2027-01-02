import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import type {AgentRuntimeId} from '../../shared/agentTypes';
import type {AdapterTurnRequest,AdapterTurnResult} from './cliAdapters';
import type {ExternalRoleMcpPort} from './externalRoleRunner';
/** Host only. Never serialize into renderer state, model prompts or legacy history. */
export type ExternalWorkbenchBinding={runtimeId:AgentRuntimeId;executableIdentity:string;version:string;providerModel:string;configGeneration:number;bindingId:string;candidateId:string;recipientFingerprint:string;resumeVerified:boolean;binaryPath:string;resolvedLaunchTarget:{binaryPath:string;argsPrefix:string[]}};
export type ExternalWorkbenchTurnScope={role:'supervisor'|'director'|'specialist';workspaceId?:string;revision?:string;logicalSessionId:string;attempt:number;allowedTools:readonly string[];deadline:number;issuedCapability?:string};
export type BoundWorkbenchRequest=AdapterTurnRequest&{externalBinding:ExternalWorkbenchBinding;externalScopeId:string;roleAllowedTools:readonly string[];scope:ExternalWorkbenchTurnScope;resumeApproved?:boolean;verifyScopedMcp?:(signal:AbortSignal)=>Promise<boolean>};
/** Only called by main-held role/Director scope, never with renderer data. */
export function makeBoundWorkbenchRequest(binding:ExternalWorkbenchBinding,request:AdapterTurnRequest,scope:ExternalWorkbenchTurnScope,approvedResume=false):BoundWorkbenchRequest{
 if(!scope.logicalSessionId||!Number.isSafeInteger(scope.attempt)||scope.attempt<1||scope.deadline<=Date.now()||!scope.allowedTools.length||new Set(scope.allowedTools).size!==scope.allowedTools.length||request.model!==binding.providerModel||request.autoApprove||request.signal.aborted||request.externalSessionId&&!binding.resumeVerified&&!approvedResume)throw Error('Invalid bound external turn scope');
 return {...request,externalBinding:structuredClone(binding),externalScopeId:scope.logicalSessionId,roleAllowedTools:[...scope.allowedTools],scope:structuredClone(scope),autoApprove:false,resumeApproved:approvedResume};
}
export interface ExternalWorkbenchRuntime {
 activeBinding():ExternalWorkbenchBinding|undefined;
 validateBinding(binding:ExternalWorkbenchBinding):Promise<boolean>;
 runBoundTurn(binding:ExternalWorkbenchBinding,request:BoundWorkbenchRequest):Promise<AdapterTurnResult>;
 approveContinuation?(scope:ExternalContinuationScope):Promise<boolean>;
 mcp:ExternalRoleMcpPort;
}
export function sameExternalBinding(a:ExternalWorkbenchBinding|undefined,b:ExternalWorkbenchBinding|undefined):boolean{
 return !!a&&!!b&&a.runtimeId===b.runtimeId&&a.executableIdentity===b.executableIdentity&&a.version===b.version&&a.providerModel===b.providerModel&&a.configGeneration===b.configGeneration&&a.bindingId===b.bindingId&&a.candidateId===b.candidateId&&a.recipientFingerprint===b.recipientFingerprint&&a.resumeVerified===b.resumeVerified&&a.binaryPath===b.binaryPath&&a.resolvedLaunchTarget?.binaryPath===b.resolvedLaunchTarget?.binaryPath&&JSON.stringify(a.resolvedLaunchTarget?.argsPrefix)===JSON.stringify(b.resolvedLaunchTarget?.argsPrefix);
}
export function requireExternalBinding(runtime:ExternalWorkbenchRuntime,selected?:{provider:string;model?:string}):ExternalWorkbenchBinding{
 const b=runtime.activeBinding();
 if(!b||!b.bindingId||!b.candidateId||typeof b.recipientFingerprint!=='string'||!b.recipientFingerprint||typeof b.resumeVerified!=='boolean'||!Number.isSafeInteger(b.configGeneration)||b.configGeneration<1||!b.providerModel||!b.executableIdentity||!b.version||!b.binaryPath||!b.resolvedLaunchTarget||selected&&(selected.provider!==b.runtimeId||selected.model!==undefined&&selected.model!==b.providerModel))throw Error('Select and verify an external Agent in setup first.');
 return structuredClone(b);
}
export function externalRoleBinding(b:ExternalWorkbenchBinding){return {runtimeId:b.runtimeId,version:b.version,providerModel:b.providerModel,executableIdentity:b.executableIdentity,configGeneration:String(b.configGeneration)};}
/** Separate per-conversation sidecar. Old native/public archive bytes never need
 * rewriting to make a retired binding executable. New records are create-only. */
export class ExternalBindingStore {
 constructor(private readonly root:string){}
 private file(id:string){if(typeof id!=='string'||!id||id.length>200)throw Error('Invalid session identity');return path.join(this.root,createHash('sha256').update(id).digest('hex')+'.json');}
 save(id:string,binding:ExternalWorkbenchBinding){
  fs.mkdirSync(this.root,{recursive:true,mode:0o700});const current=this.get(id);if(current){if(!sameExternalBinding(current,binding))throw Error('External session binding cannot be replaced');return;}
  const file=this.file(id),tmp=file+'.'+randomUUID()+'.tmp';let fd:number|undefined;
  try{fd=fs.openSync(tmp,'wx',0o600);fs.writeFileSync(fd,JSON.stringify({version:1,id,binding}));fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.linkSync(tmp,file);}
  finally{if(fd!==undefined)fs.closeSync(fd);try{fs.unlinkSync(tmp);}catch{/* absent */}}
 }
 get(id:string):ExternalWorkbenchBinding|undefined{
  const file=this.file(id);let stat:fs.Stats;
  try{stat=fs.lstatSync(file);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return;throw e;}
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>32768)throw Error('External binding metadata unavailable');
  const data=JSON.parse(fs.readFileSync(file,'utf8'));if(data.version!==1||data.id!==id||!sameExternalBinding(data.binding,data.binding)||!data.binding.resolvedLaunchTarget)throw Error('Invalid external binding metadata');
  return data.binding;
 }
}

export type ExternalContinuationScope={binding:ExternalWorkbenchBinding;logicalSessionId:string;nativeSessionId:string;role:'supervisor'|'director';signal:AbortSignal};
/** Main-owned, process-local authority. Only callers with a durable successful
 * receipt may ask for continuation. No renderer value is accepted as approval. */
export class ExternalContinuationAuthority {
 private grants=new Map<string,{binding:ExternalWorkbenchBinding;nativeSessionId:string;expires:number}>();
 clear(role:ExternalContinuationScope['role'],id:string){this.grants.delete(role+':'+id);}
 async authorize(runtime:ExternalWorkbenchRuntime,scope:ExternalContinuationScope):Promise<boolean>{
  const {binding,role,logicalSessionId,nativeSessionId,signal}=scope,key=role+':'+logicalSessionId;
  const current=async()=>!signal.aborted&&sameExternalBinding(binding,runtime.activeBinding())&&await runtime.validateBinding(binding)&&!signal.aborted&&sameExternalBinding(binding,runtime.activeBinding());
  if(!logicalSessionId||!nativeSessionId||nativeSessionId.length>500||!await current()){this.clear(role,logicalSessionId);throw Error('External continuation binding changed.');}
  if(binding.resumeVerified)return false;
  const old=this.grants.get(key);
  if(old&&old.expires>Date.now()&&old.nativeSessionId===nativeSessionId&&sameExternalBinding(old.binding,binding))return true;
  this.clear(role,logicalSessionId);
  if(!runtime.approveContinuation||!await runtime.approveContinuation(scope)||!await current())throw Error('Native conversation continuation was not approved.');
  this.grants.set(key,{binding:structuredClone(binding),nativeSessionId,expires:Date.now()+15*60_000});return true;
 }
}
/** An ID issued before success is not sufficient evidence. This durable marker
 * is written interrupted before contacting the provider, ready only after
 * actual scoped success. A crash, cancel or failed finalization blocks resume. */
export class ExternalContinuationReceiptStore {
 constructor(private readonly root:string){}
 private file(id:string){return path.join(this.root,createHash('sha256').update(id).digest('hex')+'.json');}
 ready(id:string,b:ExternalWorkbenchBinding,nativeSessionId:string){try{const f=this.file(id),stat=fs.lstatSync(f);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>32768)return false;const r=JSON.parse(fs.readFileSync(f,'utf8'));return r.id===id&&r.nativeSessionId===nativeSessionId&&r.state==='ready'&&sameExternalBinding(r.binding,b);}catch{return false;}}
 write(id:string,binding:ExternalWorkbenchBinding,nativeSessionId:string|undefined,state:'ready'|'interrupted'){
  fs.mkdirSync(this.root,{recursive:true,mode:0o700});const file=this.file(id),tmp=file+'.'+randomUUID()+'.tmp';let fd:number|undefined;
  try{fd=fs.openSync(tmp,'wx',0o600);fs.writeFileSync(fd,JSON.stringify({id,binding,nativeSessionId,state}));fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.renameSync(tmp,file);}finally{if(fd!==undefined)fs.closeSync(fd);try{fs.unlinkSync(tmp);}catch{}}
 }
}
