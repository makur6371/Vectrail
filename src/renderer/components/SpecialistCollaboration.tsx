import {useEffect,useRef,useState} from 'react';
import {Users,Square,Check,AlertCircle,Layers,Volume2,Type,Film,ArrowUp,Clock3,ChevronDown,SlidersHorizontal,Sparkles,ChevronLeft} from 'lucide-react';
import type {Project} from '../../shared/types';
import {providerModelOptionId} from '../../shared/providerProfiles';
import type {AgentProviderStatus,AgentSession} from '../../shared/agentTypes';
import type {GroupEvent,GroupRecord,SpecialistRequest} from '../../main/magic/specialists/workbench';
import type {SpecialistRole} from '../../main/magic/specialists/roles';
import type {DirectorEvent,TimelineMutation} from '../../main/magic/specialists/director';
import {useI18n} from '../i18n';
import {ModelBrandIcon} from './AgentBrandIcon';
import {MascotStatus} from './MascotStatus';
import {specialistMascot,publicToolMascot} from './mascotPose';

export const specialistRoleVisual={
 subtitle:{zh:'字幕',en:'Captions',color:'#A78BFA',Icon:Type},
 audio:{zh:'声音',en:'Audio',color:'#36B9A7',Icon:Volume2},
 motion:{zh:'动效',en:'Motion',color:'#E7B75A',Icon:Layers},
 material:{zh:'素材',en:'Media',color:'#64A8EC',Icon:Film},
} as const;
const liveStatus=(r?:GroupRecord)=>!!r&&['running','review','committing'].includes(r.status);
const validReceipt=(e:DirectorEvent)=>!!e.role&&!!e.receipt&&((e.stage==='draft-applied'&&e.scope==='draft')||(e.stage==='committed'&&e.scope==='live'));
export type SpecialistMark={updatedAt?:number;key:string,groupId:string,workspaceId:string,scope:'draft'|'live',role:SpecialistRole,tool:string,change:TimelineMutation};
export function receiptMarks(groupId:string,e:DirectorEvent):SpecialistMark[]{
 if(!validReceipt(e))return [];
 return e.receipt!.changes.filter(c=>!!c.clipId&&!!c.trackId&&Number.isFinite(c.start)&&Number.isFinite(c.end)&&c.start>=0&&c.end>=c.start).slice(-3).map(c=>({updatedAt:Date.now(),key:[groupId,e.stage,e.taskId,c.clipId,c.start,c.end,c.kind].join(':'),groupId,workspaceId:e.workspaceId,scope:e.scope,role:e.role!,tool:e.receipt!.toolName,change:c}));
}
function mergeMarks(previous:SpecialistMark[],next:SpecialistMark[]){
 const unique=new Map(previous.map(m=>[m.key,m]));next.forEach(m=>unique.set(m.key,m));return [...unique.values()].slice(-12);
}
const errorText=(e:unknown)=>String(e instanceof Error?e.message:e).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/,'');
export function useSpecialistCollaboration(workspaceId?:string){
 const [group,setGroup]=useState<GroupRecord>(),[history,setHistory]=useState<GroupRecord[]>([]),[preview,setPreview]=useState<Project>(),[marks,setMarks]=useState<SpecialistMark[]>([]),[events,setEvents]=useState<GroupEvent[]>([]),[pending,setPending]=useState(false),[error,setError]=useState('');
 const groupRef=useRef<GroupRecord>(),scopeRef=useRef(workspaceId),epoch=useRef(0),previewEpoch=useRef(0),seen=useRef(false);
 scopeRef.current=workspaceId;
 useEffect(()=>{
   const generation=++epoch.current;seen.current=false;groupRef.current=undefined;setGroup(undefined);setPreview(undefined);setMarks([]);setEvents([]);setError('');setHistory([]);setPending(false);
   if(!workspaceId||typeof window.vectrail?.specialistGetActive!=='function')return;
   let mounted=true;
   const same=()=>mounted&&epoch.current===generation&&scopeRef.current===workspaceId;
   const update=(record:GroupRecord)=>{
    if(!same()||record.workspaceId!==workspaceId)return;
    if(groupRef.current?.groupId!==record.groupId){setMarks([]);setEvents([]);}
    groupRef.current=record;setGroup(record);setHistory(prev=>[record,...prev.filter(v=>v.groupId!==record.groupId)].slice(0,50));
    if(record.status==='review'){
      const id=++previewEpoch.current;
      void window.vectrail.specialistGetPreview(record.groupId).then(p=>{if(same()&&previewEpoch.current===id&&groupRef.current?.groupId===record.groupId&&groupRef.current.status==='review'&&p?.workspace?.id===workspaceId)setPreview(p);}).catch(e=>{if(same())setError(errorText(e));});
    }else{++previewEpoch.current;setPreview(undefined);}
    if(!['running','review','committing','committed','save-required'].includes(record.status))setMarks([]);
   };
   const unsubscribe=window.vectrail.onSpecialistEvent(e=>{
     if(!same())return;
     if(e.type==='group'){
       if(e.record.workspaceId!==workspaceId)return;
       seen.current=true;update(e.record);
     }else{
       const g=groupRef.current;
       if(!g||g.workspaceId!==workspaceId)return;
       const gid=e.type==='attempt'?e.event.groupId:e.groupId;
       if(gid!==g.groupId)return;
       if(e.type==='timeline'){
         if(e.event.workspaceId!==workspaceId)return;
         if(['failed','discarded'].includes(e.event.stage))setMarks([]);
         const next=receiptMarks(gid,e.event);
         if(next.length)setMarks(prev=>mergeMarks(prev,next));
       }
     }
     setEvents(prev=>[...prev.slice(-39),e]);
   });
   void Promise.all([window.vectrail.specialistList(workspaceId),window.vectrail.specialistGetActive()]).then(([list,active])=>{
      if(!same())return;setHistory(prev=>[...prev,...list.filter(r=>!prev.some(p=>p.groupId===r.groupId))].slice(0,50));
      if(!seen.current&&active?.workspaceId===workspaceId)update(active);
   }).catch(e=>{if(same())setError(errorText(e));});
   return()=>{mounted=false;unsubscribe();++previewEpoch.current;};
 },[workspaceId]);
 async function start(input:SpecialistRequest){
   if(pending||liveStatus(groupRef.current)||input.workspaceId!==scopeRef.current)return false;
   const generation=epoch.current;
   setPending(true);setError('');setMarks([]);setEvents([]);setPreview(undefined);
   try{
      const r=await window.vectrail.specialistStart(input);
      if(generation!==epoch.current)return false;
      if(!r){setError('Authorization cancelled. No specialist model request was made.');return false;}
      groupRef.current=r;setGroup(r);
      setHistory(prev=>[r,...prev.filter(v=>v.groupId!==r.groupId)].slice(0,50));
      return true;
   }catch(e){if(generation===epoch.current)setError(errorText(e));return false;}
   finally{if(generation===epoch.current)setPending(false);}
 }
 async function stop(){
   const r=groupRef.current;if(!r||!liveStatus(r))return;setMarks([]);
   try{const stopped=await window.vectrail.specialistStop(r.groupId);if(!stopped)setError('No matching active group.');}
   catch(e){setError(errorText(e));}
 }
 async function review(decision:'commit'|'discard'){
   const r=groupRef.current;if(!r?.plan||r.status!=='review'||pending)return;
   setPending(true);setError('');if(decision==='discard')setMarks([]);
   const generation=epoch.current;
   try{const next=await window.vectrail.specialistReview(r.groupId,r.plan.planId,r.revision,decision);if(generation===epoch.current){groupRef.current=next;setGroup(next);}}
   catch(e){if(generation===epoch.current)setError(errorText(e));}
   finally{if(generation===epoch.current)setPending(false);}
 }
 return {group,history,preview,marks,events,pending,error,busy:pending||liveStatus(group),clearMarks:()=>setMarks([]),start,stop,review};
}
export type SpecialistController=ReturnType<typeof useSpecialistCollaboration>;
const labels={
 running:['正在分工','Collaborating'],review:['草稿待审阅','Draft awaiting review'],'proposed-only':['仅提案，尚未剪辑','Proposal only; no edits'],blocked:['方案冲突或受阻','Plan blocked'],cancelled:['已停止／放弃','Stopped or discarded'],interrupted:['重启中断（仅历史）','Interrupted (history only)'],committing:['正在提交','Committing'],committed:['已提交并保存','Committed and saved'],'save-required':['已提交，尚未保存','Committed, save required'],failed:['执行失败','Failed'],
 queued:['排队','Queued'],proposed:['已提交提案，未写轨','Proposal only'],conflict:['冲突','Conflict'],
} as const;
const label=(s:keyof typeof labels,L:(a:string,b:string)=>string)=>L(labels[s][0],labels[s][1]);
function progressText(value:string|undefined,L:(a:string,b:string)=>string){
 if(!value)return L('等待分工结果','Waiting for proposal');
 if(value==='started')return L('已开始读取授权范围','Started; reading authorized facts');
 if(value.startsWith('read_'))return L('正在核对素材与剪辑数据','Checking authorized media and edit facts');
 if(value.startsWith('propose_'))return L('正在提交专项提案','Submitting specialist proposal');
 return value;
}
/** Read-only receipts attached to the matching director conversation. */
export function DirectorSpecialistActivity({record}:{record:GroupRecord}){
 const {L}=useI18n();
 const roles=record.request.roles;
 return <div className="rounded-xl px-3 py-2 space-y-1.5 text-[11px]" style={{border:'1px solid var(--stroke)',background:'var(--raised)'}} data-testid="director-specialist-activity">
  <div className="font-semibold flex items-center gap-1"><Users size={13}/>{L('导演协作','Director team')} · {label(record.status,L)}</div>
  {roles.map(role=>{const a=record.attempts.find(x=>x.role===role),v=specialistRoleVisual[role];return <div key={role} className="flex items-center gap-1.5" style={{color:'var(--text-dim)'}}><v.Icon size={12} style={{color:v.color}}/><span>{L(v.zh,v.en)} · {a?label(a.status,L):L('排队','Queued')}</span></div>})}
  <details><summary className="cursor-pointer" style={{color:'var(--text-dim)'}}>{L('查看本次范围及真实提案','Scope and actual proposals')}</summary>
    <p>{record.request.clipIds.length} {L('片段','clips')} · {record.request.assetIds.length} {L('素材','assets')}</p>
    {record.attempts.filter(a=>a.artifact).map(a=><p key={a.attemptId} className="break-words">{L(specialistRoleVisual[a.role].zh,specialistRoleVisual[a.role].en)}：{a.artifact?.summary}</p>)}
  </details>
 </div>;
}
type TeamProps={controller:SpecialistController;project:Project;selectedIds:string[];isDirty:boolean;blocked:boolean;directorSession?:AgentSession|null;resolveDirector?:(model:string)=>Promise<string>;status?:AgentProviderStatus;onRefresh:()=>void;onSettings:()=>void;onShowTimeline:()=>void;onClose:()=>void};
const suggestRoles=(brief:string):SpecialistRole[]=>{
 const roles:SpecialistRole[]=[];
 if(/字幕|口播文字|caption|subtitle/i.test(brief))roles.push('subtitle');
 if(/音频|声音|响度|音量|人声|audio|volume|sound/i.test(brief))roles.push('audio');
 if(/动效|动画|转场|motion|animat|transition/i.test(brief))roles.push('motion');
 if(/素材|画面|插入视频|b-roll|media|footage/i.test(brief))roles.push('material');
 return roles.length?roles:['subtitle','audio'];
};
export function SpecialistCollaboration({controller:c,project,selectedIds,isDirty,blocked,directorSession,resolveDirector,status,onRefresh,onSettings,onShowTimeline,onClose}:TeamProps){
 const {L}=useI18n();
 const [roles,setRoles]=useState<SpecialistRole[]>(['subtitle','audio']);
 const [clipIds,setClipIds]=useState<string[]>([]),[assetIds,setAssetIds]=useState<string[]>([]),[model,setModel]=useState(''),[brief,setBrief]=useState(''),[parallel,setParallel]=useState(2),[historyId,setHistoryId]=useState(''),[scopeError,setScopeError]=useState('');
 const [preparing,setPreparing]=useState(false),[historyOpen,setHistoryOpen]=useState(false),[scopeOpen,setScopeOpen]=useState(false),[advanced,setAdvanced]=useState(false),[localPending,setLocalPending]=useState(false);
 const workspaceId=project.workspace?.id;
 useEffect(()=>{setClipIds([]);setAssetIds([]);setHistoryId('');setBrief('');setPreparing(false);setScopeOpen(false);setAdvanced(false);},[workspaceId]);
 const realClips=clipIds.filter(id=>project.clips.some(c=>c.id===id)),realAssets=assetIds.filter(id=>project.assets.some(a=>a.id===id));
 const current=c.group?.workspaceId===workspaceId?c.group:undefined;
 const archive=c.history.find(x=>x.groupId===historyId);
 const displayed=c.busy?current:archive??current;
 const [clock,setClock]=useState(Date.now());
 useEffect(()=>{if(displayed?.status!=='running')return;setClock(Date.now());const t=setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(t);},[displayed?.groupId,displayed?.status]);
 const boundDirectorModel=directorSession&&!directorSession.readOnly&&directorSession.model?providerModelOptionId(directorSession.provider,directorSession.model):undefined;
 const selectedModel=boundDirectorModel||status?.currentModel||model;
 const actualModel=status?.models.find(x=>x.id===selectedModel);
 const ready=!!workspaceId&&!!project.workspace?.layoutVersion&&!isDirty&&!blocked&&!c.busy&&!localPending&&!!brief.trim()&&roles.length>0&&!!realClips.length&&!!realAssets.length&&status?.availability==='available'&&status.turnSupported!==false&&!!actualModel;
 const toggle=<T,>(v:T,items:T[],set:(v:T[])=>void)=>set(items.includes(v)?items.filter(x=>x!==v):[...items,v]);
 function begin(){
   if(!brief.trim()||c.busy||localPending)return;
   setHistoryId('');setHistoryOpen(false);setScopeError('');
   setRoles(suggestRoles(brief));setParallel(2);
   const selected=selectedIds.filter(id=>project.clips.some(c=>c.id===id));
   setClipIds(selected);setAssetIds([]);setScopeOpen(!selected.length);setAdvanced(false);setPreparing(true);
 }
 async function run(){
   setScopeError('');if(!ready||!workspaceId)return;
   setLocalPending(true);
   try{const ref=await window.vectrail.resolveProjectWorkspace(workspaceId);
     if(ref.workspaceId!==workspaceId||!ref.managed)throw Error('Select a managed workspace.');
     const userBrief=brief.replace(/[\r\n\t]+/g,' ').trim();
     onShowTimeline();
     const sid=resolveDirector?await resolveDirector(selectedModel):directorSession?.id;
     const accepted=await c.start({workspaceId,revision:ref.revision,model:selectedModel,...(sid?{directorSessionId:sid}:{}),roles,clipIds:realClips,assetIds:realAssets,userBrief,visualBrief:roles.includes('motion')?userBrief:'',maxParallel:Math.min(parallel,roles.length),maxTasks:roles.length});
     if(accepted){setBrief('');setPreparing(false);setScopeOpen(false);setAdvanced(false);setClipIds([]);setAssetIds([]);}
   }catch(e){setScopeError(errorText(e));}
   finally{setLocalPending(false);}
 }
 const rolesShown=displayed?.request.roles??[];
 const receiptEvents=c.events.filter((e):e is Extract<GroupEvent,{type:'timeline'}>=>e.type==='timeline'&&e.groupId===displayed?.groupId&&!!e.event.receipt&&validReceipt(e.event));
 const taskResult=displayed?.status==='committed'||displayed?.status==='save-required';
 const editing=!!current&&current.groupId===displayed?.groupId;
 const liveMascotEvent=editing?c.events.filter(e=>e.type==='group'?e.record.groupId===displayed?.groupId:e.type==='attempt'?e.event.groupId===displayed?.groupId:e.groupId===displayed?.groupId).at(-1):undefined;
 const teamMascot=displayed?specialistMascot(displayed,liveMascotEvent,!!editing&&!!liveMascotEvent):undefined;
 const showPreparation=preparing&&!c.busy;
 const locked=!!c.busy||localPending;
 return <section data-testid="specialist-collaboration" className="flex-1 flex flex-col min-h-0 overflow-hidden" style={{color:'var(--text)'}}>
  <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2 shrink-0"><div className="flex items-center gap-1.5"><Users size={15}/><strong className="text-[13px]">{L('专项协作','Specialist team')}</strong></div><div className="flex items-center gap-1"><button data-testid="specialist-history-toggle" disabled={locked} className="vt-hover rounded px-2 py-1 disabled:opacity-40" onClick={()=>setHistoryOpen(x=>!x)} aria-label={L('协作历史','Team history')} title={L('协作历史','Team history')}><Clock3 size={15}/></button><button data-testid="specialist-close" disabled={locked} onClick={onClose} className="vt-hover rounded px-2 py-1 text-[11px] disabled:opacity-40">{L('返回对话','Back to chat')}</button></div></div>
  {historyOpen&&!locked&&<div className="px-3 pb-2"><select aria-label={L('历史协作','Team history')} data-testid="specialist-history" value={historyId} onChange={e=>{setHistoryId(e.target.value);setHistoryOpen(false);}} className="w-full rounded-lg px-2 py-2 text-[12px]" style={{background:'var(--field)',border:'1px solid var(--stroke)'}}><option value="">{L('当前协作','Current group')}</option>{c.history.map(h=><option key={h.groupId} value={h.groupId}>{h.request.userBrief?.slice(0,30)||label(h.status,L)} · {new Date(h.updatedAt).toLocaleString()}</option>)}</select></div>}
  <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-4" data-testid="specialist-transcript">
   {!displayed&&<div className="max-w-[260px] mx-auto my-12 text-center space-y-2"><span className="inline-flex w-10 h-10 items-center justify-center rounded-full" style={{background:'var(--raised)',color:'var(--accent)'}}><Users size={19}/></span><p className="font-semibold text-[14px]">{L('想让团队帮你做什么？','What should the team help with?')}</p><p className="text-[12px] leading-relaxed" style={{color:'var(--text-dim)'}}>{L('告诉导演你的目标。按需要安排字幕、声音、动效和素材专项，在确认后开始。','Tell the director your goal. Choose specialists as needed, then confirm before any work starts.')}</p></div>}
   {displayed&&<div className="space-y-4" data-testid="specialist-group">
    {!!displayed.request.userBrief&&<div className="flex justify-end"><div className="rounded-xl px-3 py-2 max-w-[92%] text-[13px] leading-relaxed whitespace-pre-wrap break-words" style={{background:'var(--raised)',border:'1px solid var(--stroke)'}}>{displayed.request.userBrief}</div></div>}
    <div className="flex gap-2 items-start"><span className="rounded-xl w-7 h-7 flex shrink-0 items-center justify-center" style={{color:'var(--accent)',background:'var(--raised)'}}>{teamMascot?<MascotStatus visual={teamMascot} scope={'team:'+displayed.groupId} size={28} motion={editing}/>:<Sparkles size={15}/>}</span><div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-1 text-[12px]"><strong>{L('导演','Director')}</strong><span data-testid="specialist-status" style={{color:'var(--text-dim)'}}>{label(displayed.status,L)}</span></div><p className="mt-1 text-[13px] leading-relaxed">{displayed.status==='review'?L('草稿已经准备好，请预览并确认是否提交。','The draft is ready. Preview it and confirm whether to apply.'):taskResult?L('已合并专项结果到主工程。','The specialist results are applied to the live project.'):displayed.status==='running'?L('正在协调选定专项角色。','Coordinating your selected specialists.'):displayed.status==='proposed-only'?L('已整理提案，尚未执行剪辑。','Proposals prepared; no edit applied.'):displayed.status==='cancelled'?L('本轮已停止或放弃，专项提案不等于剪辑已提交。','Stopped or discarded; specialist proposals are not committed edits.'):label(displayed.status,L)}</p>
    <p className="text-[11px] mt-1" style={{color:'var(--text-dim)'}}>{displayed.attempts.filter(a=>a.status==='proposed').length}/{displayed.request.roles.length} {L('专项已提交提案','specialist proposals received')} · {displayed.request.clipIds.length} {L('片段','clips')} · {displayed.request.assetIds.length} {L('授权素材','authorized media')}{displayed.plan?' · '+displayed.plan.operations.length+' '+L('项方案','proposals'):''}</p></div></div>
    {rolesShown.map(role=>{const r=displayed.attempts.find(a=>a.role===role),v=specialistRoleVisual[role];return <div key={role} className="flex items-start gap-2"><span data-specialist-role-anchor={role} data-testid={'specialist-role-'+role} className="shrink-0 rounded-xl w-7 h-7 flex items-center justify-center" style={{color:v.color,background:'var(--raised)'}}><v.Icon size={15}/></span><div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-1 text-[12px]"><strong style={{color:v.color}}>{L(v.zh,v.en)}</strong><span style={{color:'var(--text-dim)'}}>{r?.status==='proposed'?(r.artifact?.operations.length?L('提案已送交导演','Proposal sent to director'):L('已反馈，无可执行方案','Responded; no executable proposal')):r?label(r.status,L):L('排队','Queued')}{r?.status==='running'&&r.startedAt?(' · '+Math.max(0,Math.floor((clock-r.startedAt)/1000))+'s'):''}</span></div><p className="text-[13px] mt-1 break-words leading-relaxed">{r?.artifact?.summary||progressText(r?.progress,L)}{r?.status==='running'?L('（等待实际结果，可停止）',' (waiting for actual result; can stop)'):''}</p></div></div>})}
    {displayed.plan?.pendingVisualReview&&<p className="text-[11px]" style={{color:'var(--text-dim)'}}>{L('动效为候选方案，尚未渲染。','Motion candidates only; not rendered.')}</p>}
    {displayed.plan?.conflicts.map((x,i)=><p key={i} className="text-[11px]" style={{color:'var(--accent)'}}>{x}</p>)}
    {(displayed.plan||receiptEvents.length>0)&&<details data-testid="specialist-details" className="ml-9 text-[11px]" style={{color:'var(--text-dim)'}}><summary className="cursor-pointer">{L('展开方案与实际回执','Plan and actual receipts')}</summary>{displayed.attempts.filter(a=>!!a.artifact).map(a=><details key={a.role} className="mt-1"><summary>{L(specialistRoleVisual[a.role].zh,specialistRoleVisual[a.role].en)} · {a.artifact!.operations.length} {L('提案','proposals')}</summary><pre className="whitespace-pre-wrap break-all max-h-32 overflow-auto">{JSON.stringify(a.artifact!.operations,null,2)}</pre></details>)}{receiptEvents.slice(-6).map((e,i)=><div key={i} className="mt-1 break-words flex items-center gap-1"><MascotStatus visual={publicToolMascot(e.event.receipt!.toolName,'done')} scope={'team-history:'+e.groupId} size={20} motion={false}/><span>{e.event.scope==='draft'?L('草稿','Draft'):L('主工程','Live')} · {e.event.receipt?.toolName} · {e.event.receipt?.changes.length}</span></div>)}</details>}
    {editing&&current?.status==='review'&&<div className="rounded-xl p-2.5 space-y-2 ml-9" style={{background:'var(--raised)',border:'1px solid var(--accent)'}}><strong className="text-[12px]">{L('草稿待审阅 · 未写入主工程','Draft awaiting review · live unchanged')}</strong><div className="flex flex-wrap gap-1.5"><button data-testid="specialist-commit" disabled={c.pending||!c.preview} className="rounded-md px-2 py-2 text-[12px] disabled:opacity-40" style={{background:'var(--accent)',color:'#fff'}} onClick={()=>void c.review('commit')}><Check size={13} className="inline"/> {L('提交并保存','Apply and save')}</button><button data-testid="specialist-discard" disabled={c.pending} className="vt-hover rounded px-2 py-2 text-[12px]" onClick={()=>void c.review('discard')}>{L('放弃草稿','Discard')}</button><button onClick={onShowTimeline} className="vt-hover text-[11px]">{L('查看轨道','Tracks')}</button></div></div>}
    {!!current&&editing&&current.status==='running'&&<button data-testid="specialist-stop" onClick={()=>void c.stop()} className="vt-hover rounded-lg text-[12px] ml-9 px-3 py-2" style={{border:'1px solid var(--stroke)'}}><Square size={12} className="inline"/> {L('停止专项协作','Stop team')}</button>}
   </div>}
  </div>
  {!locked||showPreparation?<div className="shrink-0 px-3 pb-3 pt-1 space-y-2 max-h-[65%] flex flex-col" data-testid="specialist-composer">
   {showPreparation&&<div data-testid="specialist-preparation" className="overflow-auto rounded-xl p-3 space-y-2" style={{background:'var(--raised)',border:'1px solid var(--stroke)'}}>
     <div className="flex items-center justify-between"><strong className="text-[12px]">{L('本次协作','This collaboration')}</strong><button data-testid="specialist-prepare-back" onClick={()=>setPreparing(false)} className="vt-hover rounded px-2 py-1 text-[11px]"><ChevronLeft size={12} className="inline"/>{L('返回','Back')}</button></div>
     <div className="flex flex-wrap gap-1">{(Object.keys(specialistRoleVisual) as SpecialistRole[]).map(r=>{const v=specialistRoleVisual[r];return <button data-testid={'specialist-select-role-'+r} key={r} aria-pressed={roles.includes(r)} onClick={()=>toggle(r,roles,setRoles)} className="rounded-md px-2 py-1 text-[11px] flex items-center gap-1" style={{color:roles.includes(r)?v.color:'var(--text-dim)',background:'var(--field)',border:'1px solid '+(roles.includes(r)?v.color:'var(--stroke)')}}><v.Icon size={12}/>{L(v.zh,v.en)}{roles.includes(r)&&<Check size={11}/>}</button>})}</div>
     <div className="flex items-center gap-1"><span className="text-[11px] shrink-0" style={{color:'var(--text-dim)'}}>{L('模型','Model')}</span><select data-testid="specialist-model" value={selectedModel} disabled={!!boundDirectorModel} onChange={e=>setModel(e.target.value)} className="min-w-0 flex-1 rounded px-2 py-1.5 text-[12px]" style={{background:'var(--field)',border:'1px solid var(--stroke)'}}><option value="">{L('选择模型','Select model')}</option>{status?.models.map(m=><option key={m.id} value={m.id}>{m.displayName}</option>)}</select>{selectedModel&&<ModelBrandIcon modelId={selectedModel} displayName={actualModel?.displayName} group={actualModel?.group} size={18}/>}<button title={L('刷新模型','Refresh models')} onClick={onRefresh} className="vt-hover rounded px-1 py-1 text-[11px]">{L('刷新','Refresh')}</button><button title={L('配置模型','Configure models')} onClick={onSettings} className="vt-hover rounded px-1 py-1 text-[11px]">{L('设置','Settings')}</button></div>
     {boundDirectorModel&&<p className="text-[11px]" style={{color:'var(--text-dim)'}}>{actualModel?L('沿用当前项目导演模型','Using the current project director model'):L('当前导演模型不可用；请检查配置后重试。','The current director model is unavailable; check settings and try again.')}</p>}
     <button data-testid="specialist-scope-toggle" aria-expanded={scopeOpen} onClick={()=>setScopeOpen(v=>!v)} className="w-full flex items-center gap-1.5 justify-between text-[12px] px-2 py-1.5 rounded-md" style={{background:'var(--field)',border:'1px solid var(--stroke)'}}><span>{L('授权范围','Authorized scope')} · {realClips.length} {L('片段','clips')} / {realAssets.length} {L('素材','media')}</span><ChevronDown size={13}/></button>
     {scopeOpen&&<div className="rounded-lg px-2 py-2 text-[12px]" style={{border:'1px solid var(--stroke)'}}><span className="text-[11px]" style={{color:'var(--text-dim)'}}>{L('仅选择本次所需的片段与素材；未选项目不会发送。','Select only the clips and media needed for this round.')}</span><div className="max-h-28 overflow-auto mt-2 space-y-1">{project.clips.length===0&&<span>{L('请先放入素材到时间线','Add media to the timeline first')}</span>}{project.clips.map(x=><label key={x.id} className="flex items-center gap-2 text-[11px]"><input type="checkbox" data-specialist-clip={x.id} checked={realClips.includes(x.id)} onChange={()=>toggle(x.id,clipIds,setClipIds)}/><span className="truncate">{project.assets.find(a=>a.id===x.assetID)?.name||x.kind} · {x.start.toFixed(1)}–{(x.start+x.duration).toFixed(1)}s</span></label>)}</div><button type="button" className="vt-hover mt-2 text-[11px] rounded px-1.5 py-1" data-testid="specialist-authorize-clip-assets" disabled={!realClips.length} onClick={()=>{const ids=project.clips.filter(x=>realClips.includes(x.id)).map(x=>x.assetID).filter((x):x is string=>!!x&&project.assets.some(a=>a.id===x));setAssetIds(prev=>[...new Set([...prev,...ids])]);}}>{L('授权所选片段的源素材','Authorize selected clip sources')}</button><div className="max-h-20 overflow-auto mt-1 space-y-1">{project.assets.map(x=><label key={x.id} className="flex gap-2 items-center text-[11px]"><input data-specialist-asset={x.id} type="checkbox" checked={realAssets.includes(x.id)} onChange={()=>toggle(x.id,assetIds,setAssetIds)}/><span className="truncate">{x.name}</span></label>)}</div></div>}
     <button type="button" data-testid="specialist-budget-toggle" aria-expanded={advanced} className="vt-hover rounded text-[11px] flex gap-1 items-center" onClick={()=>setAdvanced(v=>!v)} style={{color:'var(--text-dim)'}}><SlidersHorizontal size={12}/>{roles.length} {L('任务','tasks')} · {Math.min(parallel,roles.length)} {L('并行','parallel')} · {L('额度与预算','Credits and budget')}</button>
     {advanced&&<div className="text-[11px]" style={{color:'var(--text-dim)'}}><label className="flex gap-2 items-center">{L('并发上限','Parallel limit')}<select aria-label={L('并发上限','Parallel limit')} value={parallel} onChange={e=>setParallel(Number(e.target.value))} style={{background:'var(--field)'}}><option value={1}>1</option><option value={2}>2</option></select></label><p>{L('每角色最多12次请求，无自动重试。','Max 12 requests per role; no automatic retry.')}</p></div>}
     <p className="text-[11px]" style={{color:'var(--text-dim)'}}>{L('可能消耗所选模型额度。确认后才开始。','May use the selected model’s credits. Work starts only after approval.')}</p>
     {(!workspaceId||!project.workspace?.layoutVersion||isDirty||blocked)&&<p className="text-[11px]" style={{color:'var(--accent)'}}>{L('需已保存的受管理工程，并结束其他编辑任务。','Requires a clean managed project and no other active editing job.')}</p>}
     <button data-testid="specialist-start" disabled={!ready} onClick={()=>void run()} className="w-full rounded-lg py-2 text-[12px] font-semibold disabled:opacity-40" style={{background:'var(--accent)',color:'#fff'}}>{L('确认范围并开始','Confirm scope and start')}</button>
   </div>}
   <div className="rounded-xl px-3 py-2" style={{background:'var(--field)',border:'1px solid var(--stroke)'}}><textarea data-testid="specialist-prompt" value={brief} onChange={e=>{setBrief(e.target.value);if(preparing)setPreparing(false);}} rows={2} maxLength={1500} placeholder={displayed?L('继续提出修改…','Ask for another edit…'):L('告诉导演你想怎么剪…','Tell the director how to edit…')} className="w-full resize-none text-[13px] outline-none bg-transparent" style={{color:'var(--text)'}}/><div className="flex items-center justify-between"><span className="text-[11px]" style={{color:'var(--text-dim)'}}>{displayed?L('新一轮需要重新确认范围','Each new round needs confirmation'):L('先规划，再确认','Plan, then confirm')}</span>{!preparing&&<button data-testid="specialist-prepare" title={L('准备协作','Prepare collaboration')} aria-label={L('准备协作','Prepare collaboration')} disabled={!brief.trim()||locked} onClick={begin} className="rounded-xl px-2.5 py-1.5 flex items-center gap-1 text-[12px] disabled:opacity-40" style={{background:'var(--accent)',color:'#fff'}}>{L('继续','Continue')}<ArrowUp size={13}/></button>}</div></div>
   {(c.error||scopeError)&&<p role="alert" className="text-[11px] break-words" style={{color:'var(--accent)'}}><AlertCircle size={13} className="inline"/> {c.error||scopeError}</p>}
  </div>:((c.error||scopeError)&&<p role="alert" className="px-3 pb-2 text-[11px] break-words" style={{color:'var(--accent)'}}><AlertCircle size={13} className="inline"/> {c.error||scopeError}</p>)}
 </section>;
}
