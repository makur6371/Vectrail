import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FolderOpen, ShieldCheck } from 'lucide-react';
import type { DjiPluginSettings, PluginSummary } from '../../shared/djiTypes';
import { pluginStateLabel } from '../../shared/pluginLifecycle';
import type { MediaImportPluginSettings } from '../../shared/mediaImportTypes';
import { useI18n } from '../i18n';

// Per-plugin configuration lives HERE, in the plugin centre - never in the
// global settings. Only plugins that really own a setting get an entry, and
// the values are the ones the plugin itself persists.

export interface PluginDetailPanelProps {
  plugin: PluginSummary;
  onOpenPlugin?: () => void;
  onOpenFolderPicker?: () => void;
}

type DjiConfig = Pick<DjiPluginSettings, 'downloadDir' | 'autoImportToProject' | 'concurrency'>;
type MediaConfig = Pick<
  MediaImportPluginSettings,
  'downloadDir' | 'autoImportToProject' | 'concurrentDownloads' | 'enablePublicFallback' | 'publicFallbackConsent'
>;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-[11.5px]">{label}</span>
      <span className="shrink-0">{children}</span>
    </label>
  );
}

export const PluginDetailPanel: React.FC<PluginDetailPanelProps> = ({
  plugin,
  onOpenPlugin,
  onOpenFolderPicker,
}) => {
  const { L } = useI18n();
  const [dji, setDji] = useState<DjiConfig | null>(null);
  const [media, setMedia] = useState<MediaConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(async () => {
    setError(undefined);
    try {
      if (plugin.id === 'dji-wireless-import') {
        const state = await window.vectrail.getDjiState();
        setDji({
          downloadDir: state.settings.downloadDir,
          autoImportToProject: state.settings.autoImportToProject,
          concurrency: state.settings.concurrency,
        });
        setMedia(null);
        return;
      }
      if (plugin.id === 'media-link-import' || plugin.id === 'media-import') {
        const settings = await window.vectrail.getMediaImportSettings();
        setMedia({
          downloadDir: settings.downloadDir,
          autoImportToProject: settings.autoImportToProject,
          concurrentDownloads: settings.concurrentDownloads,
          enablePublicFallback: settings.enablePublicFallback,
          publicFallbackConsent: settings.publicFallbackConsent,
        });
        setDji(null);
        return;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setDji(null);
    setMedia(null);
  }, [plugin.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const patchDji = async (patch: Partial<DjiConfig>) => {
    setBusy(true);
    try {
      const state = await window.vectrail.updateDjiSettings(patch);
      setDji({
        downloadDir: state.settings.downloadDir,
        autoImportToProject: state.settings.autoImportToProject,
        concurrency: state.settings.concurrency,
      });
      setError(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const patchMedia = async (patch: Partial<MediaConfig>) => {
    setBusy(true);
    try {
      const settings = await window.vectrail.saveMediaImportSettings(patch);
      setMedia({
        downloadDir: settings.downloadDir,
        autoImportToProject: settings.autoImportToProject,
        concurrentDownloads: settings.concurrentDownloads,
        enablePublicFallback: settings.enablePublicFallback,
          publicFallbackConsent: settings.publicFallbackConsent,
      });
      setError(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const hasConfig = Boolean(dji || media);

  return (
    <div className="space-y-4" data-testid={`plugin-detail-${plugin.id}`}>
      <div>
        <div className="text-[13px] font-semibold">{L(plugin.nameZh, plugin.name)}</div>
        <div className="text-[10.5px] mt-0.5" style={{ color: 'var(--text-faint)' }}>
          {L(plugin.descriptionZh, plugin.description)}
        </div>
      </div>

      <div
        className="flex items-center gap-2 px-2.5 py-2 rounded"
        style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)' }}
      >
        {plugin.state === 'ready' ? (
          <CheckCircle2 size={13} style={{ color: '#30D158' }} />
        ) : (
          <AlertTriangle size={13} style={{ color: plugin.state === 'error' ? '#FF453A' : 'var(--text-dim)' }} />
        )}
        <span className="text-[11px]">
          {L(...pluginStateLabel(plugin))}
        </span>
        <span className="mono-num text-[10px]" style={{ color: 'var(--text-faint)' }}>
          v{plugin.version}
        </span>
      </div>

      {plugin.error && <div className="text-[10.5px]" style={{ color: 'var(--text-dim)' }}>{plugin.error}</div>}
      {plugin.permissions && plugin.permissions.length > 0 && (
        <div>
          <div className="text-[10.5px] font-semibold mb-1" style={{ color: 'var(--text-dim)' }}>
            {L('权限范围', 'Permission scope')}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {plugin.permissions.map((p) => (
              <span
                key={p}
                className="mono-num inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px]"
                style={{ background: 'var(--button)', color: 'var(--text-dim)' }}
              >
                <ShieldCheck size={9} />
                {p}
              </span>
            ))}
          </div>
        </div>
      )}

      {hasConfig && (
        <div>
          <div className="text-[10.5px] font-semibold mb-1" style={{ color: 'var(--text-dim)' }}>
            {L('插件设置', 'Plugin settings')}
          </div>
          <div
            className="px-2.5 py-1.5 rounded"
            style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)' }}
          >
            {dji && (
              <>
                <Row label={L('下载目录', 'Download folder')}>
                  <span className="flex items-center gap-1.5">
                    <span
                      className="mono-num text-[10px] max-w-[200px] truncate"
                      style={{ color: 'var(--text-faint)' }}
                    >
                      {dji.downloadDir || L('未设置', 'Not set')}
                    </span>
                    {onOpenFolderPicker && (
                      <button
                        onClick={onOpenFolderPicker}
                        className="vt-hover p-0.5 rounded"
                        style={{ color: 'var(--text-dim)' }}
                        title={L('选择目录', 'Choose folder')}
                      >
                        <FolderOpen size={12} />
                      </button>
                    )}
                  </span>
                </Row>
                <Row label={L('导入后自动加入工程', 'Auto-add to project after import')}>
                  <input
                    type="checkbox"
                    checked={dji.autoImportToProject}
                    data-testid="plugin-dji-auto-import"
                    disabled={busy}
                    onChange={(e) => void patchDji({ autoImportToProject: e.target.checked })}
                  />
                </Row>
                <Row label={L('并发下载数', 'Concurrent downloads')}>
                  <select
                    value={dji.concurrency}
                    data-testid="plugin-dji-concurrency"
                    disabled={busy}
                    onChange={(e) => void patchDji({ concurrency: Number(e.target.value) === 2 ? 2 : 1 })}
                    className="px-2 py-1 rounded text-[11px] outline-none"
                    style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                  >
                    <option value={1}>1</option>
                    <option value={2}>2</option>
                  </select>
                </Row>
              </>
            )}
            {media && (
              <>
                <Row label={L('下载目录', 'Download folder')}>
                  <span
                    className="mono-num text-[10px] max-w-[200px] truncate"
                    style={{ color: 'var(--text-faint)' }}
                  >
                    {media.downloadDir || L('未设置', 'Not set')}
 </span>
                </Row>
                <Row label={L('导入后自动加入工程', 'Auto-add to project after import')}>
                  <input
                    type="checkbox"
                    checked={media.autoImportToProject}
                    data-testid="plugin-media-auto-import"
                    disabled={busy}
                    onChange={(e) => void patchMedia({ autoImportToProject: e.target.checked })}
                  />
                </Row>
                <Row label={L('并发下载数', 'Concurrent downloads')}>
                  <select
                    value={media.concurrentDownloads}
                    data-testid="plugin-media-concurrency"
                    disabled={busy}
                    onChange={(e) => void patchMedia({ concurrentDownloads: Number(e.target.value) === 2 ? 2 : 1 })}
                    className="px-2 py-1 rounded text-[11px] outline-none"
                    style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                  >
                    <option value={1}>1</option>
                    <option value={2}>2</option>
                  </select>
                </Row>
                <Row label={L('允许将链接发送至第三方 api.bugpk.com', 'Allow sending links to third-party api.bugpk.com')}>
                  <input
                    type="checkbox"
                    checked={media.enablePublicFallback}
                    data-testid="plugin-media-public-fallback"
                    disabled={busy}
                    onChange={(e) => void patchMedia({ enablePublicFallback: e.target.checked, publicFallbackConsent: e.target.checked ? 'granted' : 'denied' })}
                  />
                </Row>
              </>
            )}
          </div>
        </div>
      )}

      {!hasConfig && plugin.id !== 'agent-connector' && (
        <div className="text-[10.5px]" style={{ color: 'var(--text-faint)' }}>
          {L('该插件没有独立设置项。', 'This plugin has no settings of its own.')}
        </div>
      )}

      {error && (
        <div className="text-[10.5px]" style={{ color: '#FF453A' }}>
          {error}
        </div>
      )}

      {onOpenPlugin && (
        <button
          disabled={!plugin.enabled}
          onClick={onOpenPlugin}
          data-testid="plugin-detail-open"
          className="vt-btn px-2.5 py-1 rounded text-[11px] font-medium"
          style={{ background: 'var(--button)', color: 'var(--text)' }}
        >
          {plugin.id === 'agent-connector' ? L('配置模型连接', 'Configure model access') : L('打开插件', 'Open plugin')}
        </button>
      )}
    </div>
  );
};
