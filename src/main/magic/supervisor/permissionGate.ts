/** Trusted main-frame user send routing. Every request grants one bounded model
 * turn (handoff additionally grants one named project turn). No model receives
 * this approval token or can change mode. Ordinary discuss has read-only tools. */
import {randomUUID} from 'node:crypto';
import type {NativeProviderBinding} from '../../../shared/providerProfiles';
import {providerModelOptionId} from '../../../shared/providerProfiles';
import type {ProjectWorkspaceRef} from '../../../shared/projectWorkspace';
import type {HomeSession,WorkbenchInput,WorkbenchResult,WorkbenchProposal} from './workbench';
export type WorkbenchMode='auto'|'discuss'|'create'|'brief'|'handoff'|'reference-import';
export interface WorkbenchRequest {sessionId:string;prompt:string;mode:WorkbenchMode;modelSelection:string;selectedWorkspaceId?:string;expectedRevision?:string}
export interface WorkbenchApprovalCard{scope:Exclude<WorkbenchMode,'auto'|'discuss'>;proposal?:string;providerId:string;model:string;projectName?:string;workspaceId?:string;revision?:string;maxTurns:1|2;prompt:string}
export interface PermissionHost {
 getHome:(id:string)=>HomeSession|undefined;
 assertBinding:(binding:NativeProviderBinding)=>void;
 resolveWorkspace:(id:string)=>ProjectWorkspaceRef;
 isIdle:()=>boolean;
 approve:(card:Readonly<WorkbenchApprovalCard>)=>Promise<boolean>;
 run:(input:WorkbenchInput)=>Promise<WorkbenchResult>;
}
const modes=new Set<WorkbenchMode>(['auto','discuss','create','brief','handoff','reference-import']);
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
  if(!home||providerModelOptionId(home.binding.providerId,home.binding.model)!==input.modelSelection)throw Error('Reload the conversation’s current selected provider/model');
  if(this.active||!this.host.isIdle())throw Error('Workbench busy');
  this.host.assertBinding(home.binding);
  const writeTarget=['brief','handoff','reference-import'].includes(input.mode);
  if((input.mode==='create'||input.mode==='auto')&&(input.selectedWorkspaceId||input.expectedRevision))throw Error('Create is not a write to an existing project');
  if(writeTarget&&(!input.selectedWorkspaceId||!input.expectedRevision))throw Error('Choose exact saved project and revision for this action');
  if(!input.selectedWorkspaceId&&input.expectedRevision)throw Error('Revision without project');
  const target=input.selectedWorkspaceId?this.host.resolveWorkspace(input.selectedWorkspaceId):undefined;
  if(target&&input.expectedRevision!==target.revision)throw Error('Project revision changed; refresh and choose again');
  if(input.mode==='reference-import'&&(!target?.managed||!(/https:\/\//.test(input.prompt))))throw Error('Choose a managed project and literal HTTPS reference');
  const grant={id:randomUUID(),sessionId:home.id,expires:this.now()+120000,cancelled:false,consumed:false};this.active=grant;
  let planned=false;
  const denied=():WorkbenchResult=>({ok:false,homeSessionId:home.id,summary:planned?'Action proposal not authorized. The read-only planning turn ran, but no write turn or project edit was started.':'Cancelled or authorization expired; no model was called.',state:'cancelled'});
  const assertSameBinding=()=>{
    const fresh=this.host.getHome(home.id);
    if(!fresh||fresh.binding.providerId!==home.binding.providerId||fresh.binding.model!==home.binding.model||fresh.binding.revision!==home.binding.revision||(fresh.bindingVersion??0)!==(home.bindingVersion??0))throw Error('Conversation model binding changed');
    this.host.assertBinding(fresh.binding);
  };
  try{
   if(input.mode==='auto'){
    // One explicit Send authorizes only a read/plan turn. A model may suggest
    // scope but cannot grant it; the separate native confirmation owns that.
    grant.consumed=true;
    const plan=await this.host.run({sessionId:home.id,prompt:input.prompt,autoProposal:true,allowCreate:false,allowBrief:false,allowHandoff:false,allowReferenceImport:false});
    if(!plan.ok||!plan.proposal||plan.state!=='complete')return plan;
    planned=true;
    const p=plan.proposal;
    if(plan.homeSessionId!==home.id||!['create','brief','handoff','reference-import'].includes(p.mode)||!bounded(p.plan,500)||!bounded(p.projectName,100))throw Error('Invalid action proposal');
    let proposed:WorkbenchProposal;
    if(p.mode==='create'){
      if(p.workspaceId!==undefined||p.revision!==undefined)throw Error('Create proposal cannot target existing project');
      proposed={mode:p.mode,projectName:p.projectName,plan:p.plan};
    }else{
      if(!bounded(p.workspaceId,200)||!bounded(p.revision,200))throw Error('Missing exact proposed workspace/revision');
      const ref=this.host.resolveWorkspace(p.workspaceId);
      if(ref.revision!==p.revision||ref.displayName!==p.projectName)throw Error('Proposed project changed; ask again');
      if(p.mode==='reference-import'&&(!ref.managed||!(/https:\/\//.test(input.prompt))))throw Error('No literal user-authorized HTTPS source');
      proposed={mode:p.mode,workspaceId:ref.workspaceId,revision:ref.revision,projectName:ref.displayName,plan:p.plan};
    }
    if(this.active!==grant||grant.cancelled||!this.host.isIdle())return denied();
    assertSameBinding();
    // New bounded confirmation window only after real planning completed.
    // No second-model request without native user acceptance.
    grant.consumed=false;grant.expires=this.now()+120000;
    const card:WorkbenchApprovalCard={scope:proposed.mode,providerId:home.binding.providerId,model:home.binding.model,
      projectName:proposed.projectName,workspaceId:proposed.workspaceId,revision:proposed.revision,maxTurns:proposed.mode==='handoff'?2:1,prompt:input.prompt.slice(0,500),proposal:proposed.plan};
    if(!await this.host.approve(Object.freeze(card)))return denied();
    if(this.active!==grant||grant.cancelled||grant.consumed||this.now()>=grant.expires)return denied();
    assertSameBinding();
    if(!this.host.isIdle())throw Error('Workbench became busy');
    if(proposed.workspaceId&&this.host.resolveWorkspace(proposed.workspaceId).revision!==proposed.revision)throw Error('Proposed project changed before authorization completed');
    grant.consumed=true;
    return await this.host.run({sessionId:home.id,prompt:input.prompt,approvedProposal:proposed,selectedWorkspaceId:proposed.workspaceId,expectedRevision:proposed.revision,
      allowCreate:proposed.mode==='create',allowBrief:proposed.mode==='brief',allowHandoff:proposed.mode==='handoff',allowReferenceImport:proposed.mode==='reference-import'});
   }
   if(input.mode!=='discuss'){
    const card:WorkbenchApprovalCard={scope:input.mode,providerId:home.binding.providerId,model:home.binding.model,projectName:target?.displayName,workspaceId:target?.workspaceId,revision:target?.revision,maxTurns:input.mode==='handoff'?2:1,prompt:input.prompt.slice(0,500)};
    if(!await this.host.approve(Object.freeze(card)))return denied();
   }
   // Explicit user Send with visible selected model is a one-use read grant.
   // No modal repeated for read-only chat. No auto renew, retry or fallback.
   if(this.active!==grant||grant.cancelled||grant.consumed||this.now()>=grant.expires)return denied();
   assertSameBinding();if(!this.host.isIdle())throw Error('Workbench became busy');
   if(target&&this.host.resolveWorkspace(target.workspaceId).revision!==target.revision)throw Error('Project changed before authorization completed');
   grant.consumed=true;
   return await this.host.run({sessionId:home.id,prompt:input.prompt,selectedWorkspaceId:target?.workspaceId,expectedRevision:target?.revision,
    allowCreate:input.mode==='create',allowBrief:input.mode==='brief',allowHandoff:input.mode==='handoff',allowReferenceImport:input.mode==='reference-import'});
  }finally{if(this.active===grant)this.active=undefined;}
 }
}
