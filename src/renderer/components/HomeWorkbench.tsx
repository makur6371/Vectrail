import {HomeWelcomeSuggestions} from './HomeWelcomeSuggestions';
import {homeEnvironmentIntent,type HomeEnvironmentResult,type HomeEnvironmentProgress} from '../../shared/homeEnvironmentActions';
import {DetachedSavedProjectPreview} from './DetachedSavedProjectPreview';
import {ComposerAttachmentButton,ComposerAttachmentTray,useComposerAttachments} from './ComposerAttachments';
import type {ComposerTurnAttachments} from '../../shared/composerAttachments';
import {Fragment,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {ArrowUpRight, CheckCircle2, CircleAlert, FolderOpen, Loader2, Send, Square, Workflow, PanelRightClose, PanelRightOpen} from 'lucide-react';
import type {HomeNotice,HomeNoticeKind} from '../../shared/homeNotifications';
import type {HomeSession,WorkbenchEvent,WorkbenchResult} from '../../main/magic/supervisor/workbench';
import type {AgentTask} from '../../main/magic/supervisor/kernel';
import type {AgentProviderStatus,RecentProjectCard,AgentModelOption} from '../../shared/agentTypes';
import {savedWorkspaceQuery} from '../../shared/workbenchReadQuery';
import {providerModelOptionId} from '../../shared/providerProfiles';
import {AgentMessageMarkdown} from './AgentMessageMarkdown';
import {HomeModelPicker} from './HomeModelPicker';
import {TaskActivityPanel} from './TaskActivityPanel';
import {MascotStatus} from './MascotStatus';
import {idleMascot,supervisorMascot} from './mascotPose';
import {useI18n} from '../i18n';

const homeNoticeLabels:Record<HomeNoticeKind,[string,string]>={
 'partial-review':['已核验的部分草稿进入审阅；当时未修改正式时间线。','Verified partial draft entered review; the live timeline was unchanged at that point.'],
 'partial-committed-unsaved':['部分草稿已应用；当时保存尚未核验，任务未完整交付。','Partial draft applied; saving was unverified and the task incomplete at that point.'],
 'partial-saved':['部分草稿已验证保存；原任务未完整交付。','Partial draft verified saved; original task incomplete.'],
 received:['请求已接收。','Request received.'],
 approved:['本次操作范围已确认。','Action scope confirmed.'],
 'not-authorized':['本次没有获得有效授权，未执行写操作。','Not authorized. No write action started.'],
 queued:['已提交导演任务。','Director task submitted.'],
 running:['项目导演已开始执行。','The project director has started.'],
 review:['草稿已生成并进入审阅；当时未修改正式时间线。','Draft entered review; the live timeline was unchanged at that point.'],
 'committed-unsaved':['已应用到时间线；当时保存尚未核验。','Applied to the timeline; saving was unverified at that point.'],
 saved:['本次剪辑结果已验证保存。','This editing result has been verified saved.'],
 discarded:['草稿已放弃，正式时间线未改变。','Draft discarded; live timeline unchanged.'],
 failed:['这次任务执行失败，没有确认完成。','This task failed; completion was not verified.'],
 'not-executed':['模型仅返回文字，没有实际执行剪辑或生成草稿。','Model returned text only; no editing or actual draft.'],
 'no-change':['本轮未产生可核验的剪辑变更；正式时间线未修改。','No verified editing change was produced; live timeline unchanged.'],
 cancelled:['任务已停止。','Task stopped.'],
 interrupted:['之前的任务因退出或中断未完成，没有自动重跑。','Previous task interrupted; it was not restarted automatically.'],
 'turn-completed-no-edit-proof':['导演回合已结束，但没有已保存剪辑的证据。','The director turn ended without proof of a saved edit.'],
 conflict:['项目版本发生冲突，结果未确认。','The project changed; result unverified.']
};
function mergeNotices(...groups:(HomeNotice[]|undefined)[]):HomeNotice[]{
 return [...new Map(groups.flatMap(g=>g??[]).map(n=>[n.id,n])).values()].sort((a,b)=>a.sequence-b.sequence);
}

// Process receipts are durable audit facts, not conversation replies. Keep
// their exact IDs and chronology in Activity, while the live mascot represents
// the current operation. Older profiles require no storage migration.
const processNoticeKinds:ReadonlySet<HomeNoticeKind>=new Set(['received','approved','queued','running']);
export function partitionHomeNotices(notices:readonly HomeNotice[]=[]){
 const conversation:HomeNotice[]=[],activity:HomeNotice[]=[];
 for(const notice of notices)(processNoticeKinds.has(notice.kind)?activity:conversation).push(notice);
 return {conversation,activity};
}
export function HomeProcessNotices({notices}:{notices:readonly HomeNotice[]}){
 const {L}=useI18n();
 if(!notices.length)return null;
 return <details data-testid="home-process-notices" className="rounded-lg p-2 text-[11px]" style={{background:'var(--panel)',border:'1px solid var(--stroke)'}}>
  <summary className="cursor-pointer" style={{color:'var(--text-dim)'}}>{L('操作回执记录','Activity receipts')} · {notices.length}</summary>
  <ol className="mt-2 space-y-1 max-h-40 overflow-y-auto">
   {notices.map(n=><li key={n.id} data-testid="home-host-notice" data-notice-id={n.id} data-kind={n.kind} style={{color:'var(--text-dim)'}}><CheckCircle2 size={11} className="inline mr-1.5"/>{L(...homeNoticeLabels[n.kind])} <time className="opacity-80">{new Date(n.createdAt).toLocaleTimeString()}</time></li>)}
  </ol>
 </details>;
}
function NoticeBubble({notice}:{notice:HomeNotice}){
 const {L}=useI18n();
 return <div className="flex justify-start"><article className="home-chat-bubble home-chat-assistant" data-testid="home-host-notice" data-notice-id={notice.id} data-kind={notice.kind}><div className="home-chat-byline">{L('操作回执','Action receipt')}</div>{L(...homeNoticeLabels[notice.kind])}</article></div>;
}
type WorkbenchMode='auto'|'discuss'|'create'|'brief'|'handoff'|'reference-import';
type ComposerDraft={prompt:string;model:string;mode:WorkbenchMode};
const emptyComposer:ComposerDraft={prompt:'',model:'',mode:'auto'};
const NEW_DRAFT='@new';

type HistoryEntry={id:string;title:string;binding:HomeSession['binding'];runtime?:HomeSession['runtime'];readOnly?:boolean};
const errorText=(error:unknown)=>(error instanceof Error?error.message:String(error)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i,'');
const homeErrorLabels:Record<string,[string,string]>={
 'Refresh the configured model list before switching.':['请先刷新已配置模型列表。','Refresh the configured model list.'],
 'Archived conversations are read-only. Return to the main supervisor.':['历史对话只读，请返回小 V。','Archived conversations are read-only. Return to Little V.'],
 'Main conversation restored. Please send again.':['已恢复原对话，消息还未发送。请再发送一次。','Your conversation was restored. The message was not sent; please send it again.'],
 'Select the model in the supervisor model picker before sending.':['请先选定模型再发送。','Choose a model before sending.'],
 'No matching running Workbench task.':['这次任务已不在运行，无需停止。','This task is no longer running.'],
 'Workbench or editor busy; finish current work.':['当前工作台或编辑器正忙，请先完成或停止当前任务。','The workbench or editor is busy. Finish or stop current work.'],
 'Finish or stop the current task before switching the supervisor model.':['请先完成或停止当前任务，再切换小 V 的模型。','Finish or stop current work before changing Little V’s model.'],
 'Selected provider/model is unavailable. Verify its configuration in Settings.':['该供应商或模型不可用，请到设置检查配置。','The provider or model is unavailable. Check Settings.'],
 'Model selection changed; reload the supervisor and choose again.':['模型配置已变化，请重新选择。','The model configuration changed. Choose again.'],
};
export function homeErrorLabel(message:string,L:(zh:string,en:string)=>string){const pair=Object.prototype.hasOwnProperty.call(homeErrorLabels,message)?homeErrorLabels[message]:undefined;return pair?L(...pair):message;}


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
  const [switchingModel,setSwitchingModel]=useState(false);
  const switchingRef=useRef(false);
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
  const sessionRequest=useRef(0);
  const sessionApplied=useRef(new Map<string,number>());
  const mounted=useRef(true);
  const composerKey=session?.id||sessionRef.current||NEW_DRAFT;
  const composer=drafts[composerKey]??emptyComposer;
  const updateComposer=(patch:Partial<ComposerDraft>)=>setDrafts(prev=>({...prev,[composerKey]:{...(prev[composerKey]??emptyComposer),...patch}}));
  const refreshHistory=async()=>{const list=await window.vectrail.workbenchListSessions();if(mounted.current){setHistory(list);const main=(list.some(h=>h.runtime)?list.find(h=>h.runtime==='external'&&!h.readOnly):list[0])?.id||'';canonicalRef.current=main;setCanonicalId(main);}return list;};
  const refreshSession=async(id:string)=>{
    const request=++sessionRequest.current;
    const next=await window.vectrail.workbenchGetSession(id);
    if(!mounted.current||!next||sessionRef.current!==id)return next;
    const stale=request<(sessionApplied.current.get(id)??0);
    if(!stale)sessionApplied.current.set(id,request);
    setSession(previous=>previous?.id===id?{...(stale||(previous.bindingVersion??0)>(next.bindingVersion??0)?previous:next),notices:mergeNotices(previous.notices,next.notices)}:stale?previous:next);
    return next;
  };
  const selectSession=async(id:string)=>{
    if(pendingRef.current||activeRef.current||switchingRef.current)return;
    const target=id||canonicalRef.current;
    if(target&&target===sessionRef.current&&session)return;
    id=target;
    sessionRef.current=id;if(id)sessionApplied.current.set(id,sessionRequest.current+1);setSession(undefined);setPendingMessage(undefined);setResult(undefined);setTask(undefined);setEvents([]);setError('');setWorkspaceId('');setLoading(!!id);
    if(id)try{await refreshSession(id);}catch(e){if(sessionRef.current===id)setError(errorText(e));}finally{if(sessionRef.current===id)setLoading(false);}
  };
  useEffect(()=>{
    mounted.current=true;
    let live=true;
    const applyEvent=(event:WorkbenchEvent)=>{
      if(!live)return;
      if(event.phase==='home-notification-warning'){if(sessionRef.current===event.homeSessionId)void refreshSession(event.homeSessionId).catch(e=>setError(errorText(e)));return;}
      if(event.notice){
        // Trusted publish-after-persist event. Never auto-switch another home
        // or mutate active task state because a notification arrived.
        if(sessionRef.current===event.homeSessionId&&event.notice.homeId===event.homeSessionId){
          setSession(previous=>previous?.id===event.homeSessionId?{...previous,notices:mergeNotices(previous.notices,[event.notice!])}:previous);
          if(event.notice.kind==='saved'||event.notice.kind==='partial-saved')setResult(previous=>previous?.taskId===event.notice!.scopeId&&previous.homeSessionId===event.homeSessionId?{...previous,ok:true,state:'complete',partial:event.notice!.kind==='partial-saved',summary:event.notice!.kind==='partial-saved'?'部分草稿已验证保存，原任务未完整交付。':'本次剪辑结果已验证保存，导出仍是独立步骤。',receipt:{id:event.notice!.id,kind:'timeline-saved'}}:previous);
          void refreshSession(event.homeSessionId).catch(e=>setError(errorText(e)));
        }
        return;
      }
      eventGeneration.current++;
      // A different renderer/reload can be observing an existing operation.
      if(sessionRef.current!==event.homeSessionId){
        sessionRef.current=event.homeSessionId;setWorkspaceId('');setEvents([]);setResult(undefined);setTask(undefined);setError('');
        void refreshSession(event.homeSessionId).catch(e=>setError(errorText(e)));
      }
      const next=event.phase==='finished'?undefined:event;
      activeRef.current=next;setActive(next);
      if(!event.phase.startsWith('director-budget:'))setEvents(prev=>[...prev.slice(-79),event]);
      if(event.taskId)void window.vectrail.workbenchGetTask(event.taskId).then(t=>{
        if(live&&sessionRef.current===event.homeSessionId&&t){setTask(t);}
      }).catch(e=>setError(errorText(e)));
      if(['planning','handoff','review','finished'].includes(event.phase)||event.phase.startsWith('intake:')||event.phase.startsWith('tool-completed:'))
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
        const main=(list.some(h=>h.runtime)?list.find(h=>h.runtime==='external'&&!h.readOnly):list[0])?.id;
        if(main){sessionRef.current=main;await refreshSession(main);}
      }).catch(e=>{if(live)setError(errorText(e));}).finally(()=>{if(live)setLoading(false);});
    }catch(e){setError(errorText(e));setLoading(false);}
    return()=>{live=false;mounted.current=false;unsubscribe();};
  },[]);
  async function activateExternalHome(modelSelection:string){
    if(pendingRef.current||activeRef.current||switchingRef.current)throw Error('Finish the current Workbench task before changing Agent.');
    ++eventGeneration.current;setLoading(true);
    try{const home=await window.vectrail.workbenchCreateSession(modelSelection);if(home.runtime!=='external'||home.readOnly)throw Error('Verified external Home session unavailable');
      sessionRef.current=home.id;canonicalRef.current=home.id;setCanonicalId(home.id);setSession(home);setError('');setResult(undefined);setTask(undefined);setEvents([]);await refreshHistory();
    }finally{setLoading(false);}
  }
  async function switchModel(option:AgentModelOption){
    if(loading||pendingRef.current||activeRef.current||switchingRef.current||(canonicalRef.current&&sessionRef.current!==canonicalRef.current))return false;
    if(!session){updateComposer({model:option.id});return true;}
    if(typeof option.providerRevision!=='number'){setError('Refresh the configured model list before switching.');return false;}
    if(providerModelOptionId(session.binding.providerId,session.binding.model)===option.id&&session.binding.revision===option.providerRevision)return true;
    switchingRef.current=true;setSwitchingModel(true);setError('');
    const id=session.id;
    try{const next=await window.vectrail.workbenchRebindSession(id,option.id,session.bindingVersion??0,option.providerRevision);
      if(!mounted.current||sessionRef.current!==id)return false;
      sessionApplied.current.set(id,++sessionRequest.current);setSession(next);setDrafts(prev=>({...prev,[id]:{...(prev[id]??emptyComposer),model:option.id}}));await refreshHistory();return true;
    }catch(e){setError(errorText(e));return false;}finally{switchingRef.current=false;setSwitchingModel(false);}
  }
  async function send(prompt:string,model:string,mode:WorkbenchMode,workspace?:RecentProjectCard,composerAttachments?:ComposerTurnAttachments){
    const text=prompt.trim();
    if(!text||text.length>8000||pendingRef.current||activeRef.current||switchingRef.current||!model||loading)return false;
    if(session?.readOnly||canonicalRef.current&&sessionRef.current!==canonicalRef.current){setError('Archived conversations are read-only. Return to the main supervisor.');return false;}
    pendingRef.current=true;setPending(true);setError('');setResult(undefined);setTask(undefined);setEvents([]);
    try{
      let home=session;
      if(!home){
        // Re-read before creating; a persisted conversation always wins.
        const list=await refreshHistory();
        const existing=list.some(h=>h.runtime)?list.find(h=>h.runtime==='external'&&!h.readOnly):list[0];
        if(existing){
          sessionRef.current=existing.id;await refreshSession(existing.id);
          throw Error('Main conversation restored. Please send again.');
        }
        home=await window.vectrail.workbenchCreateSession(model);
        const id=home.id;
        setDrafts(prev=>{const next={...prev,[id]:{...(prev[NEW_DRAFT]??emptyComposer),prompt:text,model,mode:'auto' as const}};delete next[NEW_DRAFT];return next;});
        sessionRef.current=home.id;canonicalRef.current=home.id;setCanonicalId(home.id);setSession(home);
      }else if(providerModelOptionId(home.binding.providerId,home.binding.model)!==model){
        throw Error('Select the model in the supervisor model picker before sending.');
      }
      const id=home.id, previousCount=home.messages.length;
      setPendingMessage({id,text,previousCount});
      // Every write intent is explicit, once per turn. Reset to discussion
      // after the user's click, so a later greeting cannot inherit it.
      setDrafts(prev=>({...prev,[id]:{...(prev[id]??emptyComposer),mode:'auto'}}));setWorkspaceId('');
      const turn=await window.vectrail.workbenchSend({sessionId:id,prompt:text,mode,modelSelection:model,...(composerAttachments?{composerAttachments}:{}),
        ...((mode==='brief'||mode==='handoff'||mode==='reference-import')&&workspace?.workspaceId&&workspace.revision?{selectedWorkspaceId:workspace.workspaceId,expectedRevision:workspace.revision}:{})});
      setResult(turn);
      if(turn.taskId)setTask(await window.vectrail.workbenchGetTask(turn.taskId));
      const updated=await refreshSession(home.id);await refreshHistory();
      // If the approval was declined, the backend did not append the user's
      // message. Keep the editable input rather than silently losing it.
      const accepted=!turn.retainAttachments&&(turn.statusOnly===true||!!updated&&updated.messages.length>previousCount);
      if(accepted)setDrafts(prev=>({...prev,[id]:{...(prev[id]??emptyComposer),prompt:prev[id]?.prompt.trim()===text?'':prev[id]?.prompt??'',mode:'auto'}}));
      return accepted;
    }catch(e){setError(errorText(e));return false;}
    finally{
      try{const actual=await window.vectrail.workbenchGetActive();activeRef.current=actual;setActive(actual);}catch(e){setError(errorText(e));}
      setPendingMessage(undefined);pendingRef.current=false;setPending(false);
    }
  }
  async function sendEnvironment(prompt:string):Promise<HomeEnvironmentResult|undefined>{
    const text=prompt.trim();if(!homeEnvironmentIntent(text)||pendingRef.current||activeRef.current||switchingRef.current||loading||canonicalRef.current&&sessionRef.current!==canonicalRef.current)return;
    pendingRef.current=true;setPending(true);setError('');
    try{const id=sessionRef.current||undefined;const receipt=await window.vectrail.workbenchEnvironmentMessage({prompt:text,...(id?{homeId:id}:{})});
      if(receipt.persisted&&id&&receipt.homeId===id)try{await refreshSession(id);await refreshHistory();}catch{/* keep actual local receipt visible */return {...receipt,persisted:false};}
      return receipt;
    }catch(e){setError(errorText(e));return;}
    finally{pendingRef.current=false;setPending(false);}
  }
  async function stop(){
    const id=activeRef.current?.homeSessionId;
    if(!id)return;
    try{if(!await window.vectrail.workbenchStop(id))setError('No matching running Workbench task.');}
    catch(e){setError(errorText(e));}
  }
  async function review(decision:'commit'|'commit-save'|'discard'){
    const current=activeRef.current;
    if(current?.phase!=='review'||!current.taskId||pendingRef.current)return false;
    pendingRef.current=true;setPending(true);setError('');
    try{
      const completed=await window.vectrail.workbenchReview(current.taskId,decision);
      setTask(completed);
      const committed=decision!=='discard'&&completed.state==='succeeded',discarded=decision==='discard'&&completed.state==='succeeded';
      setResult({ok:committed,homeSessionId:current.homeSessionId,workspaceId:completed.workspace.workspaceId,taskId:completed.id,
        projectSessionId:completed.sessionId,partial:completed.partial,summary:completed.handoff?.summary||completed.state,state:committed?'complete':discarded||completed.state==='cancelled'?'cancelled':'failed',
        ...(committed?{receipt:{kind:completed.reviewOutcome==='saved'?'timeline-saved':'timeline-committed',id:completed.id+':commit'}}:{})});
      await refreshSession(current.homeSessionId);await refreshHistory();return true;
    }catch(e){setError(errorText(e));return false;}
    finally{
      try{const actual=await window.vectrail.workbenchGetActive();activeRef.current=actual;setActive(actual);}catch(e){setError(errorText(e));}
      pendingRef.current=false;setPending(false);
    }
  }
  return {session,history,canonicalId,isArchive:!!session?.readOnly||!!session?.id&&!!canonicalId&&session.id!==canonicalId,active,task,result,events,pending,loading,error,workspaceId,setWorkspaceId,selectSession,activateExternalHome,send,sendEnvironment,stop,review,switchModel,switchingModel,composer,composerKey,updateComposer,pendingMessage,
    scrollPositions:scrollPositions.current,busy:pending||!!active||switchingModel,hasConversation:!!session?.messages.length||!!active||pending||(loading&&!!sessionRef.current)};
}
export type HomeWorkbenchController=ReturnType<typeof useHomeWorkbench>;
const phaseLabels:Record<string,[string,string]>={
  'intake:received':['准备本机素材与项目','Preparing local files and project'],'intake:project-created':['项目已新建并保存','Project created and saved'],'intake:assets-saved':['素材已保存到项目','Assets saved in project'],'intake:waiting-approval':['等待确认导演任务','Waiting to approve director task'],'intake:blocked':['本轮已停止，已保存内容保留','Stopped; saved content retained'],
  planning:['正在理解任务','Understanding the task'],handoff:['已请求项目 Agent 接手','Handing off to project Agent'],preparing:['准备项目工作区','Preparing project workspace'],running:['项目 Agent 执行中','Project Agent working'],waiting_approval:['等待审批','Waiting for approval'],review:['剪辑草稿待审阅','Draft ready for review'],stopping:['正在停止','Stopping'],finished:['本轮运行结束','Run ended'],blocked:['任务受阻','Task blocked'],
  workspace_propose_action:['核对项目与拟议操作','Check project and proposed action'],workspace_list:['读取项目列表','Read project list'],workspace_list_media:['读取项目媒体清单','Read project media inventory'],inspect_model_inventory:['读取模型与供应商配置','Read model and provider inventory'],web_fetch_public:['读取公开网页','Fetch public webpage'],web_search_public:['搜索公开网页','Search public web'],list_editing_resources:['读取素材目录','Read resource catalog'],get_editing_resource:['读取素材详情','Read resource details'],list_plugins:['读取插件状态','Read plugin status'],inspect_ffmpeg:['检查 FFmpeg','Inspect FFmpeg'],get_workspace_preferences:['读取偏好设置','Read preferences'],workspace_task_status:['读取真实导演任务状态','Read actual director task status'],workspace_create:['新建项目','Create project'],workspace_write_brief:['写入创作脚本','Write creative brief'],workspace_handoff:['提交交接请求（非剪辑完成）','Submit handoff (not edit completion)'],workspace_import_reference:['导入已授权参考视频','Import authorized reference video'],
  consult_specialists:['咨询专项Agent（仅方案）','Consult specialists (proposals only)'],get_project:['读取项目及时间线','Read project and timeline'],list_media:['读取真实素材','Read actual media'],add_clip:['将素材放入草稿','Place asset in draft'],add_title:['制作草稿字幕','Create draft title'],set_title_style:['调整草稿文字','Style draft text'],set_audio:['调整草稿音频','Adjust draft audio'],apply_editing_resource:['应用资源到草稿','Apply resource to draft'],trim_clip:['裁剪草稿片段','Trim draft clip'],split_clip:['拆分草稿片段','Split draft clip'],
  awaiting_approval:['等待链接操作授权','Awaiting link approval'],resolving:['解析参考链接','Resolving link'],downloading:['下载已授权视频','Downloading authorized video'],verifying:['验证素材','Verifying media'],committing:['保存素材至工程','Saving asset to project'],imported:['已导入素材','Asset imported'],failed:['导入失败','Import failed'],cancelled:['导入已取消','Import cancelled'],
};
function phaseLabel(phase:string,L:(zh:string,en:string)=>string,historical=false){
 if(phase.startsWith('intake:')&&phaseLabels[phase])return L(...phaseLabels[phase]);
 const budget=phase.match(/^director-budget:(\d{1,3})$/);if(budget)return L('导演执行中 · 预算约 '+budget[1]+' 秒','Director active · about '+budget[1]+'s remaining');
  const [kind,name]=phase.split(':');
  if(name){
    const label=phaseLabels[name];const desc=label?L(...label):L('工作台工具','Workbench tool');
    return kind==='plugin-import'?desc:kind==='tool-completed'?L('工具已返回：','Tool returned: ')+desc:kind==='tool-error'?L('失败：','Failed: ')+desc:(historical?L('工具曾启动：','Tool started: '):L('正在：','Running: '))+desc;
  }
  const label=phaseLabels[kind];
  if(historical){
   const past:Record<string,[string,string]>={planning:['开始理解任务','Task planning started'],preparing:['开始准备工作区','Workspace preparation started'],running:['项目 Agent 开始执行','Project Agent started'],waiting_approval:['曾进入审批等待','Authorization wait began'],stopping:['已请求停止','Stop requested'],review:['进入草稿审阅阶段','Draft review stage entered']};
   if(Object.prototype.hasOwnProperty.call(past,kind))return L(...past[kind]);
  }
  return label?L(...label):historical?L('工作台收到状态事件','Workbench status event'):L('工作台运行中','Workbench working');
}
export function homePublicToolState(phase:string,live:boolean):'complete'|'failed'|'running'|'unconfirmed'{
 return phase.startsWith('tool-completed:')?'complete':phase.startsWith('tool-error:')?'failed':live?'running':'unconfirmed';
}
const resultLabels={complete:['本轮完成','Turn completed'],review:['草稿待审阅','Draft awaiting review'],failed:['未完成／任务受阻','Failed or blocked'],cancelled:['已停止／未继续执行','Stopped or not continued']} as const;
function resultLabel(result:WorkbenchResult,L:(zh:string,en:string)=>string){
 if(result.partial)return result.receipt?.kind==='timeline-saved'?L('部分草稿已保存 · 原任务未完成','Partial saved · task incomplete'):result.receipt?.kind==='timeline-committed'?L('部分草稿已应用 · 保存待核验','Partial applied · save unverified'):result.state==='review'?L('部分完成 · 待审阅','Partial result · review required'):L('原任务未完整交付','Original task incomplete');
 if(result.creativeIntake&&!result.taskId&&result.state==='complete')return L('项目素材已准备','Project inputs ready');
 if(result.statusOnly)return L('实际任务状态 · 只读','Actual task status · read-only');
 if(result.receipt?.kind==='timeline-saved')return L('剪辑已验证保存','Editing verified saved');
 if(result.receipt?.kind==='timeline-committed')return L('已应用时间线 · 保存待核验','Timeline applied · save not verified');
 return L(resultLabels[result.state][0],resultLabels[result.state][1]);
}
type OpenProject=(workspaceId:string,sessionId?:string,reviewTaskId?:string,homeId?:string)=>Promise<void>;
const modes:Array<{id:WorkbenchMode;zh:string;en:string;description:[string,string]}>= [
  {id:'auto',zh:'自动判断',en:'Auto',description:['先只读理解；需要行动时确认具体目标与范围。','Read-only planning first; confirm the exact target and scope before actions.']},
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
  const [peek,setPeek]=useState<{homeId:string;summary:string;at:number;error:boolean}>();
  const [peeking,setPeeking]=useState(false);
  const peekSerial=useRef(0);
  const [savedRead,setSavedRead]=useState<{homeId:string;prompt:string;summary:string}>();
  const [readingSaved,setReadingSaved]=useState(false);const readingRef=useRef(false),savedReadVersion=useRef(0);const promptRef=useRef(prompt);promptRef.current=prompt;
  useEffect(()=>{savedReadVersion.current++;readingRef.current=false;setReadingSaved(false);setSavedRead(undefined);},[wb.session?.id]);
  useEffect(()=>{++peekSerial.current;setPeek(undefined);setPeeking(false);},[wb.session?.id]);
  const queryTaskStatus=async()=>{
    const id=wb.session?.id;if(!id||wb.isArchive||peeking)return;
    const n=++peekSerial.current;setPeeking(true);
    try{const result=await window.vectrail.workbenchQueryTaskStatus(id);
      if(peekSerial.current===n&&result?.statusOnly&&result.homeSessionId===id)setPeek({homeId:id,summary:result.summary,at:Date.now(),error:false});
    }catch{if(peekSerial.current===n)setPeek({homeId:id,summary:L('未能读取实际任务状态，请稍后手动重试。','Could not read actual task status. Please retry manually.'),at:Date.now(),error:true});}
    finally{if(peekSerial.current===n)setPeeking(false);}
  };
  const [details,setDetails]=useState(false);
  const [activityOpen,setActivityOpen]=useState(()=>window.innerWidth>=1200);
  const activityToggle=useRef<HTMLButtonElement>(null);
  const activityPanel=useRef<HTMLElement>(null);
  // A review must remain reachable even in a narrow/collapsed layout.
  useEffect(()=>{if(wb.active?.phase==='review')setActivityOpen(true);},[wb.active?.phase]);
  useEffect(()=>{
    const mq=window.matchMedia('(min-width: 1200px)');
    const change=(e:MediaQueryListEvent)=>setActivityOpen(e.matches||wb.active?.phase==='review');
    mq.addEventListener('change',change);return()=>mq.removeEventListener('change',change);
  },[wb.active?.phase]);
  const [actionsOpen,setActionsOpen]=useState(false);
  // Hidden controls cannot carry an earlier write scope across navigation.
  const mode=actionsOpen?storedMode:'auto';
  const messages=useRef<HTMLDivElement>(null);
  const nearBottom=useRef(true);
  const models=status?.models??[];
  const selected=wb.session?providerModelOptionId(wb.session.binding.providerId,wb.session.binding.model):model;
  const option=models.find(m=>m.id===selected);
  const ready=status?.availability==='available'&&!!option&&(!wb.session||option.providerRevision===wb.session.binding.revision);
  const known=cards.filter(c=>c.exists&&!!c.workspaceId);
  const target=known.find(c=>c.workspaceId===wb.workspaceId);
  const writable=!!target?.workspaceId&&!!target.revision;
  const readOrAuto=mode==='auto'||mode==='discuss';
  const validScope=readOrAuto||mode==='create'||(writable&&(mode!=='reference-import'||Boolean(target?.managed&&/https:\/\//.test(prompt))));
  // The canonical supervisor owns staged attachments locally; opening an archive
  // does not attach prior items or grant sends.
  const composerFiles=useComposerAttachments('home',wb.isArchive?wb.composerKey:'home:supervisor',selected,wb.isArchive||wb.busy||wb.loading,mode==='auto',true);
  const [environmentReceipts,setEnvironmentReceipts]=useState<HomeEnvironmentResult[]>([]);
  const [environmentPending,setEnvironmentPending]=useState('');
  const environmentLock=useRef(false);
  const [environmentProgress,setEnvironmentProgress]=useState<HomeEnvironmentProgress>();
  const environmentStageLabels:Record<HomeEnvironmentProgress['stage'],[string,string]>={downloading:['下载中','Downloading'],verifying:['校验中','Verifying'],extracting:['解压中','Extracting'],activating:['正在接入','Activating'],done:['安装工具返回，等待环境复核','Installer returned; awaiting verification'],error:['安装工具返回错误','Installer returned error'],cancelled:['安装已取消','Cancelled']};
  useEffect(()=>window.vectrail.onWorkbenchEnvironmentProgress?.(event=>{if(environmentLock.current&&['downloading','verifying','extracting','activating','done','error','cancelled'].includes(event.stage)&&Number.isFinite(event.percent))setEnvironmentProgress({stage:event.stage,percent:Math.max(0,Math.min(100,Math.round(event.percent)))});}),[]);
  const localEnvironmentEnabled=!wb.isArchive&&!wb.loading&&!wb.busy&&!composerFiles.busy&&!composerFiles.items.length&&!environmentPending;
  const sendEnvironmentMessage=async(text:string)=>{
    if(!localEnvironmentEnabled||environmentLock.current||!homeEnvironmentIntent(text))return;
    environmentLock.current=true;setEnvironmentProgress(undefined);setEnvironmentPending(text);nearBottom.current=true;
    try{const receipt=await wb.sendEnvironment(text);if(receipt){if(!receipt.persisted)setEnvironmentReceipts(prev=>[...prev.slice(-19),receipt]);if(promptRef.current.trim()===text)wb.updateComposer({prompt:''});}}
    finally{environmentLock.current=false;setEnvironmentPending('');setEnvironmentProgress(undefined);}
  };
  const canSend=!(readOrAuto&&homeEnvironmentIntent(prompt)&&!localEnvironmentEnabled)&&!wb.isArchive&&!wb.loading&&!wb.busy&&ready&&!!prompt.trim()&&composerFiles.ready&&validScope&&(readOrAuto||!isDirty)&&(!composerFiles.localCreative||!isDirty);
  const canReadDuringWork=wb.busy&&!wb.isArchive&&!wb.loading&&!!wb.session&&!!savedWorkspaceQuery(prompt)&&!readingSaved;
  const readDuringWork=async()=>{const home=wb.session,text=prompt.trim();if(!home||readingRef.current||!savedWorkspaceQuery(text))return;readingRef.current=true;setReadingSaved(true);const version=++savedReadVersion.current;
    try{const result=await window.vectrail.workbenchSend({sessionId:home.id,mode:'discuss',modelSelection:providerModelOptionId(home.binding.providerId,home.binding.model),prompt:text});if(savedReadVersion.current!==version)return;if(!result.statusOnly||result.homeSessionId!==home.id)throw Error('Read-only query not confirmed');setSavedRead({homeId:home.id,prompt:text,summary:result.summary});if(promptRef.current.trim()===text)wb.updateComposer({prompt:''});}
    catch{if(savedReadVersion.current===version)setSavedRead({homeId:home.id,prompt:text,summary:L('未能读取保存的项目数据；当前剪辑任务仍保持原状态。','Saved project data unavailable; the current editing task remains unchanged.')});}
    finally{if(savedReadVersion.current===version){readingRef.current=false;setReadingSaved(false);}}};
  const reviewing=wb.active?.phase==='review'&&!!wb.active.taskId&&!!wb.task&&wb.task.id===wb.active.taskId;
  const finalWorkspace=wb.task?.workspace.workspaceId||wb.result?.workspaceId||wb.events.filter(e=>e.phase.startsWith('intake:')&&e.workspaceId).at(-1)?.workspaceId;
  const finalSession=wb.task?.sessionId||wb.result?.projectSessionId;
  const intakeActive=wb.events.some(e=>e.phase==='intake:received');
  const exactActiveDirector=intakeActive&&wb.task?.state==='running'&&wb.active?.phase!=='review'&&!!wb.task?.sessionId;
  const label=wb.active?phaseLabel(wb.active.phase,L):wb.pending?L('正在处理这条消息','Processing your message'):null;
  const savedNotice=wb.result?.taskId&&wb.session?.notices?.find(n=>n.scopeId===wb.result?.taskId&&['saved','partial-saved'].includes(n.kind));
  const verifiedResult=savedNotice&&wb.result?{...wb.result,ok:true,state:'complete' as const,partial:savedNotice.kind==='partial-saved',summary:savedNotice.kind==='partial-saved'?L('部分草稿已验证保存，原任务未完整交付。','Partial draft verified saved; original task incomplete.'):L('本次剪辑结果已验证保存，导出仍是独立步骤。','Editing verified saved; export remains separate.'),receipt:{id:savedNotice.id,kind:'timeline-saved' as const}}:wb.result;
  const activeConversation=wb.hasConversation||wb.isArchive;
  const sessionTitle=wb.isArchive?(wb.history.find(h=>h.id===wb.session?.id)?.title||L('历史对话','Archived conversation')):L('小 V','Little V');
  const scope=modes.find(m=>m.id===mode)!;
  useEffect(()=>{setActionsOpen(false);},[wb.composerKey]);
  const noticeViews=partitionHomeNotices(wb.session?.notices);
  const groupedNotices=new Map<number,HomeNotice[]>();for(const n of noticeViews.conversation){const group=groupedNotices.get(n.afterMessages)??[];group.push(n);groupedNotices.set(n.afterMessages,group);}
  const pendingVisible=wb.pendingMessage&&wb.session&&wb.pendingMessage.id===wb.session.id&&wb.session.messages.length<=wb.pendingMessage.previousCount;
  useLayoutEffect(()=>{
    const el=messages.current;if(!el)return;
    const saved=wb.scrollPositions.get(wb.composerKey);el.scrollTop=saved??el.scrollHeight;
    nearBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<72;
  },[wb.composerKey,activeConversation]);
  useEffect(()=>{const el=messages.current;if(el&&nearBottom.current)el.scrollTop=el.scrollHeight;},[wb.session?.messages.length,wb.session?.notices?.length,wb.active?.phase,wb.events.length,wb.result,wb.pendingMessage,activeConversation]);
  const run=()=>{
    if(homeEnvironmentIntent(prompt)&&readOrAuto){if(localEnvironmentEnabled)void sendEnvironmentMessage(prompt.trim());return;}
    if(canReadDuringWork){nearBottom.current=true;void readDuringWork();return;}if(!canSend)return;nearBottom.current=true;setNavigationError('');setActionsOpen(false);
    void wb.send(prompt,selected,mode,readOrAuto||mode==='create'?undefined:target,composerFiles.turn()).then(accepted=>{if(accepted)composerFiles.clear();});
  };
  const open=async(workspaceId:string,sessionId?:string,reviewTaskId?:string)=>{
    setNavigationError('');try{await onOpenProject(workspaceId,sessionId,reviewTaskId,wb.session?.id);}catch(e){setNavigationError(errorText(e));}
  };
  const composer=<div data-testid="home-task-composer" className="home-task-composer px-3.5 py-3 space-y-2" onDragOver={composerFiles.onDragOver} onDragLeave={composerFiles.onDragLeave} onDrop={composerFiles.onDrop} onPaste={composerFiles.onPaste}>
      <ComposerAttachmentTray control={composerFiles} testId="home-attachment"/>
      <textarea aria-label={L('描述创作意图','Describe your creative intent')} data-testid="home-task-input" value={wb.pending&&wb.pendingMessage?.text===prompt.trim()?'':prompt} rows={2} maxLength={8000} onChange={e=>wb.updateComposer({prompt:e.target.value})}
        placeholder={activeConversation?L('继续告诉小 V 你的想法…','Continue the conversation…'):L('例如：我想制作一条科技口播视频，应该怎么开始？','e.g. I want to create a technology video. Where should I start?')}
        className='block w-full bg-transparent text-[14px] leading-relaxed outline-none resize-y min-h-[45px] max-h-[min(24vh,160px)]' onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();run();}}}/>
      <div className="flex items-center gap-2 flex-wrap pt-1">
        <ComposerAttachmentButton control={composerFiles} testId="home-attachment"/>
        <HomeModelPicker models={models} selected={selected} fallback={wb.session?.binding.model} disabled={wb.busy||wb.loading||wb.isArchive} choose={option=>void wb.switchModel(option)} label={L('选择模型','Choose model')} unavailableLabel={L('不可用，请检查设置','Unavailable; check Settings')}/>
        <button type="button" data-testid="workbench-actions" aria-label={L('安排操作','Actions')} title={L('安排操作（创建、脚本、剪辑、参考链接）','Actions (create, brief, edit, reference)')} aria-expanded={actionsOpen} disabled={wb.busy} onClick={()=>{wb.updateComposer({mode:'auto'});wb.setWorkspaceId('');setActionsOpen(!actionsOpen);}} className="vt-hover rounded-md inline-flex items-center justify-center w-8 h-8 shrink-0" style={{color:actionsOpen?'var(--accent)':'var(--text-dim)',background:actionsOpen?'var(--field)':'transparent'}}><Workflow size={15}/></button>
        <button type="button" disabled={!canSend&&!canReadDuringWork&&!(readOrAuto&&localEnvironmentEnabled&&homeEnvironmentIntent(prompt))} data-testid="btn-home-start-agent" onClick={run} className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[13px] font-semibold disabled:opacity-40" style={{background:'var(--accent)',color:'#fff'}}><Send size={14}/>{canReadDuringWork?L('查询','Check'):L('发送','Send')}</button>
      </div>
      {wb.busy&&<div className="text-[11px]" style={{color:'var(--text-dim)'}}>{L('导演工作时，可查询已保存项目，例如「有哪些项目」「查看项目「项目名」的素材」。不会发送附件或打断当前任务。','While the director is working, you can check saved projects without sending attachments or interrupting the current task.')}</div>}
      {actionsOpen&&<div data-testid="workbench-action-scope" className="rounded-lg p-2.5 space-y-1.5" style={{background:'var(--panel)',border:'1px solid var(--stroke)'}}>
        <div className="flex gap-2 items-center flex-wrap">
        {actionsOpen&&<select data-testid="workbench-mode" aria-label={L('本次请求类型','Request scope')} disabled={wb.busy} value={mode}
          onChange={e=>{wb.setWorkspaceId('');wb.updateComposer({mode:e.target.value as WorkbenchMode});}}
          className="min-w-0 max-w-[150px] px-2 py-1.5 rounded text-[12px]" style={{background:'var(--field)',color:'var(--text)',border:'1px solid var(--stroke)'}}>
          {modes.map(m=><option key={m.id} value={m.id}>{L(m.zh,m.en)}</option>)}
        </select>}
        {actionsOpen&&!readOrAuto&&mode!=='create'&&<select data-testid="workbench-project" aria-label={L('确认本次操作的项目','Confirm project for this action')} value={wb.workspaceId} disabled={wb.busy} onChange={e=>wb.setWorkspaceId(e.target.value)}
          className="min-w-0 max-w-[180px] px-2 py-1.5 rounded text-[12px]" style={{background:'var(--field)',color:'var(--text)',border:'1px solid var(--stroke)'}}>
          <option value="">{L('请选择本次项目','Choose project for this action')}</option>
          {wb.workspaceId&&!target&&<option value={wb.workspaceId}>{L('关联项目暂不可用','Related project unavailable')}</option>}
          {known.map(c=><option key={c.workspaceId} value={c.workspaceId}>{c.title}</option>)}
        </select>}
        </div>
        {mode!=='discuss'&&<div className="text-[11px] leading-relaxed" style={{color:'var(--text-dim)'}} data-testid="workbench-scope-summary">{L(...scope.description)} {L('仅授权本次。','This action only.')}</div>}
      </div>}
      {!ready&&<div className="flex items-center gap-2 text-[12px]" role="status" style={{color:'var(--text-dim)'}}>{status?.turnSupported===false?L('小 V 需要已连接并实际验证的外部 Agent。历史记录和项目仍可查看。','Little V needs a verified external Agent. History and projects remain available.'):wb.session&&option&&option.providerRevision!==wb.session.binding.revision?L('模型配置已变更，请重新选择后再发送。','Model configuration changed; select the model again before sending.'):L('请先连接并验证外部 Agent 模型；未验证不会发起请求。','Connect and verify an external Agent model; no request runs otherwise.')}<button type="button" onClick={onSettings} className="vt-hover underline">{L('模型设置','Model settings')}</button></div>}
      {actionsOpen&&!validScope&&<p role="status" className="text-[12px]" style={{color:'var(--accent)'}}>{mode==='reference-import'?L('请选择已登记的托管工程，并在消息中提供 HTTPS 链接。','Choose a registered managed project and enter an HTTPS link.'):L('请选择已登记且可访问的工程。','Choose a registered and accessible project.')}</p>}
      {isDirty&&!readOrAuto&&<p role="status" className="text-[12px]" style={{color:'var(--accent)'}}>{L('当前工程有未保存修改，执行创作动作前请先保存或处理；普通讨论仍可用。','Resolve unsaved project changes before editing; discussion remains available.')}</p>}
      {(wb.error||navigationError)&&<p role="alert" className="text-[12px] whitespace-pre-wrap max-h-24 overflow-y-auto" style={{color:'var(--accent)'}}>{homeErrorLabel(wb.error||navigationError,L)}</p>}
    </div>;
  // Real public tool events only: no arguments, raw response, chain of thought
  // or synthetic "thinking" messages. A running tool never implies task success.
  const toolCards=Array.from(wb.events.reduce((cards,event)=>{
    if(event.callKey&&/^tool(?::|-completed:|-error:)/.test(event.phase))cards.set(event.callKey,event);
    return cards;
  },new Map<string,WorkbenchEvent>()).values());
  const liveWork=!!wb.active&&wb.active.phase!=='review'||wb.pending&&!wb.result;
  const statusCard=(wb.active||wb.events.length>0||wb.result)&&<section data-testid="workbench-status" className="rounded-xl px-4 py-3 space-y-2 text-[12px]" data-phase={wb.active?.phase||(wb.result?.statusOnly?'status-read':wb.result?.state)||'idle'} style={{background:'var(--panel)',border:'1px solid var(--stroke)'}}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          {wb.active&&wb.active.phase!=='review'?<Loader2 size={15} className="animate-spin"/>:wb.result?.state==='failed'?<CircleAlert size={15}/>:<Workflow size={15}/>}
          <strong data-testid="home-public-work-state">{label||(wb.result?resultLabel(verifiedResult??wb.result,L):L('本轮运行状态','Last run status'))}</strong>
        </div>
        {wb.active&&wb.active.phase!=='review'&&<button data-testid="workbench-stop-activity" type="button" disabled={wb.active.phase==='stopping'} className="vt-hover px-2 py-1 rounded flex items-center gap-1 disabled:opacity-40" onClick={()=>void wb.stop()}><Square size={11}/>{wb.active.phase==='stopping'?L('正在停止','Stopping'):L('停止','Stop')}</button>}
      </div>
      {!!toolCards.length&&<div className="space-y-1.5" data-testid="home-public-tool-cards">{toolCards.slice(-12).map(e=><div key={e.callKey} data-status={homePublicToolState(e.phase,liveWork)} className="rounded-md p-1.5 flex items-center gap-1.5" style={{background:'var(--raised)',border:'1px solid var(--stroke)'}}>
        {e.phase.startsWith('tool-completed:')?<CheckCircle2 size={13}/>:e.phase.startsWith('tool-error:')?<CircleAlert size={13}/>:liveWork?<Loader2 size={13} className="animate-spin"/>:<CircleAlert size={13}/>}<span className="text-[11px]">{homePublicToolState(e.phase,liveWork)==='unconfirmed'?phaseLabel(e.phase,L,true)+' · '+L('回执未确认','receipt unconfirmed'):phaseLabel(e.phase,L)}</span>
      </div>)}</div>}
      {wb.events.length>0&&<details open={details} onToggle={e=>setDetails(e.currentTarget.open)}><summary className="cursor-pointer text-[11px]" style={{color:'var(--text-dim)'}}>{L('工作过程','Work activity')} · {wb.events.length}</summary>
        <ol className="pt-1 space-y-1 max-h-[140px] overflow-y-auto">{wb.events.map((e,i)=><li key={i} className="flex items-center gap-1.5" style={{color:e.phase.startsWith('tool-error:')?'var(--accent)':'var(--text-dim)'}}>{e.phase.startsWith('tool-completed:')?<CheckCircle2 size={12}/>:e.phase.startsWith('tool-error:')?<CircleAlert size={12}/>:<span className="w-3 text-center">·</span>}{phaseLabel(e.phase,L,e!==wb.active||!liveWork)}</li>)}</ol>
      </details>}

      {reviewing&&<div className="flex items-center gap-2 flex-wrap pt-1">
        <span>{L('剪辑结果尚未写入时间线，请先预览确认。','Editing changes are not applied. Preview before confirming.')}</span>
        <button type="button" data-testid="workbench-preview-draft" disabled={wb.pending} onClick={()=>void open(wb.task!.workspace.workspaceId,wb.task!.sessionId,wb.active!.taskId)} className="rounded-md px-3 py-1.5 font-semibold disabled:opacity-40" style={{background:'var(--accent)',color:'#fff'}}>{L('进入项目导演 · 查看草稿','Open director · Preview draft')}</button>
        <button type="button" disabled={wb.pending} data-testid="workbench-discard-draft" onClick={()=>void wb.review('discard')} className="vt-hover rounded px-2 py-1.5 disabled:opacity-40">{L('放弃草稿','Discard draft')}</button>
      </div>}
      {!wb.busy&&finalWorkspace&&<button type="button" data-testid="workbench-open-project" onClick={()=>void open(finalWorkspace,finalSession)} className="vt-hover rounded flex items-center gap-1 px-2 py-1.5">{L('打开关联项目','Open related project')}<ArrowUpRight size={12}/></button>}
    </section>;
  const mascot=supervisorMascot({active:wb.active,pending:wb.pending,result:verifiedResult,archive:wb.isArchive,error:!!wb.error&&wb.events.length>0});
  const pendingReply=liveWork&&!wb.isArchive;
  const showMascotRow=!wb.isArchive&&(pendingReply||!!wb.active||mascot.pose==='success'||mascot.pose==='error'||mascot.pose==='cancel'||mascot.pose==='review'||wb.result?.receipt?.kind==='timeline-committed');
  const linkedProjects=Object.entries(wb.session?.workspaceSessions??{});
  const toggleActivity=()=>{
    if(activityOpen&&activityPanel.current?.contains(document.activeElement))activityToggle.current?.focus();
    setActivityOpen(v=>!v);
  };
  return <section data-testid="home-workbench" data-state={activeConversation?'conversation':'welcome'} className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
    <header data-testid="workbench-conversation-header" className="home-conversation-header shrink-0 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 px-5 xl:px-8 min-h-[64px]" style={{borderBottom:'1px solid var(--stroke)',background:'var(--bg)'}}>
      <div className="min-w-0">
        {wb.isArchive&&<div className="text-[10px]" style={{color:'var(--text-dim)'}}>{L('历史会话 · 只读','Archived · Read only')}</div>}
        <div className="font-semibold text-[14px] truncate flex items-center gap-1.5" title={sessionTitle}><span>{sessionTitle}</span></div>
        {wb.isArchive&&<button type="button" data-testid="workbench-return-main" disabled={wb.busy} onClick={()=>void wb.selectSession('')} className="vt-hover underline text-[11px]">{L('返回小 V','Return to Little V')}</button>}
      </div>
      <div data-testid="home-role-avatar" className="flex items-center justify-center gap-2 min-w-0" aria-label={L('小 V 当前状态','Little V current status')}>
        <MascotStatus visual={wb.isArchive?idleMascot:mascot} scope="home-role-header" size={46} motion={false}/>
        <div className="home-role-avatar-text min-w-0">
          <strong className="block text-[12px] leading-tight">{L('小 V','Little V')}</strong>
          <span className="block text-[10px] leading-tight truncate" style={{color:'var(--text-dim)'}}>{L(...(wb.isArchive?idleMascot:mascot).label)}</span>
        </div>
      </div>
      <button ref={activityToggle} type="button" data-testid="home-activity-toggle" aria-controls="home-activity-side" aria-expanded={activityOpen} onClick={toggleActivity} className="justify-self-end vt-hover rounded-md px-3 py-2 flex items-center gap-1.5 text-[12px]" title={L('目标、进度和活动','Goals, progress and activity')}>
        {activityOpen?<PanelRightClose size={16}/>:<PanelRightOpen size={16}/>} {L('活动','Activity')}{(wb.active||wb.pending)&&<span role="status" className="rounded-full px-1.5 text-[10px]" style={{color:'var(--accent)'}}>{reviewing?L('待审阅','Review'):L('进行中','Running')}</span>}
      </button>
    </header>
    <div className="home-dialog-layout">
    <main className="home-dialog-main">
    <div data-testid="workbench-conversation-scroll" ref={messages} onScroll={e=>{const el=e.currentTarget;nearBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<72;wb.scrollPositions.set(wb.composerKey,el.scrollTop);}}
      className="flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain px-5 xl:px-8 py-5">
      <div data-testid="workbench-conversation" className="max-w-[760px] mx-auto space-y-5">
        {!activeConversation&&<div className="space-y-4 pt-[clamp(24px,6vh,64px)]">
          <header data-testid="home-workbench-welcome" className="text-center space-y-2">
            <h1 className="text-[28px] xl:text-[30px] font-semibold tracking-tight">{L('今天想创作什么视频？','What would you like to create today?')}</h1>
            <p className="text-[13px] xl:text-[14px]" style={{color:'var(--text-dim)'}}>{L('你好，我是小微。可以先帮你检查剪辑环境，也可以从一个视频创意开始。','Hi, I’m Xiaowei. We can check your editing environment or start with a video idea.')}</p>
          </header><HomeWelcomeSuggestions L={L} localEnabled={localEnvironmentEnabled} modelEnabled={ready&&!wb.busy&&!wb.loading&&!composerFiles.busy&&!composerFiles.items.length} onSend={message=>{if(homeEnvironmentIntent(message)){void sendEnvironmentMessage(message);return;}if(ready&&!wb.busy&&!wb.loading&&!composerFiles.items.length){nearBottom.current=true;void wb.send(message,selected,'auto');}}}/>{welcomeProjects}
        </div>}
        {(groupedNotices.get(0)??[]).map(n=><NoticeBubble key={n.id} notice={n}/>)}
        {wb.session?.messages.map((m,i)=><Fragment key={i}><div className={m.role==='user'?'flex justify-end':'flex justify-start'}>
          <article data-testid={'home-chat-'+m.role} className={'home-chat-bubble '+(m.role==='user'?'home-chat-user whitespace-pre-wrap break-words':'home-chat-assistant')}>
            {m.role==='user'?m.content:<><div className="home-chat-byline">{L('小 V','Little V')}</div><AgentMessageMarkdown text={m.content} tables/></>}
          </article>
        </div>{(groupedNotices.get(i+1)??[]).map(n=><NoticeBubble key={n.id} notice={n}/>)}</Fragment>)}
        {!wb.isArchive&&environmentReceipts.filter(r=>!r.homeId||r.homeId===wb.session?.id).map(r=><div data-testid="home-environment-receipt" key={r.receiptId} className="space-y-1"><div className="flex justify-end"><div className="home-chat-bubble home-chat-user">{r.prompt}</div></div><div className="home-chat-bubble home-chat-assistant" role="status"><span className="text-[11px] opacity-70">{L('本机环境回执 · 未调用模型','Local environment receipt · no model call')}</span><AgentMessageMarkdown text={r.summary} tables/></div></div>)}
        {environmentPending&&<div role="status" className="space-y-1"><div className="flex justify-end"><div className="home-chat-bubble home-chat-user">{environmentPending}</div></div><div className="home-chat-bubble home-chat-assistant">{L('正在执行本机环境请求；若需安装，将先等待你的确认。','Processing local environment request; installation will require confirmation.')}{environmentProgress&&<div className="text-[11px] pt-1" data-testid="home-environment-progress">{L(...environmentStageLabels[environmentProgress.stage])} · {environmentProgress.percent}%</div>}</div></div>}
        {savedRead&&savedRead.homeId===wb.session?.id&&<div data-testid="home-saved-project-read-receipt" className="space-y-1"><div className="flex justify-end"><div className="home-chat-bubble home-chat-user">{savedRead.prompt}</div></div><div className="home-chat-bubble home-chat-assistant" role="status"><span className="text-[11px] opacity-70">{L('已保存项目 · 本机查询','Saved project · local read')}</span><AgentMessageMarkdown text={savedRead.summary} tables/></div></div>}
        {pendingVisible&&<div className="flex justify-end"><div className="home-chat-bubble home-chat-user whitespace-pre-wrap break-words">{wb.pendingMessage!.text}<span className="block text-[10px] opacity-80">{L('正在提交请求','Submitting request')}</span></div></div>}
        {noticeViews.conversation.filter(n=>n.afterMessages>(wb.session?.messages.length??0)).map(n=><NoticeBubble key={n.id} notice={n}/>)}
        {wb.session?.noticeStorageWarning&&<div role="alert" className="text-[12px] text-left" style={{color:'var(--text-dim)'}}>{L('部分消息通知无法保存或历史已达上限；现有记录保留，实际任务请在活动中核查。','Some notifications could not be saved or history is full. Existing records remain; check Activity for actual task status.')}</div>}
        {showMascotRow&&<div className="flex justify-start" data-testid={pendingReply?'home-reply-pending':'home-mascot-result'} role="status" aria-live="polite">
          <div className="home-chat-bubble home-chat-assistant home-chat-pending">
            <MascotStatus visual={mascot} scope={'home:'+wb.composerKey} size={36}/>
            <span>{L(...mascot.label)}</span>
            {pendingReply&&mascot.pose!=='review'&&<span aria-hidden="true" className="home-chat-pending-dots"><i/><i/><i/></span>}
            {wb.active&&wb.active.phase!=='review'&&<button type="button" data-testid="workbench-stop" disabled={wb.active.phase==='stopping'} onClick={()=>void wb.stop()} className="vt-hover rounded-md px-2 py-1 flex items-center gap-1 text-[11px] disabled:opacity-40"><Square size={11}/>{wb.active.phase==='stopping'?L('正在停止','Stopping'):L('停止','Stop')}</button>}
          </div>
        </div>}
        {wb.result&&wb.result.summary!==wb.session?.messages.at(-1)?.content&&<section data-testid="home-turn-notification" aria-label={L('本轮结果','Turn result')} role="status" className="rounded-xl px-4 py-3 text-[12px]" style={{background:'var(--panel)',border:'1px solid var(--stroke)'}}>
          <strong>{resultLabel(verifiedResult??wb.result,L)}</strong>
          <div className="mt-1"><AgentMessageMarkdown text={verifiedResult?.summary??wb.result.summary} tables/></div>
        </section>}
        {intakeActive&&finalWorkspace&&(exactActiveDirector||!wb.busy||reviewing)&&<button data-testid="home-creative-intake-open" type="button" onClick={()=>void open(finalWorkspace,finalSession,reviewing?wb.active?.taskId:undefined)} className="vt-hover rounded-xl flex items-center gap-2 px-3 py-2 text-[12px] text-left" style={{border:'1px solid var(--stroke)'}}><FolderOpen size={15}/><span>{reviewing?L('进入项目 · 审阅草稿','Open project · Review draft'):exactActiveDirector?L('进入正在工作的项目','Open active project'):L('进入项目继续制作','Open project to continue')}</span><ArrowUpRight size={13}/></button>}
        {reviewing&&<button type="button" className="vt-hover rounded-lg px-3 py-2 text-left" onClick={()=>setActivityOpen(true)} style={{border:'1px solid var(--stroke)'}}>{L('真实草稿待审阅 · 打开活动','Draft awaits review · Open activity')}</button>}
        </div>
      </div>
      <footer data-testid="workbench-fixed-composer" className="shrink-0 px-5 xl:px-8 pb-4 pt-2" style={{background:'var(--bg)'}}>
      <div className="max-w-[760px] mx-auto">{wb.isArchive?<p data-testid="workbench-archive-readonly" className="text-[12px] text-center" style={{color:'var(--text-dim)'}}>{L('历史记录已保留。返回小 V 继续新的任务。','History is preserved. Return to Little V to continue new work.')}</p>:composer}</div>
      </footer>
      </main>
      <aside ref={activityPanel} id="home-activity-side" data-testid="home-activity-side" aria-label={L('活动与目标','Activity and goals')} hidden={!activityOpen} className="home-dialog-activity" onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();activityToggle.current?.focus();setActivityOpen(false);}}}>
        <div className="flex items-center justify-between gap-2 pb-2">
          <strong className="text-[13px]">{L('目标与进度','Goals & progress')}</strong>
          <button type="button" className="vt-hover rounded px-2 py-1" aria-label={L('收起活动','Collapse activity')} onClick={()=>{activityToggle.current?.focus();setActivityOpen(false);}}><PanelRightClose size={16}/></button>
        </div>
        {!wb.isArchive&&workMemoryPanel}
        {!wb.isArchive&&wb.session&&<TaskActivityPanel key={wb.session.id} homeId={wb.session.id} cards={cards} onOpenProject={open}/>}
        {!wb.isArchive&&wb.session&&<section className="my-2 space-y-1.5">
          <button type="button" disabled={peeking} data-testid="home-task-status-peek" onClick={()=>void queryTaskStatus()} className="vt-hover rounded px-2 py-1.5 w-full text-left text-[12px]" style={{border:'1px solid var(--stroke)'}}>{peeking?L('正在读取…','Reading…'):L('查看实际任务进度','Check current task progress')}</button>
          {peek?.homeId===wb.session.id&&<div data-testid="home-task-status-peek-result" role="status" className="rounded-md p-2 text-[12px] break-words" style={{background:'var(--raised)',color:peek.error?'var(--accent)':'var(--text)'}}><span>{peek.summary}</span><div className="text-[10px]" style={{color:'var(--text-dim)'}}>{L('查询时点','Checked at')} {new Date(peek.at).toLocaleTimeString()}</div></div>}
        </section>}
        {!wb.isArchive&&wb.session&&<DetachedSavedProjectPreview key={wb.session.id} homeId={wb.session.id} cards={cards}/>}
        {statusCard}
        <HomeProcessNotices notices={noticeViews.activity}/>
        {!wb.busy&&linkedProjects.length>0&&<section aria-label={L('关联项目导演会话','Linked project director sessions')} className="space-y-2">
          <div className="text-[11px]" style={{color:'var(--text-dim)'}}>{L('关联项目','Linked projects')}</div>
          {linkedProjects.map(([id,sid])=>{const card=known.find(c=>c.workspaceId===id);return <button type="button" key={id} data-testid={'workbench-linked-project-'+id}
            disabled={!card} onClick={()=>void open(id,sid)} className="w-full flex items-center gap-3 rounded-xl px-3 py-3 text-left vt-hover disabled:opacity-50"
            style={{border:'1px solid var(--stroke)',background:'var(--panel)'}}><FolderOpen size={16}/><div className="flex-1 min-w-0"><div className="font-semibold text-[13px] truncate">{card?.title||L('关联工程不可用','Linked project unavailable')}</div><div className="text-[11px]" style={{color:'var(--text-dim)'}}>{L('继续原项目导演会话','Continue the existing director conversation')}</div></div><ArrowUpRight size={13}/></button>;})}
        </section>}
      </aside>
    </div>
  </section>;
}
