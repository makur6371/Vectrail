/** Trusted supervisor/home operation authorization. Scope is global, not an
 * invented project; no tool is executed by this broker. */
import { randomUUID, createHash } from 'node:crypto';
import { capabilityFor, requiresApproval } from './capabilities';
type GlobalSession={sessionId:string;historyRef:string};
export type SystemApproval={id:string;sessionId:string;capabilityId:string;digest:string;state:'pending'|'approved'|'denied'|'consumed'|'expired';expiresAt:number};
const bounded=(x:unknown,n:number)=>typeof x==='string'&&x.trim().length>0&&x.length<=n;
const digest=(sessionId:string,capabilityId:string,payload:string)=>createHash('sha256').update(JSON.stringify([sessionId,capabilityId,payload])).digest('hex');
export class SystemOperationBroker {
  private readonly sessions=new Map<string,GlobalSession>();
  private readonly approvals=new Map<string,SystemApproval>();
  constructor(private readonly now:()=>number=Date.now){}
  bindHomeSession(ref:GlobalSession){
    if(!bounded(ref.sessionId,200)||!bounded(ref.historyRef,200))throw Error('Invalid global session');
    const old=this.sessions.get(ref.sessionId);
    if(old&&old.historyRef!==ref.historyRef)throw Error('Global session history cannot be replaced');
    if(!old)this.sessions.set(ref.sessionId,{...ref});
    return structuredClone(this.sessions.get(ref.sessionId)!);
  }
  private check(sessionId:string,capabilityId:string,canonicalPayload:string){
    if(!this.sessions.has(sessionId))throw Error('Unknown global session');
    const cap=capabilityFor('supervisor',capabilityId);
    if(!cap||!bounded(canonicalPayload,4000))throw Error('Unknown supervisor capability or invalid payload');
    // Delegation must use the project kernel, binding workspace and revision.
    if(capabilityId==='task.delegate')throw Error('Delegate through a project-bound task');
    return cap;
  }
  request(input:{sessionId:string;capabilityId:string;canonicalPayload:string;ttlMs?:number}):SystemApproval {
    const cap=this.check(input.sessionId,input.capabilityId,input.canonicalPayload);
    if(!requiresApproval(cap))throw Error('Capability does not need sensitive operation approval');
    const ttl=input.ttlMs??600000;if(!Number.isInteger(ttl)||ttl<1000||ttl>3600000)throw Error('Invalid expiry');
    const a:SystemApproval={id:randomUUID(),sessionId:input.sessionId,capabilityId:cap.id,
      digest:digest(input.sessionId,cap.id,input.canonicalPayload),state:'pending',expiresAt:this.now()+ttl};
    this.approvals.set(a.id,a);return structuredClone(a);
  }
  decide(id:string,approve:boolean):SystemApproval{
    const a=this.approvals.get(id);if(!a||a.state!=='pending')throw Error('Approval is not pending');
    a.state=this.now()>=a.expiresAt?'expired':approve?'approved':'denied';return structuredClone(a);
  }
  /** Host side only. Future dispatcher MUST ensure canonical resolved paths,
   * sufficient authorization, current state and declared service availability. */
  authorize(input:{sessionId:string;capabilityId:string;canonicalPayload:string;approvalId?:string}):void{
    const cap=this.check(input.sessionId,input.capabilityId,input.canonicalPayload);
    if(!requiresApproval(cap))return;
    const a=input.approvalId?this.approvals.get(input.approvalId):undefined;
    if(!a||a.state!=='approved')throw Error('Explicit approval required');
    if(this.now()>=a.expiresAt){a.state='expired';throw Error('Approval expired');}
    if(a.digest!==digest(input.sessionId,cap.id,input.canonicalPayload))throw Error('Approval scope mismatch');
    a.state='consumed';
  }
  list(){return [...this.approvals.values()].map(a=>structuredClone(a));}
  /** No raw conversations, credentials, payloads or automatically restorable approvals. */
  sessionRefs(){return [...this.sessions.values()].map(s=>structuredClone(s));}
}
