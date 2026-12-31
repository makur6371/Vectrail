import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight, CheckCircle2, CircleAlert, Loader2, MessageSquarePlus, Send, Square, Workflow} from 'lucide-react';
import type {HomeSession,WorkbenchEvent,WorkbenchResult} from '../../main/magic/supervisor/workbench';
import type {AgentTask} from '../../main/magic/supervisor/kernel';
import type {AgentProviderStatus,RecentProjectCard} from '../../shared/agentTypes';
import {providerModelOptionId} from '../../shared/providerProfiles';
import {AgentMessageMarkdown} from './AgentMessageMarkdown';
import {ModelBrandIcon} from './AgentBrandIcon';
import {useI18n} from '../i18n';

const HISTORY_KEY='vectrail.workbench.session.v1';
type HistoryEntry={id:string;title:string;binding:HomeSession['binding']};
const errorText=(error:unknown)=>(error instanceof Error?error.message:String(error)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i,'');
function remembered(){try{return localStorage.getItem(HISTORY_KEY)||'';}catch{return '';}}
function remember(id:string){try{if(id)localStorage.setItem(HISTORY_KEY,id);else localStorage.removeItem(HISTORY_KEY);}catch{/* backend remains authoritative */}}

export function useHomeWorkbench(){
  const [session,setSession]=useState<HomeSession>();
  const [history,setHistory]=useState<HistoryEntry[]>([]);
  const [active,setActive]=useState<WorkbenchEvent>();
  const [task,setTask]=useState<AgentTask>();
  const [result,setResult]=useState<WorkbenchResult>();
  const [events,setEvents]=useState<WorkbenchEvent[]>([]);
  const [pending,setPending]=useState(false);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [workspaceId,setWorkspaceId]=useState('');
  const sessionRef=useRef('');
  const activeRef=useRef<WorkbenchEvent|undefined>();
  const pendingRef=useRef(false);
  const eventGeneration=useRef(0);
  const mounted=useRef(true);
  const refreshHistory=async()=>{const list=await window.vectrail.workbenchListSessions();if(mounted.current)setHistory(list);return list;};
  const refreshSession=async(id:string,select=false)=>{
    const next=await window.vectrail.workbenchGetSession(id);
    if(!mounted.current||!next||sessionRef.current!==id)return next;
    setSession(next);
    if(select)setWorkspaceId(Object.keys(next.workspaceSessions).at(-1)||'');
    return next;
  };
  const selectSession=async(id:string)=>{
    if(pendingRef.current||activeRef.current)return;
    sessionRef.current=id;remember(id);setSession(undefined);setResult(undefined);setTask(undefined);setEvents([]);setError('');setWorkspaceId('');setLoading(!!id);
    if(id)try{await refreshSession(id,true);}catch(e){if(sessionRef.current===id)setError(errorText(e));}finally{if(sessionRef.current===id)setLoading(false);}
  };
  useEffect(()=>{
    mounted.current=true;
    let live=true;
    const applyEvent=(event:WorkbenchEvent)=>{
      if(!live)return;
      eventGeneration.current++;
      // A different renderer/reload can be observing an existing operation.
      if(sessionRef.current!==event.homeSessionId){
        sessionRef.current=event.homeSessionId;remember(event.homeSessionId);setEvents([]);setResult(undefined);setTask(undefined);setError('');
        void refreshSession(event.homeSessionId,true).catch(e=>setError(errorText(e)));
      }
      const next=event.phase==='finished'?undefined:event;
      activeRef.current=next;setActive(next);
      setEvents(prev=>[...prev.slice(-79),event]);
      if(event.taskId)void window.vectrail.workbenchGetTask(event.taskId).then(t=>{
        if(live&&sessionRef.current===event.homeSessionId&&t){setTask(t);setWorkspaceId(t.workspace.workspaceId);}
      }).catch(e=>setError(errorText(e)));
      if(['handoff','review','finished'].includes(event.phase)||event.phase.startsWith('tool-completed:'))
        void refreshSession(event.homeSessionId).catch(e=>setError(errorText(e)));
      if(event.phase==='finished')void refreshHistory().catch(e=>setError(errorText(e)));
    };
    let unsubscribe=()=>{};
    try{
      unsubscribe=window.vectrail.onWorkbenchEvent(applyEvent);
      const initialVersion=eventGeneration.current;
      void Promise.all([refreshHistory(),window.vectrail.workbenchGetActive()]).then(async([list,liveEvent])=>{
        if(!live||eventGeneration.current!==initialVersion)return;
        if(liveEvent){applyEvent(liveEvent);return;}
        const saved=remembered();
        if(saved&&list.some(x=>x.id===saved)){sessionRef.current=saved;await refreshSession(saved,true);}
      }).catch(e=>{if(live)setError(errorText(e));}).finally(()=>{if(live)setLoading(false);});
    }catch(e){setError(errorText(e));setLoading(false);}
    return()=>{live=false;mounted.current=false;unsubscribe();};
  },[]);
  async function send(prompt:string,model:string,scope:'create'|'project'|'discuss',allowReferenceImport=false){
    const text=prompt.trim();
    if(!text||text.length>8000||pendingRef.current||activeRef.current||!model)return false;
    pendingRef.current=true;setPending(true);setError('');setResult(undefined);setTask(undefined);setEvents([]);
    try{
      let home=session;
      if(!home){
        home=await window.vectrail.workbenchCreateSession(model);
        sessionRef.current=home.id;remember(home.id);setSession(home);
      }else if(providerModelOptionId(home.binding.providerId,home.binding.model)!==model){
        throw Error('This conversation is bound to another model. Start a new conversation to change it.');
      }
      const turn=await window.vectrail.workbenchSend({sessionId:home.id,prompt:text,
        selectedWorkspaceId:scope==='project'?workspaceId:undefined,
        allowCreate:scope==='create',allowBrief:scope!=='discuss',allowHandoff:scope!=='discuss',allowReferenceImport:scope==='project'&&allowReferenceImport});
      setResult(turn);if(turn.workspaceId)setWorkspaceId(turn.workspaceId);
      if(turn.taskId)setTask(await window.vectrail.workbenchGetTask(turn.taskId));
      const updated=await refreshSession(home.id);await refreshHistory();
      // If the approval was declined, the backend did not append the user's
      // message. Keep the editable input rather than silently losing it.
      return !!updated&&updated.messages.length>home.messages.length;
    }catch(e){setError(errorText(e));return false;}
    finally{
      try{const actual=await window.vectrail.workbenchGetActive();activeRef.current=actual;setActive(actual);}catch(e){setError(errorText(e));}
      pendingRef.current=false;setPending(false);
    }
  }
  async function stop(){
    const id=activeRef.current?.homeSessionId;
    if(!id)return;
    try{if(!await window.vectrail.workbenchStop(id))setError('No matching running Workbench task.');}
    catch(e){setError(errorText(e));}
  }
  async function review(decision:'commit'|'discard'){
    const current=activeRef.current;
    if(current?.phase!=='review'||!current.taskId||pendingRef.current)return false;
    pendingRef.current=true;setPending(true);setError('');
    try{
      const completed=await window.vectrail.workbenchReview(current.taskId,decision);
      setTask(completed);
      setResult({ok:completed.state==='succeeded',homeSessionId:current.homeSessionId,workspaceId:completed.workspace.workspaceId,taskId:completed.id,
        projectSessionId:completed.sessionId,summary:completed.handoff?.summary||completed.state,state:completed.state==='succeeded'?'complete':completed.state==='cancelled'?'cancelled':'failed'});
      await refreshSession(current.homeSessionId);await refreshHistory();return true;
    }catch(e){setError(errorText(e));return false;}
    finally{
      try{const actual=await window.vectrail.workbenchGetActive();activeRef.current=actual;setActive(actual);}catch(e){setError(errorText(e));}
      pendingRef.current=false;setPending(false);
    }
  }
  return {session,history,active,task,result,events,pending,loading,error,workspaceId,setWorkspaceId,selectSession,send,stop,review,
    busy:pending||!!active};
}
export type HomeWorkbenchController=ReturnType<typeof useHomeWorkbench>;
const phaseLabels:Record<string,[string,string]>={
  planning:['正在理解任务','Understanding the task'],handoff:['已请求项目 Agent 接手','Handing off to project Agent'],preparing:['准备项目工作区','Preparing project workspace'],running:['项目 Agent 执行中','Project Agent working'],waiting_approval:['等待审批','Waiting for approval'],review:['剪辑草稿待审阅','Draft ready for review'],stopping:['正在停止','Stopping'],finished:['本轮运行结束','Run ended'],blocked:['任务受阻','Task blocked'],
  workspace_list:['读取项目列表','Read project list'],workspace_create:['新建项目','Create project'],workspace_write_brief:['写入创作脚本','Write creative brief'],workspace_handoff:['安排项目剪辑','Schedule project editing'],workspace_import_reference:['导入已授权参考视频','Import authorized reference video'],
  awaiting_approval:['等待链接操作授权','Awaiting link approval'],resolving:['解析参考链接','Resolving link'],downloading:['下载已授权视频','Downloading authorized video'],verifying:['验证素材','Verifying media'],committing:['保存素材至工程','Saving asset to project'],imported:['已导入素材','Asset imported'],failed:['导入失败','Import failed'],cancelled:['导入已取消','Import cancelled'],
};
function phaseLabel(phase:string,L:(zh:string,en:string)=>string){
  const [kind,name]=phase.split(':');
  if(name){
    const label=phaseLabels[name];const desc=label?L(...label):L('工作台工具','Workbench tool');
    return kind==='plugin-import'?desc:kind==='tool-completed'?L('已完成：','Completed: ')+desc:kind==='tool-error'?L('失败：','Failed: ')+desc:L('正在：','Running: ')+desc;
  }
  const label=phaseLabels[kind];return label?L(...label):L('工作台运行中','Workbench working');
}
const resultLabels={complete:['本轮完成','Turn completed'],review:['草稿待审阅','Draft awaiting review'],failed:['未完成／任务受阻','Failed or blocked'],cancelled:['已停止／未继续执行','Stopped or not continued']} as const;
type OpenProject=(workspaceId:string,sessionId?:string,reviewTaskId?:string)=>Promise<void>;

