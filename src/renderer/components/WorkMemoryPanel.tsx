import {useEffect,useRef,useState} from 'react';
import {AlertCircle,ArrowUpRight,CheckCircle2,ChevronDown,Clock3,FolderOpen,ListChecks,Loader2,Pause,Play,RefreshCw} from 'lucide-react';
import {useI18n} from '../i18n';

/** Read-only projection of the trusted host's durable work ledger. The panel
 * never compacts chat, constructs a task, grants a scope, or starts a model. */
export type WorkMemoryStatus='planned'|'running'|'review'|'completed'|'failed'|'paused'|'interrupted'|'conflict'|'discarded'|'save-required';
export interface WorkMemoryTaskView {
  id:string;brief:string;phase:string;status:WorkMemoryStatus;attempt:number;baseRevision:string|null;reason?:string;
  receipt?:{kind:'artifact'|'no-write'|'timeline-commit';artifactRefs:readonly {id:string;sha256?:string;kind:string}[];revision:string|null;source:{kind:'user-confirmed'|'verified-host';eventId:string}};
  budget?:{maxModelCalls?:number;maxToolCalls?:number};
  handoff?:{workspaceId:string;sessionId?:string;displayName?:string};
}
export interface WorkMemoryView {
  scope:{kind:'home';homeId:string}|{kind:'project';workspaceId:string};version:number;
  goal?:{value:string};
  facts:readonly {value:string}[];
  tasks:readonly WorkMemoryTaskView[];
}
type TaskAction=(taskId:string,expectedVersion:number)=>void|Promise<void>;
export interface WorkMemoryPanelProps {
  snapshot?:WorkMemoryView;
  /** Home only: quiet compact entry when no work requires attention. */
  compactHome?:boolean;
  loading?:boolean;error?:string;busy?:boolean;currentRevision?:string|null;
  onRefresh?:()=>void|Promise<void>;
  onRemember?:(goal:string,expectedVersion:number)=>void|Promise<void>;
  /** Hosts MUST implement new, explicit scope/approval and actual stop/readback.
   * A callback alone does not represent a completed tool call. */
  onContinue?:TaskAction;onPause?:TaskAction;
  onOpenHandoff?:(target:{workspaceId:string;sessionId?:string})=>void|Promise<void>;
}
const statusText:Record<WorkMemoryStatus,readonly [string,string]> = {
  planned:['待开始','Planned'],running:['运行中','Running'],paused:['已暂停','Paused'],
  review:['待审阅','Needs review'],'save-required':['已应用，待保存','Applied, save required'],completed:['已完成','Completed'],conflict:['冲突待处理','Conflict'],
  failed:['失败','Failed'],discarded:['已放弃','Discarded'],interrupted:['中断待恢复','Interrupted'],
};
const needsAttention=new Set<WorkMemoryStatus>(['paused','review','conflict','failed','discarded','interrupted','save-required']);
const mayContinue=new Set<WorkMemoryStatus>(['paused','failed','interrupted']);
const phaseText:Record<string,readonly [string,string]> = {
  planning:['规划','Plan'],analysis:['分析','Analyze'],editing:['剪辑','Edit'],review:['审阅','Review'],delivery:['交付','Deliver'],
};
const artifactText:Record<string,readonly [string,string]>={project:['工程','Project'],brief:['简稿','Brief'],draft:['草稿','Draft'],asset:['素材','Media'],clip:['片段','Clip'],'tool-result':['工具结果','Tool result'],timeline:['时间线','Timeline'],export:['导出成果','Export'],receipt:['执行回执','Receipt']};
const clean=(s:unknown)=>typeof s==='string'?s.trim(): '';
const safeError=(e:unknown)=>{const s=e instanceof Error?e.message:String(e);return s.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i,'').slice(0,500);};
function tone(status:WorkMemoryStatus){return status==='completed'?'#76b98d':needsAttention.has(status)?'var(--accent)':'var(--text-dim)';}
function Badge({task}:{task:WorkMemoryTaskView}){
  const {L}=useI18n(),state=statusText[task.status]||['未知状态','Unknown'];
  const Icon=task.status==='completed'?CheckCircle2:task.status==='running'?Loader2:needsAttention.has(task.status)?AlertCircle:Clock3;
  return <span className="inline-flex items-center gap-1 shrink-0 text-[10px] font-medium" style={{color:tone(task.status)}}><Icon size={12} className={task.status==='running'?'animate-spin':''}/>{L(...state)}</span>;
}
/** Compact above-scroll summary; the expanded body is independently bounded so
 * right-side project chat, preview, timeline and fixed composer remain usable. */
