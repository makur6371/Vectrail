import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {ArrowUpRight, CheckCircle2, CircleAlert, FolderOpen, Loader2, Plus, Send, Square, Workflow} from 'lucide-react';
import type {HomeSession,WorkbenchEvent,WorkbenchResult} from '../../main/magic/supervisor/workbench';
import type {AgentTask} from '../../main/magic/supervisor/kernel';
import type {AgentProviderStatus,RecentProjectCard} from '../../shared/agentTypes';
import {providerModelOptionId} from '../../shared/providerProfiles';
import {AgentMessageMarkdown} from './AgentMessageMarkdown';
import {ModelBrandIcon} from './AgentBrandIcon';
import {useI18n} from '../i18n';

type WorkbenchMode='discuss'|'create'|'brief'|'handoff'|'reference-import';
type ComposerDraft={prompt:string;model:string;mode:WorkbenchMode};
const emptyComposer:ComposerDraft={prompt:'',model:'',mode:'discuss'};
const NEW_DRAFT='@new';

type HistoryEntry={id:string;title:string;binding:HomeSession['binding']};
const errorText=(error:unknown)=>(error instanceof Error?error.message:String(error)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i,'');

export function useHomeWorkbench(){
  const [session,setSession]=useState<HomeSession>();
  const [history,setHistory]=useState<HistoryEntry[]>([]);
  // Main is the first persisted home session. The backend preserves insertion order.
  const [canonicalId,setCanonicalId]=useState('');
  const canonicalRef=useRef('');
  const [active,setActive]=useState<WorkbenchEvent>();
  const [task,setTask]=useState<AgentTask>();
  const [result,setResult]=useState<WorkbenchResult>();
  const [events,setEvents]=useState<WorkbenchEvent[]>([]);
  const [pending,setPending]=useState(false);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [workspaceId,setWorkspaceId]=useState('');
  // In-memory unsent input and scroll position survive opening a director
  // space and returning to the very same global conversation.
  const [drafts,setDrafts]=useState<Record<string,ComposerDraft>>({});
  const scrollPositions=useRef(new Map<string,number>());
  const [pendingMessage,setPendingMessage]=useState<{id:string;text:string;previousCount:number}>();

  const sessionRef=useRef('');
  const activeRef=useRef<WorkbenchEvent|undefined>();
  const pendingRef=useRef(false);
  const eventGeneration=useRef(0);
  const mounted=useRef(true);
  const composerKey=session?.id||sessionRef.current||NEW_DRAFT;
  const composer=drafts[composerKey]??emptyComposer;
  const updateComposer=(patch:Partial<ComposerDraft>)=>setDrafts(prev=>({...prev,[composerKey]:{...(prev[composerKey]??emptyComposer),...patch}}));
  const refreshHistory=async()=>{const list=await window.vectrail.workbenchListSessions();if(mounted.current){setHistory(list);const main=list[0]?.id||'';canonicalRef.current=main;setCanonicalId(main);}return list;};
  const refreshSession=async(id:string)=>{
    const next=await window.vectrail.workbenchGetSession(id);
    if(!mounted.current||!next||sessionRef.current!==id)return next;
    setSession(next);
    return next;
  };
  const selectSession=async(id:string)=>{
    if(pendingRef.current||activeRef.current)return;
    const target=id||canonicalRef.current;
    if(target&&target===sessionRef.current&&session)return;
    id=target;
    sessionRef.current=id;setSession(undefined);setPendingMessage(undefined);setResult(undefined);setTask(undefined);setEvents([]);setError('');setWorkspaceId('');setLoading(!!id);
    if(id)try{await refreshSession(id);}catch(e){if(sessionRef.current===id)setError(errorText(e));}finally{if(sessionRef.current===id)setLoading(false);}
  };
  useEffect(()=>{
    mounted.current=true;
    let live=true;
    const applyEvent=(event:WorkbenchEvent)=>{
      if(!live)return;
      eventGeneration.current++;
      // A different renderer/reload can be observing an existing operation.
      if(sessionRef.current!==event.homeSessionId){
        sessionRef.current=event.homeSessionId;setWorkspaceId('');setEvents([]);setResult(undefined);setTask(undefined);setError('');
        void refreshSession(event.homeSessionId).catch(e=>setError(errorText(e)));
      }
      const next=event.phase==='finished'?undefined:event;
      activeRef.current=next;setActive(next);
      setEvents(prev=>[...prev.slice(-79),event]);
      if(event.taskId)void window.vectrail.workbenchGetTask(event.taskId).then(t=>{
        if(live&&sessionRef.current===event.homeSessionId&&t){setTask(t);}
      }).catch(e=>setError(errorText(e)));
      if(['planning','handoff','review','finished'].includes(event.phase)||event.phase.startsWith('tool-completed:'))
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
        const main=list[0]?.id;
        if(main){sessionRef.current=main;await refreshSession(main);}
      }).catch(e=>{if(live)setError(errorText(e));}).finally(()=>{if(live)setLoading(false);});
    }catch(e){setError(errorText(e));setLoading(false);}
    return()=>{live=false;mounted.current=false;unsubscribe();};
  },[]);
  async function send(prompt:string,model:string,mode:WorkbenchMode,workspace?:RecentProjectCard){
    const text=prompt.trim();
    if(!text||text.length>8000||pendingRef.current||activeRef.current||!model||loading)return false;
    if(canonicalRef.current&&sessionRef.current!==canonicalRef.current){setError('Archived conversations are read-only. Return to the main supervisor.');return false;}
    pendingRef.current=true;setPending(true);setError('');setResult(undefined);setTask(undefined);setEvents([]);
    try{
      let home=session;
      if(!home){
        // Re-read before creating; a persisted conversation always wins.
        const list=await refreshHistory();
        if(list.length){
          sessionRef.current=list[0].id;await refreshSession(list[0].id);
          throw Error('Main conversation restored. Please send again.');
        }
        home=await window.vectrail.workbenchCreateSession(model);
        const id=home.id;
        setDrafts(prev=>{const next={...prev,[id]:{...(prev[NEW_DRAFT]??emptyComposer),prompt:text,model,mode:'discuss' as const}};delete next[NEW_DRAFT];return next;});
        sessionRef.current=home.id;canonicalRef.current=home.id;setCanonicalId(home.id);setSession(home);
      }else if(providerModelOptionId(home.binding.providerId,home.binding.model)!==model){
        throw Error('The main conversation is bound to its original model. Restore this provider/model in Settings.');
      }
      const id=home.id, previousCount=home.messages.length;
      setPendingMessage({id,text,previousCount});
      // Every write intent is explicit, once per turn. Reset to discussion
      // after the user's click, so a later greeting cannot inherit it.
      setDrafts(prev=>({...prev,[id]:{...(prev[id]??emptyComposer),mode:'discuss'}}));setWorkspaceId('');
      const turn=await window.vectrail.workbenchSend({sessionId:id,prompt:text,mode,modelSelection:model,
        ...((mode==='brief'||mode==='handoff'||mode==='reference-import')&&workspace?.workspaceId&&workspace.revision?{selectedWorkspaceId:workspace.workspaceId,expectedRevision:workspace.revision}:{})});
      setResult(turn);
      if(turn.taskId)setTask(await window.vectrail.workbenchGetTask(turn.taskId));
      const updated=await refreshSession(home.id);await refreshHistory();
      // If the approval was declined, the backend did not append the user's
      // message. Keep the editable input rather than silently losing it.
      const accepted=!!updated&&updated.messages.length>previousCount;
      if(accepted)setDrafts(prev=>({...prev,[id]:{...(prev[id]??emptyComposer),prompt:prev[id]?.prompt.trim()===text?'':prev[id]?.prompt??'',mode:'discuss'}}));
      return accepted;
    }catch(e){setError(errorText(e));return false;}
    finally{
      try{const actual=await window.vectrail.workbenchGetActive();activeRef.current=actual;setActive(actual);}catch(e){setError(errorText(e));}
      setPendingMessage(undefined);pendingRef.current=false;setPending(false);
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
  return {session,history,canonicalId,isArchive:!!session?.id&&!!canonicalId&&session.id!==canonicalId,active,task,result,events,pending,loading,error,workspaceId,setWorkspaceId,selectSession,send,stop,review,composer,composerKey,updateComposer,pendingMessage,
    scrollPositions:scrollPositions.current,busy:pending||!!active,hasConversation:!!session?.messages.length||!!active||pending||(loading&&!!sessionRef.current)};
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
type OpenProject=(workspaceId:string,sessionId?:string,reviewTaskId?:string,homeId?:string)=>Promise<void>;
const modes:Array<{id:WorkbenchMode;zh:string;en:string;description:[string,string]}>= [
  {id:'discuss',zh:'讨论',en:'Discuss',description:['只读询问，不新建或修改工程。','Read-only questions; no project changes.']},
  {id:'create',zh:'新建工程',en:'Create project',description:['仅新建一个工程到默认工作区。','Create one project in the default workspace.']},
  {id:'brief',zh:'创作脚本',en:'Write brief',description:['仅向选定工程写入一份新稿件。','Write one new brief into the chosen project.']},
  {id:'handoff',zh:'安排剪辑',en:'Direct edit',description:['仅交接一次项目导演剪辑任务；草稿另行审阅。','Hand off one director editing turn; draft review is separate.']},
  {id:'reference-import',zh:'导入参考链接',en:'Import reference link',description:['仅导入本消息的授权 HTTPS 链接；需独立网络确认。','Import only the authorized HTTPS link in this message after separate network approval.']},
];

export function HomeWorkbench({controller:wb,status,cards,onSettings,onOpenProject,isDirty,welcomeProjects,workMemoryPanel}:{controller:HomeWorkbenchController;status?:AgentProviderStatus;cards:RecentProjectCard[];onSettings:()=>void;onOpenProject:OpenProject;isDirty:boolean;welcomeProjects?:ReactNode;workMemoryPanel?:ReactNode}){
  const {L}=useI18n();
  const {prompt,model,mode:storedMode}=wb.composer;
  const [navigationError,setNavigationError]=useState('');
  const [details,setDetails]=useState(false);
  const [actionsOpen,setActionsOpen]=useState(false);
  // Hidden controls cannot carry an earlier write scope across navigation.
  const mode=actionsOpen?storedMode:'discuss';
  const messages=useRef<HTMLDivElement>(null);
  const nearBottom=useRef(true);
  const models=status?.models??[];
  const selected=wb.session?providerModelOptionId(wb.session.binding.providerId,wb.session.binding.model):model;
  const option=models.find(m=>m.id===selected);
  const ready=status?.availability==='available'&&!!option;
  const known=cards.filter(c=>c.exists&&!!c.workspaceId);
  const target=known.find(c=>c.workspaceId===wb.workspaceId);
  const writable=!!target?.workspaceId&&!!target.revision;
  const validScope=mode==='discuss'||mode==='create'||(writable&&(mode!=='reference-import'||Boolean(target?.managed&&/https:\/\//.test(prompt))));
  const canSend=!wb.isArchive&&!wb.loading&&!wb.busy&&ready&&!!prompt.trim()&&validScope&&(mode==='discuss'||!isDirty);
  const reviewing=wb.active?.phase==='review'&&!!wb.active.taskId&&!!wb.task&&wb.task.id===wb.active.taskId;
  const finalWorkspace=wb.task?.workspace.workspaceId||wb.result?.workspaceId;
  const finalSession=wb.task?.sessionId||wb.result?.projectSessionId;
  const label=wb.active?phaseLabel(wb.active.phase,L):wb.pending?L('正在处理这条消息','Processing your message'):null;
  const activeConversation=wb.hasConversation||wb.isArchive;
  const sessionTitle=wb.isArchive?(wb.history.find(h=>h.id===wb.session?.id)?.title||L('历史对话','Archived conversation')):L('总 Agent','Supervisor');
  const scope=modes.find(m=>m.id===mode)!;
  useEffect(()=>{setActionsOpen(false);},[wb.composerKey]);
  const pendingVisible=wb.pendingMessage&&wb.session&&wb.pendingMessage.id===wb.session.id&&wb.session.messages.length<=wb.pendingMessage.previousCount;
  useLayoutEffect(()=>{
    const el=messages.current;if(!el)return;
    const saved=wb.scrollPositions.get(wb.composerKey);el.scrollTop=saved??el.scrollHeight;
    nearBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<72;
  },[wb.composerKey,activeConversation]);
  useEffect(()=>{const el=messages.current;if(el&&nearBottom.current)el.scrollTop=el.scrollHeight;},[wb.session?.messages.length,wb.active?.phase,wb.events.length,wb.result,wb.pendingMessage,activeConversation]);
  const run=()=>{
    if(!canSend)return;nearBottom.current=true;setNavigationError('');setActionsOpen(false);
    void wb.send(prompt,selected,mode,mode==='discuss'||mode==='create'?undefined:target);
  };
  const open=async(workspaceId:string,sessionId?:string,reviewTaskId?:string)=>{
    setNavigationError('');try{await onOpenProject(workspaceId,sessionId,reviewTaskId,wb.session?.id);}catch(e){setNavigationError(errorText(e));}
  };
  const composer=<div data-testid="home-task-composer" className="home-task-composer px-3.5 py-3 space-y-2">
      <textarea aria-label={L('描述创作意图','Describe your creative intent')} data-testid="home-task-input" value={prompt} rows={3} maxLength={8000} onChange={e=>wb.updateComposer({prompt:e.target.value})}
        placeholder={activeConversation?L('继续告诉总 Agent 你的想法…','Continue the conversation…'):L('例如：我想制作一条科技口播视频，应该怎么开始？','e.g. I want to create a technology video. Where should I start?')}
        className='block w-full bg-transparent text-[14px] leading-relaxed outline-none resize-y min-h-[64px] max-h-[min(26vh,180px)]' onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();run();}}}/>
      <div className="flex items-center gap-2 flex-wrap pt-2" style={{borderTop:'1px solid var(--stroke)'}}>
        <div className="flex items-center gap-2 min-w-0">
          {option&&<ModelBrandIcon modelId={option.id} displayName={option.displayName} group={option.group} size={18}/>}
          <select data-testid="workbench-model" aria-label={L('总 Agent 模型','Supervisor model')} disabled={!!wb.session||wb.busy} value={selected}
            onChange={e=>wb.updateComposer({model:e.target.value})} className="min-w-0 max-w-[220px] px-2 py-1.5 rounded text-[12px]" style={{background:'var(--field)',color:'var(--text)',border:'1px solid var(--stroke)'}}>
            <option value="">{L('选择内置模型','Choose built-in model')}</option>
            {!option&&wb.session&&<option value={selected}>{wb.session.binding.model} · {L('不可用','Unavailable')}</option>}
            {models.map(m=><option key={m.id} value={m.id}>{m.displayName}</option>)}
          </select>
        </div>
        <button type="button" data-testid="workbench-actions" aria-label={L('安排操作','Actions')} title={L('安排操作（创建、脚本、剪辑、参考链接）','Actions (create, brief, edit, reference)')} aria-expanded={actionsOpen} disabled={wb.busy} onClick={()=>{wb.updateComposer({mode:'discuss'});wb.setWorkspaceId('');setActionsOpen(!actionsOpen);}} className="vt-hover rounded-md inline-flex items-center justify-center w-8 h-8 shrink-0" style={{color:actionsOpen?'var(--accent)':'var(--text-dim)',background:actionsOpen?'var(--field)':'transparent'}}><Plus size={17} className={actionsOpen?'rotate-45':''}/></button>
        <button type="button" disabled={!canSend} data-testid="btn-home-start-agent" onClick={run} className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[13px] font-semibold disabled:opacity-40" style={{background:'var(--accent)',color:'#fff'}}><Send size={14}/>{L('发送','Send')}</button>
      </div>
      {actionsOpen&&<div data-testid="workbench-action-scope" className="rounded-lg p-2.5 space-y-1.5" style={{background:'var(--panel)',border:'1px solid var(--stroke)'}}>
        <div className="flex gap-2 items-center flex-wrap">
        {actionsOpen&&<select data-testid="workbench-mode" aria-label={L('本次请求类型','Request scope')} disabled={wb.busy} value={mode}
          onChange={e=>{wb.setWorkspaceId('');wb.updateComposer({mode:e.target.value as WorkbenchMode});}}
          className="min-w-0 max-w-[150px] px-2 py-1.5 rounded text-[12px]" style={{background:'var(--field)',color:'var(--text)',border:'1px solid var(--stroke)'}}>
          {modes.map(m=><option key={m.id} value={m.id}>{L(m.zh,m.en)}</option>)}
        </select>}
        {actionsOpen&&mode!=='discuss'&&mode!=='create'&&<select data-testid="workbench-project" aria-label={L('确认本次操作的项目','Confirm project for this action')} value={wb.workspaceId} disabled={wb.busy} onChange={e=>wb.setWorkspaceId(e.target.value)}
          className="min-w-0 max-w-[180px] px-2 py-1.5 rounded text-[12px]" style={{background:'var(--field)',color:'var(--text)',border:'1px solid var(--stroke)'}}>
          <option value="">{L('请选择本次项目','Choose project for this action')}</option>
          {wb.workspaceId&&!target&&<option value={wb.workspaceId}>{L('关联项目暂不可用','Related project unavailable')}</option>}
          {known.map(c=><option key={c.workspaceId} value={c.workspaceId}>{c.title}</option>)}
        </select>}
        </div>
        {mode!=='discuss'&&<div className="text-[11px] leading-relaxed" style={{color:'var(--text-dim)'}} data-testid="workbench-scope-summary">{L(...scope.description)} {L('仅授权本次。','This action only.')}</div>}
      </div>}
      {!ready&&<div className="flex items-center gap-2 text-[12px]" role="status" style={{color:'var(--text-dim)'}}>{status?.turnSupported===false?L('内置 Agent 运行时缺失或不兼容，请检查安装。','The built-in Agent runtime is missing or incompatible; check installation.'):L('请选择已配置的内置模型；未配置时不会发起请求。','Choose a configured built-in model; no request runs otherwise.')}<button type="button" onClick={onSettings} className="vt-hover underline">{L('模型设置','Model settings')}</button></div>}
      {actionsOpen&&!validScope&&<p role="status" className="text-[12px]" style={{color:'var(--accent)'}}>{mode==='reference-import'?L('请选择已登记的托管工程，并在消息中提供 HTTPS 链接。','Choose a registered managed project and enter an HTTPS link.'):L('请选择已登记且可访问的工程。','Choose a registered and accessible project.')}</p>}
      {isDirty&&mode!=='discuss'&&<p role="status" className="text-[12px]" style={{color:'var(--accent)'}}>{L('当前工程有未保存修改，执行创作动作前请先保存或处理；普通讨论仍可用。','Resolve unsaved project changes before editing; discussion remains available.')}</p>}
      {(wb.error||navigationError)&&<p role="alert" className="text-[12px] whitespace-pre-wrap max-h-24 overflow-y-auto" style={{color:'var(--accent)'}}>{wb.error||navigationError}</p>}
    </div>;
  const statusCard=(wb.active||wb.events.length>0||wb.result)&&<section data-testid="workbench-status" className="rounded-xl px-4 py-3 space-y-2 text-[12px]" style={{background:'var(--panel)',border:'1px solid var(--stroke)'}}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          {wb.active&&wb.active.phase!=='review'?<Loader2 size={15} className="animate-spin"/>:wb.result?.state==='failed'?<CircleAlert size={15}/>:<Workflow size={15}/>}
          <strong>{label||(wb.result?L(resultLabels[wb.result.state][0],resultLabels[wb.result.state][1]):L('本轮运行状态','Last run status'))}</strong>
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
        <button type="button" data-testid="workbench-preview-draft" disabled={wb.pending} onClick={()=>void open(wb.task!.workspace.workspaceId,wb.task!.sessionId,wb.active!.taskId)} className="rounded-md px-3 py-1.5 font-semibold disabled:opacity-40" style={{background:'var(--accent)',color:'#fff'}}>{L('进入项目导演 · 查看草稿','Open director · Preview draft')}</button>
        <button type="button" disabled={wb.pending} data-testid="workbench-discard-draft" onClick={()=>void wb.review('discard')} className="vt-hover rounded px-2 py-1.5 disabled:opacity-40">{L('放弃草稿','Discard draft')}</button>
      </div>}
      {!wb.busy&&finalWorkspace&&<button type="button" data-testid="workbench-open-project" onClick={()=>void open(finalWorkspace,finalSession)} className="vt-hover rounded flex items-center gap-1 px-2 py-1.5">{L('打开关联项目','Open related project')}<ArrowUpRight size={12}/></button>}
    </section>;
  const linkedProjects=Object.entries(wb.session?.workspaceSessions??{});
  if(!activeConversation)return <section data-testid="home-workbench" data-state="welcome" className="flex-1 min-h-0 min-w-0 overflow-y-auto px-5 xl:px-8 py-7">
    <div className="max-w-[760px] mx-auto space-y-4 pt-[clamp(24px,8vh,82px)]">
      <header data-testid="home-workbench-welcome" className="text-center space-y-2">
        <h1 className="text-[28px] xl:text-[30px] font-semibold tracking-tight">{L('今天想创作什么视频？','What would you like to create today?')}</h1>
        <p className="text-[13px] xl:text-[14px]" style={{color:'var(--text-dim)'}}>{L('把想法告诉总 Agent。','Tell your supervisor what you have in mind.')}</p>
      </header>
      {composer}
      {workMemoryPanel}
      <div className="pt-6 xl:pt-8">{welcomeProjects}</div>
    </div>
  </section>;
  return <section data-testid="home-workbench" data-state="conversation" className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
    <header data-testid="workbench-conversation-header" className="shrink-0 flex items-center justify-between gap-3 px-5 xl:px-8 min-h-[55px]" style={{borderBottom:'1px solid var(--stroke)',background:'var(--bg)'}}>
      <div className="min-w-0">
        {wb.isArchive&&<div className="text-[10px]" style={{color:'var(--text-dim)'}}>{L('历史会话 · 只读','Archived · Read only')}</div>}
        <div className="font-semibold text-[14px] truncate" title={sessionTitle}>{sessionTitle}</div>
        {wb.isArchive&&<button type="button" data-testid="workbench-return-main" disabled={wb.busy} onClick={()=>void wb.selectSession('')} className="vt-hover underline text-[11px]">{L('返回总 Agent','Return to Supervisor')}</button>}
      </div>
      {option&&<div className="flex items-center gap-2 text-[11px] max-w-[40%]" style={{color:'var(--text-dim)'}} title={option.displayName}><ModelBrandIcon modelId={option.id} displayName={option.displayName} group={option.group} size={17}/><span className="truncate">{option.displayName}</span></div>}
    </header>
    {!wb.isArchive&&workMemoryPanel&&<div className="shrink-0 min-w-0 px-5 xl:px-8 pt-1"><div className="max-w-[760px] mx-auto">{workMemoryPanel}</div></div>}
    <div data-testid="workbench-conversation-scroll" ref={messages} onScroll={e=>{const el=e.currentTarget;nearBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<72;wb.scrollPositions.set(wb.composerKey,el.scrollTop);}}
      className="flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain px-5 xl:px-8 py-5">
      <div data-testid="workbench-conversation" className="max-w-[760px] mx-auto space-y-5">
        {wb.session?.messages.map((m,i)=><div key={i} className={m.role==='user'?'flex justify-end':'flex justify-start'}>
          <div className={'max-w-[92%] text-[13px] leading-relaxed '+(m.role==='user'?'rounded-2xl px-4 py-2.5 whitespace-pre-wrap break-words':'px-1 py-1 w-full')} style={{background:m.role==='user'?'var(--raised)':'transparent',color:'var(--text)'}}>
            {m.role==='user'?m.content:<><div className="text-[10px] mb-1.5" style={{color:'var(--text-dim)'}}>{L('总 Agent','Supervisor')}</div><AgentMessageMarkdown text={m.content}/></>}
          </div>
        </div>)}
        {pendingVisible&&<div className="flex justify-end"><div className="rounded-2xl px-4 py-2.5 text-[13px] whitespace-pre-wrap max-w-[92%] break-words" style={{background:'var(--raised)'}}>{wb.pendingMessage!.text}<span className="block text-[10px]" style={{color:'var(--text-dim)'}}>{L('正在提交请求','Submitting request')}</span></div></div>}
        {statusCard}
        {!wb.busy&&linkedProjects.length>0&&<section aria-label={L('关联项目导演会话','Linked project director sessions')} className="space-y-2">
          <div className="text-[11px]" style={{color:'var(--text-dim)'}}>{L('关联项目','Linked projects')}</div>
          {linkedProjects.map(([id,sid])=>{const card=known.find(c=>c.workspaceId===id);return <button type="button" key={id} data-testid={'workbench-linked-project-'+id}
            disabled={!card} onClick={()=>void open(id,sid)} className="w-full flex items-center gap-3 rounded-xl px-3 py-3 text-left vt-hover disabled:opacity-50"
            style={{border:'1px solid var(--stroke)',background:'var(--panel)'}}><FolderOpen size={16}/><div className="flex-1 min-w-0"><div className="font-semibold text-[13px] truncate">{card?.title||L('关联工程不可用','Linked project unavailable')}</div><div className="text-[11px]" style={{color:'var(--text-dim)'}}>{L('继续原项目导演会话','Continue the existing director conversation')}</div></div><ArrowUpRight size={13}/></button>;})}
        </section>}
      </div>
    </div>
    <footer data-testid="workbench-fixed-composer" className="shrink-0 px-5 xl:px-8 pb-4 pt-2" style={{background:'var(--bg)'}}>
      <div className="max-w-[760px] mx-auto">{wb.isArchive?<p data-testid="workbench-archive-readonly" className="text-[12px] text-center" style={{color:'var(--text-dim)'}}>{L('历史记录已保留。返回总 Agent 继续新的任务。','History is preserved. Return to the supervisor to continue new work.')}</p>:composer}</div>
    </footer>
  </section>;
}
