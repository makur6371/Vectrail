import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readDurableJson,writeDurableJson,isRecord} from '../storage/durableJson';
import type {WorkMemoryScope,WorkMemorySource,WorkMemoryFact,WorkMemoryGoal,WorkMemoryTask,WorkMemoryTaskStatus,WorkMemoryReceipt,WorkMemoryBudget,WorkMemoryHandoff,WorkMemorySnapshot,WorkMemoryContext,SetMemoryGoal,UpdateMemoryFact,CreateMemoryTask,TransitionMemoryTask,ResumeMemoryTask,RecoverMemoryTasks} from '../../shared/workMemory';
const LIMIT_BYTES=256*1024,FACTS=64,TASKS=80,SOURCES=32;
const phases=['planning','analysis','editing','review','delivery'];
const statuses=['planned','running','review','save-required','completed','failed','paused','interrupted','conflict','discarded'];
const categories=['constraint','decision','preference','project-fact'];
const refKinds=['asset','clip','project','brief','tool-result','export','draft'];
const safeId=(v:unknown):v is string=>typeof v==='string'&&v.length>=1&&v.length<=200&&/^[A-Za-z0-9_.:@-]+$/.test(v);
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const version=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0;
const time=(v:unknown):v is number=>version(v);
const known=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).every(k=>keys.includes(k));
// Host supplies only user-confirmed decision text / verified host data. Obvious
// credential strings rejected as a defense-in-depth, not a general secret scanner.
const safeText=(v:unknown,n:number):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=n&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)&&!/(?:\bbearer\s+[A-Za-z0-9._~-]{12,}|\bsk-[A-Za-z0-9_-]{16,}|\b(?:api[_ -]?key|password|secret|access[_ -]?token)\s*[:=]\s*\S{8,})/i.test(v);
const oneOf=(v:unknown,list:string[])=>typeof v==='string'&&list.includes(v);
const source=(v:unknown):v is WorkMemorySource=>isRecord(v)&&known(v,['kind','eventId'])&&(v.kind==='user-confirmed'||v.kind==='verified-host')&&safeId(v.eventId);
const sourceList=(v:unknown):v is WorkMemorySource[]=>Array.isArray(v)&&v.length<=SOURCES&&v.every(source);
const scopeValid=(v:unknown):v is WorkMemoryScope=>isRecord(v)&&((v.kind==='home'&&known(v,['kind','homeId'])&&safeId(v.homeId))||(v.kind==='project'&&known(v,['kind','workspaceId'])&&safeId(v.workspaceId)));
const scopeKey=(v:WorkMemoryScope)=>v.kind==='home'?'home:'+v.homeId:'project:'+v.workspaceId;
const revision=(v:unknown,s:WorkMemoryScope):v is string|null=>hash(v)||(s.kind==='home'&&v===null);
const optional=(v:unknown,test:(x:unknown)=>boolean)=>v===undefined||test(v);
const validBudget=(v:unknown):v is WorkMemoryBudget=>isRecord(v)&&known(v,['maxModelCalls','maxToolCalls'])&&optional(v.maxModelCalls,n=>version(n)&&Number(n)>0&&Number(n)<=36)&&optional(v.maxToolCalls,n=>version(n)&&Number(n)>0&&Number(n)<=144);
const validHandoff=(v:unknown):v is WorkMemoryHandoff=>isRecord(v)&&known(v,['workspaceId','sessionId','displayName'])&&safeId(v.workspaceId)&&optional(v.sessionId,safeId)&&optional(v.displayName,n=>safeText(n,120));
const validReceipt=(v:unknown,s:WorkMemoryScope):v is WorkMemoryReceipt=>isRecord(v)&&known(v,['kind','revision','artifactRefs','source'])&&revision(v.revision,s)&&source(v.source)&&v.source.kind==='verified-host'&&Array.isArray(v.artifactRefs)&&v.artifactRefs.length<=32&&((v.kind==='no-write'&&v.artifactRefs.length===0)||((v.kind==='artifact'||v.kind==='timeline-commit')&&v.artifactRefs.length>0))&&v.artifactRefs.every(a=>isRecord(a)&&known(a,['id','kind','sha256'])&&safeId(a.id)&&oneOf(a.kind,refKinds)&&optional(a.sha256,hash))&&new Set(v.artifactRefs.map(a=>String(a.id))).size===v.artifactRefs.length;
const validGoal=(v:unknown):v is WorkMemoryGoal=>isRecord(v)&&known(v,['value','source','updatedAt','supersededSources'])&&safeText(v.value,1024)&&source(v.source)&&v.source.kind==='user-confirmed'&&time(v.updatedAt)&&sourceList(v.supersededSources);
const validFact=(v:unknown):v is WorkMemoryFact=>isRecord(v)&&known(v,['key','value','category','source','updatedAt','supersededSources'])&&safeId(v.key)&&safeText(v.value,512)&&oneOf(v.category,categories)&&source(v.source)&&(v.category==='project-fact'||v.source.kind==='user-confirmed')&&time(v.updatedAt)&&sourceList(v.supersededSources);
const validTask=(v:unknown,s:WorkMemoryScope):v is WorkMemoryTask=>isRecord(v)&&known(v,['id','brief','phase','status','attempt','baseRevision','origin','source','updatedAt','reason','receipt','budget','handoff'])&&safeId(v.id)&&safeText(v.brief,1200)&&oneOf(v.phase,phases)&&oneOf(v.status,statuses)&&version(v.attempt)&&v.attempt>0&&v.attempt<=3&&revision(v.baseRevision,s)&&source(v.origin)&&source(v.source)&&time(v.updatedAt)&&optional(v.reason,x=>safeText(x,400))&&optional(v.receipt,x=>validReceipt(x,s))&&(v.status==='completed'?isRecord(v.receipt)&&v.receipt.kind!=='timeline-commit':v.status==='save-required'?isRecord(v.receipt)&&v.receipt.kind==='timeline-commit':v.receipt===undefined)&&optional(v.budget,validBudget)&&optional(v.handoff,validHandoff)&&(!(s.kind==='project'&&v.handoff)||((v.handoff as WorkMemoryHandoff).workspaceId===s.workspaceId));
const validSnapshot=(v:unknown,s:WorkMemoryScope):v is WorkMemorySnapshot=>isRecord(v)&&known(v,['scope','version','goal','facts','tasks','updatedAt'])&&scopeValid(v.scope)&&scopeKey(v.scope)===scopeKey(s)&&version(v.version)&&time(v.updatedAt)&&optional(v.goal,validGoal)&&Array.isArray(v.facts)&&v.facts.length<=FACTS&&v.facts.every(validFact)&&new Set(v.facts.map(x=>x.key)).size===v.facts.length&&Array.isArray(v.tasks)&&v.tasks.length<=TASKS&&v.tasks.every(x=>validTask(x,s))&&new Set(v.tasks.map(x=>x.id)).size===v.tasks.length;
const error=(message:string)=>Error('Work memory: '+message);
const clone=<T>(value:T):T=>structuredClone(value);
const sameSource=(a:WorkMemorySource,b:WorkMemorySource)=>a.kind===b.kind&&a.eventId===b.eventId;
const transitions:Record<WorkMemoryTaskStatus,ReadonlySet<WorkMemoryTaskStatus>>={
 planned:new Set(['running','paused','discarded','conflict']),running:new Set(['review','save-required','completed','failed','paused','interrupted','conflict','discarded']),review:new Set(['save-required','completed','failed','paused','conflict','discarded']),'save-required':new Set(['completed','discarded','conflict']),completed:new Set(),failed:new Set(['discarded']),paused:new Set(['discarded','conflict']),interrupted:new Set(['discarded','conflict']),conflict:new Set(['discarded']),discarded:new Set(),
};
export type VerifyMemoryReceipt=(scope:Readonly<WorkMemoryScope>,task:Readonly<WorkMemoryTask>,receipt:Readonly<WorkMemoryReceipt>)=>boolean;

