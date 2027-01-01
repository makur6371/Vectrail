/** Host-owned identity contract. Reuses current kernel task, manager session
 * and native provider binding; never serves as an approval or replay token. */
import type {NativeProviderBinding} from './providerProfiles';
export type DirectorHandoffIdentity=Readonly<{
 version:1;from:'home';to:'director';taskId:string;homeId:string;workspaceId:string;revision:string;sessionId:string;
 provider:string;model?:string;binding?:Readonly<NativeProviderBinding>;epoch:number;
}>;
type TaskIdentity={id:string;requestedBy:string;sessionId:string;workspace:{workspaceId:string;revision:string};state:string};
type SessionIdentity={id:string;projectKey:string;provider:string;model?:string;nativeBinding?:NativeProviderBinding;nativeBindingVersion?:number;activeRunId?:string};
type TargetIdentity={workspaceId:string;revision:string;canonicalProjectPath:string};
const id=(x:unknown):x is string=>typeof x==='string'&&x.length>0&&x.length<=500&&!/[\x00-\x1f\x7f]/.test(x);
const epoch=(s:SessionIdentity)=>s.nativeBindingVersion??0;
function binding(s:SessionIdentity){
 const b=s.nativeBinding;
 if(!b)return undefined;
 if(!id(b.providerId)||!id(b.model)||!Number.isSafeInteger(b.revision)||b.revision<1)throw Error('Invalid host model binding');
 return Object.freeze({providerId:b.providerId,model:b.model,revision:b.revision});
}
function equalBinding(a:Readonly<NativeProviderBinding>|undefined,b:Readonly<NativeProviderBinding>|undefined){
 return a===undefined?b===undefined:!!b&&a.providerId===b.providerId&&a.model===b.model&&a.revision===b.revision;
}
/** Called only after the existing kernel lease and host provider approval.
 * No renderer/LLM supplies this object. No raw path/lease/secret in the result. */
export function captureDirectorHandoff(task:TaskIdentity,target:TargetIdentity,session:SessionIdentity):DirectorHandoffIdentity{
 if(task.state!=='running'||![task.id,task.requestedBy,task.sessionId,target.workspaceId,target.revision,session.provider].every(id)||
   task.sessionId!==session.id||task.workspace.workspaceId!==target.workspaceId||task.workspace.revision!==target.revision||
   session.projectKey!==target.canonicalProjectPath||session.provider==='local'||!Number.isSafeInteger(epoch(session))||epoch(session)<0||
   (session.model!==undefined&&!id(session.model)))throw Error('Invalid director handoff identity');
 return Object.freeze({version:1,from:'home',to:'director',taskId:task.id,homeId:task.requestedBy,workspaceId:target.workspaceId,revision:target.revision,
   sessionId:session.id,provider:session.provider,model:session.model,binding:binding(session),epoch:epoch(session)});
}
export function matchesDirectorHandoff(h:DirectorHandoffIdentity,task:TaskIdentity,target:TargetIdentity,session:SessionIdentity|undefined):boolean{
 try{return !!session&&task.id===h.taskId&&task.requestedBy===h.homeId&&task.sessionId===h.sessionId&&task.workspace.workspaceId===h.workspaceId&&task.workspace.revision===h.revision&&target.workspaceId===h.workspaceId&&target.revision===h.revision&&session.id===h.sessionId&&session.projectKey===target.canonicalProjectPath&&session.provider===h.provider&&session.model===h.model&&epoch(session)===h.epoch&&equalBinding(h.binding,binding(session));}catch{return false;}
}
/** Pin the director's actual in-flight run and model epoch across specialist
 * approval and returned proposals. The existing consultation gate owns approval. */
export function captureSpecialistParent(session:SessionIdentity,b:NativeProviderBinding){
 const actual=binding(session);if(session.provider!=='cloud'||!id(session.activeRunId)||!actual||!equalBinding(actual,b)||!Number.isSafeInteger(epoch(session))||epoch(session)<0)throw Error('Invalid active director binding');
 const parent=Object.freeze({sessionId:session.id,runId:session.activeRunId,epoch:epoch(session),binding:actual});
 return (s:SessionIdentity|undefined)=>{try{return !!s&&s.id===parent.sessionId&&s.activeRunId===parent.runId&&s.provider==='cloud'&&epoch(s)===parent.epoch&&equalBinding(parent.binding,binding(s));}catch{return false;}};
}
