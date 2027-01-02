import {externalRoleBinding,sameExternalBinding,makeBoundWorkbenchRequest,type ExternalWorkbenchBinding,type ExternalWorkbenchRuntime} from '../externalWorkbenchRuntime';
import {runExternalRoleTurn} from '../externalRoleRunner';
import type {CliRuntimeAdapter} from '../cliAdapters';
/** Actual sequential/parallel scoped Pi worker orchestration. No project writes. */
import {randomUUID,createHash} from 'node:crypto';
import {configuredFullPiScope,requireFullPiRuntime} from '../fullPiSession';
import { runNativeAgentScope } from '../nativeAgent';
import { acquireNativeProvider,bindNativeProvider } from '../../providerProfiles';
import type {NativeProviderBinding} from '../../../shared/providerProfiles';
import type {MCPToolDefinition} from '../../mcp/tools';
import {ROLE_SKILLS,roleContext,type SpecialistRole,type SpecialistSnapshot} from './roles';
import {validateArtifact,type SpecialistArtifact} from './plans';
export type AttemptStatus='queued'|'running'|'proposed'|'failed'|'cancelled'|'conflict';
export interface SpecialistAttempt{role:SpecialistRole;sessionId:string;attemptId:string;status:AttemptStatus;artifact?:SpecialistArtifact;progress?:string;startedAt?:number}
export interface SpecialistEvent{groupId:string;role:SpecialistRole;sessionId:string;attemptId:string;status:AttemptStatus;progress?:string}
export interface UserGroupGrant{
 /** Main process only: explicit user-selected model/account and upper bounds.
  * Not provided by any model, and not a monetary billing guarantee. */
 binding:NativeProviderBinding;externalBinding?:ExternalWorkbenchBinding;roles:readonly SpecialistRole[];maxParallel:number;maxTasks:number;approvalId:string;
}
const text={type:'string'},num={type:'number'};
const opSchemas:Record<SpecialistRole,Record<string,unknown>>={
 subtitle:{segmentId:text,start:num,end:num,text},
 audio:{clipId:text,gainDb:num},
 motion:{resourceId:text,clipId:text,start:num,end:num},
 material:{assetId:text,start:num,end:num,sourceStart:num,scale:{type:'number',description:'Explicit bounded overlay scale .05..1; supply x and y too.'},x:{type:'number',description:'Normalized center offset -.5..+.5'},y:{type:'number',description:'Normalized center offset -.5..+.5'}}
};
function toolsFor(role:SpecialistRole):MCPToolDefinition[]{
 const s=ROLE_SKILLS[role],props=opSchemas[role];
 return [
  {name:s.readTool,title:s.label+' read facts',description:'Read only your role-specific authorized project facts.',inputSchema:{type:'object',properties:{},required:[],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}},
  {name:s.submitTool,title:s.label+' submit proposal',description:'Submit one bounded structured proposal; this does not edit the timeline.',inputSchema:{type:'object',properties:{summary:{type:'string'},operations:{type:'array',maxItems:30,items:{type:'object',properties:props,required:Object.keys(props).filter(k=>role!=='material'||!['scale','x','y'].includes(k)),additionalProperties:false}}},required:['summary','operations'],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}}
 ];
}
const opaque=(workspace:string,role:SpecialistRole)=>'specialist-'+createHash('sha256').update(JSON.stringify([workspace,role])).digest('hex').slice(0,28);
export class SpecialistCoordinator {
 readonly groupId=randomUUID();
 private readonly attempts=new Map<SpecialistRole,SpecialistAttempt>();
 private readonly usedApprovals=new Set<string>();
 private listeners=new Set<(event:SpecialistEvent)=>void>();
 private abort?:AbortController;
 private stopped=false;
 private executing=false;
 private readonly snapshot:SpecialistSnapshot;
 private externalAttempt=0;
 constructor(snapshot:SpecialistSnapshot,private readonly isCurrent:()=>boolean,private readonly roleBudgetMs=90000,private readonly externalRuntime?:ExternalWorkbenchRuntime){this.snapshot=structuredClone(snapshot);}
 onEvent(cb:(e:SpecialistEvent)=>void){this.listeners.add(cb);return()=>this.listeners.delete(cb);}
 list(){return [...this.attempts.values()].map(a=>structuredClone(a));}
 private publish(a:SpecialistAttempt,status:AttemptStatus,progress?:string){a.status=status;a.progress=progress;for(const cb of this.listeners){try{cb({groupId:this.groupId,role:a.role,sessionId:a.sessionId,attemptId:a.attemptId,status,progress});}catch{/* observer */}}}
 private approve(grant:UserGroupGrant,roles:readonly SpecialistRole[]){
  if(!grant.approvalId||this.usedApprovals.has(grant.approvalId)||!Number.isInteger(grant.maxParallel)||grant.maxParallel<1||grant.maxParallel>2||
   !Number.isInteger(grant.maxTasks)||grant.maxTasks<roles.length||grant.maxTasks>4||!roles.length||
   new Set(roles).size!==roles.length||roles.some(r=>!Object.prototype.hasOwnProperty.call(ROLE_SKILLS,r)||!grant.roles.includes(r)))throw Error('Explicit bounded specialist authorization required');
  if(!this.isCurrent())throw Error('Project revision changed');
  if(this.externalRuntime){
    const b=grant.externalBinding;
    if(!b||!sameExternalBinding(b,this.externalRuntime.activeBinding())||grant.binding.providerId!==b.runtimeId||grant.binding.model!==b.providerModel||grant.binding.revision!==b.configGeneration)throw Error('External specialist binding changed.');
  }else{if(grant.externalBinding)throw Error('External specialist runtime unavailable.');bindNativeProvider(undefined,grant.binding);}
  this.usedApprovals.add(grant.approvalId);
 }
 stop(){if(!this.executing)return false;this.stopped=true;this.abort?.abort();return true;}
 async run(roles:readonly SpecialistRole[],grant:UserGroupGrant){
  if(!this.externalRuntime)requireFullPiRuntime();
  if(this.executing||this.attempts.size)throw Error('Specialist group already started');
  this.approve(grant,roles);
  for(const role of roles)this.attempts.set(role,{role,sessionId:opaque(this.snapshot.workspaceId,role),attemptId:randomUUID(),status:'queued'});
  for(const a of this.attempts.values())this.publish(a,'queued');
  return this.execute([...this.attempts.values()],grant);
 }
 /** Retry only a failed/cancelled role with a fresh explicit user approval.
  * Stable specialist session identity; new attempt, same immutable snapshot. */
 async retry(role:SpecialistRole,grant:UserGroupGrant){
  if(!this.externalRuntime)requireFullPiRuntime();
  if(this.executing)throw Error('Group still running');
  const prior=this.attempts.get(role);
  if(!prior||!['failed','cancelled'].includes(prior.status))throw Error('Only an incomplete specialist can be retried');
  this.approve(grant,[role]);
  const attempt={role,sessionId:prior.sessionId,attemptId:randomUUID(),status:'queued' as const};
  this.attempts.set(role,attempt);
  return this.execute([attempt],grant);
 }
 private async execute(queue:SpecialistAttempt[],grant:UserGroupGrant){
  this.executing=true;this.stopped=false;const abort=new AbortController();this.abort=abort;
  let index=0;
  try{
   const worker=async()=>{while(index<queue.length){
    const a=queue[index++];
    if(this.stopped||abort.signal.aborted){this.publish(a,'cancelled');continue;}
    if(!this.isCurrent()){this.publish(a,'conflict');continue;}
    await this.runOne(a,grant,abort.signal);
   }};
   await Promise.all(Array.from({length:Math.min(grant.maxParallel,queue.length)},worker));
   return this.list();
  }finally{this.executing=false;this.abort=undefined;}
 }
 private async runOne(a:SpecialistAttempt,grant:UserGroupGrant,signal:AbortSignal){
  const binding=grant.binding,external=grant.externalBinding;
  let provider:ReturnType<typeof acquireNativeProvider>|undefined,proposal:SpecialistArtifact|undefined,read=false;
  a.startedAt=Date.now();this.publish(a,'running','started');
  try{
   if(this.externalRuntime){if(!external||!sameExternalBinding(external,this.externalRuntime.activeBinding())||!await this.externalRuntime.validateBinding(external)||signal.aborted||!this.isCurrent())throw Error('External specialist readiness changed.');}else provider=acquireNativeProvider(binding);
   const skill=ROLE_SKILLS[a.role];
   const turn:Parameters<typeof runNativeAgentScope>[0]={config:provider?.config as Parameters<typeof runNativeAgentScope>[0]['config'],fullSession:external?undefined:configuredFullPiScope('specialist',a.sessionId,binding),prompt:'Read your assigned facts, then submit one structured proposal. If inputs are missing, submit an empty operations array with an honest diagnosis.'+(this.snapshot.userBrief?'\nUser creative request (apply only within your existing role, authorized facts and tools): '+this.snapshot.userBrief:''),
    systemPrompt:'Specialist identity: '+skill.label+'; role '+skill.role+'; skill version '+skill.version+'. '+skill.system,
    history:[],signal,executionBudget:{initialMs:this.roleBudgetMs,maximumMs:this.roleBudgetMs,progressExtensionMs:0},completeAfterTool:name=>name===skill.submitTool&&!!proposal,isCurrentProject:()=>this.isCurrent()&&!signal.aborted,tools:toolsFor(a.role),
    onTool:e=>this.publish(a,'running',e.name+':'+e.status),
    callTool:async(name,args)=>{
     if(signal.aborted||!this.isCurrent())throw Error('Specialist stale or cancelled');
     if(name===skill.readTool){if(read||Object.keys(args).length)throw Error('Read assigned facts once without extra arguments');read=true;return [{type:'text',text:JSON.stringify(roleContext(this.snapshot,a.role))}];}
     if(name===skill.submitTool){if(!read||proposal)throw Error('Read first and submit once');proposal=validateArtifact(a.role,args,this.snapshot,a.sessionId,a.attemptId);return [{type:'text',text:JSON.stringify({accepted:true,status:'proposal_only'})}];}
     throw Error('Tool not allowed for specialist');
    }
   };
   const result=external&&this.externalRuntime?await (async()=>{
    const defs=toolsFor(a.role),names=defs.map(t=>t.name),deadline=Date.now()+this.roleBudgetMs,attempt=++this.externalAttempt;
    const current=()=>this.isCurrent()&&!signal.aborted&&sameExternalBinding(external,this.externalRuntime!.activeBinding());
    return runExternalRoleTurn({
      scope:{binding:externalRoleBinding(external),role:'specialist',specialistRole:a.role,workspaceId:this.snapshot.workspaceId,revision:this.snapshot.revision,logicalSessionId:a.sessionId,attemptId:a.attemptId,roleAllowedTools:names,deadline,approval:{id:grant.approvalId,maxToolCalls:2,allowedTools:names}},
      tools:defs,signal,isCurrent:current,callTool:async(name,args)=>{const blocks=await turn.callTool(name,args);if(blocks.some(b=>b.type!=='text'))throw Error('Only scoped text facts are allowed');return blocks.map(b=>({type:'text' as const,text:(b as {text:string}).text}));},
      onTool:e=>this.publish(a,'running',e.name+':'+e.status),mcp:this.externalRuntime!.mcp,
      adapter:{id:external.runtimeId,discoverStatus:async()=>{throw Error('Use verified setup status');},runTurn:req=>this.externalRuntime!.runBoundTurn(external,makeBoundWorkbenchRequest(external,req,{role:'specialist',workspaceId:this.snapshot.workspaceId,revision:this.snapshot.revision,logicalSessionId:a.sessionId,attempt,allowedTools:names,deadline}))} as CliRuntimeAdapter,
      currentPrompt:turn.prompt,systemPrompt:turn.systemPrompt
    });
   })():await runNativeAgentScope(turn);
   if(signal.aborted||this.stopped){this.publish(a,'cancelled');return;}
   if(!this.isCurrent()){this.publish(a,'conflict');return;}
   if(!result.ok||!proposal){this.publish(a,'failed',('timedOut' in result&&result.timedOut)?'专项达到独立时间预算，未提交有效结构化提案；未重试。':'未收到经验证的结构化提案；未重试。');return;}
   a.artifact=proposal;this.publish(a,'proposed','Verified proposal ready');
  }catch{this.publish(a,signal.aborted?'cancelled':!this.isCurrent()?'conflict':'failed','Specialist could not complete');}
  finally{provider?.release();}
 }
}
