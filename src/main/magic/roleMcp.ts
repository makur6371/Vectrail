/**
 * Main-owned per-turn MCP capabilities for external Home/specialist Agents.
 * Director editing still uses the existing isolated magic-draft capability.
 * This module is not a process sandbox: external CLI filesystem/network
 * permissions remain the user's runtime's responsibility.
 */
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface ExternalAgentBinding {
  runtimeId:string;
  executableIdentity:string;
  version:string;
  providerModel:string;
  configGeneration:string;
}
export type ExternalRole='home'|'director'|'specialist';
export type SpecialistScopeRole='subtitle'|'motion'|'audio'|'material';
export interface ExternalRoleApproval {
  /** Host-issued, never read from model/renderer tool data. */
  id:string;
  maxToolCalls:number;
  allowedTools:readonly string[];
}
export interface ExternalTurnScope {
  binding:ExternalAgentBinding;
  logicalSessionId:string;
  role:ExternalRole;
  specialistRole?:SpecialistScopeRole;
  workspaceId?:string;
  revision?:string;
  attemptId:string;
  roleAllowedTools:readonly string[];
  deadline:number;
  approval:ExternalRoleApproval;
}
export interface RoleMcpDefinition {
  name:string;
  title:string;
  description:string;
  inputSchema:Record<string,unknown>;
  annotations:{readOnlyHint:boolean;destructiveHint:boolean;openWorldHint:boolean};
}
export type RoleMcpContent={type:'text';text:string};
export interface RoleMcpRequest {
  scope:ExternalTurnScope;
  tools:readonly RoleMcpDefinition[];
  signal:AbortSignal;
  /** Must revalidate provider, identity, host lease and current project/revision. */
  isCurrent:()=>boolean;
  callTool:(name:string,args:Record<string,unknown>,signal:AbortSignal)=>Promise<RoleMcpContent[]>;
  onTool?:(event:{name:string;id:string;status:'running'|'done'|'error'})=>void;
}
export interface RoleMcpCapability {readonly token:string;readonly capabilityFile:string}
export interface RoleMcpReceipt {
  closed:boolean;authenticated:boolean;calls:number;inFlight:number;failed:boolean;cancelled:boolean;
}
interface RoleRpc {id?:unknown;method?:string;params?:Record<string,unknown>}
type RpcReply=Record<string,unknown>|null;
type Routed={handled:true;reply:RpcReply}|{handled:false};
interface ActiveRole extends RoleMcpCapability {
  scope:ExternalTurnScope;
  tools:Map<string,RoleMcpDefinition>;
  request:RoleMcpRequest;
  abort:AbortController;
  parentAbort:()=>void;
  timer:ReturnType<typeof setTimeout>;
  authenticated:boolean;
  listed:boolean;
  calls:number;
  returnedBytes:number;
  inFlight:number;
  revoked:boolean;
  failed:boolean;
  cancelled:boolean;
  finish?:()=>void;
  done?:Promise<void>;
  closing?:Promise<RoleMcpReceipt>;
}
const HOME_TOOLS=new Set([
  'workspace_list','workspace_list_media','workspace_task_status','workspace_list_artifacts','workspace_environment_status',
  'workspace_create','workspace_write_brief','workspace_handoff','workspace_propose_action','workspace_import_reference',
  'discover_import_capability','list_plugins','inspect_ffmpeg','get_workspace_preferences','list_editing_resources',
  'get_editing_resource','inspect_model_inventory','web_fetch_public','web_search_public'
]);
const SPECIALIST_TOOLS:Record<SpecialistScopeRole,readonly string[]>={
  subtitle:['read_subtitle_facts','propose_subtitle_plan'],
  audio:['read_audio_facts','propose_audio_plan'],
  motion:['read_motion_facts','propose_motion_plan'],
  material:['read_material_facts','propose_material_plan'],
};
const MAX_SCOPE_MS=15*60_000;
const MAX_SCOPE_TOOLS=48;
const MAX_RESULT_BYTES=128*1024;
const MAX_TOTAL_RESULT_BYTES=512*1024;
const MAX_ARGUMENT_BYTES=64*1024;
const MAX_OPEN_ROLES=2;
const MAX_ATTEMPTS=8192;
const bounded=(x:unknown,n=500):x is string=>typeof x==='string'&&!!x.trim()&&x.length<=n&&!/[\u0000-\u001f\u007f]/.test(x);
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
function safeArguments(value:unknown,depth=0,budget={nodes:0}):boolean {
  if(depth>16||++budget.nodes>10000)return false;
  if(value===null||typeof value==='boolean'||typeof value==='string')return true;
  if(typeof value==='number')return Number.isFinite(value);
  if(Array.isArray(value))return value.every(v=>safeArguments(v,depth+1,budget));
  if(record(value))return Object.entries(value).every(([key,val])=>!['__proto__','prototype','constructor'].includes(key)&&safeArguments(val,depth+1,budget));
  return false;
}
const sameSet=(left:readonly string[],right:readonly string[])=>left.length===right.length&&new Set(left).size===left.length&&new Set(right).size===right.length&&left.every(x=>right.includes(x));
function validateScope(req:RoleMcpRequest,now:number):ExternalTurnScope {
  const s=req.scope,b=s?.binding,a=s?.approval;
  if(!s||!b||!a||!['home','specialist'].includes(s.role)||
    ![b.runtimeId,b.executableIdentity,b.version,b.providerModel,b.configGeneration,s.logicalSessionId,s.attemptId,a.id].every(x=>bounded(x,500))||
    ['cloud','local'].includes(b.runtimeId)||!Number.isSafeInteger(s.deadline)||s.deadline<=now||s.deadline>now+MAX_SCOPE_MS||
    !Number.isInteger(a.maxToolCalls)||a.maxToolCalls<1||a.maxToolCalls>MAX_SCOPE_TOOLS||
    !Array.isArray(s.roleAllowedTools)||!Array.isArray(a.allowedTools)||!Array.isArray(req.tools)||!s.roleAllowedTools.length||s.roleAllowedTools.length>MAX_SCOPE_TOOLS||
    !sameSet(s.roleAllowedTools,a.allowedTools)||!sameSet(s.roleAllowedTools,req.tools.map(t=>t.name)))throw Error('Invalid main-owned external role authorization.');
  if((s.workspaceId===undefined)!==(s.revision===undefined)||(s.workspaceId!==undefined&&(!bounded(s.workspaceId,200)||!bounded(s.revision,200))))throw Error('Invalid external project scope.');
  const approved=s.role==='home'?HOME_TOOLS:(s.specialistRole&&Object.prototype.hasOwnProperty.call(SPECIALIST_TOOLS,s.specialistRole)?new Set(SPECIALIST_TOOLS[s.specialistRole]):undefined);
  if(!approved||s.roleAllowedTools.some(name=>!approved.has(name))||
    (s.role==='home'&&s.specialistRole!==undefined)||
    (s.role==='specialist'&&(!s.workspaceId||a.maxToolCalls!==2||s.roleAllowedTools.length!==2||!sameSet(s.roleAllowedTools,SPECIALIST_TOOLS[s.specialistRole!]))))
    throw Error('Tool does not belong to this external role.');
  for(const t of req.tools)if(!bounded(t.name,100)||!bounded(t.title,200)||typeof t.description!=='string'||!t.description.trim()||t.description.length>8000||!record(t.inputSchema)||!record(t.annotations))throw Error('Invalid role tool definition.');
  // Copy only expected non-secret binding fields, never spread unknown fields.
  return {binding:{runtimeId:b.runtimeId,executableIdentity:b.executableIdentity,version:b.version,providerModel:b.providerModel,configGeneration:b.configGeneration},
    logicalSessionId:s.logicalSessionId,role:s.role,...(s.specialistRole?{specialistRole:s.specialistRole}:{}),...(s.workspaceId?{workspaceId:s.workspaceId,revision:s.revision}:{}),
    attemptId:s.attemptId,roleAllowedTools:[...s.roleAllowedTools],deadline:s.deadline,approval:{id:a.id,maxToolCalls:a.maxToolCalls,allowedTools:[...a.allowedTools]}};
}
const denied=(id:unknown):RpcReply=>({jsonrpc:'2.0',id:id??null,error:{code:-32001,message:'External role capability is unavailable, expired or not authorized.'}});
const success=(id:unknown,result:unknown):RpcReply=>({jsonrpc:'2.0',id:id??null,result});
function cleanupFile(capabilityFile:string){try{fs.unlinkSync(capabilityFile);}catch{/* in-memory revocation is authoritative */}try{fs.rmdirSync(path.dirname(capabilityFile));}catch{/* only our private directory */}}
/** Host-only. Never hands out caller-controlled tokens or stores credentials,
 * raw transcript data, or an external CLI's global configuration. */
