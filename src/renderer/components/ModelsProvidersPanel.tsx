import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Loader2, PlugZap, RefreshCw, XCircle } from 'lucide-react';
import type { AgentProviderId, AgentProviderStatus } from '../../shared/agentTypes';
import { AGENT_RUNTIMES } from '../../shared/agentRuntimes';
import type { CloudAiConfig } from '../../shared/types';
import type { AgentModelCatalog, AgentModelTestResult } from '../../main/magic/agentConnector';
import { useI18n } from '../i18n';

const EFFORTS = ['', 'low', 'medium', 'high', 'xhigh', 'max'];

function readStore(key: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(key) || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}
function writeStore(key: string, value: Record<string, string>): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}

function RuntimeBadge({ id, size = 26 }: { id: string; size?: number }) {
  const desc = AGENT_RUNTIMES.find((r) => r.id === id);
  const label = desc?.label ?? id;
  const color = desc?.color ?? 'var(--text-dim)';
  return (
    <div
      className="rounded-lg flex items-center justify-center font-bold shrink-0"
      style={{ width: size, height: size, background: `${color}22`, color, border: `1px solid ${color}55`, fontSize: size * 0.42 }}
      title={label}
    >
      {label.slice(0, 2).toUpperCase()}
    </div>
  );
}

interface Props {
  onOpenPluginCenter?: () => void;
  onUseModel?: (provider: AgentProviderId, model: string, effort: string) => void;
}

