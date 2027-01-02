import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {AgentProviderStatus,AgentRuntimeId,ExternalAgentBinding,ExternalAgentReadiness} from '../../shared/agentTypes';

export interface ExternalOwnedInstall {
 runtimeId:'opencode'|'qwen';
 version:string;
 binaryPath:string;
 argsPrefix:string[];
 root:string;
 receiptHash:string;
}
export interface ExternalLaunchTarget {binaryPath:string;argsPrefix:string[]}
const digest=(o:unknown)=>crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');
const absoluteFile=(p:string)=>{
 if(!path.isAbsolute(p)||/\.(cmd|bat|ps1)$/i.test(p))throw Error('Unsafe executable path');
 const real=fs.realpathSync(p);if(real!==path.resolve(p)||!fs.statSync(real).isFile())throw Error('Noncanonical executable path');return real;
};
/** Hash exact executable and every script entry. No arbitrary shell invocation. */
export async function externalExecutableIdentity(target:ExternalLaunchTarget):Promise<string|undefined>{
 try{
  const paths=[absoluteFile(target.binaryPath),...target.argsPrefix.map(absoluteFile)], hashes=[];
  for(const file of paths){
   const before=fs.statSync(file,{bigint:true}),hash=crypto.createHash('sha256');
   for await(const chunk of fs.createReadStream(file))hash.update(chunk as Buffer);
   const after=fs.statSync(file,{bigint:true});
   if(before.dev!==after.dev||before.ino!==after.ino||before.size!==after.size||before.mtimeNs!==after.mtimeNs)return;
   hashes.push(hash.digest('hex'));
  }
  // Compatible with vendor OpenCode V2 exact binary identity contract.
  return target.argsPrefix.length?digest({binaryPath:paths[0],sha256:hashes[0],argsPrefix:paths.slice(1),entrySha256:hashes.slice(1)}):digest({binaryPath:paths[0],sha256:hashes[0],argsPrefix:[]});
 }catch{return;}
}
export function externalCandidateId(runtimeId:AgentRuntimeId,version:string,identity:string):string{
 return digest({runtimeId,version,identity});
}
export function deriveExternalReadiness(status:AgentProviderStatus):ExternalAgentReadiness{
 const provided=status.readiness;
 if(!status.installed)return {stage:'missing'};
 if(!status.invocable)return {stage:status.version?'version-unsupported':'discovered'};
 const versionVerified=Boolean(status.version&&status.executableIdentity&&status.candidateId);
 if(!versionVerified)return {stage:'discovered'};
 if(status.authKnown!==true)return {stage:'auth-unknown',versionVerified,...(status.configured&&status.models.length?{modelCatalogVerified:true}: {})};
 if(!status.loggedIn&&!(status.runtimeId==='opencode'&&status.configured&&status.models.length))return {stage:'auth-required',versionVerified};
 if(!status.models.length)return {stage:'auth-unknown',versionVerified,authVerified:true};
 // A model catalog proves no model execution. Only native/vendor protocol
 // handshake evidence may elevate availability; never infer MCP from adapter existence.
 const mcpVerified=provided?.mcpVerified===true;
 return {stage:mcpVerified?'mcp-verified':'model-known',versionVerified,authVerified:status.loggedIn,modelCatalogVerified:true,mcpVerified};
}
export function createExternalBinding(status:AgentProviderStatus, target:ExternalLaunchTarget, model:string,configGeneration:number,options:{verificationOnly?:boolean;recipientFingerprint?:string;resumeVerified?:boolean}={}):ExternalAgentBinding{
 if(!status.runtimeId||(!options.verificationOnly&&status.readiness?.stage!=='mcp-verified'&&status.readiness?.stage!=='editing-verified')||(!options.verificationOnly&&status.turnSupported!==true)||(options.verificationOnly&&!status.verificationSupported)||!status.executableIdentity||!status.candidateId||!status.binaryPath||!status.version||!Number.isSafeInteger(configGeneration)||configGeneration<1||!status.models.some(m=>m.id===model))throw Error('External Agent model and MCP readiness are not verified.');
 const fields={runtimeId:status.runtimeId,version:status.version,executableIdentity:status.executableIdentity,binaryPath:status.binaryPath,resolvedLaunchTarget:{binaryPath:target.binaryPath,argsPrefix:[...target.argsPrefix]},providerModel:model,configGeneration,candidateId:status.candidateId,recipientFingerprint:options.recipientFingerprint??digest({unverified:status.candidateId}),resumeVerified:options.resumeVerified===true,...(options.verificationOnly?{verificationOnly:true}:{})};
 return {...fields,bindingId:digest(fields)};
}
export function sameExternalBinding(a:ExternalAgentBinding,b:ExternalAgentBinding):boolean{
 return a.bindingId===b.bindingId&&a.runtimeId===b.runtimeId&&a.version===b.version&&a.executableIdentity===b.executableIdentity&&a.binaryPath===b.binaryPath&&a.resolvedLaunchTarget.binaryPath===b.resolvedLaunchTarget.binaryPath&&JSON.stringify(a.resolvedLaunchTarget.argsPrefix)===JSON.stringify(b.resolvedLaunchTarget.argsPrefix)&&a.providerModel===b.providerModel&&a.configGeneration===b.configGeneration&&a.candidateId===b.candidateId&&a.recipientFingerprint===b.recipientFingerprint&&a.resumeVerified===b.resumeVerified&&a.verificationOnly===b.verificationOnly;
}
/** Only the main installer feeds this. Require exact private root and files; no PATH mutation. */
export function checkedOwnedInstall(input:ExternalOwnedInstall):ExternalOwnedInstall{
 if(!['qwen','opencode'].includes(input.runtimeId)||!/^[0-9a-f]{64}$/.test(input.receiptHash)||!/^\d+\.\d+\.\d+$/.test(input.version)||!path.isAbsolute(input.root))throw Error('Invalid managed runtime receipt.');
 const root=fs.realpathSync(input.root);
 if(root!==path.resolve(input.root)||!fs.statSync(root).isDirectory())throw Error('Unsafe runtime root.');
 const files=[input.binaryPath,...input.argsPrefix].map(absoluteFile);
 for(const file of files){const rel=path.relative(root,file);if(!rel||rel.startsWith('..'+path.sep)||rel==='..'||path.isAbsolute(rel))throw Error('Runtime entry escapes managed install.');}
 if(input.runtimeId==='opencode'&&input.argsPrefix.length||input.runtimeId==='qwen'&&input.argsPrefix.length!==1)throw Error('Unsupported managed launch layout.');
 return {...input,root,binaryPath:files[0],argsPrefix:files.slice(1)};
}

/** Hash only app-owned non-auth configuration (not credentials) into a route-change marker. */
export async function privateProfileRecipient(root:string,files:readonly string[]):Promise<string|undefined>{
 try{
  if(fs.realpathSync(root)!==path.resolve(root)||!fs.lstatSync(root).isDirectory())return;
  const parts=[];
  for(const leaf of files){
   const p=path.join(root,leaf);
   if(!fs.existsSync(p)){parts.push([leaf,'absent']);continue;}
   const real=fs.realpathSync(p),st=fs.lstatSync(p);
   if(real!==p||!st.isFile()||st.size>2*1024*1024)return;
   const hash=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(p))hash.update(chunk as Buffer);
   parts.push([leaf,hash.digest('hex')]);
  }
  return digest({root,parts});
 }catch{return;}
}
export function verificationKey(binding:ExternalAgentBinding):string{
 return digest({candidateId:binding.candidateId,model:binding.providerModel,generation:binding.configGeneration,recipient:binding.recipientFingerprint});
}
