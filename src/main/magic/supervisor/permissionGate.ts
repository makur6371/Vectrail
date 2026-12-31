/** Trusted main-frame user send routing. Every request grants one bounded model
 * turn (handoff additionally grants one named project turn). No model receives
 * this approval token or can change mode. Ordinary discuss has read-only tools. */
import {randomUUID} from 'node:crypto';
import type {NativeProviderBinding} from '../../../shared/providerProfiles';
import {providerModelOptionId} from '../../../shared/providerProfiles';
import type {ProjectWorkspaceRef} from '../../../shared/projectWorkspace';
import type {HomeSession,WorkbenchInput,WorkbenchResult} from './workbench';
export type WorkbenchMode='discuss'|'create'|'brief'|'handoff'|'reference-import';
export interface WorkbenchRequest {sessionId:string;prompt:string;mode:WorkbenchMode;modelSelection:string;selectedWorkspaceId?:string;expectedRevision?:string}
export interface WorkbenchApprovalCard{scope:Exclude<WorkbenchMode,'discuss'>;providerId:string;model:string;projectName?:string;workspaceId?:string;revision?:string;maxTurns:1|2;prompt:string}
export interface PermissionHost {
 getHome:(id:string)=>HomeSession|undefined;
 assertBinding:(binding:NativeProviderBinding)=>void;
 resolveWorkspace:(id:string)=>ProjectWorkspaceRef;
 isIdle:()=>boolean;
 approve:(card:Readonly<WorkbenchApprovalCard>)=>Promise<boolean>;
 run:(input:WorkbenchInput)=>Promise<WorkbenchResult>;
}
const modes=new Set<WorkbenchMode>(['discuss','create','brief','handoff','reference-import']);
const fields=new Set(['sessionId','prompt','mode','modelSelection','selectedWorkspaceId','expectedRevision']);
function bounded(v:unknown,n:number):v is string{return typeof v==='string'&&!!v.trim()&&v.length<=n;}
export class WorkbenchPermissionGate {
 private active?:{id:string;sessionId:string;expires:number;cancelled:boolean;consumed:boolean};
 constructor(private readonly host:PermissionHost,private readonly now=Date.now){}
 revoke(sessionId:string){if(!this.active||this.active.sessionId!==sessionId||this.active.consumed)return false;this.active.cancelled=true;return true;}
 isPending(){return !!this.active;}
 async submit(raw:WorkbenchRequest):Promise<WorkbenchResult>{
  if(!raw||typeof raw!=='object'||Object.keys(raw).some(k=>!fields.has(k))||!modes.has(raw.mode)||!bounded(raw.sessionId,200)||!bounded(raw.prompt,8000)||!bounded(raw.modelSelection,500)||(raw.selectedWorkspaceId!==undefined&&!bounded(raw.selectedWorkspaceId,200))||(raw.expectedRevision!==undefined&&!bounded(raw.expectedRevision,200)))throw Error('Invalid explicit workbench scope');
  // Snapshot fields now, not a mutable caller object after an approval dialog.
  const input=structuredClone(raw);const home=this.host.getHome(input.sessionId);
  if(!home||providerModelOptionId(home.binding.providerId,home.binding.model)!==input.modelSelection)throw Error('Select the conversation’s original provider/model or create a new conversation');
  if(this.active||!this.host.isIdle())throw Error('Workbench busy');
  this.host.assertBinding(home.binding);
  const writeTarget=['brief','handoff','reference-import'].includes(input.mode);
  if(input.mode==='create'&&(input.selectedWorkspaceId||input.expectedRevision))throw Error('Create is not a write to an existing project');
  if(writeTarget&&(!input.selectedWorkspaceId||!input.expectedRevision))throw Error('Choose exact saved project and revision for this action');
  if(!input.selectedWorkspaceId&&input.expectedRevision)throw Error('Revision without project');
  const target=input.selectedWorkspaceId?this.host.resolveWorkspace(input.selectedWorkspaceId):undefined;
  if(target&&input.expectedRevision!==target.revision)throw Error('Project revision changed; refresh and choose again');
  if(input.mode==='reference-import'&&(!target?.managed||!(/https:\/\//.test(input.prompt))))throw Error('Choose a managed project and literal HTTPS reference');
  const grant={id:randomUUID(),sessionId:home.id,expires:this.now()+120000,cancelled:false,consumed:false};this.active=grant;
  const denied=():WorkbenchResult=>({ok:false,homeSessionId:home.id,summary:'Cancelled or authorization expired; no model was called.',state:'cancelled'});
  try{
   if(input.mode!=='discuss'){
    const card:WorkbenchApprovalCard={scope:input.mode,providerId:home.binding.providerId,model:home.binding.model,projectName:target?.displayName,workspaceId:target?.workspaceId,revision:target?.revision,maxTurns:input.mode==='handoff'?2:1,prompt:input.prompt.slice(0,500)};
    if(!await this.host.approve(Object.freeze(card)))return denied();
   }
   // Explicit user Send with visible selected model is a one-use read grant.
   // No modal repeated for read-only chat. No auto renew, retry or fallback.
   if(this.active!==grant||grant.cancelled||grant.consumed||this.now()>=grant.expires)return denied();
   this.host.assertBinding(home.binding);if(!this.host.isIdle())throw Error('Workbench became busy');
   if(target&&this.host.resolveWorkspace(target.workspaceId).revision!==target.revision)throw Error('Project changed before authorization completed');
   grant.consumed=true;
   return await this.host.run({sessionId:home.id,prompt:input.prompt,selectedWorkspaceId:target?.workspaceId,expectedRevision:target?.revision,
    allowCreate:input.mode==='create',allowBrief:input.mode==='brief',allowHandoff:input.mode==='handoff',allowReferenceImport:input.mode==='reference-import'});
  }finally{if(this.active===grant)this.active=undefined;}
 }
}
