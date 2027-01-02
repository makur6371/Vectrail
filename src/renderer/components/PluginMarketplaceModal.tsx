import { durableLocalStorage as localStorage } from '../uiPreferences';
import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Blocks,
  Bookmark,
  CheckCircle2,
  Mic,
  Search,
  Smartphone,
  Sparkles,
  User,
  Wifi,
  Workflow,
  X,
} from 'lucide-react';
import { pluginStateLabel } from '../../shared/pluginLifecycle';
import type { PluginSummary } from '../../shared/djiTypes';
import {
  MARKETPLACE_CATEGORIES,
  MarketplacePluginEntry,
  PLUGIN_MARKETPLACE_CATALOG,
  PluginMarketplaceCategory,
  filterMarketplacePlugins,
} from '../../shared/pluginMarketplace';
import { useI18n } from '../i18n';
import { PluginDetailPanel } from './PluginDetailPanel';
import { FullPiRuntimePanel, fullPiRuntimeLabel, useFullPiRuntimeManagement } from './FullPiRuntimeSettings';

const WISHLIST_STORAGE_KEY = 'vectrail.marketplace.wishlist.v1';

function loadWishlist(): string[] {
  try {
    const raw = localStorage.getItem(WISHLIST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveWishlist(ids: string[]): void {
  try {
    localStorage.setItem(WISHLIST_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // ignore localStorage write errors
  }
}

function iconForEntry(entry: MarketplacePluginEntry): React.ReactNode {
  if (entry.id === 'dji-wireless-import') return <Wifi size={16} style={{ color: 'var(--accent)' }} />;
  if (entry.category === 'device_import') return <Smartphone size={16} style={{ color: 'var(--text-dim)' }} />;
  if (entry.category === 'editing_templates') return <Sparkles size={16} style={{ color: 'var(--accent)' }} />;
  if (entry.category === 'ai_avatar') return <User size={16} style={{ color: 'var(--text-dim)' }} />;
  if (entry.category === 'audio_voice') return <Mic size={16} style={{ color: 'var(--text-dim)' }} />;
  return <Workflow size={16} style={{ color: 'var(--text-dim)' }} />;
}

interface PluginMarketplaceModalProps {
  plugins: PluginSummary[];
  initialPluginId?: string;
  onTogglePlugin: (pluginId: string, enabled: boolean) => Promise<void>;
  onOpenAgentConnector: () => void;
  onOpenDjiImport: () => void;
  onOpenIosImport: () => void;
  onOpenMediaImport: () => void;
  onOpenHighlights: () => void;
  onOpenDubbing: () => void;
  onOpenRembg: () => void;
  onOpenTemplates: () => void;
  onClose: () => void;
}

export const PluginMarketplaceModal: React.FC<PluginMarketplaceModalProps> = ({
  plugins,
  initialPluginId,
  onTogglePlugin,
  onOpenAgentConnector,
  onOpenDjiImport,
  onOpenIosImport,
  onOpenMediaImport,
  onOpenHighlights,
  onOpenDubbing,
  onOpenRembg,
  onOpenTemplates,
  onClose,
}) => {
  const { locale, L } = useI18n();
  const [category, setCategory] = useState<PluginMarketplaceCategory>('all');
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [wishlist, setWishlist] = useState<string[]>(loadWishlist);
  const [selectedPluginId, setSelectedPluginId] = useState<string | null>(initialPluginId === 'full-pi-runtime' ? null : initialPluginId ?? null);
  const runtimeManagement = useFullPiRuntimeManagement();
  const managesFullPi = selectedPluginId === 'full-pi-runtime';

  const runtimeMap = useMemo(() => {
    const map = new Map<string, PluginSummary>();
    for (const p of plugins) map.set(p.id, p);
    return map;
  }, [plugins]);

  const filtered = useMemo(
    () => filterMarketplacePlugins(PLUGIN_MARKETPLACE_CATALOG.filter(p=>p.runtimePluginId!=='full-pi-runtime'&&p.id!=='full-pi-runtime'), category, query),
    [category, query]
  );

  const installedCount = plugins.length;
  const roadmapCount = PLUGIN_MARKETPLACE_CATALOG.filter((p) => p.status === 'coming_soon').length;

  const selectedRuntime = useMemo(() => {
    if (!selectedPluginId) return undefined;
    const entry = PLUGIN_MARKETPLACE_CATALOG.find((e) => e.runtimePluginId === selectedPluginId);
    if (!entry?.runtimePluginId) return undefined;
    return runtimeMap.get(entry.runtimePluginId);
  }, [selectedPluginId, runtimeMap]);

  const selectedEntry = useMemo(
    () => PLUGIN_MARKETPLACE_CATALOG.find((e) => e.runtimePluginId === selectedPluginId),
    [selectedPluginId]
  );

  const openActionFor = (actionType: string | undefined) => {
    switch (actionType) {
      case 'open_agent_connector':
        return onOpenAgentConnector;
      case 'open_dji':
        return onOpenDjiImport;
      case 'open_ios':
        return onOpenIosImport;
      case 'open_media':
        return onOpenMediaImport;
      case 'open_highlights':
        return onOpenHighlights;
      case 'open_dubbing':
        return onOpenDubbing;
      case 'open_rembg':
        return onOpenRembg;
      case 'open_templates':
        return onOpenTemplates;
      default:
        return undefined;
    }
  };

  const toggleWishlist = (id: string) => {
    setWishlist((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      saveWishlist(next);
      return next;
    });
  };

  const handleToggleRuntime = async (runtimeId: string, nextEnabled: boolean) => {
    setBusyId(runtimeId);
    try {
      await onTogglePlugin(runtimeId, nextEnabled);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={L('Vectrail 插件市场', 'Vectrail Extension Marketplace')}
        data-testid="marketplace-dialog"
        className="w-[860px] max-w-[calc(100vw-32px)] h-[84vh] max-h-[740px] flex flex-col rounded-xl shadow-2xl overflow-hidden"
        style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-field-stroke)' }}
      >
        <div
          className="flex items-center justify-between px-4 h-12 shrink-0"
          style={{ background: 'var(--panel)', borderBottom: '1px solid var(--stroke)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Blocks size={16} style={{ color: 'var(--accent)' }} />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-semibold truncate">
                  {L('Vectrail 插件市场', 'Vectrail Extension Marketplace')}
                </span>
                <span
                  className="px-1.5 py-0.5 rounded text-[9.5px] mono-num"
                  style={{ background: 'var(--button)', color: 'var(--text-dim)' }}
                >
                  v{__VECTRAIL_VERSION__}
                </span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="text-[10.5px]" style={{ color: 'var(--text-faint)' }}>
              {L(`已随应用安装 ${installedCount} · 1 可选引擎 · 规划中 ${roadmapCount}`, `${installedCount} Bundled · 1 Optional engine · ${roadmapCount} Roadmap`)}
            </span>
            <button
              onClick={onClose}
              aria-label={L('关闭插件市场', 'Close Marketplace Dialog')}
              className="vt-hover p-1 rounded"
              style={{ color: 'var(--text-dim)' }}
              title={L('关闭 (Esc)', 'Close (Esc)')}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div
          className="px-4 py-2.5 space-y-2.5 shrink-0"
          style={{ background: 'var(--panel)', borderBottom: '1px solid var(--stroke)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {MARKETPLACE_CATEGORIES.map((cat) => {
                const active = category === cat.id;
                return (
                  <button
                    key={cat.id}
                    onClick={() => setCategory(cat.id)}
                    className="px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors"
                    style={{
                      background: active ? 'var(--accent)' : 'var(--button)',
                      color: active ? '#FFF' : 'var(--text-dim)',
                    }}
                  >
                    {locale === 'zh' ? cat.labelZh : cat.label}
                  </button>
                );
              })}
            </div>
            <div
              className="flex items-center gap-1.5 px-2.5 h-7 rounded-md w-60 max-w-full"
              style={{ background: 'var(--field)', border: '1px solid var(--stroke)' }}
            >
              <Search size={12} style={{ color: 'var(--text-faint)' }} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={L('搜索插件：DJI、iPhone、数字人...', 'Search plugins: DJI, iPhone, avatar...')}
                className="w-full bg-transparent outline-none text-[11px]"
                style={{ color: 'var(--text)' }}
              />
            </div>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="flex-1 min-w-0 overflow-y-auto p-4">
          {filtered.length === 0 ? (
            <div
              className="flex flex-col items-center justify-center py-14 rounded-lg text-center"
              style={{ border: '1px dashed var(--outline)', color: 'var(--text-faint)' }}
            >
              <Blocks size={22} className="mb-2 opacity-60" />
              <div className="text-[12px]" style={{ color: 'var(--text-dim)' }}>
                {L('没有匹配的插件', 'No matching extensions')}
              </div>
            </div>
          ) : (
            <div className={selectedPluginId ? "grid grid-cols-1 gap-3" : "grid grid-cols-2 gap-3"}>
              {filtered.map((item) => {
                const runtime = item.runtimePluginId ? runtimeMap.get(item.runtimePluginId) : undefined;
                const isManaged = item.status === 'managed_runtime';
                const isEnabled = runtime ? runtime.enabled : !item.runtimePluginId && !isManaged && item.status !== 'coming_soon';
                const isComingSoon = item.status === 'coming_soon';
                const wished = wishlist.includes(item.id);

                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      if (isManaged) setSelectedPluginId(item.id);
                      else if (item.runtimePluginId) setSelectedPluginId(item.runtimePluginId);
                    }}
                    data-testid={`plugin-card-${item.id}`}
                    className="flex flex-col justify-between gap-3 p-3.5 rounded-xl"
                    style={{
                      background: 'var(--sheet-field)',
                      border: `1px solid ${isComingSoon ? 'var(--stroke)' : 'var(--sheet-field-stroke)'}`,
                      cursor: item.runtimePluginId || isManaged ? 'pointer' : 'default',
                    }}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                            style={{ background: 'var(--panel)', border: '1px solid var(--stroke)' }}
                          >
                            {iconForEntry(item)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[12.5px] font-semibold truncate">
                                {locale === 'zh' ? item.nameZh : item.name}
                              </span>
                              <span
                                className="px-1.5 py-0.2 rounded text-[9.5px] mono-num"
                                style={{ background: 'var(--button)', color: 'var(--text-dim)' }}
                              >
                                {isComingSoon ? L('规划中', 'Roadmap') : isManaged ? `SDK ${runtimeManagement.status?.sdkVersion ?? item.version}` : `v${runtime?.version ?? item.version}`}
                              </span>
                            </div>
                            <div className="text-[10px] truncate" style={{ color: 'var(--text-faint)' }}>
                              {item.author}
                            </div>
                          </div>
                        </div>

                        {isManaged ? (
                          <span data-testid="full-pi-card-state" className="px-2 py-0.5 rounded-lg text-[10px] max-w-[120px] text-right" style={{background:'var(--field)',color:'var(--text-dim)'}}>{L(...fullPiRuntimeLabel(runtimeManagement.status))}</span>
                        ) : runtime ? (
                          <label className="inline-flex items-center gap-1.5 text-[10.5px] cursor-pointer shrink-0">
                            <input
                              type="checkbox"
                              checked={runtime.enabled}
                              disabled={busyId === runtime.id}
                              onChange={(e) => void handleToggleRuntime(runtime.id, e.target.checked)}
                            />
                            <span style={{ color: runtime.state === 'error' ? '#FF6961' : runtime.state === 'ready' ? '#30D158' : 'var(--text-dim)' }}>
                              {L(...pluginStateLabel(runtime))}
                            </span>
                          </label>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-medium shrink-0"
                            style={{
                              background: isComingSoon || item.runtimePluginId ? 'var(--field)' : 'rgba(48,209,88,0.14)',
                              color: isComingSoon || item.runtimePluginId ? 'var(--text-dim)' : '#30D158',
                            }}
                          >
                            {!isComingSoon && !item.runtimePluginId && <CheckCircle2 size={10} />}
                            {isComingSoon ? L('即将推出', 'Coming Soon') : item.runtimePluginId ? L('未安装', 'Not installed') : L('内置可用', 'Built-in')}
                          </span>
                        )}
                      </div>

                      <div className="text-[11px] font-medium" style={{ color: 'var(--text)' }}>
                        {locale === 'zh' ? item.taglineZh : item.tagline}
                      </div>
                      <div className="text-[10.5px] leading-relaxed" style={{ color: 'var(--text-dim)' }}>
                        {locale === 'zh' ? item.descriptionZh : item.description}
                      </div>

                      <ul className="space-y-1 pt-0.5">
                        {(locale === 'zh' ? item.capabilitiesZh : item.capabilities).map((cap) => (
                          <li key={cap} className="flex items-start gap-1.5 text-[10px]" style={{ color: 'var(--text-faint)' }}>
                            <span style={{ color: 'var(--accent)' }}>•</span>
                            <span>{cap}</span>
                          </li>
                        ))}
                      </ul>

                      {runtime && runtime.error && (
                        <div
                          className="flex items-start gap-1.5 px-2 py-1.5 rounded text-[10px]"
                          style={{ background: 'rgba(255,69,58,0.12)', color: '#FF6961' }}
                        >
                          <AlertTriangle size={12} className="shrink-0 mt-0.5" />
                          <span>{runtime.error}</span>
                        </div>
                      )}
                    </div>

                    <div
                      className="flex items-center justify-between gap-2 pt-2"
                      style={{ borderTop: '1px solid var(--stroke)' }}
                    >
                      <div className="flex flex-wrap gap-1">
                        {item.tags.map((tag) => (
                          <span
                            key={tag}
                            className="px-1.5 py-0.5 rounded text-[9px]"
                            style={{ background: 'var(--panel)', color: 'var(--text-faint)' }}
                          >
                            {tag}
                          </span>
                        ))}
                      </div>

                      {isManaged && (
                        <button type="button" data-testid="full-pi-open-management" onClick={(e)=>{e.stopPropagation();setSelectedPluginId(item.id);}} className="vt-btn inline-flex items-center gap-1 px-2.5 py-1 rounded text-[10.5px] font-semibold shrink-0" style={{background:'var(--accent)',color:'#FFF'}}>
                          {L('管理引擎','Manage engine')}<ArrowUpRight size={11}/>
                        </button>
                      )}
                      {item.actionType === 'open_agent_connector' && (
                        <button disabled={!isEnabled} onClick={(e) => { e.stopPropagation(); onOpenAgentConnector(); }}
                          className="vt-btn px-2.5 py-1 rounded text-[10.5px] disabled:opacity-40">
                          {L('配置模型连接', 'Configure model access')}
                        </button>
                      )}
                      {item.actionType === 'open_dji' && (
                        <button
                          disabled={!isEnabled}
                          onClick={() => {
                            onClose();
                            onOpenDjiImport();
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[10.5px] font-semibold shrink-0 disabled:opacity-45"
                          style={{ background: 'var(--accent)', color: '#FFF' }}
                        >
                          <span>{L('打开导入', 'Open DJI')}</span>
                          <ArrowUpRight size={11} />
                        </button>
                      )}
                      {item.actionType === 'open_ios' && (
                        <button disabled={!isEnabled} onClick={()=>{onClose();onOpenIosImport();}}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[10.5px] font-semibold shrink-0 disabled:opacity-45"
                          style={{background:'var(--accent)',color:'#FFF'}}>
                          <span>{L('打开导入','Open import')}</span><ArrowUpRight size={11}/>
                        </button>
                      )}
                      {item.actionType === 'open_templates' && (
                        <button
                          onClick={() => {
                            onClose();
                            onOpenTemplates();
                          }}
                          className="vt-btn inline-flex items-center gap-1 px-2.5 py-1 rounded text-[10.5px] font-semibold shrink-0"
                          style={{ background: 'var(--text)', color: 'var(--on-text)' }}
                        >
                          <span>{L('打开模板库', 'Open Templates')}</span>
                          <ArrowUpRight size={11} />
                        </button>
                      )}
                      {item.actionType === 'open_media' && (
                        <button
                          onClick={() => {
                            onClose();
                            onOpenMediaImport();
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[10.5px] font-semibold shrink-0"
                          style={{ background: 'var(--accent)', color: '#FFF' }}
                        >
                          <span>{L('打开解析器', 'Open Importer')}</span>
                          <ArrowUpRight size={11} />
                        </button>
                      )}
                      {item.actionType === 'open_highlights' && (
                        <button
                          disabled={!isEnabled}
                          onClick={() => {
                            onClose();
                            onOpenHighlights();
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[10.5px] font-semibold shrink-0 disabled:opacity-40"
                          style={{ background: 'var(--accent)', color: '#FFF' }}
                        >
                          <span>{L('打开拆条工具', 'Open Clipper')}</span>
                          <ArrowUpRight size={11} />
                        </button>
                      )}
                      {item.actionType === 'open_dubbing' && (
                        <button
                          disabled={!isEnabled}
                          onClick={() => {
                            onClose();
                            onOpenDubbing();
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[10.5px] font-semibold shrink-0 disabled:opacity-40"
                          style={{ background: 'var(--accent)', color: '#FFF' }}
                        >
                          <span>{L('打开配音工坊', 'Open Voice Studio')}</span>
                          <ArrowUpRight size={11} />
                        </button>
                      )}
                      {item.actionType === 'open_rembg' && (
                        <button
                          disabled={!isEnabled}
                          onClick={() => {
                            onClose();
                            onOpenRembg();
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[10.5px] font-semibold shrink-0 disabled:opacity-40"
                          style={{ background: 'var(--accent)', color: '#FFF' }}
                        >
                          <span>{L('打开抠图工具', 'Open AI Cutout')}</span>
                          <ArrowUpRight size={11} />
                        </button>
                      )}
                      {item.actionType === 'roadmap' && (
                        <button
                          onClick={() => toggleWishlist(item.id)}
                          className="vt-btn inline-flex items-center gap-1 px-2.5 py-1 rounded text-[10px] shrink-0"
                          style={{
                            background: wished ? 'rgba(255,74,28,0.14)' : 'var(--button)',
                            color: wished ? 'var(--accent)' : 'var(--text-dim)',
                            border: `1px solid ${wished ? 'rgba(255,74,28,0.35)' : 'var(--stroke)'}`,
                          }}
                        >
                          <Bookmark size={10} fill={wished ? 'var(--accent)' : 'none'} />
                          <span>{wished ? L('已关注', 'Saved') : L('加入关注', 'Track')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {(selectedRuntime || managesFullPi) && (
          <aside
            className={managesFullPi ? "w-[380px] max-w-full shrink-0 overflow-y-auto p-4 space-y-3" : "w-[320px] shrink-0 overflow-y-auto p-4 space-y-3"}
            style={{ borderLeft: '1px solid var(--stroke)' }}
            data-testid="plugin-detail-panel"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold" style={{ color: 'var(--text-dim)' }}>
                {L('插件详情与设置', 'Plugin details & settings')}
              </span>
              <button
                onClick={() => setSelectedPluginId(null)}
                className="vt-hover p-0.5 rounded"
                style={{ color: 'var(--text-faint)' }}
                aria-label={L('关闭详情', 'Close details')}
              >
                <X size={13} />
              </button>
            </div>
            {managesFullPi ? <FullPiRuntimePanel management={runtimeManagement} inMarketplace/> : selectedRuntime && <PluginDetailPanel
              plugin={selectedRuntime}
              onOpenPlugin={openActionFor(selectedEntry?.actionType)}
            />}
          </aside>
        )}
        </div>
      </div>
    </div>
  );
};