export function WorkMemoryPanel({snapshot,compactHome,loading,error,busy,currentRevision,onRefresh,onRemember,onContinue,onPause,onOpenHandoff}:WorkMemoryPanelProps){
  const {L}=useI18n();
  const [open,setOpen]=useState(false),[pending,setPending]=useState<string>(),[actionError,setActionError]=useState('');
  const [confirm,setConfirm]=useState<{id:string;version:number;brief:string}>();
  const [goalEdit,setGoalEdit]=useState<{value:string;version:number}>();
  const [limit,setLimit]=useState(12);
  const generation=useRef(0),inFlight=useRef(false);
  const scope=snapshot?(snapshot.scope.kind==='home'?'home:'+snapshot.scope.homeId:'project:'+snapshot.scope.workspaceId):'';
  useEffect(()=>{generation.current++;inFlight.current=false;setOpen(false);setConfirm(undefined);setGoalEdit(undefined);setPending(undefined);setActionError('');setLimit(12);},[scope]);
  useEffect(()=>{if(confirm&&snapshot?.version!==confirm.version)setConfirm(undefined);if(goalEdit&&snapshot?.version!==goalEdit.version)setGoalEdit(undefined);},[snapshot?.version,confirm,goalEdit]);
  const all=snapshot?.tasks??[],facts=(snapshot?.facts??[]).map(f=>clean(f.value)).filter(Boolean);
  const completed=all.filter(t=>t.status==='completed'),active=all.filter(t=>t.status==='running'||t.status==='review'||t.status==='save-required'),attention=all.filter(t=>needsAttention.has(t.status)&&t.status!=='review'&&t.status!=='save-required'),waiting=all.filter(t=>t.status==='planned');
  const tasks=[...active,...attention,...waiting,...completed.slice().reverse()];
  const latest=active[0]||attention[0]||waiting[0]||completed.at(-1);
  const goal=clean(snapshot?.goal?.value);
  const hasData=!!goal||facts.length>0||tasks.length>0;
  if(!hasData&&!loading&&!error&&!(snapshot&&onRemember))return null;
  const disabled=!!busy||!!pending||!!loading;
  const perform=async(id:string,fn:()=>void|Promise<void>)=>{
    if(inFlight.current)return;
    const epoch=generation.current;inFlight.current=true;setPending(id);setActionError('');setConfirm(undefined);
    try{await fn();}catch(e){if(generation.current===epoch)setActionError(safeError(e));}finally{if(generation.current===epoch){inFlight.current=false;setPending(undefined);}}
  };
  // Running/review/interrupted/error and planned work remain prominent.
  // Completed records and a saved goal remain reachable from the quiet entry.
  const requiresAttention=active.length>0||attention.length>0||waiting.length>0||!!busy||!!loading||!!error||!!actionError;
  if(compactHome&&!open&&!requiresAttention)return <section data-testid="work-memory-panel" data-variant="compact" className="flex items-center justify-end min-w-0">
    <button type="button" data-testid="work-memory-toggle" aria-expanded={false} onClick={()=>setOpen(true)} title={goal||L('设定长期目标、查看工作记录','Set a long-term goal or view saved stages')}
      className="vt-hover rounded-md px-2.5 py-1.5 inline-flex gap-1.5 items-center text-[11px] min-w-0" style={{color:'var(--text-dim)'}}>
      <ListChecks size={14}/>{L('目标与进度','Goals & progress')}{all.length>0&&<span>· {completed.length}/{all.length}</span>}<ChevronDown size={12}/>
    </button>
  </section>;
  return <section data-testid="work-memory-panel" data-variant={requiresAttention?'attention':'expanded'} className={compactHome?'shrink-0 min-w-0':'shrink-0 min-w-0 px-3 pt-2 pb-1'} style={{borderBottom:open?'1px solid var(--stroke)':undefined}}>
    <div className="rounded-xl min-w-0 overflow-hidden" style={{background:'var(--raised)',border:'1px solid var(--stroke)'}}>
      <button type="button" data-testid="work-memory-toggle" aria-expanded={open} onClick={()=>setOpen(v=>!v)} title={L('查看当前目标、工作阶段与记忆','View goal, stages and memory')}
        className="w-full flex items-center gap-2 text-left px-2.5 py-2 min-w-0 vt-hover">
        <ListChecks size={15} className="shrink-0" style={{color:'var(--accent)'}}/>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <strong className="text-[11px] shrink-0">{L('工作进度','Work progress')}</strong>
            {goal&&<span className="truncate text-[11px]" title={goal}>{goal}</span>}
          </div>
          <p className="truncate text-[10px] mt-0.5" style={{color:'var(--text-dim)'}}>
            {loading?L('正在读取保存的记录…','Reading saved record…'):latest?`${L(...(statusText[latest.status]||['未知','Unknown']))} · ${clean(latest.brief)}`:hasData?L('已保存的目标与创作记忆','Saved goal and creative memory'):L('可设定长期创作目标','Set a long-term creative goal')}
          </p>
        </div>
        {all.length>0&&<span className="text-[10px] shrink-0" title={L('已完成的记录数 / 所有阶段','Completed records / all stages')} style={{color:'var(--text-dim)'}}>{completed.length}/{all.length}</span>}
        {!!error&&<AlertCircle size={13} className="shrink-0" style={{color:'var(--accent)'}}/>}
        <ChevronDown size={13} className={'shrink-0 '+(open?'rotate-180':'')} style={{color:'var(--text-dim)'}}/>
      </button>
      {open&&<div data-testid="work-memory-details" className="max-h-[min(31vh,270px)] overflow-y-auto overscroll-contain px-3 pb-2 space-y-2 text-[11px]" style={{borderTop:'1px solid var(--stroke)'}}>
        <div className="flex items-center justify-between gap-2 pt-2" style={{color:'var(--text-dim)'}}>
          <span>{L('保存的工作记录 · 不是实时运行承诺','Saved work record · not a live execution promise')}</span>
          {onRefresh&&<button data-testid="work-memory-refresh" type="button" disabled={!!pending||!!loading} onClick={()=>void perform('refresh',onRefresh)} className="vt-hover p-1 rounded shrink-0 disabled:opacity-40" title={L('重新读取','Refresh')}><RefreshCw size={12}/></button>}
        </div>
        {(error||actionError)&&<p role="alert" className="break-words" style={{color:'var(--accent)'}}>{error||actionError}</p>}
        {(goal||snapshot&&onRemember)&&<div>
          <div className="flex items-center justify-between gap-2">
            <div className="font-medium" style={{color:'var(--text-dim)'}}>{L('当前目标','Current goal')}</div>
            {onRemember&&snapshot&&!goalEdit&&<button type="button" data-testid="work-memory-edit-goal" disabled={disabled} onClick={()=>setGoalEdit({value:goal,version:snapshot.version})} className="vt-hover rounded px-1.5 py-1 disabled:opacity-40" style={{color:'var(--accent)'}}>{goal?L('修改','Edit'):L('设定目标','Set goal')}</button>}
          </div>
          {goalEdit?<div className="space-y-1">
            <textarea data-testid="work-memory-goal-input" aria-label={L('长期创作目标','Long-term creative goal')} className="w-full rounded-md resize-y px-2 py-1.5 text-[11px]" style={{background:'var(--field)',border:'1px solid var(--stroke)'}} rows={3} maxLength={1000} value={goalEdit.value} disabled={disabled} onChange={e=>setGoalEdit(x=>x?{...x,value:e.target.value}:undefined)}/>
            <div className="flex gap-2 items-center justify-between"><span style={{color:'var(--text-dim)'}}>{L('仅保存目标，不启动模型。','Save the goal only; no model call.')}</span><div className="flex gap-1"><button type="button" onClick={()=>setGoalEdit(undefined)} className="vt-hover rounded px-2 py-1">{L('取消','Cancel')}</button><button type="button" data-testid="work-memory-save-goal" disabled={disabled||!goalEdit.value.trim()||goalEdit.value.trim()===goal} onClick={()=>{const {value,version}=goalEdit;void perform('goal',async()=>{await onRemember!(value.trim(),version);});}} className="rounded-md px-2 py-1 disabled:opacity-40" style={{background:'var(--accent)',color:'#fff'}}>{L('保存','Save')}</button></div></div>
          </div>:<p className="whitespace-pre-wrap break-words mt-0.5 leading-relaxed">{goal||L('尚未设定。','Not set yet.')}</p>}
        </div>}
        {tasks.length>0&&<ol className="space-y-1.5" aria-label={L('阶段记录','Saved work stages')}>
          {tasks.slice(0,limit).map(t=>{
            const verified=t.receipt?.source.kind==='verified-host'?t.receipt:undefined;
            const receipts=verified?.kind==='artifact'||verified?.kind==='timeline-commit'?verified.artifactRefs:[], kinds=[...new Set(receipts.map(r=>clean(r.kind)).filter(Boolean))];
            const eligible=!!onContinue&&snapshot?.scope.kind==='project'&&t.handoff?.workspaceId===snapshot.scope.workspaceId&&!!t.handoff?.sessionId&&t.attempt<3&&mayContinue.has(t.status)&&typeof currentRevision==='string'&&!!currentRevision&&t.baseRevision===currentRevision;
            return <li key={t.id} data-testid={'work-memory-task-'+t.id} data-status={t.status} className="rounded-lg px-2 py-2 min-w-0" style={{background:'var(--panel)',border:'1px solid var(--stroke)'}}>
              <div className="flex items-start justify-between gap-2"><div className="min-w-0">
                <p className="text-[10px]" style={{color:'var(--text-dim)'}}>{phaseText[t.phase]?L(...phaseText[t.phase]):clean(t.phase)||L('工作阶段','Work stage')}{t.attempt>1&&<> · {L('尝试','Attempt')} {t.attempt}</>}</p>
                <div className="font-medium break-words leading-relaxed">{clean(t.brief)||L('未命名阶段','Unnamed stage')}</div>
              </div><Badge task={t}/></div>
              {clean(t.reason)&&<p className="mt-1 whitespace-pre-wrap break-words leading-relaxed" style={{color:'var(--text-dim)'}}>{clean(t.reason)}</p>}
              {t.status==='completed'&&receipts.length>0&&<div data-testid={'work-memory-receipt-'+t.id} className="flex flex-wrap items-center gap-1 mt-1 text-[10px]" style={{color:'#76b98d'}}><CheckCircle2 size={12}/>{L('已核验成果','Verified deliverables')} · {receipts.length}{kinds.map(k=><span key={k} className="rounded px-1.5" style={{background:'var(--field)'}}>{artifactText[k]?L(...artifactText[k]):L('其他成果','Other deliverable')}</span>)}</div>}
              {t.status==='completed'&&!receipts.length&&<span className="block mt-1 text-[10px]" style={{color:'var(--text-dim)'}}>{verified?.kind==='no-write'?L('已完成此阶段，无工程写入','Stage completed without project writes'):verified?.kind==='timeline-commit'?L('时间线变更已保存并核验','Timeline changes saved and verified'):L('已记录完成，未附已核验成果文件','Completion recorded, no verified deliverable attached')}</span>}
              {mayContinue.has(t.status)&&currentRevision&&t.baseRevision!==currentRevision&&<p className="mt-1 text-[10px]" style={{color:'var(--accent)'}}>{L('工程版本已变化，不能重跑旧任务。请依据当前工程明确新任务。','Project revision changed. Do not replay; plan a new task against the current project.')}</p>}
              {t.status==='save-required'&&<p className="mt-1 text-[10px]" style={{color:'var(--accent)'}}>{L('时间线已有变更，先保存当前工程才能记录完成；不会自动继续。','Timeline was changed; save the project before recording completion. No automatic continuation.')}</p>}
              {t.budget&&(t.budget.maxModelCalls!==undefined||t.budget.maxToolCalls!==undefined)&&<p className="mt-1 text-[10px]" style={{color:'var(--text-dim)'}}>{L('原阶段上限（非授权）','Recorded limit, not permission')}{t.budget.maxModelCalls!==undefined&&<> · {t.budget.maxModelCalls} {L('模型请求','model calls')}</>}{t.budget.maxToolCalls!==undefined&&<> · {t.budget.maxToolCalls} {L('工具调用','tool calls')}</>}</p>}
              <div className="flex items-center flex-wrap gap-1.5 mt-1">
                {eligible&&<button type="button" data-testid={'work-memory-continue-'+t.id} disabled={disabled} onClick={()=>setConfirm({id:t.id,version:snapshot!.version,brief:t.brief})} className="vt-hover flex gap-1 items-center rounded-md px-1.5 py-1 disabled:opacity-40" style={{color:'var(--accent)'}}><Play size={11}/>{L('继续…','Continue…')}</button>}
                {onPause&&t.status==='running'&&t.handoff?.sessionId&&<button type="button" data-testid={'work-memory-pause-'+t.id} disabled={!!pending||!!loading} onClick={()=>void perform(t.id,()=>onPause(t.id,snapshot!.version))} className="vt-hover flex gap-1 items-center rounded-md px-1.5 py-1 disabled:opacity-40"><Pause size={12}/>{L('请求暂停','Request pause')}</button>}
                {onOpenHandoff&&t.handoff?.sessionId&&<button type="button" data-testid={'work-memory-handoff-'+t.id} disabled={disabled} onClick={()=>void perform(t.id,()=>onOpenHandoff(t.handoff!))} className="vt-hover flex gap-1 items-center rounded-md px-1.5 py-1 disabled:opacity-40"><FolderOpen size={12}/>{L('查看项目导演','View project director')}{t.handoff.displayName&&<span className="truncate max-w-[110px]">{t.handoff.displayName}</span>}<ArrowUpRight size={10}/></button>}
              </div>
              {pending===t.id&&<p className="mt-1 flex items-center gap-1" style={{color:'var(--text-dim)'}}><Loader2 size={12} className="animate-spin"/>{L('正在等待主进程回复，尚未改变阶段状态。','Awaiting host response; stage state has not changed.')}</p>}
              {eligible&&confirm?.id===t.id&&snapshot?.version===confirm.version&&<div className="mt-2 rounded-md px-2 py-2 space-y-1.5" style={{background:'var(--field)',border:'1px solid var(--stroke)'}}>
                <p className="leading-relaxed">{L('只继续这个阶段。接下来由主进程重新核验项目、模型及操作权限；可能使用所选模型的额度。','Continue only this stage. The host must recheck the project, model and permission; the chosen model credits may be used.')}</p>
                <div className="flex gap-2 justify-end"><button type="button" onClick={()=>setConfirm(undefined)} className="vt-hover px-2 py-1 rounded">{L('取消','Cancel')}</button><button type="button" data-testid={'work-memory-continue-confirm-'+t.id} disabled={disabled} onClick={()=>void perform(t.id,()=>onContinue!(confirm.id,confirm.version))} className="rounded px-2 py-1 font-medium disabled:opacity-40" style={{background:'var(--accent)',color:'#fff'}}>{L('确认继续','Confirm continue')}</button></div>
              </div>}
            </li>;
          })}
          {tasks.length>limit&&<li><button type="button" data-testid="work-memory-load-more" className="vt-hover rounded px-2 py-1 w-full" onClick={()=>setLimit(n=>n+12)}>{L('查看更多阶段','Show more stages')} · {tasks.length-limit}</button></li>}
        </ol>}
        {facts.length>0&&<details data-testid="work-memory-facts"><summary className="cursor-pointer" style={{color:'var(--text-dim)'}}>{L('创作记忆','Creative memory')} · {facts.length}</summary><ul className="space-y-1 pt-1 list-disc pl-3">{facts.map((v,i)=><li key={i} className="whitespace-pre-wrap break-words leading-relaxed">{v}</li>)}</ul></details>}
      </div>}
    </div>
  </section>;
}
