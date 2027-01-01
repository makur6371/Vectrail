import {useEffect,useState} from 'react';
import {FolderOpen} from 'lucide-react';
import type {RecentProjectCard} from '../../shared/agentTypes';
import {taskActivityLabel,type TaskActivityOperation} from '../../shared/taskActivity';
import {useI18n} from '../i18n';

/** Read-only durable activity. Subscribe before loading, coalesce updates,
 * preserve old rows on failure, and never poll or start a model. */
export function TaskActivityPanel({homeId,cards,onOpenProject}:{homeId:string;cards:RecentProjectCard[];onOpenProject:(workspaceId:string,sessionId?:string,reviewTaskId?:string)=>Promise<void>}){
 const {L}=useI18n(),zh=L('zh','en')==='zh';
 const [rows,setRows]=useState<TaskActivityOperation[]>([]),[warning,setWarning]=useState(false),[visible,setVisible]=useState(6),[showArchived,setShowArchived]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  let live=true,inFlight=false,dirty=true;
  setRows([]);setWarning(false);setError('');
  async function refresh(){if(inFlight||!live)return;inFlight=true;try{while(live&&dirty){dirty=false;try{const result=await window.vectrail.taskActivitySnapshot(homeId,showArchived);if(live){setRows(result.operations);setWarning(result.warning);}}catch{if(live)setWarning(true);}}}finally{inFlight=false;}}
  if(typeof window.vectrail.taskActivitySnapshot!=='function'||typeof window.vectrail.onTaskActivityEvent!=='function'){setWarning(true);return;}
  const unsubscribe=window.vectrail.onTaskActivityEvent(event=>{if(event.homeId===homeId){dirty=true;void refresh();}});void refresh();return()=>{live=false;unsubscribe();};
 },[homeId,showArchived]);
 const open=async(op:TaskActivityOperation)=>{if(!op.workspaceId)return;setError('');try{await onOpenProject(op.workspaceId,op.sessionId,op.status==='review'?op.taskId:undefined);}catch{setError(L('暂时无法打开该项目，现有任务和项目均未修改。','Could not open this project right now. Existing tasks and projects were not changed.'));}};
 return <section data-testid="home-task-activity" aria-label={L('跨项目任务','Project tasks')} className="my-3 space-y-2">
  <div className="flex items-center justify-between gap-2"><strong className="text-[12px]">{L('跨项目任务','Project tasks')}</strong><button type="button" className="vt-hover rounded px-1.5 py-1 text-[10px]" aria-pressed={showArchived} onClick={()=>setShowArchived(v=>!v)}>{showArchived?L('隐藏归档','Hide archived'):L('查看归档','Show archived')}</button></div>
  {warning&&<p role="status" className="text-[11px]" style={{color:'var(--text-dim)'}}>{L('部分活动暂时无法读取或保存；不改变实际任务状态。','Some activity could not be read or saved; actual task status is unchanged.')}</p>}
  {rows.length===0&&!warning&&<p className="text-[11px]" style={{color:'var(--text-dim)'}}>{L('新的创作任务会出现在这里。','New creative tasks appear here.')}</p>}
  {rows.slice(0,visible).map(op=>{
    const card=cards.find(c=>c.workspaceId===op.workspaceId&&c.exists),last=op.events.filter(e=>e.kind!=='acknowledged'&&e.kind!=='archived').at(-1);
    if(!last)return null;
    return <article key={op.operationId} data-testid="home-task-activity-row" data-status={op.status} className="rounded-xl px-3 py-2.5 space-y-1" style={{border:'1px solid var(--stroke)',background:'var(--panel)'}}>
      <div className="flex items-center gap-2 justify-between"><span className="font-medium text-[12px] truncate">{card?.title??(op.workspaceId?L('关联项目','Linked project'):L('创作请求','Creative request'))}</span>{op.archived&&<span className="text-[10px]" style={{color:'var(--text-dim)'}}>{L('归档','Archived')}</span>}</div>
      <p className="text-[12px] break-words" style={{color:'var(--text)'}}>{taskActivityLabel(last,zh)}</p>
      <div className="flex justify-between items-center gap-2"><time className="text-[10px]" style={{color:'var(--text-dim)'}}>{new Date(op.updatedAt).toLocaleString()}</time>{op.workspaceId&&<button type="button" disabled={!card} className="vt-hover rounded px-2 py-1 flex items-center gap-1 text-[11px] disabled:opacity-50" onClick={()=>void open(op)}><FolderOpen size={13}/>{L('打开项目','Open project')}</button>}</div>
    </article>;
  })}
  {rows.length>visible&&<button type="button" className="vt-hover rounded text-[11px] px-2 py-1" onClick={()=>setVisible(v=>v+20)}>{L('查看更多','Show more')} ({rows.length})</button>}{visible>6&&<button type="button" className="vt-hover rounded text-[11px] px-2 py-1" onClick={()=>setVisible(6)}>{L('收起','Show less')}</button>}
  {error&&<p role="alert" className="text-[11px]" style={{color:'var(--text-dim)'}}>{error}</p>}
 </section>;
}
