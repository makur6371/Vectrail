import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import type { FullPiRuntimeStatus } from '../../shared/fullPiRuntimeTypes';

type RuntimeAction = () => Promise<FullPiRuntimeStatus>;

/** All surface state is read from the trusted runtime manager IPC. Never use
 * the ordinary plugin enable registry or a local preference to imply readiness. */
export function useFullPiRuntimeManagement() {
  const { L } = useI18n();
  const [status, setStatus] = useState<FullPiRuntimeStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const live = useRef(false);
  const sequence = useRef(0);
  const mutating = useRef(false);
  const reading = useRef(false);
  const refresh = useCallback(async () => {
    if (mutating.current || reading.current) return;
    reading.current=true;
    const request = ++sequence.current;
    try {
      const next = await window.vectrail.getFullPiRuntimeStatus();
      if (live.current && request === sequence.current) {
        setStatus(next); setError('');
      }
    } catch {
      if (live.current && request === sequence.current) {
        setStatus(undefined);
        setError(L('引擎状态不可用，未修改设置。', 'Runtime status unavailable; settings unchanged.'));
      }
    } finally {reading.current=false;}
  }, [L]);
  useEffect(() => {
    live.current = true;
    void refresh();
    const timer = setInterval(() => void refresh(), 1200);
    return () => { live.current = false; ++sequence.current; clearInterval(timer); };
  }, [refresh]);
  const call = async (fn: RuntimeAction) => {
    if (mutating.current) return;
    mutating.current = true; ++sequence.current;
    setBusy(true); setError('');
    try {
      const next = await fn();
      if (live.current) setStatus(next);
    } catch {
      // A rejected activation can leave a successfully installed verified
      // candidate intact. Inspect the authoritative state before calling it a failure.
      try {
        const latest = await window.vectrail.getFullPiRuntimeStatus();
        if (live.current) {
          setStatus(latest);
          if (latest.candidateAvailable && latest.selected === 'minimal' && latest.phase === 'ready') {
            setError('');
          } else if (!latest.message) {
            setError(L('未能执行所选操作；当前引擎选择如下。', 'The selected action was not applied; current runtime selection is shown below.'));
          }
        }
      } catch {
        if (live.current) {
          setStatus(undefined);
          setError(L('无法确认操作结果，请刷新引擎状态。', 'Operation result could not be confirmed; refresh runtime status.'));
        }
      }
    } finally {
      mutating.current = false;
      if (live.current) setBusy(false);
    }
  };
  return { status, busy, error, refresh, call };
}
export type FullPiRuntimeManagement = ReturnType<typeof useFullPiRuntimeManagement>;

export function fullPiRuntimeLabel(status?: FullPiRuntimeStatus): [string, string] {
  if (!status || status.selected === 'unknown') return ['状态待确认', 'Status unknown'];
  if (status.busy) return ['正在处理', 'In progress'];
  if (status.selected === 'full-sdk') {
    if (status.activeVersion!==status.sdkVersion || !status.activationAllowed || !status.platformVerified || status.runtimeIntegrityFailed) return ['已选完整版 · 不可确认可用', 'Full selected · not confirmed usable'];
    return ['完整版已启用', 'Full enabled'];
  }
  if (status.activeVersion || status.previousVersion || status.candidateAvailable) {
    return ['已安装记录 · 未启用', 'Installed record · inactive'];
  }
  if (!status.downloadAllowed) return ['平台暂不可安装', 'Install unavailable'];
  return ['尚未安装', 'Not installed'];
}

export function FullPiRuntimeSettings() {
  const management = useFullPiRuntimeManagement();
  return <FullPiRuntimePanel management={management}/>;
}