export const ModelsProvidersPanel: React.FC<Props> = ({ onOpenPluginCenter, onUseModel }) => {
  const { L } = useI18n();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [statuses, setStatuses] = useState<Record<string, AgentProviderStatus>>({});
  const [catalog, setCatalog] = useState<AgentModelCatalog | null>(null);
  const [loading, setLoading] = useState(false);
  const [subTab, setSubTab] = useState<'cli' | 'api'>('cli');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [models, setModels] = useState<Record<string, string>>(() => readStore('vectrail.agentModel.byProvider'));
  const [efforts, setEfforts] = useState<Record<string, string>>(() => readStore('vectrail.agentEffort.byProvider'));
  const [tests, setTests] = useState<Record<string, { busy: boolean; res?: AgentModelTestResult }>>({});

  const [cloudAi, setCloudAi] = useState<CloudAiConfig | null>(null);
  // Saving is only allowed once the real configuration has been loaded, so a
  // slow load cannot be overwritten by a default-valued snapshot.
  const [cloudLoaded, setCloudLoaded] = useState(false);
  const [cloudStatus, setCloudStatus] = useState('');
  const [cloudBusy, setCloudBusy] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    try {
      const state = await window.vectrail.agentGetConnectorState();
      setEnabled(state.enabled);
      if (state.enabled) {
        const [all, cat] = await Promise.all([
          window.vectrail.agentDiscoverAll(true),
          window.vectrail.agentGetModelCatalog().catch(() => null),
        ]);
        setStatuses(all as Record<string, AgentProviderStatus>);
        setCatalog(cat);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
    void window.vectrail
      .getCloudAiConfig()
      .then((cfg) => {
        setCloudAi(cfg);
        setCloudLoaded(true);
      })
      .catch(() => undefined);
  }, []);

  const setModel = (provider: AgentProviderId, value: string) => {
    setModels((prev) => {
      const next = { ...prev, [provider]: value };
      writeStore('vectrail.agentModel.byProvider', next);
      return next;
    });
  };
  const setEffort = (provider: AgentProviderId, value: string) => {
    setEfforts((prev) => {
      const next = { ...prev, [provider]: value };
      writeStore('vectrail.agentEffort.byProvider', next);
      return next;
    });
  };

  const runTest = async (provider: AgentProviderId) => {
    setTests((t) => ({ ...t, [provider]: { busy: true, res: t[provider]?.res } }));
    try {
      const res = await window.vectrail.agentTestModel(provider, models[provider] || undefined, efforts[provider] || undefined);
      setTests((t) => ({ ...t, [provider]: { busy: false, res } }));
    } catch (err) {
      setTests((t) => ({
        ...t,
        [provider]: { busy: false, res: { ok: false, mode: 'availability', provider, detail: err instanceof Error ? err.message : String(err) } },
      }));
    }
  };

  const saveCloud = async () => {
    if (!cloudAi || !cloudLoaded) return;
    setCloudBusy(true);
    try {
      // Save only the fields this panel owns. A whole-object save would write
      // a stale snapshot of the ASR fields and silently undo a change made in
      // the Audio & Subtitles page.
      const saved = await window.vectrail.saveCloudAiConfig({
        baseUrl: cloudAi.baseUrl,
        apiKey: cloudAi.apiKey,
        model: cloudAi.model,
      });
      setCloudAi(saved);
      setCloudStatus(L('已保存', 'Saved'));
    } finally {
      setCloudBusy(false);
    }
  };
  const testCloud = async () => {
    if (!cloudAi || !cloudLoaded) return;
    setCloudBusy(true);
    try {
      const saved = await window.vectrail.saveCloudAiConfig({
        baseUrl: cloudAi.baseUrl,
        apiKey: cloudAi.apiKey,
        model: cloudAi.model,
      });
      setCloudAi(saved);
      const res = await window.vectrail.testCloudAiConnection(saved);
      setCloudStatus(res.ok ? `✓ ${res.message}` : `✗ ${res.message}`);
    } catch (err) {
      setCloudStatus(`✗ ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setCloudBusy(false);
    }
  };

  const runtimeMetas = useMemo(() => AGENT_RUNTIMES.map((r) => ({ id: r.id, label: r.label, color: r.color })), []);
  const installed = runtimeMetas.filter((r) => statuses[r.id]?.installed);
  const missing = runtimeMetas.filter((r) => !statuses[r.id]?.installed);

  return (
    <div className="space-y-3" data-testid="models-providers-panel">
      <div className="flex items-center gap-1">
        {(['cli', 'api'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setSubTab(t)}
            data-testid={`models-tab-${t}`}
            className="px-2.5 py-1 rounded text-[11px] font-medium"
            style={{
              background: subTab === t ? 'var(--raised)' : 'transparent',
              color: subTab === t ? 'var(--text)' : 'var(--text-dim)',
              border: subTab === t ? '1px solid var(--stroke)' : '1px solid transparent',
            }}
          >
            {t === 'cli' ? L('本机 CLI', 'Local CLI') : L('API 提供商', 'API Providers')}
          </button>
        ))}
        <button
          onClick={() => void loadAll()}
          disabled={loading}
          className="ml-auto vt-hover p-1 rounded disabled:opacity-40"
          style={{ color: 'var(--text-dim)' }}
          title={L('重新扫描本机 CLI 与模型', 'Rescan local CLIs & models')}
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {subTab === 'cli' ? (
        enabled === false ? (
          <div className="p-3 rounded-xl space-y-2" style={{ background: 'var(--sheet-field)', border: '1px dashed var(--stroke)' }}>
            <div className="text-[12px] font-semibold" style={{ color: 'var(--text)' }}>
              {L('启用「Agent 连接器」以扫描本机 CLI', 'Enable the “Agent Connector” to scan local CLIs')}
            </div>
            <div className="text-[10.5px]" style={{ color: 'var(--text-dim)' }}>
              {L(
                '启用后这里会实际扫描本机已安装的 Codex / Claude / OpenCode / Pi / Antigravity 等，并列出真实模型、状态与测试。',
                'Once enabled, this scans your installed Codex / Claude / OpenCode / Pi / Antigravity etc., with real models, status and tests.'
              )}
            </div>
            {onOpenPluginCenter && (
              <button
                onClick={onOpenPluginCenter}
                data-testid="models-enable-connector"
                className="px-3 py-1.5 rounded-lg text-[11px] font-semibold"
                style={{ background: 'var(--accent)', color: '#FFFFFF' }}
              >
                {L('打开插件中心启用', 'Open Plugin Center')}
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {installed.length === 0 && !loading && (
              <div className="text-[11px] px-1" style={{ color: 'var(--text-dim)' }}>
                {L('未检测到已安装的 CLI。', 'No installed CLIs detected.')}
              </div>
            )}
            {installed.map((r) => {
              const st = statuses[r.id];
              const isOpen = expanded[r.id] ?? false;
              const sel = models[r.id] ?? '';
              const eff = efforts[r.id] ?? '';
              const test = tests[r.id];
              const meta = st?.models.find((m) => m.id === sel);
              const effortOptions = meta?.supportedEfforts?.length ? meta.supportedEfforts : EFFORTS.filter((e) => e);
              return (
                <div key={r.id} className="rounded-xl overflow-hidden" style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)' }}>
                  <button
                    onClick={() => setExpanded((e) => ({ ...e, [r.id]: !isOpen }))}
                    className="w-full flex items-center gap-2 px-2.5 py-2 text-left"
                    data-testid={`cli-card-${r.id}`}
                  >
                    <RuntimeBadge id={r.id} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[12px] font-semibold" style={{ color: 'var(--text)' }}>{r.label}</span>
                        {st?.version && <span className="px-1 rounded text-[9.5px] mono-num" style={{ background: 'var(--button)', color: 'var(--text-dim)' }}>v{st.version}</span>}
                        <span className="px-1 rounded text-[9.5px]" style={{ background: 'var(--button)', color: 'var(--text-dim)' }}>
                          {st?.turnSupported===false ? L('仅发现','Discovery only') : st?.invocable===false ? L('无法调用','Not invocable') : st?.availability==='available' ? L('已检测 · 未实测','Detected · not live-tested') : L('已安装 · 待验证','Installed · unverified')}
                        </span>
                      </div>
                      <div className="text-[10px] truncate" style={{ color: 'var(--text-faint)' }}>
                        {st?.authSummary || '-'}{st?.currentModel ? ` · ${L('默认', 'default')} ${st.currentModel}` : ''}{sel ? ` · ${L('选择', 'pick')} ${sel}` : ''}
                      </div>
                    </div>
                    {isOpen ? <ChevronDown size={14} style={{ color: 'var(--text-dim)' }} /> : <ChevronRight size={14} style={{ color: 'var(--text-dim)' }} />}
                  </button>
                  {isOpen && (
                    <div className="px-2.5 pb-2.5 space-y-2" style={{ borderTop: '1px solid var(--stroke)' }}>
                      <div className="grid grid-cols-2 gap-2 pt-2 text-[10px]" style={{ color: 'var(--text-dim)' }}>
                        <div>{L('登录', 'Login')}: {st?.authSummary || '-'}</div>
                        <div className="truncate">{L('路径', 'Path')}: {st?.binaryPath || '-'}</div>
                      </div>
                      <div className="text-[10px] font-semibold" style={{ color: 'var(--text-dim)' }}>{L('内置/默认模型', 'Built-in / default models')}</div>
                      <div className="flex flex-wrap gap-1">
                        <button onClick={() => setModel(r.id, '')} className="px-1.5 py-0.5 rounded text-[10px]"
                          style={{ background: sel === '' ? 'var(--accent)' : 'var(--button)', color: sel === '' ? '#FFF' : 'var(--text)' }}>
                          {L('CLI 默认', 'CLI default')}{st?.currentModel ? ` (${st.currentModel})` : ''}
                        </button>
                        {(st?.models ?? []).filter((m) => m.id).map((m) => (
                          <button key={m.id} onClick={() => setModel(r.id, m.id)} title={m.description || m.displayName}
                            className="px-1.5 py-0.5 rounded text-[10px] mono-num truncate max-w-[180px]"
                            style={{ background: sel === m.id ? 'var(--accent)' : 'var(--button)', color: sel === m.id ? '#FFF' : 'var(--text)' }}>
                            {m.displayName}
                          </button>
                        ))}
                      </div>
                      <label className="block text-[10px]">
                        <span style={{ color: 'var(--text-dim)' }}>{L('自定义模型 ID（如 codebuddy/hy4.1-flash）', 'Custom model ID (e.g. codebuddy/hy4.1-flash)')}</span>
                        <input
                          value={sel}
                          onChange={(e) => setModel(r.id, e.target.value)}
                          placeholder={L('provider/model 或别名', 'provider/model or alias')}
                          data-testid={`cli-custom-model-${r.id}`}
                          className="mono-num mt-1 w-full px-2 py-1 rounded outline-none text-[11px]"
                          style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                        />
                      </label>
                      <div className="flex items-center gap-2">
                        <label className="text-[10px] flex items-center gap-1">
                          <span style={{ color: 'var(--text-dim)' }}>{L('推理强度', 'Effort')}</span>
                          <select value={eff} onChange={(e) => setEffort(r.id, e.target.value)} data-testid={`cli-effort-${r.id}`}
                            className="px-1.5 py-1 rounded text-[10.5px] outline-none"
                            style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }}>
                            <option value="">{L('默认', 'Default')}</option>
                            {effortOptions.map((e) => <option key={e} value={e}>{e}</option>)}
                          </select>
                        </label>
                        <button onClick={() => void runTest(r.id)} disabled={test?.busy} data-testid={`cli-test-${r.id}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px] font-semibold disabled:opacity-50"
                          style={{ background: 'var(--button)', color: 'var(--text)' }}>
                          {test?.busy ? <Loader2 size={11} className="animate-spin" /> : <PlugZap size={11} />}
                          {L('测试', 'Test')}
                        </button>
                        {onUseModel && st?.turnSupported!==false && st?.invocable!==false && (
                          <button onClick={() => onUseModel(r.id, sel, eff)} data-testid={`cli-use-${r.id}`}
                            className="ml-auto px-2 py-1 rounded text-[10.5px] font-semibold"
                            style={{ background: 'var(--accent)', color: '#FFF' }}>
                            {L('用于对话', 'Use for chat')}
                          </button>
                        )}
                      </div>
                      {test?.res && (
                        <div className="flex items-start gap-1.5 px-2 py-1.5 rounded text-[10px]"
                          data-testid={`cli-test-result-${r.id}`}
                          style={{ background: test.res.ok ? (test.res.mode==='live'?'rgba(48,209,88,0.12)':'var(--field)') : 'rgba(255,69,58,0.12)', color: test.res.ok ? (test.res.mode==='live'?'#30D158':'var(--text-dim)') : '#FF6961' }}>
                          {test.res.ok ? <CheckCircle2 size={12} className="shrink-0 mt-0.5" /> : <XCircle size={12} className="shrink-0 mt-0.5" />}
                          <span>[{test.res.mode}] {test.res.detail}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {missing.length > 0 && (
              <div className="pt-1">
                <div className="text-[9.5px] uppercase tracking-wider px-1 mb-1" style={{ color: 'var(--text-faint)' }}>{L('未安装（仅候选，不可调用）', 'Not installed (candidates only)')}</div>
                <div className="flex flex-wrap gap-1.5">
                  {missing.map((r) => {
                    const st = statuses[r.id];
                    return (
                      <span key={r.id} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px]" style={{ background: 'var(--sheet-field)', border: '1px solid var(--stroke)', color: 'var(--text-faint)' }} title={st?.installHint || ''}>
                        <RuntimeBadge id={r.id} size={14} /> {r.label}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )
      ) : (
        <div className="space-y-3">
          <div className="text-[10.5px] leading-relaxed px-1" style={{ color: 'var(--text-dim)' }}>
            {L(
              'API 提供商 = 云端 / 第三方接口；与上方“本机 CLI”区分。这里复用已有 Cloud AI（OpenAI 兼容）配置，密钥不会上传或泄露。',
              'API Providers = cloud / third-party endpoints, distinct from local CLIs above. Reuses your existing Cloud AI (OpenAI-compatible) config; keys are never uploaded or leaked.'
            )}
          </div>
          {cloudAi && (
            <div className="p-2.5 rounded space-y-2" style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)' }}>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <label>
                  {L('接口地址', 'Base URL')}
                  <input value={cloudAi.baseUrl} onChange={(e) => setCloudAi({ ...cloudAi, baseUrl: e.target.value })}
                    className="mono-num mt-1 w-full px-2 py-1 rounded outline-none" style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }} />
                </label>
                <label>
                  {L('模型', 'Model')}
                  <input value={cloudAi.model} onChange={(e) => setCloudAi({ ...cloudAi, model: e.target.value })}
                    className="mono-num mt-1 w-full px-2 py-1 rounded outline-none" style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }} />
                </label>
              </div>
              <label className="block text-[11px]">
                {L('API 密钥', 'API Key')}
                <input type="password" value={cloudAi.apiKey} onChange={(e) => setCloudAi({ ...cloudAi, apiKey: e.target.value })}
                  placeholder="sk-..." className="mono-num mt-1 w-full px-2 py-1 rounded outline-none" style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }} />
              </label>
              <div className="flex items-center gap-2">
                <button onClick={() => void saveCloud()} disabled={cloudBusy || !cloudLoaded} data-testid="api-cloud-save" className="px-2 py-1 rounded text-[10.5px] font-semibold" style={{ background: 'var(--button)', color: 'var(--text)' }}>{L('保存', 'Save')}</button>
                <button onClick={() => void testCloud()} disabled={cloudBusy || !cloudLoaded} data-testid="api-cloud-test" className="px-2 py-1 rounded text-[10.5px] font-semibold" style={{ background: 'var(--button)', color: 'var(--text)' }}>{L('测试连接', 'Test')}</button>
                {cloudStatus && <span className="text-[10px]" style={{ color: 'var(--text-dim)' }}>{cloudStatus}</span>}
              </div>
            </div>
          )}
          <div>
            <div className="text-[10px] font-semibold mb-1" style={{ color: 'var(--text-dim)' }}>{L('已连接供应商 / 第三方模型（经 Magpie 网关，只读）', 'Connected providers / third-party models (via Magpie, read-only)')}</div>
            {catalog?.entries?.length ? (
              <div className="space-y-1">
                {catalog.entries.slice(0, 16).map((e, i) => (
                  <div key={`${e.modelId}-${i}`} className="flex items-center gap-2 px-2 py-1 rounded text-[10.5px]" style={{ background: 'var(--sheet-field)', border: '1px solid var(--stroke)' }}>
                    <span className="mono-num truncate flex-1" style={{ color: 'var(--text)' }}>{e.modelId}</span>
                    <span className="truncate" style={{ color: 'var(--text-faint)' }}>{e.agent}</span>
                    {e.free && <span className="px-1 rounded text-[9px]" style={{ background: 'rgba(48,209,88,0.14)', color: '#30D158' }}>{L('免费', 'free')}</span>}
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[10.5px] px-1" style={{ color: 'var(--text-faint)' }}>{catalog?.error || L('暂无第三方模型目录。', 'No third-party model catalog.')}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
