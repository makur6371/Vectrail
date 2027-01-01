import { useState } from 'react';
import { AGENT_RUNTIMES } from '../../shared/agentRuntimes';
import { eligibleSetupRuntime, recommendSetup, type AgentSetupDiscovery } from '../../shared/agentOnboarding';
import type { AgentProviderId, AgentRuntimeId, AgentProviderStatus } from '../../shared/agentTypes';
import type { PluginSummary } from '../../shared/djiTypes';
import { useI18n } from '../i18n';
import { FullPiRuntimePanel, useFullPiRuntimeManagement } from './FullPiRuntimeSettings';

export function AgentSetupWizard({onDone,onProvider,onConnector,onModelSettings}:{onDone:(completed:boolean)=>void;onProvider?:(id:AgentProviderId)=>void;onConnector?:(plugins:PluginSummary[],statuses:Record<AgentProviderId,AgentProviderStatus>)=>void;onModelSettings?:()=>void}){
 const {L}=useI18n();
 const management=useFullPiRuntimeManagement();
 const [step,setStep]=useState<'choose'|'scan'|'internal'>('choose');
 const [scan,setScan]=useState<AgentSetupDiscovery>();
 const [automatic,setAutomatic]=useState(false);
 const [pending,setPending]=useState(false);
 const [error,setError]=useState('');
 const recommendation=scan && automatic?recommendSetup(scan,management.status):undefined;
 const startScan=async(auto:boolean)=>{
  if(pending)return;setAutomatic(auto);setStep('scan');setPending(true);setError('');setScan(undefined);
  try{
   const result=await window.vectrail.agentScanSetup();setScan(result);
   const latest=await window.vectrail.getFullPiRuntimeStatus();
   if(auto&&recommendSetup(result,latest).kind==='full'&&latest.canDownload&&!latest.candidateAvailable&&!latest.activeVersion&&!latest.previousVersion){
    // Automatic recommendation may open the existing explicit native install
    // confirmation. The manager still owns all gates, choice and activation.
    setStep('internal');await management.call(window.vectrail.downloadFullPiRuntime);
   }
  }catch{setError(L('未能完成本机检测。可以重试或手动选择内置引擎。','Local scan could not complete. Retry or choose the built-in engine.'));}
  finally{setPending(false);}
 };
 const selectExternal=async(id:AgentRuntimeId)=>{
  if(pending || !scan?.candidates.some(c=>c.id===id&&c.usable))return;
  setPending(true);setError('');
  try{
   // The explicit selection authorizes enabling the connector. Recheck the
   // actual enabled runtime before changing the user's selected director model.
   const plugins=await window.vectrail.setPluginEnabled('agent-connector',true);
   const connector=await window.vectrail.agentGetConnectorState();
   if(!connector.enabled)throw Error('Connector not enabled');
   const statuses=await window.vectrail.agentDiscoverAll(false);
   if(!statuses[id] || !eligibleSetupRuntime(statuses[id]))throw Error('Runtime no longer usable');
   onConnector?.(plugins,statuses);onProvider?.(id);onDone(true);
  }catch{setError(L('未能确认本机 Agent 已就绪；没有切换选定的模型。若连接器已启用，可在插件中心停用。','Local Agent not confirmed ready; selected model unchanged. If enabled, the connector can be disabled in Plugin Center.'));}
  finally{setPending(false);}
 };
 const button=(id:string,label:string,fn:()=>void,disabled=false)=><button type="button" data-testid={id} onClick={fn} disabled={disabled||pending} className="vt-hover rounded-lg px-3 py-2 text-[12px] disabled:opacity-40" style={{border:'1px solid var(--stroke)'}}>{label}</button>;
 return <section data-testid="agent-setup-wizard" className="rounded-xl p-4 space-y-3 text-[12px] text-left" style={{background:'var(--panel)',border:'1px solid var(--stroke)'}}>
  <header><h2 className="text-[15px] font-semibold">{L('选择你的 Agent 工作方式','Choose how your Agent works')}</h2><p style={{color:'var(--text-dim)'}}>{L('先选一种，也可以稍后在设置里更改。不添加密钥、不发起模型请求。','Choose one to start; you can change it in Settings. No key is added or model request sent.')}</p></header>
  {step==='choose'&&<div className="grid gap-2">
   {button('agent-setup-external',L('使用本机已有 Agent（Codex 等）','Use an installed Agent (Codex etc.)'),()=>void startScan(false))}
   {button('agent-setup-internal',L('下载并启用完整内置 Agent','Download and enable full built-in Agent'),()=>setStep('internal'))}
   {button('agent-setup-auto',L('不知道 / 帮我自动选择','Not sure / Help me choose'),()=>void startScan(true))}
   <div style={{color:'var(--text-dim)'}}>{L('本机 Agent 用于项目导演剪辑；首页小 V 仍使用内置 Agent＋模型 API。完整版也需要配置模型 API，不附带模型额度。','Installed agents serve project editing directors; Home Little V still uses the built-in Agent and model API. Full also needs a model API; no quota is included.')}</div>
  </div>}
  {step==='scan'&&<>
   <div style={{color:'var(--text-dim)'}}>{L('只检测可调用的本机运行时。近期使用仅依据 Vectrail 自己的有效会话记录；外部日常使用频率未知，不读取外部聊天。选择一个本机 Agent 后才启用连接器。','Checks local runtimes only. Recent use uses Vectrail’s own completed session records; outside usage is unknown and external chats are not read. Connector is enabled only after selecting an agent.')}</div>
   {pending&&<div role="status">{L('正在检测或确认本机 Agent…','Checking or confirming local Agent…')}</div>}
   {scan&&<>
    {recommendation&&<div role="status">{recommendation.kind==='external'?L('推荐已在 Vectrail 中多次使用且可用的本机 Agent。','Recommended: an available Agent used repeatedly in Vectrail.'):recommendation.kind==='full'?L('未发现近期常用且可用的本机 Agent，推荐安装完整版。','No frequently used available local Agent found; full runtime recommended.'):recommendation.kind==='choice'?L('有可用本机 Agent，但使用频率未知。可直接选它，或选择完整版。','Available local Agents found, but frequency is unknown. Choose one or Full.'):L('当前完整引擎门禁未开或状态待确认；可选择可用本机 Agent，或暂用轻量引擎。','Full runtime is gated or unconfirmed; choose an available local Agent or continue with Lightweight.')}</div>}
    <div className="space-y-1">{scan.candidates.map(c=><div key={c.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1" style={{background:'var(--field)'}}><span>{AGENT_RUNTIMES.find(r=>r.id===c.id)?.label??c.id} · {c.usable?L('可用','Ready'):c.installed?L('已发现，未就绪','Detected, not ready'):L('未检测到可用安装','No usable installation detected')}{c.recentVectrailSessions!==undefined&&` · ${L('近30日有效会话','30d sessions')} ${c.recentVectrailSessions}`}</span>{c.usable&&button('agent-setup-pick-'+c.id,L('选择','Select'),()=>void selectExternal(c.id))}</div>)}</div>
    {button('agent-setup-to-full',L('查看完整内置 Agent','View full built-in Agent'),()=>setStep('internal'))}
   </>}
   {error&&button('agent-setup-retry',L('重新检测','Retry scan'),()=>void startScan(automatic))}
  </>}
  {step==='internal'&&<>
   <FullPiRuntimePanel management={management}/>
   <p style={{color:'var(--text-dim)'}}>{L('完整版安装与切换由同一安全管理器执行，须确认。安装完成后还需选择模型提供商；不会自动切换为本机 Agent。','Install and activation use the same secure manager and require confirmation. Choose a model provider afterward; no automatic switch to an external Agent.')}</p>
   {onModelSettings&&button('agent-setup-models',L('配置模型 API','Configure model API'),onModelSettings)}
   {management.status?.selected==='full-sdk'&&management.status.activationAllowed&&!!management.status.activeVersion&&button('agent-setup-full-done',L('继续使用完整内置 Agent','Continue with Full built-in Agent'),()=>{onProvider?.('cloud');onDone(true);})}
  </>}
  {error&&<div role="alert">{error}</div>}
  <footer className="flex flex-wrap items-center justify-end gap-2">
   {step!=='choose'&&button('agent-setup-back',L('返回选择','Back'),()=>{setStep('choose');setError('');})}
   {button('agent-setup-later',L('稍后设置（保留当前选择）','Later (keep current selection)'),()=>onDone(false),!!management.status?.busy || management.busy)}
  </footer>
 </section>;
}