export function FullPiRuntimePanel({ management, inMarketplace = false }: { management: FullPiRuntimeManagement; inMarketplace?: boolean }) {
  const { L } = useI18n();
  const { status, busy, error, call, refresh } = management;
  const button = (id: string, label: string, enabled: boolean, fn: RuntimeAction) =>
    <button type="button" data-testid={id} disabled={busy || !enabled} onClick={() => void call(fn)}
      className="vt-hover rounded-lg px-3 py-1.5 text-[12px] disabled:opacity-40" style={{border:'1px solid var(--stroke)'}}>{label}</button>;
  const installed = !!(status?.activeVersion || status?.previousVersion || status?.candidateAvailable);
  const candidateNotActive = !!status?.candidateAvailable && (status.selected !== 'full-sdk' || status.canRemoveCandidate);
  return <section data-testid="full-pi-runtime-settings" className="rounded-xl p-3 space-y-3 text-[12px]" style={{border:'1px solid var(--stroke)'}}>
    <div className="flex items-start justify-between gap-2">
      <div>
        <div className="font-semibold text-[14px]">{inMarketplace ? L('引擎扩展管理','Engine extension management') : L('内置 Agent 引擎','Built-in Agent engine')}</div>
        <div style={{color:'var(--text-dim)'}}>{L('完整内置 Agent 独立按需安装，使用软件自己的 Agent，不调用本机其它 CLI。','The full built-in Agent installs on demand and does not call other installed CLIs.')}</div>
      </div>
      <button type="button" data-testid="full-pi-refresh" disabled={busy} onClick={() => void refresh()} className="vt-hover shrink-0 rounded-lg px-2 py-1" style={{border:'1px solid var(--stroke)'}}>{L('刷新状态','Refresh status')}</button>
    </div>
    {!status && !error && <div role="status">{L('正在获取引擎状态…','Checking runtime status…')}</div>}
    {status && <>
      <div className="rounded-lg p-2 space-y-1" style={{background:'var(--surface-2)'}}>
        <div data-testid="full-pi-selected">{L('当前选择：','Selected: ')}{status.selected==='full-sdk'?L('完整版','Full'):status.selected==='minimal'?L('完整内置引擎未启用','Full built-in engine inactive'):L('未能确认','Unknown')}</div>
        <div data-testid="full-pi-state">{L(...fullPiRuntimeLabel(status))}</div>
        <div style={{color:'var(--text-dim)'}}>{L('固定 SDK 版本','Pinned SDK version')} {status.sdkVersion} · {status.platform}/{status.arch}</div>
        {!installed && <div>{L('尚未安装','Not installed')}</div>}
        {status.activeVersion && <div>{L('活动版本记录','Active version record')} {status.activeVersion}</div>}
        {status.previousVersion && <div>{L('保留的回退版本','Retained rollback version')} {status.previousVersion}</div>}
        {candidateNotActive && <div data-testid="full-pi-candidate-ready">{L('本地候选已保留，启用时会重新校验。不必重复安装。若暂不能启用，请先完成或停止正在运行的 Agent 任务。','Local candidate retained; revalidated on activation. No reinstall needed. If Enable is unavailable, finish or stop active Agent tasks first.')}</div>}
        <div style={{color:'var(--text-dim)'}}>{L('首次官方下载约','First official download approx. ')}{(status.downloadBytes/1e6).toFixed(1)} MB · {L('安装后约','Installed approx. ')}{(status.installedBytes/1e6).toFixed(1)} MB · {L('建议可用磁盘至少','Recommended free disk ')}{Math.ceil(status.minimumFreeBytes/1e6)} MB</div>
      </div>
      {status.downloadAllowed && status.activationAllowed && <div role="status" style={{color:'var(--text-dim)'}}>{L('当前目标的官方本地安装已通过验收。安装可能需要数分钟，需明确确认。','Official local install is approved for this target. Installation can take several minutes and requires confirmation.')}</div>}
      {(!status.downloadAllowed || !status.activationAllowed || status.reason) && <div role="status" className="rounded-lg px-2 py-2" style={{border:'1px solid var(--stroke)',color:'var(--text-dim)'}}>{status.reason || L('当前平台或许可发布门禁尚未完成。','Platform or release gate is not yet complete.')}</div>}
      {status.busy && <div role="status" aria-live="polite" className="space-y-1">
        <div>{status.message}</div>
        {status.phase==='offline-install' && status.npmDiagnostic?.state==='running' && <div>{status.npmDiagnostic.stage==='ci'?L('正在离线展开依赖，可能持续数分钟。','Installing dependencies offline; this can take several minutes.'):L('正在校验离线缓存批次。','Verifying offline cache batch.')}</div>}
        {status.phase==='offline-install' && status.npmDiagnostic?.stage==='ci' && status.npmDiagnostic.state==='running' && <progress className="w-full"/>}
        {status.total>0 && !(status.phase==='offline-install' && status.npmDiagnostic?.stage==='ci') && <><progress className="w-full" max={status.total} value={Math.min(status.done,status.total)}/><div>{status.done} / {status.total}</div></>}
      </div>}
      {status.message && !status.busy && <div role="status">{status.message}</div>}
      <div className="flex flex-wrap gap-2">
        {candidateNotActive && button('full-pi-activate',L('启用已验证完整版','Enable validated full'),status.canActivate,window.vectrail.activateFullPiRuntime)}
        {status.selected!=='full-sdk' && !candidateNotActive && button('full-pi-download',L('下载并启用完整版','Download and enable full'),status.canDownload,window.vectrail.downloadFullPiRuntime)}
        {status.canInstallOffline && !installed && button('full-pi-offline',L('从离线包安装','Install offline'),status.canInstallOffline,window.vectrail.installFullPiRuntimeOffline)}
        {status.canCancel && button('full-pi-cancel',L('停止安装','Stop install'),status.canCancel,window.vectrail.cancelFullPiRuntimeInstall)}
        {(status.selected==='full-sdk'||status.canDeactivate) && button('full-pi-minimal',L('停用完整内置引擎','Deactivate full built-in engine'),status.canDeactivate,window.vectrail.useMinimalPiRuntime)}
        {status.previousVersion && button('full-pi-rollback',L('回退保留版本','Restore retained version'),status.canRollback,window.vectrail.rollbackFullPiRuntime)}
      </div>
      <details className="rounded-lg p-2" style={{border:'1px solid var(--stroke)'}}>
        <summary className="cursor-pointer">{L('维护与诊断','Maintenance & diagnostics')}</summary>
        <div className="space-y-2 pt-2">
          <div style={{color:'var(--text-dim)'}}>{L('状态刷新只读取安装记录和平台许可，不发起模型调用。安装与启用会校验官方文件；没有自动升级或在线健康探测。','Status refresh reads install records and platform policy, without inference. Installation and activation validate official files; no automatic update or online health probe.')}</div>
          {status.npmDiagnostic && <div data-testid="full-pi-npm-diagnostic">{status.npmDiagnostic.stage==='ci'?L('离线依赖','Offline dependencies'):L('缓存校验','Cache verification')} · {status.npmDiagnostic.state} · {Math.round(status.npmDiagnostic.elapsedMs/1000)}s{status.npmDiagnostic.batch!==undefined && ` · ${status.npmDiagnostic.batch}/${status.npmDiagnostic.batches ?? '?'}`}{status.npmDiagnostic.errorCode && ` · ${status.npmDiagnostic.errorCode}`}{status.npmDiagnostic.exitCode!==undefined && ` · Exit ${status.npmDiagnostic.exitCode}`}</div>}
          <div className="flex flex-wrap gap-2">
            {installed && button('full-pi-reinstall',L('重新下载并校验同版本','Redownload and validate same version'),status.canDownload,window.vectrail.downloadFullPiRuntime)}
            {installed && status.canInstallOffline && button('full-pi-offline',L('从离线包重新安装','Reinstall offline'),status.canInstallOffline,window.vectrail.installFullPiRuntimeOffline)}
            {status.canRemoveCandidate && button('full-pi-remove-candidate',L('移除未启用候选','Remove inactive candidate'),status.canRemoveCandidate,window.vectrail.removeFullPiRuntimeCandidate)}
          </div>
          <div style={{color:'var(--text-dim)'}}>{L('停用不会删除文件；目前仅可移除不属于活动或回退版本的候选。保留版本的彻底卸载暂未提供。','Disabling retains files. Only a candidate outside active and rollback versions can be removed. Full removal of retained versions is not available yet.')}</div>
        </div>
      </details>
      <div style={{color:'var(--text-dim)'}}>{L('下载仅在你确认后发生；不会读取其它 Agent 配置或扣模型额度。项目、素材与会话不会被引擎切换移除。','Download only after confirmation. No other agent configuration or model quota is used. Engine switching does not remove projects, media, or sessions.')}</div>
    </>}
    {error && <div role="alert" style={{color:'var(--text-dim)'}}>{error}</div>}
  </section>;
}

