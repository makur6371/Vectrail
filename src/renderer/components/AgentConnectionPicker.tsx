import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, RefreshCw } from 'lucide-react';
import type { AgentProviderId, AgentProviderStatus } from '../../shared/agentTypes';
import { decodeProviderModelOptionId } from '../../shared/providerProfiles';
import { allProviderMeta } from '../../shared/agentRuntimes';
import { useI18n } from '../i18n';
import { AgentBrandIcon, ModelBrandIcon } from './AgentBrandIcon';

type Props = {
  provider: AgentProviderId; providerStatuses: Partial<Record<AgentProviderId, AgentProviderStatus>>;
  selectedModel: string; selectedEffort: string; connectorEnabled: boolean;
  onChangeProvider: (id: AgentProviderId) => void; onChangeModel: (id: string) => void; onChangeEffort: (value: string) => void;
  onOpenSettings: () => void; onOpenPluginCenter?: () => void;
  onRefreshProvider?: (id: AgentProviderId) => void; disabled?: boolean; collapsed?: boolean; home?: boolean;
};
function modelName(id: string, fallback: string) {
  try { return decodeProviderModelOptionId(id)?.model ?? fallback; } catch { return fallback; }
}
export function agentSelectionReady(provider: AgentProviderId, statuses: Props['providerStatuses'], model: string, connectorEnabled: boolean) {
  if (provider === 'local' || provider === 'cloud' || !connectorEnabled) return false;
  const status = statuses[provider];
  const proof=(status as (AgentProviderStatus&{readiness?:{modelExecutionVerified?:boolean;mcpVerified?:boolean;authVerified?:boolean}})|undefined)?.readiness;
  return proof?.modelExecutionVerified===true&&proof?.mcpVerified===true&&proof?.authVerified===true&&!!status && status.discoveryStatus === 'ready' && status.loggedIn && status.turnSupported === true
    && status.availability === 'available' && status.verifiedModelIds?.includes(model||status.currentModel||'')===true && status.models.some(m => m.id === (model || status.currentModel));
}
export function AgentConnectionPicker({provider, providerStatuses, selectedModel, selectedEffort, connectorEnabled, onChangeProvider, onChangeModel, onChangeEffort, onOpenSettings, onOpenPluginCenter, onRefreshProvider, disabled, collapsed, home}: Props) {
  const { L } = useI18n();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'cloud'|'external'>('external');
  const [agyDetails, setAgyDetails] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (collapsed || disabled) setOpen(false); }, [collapsed, disabled]);
  useEffect(() => {
    if (open && mode === 'external' && agyDetails) {
      ref.current?.querySelector('[data-testid=agy-discovery-details]')?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
  }, [open,mode,agyDetails,providerStatuses.antigravity?.checkedAt]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', key);
    return () => {document.removeEventListener('mousedown', close); document.removeEventListener('keydown', key);};
  }, [open]);
  const status = providerStatuses[provider];
  const model = status?.models.find(m => m.id === (selectedModel || status.currentModel));
  const builtIn = provider === 'cloud' || provider === 'local';
  const ready = agentSelectionReady(provider, providerStatuses, selectedModel, connectorEnabled);
  const label = builtIn ? (model ? modelName(model.id, model.displayName) : L('历史 Agent（只读）','Retired Agent (read-only)')) : allProviderMeta().find(p => p.id === provider)?.label ?? provider;
  const cloudModels = providerStatuses.cloud?.models ?? [];
  const groups = [...new Set(cloudModels.map(m => m.group || 'API'))];
  const selectNative = (id: string) => { if (provider !== 'cloud') onChangeProvider('cloud'); onChangeModel(id); setOpen(false); };
  const efforts = model?.supportedEfforts ?? [];
  const options = ['low','medium','high','xhigh','max','ultra'].filter(e => efforts.includes(e));
  const effortOptions = [...options, ...efforts.filter(e => !options.includes(e))];
  const selectedExternal = !builtIn && mode === 'external';
  const row = 'vt-hover w-full min-w-0 rounded-md flex items-center gap-2 px-2 py-2 text-left text-[12px]';
  return <div ref={ref} className="relative flex items-center min-w-0 flex-1" data-testid="agent-connection-picker">
    <button type="button" disabled={disabled} aria-expanded={open} data-testid="btn-agent-model-config"
      onClick={() => {if (!open) setMode('external'); setOpen(v => !v);}}
      className="vt-hover flex items-center gap-1 px-1 py-1 rounded-md min-w-0 flex-1 text-[11px]" style={{ color:'var(--text)' }} title={model?.displayName ?? label}>
      {builtIn && model ? <ModelBrandIcon modelId={model.id} displayName={model.displayName} group={model.group} size={18}/> : <AgentBrandIcon id={builtIn?'cloud':provider} size={18}/>}
      <span className="truncate">{ready ? label : builtIn ? L('选择模型','Choose model') : label}</span><ChevronDown size={11} className="shrink-0 opacity-65"/>
    </button>
    {ready && effortOptions.length>0 && <select value={selectedEffort} onChange={e=>onChangeEffort(e.target.value)} disabled={disabled}
      data-testid="agent-effort-select" aria-label={L('思考深度','Reasoning effort')} title={L('思考深度','Reasoning effort')}
      className="bg-transparent text-[10px] max-w-[65px] min-w-0 outline-none shrink-0" style={{color:'var(--text-dim)'}}>
      <option value="">{L('自动','Auto')}</option>{effortOptions.map(e=><option key={e} value={e}>{e}</option>)}</select>}
    {open && <div className={`absolute z-50 rounded-xl shadow-2xl p-2 flex flex-col gap-1 w-[230px] max-h-[min(380px,55vh)] overflow-y-auto ${home?'top-full mt-2 left-0':'bottom-full mb-2 left-0'}`}
      data-testid="agent-model-select" style={{background:'var(--sheet)',border:'1px solid var(--stroke)',color:'var(--text)'}}>
      <div role="tablist" aria-label={L('Agent 运行方式','Agent mode')} className="grid grid-cols-2 gap-1 rounded-lg p-1" style={{background:'var(--raised)'}}>
        {(['external'] as const).map(v=><button key={v} role="tab" aria-selected={mode===v} onClick={()=>setMode(v)} className="rounded-md px-2 py-1.5 text-[11px] font-semibold"
          style={{background:mode===v?'var(--panel)':'transparent',color:mode===v?'var(--text)':'var(--text-dim)'}}>{L('本机 Agent','Local Agent')}</button>)}
      </div>
      {mode==='cloud'? <>
        <div className="flex items-center justify-between px-2 pt-2 text-[10px]" style={{color:'var(--text-dim)'}}>{L('供应商 / 模型','Provider / model')}<button onClick={()=>{setOpen(false);onOpenSettings();}} className="vt-hover rounded px-1.5 py-1" style={{color:'var(--accent)'}}>{L('管理','Manage')}</button></div>
        {groups.length ? groups.map(group=><section key={group} className="min-w-0">
          <div className="px-2 py-1 text-[10px] truncate font-medium" title={group} style={{color:'var(--text-dim)'}}>{group}</div>
          {cloudModels.filter(m=>(m.group||'API')===group).map(m=><button type="button" key={m.id} className={row} data-model-option={m.id} onClick={()=>selectNative(m.id)}><ModelBrandIcon modelId={m.id} displayName={m.displayName} group={m.group} size={20}/><span className="truncate flex-1" title={m.displayName}>{modelName(m.id, m.displayName)}</span>{provider==='cloud' && model?.id===m.id && <Check size={14}/>}</button>)}
        </section>): <div className="px-2 py-4 text-[11px] leading-relaxed" style={{color:'var(--text-dim)'}}>{L('尚未配置可用的模型。请在设置中添加 API 供应商和模型。','No configured models. Add an API account and model in Settings.')}</div>}
      </>: !connectorEnabled ? <div className="px-2 py-3 text-[11px] space-y-2" data-testid="agent-connector-disabled-banner">
        <p style={{color:'var(--text-dim)'}}>{L('启用连接器后可选择本机安装的 Agent。','Enable the connector to select installed agents.')}</p>
        {onOpenPluginCenter&&<button data-testid="btn-enable-agent-connector" onClick={()=>{setOpen(false);onOpenPluginCenter();}} className="vt-hover rounded px-2 py-1.5" style={{color:'var(--accent)'}}>{L('打开插件中心','Open plugin center')}</button>}
      </div>: <>
        <div className="px-2 pt-2 text-[10px]" style={{color:'var(--text-dim)'}}>{L('已检测到的运行环境','Detected runtimes')}</div>
        {allProviderMeta().filter(p=>p.id!=='cloud'&&p.id!=='local').map(p=>{
          const s=providerStatuses[p.id]; const usable=agentSelectionReady(p.id,providerStatuses,'',connectorEnabled);
          const hint=usable?L('可用','Ready'):s?.installed?(s.turnSupported===false?L('仅发现','Discovery only'):L('未就绪','Not ready')):s?L('未安装','Not installed'):L('未检测','Not checked');
          const agyPreview = p.id === 'antigravity' && !usable && s?.installed !== false;
          const showAgy = agyPreview && agyDetails;
          return <div key={p.id}>
          <div className="flex items-center">
            <button type="button" className={row+' disabled:opacity-60'} disabled={!usable&&!agyPreview} data-runtime-option={p.id} aria-expanded={agyPreview?showAgy:undefined} onClick={()=>{
              if (agyPreview) {setAgyDetails(v=>!v); if (!showAgy&&!s?.authKnown&&!s?.models.length) onRefreshProvider?.(p.id); return;}
              onOpenSettings();setOpen(false);
            }}>
              <AgentBrandIcon id={p.id} size={18}/><span className="truncate flex-1">{p.label}</span><span className="text-[10px] shrink-0" style={{color:usable?'var(--text)':'var(--text-dim)'}}>{hint}{agyPreview&&s?.models.length?' · '+s.models.length:''}</span>{provider===p.id&&<Check size={12}/>}
            </button>{onRefreshProvider&&<button className="vt-hover p-1 shrink-0 rounded" title={L('重新检测','Check again')} onClick={()=>{if (p.id==='antigravity') setAgyDetails(true);onRefreshProvider(p.id);}}><RefreshCw size={11}/></button>}
          </div>
          {showAgy&&<section className="px-2 pb-2 text-[11px] space-y-1" data-testid="agy-discovery-details" style={{color:'var(--text-dim)'}}>
            <p>{L('模型目录仅供查看，当前版本尚不可用 Antigravity 剪辑。','Model directory only; Antigravity editing is not yet available in this build.')}</p>
            {s?.authSummary&&<p>{s.authSummary}</p>}
            {s?.discoveryError&&<p role="status">{s.discoveryError}</p>}
            {s?.models.map(m=><div key={m.id} className="flex gap-1 items-center text-[12px]" title={m.id} style={{color:'var(--text)'}}><ModelBrandIcon modelId={m.id} displayName={m.displayName} group={m.group} size={20}/><span>{m.displayName}</span></div>)}
          </section>}
          </div>;
        })}
        {selectedExternal && status?.models.length ? <section className="border-t pt-1" style={{borderColor:'var(--stroke)'}}>{status.models.map(m=><button key={m.id} className={row} onClick={()=>{onOpenSettings();setOpen(false);}}><ModelBrandIcon modelId={m.id} displayName={m.displayName} group={m.group} size={20}/><span className="truncate flex-1">{m.displayName}</span>{model?.id===m.id&&<Check size={12}/>}</button>)}</section>:null}
      </>}
    </div>}
  </div>;
}
