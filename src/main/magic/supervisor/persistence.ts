import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AgentTask, SessionRef, SupervisorKernel } from './kernel';
type ProjectSnapshot=ReturnType<SupervisorKernel['checkpoint']>;
export type Snapshot=ProjectSnapshot & {homeSessions?:{sessionId:string;historyRef:string}[]};
const STATES=new Set(['waiting-approval','queued','running','cancel-requested','cancelled','succeeded','failed','conflict','interrupted']);
const REVIEW_OUTCOMES=new Set(['pending-review','discarded','committed-unsaved','saved','interrupted','not-required']);
const LIMIT=8*1024*1024;
function str(x:unknown,max:number){if(typeof x!=='string'||!x.trim()||x.length>max)throw Error('Invalid checkpoint text');return x;}
function obj(x:unknown,allowed:string[]):Record<string,unknown>{
  if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!allowed.includes(k)))throw Error('Invalid checkpoint object');
  return x as Record<string,unknown>;
}
function handoff(x:unknown){
  const h=obj(x,['summary','resultRefs']);
  if(!Array.isArray(h.resultRefs)||h.resultRefs.length>20)throw Error('Invalid checkpoint refs');
  return {summary:str(h.summary,1600),resultRefs:h.resultRefs.map(v=>str(v,200))};
}
function stamp(v:unknown){if(!Number.isSafeInteger(v)||Number(v)<0)throw Error('Invalid checkpoint timestamp');return Number(v);}
export function parseCheckpoint(input:unknown):Snapshot{
  const root=obj(input,['version','sessions','tasks','homeSessions']);if(root.version!==1||!Array.isArray(root.sessions)||!Array.isArray(root.tasks)||root.sessions.length>500||root.tasks.length>2000)throw Error('Invalid checkpoint envelope');
  const sessions:SessionRef[]=root.sessions.map(x=>{
    const s=obj(x,['sessionId','workspaceId','historyRef','checkpoint']);
    return {sessionId:str(s.sessionId,200),workspaceId:str(s.workspaceId,200),historyRef:str(s.historyRef,200),...(s.checkpoint?{checkpoint:handoff(s.checkpoint)}:{})};
  });
  const sessionIds=new Map(sessions.map(s=>[s.sessionId,s.workspaceId]));
  if(sessionIds.size!==sessions.length)throw Error('Duplicate session identity');
  const tasks:AgentTask[]=root.tasks.map(x=>{
    const t=obj(x,['id','sessionId','previousTaskId','workspace','requestedBy','instruction','state','createdAt','updatedAt','handoff','reviewOutcome','executionOutcome','partial']);
    const w=obj(t.workspace,['workspaceId','revision']),workspace={workspaceId:str(w.workspaceId,200),revision:str(w.revision,200)};
    const sessionId=str(t.sessionId,200),state=str(t.state,50);
    const review=t.reviewOutcome;
    const execution=t.executionOutcome;if(execution!==undefined&&(!['not-executed','no-change'].includes(String(execution))||state!=='failed'||review!==undefined))throw Error('Invalid execution outcome');
    if((t.partial!==undefined&&typeof t.partial!=='boolean')||sessionIds.get(sessionId)!==workspace.workspaceId||!STATES.has(state)||(review!==undefined&&!REVIEW_OUTCOMES.has(String(review)))||
     (review==='pending-review'&&!['running','cancel-requested'].includes(state))||
     (['committed-unsaved','saved','not-required'].includes(String(review))&&state!=='succeeded')||
     (review==='discarded'&&!['succeeded','cancelled'].includes(state))||
     (review==='interrupted'&&!['failed','conflict','cancelled','interrupted'].includes(state)))throw Error('Invalid task scope or review state');
    return {id:str(t.id,200),sessionId,workspace,requestedBy:str(t.requestedBy,200),instruction:str(t.instruction,8000),
      state:state as AgentTask['state'],createdAt:stamp(t.createdAt),updatedAt:stamp(t.updatedAt),
      ...(execution!==undefined?{executionOutcome:execution as AgentTask['executionOutcome']}:{}),...(t.partial===true?{partial:true}:{}),...(t.previousTaskId?{previousTaskId:str(t.previousTaskId,200)}:{}),...(t.handoff?{handoff:handoff(t.handoff)}:{}),...(t.reviewOutcome!==undefined?{reviewOutcome:t.reviewOutcome as AgentTask['reviewOutcome']}: {})};
  });
  const byId=new Map(tasks.map(t=>[t.id,t]));
  if(byId.size!==tasks.length||tasks.some(t=>t.previousTaskId&&(t.previousTaskId===t.id||byId.get(t.previousTaskId)?.sessionId!==t.sessionId)))throw Error('Invalid task chain');
  const rawHome=root.homeSessions??[];
  if(!Array.isArray(rawHome)||rawHome.length>500)throw Error('Invalid global history refs');
  const homeSessions=rawHome.map(x=>{const h=obj(x,['sessionId','historyRef']);return {sessionId:str(h.sessionId,200),historyRef:str(h.historyRef,200)};});
  if(new Set(homeSessions.map(h=>h.sessionId)).size!==homeSessions.length)throw Error('Duplicate global session identity');
  return {sessions,tasks,homeSessions};
}
function checkDirectory(dir:string){
  const local=path.resolve(dir);fs.mkdirSync(local,{recursive:true,mode:0o700});
  if(fs.realpathSync(local)!==local||!fs.lstatSync(local).isDirectory())throw Error('Checkpoint directory must be canonical and not symlinked');
  return local;
}
/** App-owned directory only, supplied by trusted main process. No model-supplied paths. */
export class SupervisorCheckpointStore {
  private readonly file:string;
  constructor(appOwnedDirectory:string){this.file=path.join(checkDirectory(appOwnedDirectory),'supervisor-index.json');}
  load():Snapshot|undefined {
    let fd:number;
    try{
      const meta=fs.lstatSync(this.file);
      if(!meta.isFile()||meta.isSymbolicLink())throw Error('Unsafe checkpoint file');
      fd=fs.openSync(this.file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
    }catch(err){if((err as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw Error('Checkpoint unreadable');}
    try{
      const st=fs.fstatSync(fd);if(!st.isFile()||st.size>LIMIT)throw Error('Checkpoint too large or unsafe');
      const data=Buffer.alloc(st.size+1),n=fs.readSync(fd,data,0,data.length,0);
      if(n!==st.size)throw Error('Checkpoint changed');
      return parseCheckpoint(JSON.parse(data.subarray(0,n).toString('utf8')));
    }finally{fs.closeSync(fd);}
  }
  save(snapshot:Snapshot):void {
    const validated=parseCheckpoint({version:1,...snapshot,homeSessions:snapshot.homeSessions??this.load()?.homeSessions??[]});
    const text=JSON.stringify({version:1,...validated});
    if(Buffer.byteLength(text)>LIMIT)throw Error('Checkpoint exceeds size limit');
    const dir=checkDirectory(path.dirname(this.file));
    try {const old=fs.lstatSync(this.file);if(!old.isFile()||old.isSymbolicLink())throw Error('Unsafe checkpoint target');}
    catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
    const tmp=path.join(dir,'.supervisor-'+randomUUID()+'.tmp');
    try{
      const fd=fs.openSync(tmp,'wx',0o600);
      try{fs.writeFileSync(fd,text,'utf8');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
      fs.renameSync(tmp,this.file);
      // Directory fsync is supported on Linux/macOS; Windows can reject it.
      try{const fdDir=fs.openSync(dir,'r');try{fs.fsyncSync(fdDir);}finally{fs.closeSync(fdDir);}}catch{/* file itself synced */}
    }finally{try{fs.unlinkSync(tmp);}catch{/* absent after rename */}}
  }
}