export function HomeWorkbench({controller:wb,status,cards,onSettings,onOpenProject,isDirty}:{controller:HomeWorkbenchController;status?:AgentProviderStatus;cards:RecentProjectCard[];onSettings:()=>void;onOpenProject:OpenProject;isDirty:boolean}){
  const {L}=useI18n();
  const [prompt,setPrompt]=useState('');
  const [model,setModel]=useState('');
  const [discuss,setDiscuss]=useState(false);
  const [allowReferenceImport,setAllowReferenceImport]=useState(false);
  useEffect(()=>setAllowReferenceImport(false),[prompt,wb.workspaceId,discuss]);
  const [navigationError,setNavigationError]=useState('');
  const messages=useRef<HTMLDivElement>(null);
  const models=status?.models??[];
  const selected=wb.session?providerModelOptionId(wb.session.binding.providerId,wb.session.binding.model):model;
  const option=models.find(m=>m.id===selected);
  const ready=status?.availability==='available'&&!!option;
  const known=cards.filter(c=>c.exists&&!!c.workspaceId);
  const targetKnown=!!known.find(c=>c.workspaceId===wb.workspaceId);
  const canRequestReference=!discuss&&!!known.find(c=>c.workspaceId===wb.workspaceId&&c.managed)&&/https:\/\//.test(prompt);
  // No invisible fallback to a different model or project when a bound one is unavailable.
  const canSend=!wb.loading&&!wb.busy&&!isDirty&&ready&&!!prompt.trim()&&(!wb.workspaceId||targetKnown||discuss);
  const reviewing=wb.active?.phase==='review'&&!!wb.active.taskId&&!!wb.task&&wb.task.id===wb.active.taskId;
  const finalWorkspace=wb.task?.workspace.workspaceId||wb.result?.workspaceId;
  const finalSession=wb.task?.sessionId||wb.result?.projectSessionId;
  const label=wb.active?phaseLabel(wb.active.phase,L):wb.pending?L('等待确认或响应','Waiting for confirmation or response'):null;
  const [details,setDetails]=useState(false);
  useEffect(()=>{if(messages.current)messages.current.scrollTop=messages.current.scrollHeight;},[wb.session?.messages.length]);
  const run=()=>{if(!canSend)return;const original=prompt;void wb.send(original,selected,discuss?'discuss':wb.workspaceId?'project':'create',canRequestReference&&allowReferenceImport).then(ok=>{if(ok)setPrompt(p=>p===original?'':p);});};
  const open=async()=>{if(!finalWorkspace)return;setNavigationError('');try{await onOpenProject(finalWorkspace,finalSession,reviewing?wb.active!.taskId:undefined);}catch(e){setNavigationError(errorText(e));}};
  return <section data-testid="home-workbench" className="w-full max-w-[760px] 2xl:max-w-[820px] mx-auto space-y-5 pt-3">
    <header className="text-center space-y-2">
      <h1 className="text-[29px] xl:text-[31px] font-semibold tracking-tight">{L('今天想创作什么视频？','What would you like to create today?')}</h1>
      <p className="text-[13px] xl:text-[14px]" style={{color:'var(--text-dim)'}}>{L('直接告诉工作台你的想法，安排创作、项目与剪辑。','Describe your idea to plan, organize projects and edit.')}</p>
    </header>
    <div className="flex items-center gap-2 flex-wrap">
      <select data-testid="workbench-history" aria-label={L('工作台会话','Workbench conversation')} value={wb.session?.id||''} disabled={wb.busy||wb.loading}
        onChange={e=>void wb.selectSession(e.target.value)} className="min-w-0 flex-1 max-w-[330px] px-3 py-2 rounded-lg text-[12px]" style={{background:'var(--field)',color:'var(--text)',border:'1px solid var(--stroke)'}}>
        <option value="">{L('新会话','New conversation')}</option>
        {[...wb.history].reverse().map(h=><option key={h.id} value={h.id}>{h.title}</option>)}
      </select>
      <button type="button" data-testid="workbench-new-chat" disabled={wb.busy||wb.loading} onClick={()=>{void wb.selectSession('');setPrompt('');setModel('');setDiscuss(false);}}
        className="vt-hover inline-flex items-center gap-1.5 px-2 py-1.5 rounded-md text-[12px] disabled:opacity-40" title={L('新会话可重新选择模型','Start a new conversation to choose a different model')}><MessageSquarePlus size={15}/>{L('新会话','New chat')}</button>
    </div>
    {!!wb.session?.messages.length&&<div data-testid="workbench-conversation" ref={messages} className="space-y-4 max-h-[40vh] overflow-y-auto py-2 pr-2">
      {wb.session.messages.map((m,i)=><div key={i} className={m.role==='user'?'flex justify-end':'flex justify-start'}>
        <div className={'max-w-[88%] text-[13px] leading-relaxed '+(m.role==='user'?'rounded-2xl px-4 py-2.5 whitespace-pre-wrap':'px-1 py-1')} style={{background:m.role==='user'?'var(--raised)':'transparent',color:'var(--text)'}}>
          {m.role==='user'?m.content:<AgentMessageMarkdown text={m.content}/>}
        </div>
      </div>)}
    </div>}
    {(wb.active||wb.events.length>0||wb.result)&&<section data-testid="workbench-status" className="rounded-xl px-4 py-3 space-y-2 text-[12px]" style={{background:'var(--panel)',border:'1px solid var(--stroke)'}}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          {wb.active&&wb.active.phase!=='review'?<Loader2 size={15} className="animate-spin"/>:wb.result?.state==='failed'?<CircleAlert size={15}/>:<Workflow size={15}/>}
          <strong>{label|| (wb.result?L(resultLabels[wb.result.state][0],resultLabels[wb.result.state][1]):L('本轮运行状态','Last run status'))}</strong>
        </div>
        {wb.active&&wb.active.phase!=='review'&&<button data-testid="workbench-stop" type="button" className="vt-hover px-2 py-1 rounded flex items-center gap-1" onClick={()=>void wb.stop()}><Square size={11}/>{L('停止','Stop')}</button>}
      </div>
      {wb.events.some(e=>e.phase.startsWith('tool-completed:')||e.phase.startsWith('tool-error:'))&&<p className="text-[11px]" style={{color:'var(--text-dim)'}}>{wb.events.filter(e=>e.phase.startsWith('tool-completed:')||e.phase.startsWith('tool-error:')).slice(-4).map(e=>phaseLabel(e.phase,L)).join(' · ')}</p>}
      {wb.events.length>0&&<details open={details} onToggle={e=>setDetails(e.currentTarget.open)}><summary className="cursor-pointer text-[11px]" style={{color:'var(--text-dim)'}}>{L('工作过程','Work activity')} · {wb.events.length}</summary>
        <ol className="pt-1 space-y-1 max-h-[140px] overflow-y-auto">{wb.events.map((e,i)=><li key={i} className="flex items-center gap-1.5" style={{color:e.phase.startsWith('tool-error:')?'var(--accent)':'var(--text-dim)'}}>{e.phase.startsWith('tool-completed:')?<CheckCircle2 size={12}/>:e.phase.startsWith('tool-error:')?<CircleAlert size={12}/>:<span className="w-3 text-center">·</span>}{phaseLabel(e.phase,L)}</li>)}</ol>
      </details>}
      {wb.result&&wb.result.summary!==wb.session?.messages.at(-1)?.content&&<p className="whitespace-pre-wrap" style={{color:'var(--text-dim)'}}>{wb.result.summary}</p>}
      {reviewing&&<div className="flex items-center gap-2 flex-wrap pt-1">
        <span>{L('剪辑结果尚未写入时间线，请先预览确认。','Editing changes are not applied. Preview before confirming.')}</span>
        <button type="button" data-testid="workbench-preview-draft" onClick={()=>void open()} className="rounded-md px-3 py-1.5 font-semibold" style={{background:'var(--accent)',color:'#fff'}}>{L('查看草稿','Preview draft')}</button>
        <button type="button" disabled={wb.pending} data-testid="workbench-discard-draft" onClick={()=>void wb.review('discard')} className="vt-hover rounded px-2 py-1.5 disabled:opacity-40">{L('放弃草稿','Discard draft')}</button>
      </div>}
      {!wb.busy&&finalWorkspace&&<button type="button" data-testid="workbench-open-project" onClick={()=>void open()} className="vt-hover rounded flex items-center gap-1 px-2 py-1.5">{L('打开关联项目','Open related project')}<ArrowUpRight size={12}/></button>}
    </section>}
    <div data-testid="home-task-composer" className="rounded-2xl p-4 xl:p-5 space-y-3 shadow-sm" style={{background:'var(--raised)',border:'1px solid var(--stroke)'}}>
      <textarea aria-label={L('描述创作意图','Describe your creative intent')} data-testid="home-task-input" value={prompt} rows={3} maxLength={8000} onChange={e=>setPrompt(e.target.value)}
        placeholder={L('例如：制作一条介绍新产品的科技口播视频，先梳理脚本和开场，再设计画面…','e.g. Create a technology video, plan the opening, then design the visuals...')}
        className="w-full min-h-[88px] bg-transparent text-[15px] leading-relaxed outline-none resize-y" onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();run();}}}/>
      <div className="flex items-center gap-2 flex-wrap pt-3" style={{borderTop:'1px solid var(--stroke)'}}>
        <div className="flex items-center gap-2 min-w-0">
          {option&&<ModelBrandIcon modelId={option.id} displayName={option.displayName} group={option.group} size={18}/>}
          <select data-testid="workbench-model" aria-label={L('内置 Agent 模型','Built-in model')} disabled={!!wb.session||wb.busy} value={selected}
            onChange={e=>setModel(e.target.value)} className="min-w-0 max-w-[200px] px-2 py-1.5 rounded text-[12px]" style={{background:'var(--field)',color:'var(--text)',border:'1px solid var(--stroke)'}}>
            <option value="">{L('选择内置模型','Choose built-in model')}</option>
            {!option&&wb.session&&<option value={selected}>{wb.session.binding.model} · {L('不可用','Unavailable')}</option>}
            {models.map(m=><option key={m.id} value={m.id}>{m.displayName}</option>)}
          </select>
        </div>
        <select data-testid="workbench-project" aria-label={L('关联项目，可选','Related project, optional')} value={wb.workspaceId} disabled={wb.busy||discuss} onChange={e=>wb.setWorkspaceId(e.target.value)}
          className="min-w-0 max-w-[190px] px-2 py-1.5 rounded text-[12px]" style={{background:'var(--field)',color:'var(--text)',border:'1px solid var(--stroke)'}}>
          <option value="">{L('由 Agent 规划项目','Let Agent plan project')}</option>
          {wb.workspaceId&&!targetKnown&&<option value={wb.workspaceId}>{L('关联项目暂不可用','Related project unavailable')}</option>}
          {known.map(c=><option key={c.workspaceId} value={c.workspaceId}>{c.title}</option>)}
        </select>
        <label className="flex items-center gap-1 text-[11px]" style={{color:'var(--text-dim)'}}><input type="checkbox" disabled={wb.busy} checked={discuss} onChange={e=>setDiscuss(e.target.checked)}/>{L('仅讨论','Discuss only')}</label>
        {canRequestReference&&<label className="flex items-center gap-1 text-[11px]" style={{color:'var(--text-dim)'}}><input data-testid="workbench-reference-import" type="checkbox" disabled={wb.busy} checked={allowReferenceImport} onChange={e=>setAllowReferenceImport(e.target.checked)}/>{L('允许导入文中链接（另行确认）','Import the link (separate approval)')}</label>}
        <button type="button" disabled={!canSend} data-testid="btn-home-start-agent" onClick={run} className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[13px] font-semibold disabled:opacity-40" style={{background:'var(--accent)',color:'#fff'}}><Send size={14}/>{L('发送','Send')}</button>
      </div>
      <p className="text-[11px]" style={{color:'var(--text-dim)'}}>{L('支持内置 Agent 模型。发送时确认模型与项目范围；剪辑草稿需你确认后才提交。','Built-in models only. Sending confirms model and project scope; edits require draft review.')}</p>
      {!ready&&<div className="flex items-center gap-2 text-[12px]" role="status" style={{color:'var(--text-dim)'}}>{status?.turnSupported===false?L('内置 Agent 运行时缺失或不兼容，请检查安装。','The built-in Agent runtime is missing or incompatible; check installation.'):L('请选择已配置的内置模型；未配置时不会发起请求。','Choose a configured built-in model; no request runs otherwise.')}<button type="button" onClick={onSettings} className="vt-hover underline">{L('模型设置','Model settings')}</button></div>}
      {isDirty&&<p role="status" className="text-[12px]" style={{color:'var(--accent)'}}>{L('当前工程有未保存修改，请先保存或处理。','Save or resolve unsaved project changes first.')}</p>}
      {(wb.error||navigationError)&&<p role="alert" className="text-[12px] whitespace-pre-wrap" style={{color:'var(--accent)'}}>{wb.error||navigationError}</p>}
    </div>
  </section>;
}