/** The Home plugin list distinguishes this on-demand managed extension from
 * registered bundled tools. Open goes straight to its marketplace detail. */
export function FullPiRuntimeHomeCard({ onOpen }: { onOpen: () => void }) {
  const { L } = useI18n();
  const { status } = useFullPiRuntimeManagement();
  return <article data-testid="home-full-pi-extension" className="p-3.5 rounded-xl space-y-2.5 flex flex-col justify-between" style={{background:'var(--raised)',border:'1px solid var(--stroke)'}}>
    <div className="space-y-1">
      <div className="text-[12.5px] font-semibold">{L('官方引擎扩展 · 完整版 Pi','Official engine extension · Full Pi')}</div>
      <div data-testid="home-full-pi-state" className="text-[10.5px]" style={{color:'var(--text-dim)'}}>{L(...fullPiRuntimeLabel(status))}</div>
      <div className="text-[11px] leading-snug" style={{color:'var(--text-dim)'}}>{L('完整内置 Agent 的独立运行时。','Standalone runtime for the full built-in Agent.')}</div>
    </div>
    <div className="flex justify-end"><button data-testid="home-full-pi-open" type="button" onClick={onOpen} className="px-2.5 py-1 rounded text-[10.5px] font-semibold" style={{background:'var(--accent)',color:'#FFF'}}>{L('管理引擎','Manage engine')}</button></div>
  </article>;
}
