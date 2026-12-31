import type {ComposerTurnAttachments} from '../../../shared/composerAttachments';
/** Trusted main-frame user send routing. Every request grants one bounded model
 * turn (handoff additionally grants one named project turn). No model receives
 * this approval token or can change mode. Ordinary discuss has read-only tools. */
import {randomUUID} from 'node:crypto';
import type {NativeProviderBinding} from '../../../shared/providerProfiles';
import {providerModelOptionId} from '../../../shared/providerProfiles';
import type {ProjectWorkspaceRef} from '../../../shared/projectWorkspace';
import type {HomeNoticeKind} from '../../../shared/homeNotifications';
import {directNewProjectName} from './directCreate';
import type {HomeSession,WorkbenchInput,WorkbenchResult,WorkbenchProposal} from './workbench';
export type WorkbenchMode='auto'|'discuss'|'create'|'brief'|'handoff'|'reference-import';
export interface WorkbenchRequest {composerAttachments?:ComposerTurnAttachments;sessionId:string;prompt:string;mode:WorkbenchMode;modelSelection:string;selectedWorkspaceId?:string;expectedRevision?:string}
export interface WorkbenchApprovalCard{scope:Exclude<WorkbenchMode,'auto'|'discuss'>;proposal?:string;providerId:string;model:string;projectName?:string;workspaceId?:string;revision?:string;maxTurns:1|2;prompt:string}
export interface PermissionHost {
 getHome:(id:string)=>HomeSession|undefined;
 assertBinding:(binding:NativeProviderBinding)=>void;
 resolveWorkspace:(id:string)=>ProjectWorkspaceRef;
 isIdle:()=>boolean;
 approve:(card:Readonly<WorkbenchApprovalCard>)=>Promise<boolean>;
 reportAuthorization?:(homeId:string,pending:boolean)=>void;
 run:(input:WorkbenchInput)=>Promise<WorkbenchResult>;
 /** Local, synchronous, one-shot host action. No model or external service. */
 createDirect?:(home:HomeSession,prompt:string,name:string)=>WorkbenchResult;
 statusReply?:(homeId:string,prompt:string)=>WorkbenchResult|undefined;
 prepareTextAttachments?:(home:HomeSession,input:ComposerTurnAttachments,isCurrent:()=>boolean)=>Promise<string>;
 notify?:(homeId:string,requestId:string,kind:HomeNoticeKind,afterMessages:number)=>void;
}
const modes=new Set<WorkbenchMode>(['auto','discuss','create','brief','handoff','reference-import']);
const fields=new Set(['sessionId','prompt','mode','modelSelection','selectedWorkspaceId','expectedRevision','composerAttachments']);
function bounded(v:unknown,n:number):v is string{return typeof v==='string'&&!!v.trim()&&v.length<=n;}
export class WorkbenchPermissionGate {
 private active?:{id:string;sessionId:string;expires:number;cancelled:boolean;consumed:boolean};
 constructor(private readonly host:PermissionHost,private readonly now=Date.now){}
 revoke(sessionId:string){if(!this.active||this.active.sessionId!==sessionId||this.active.consumed)return false;this.active.cancelled=true;return true;}
 isPending(){return !!this.active;}
 async submit(raw:WorkbenchRequest):Promise<WorkbenchResult>{
  if(!raw||typeof raw!=='object'||Object.keys(raw).some(k=>!fields.has(k))||!modes.has(raw.mode)||!bounded(raw.sessionId,200)||!bounded(raw.prompt,8000)||!bounded(raw.modelSelection,500)||(raw.selectedWorkspaceId!==undefined&&!bounded(raw.selectedWorkspaceId,200))||(raw.expectedRevision!==undefined&&!bounded(raw.expectedRevision,200)))throw Error('Invalid explicit workbench scope');
  // Snapshot fields now, not a mutable caller object after an approval dialog.
  const input=structuredClone(raw);if(input.mode==='handoff'&&(input.prompt.length>4000||/[\u0000-\u0008\u000b-\u001f\u007f]/.test(input.prompt)))throw Error('剪辑任务请使用不超过4000字符的明确指令。');const home=this.host.getHome(input.sessionId);
  if(!home||providerModelOptionId(home.binding.providerId,home.binding.model)!==input.modelSelection)throw Error('Reload the conversation’s current selected provider/model');
  if(!input.composerAttachments&&(input.mode==='auto'||input.mode==='discuss')&&!input.selectedWorkspaceId&&!input.expectedRevision){const status=this.host.statusReply?.(home.id,input.prompt);if(status)return status;}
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
  let planned=false,received=false,attachmentContext:string|undefined;
  const notify=(kind:HomeNoticeKind)=>{if(kind==='received')received=true;try{this.host.notify?.(home.id,grant.id,kind,home.messages.length+1);}catch{/* not permission */}};
  const complete=(result:WorkbenchResult)=>{if(!result.taskId&&(result.state==='failed'||result.state==='cancelled'))notify(result.state);return result;};
  const denied=():WorkbenchResult=>{notify('not-authorized');return {ok:false,homeSessionId:home.id,summary:input.mode==='handoff'&&/[\p{Script=Han}]/u.test(input.prompt)?'已取消或授权已过期，未派出导演任务，也未调用模型。':planned?'Action proposal not authorized. The read-only planning turn ran, but no write turn or project edit was started.':'Cancelled or authorization expired; no model was called.',state:'cancelled'};};
  const assertSameBinding=()=>{
    const fresh=this.host.getHome(home.id);
    if(!fresh||fresh.binding.providerId!==home.binding.providerId||fresh.binding.model!==home.binding.model||fresh.binding.revision!==home.binding.revision||(fresh.bindingVersion??0)!==(home.bindingVersion??0))throw Error('Conversation model binding changed');
    this.host.assertBinding(fresh.binding);
  };
  const approve=async(card:WorkbenchApprovalCard)=>{
    this.host.reportAuthorization?.(home.id,true);
    try{return await this.host.approve(Object.freeze(card));}
    finally{this.host.reportAuthorization?.(home.id,false);}
  };
  try{
   if(input.composerAttachments){if(!this.host.prepareTextAttachments||!['auto','discuss'].includes(input.mode)||!Array.isArray(input.composerAttachments.ids)||!input.composerAttachments.ids.length)throw Error('Attachments are only available in the native Auto/discuss route.');attachmentContext=await this.host.prepareTextAttachments(home,input.composerAttachments,()=>{try{assertSameBinding();return this.active===grant&&!grant.cancelled&&!grant.consumed&&this.now()<grant.expires&&this.host.isIdle();}catch{return false;}});assertSameBinding();}
   if(!attachmentContext&&(input.mode==='auto'||input.mode==='create')&&this.host.createDirect){
    const name=directNewProjectName(input.prompt);
    if(name){
     if(this.active!==grant||grant.cancelled||grant.consumed||this.now()>=grant.expires)return denied();
     assertSameBinding();if(!this.host.isIdle())throw Error('Workbench became busy');
     grant.consumed=true;return this.host.createDirect(home,input.prompt,name);
    }
   }
   if(input.mode==='auto'){
    // One explicit Send authorizes only a read/plan turn. A model may suggest
    // scope but cannot grant it; the separate native confirmation owns that.
    grant.consumed=true;notify('received');
    const plan=await this.host.run({sessionId:home.id,prompt:input.prompt,attachmentContext,autoProposal:true,allowCreate:false,allowBrief:false,allowHandoff:false,allowReferenceImport:false});
    if(!plan.ok||!plan.proposal||plan.state!=='complete')return complete(plan);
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
      projectName:proposed.projectName,workspaceId:proposed.workspaceId,revision:proposed.revision,maxTurns:1,prompt:input.prompt.slice(0,500),proposal:proposed.plan};
    if(!await approve(card))return denied();
    if(this.active!==grant||grant.cancelled||grant.consumed||this.now()>=grant.expires)return denied();
    assertSameBinding();
    if(!this.host.isIdle())throw Error('Workbench became busy');
    if(proposed.workspaceId&&this.host.resolveWorkspace(proposed.workspaceId).revision!==proposed.revision)throw Error('Proposed project changed before authorization completed');
    grant.consumed=true;notify('approved');
    return complete(await this.host.run({sessionId:home.id,prompt:input.prompt,approvedProposal:proposed,selectedWorkspaceId:proposed.workspaceId,expectedRevision:proposed.revision,
      allowCreate:proposed.mode==='create',allowBrief:proposed.mode==='brief',allowHandoff:proposed.mode==='handoff',allowSpecialists:proposed.mode==='handoff',allowReferenceImport:proposed.mode==='reference-import'}));
   }
   if(input.mode!=='discuss'){
    const card:WorkbenchApprovalCard={scope:input.mode,providerId:home.binding.providerId,model:home.binding.model,projectName:target?.displayName,workspaceId:target?.workspaceId,revision:target?.revision,maxTurns:1,prompt:input.mode==='handoff'?input.prompt:input.prompt.slice(0,500)};
    if(!await approve(card))return denied();
   }
   // Explicit user Send with visible selected model is a one-use read grant.
   // No modal repeated for read-only chat. No auto renew, retry or fallback.
   if(this.active!==grant||grant.cancelled||grant.consumed||this.now()>=grant.expires)return denied();
   assertSameBinding();if(!this.host.isIdle())throw Error('Workbench became busy');
   if(target&&this.host.resolveWorkspace(target.workspaceId).revision!==target.revision)throw Error('Project changed before authorization completed');
   grant.consumed=true;if(input.mode!=='discuss')notify('approved');else notify('received');
   return complete(await this.host.run({sessionId:home.id,prompt:input.prompt,attachmentContext,manualHandoffGrant:input.mode==='handoff'?grant.id:undefined,selectedWorkspaceId:target?.workspaceId,expectedRevision:target?.revision,
    allowCreate:input.mode==='create',allowBrief:input.mode==='brief',allowHandoff:input.mode==='handoff',allowSpecialists:input.mode==='handoff',allowReferenceImport:input.mode==='reference-import'}));
  }catch(e){if(received)notify('failed');throw e;}finally{if(this.active===grant)this.active=undefined;}
 }
}