export class RoleMcpBroker {
  private readonly roles=new Map<string,ActiveRole>();
  private readonly usedAttempts=new Set<string>();
  constructor(private readonly enterDataWrite:()=>void|(()=>void)=()=>{},private readonly now=()=>Date.now()){}
  hasPending():boolean{return [...this.roles.values()].some(r=>!r.revoked||r.inFlight>0);}
  hasToken(token:string):boolean{return this.roles.has(token);}
  handshake(capabilityFile:string,expectedTools?:readonly string[]):'pending'|'ready'|'invalid'{
    const r=[...this.roles.values()].find(role=>role.capabilityFile===capabilityFile);
    if(!r||!this.current(r)||r.failed||expectedTools&&!sameSet(expectedTools,[...r.tools.keys()]))return 'invalid';
    return r.authenticated&&r.listed?'ready':'pending';
  }
  private current(r:ActiveRole):boolean{
    if(r.revoked||r.request.signal.aborted||r.abort.signal.aborted||this.now()>=r.scope.deadline)return false;
    try{return r.request.isCurrent()===true;}catch{return false;}
  }
  private revoke(r:ActiveRole,cancelled:boolean){
    r.cancelled||=cancelled;
    if(r.revoked)return;
    r.revoked=true;clearTimeout(r.timer);r.request.signal.removeEventListener('abort',r.parentAbort);
    cleanupFile(r.capabilityFile);
    r.abort.abort();
  }
  open(request:RoleMcpRequest):RoleMcpCapability{
    const scope=validateScope(request,this.now());
    const active=[...this.roles.values()].filter(r=>!r.revoked||r.inFlight>0);
    const sameBinding=(a:ExternalAgentBinding,b:ExternalAgentBinding)=>a.runtimeId===b.runtimeId&&a.executableIdentity===b.executableIdentity&&a.version===b.version&&a.providerModel===b.providerModel&&a.configGeneration===b.configGeneration;
    if(request.signal.aborted||!request.isCurrent()||this.usedAttempts.has(scope.attemptId)||this.usedAttempts.size>=MAX_ATTEMPTS||
      active.length>=MAX_OPEN_ROLES||active.some(r=>scope.role==='home'||r.scope.role==='home'||
        scope.specialistRole===r.scope.specialistRole||scope.workspaceId!==r.scope.workspaceId||scope.revision!==r.scope.revision||
        !sameBinding(scope.binding,r.scope.binding)))
      throw Error('External role authorization is stale or another role is active.');
    const tools=new Map(request.tools.map(t=>[t.name,structuredClone(t)]));
    const release=this.enterDataWrite();
    try{
      const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-role-mcp-'));
      const capabilityFile=path.join(directory,'capability'),token=randomBytes(32).toString('hex');
      try{fs.writeFileSync(capabilityFile,token,{encoding:'utf8',flag:'wx',mode:0o600});}catch(e){try{fs.rmdirSync(directory);}catch{}throw e;}
      const abort=new AbortController();
      let role:ActiveRole;
      const parentAbort=()=>this.revoke(role,true);
      const timer=setTimeout(()=>this.revoke(role,true),Math.max(0,scope.deadline-this.now()));
      timer.unref?.();
      role={scope,tools,request:{scope,tools:[...tools.values()],signal:request.signal,isCurrent:request.isCurrent,callTool:request.callTool,onTool:request.onTool},abort,parentAbort,timer,token,capabilityFile,authenticated:false,listed:false,calls:0,returnedBytes:0,inFlight:0,revoked:false,failed:false,cancelled:false};
      this.roles.set(token,role);this.usedAttempts.add(scope.attemptId);
      request.signal.addEventListener('abort',parentAbort,{once:true});
      if(!this.current(role)){this.revoke(role,true);this.roles.delete(token);throw Error('External role authorization expired.');}
      return Object.freeze({token,capabilityFile});
    }finally{if(typeof release==='function')release();}
  }
  /** Revoke first, then drain any in-flight scoped side effect before callers
   * can release their higher-level project/backup lock. */
  async close(token:string,cancelled=false):Promise<RoleMcpReceipt>{
    const r=this.roles.get(token);
    if(!r)return {closed:false,authenticated:false,calls:0,inFlight:0,failed:true,cancelled};
    if(r.closing)return r.closing;
    if(!r.revoked&&!this.current(r))cancelled=true;
    this.revoke(r,cancelled||r.inFlight>0);
    r.closing=(async()=>{
      if(r.done)await r.done;
      // No role call may begin after revoke, even while cleanup awaits.
      this.roles.delete(token);
      return {closed:true,authenticated:r.authenticated,calls:r.calls,inFlight:r.inFlight,failed:r.failed,cancelled:r.cancelled};
    })();
    return r.closing;
  }
  revokeAll():void{for(const role of [...this.roles.values()])void this.close(role.token,true);}
  async route(rpc:RoleRpc,token:string):Promise<Routed>{
    const r=this.roles.get(token);
    if(!r)return {handled:false};
    const reply=(value:RpcReply):Routed=>({handled:true,reply:value});
    if(!this.current(r)||r.failed){this.revoke(r,true);return reply(denied(rpc.id));}
    if(rpc.method==='initialize'){
      r.authenticated=true;
      return reply(success(rpc.id,{protocolVersion:'2025-03-26',capabilities:{tools:{listChanged:false}},serverInfo:{name:'vectrail',version:'2.0.0'},instructions:'Use only the scoped role tools. Never claim an action succeeded without an actual tool receipt. No broader project or device permission is implied.'}));
    }
    if(!r.authenticated)return reply(denied(rpc.id));
    if(rpc.method==='notifications/initialized'||rpc.method?.startsWith('notifications/'))return reply(null);
    if(rpc.method==='ping')return reply(success(rpc.id,{}));
    if(rpc.method==='tools/list'){r.listed=true;return reply(success(rpc.id,{tools:[...r.tools.values()].map(t=>structuredClone(t))}));}
    if(rpc.method!=='tools/call')return reply(denied(rpc.id));
    const name=rpc.params?.name,args=rpc.params&&Object.prototype.hasOwnProperty.call(rpc.params,'arguments')?rpc.params.arguments:{};
    // Invalid or excess calls are terminal; never let a CLI retry an
    // unauthorized action using a different route or a stale role token.
    const fail=()=>{r.failed=true;this.revoke(r,false);return reply(denied(rpc.id));};
    if(typeof name!=='string'||!r.tools.has(name)||!record(args)||!safeArguments(args)||r.calls>=r.scope.approval.maxToolCalls)return fail();
    if(r.scope.role==='specialist'&&name!==SPECIALIST_TOOLS[r.scope.specialistRole!][r.calls])return fail();
    const schema=r.tools.get(name)!.inputSchema;
    if(Array.isArray(schema.required)&&schema.required.some(key=>typeof key!=='string'||!Object.prototype.hasOwnProperty.call(args,key)))return fail();
    if(schema.additionalProperties===false&&record(schema.properties)&&Object.keys(args).some(key=>!Object.prototype.hasOwnProperty.call(schema.properties,key)))return fail();
    try{if(Buffer.byteLength(JSON.stringify(args))>MAX_ARGUMENT_BYTES)return fail();}catch{return fail();}
    if(r.inFlight>0)return reply(denied(rpc.id));
    let release:void|(()=>void);
    try{release=this.enterDataWrite();}catch{return fail();}
    if(!this.current(r)){if(typeof release==='function')release();return fail();}
    r.calls++;r.inFlight=1;
    r.done=new Promise<void>(resolve=>{r.finish=resolve;});
    const callId=r.scope.attemptId+'-'+r.calls;
    const notify=(status:'running'|'done'|'error')=>{try{r.request.onTool?.({name,id:callId,status});}catch{/* rendering observers have no authority */}};
    try{
      notify('running');
      const output=await r.request.callTool(name,structuredClone(args),r.abort.signal);
      if(!this.current(r)){notify('error');return fail();}
      if(!Array.isArray(output)||output.some(block=>!block||block.type!=='text'||typeof block.text!=='string')){notify('error');return fail();}
      const content=output.map(({text})=>({type:'text' as const,text}));
      const count=Buffer.byteLength(JSON.stringify(content));
      if(count>MAX_RESULT_BYTES||r.returnedBytes+count>MAX_TOTAL_RESULT_BYTES){notify('error');return fail();}
      r.returnedBytes+=count;notify('done');
      return reply(success(rpc.id,{content,isError:false}));
    }catch{
      // Do not echo arbitrary CLI/host exception text which could include
      // private paths or credentials. Application receipt contains details.
      notify('error');r.failed=true;this.revoke(r,false);
      return reply(success(rpc.id,{content:[{type:'text',text:'The authorized role tool did not complete. No further tool calls are authorized in this turn.'}],isError:true}));
    }finally{
      r.inFlight=0;r.finish?.();r.finish=undefined;r.done=undefined;
      if(typeof release==='function')release();
    }
  }
}