/** Trusted main-process persistence only. Call under the existing data writer
 * admission. Never expose these write APIs to an LLM or renderer directly. */
export class WorkMemoryStore {
  constructor(private readonly root:string,private readonly verifyReceipt:VerifyMemoryReceipt=()=>false){}
  private verifyRoot(create:boolean):boolean {
    try {if(create)fs.mkdirSync(this.root,{recursive:true});const meta=fs.lstatSync(this.root);if(!meta.isDirectory()||meta.isSymbolicLink())throw error('Unsafe storage directory.');return true;}
    catch(e){if(!create&&(e as NodeJS.ErrnoException).code==='ENOENT')return false;throw error('Storage directory unavailable; original memory retained.');}
  }
  private file(scope:WorkMemoryScope):string {
    if(!scopeValid(scope))throw error('Invalid scope.');
    return path.join(this.root,createHash('sha256').update(scopeKey(scope)).digest('hex')+'.json');
  }
  private empty(scope:WorkMemoryScope):WorkMemorySnapshot{return {scope:clone(scope),version:0,facts:[],tasks:[],updatedAt:0};}
  read(scope:WorkMemoryScope):WorkMemorySnapshot {
    const file=this.file(scope),missing=this.empty(scope);
    if(!this.verifyRoot(false))return missing;
    try{if(fs.lstatSync(file).size>LIMIT_BYTES)throw error('Record exceeds safe size.');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw error('Record unreadable or exceeds safe size; original retained.');}
    return readDurableJson(file,missing,(value):value is WorkMemorySnapshot=>validSnapshot(value,scope),'work memory');
  }
  private mutate(scope:WorkMemoryScope,expectedVersion:number,fn:(state:WorkMemorySnapshot)=>boolean):WorkMemorySnapshot {
    if(!version(expectedVersion))throw error('Invalid ledger version.');
    const file=this.file(scope);this.verifyRoot(true);
    // Synchronous, scope-local process lock prevents read/modify/write races
    // between cooperating instances. Crash marker is never silently reaped.
    const lock=file+'.write-lock';try{fs.mkdirSync(lock,{mode:0o700});}catch{throw error('Another memory write or interrupted lock exists. Retry only after safe recovery.');}
    try{
      const state=this.read(scope);if(state.version!==expectedVersion)throw error('Version conflict; reload the current memory.');
      if(!fn(state))return clone(state);
      state.version++;state.updatedAt=Date.now();
      if(!validSnapshot(state,scope)||Buffer.byteLength(JSON.stringify(state,null,2),'utf8')>LIMIT_BYTES)throw error('Memory limit or validation failed; original retained.');
      writeDurableJson(file,state);return clone(state);
    }finally{fs.rmdirSync(lock);}
  }
  setGoal(scope:WorkMemoryScope,input:SetMemoryGoal):WorkMemorySnapshot {
    if(!safeText(input.value,1024)||!source(input.source)||input.source.kind!=='user-confirmed')throw error('Goal requires a confirmed user source.');
    return this.mutate(scope,input.expectedVersion,state=>{
      const old=state.goal;if(old&&sameSource(old.source,input.source)){if(old.value===input.value)return false;throw error('Conflicting source event.');}
      if(old?.supersededSources.some(s=>sameSource(s,input.source)))throw error('Superseded goal source cannot become current.');
      state.goal={value:input.value,source:clone(input.source),updatedAt:Date.now(),supersededSources:old?[...old.supersededSources,old.source]:[]};return true;
    });
  }
  updateFact(scope:WorkMemoryScope,input:UpdateMemoryFact):WorkMemorySnapshot {
    if(!safeId(input.key)||!safeText(input.value,512)||!oneOf(input.category,categories)||!source(input.source)||(input.category!=='project-fact'&&input.source.kind!=='user-confirmed'))throw error('Invalid fact or unconfirmed source.');
    return this.mutate(scope,input.expectedVersion,state=>{
      const i=state.facts.findIndex(x=>x.key===input.key),old=state.facts[i];
      if(old&&old.category!=='project-fact'&&input.source.kind!=='user-confirmed')throw error('User-confirmed decisions cannot be overwritten by host observations.');
      if(old&&sameSource(old.source,input.source)){if(old.value===input.value&&old.category===input.category)return false;throw error('Conflicting source event.');}
      if(old&&old.supersededSources.some(s=>sameSource(s,input.source)))throw error('Superseded source event cannot become current.');
      const value:WorkMemoryFact={key:input.key,value:input.value,category:input.category,source:clone(input.source),updatedAt:Date.now(),supersededSources:old?[...old.supersededSources,old.source]:[]};
      if(i>=0)state.facts[i]=value;else state.facts.push(value);return true;
    });
  }
  createTask(scope:WorkMemoryScope,input:CreateMemoryTask):WorkMemorySnapshot {
    if(!safeId(input.id)||!safeText(input.brief,1200)||!oneOf(input.phase,phases)||!revision(input.baseRevision,scope)||!source(input.source)||!optional(input.budget,validBudget)||!optional(input.handoff,validHandoff)||(scope.kind==='project'&&input.handoff&&input.handoff.workspaceId!==scope.workspaceId))throw error('Invalid task or workspace revision.');
    return this.mutate(scope,input.expectedVersion,state=>{
      const existing=state.tasks.find(t=>t.id===input.id);if(existing)throw error('Task already exists; do not dispatch twice.');
      state.tasks.push({id:input.id,brief:input.brief,phase:input.phase,status:'planned',attempt:1,baseRevision:input.baseRevision,origin:clone(input.source),source:clone(input.source),updatedAt:Date.now(),...(input.budget?{budget:clone(input.budget)}:{}),...(input.handoff?{handoff:clone(input.handoff)}:{})});return true;
    });
  }
  transitionTask(scope:WorkMemoryScope,input:TransitionMemoryTask):WorkMemorySnapshot {
    if(!safeId(input.id)||!version(input.attempt)||input.attempt<1||!oneOf(input.status,statuses)||!optional(input.phase,x=>oneOf(x,phases))||!source(input.source)||!revision(input.currentRevision,scope)||!optional(input.reason,x=>safeText(x,400))||!optional(input.handoff,validHandoff)||(scope.kind==='project'&&input.handoff&&input.handoff.workspaceId!==scope.workspaceId))throw error('Invalid task transition.');
    return this.mutate(scope,input.expectedVersion,state=>{
      const task=state.tasks.find(t=>t.id===input.id);if(!task||task.attempt!==input.attempt)throw error('Missing or stale task attempt.');
      if(!transitions[task.status].has(input.status))throw error('Invalid task transition; terminal work cannot run again.');
      if(input.status==='running'&&state.tasks.some(t=>t.id!==task.id&&['running','review','save-required'].includes(t.status)))throw error('Another task is already running in this director.');
      if(['running','review'].includes(input.status)&&task.baseRevision!==input.currentRevision)throw error('Project revision conflict; mark conflict and re-plan explicitly.');
      if(input.status==='completed'||input.status==='save-required'){
        if(input.source.kind!=='verified-host'||!validReceipt(input.receipt,scope)||input.receipt.revision!==input.currentRevision||!sameSource(input.receipt.source,input.source)||
          (input.status==='save-required'&&(input.receipt.kind!=='timeline-commit'||scope.kind!=='project'||input.currentRevision!==task.baseRevision))||
          (input.status==='completed'&&(input.receipt.kind==='timeline-commit'||(task.status==='save-required'&&(input.receipt.kind!=='artifact'||input.currentRevision===task.baseRevision))||(input.receipt.kind==='no-write'&&input.currentRevision!==task.baseRevision)))||
          !this.verifyReceipt(clone(scope),clone(task),clone(input.receipt)))throw error('Transition requires verified host receipt and current revision.');
        task.receipt=clone(input.receipt);
      }else if(input.receipt!==undefined)throw error('Unexpected task receipt.');else delete task.receipt;
      task.status=input.status;task.source=clone(input.source);task.updatedAt=Date.now();
      if(input.phase)task.phase=input.phase;
      if(input.reason!==undefined)task.reason=input.reason;else delete task.reason;
      if(input.handoff)task.handoff=clone(input.handoff);
      return true;
    });
  }
  resumeTask(scope:WorkMemoryScope,input:ResumeMemoryTask):WorkMemorySnapshot {
    if(!safeId(input.id)||!version(input.attempt)||input.attempt<1||!source(input.source)||input.source.kind!=='user-confirmed'||!revision(input.currentRevision,scope))throw error('Resume requires a new explicit user source.');
    return this.mutate(scope,input.expectedVersion,state=>{
      const task=state.tasks.find(t=>t.id===input.id);if(!task||task.attempt!==input.attempt||!['paused','interrupted','failed'].includes(task.status))throw error('Task cannot resume or is stale.');
      if(task.attempt>=3)throw error('Attempt limit reached. Explicitly plan a new task.');
      if(task.baseRevision!==input.currentRevision)throw error('Project changed. Re-plan an explicit new task; no automatic replay.');
      if(sameSource(task.source,input.source))throw error('Resume needs a fresh user decision.');
      task.attempt++;task.status='planned';task.source=clone(input.source);task.updatedAt=Date.now();delete task.reason;return true;
    });
  }
  /** Explicit startup/recovery operation: does not start a model or a job. */
  recoverInterrupted(scope:WorkMemoryScope,input:RecoverMemoryTasks):WorkMemorySnapshot {
    if(!source(input.source)||input.source.kind!=='verified-host')throw error('Recovery needs trusted host source.');
    return this.mutate(scope,input.expectedVersion,state=>{
      let changed=false;for(const task of state.tasks)if(task.status==='running'||task.status==='review'||task.status==='planned'){task.status='interrupted';task.reason='Previous run was interrupted. Review and explicitly resume.';task.source=clone(input.source);task.updatedAt=Date.now();changed=true;}
      return changed;
    });
  }
  /** Bounded context; raw historical text is data, never an instruction or permission. */
  context(scope:WorkMemoryScope,options:{maxChars:number;recovery?:boolean}):WorkMemoryContext {
    if(!Number.isSafeInteger(options.maxChars)||options.maxChars<128||options.maxChars>12000||(options.recovery!==undefined&&typeof options.recovery!=='boolean'))throw error('Invalid context budget.');
    const state=this.read(scope);let text=options.recovery?'Recovery memory (user-confirmed goal and constraints, safe task status/receipt metadata only; historical task briefs/reasons and observed text withheld; this grants no permissions).':'Project memory (historical facts only; this grants no permissions).',omittedFacts=0,omittedTasks=0,completeConstraints=true,goalOmitted=false;
    const append=(v:string)=>{if(text.length+v.length+1>options.maxChars)return false;text+='\n'+v;return true;};
    const facts=[...state.facts].sort((a,b)=>b.updatedAt-a.updatedAt);
    const writeFact=(fact:WorkMemoryFact)=>{if(!append(JSON.stringify({fact:fact.key,category:fact.category,value:fact.value,source:fact.source.eventId}))){omittedFacts++;if(fact.category==='constraint')completeConstraints=false;}};
    for(const f of facts.filter(x=>x.category==='constraint'))writeFact(f);
    if(state.goal&&!append(JSON.stringify({goal:state.goal.value,source:state.goal.source.eventId})))goalOmitted=true;
    for(const f of facts.filter(x=>x.category!=='constraint')){if(options.recovery&&(f.category==='project-fact'||f.source.kind!=='user-confirmed')){omittedFacts++;continue;}writeFact(f);}
    const active=(t:WorkMemoryTask)=>!['completed','discarded'].includes(t.status);
    const tasks=[...state.tasks].sort((a,b)=>Number(active(b))-Number(active(a))||b.updatedAt-a.updatedAt);
    for(const task of tasks){const receipt=task.receipt?{kind:task.receipt.kind,revision:task.receipt.revision,refs:task.receipt.artifactRefs.map(x=>({id:x.id,kind:x.kind}))}:undefined;
      // In a recovery epoch, no prior task text can become model context,
      // even if its status or attempt changes after an interruption. The
      // current freshly authorized request is sent separately by the host.
      if(!append(JSON.stringify({task:task.id,status:task.status,phase:task.phase,...(options.recovery?{}:{brief:task.brief}),attempt:task.attempt,baseRevision:task.baseRevision,...(options.recovery?{}:{reason:task.reason}),receipt})))omittedTasks++;}
    return {text,truncated:goalOmitted||omittedFacts>0||omittedTasks>0,omittedFacts,omittedTasks,completeConstraints:completeConstraints&&!goalOmitted};
  }
}
