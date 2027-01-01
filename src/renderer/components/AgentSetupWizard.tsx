import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowRight,ChevronLeft,MonitorCog,PackageOpen,Search,Loader2,Check,AlertCircle} from 'lucide-react';
import {AGENT_RUNTIMES} from '../../shared/agentRuntimes';
import {eligibleSetupRuntime,type AgentSetupDiscovery} from '../../shared/agentOnboarding';
import {setupModelState,type SetupModelState} from '../../shared/fullPiOnboarding';
import type {AgentProviderId,AgentRuntimeId,AgentProviderStatus} from '../../shared/agentTypes';
import type {PluginSummary} from '../../shared/djiTypes';
import {useI18n} from '../i18n';
import {useFullPiRuntimeManagement} from './FullPiRuntimeSettings';
import {FullPiOnboarding} from './FullPiOnboarding';
import {AgentBrandIcon} from './AgentBrandIcon';

export function AgentSetupWizard({onDone,onProvider,onConnector,onModelSettings}:{onDone:(completed:boolean)=>void;onProvider?:(id:AgentProviderId)=>void;onConnector?:(plugins:PluginSummary[],statuses:Record<AgentProviderId,AgentProviderStatus>)=>void;onModelSettings?:()=>void}){
 const {L}=useI18n();
 const management=useFullPiRuntimeManagement();
 const [step,setStep]=useState<'choose'|'scan'|'internal'>('choose');
 const [scan,setScan]=useState<AgentSetupDiscovery>();
 const [pending,setPending]=useState(false);
 const [error,setError]=useState('');
 const [modelState,setModelState]=useState<SetupModelState>('unknown');
 const generation=useRef(0),live=useRef(false),working=useRef(false),modelReadSeq=useRef(0);
 useEffect(()=>{live.current=true;return()=>{live.current=false;++generation.current;};},[]);
 const refreshModels=useCallback(async()=>{
  if(!live.current)return;
  const token=generation.current,request=++modelReadSeq.current;
  try{const directory=await window.vectrail.listProviders();if(live.current&&token===generation.current&&modelReadSeq.current===request)setModelState(setupModelState(directory));}
  catch{if(live.current&&token===generation.current&&modelReadSeq.current===request)setModelState('unknown');}
 },[]);
 useEffect(()=>{if(step==='internal'){void refreshModels();window.addEventListener('focus',refreshModels);return()=>window.removeEventListener('focus',refreshModels);}},[step,refreshModels]);
 const startScan=async()=>{
  if(working.current)return;working.current=true;const token=++generation.current;
  setStep('scan');setPending(true);setError('');setScan(undefined);
  try{const result=await window.vectrail.agentScanSetup();if(live.current&&token===generation.current)setScan(result);}
  catch{if(live.current&&token===generation.current)setError(L('未能完成本机检测。可以重试或选择完整内置引擎。','Local scan could not complete. Retry or select the full built-in engine.'));}
  finally{working.current=false;if(live.current&&token===generation.current)setPending(false);}
 };
 const selectExternal=async(id:AgentRuntimeId)=>{
  if(working.current||!scan?.candidates.some(c=>c.id===id&&c.usable))return;working.current=true;const token=++generation.current;
  setPending(true);setError('');
  try{
   // Explicit selection authorizes the connector. Existing host rechecks
   // actual readiness before the caller changes selected project director.
   const plugins=await window.vectrail.setPluginEnabled('agent-connector',true);
   const connector=await window.vectrail.agentGetConnectorState();
   if(!connector.enabled)throw Error('Connector not enabled');
   const statuses=await window.vectrail.agentDiscoverAll(false);
   if(!statuses[id]||!eligibleSetupRuntime(statuses[id]))throw Error('Runtime no longer usable');
   if(live.current&&token===generation.current){onConnector?.(plugins,statuses);onProvider?.(id);onDone(true);}
  }catch{if(live.current&&token===generation.current)setError(L('未能确认本机 Agent 已就绪；没有切换选定的模型。若连接器已启用，可在插件中心停用。','Local Agent not confirmed ready; selected model unchanged. If enabled, disable the connector in Plugin Center.'));}
  finally{working.current=false;if(live.current&&token===generation.current)setPending(false);}
 };
 const busy=pending||management.busy||!!management.status?.busy;
 const goto=(next:'choose'|'scan'|'internal')=>{if(busy)return;++generation.current;setError('');setStep(next);};
 const simple=(id:string,label:string,fn:()=>void,disabled=false)=><button type="button" data-testid={id} onClick={fn} disabled={disabled} className="rounded-xl px-3 py-2 text-[12px] flex gap-1.5 items-center vt-hover disabled:opacity-40" style={{border:'1px solid var(--stroke)',background:'var(--raised)',color:'var(--text)'}}>{label}</button>;
 const option=(id:string,title:string,caption:string,Icon:typeof MonitorCog,action:()=>void)=><button type="button" data-testid={id} onClick={action} disabled={busy} className="w-full rounded-2xl px-3 py-3 flex gap-3 text-left items-center vt-hover disabled:opacity-40" style={{border:'1px solid var(--stroke)',background:'var(--raised)'}}>
  <span className="w-10 h-10 rounded-xl grid place-items-center shrink-0" style={{background:'color-mix(in srgb,var(--accent) 12%,var(--panel))',color:'var(--accent)'}}><Icon size={21} strokeWidth={1.75}/></span><span className="flex-1"><span className="text-[13px] font-semibold block">{title}</span><span className="mt-1 text-[11px] block leading-relaxed" style={{color:'var(--text-dim)'}}>{caption}</span></span><ArrowRight size={15} style={{color:'var(--text-dim)'}}/>
 </button>;
 return <section data-testid="agent-setup-wizard" className="rounded-2xl p-4 space-y-3 text-[12px] text-left" style={{background:'var(--panel)',border:'1px solid var(--stroke)'}}>
  <header className="space-y-1"><div className="text-[10px] font-medium tracking-[.06em]" style={{color:'var(--accent)'}}>{L('开始使用 Vectrail','GET STARTED WITH VECTRAIL')}</div><h2 className="text-[17px] font-semibold">{step==='choose'?L('选择你的创作搭档','Choose your creative partner'):step==='scan'?L('连接本机 Agent','Connect an installed Agent'):L('配置完整内置 Agent','Set up the full built-in Agent')}</h2><p className="leading-relaxed" style={{color:'var(--text-dim)'}}>{L('按你的工作方式选择。可稍后更改，不会自动消耗模型额度。','Choose your workflow. You can change it later; no model quota is used automatically.')}</p></header>
  {step==='choose'&&<div className="grid gap-2.5">
   {option('agent-setup-external',L('本机外部 Agent','Installed external Agent'),L('检测本机已登录、实际支持剪辑的 Codex、Claude Code、Pi 等，选择后连接项目导演。','Scan Codex, Claude Code, Pi and other signed-in runtimes that actually support editing; choose one for your project director.'),MonitorCog,()=>void startScan())}
   {option('agent-setup-internal',L('完整内置 Agent','Full built-in Agent'),L('确认后自动下载、离线安装并校验官方 Pi SDK；再配置自己的模型 API。','With your approval, download, install offline and verify the official Pi SDK; then configure your model API.'),PackageOpen,()=>goto('internal'))}
   <p className="text-[11px] leading-relaxed px-1" style={{color:'var(--text-dim)'}}>{L('本机 Agent 用于项目导演；首页小 V 仍使用内置 Agent 和模型 API。完整内置引擎不附带模型额度。','Installed agents serve project directors. Home Little V still uses the built-in Agent and model API. Full does not include model quota.')}</p>
  </div>}
  {step==='scan'&&<div className="space-y-2.5">
   {pending&&<div role="status" className="rounded-xl px-3 py-3 flex items-center gap-2" style={{background:'var(--raised)',color:'var(--text-dim)'}}><Loader2 size={17} className="motion-safe:animate-spin"/>{L('正在检测或确认本机 Agent…','Checking local Agent availability…')}</div>}
   {!!scan&&<>
    <div className="flex items-center gap-1.5 text-[11px]" style={{color:'var(--text-dim)'}}><Check size={14}/>{L('已检测到','Detected')} {scan.candidates.filter(c=>c.installed).length} · {L('可直接连接','Ready')} {scan.candidates.filter(c=>c.usable).length}</div>
    {scan.candidates.filter(c=>c.usable).length===0&&<div className="rounded-xl p-3 text-[11px]" style={{background:'var(--raised)'}}>{L('未找到能够调用的本机 Agent。请先确认 Agent 已安装并登录，或返回选择完整内置引擎。','No callable local Agent found. Check installation and sign-in, or choose the full built-in engine.')}</div>}
    {scan.candidates.filter(c=>c.usable).map(c=><div key={c.id} className="rounded-xl px-3 py-2 flex items-center gap-2.5" style={{border:'1px solid var(--stroke)',background:'var(--raised)'}}><AgentBrandIcon id={c.id} size={24}/><div className="flex-1 min-w-0"><div className="font-medium text-[12px]">{AGENT_RUNTIMES.find(r=>r.id===c.id)?.label??c.id}</div><div className="text-[10px]" style={{color:'var(--text-dim)'}}>{L('可连接','Ready')}{c.recentVectrailSessions!==undefined&&' · '+L('近30日有效会话','30d Vectrail sessions')+' '+c.recentVectrailSessions}</div></div>{simple('agent-setup-pick-'+c.id,L('选择','Select'),()=>void selectExternal(c.id),busy)}</div>)}
    {scan.candidates.some(c=>!c.usable)&&<details className="rounded-lg px-2 py-1.5 text-[11px]" style={{color:'var(--text-dim)'}}><summary className="cursor-pointer">{L('其他未就绪的 Agent','Other runtimes not ready')} ({scan.candidates.filter(c=>!c.usable).length})</summary>{scan.candidates.filter(c=>!c.usable).map(c=><div key={c.id} className="flex items-center gap-2 py-1.5"><AgentBrandIcon id={c.id} size={16}/><span className="flex-1">{AGENT_RUNTIMES.find(r=>r.id===c.id)?.label??c.id}</span><span>{c.installed?L('已发现，未就绪','Detected, not ready'):L('未找到可用安装','No usable installation')}</span></div>)}</details>}
   </>}
   {error&&<div role="alert" className="rounded-lg p-2 flex gap-2 text-[11px]" style={{border:'1px solid var(--stroke)',color:'var(--text-dim)'}}><AlertCircle size={15}/>{error}</div>}
   <div className="flex flex-wrap gap-2">{simple('agent-setup-retry',L('重新检测','Rescan'),()=>void startScan(),busy)}{simple('agent-setup-to-full',L('配置完整内置 Agent','Set up full built-in Agent'),()=>goto('internal'),busy)}</div>
   <p className="text-[11px] leading-relaxed flex gap-1.5" style={{color:'var(--text-dim)'}}><Search size={12} className="shrink-0 mt-0.5"/>{L('只检测本机可调用状态；不读取外部聊天，不自动登录账户。选择后才启用连接器。','Checks callable local state only; no external chat access or automatic sign-in. The connector is enabled only after selection.')}</p>
  </div>}
  {step==='internal'&&<FullPiOnboarding management={management} modelState={modelState} refreshModels={()=>void refreshModels()} onConfigureModels={onModelSettings} onContinue={()=>{onProvider?.('cloud');onDone(true);}}/>}
  <footer className="flex flex-wrap items-center justify-between gap-2 pt-1" style={{borderTop:'1px solid var(--stroke)'}}>
   {step!=='choose'?<button type="button" data-testid="agent-setup-back" disabled={busy} onClick={()=>goto('choose')} className="flex gap-1 items-center px-2 py-1.5 text-[11px] vt-hover disabled:opacity-40"><ChevronLeft size={13}/>{L('返回','Back')}</button>:<span/>}
   <button type="button" data-testid="agent-setup-later" disabled={busy} onClick={()=>onDone(false)} className="px-2 py-1.5 text-[11px] vt-hover disabled:opacity-40" style={{color:'var(--text-dim)'}}>{L('稍后设置（保留当前选择）','Set up later (keep current selection)')}</button>
  </footer>
 </section>;
}
