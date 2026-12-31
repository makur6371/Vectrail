import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FolderOpen,
  Globe,
  Loader2,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Settings2,
  Square,
  X,
} from 'lucide-react';
import type {
  MediaImportEngineId,
  MediaImportHealthReport,
  MediaImportLogEntry,
  MediaImportPluginSettings,
  VideoImportMedia,
  VideoImportTask,
} from '../../shared/mediaImportTypes';
import { useI18n } from '../i18n';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value >= 100 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '--';
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function countExtractedUrls(text: string): number {
  const matches = text.match(/https?:\/\/[^\s"'<>）】\]]+/gi) ?? [];
  return new Set(matches.map((u) => u.replace(/[),.]+$/, ''))).size;
}

interface Props {
  onClose: () => void;
}

export const MediaLinkImportModal: React.FC<Props> = ({ onClose }) => {
  const { L } = useI18n();
  const [input, setInput] = useState('');
  const [health, setHealth] = useState<MediaImportHealthReport | null>(null);
  const [settings, setSettings] = useState<MediaImportPluginSettings | null>(null);
  const [logs, setLogs] = useState<MediaImportLogEntry[]>([]);
  const [view, setView] = useState<'main' | 'settings' | 'logs'>('main');
  const [preview, setPreview] = useState<VideoImportMedia | null>(null);
  const [selectedFormat, setSelectedFormat] = useState<string>('');
  const [tasks, setTasks] = useState<VideoImportTask[]>([]);
  const [busy, setBusy] = useState(false);
  const [engineAction, setEngineAction] = useState<'dtk' | 'ytdlp' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void window.vectrail
      .mediaImportHealth()
      .then((report) => {
        setHealth(report);
        if (report.settings) setSettings(report.settings);
      })
      .catch((err) => setError(String(err)));
    void window.vectrail.getMediaImportSettings().then(setSettings).catch(() => undefined);
    void window.vectrail.getMediaImportTasks().then(setTasks);
    void window.vectrail.getMediaImportLogs().then(setLogs).catch(() => undefined);
    const unsubTasks = window.vectrail.onMediaImportTasks(setTasks);
    const unsubLogs = window.vectrail.onMediaImportLogs(setLogs);
    return () => {
      unsubTasks();
      unsubLogs();
    };
  }, []);

  const detectedUrlCount = useMemo(() => countExtractedUrls(input), [input]);

  const activeTasks = useMemo(
    () => tasks.filter((task) => ['resolving', 'downloading', 'merging'].includes(task.status)),
    [tasks]
  );

  const resolve = async () => {
    setBusy(true);
    setError(null);
    try {
      const media = await window.vectrail.mediaImportResolve(input);
      setPreview(media);
      setSelectedFormat(media.formats.find((format) => format.hasVideo)?.id ?? media.formats[0]?.id ?? '');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      if (preview) {
        await window.vectrail.mediaImportResolved(preview, selectedFormat || preview.formats[0]?.id || 'best');
        setInput('');
        setPreview(null);
        return;
      }
      await window.vectrail.mediaImportLinks(input, selectedFormat || undefined);
      setInput('');
      setPreview(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const updateSettings = async (patch: Partial<MediaImportPluginSettings>) => {
    setError(null);
    try {
      const saved = await window.vectrail.saveMediaImportSettings(patch);
      setSettings(saved);
      const report = await window.vectrail.mediaImportHealth();
      setHealth(report);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const runEngineAction = async (kind: 'dtk' | 'ytdlp') => {
    setEngineAction(kind);
    setError(null);
    try {
      const report =
        kind === 'dtk'
          ? await window.vectrail.installMediaImportDtk()
          : await window.vectrail.updateMediaImportYtDlp();
      setHealth(report);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setEngineAction(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={L('万能视频链接解析', 'Universal Video Link Import')}
        data-testid="media-link-dialog"
        className="w-[790px] max-w-[calc(100vw-32px)] h-[80vh] max-h-[720px] flex flex-col rounded-xl shadow-2xl overflow-hidden"
        style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-field-stroke)' }}
      >
        <div className="flex items-center justify-between px-4 h-12 shrink-0" style={{ background: 'var(--panel)', borderBottom: '1px solid var(--stroke)' }}>
          <div className="flex items-center gap-2">
            <Globe size={16} style={{ color: 'var(--accent)' }} />
            <span className="text-[13px] font-semibold">{L('万能视频链接解析', 'Universal Video Link Import')}</span>
            <span className="px-1.5 py-0.5 rounded text-[9.5px] mono-num" style={{ background: 'var(--button)', color: 'var(--text-dim)' }}>
              media-link-import
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setView(view === 'logs' ? 'main' : 'logs')}
              className="vt-hover inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px]"
              style={{
                background: view === 'logs' ? 'rgba(255,74,28,.14)' : 'var(--button)',
                color: view === 'logs' ? 'var(--accent)' : 'var(--text-dim)',
              }}
            >
              <ScrollText size={12} />
              {L(`日志 (${logs.length})`, `Logs (${logs.length})`)}
            </button>
            <button
              onClick={() => setView(view === 'settings' ? 'main' : 'settings')}
              className="vt-hover inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px]"
              style={{
                background: view === 'settings' ? 'rgba(255,74,28,.14)' : 'var(--button)',
                color: view === 'settings' ? 'var(--accent)' : 'var(--text-dim)',
              }}
            >
              <Settings2 size={12} />
              {L('设置与引擎', 'Settings')}
            </button>
            <button onClick={onClose} aria-label={L('关闭链接解析窗口', 'Close Media Link Import Dialog')} className="vt-hover p-1 rounded" style={{ color: 'var(--text-dim)' }}>
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          {health?.routes && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg" style={{ background: 'var(--panel)', border: '1px solid var(--stroke)' }}>
              <div className="flex flex-wrap items-center gap-1.5">
                {health.routes.map((route) => (
                  <span
                    key={route.id}
                    title={route.error || route.capabilities?.license || route.label}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] mono-num"
                    style={{
                      background: route.available ? 'rgba(48,209,88,.12)' : 'var(--well)',
                      border: `1px solid ${route.available ? 'rgba(48,209,88,.3)' : 'var(--stroke)'}`,
                      color: route.available ? '#30D158' : 'var(--text-faint)',
                    }}
                  >
                    <span>{L(route.labelZh, route.label)}</span>
                    <span>{route.state === 'consent_required' ? L('· 待授权','· Consent required') : route.state === 'unchecked' ? L('· 未验证','· Unverified') : route.state === 'disabled' ? L('· 已停用','· Disabled') : route.state === 'error' ? L('· 失败','· Failed') : route.available ? L('· 可用','· Available') : L('· 依赖缺失/不可用','· Unavailable')}</span>
                  </span>
                ))}
              </div>
              <button
                onClick={() => void window.vectrail.mediaImportHealth().then(setHealth)}
                className="vt-hover inline-flex items-center gap-1 text-[10px]"
                style={{ color: 'var(--text-dim)' }}
              >
                <RefreshCw size={11} />
                {L('刷新状态', 'Refresh')}
              </button>
            </div>
          )}

          {view === 'settings' && settings && (
            <div className="p-3.5 rounded-lg space-y-3" style={{ background: 'var(--panel)', border: '1px solid var(--stroke)' }}>
              <div className="text-[12px] font-semibold">{L('引擎与导入设置', 'Engines & Import Settings')}</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                <div className="space-y-1">
                  <div style={{ color: 'var(--text-dim)' }}>{L('下载保存目录', 'Download Folder')}</div>
                  <div className="flex items-center gap-1.5">
                    <input
                      readOnly
                      value={settings.downloadDir}
                      className="flex-1 min-w-0 px-2 py-1 rounded text-[10.5px] mono-num"
                      style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                    />
                    <button
                      onClick={() => void window.vectrail.pickMediaImportDir().then(setSettings)}
                      className="vt-hover inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px]"
                      style={{ background: 'var(--button)' }}
                    >
                      <FolderOpen size={11} />
                      {L('选择', 'Browse')}
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <div style={{ color: 'var(--text-dim)' }}>
                    {L('本地 cookies.txt（仅传给 yt-dlp，不上传任何网站）', 'Local cookies.txt (yt-dlp only, never uploaded)')}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      readOnly
                      value={settings.cookiesFilePath || L('未配置', 'Not configured')}
                      className="flex-1 min-w-0 px-2 py-1 rounded text-[10.5px] mono-num"
                      style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                    />
                    <button
                      onClick={() => void window.vectrail.pickMediaImportCookies().then(setSettings)}
                      className="vt-hover px-2 py-1 rounded text-[10.5px]"
                      style={{ background: 'var(--button)' }}
                    >
                      {L('选择', 'Pick')}
                    </button>
                    {settings.cookiesFilePath && (
                      <button
                        onClick={() => void updateSettings({ cookiesFilePath: '' })}
                        className="vt-hover px-2 py-1 rounded text-[10.5px]"
                        style={{ background: 'var(--button)', color: '#FF6961' }}
                      >
                        {L('清除', 'Clear')}
                      </button>
                    )}
                  </div>
                </div>

                <div className="space-y-1">
                  <div style={{ color: 'var(--text-dim)' }}>{L('首选解析引擎', 'Preferred Engine')}</div>
                  <select
                    value={settings.preferredEngine}
                    onChange={(e) => {
                      const preferredEngine=e.target.value as 'auto' | MediaImportEngineId;
                      if(preferredEngine==='bugpk' && !settings.enablePublicFallback) { setError(L('请先明确勾选允许将链接发送给 BugPk。','First explicitly allow forwarding links to BugPk.')); return; }
                      void updateSettings({preferredEngine});
                    }}
                    className="w-full px-2 py-1 rounded text-[11px]"
                    style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                  >
                    <option value="auto">{L('自动智能路由（推荐）', 'Auto Platform Routing (Recommended)')}</option>
                    <option value="dtk-native">{L('优先 DTK 本地签名（抖音/TikTok）', 'Prefer DTK Native (Douyin/TikTok)')}</option>
                    <option value="yt-dlp">{L('优先 yt-dlp 本地引擎', 'Prefer yt-dlp Local')}</option>
                    <option value="bugpk">{L('优先 BugPk 公共兜底', 'Prefer BugPk Fallback')}</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <div style={{ color: 'var(--text-dim)' }}>{L('直接下载默认画质上限', 'Default Max Quality')}</div>
                  <select
                    value={settings.preferredMaxHeight}
                    onChange={(e) => void updateSettings({ preferredMaxHeight: Number(e.target.value) })}
                    className="w-full px-2 py-1 rounded text-[11px]"
                    style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                  >
                    <option value={0}>{L('无上限（最高可用画质）', 'Unlimited (Best Available)')}</option>
                    <option value={2160}>2160p (4K)</option>
                    <option value={1080}>1080p (Full HD)</option>
                    <option value={720}>720p (HD)</option>
                  </select>
                </div>
              </div>

              {settings.publicFallbackConsent==='legacy_pending' && <div className="text-[10.5px]">{L('旧版默认开启过公共兜底，但未确认你主动授权。现在先关闭；勾选后恢复。','Legacy fallback was enabled by default; consent was not recorded. It is off until you opt in.')}</div>}
              <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.enablePublicFallback}
                    onChange={(e) => void updateSettings({ enablePublicFallback: e.target.checked, publicFallbackConsent: e.target.checked ? 'granted' : 'denied' })}
                  />
                  <span>{L('允许将解析链接发送到第三方 api.bugpk.com（关闭时只使用本地解析器）', 'Allow forwarding requested URLs to api.bugpk.com (otherwise use local resolvers only)')}</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.autoImportToProject}
                    onChange={(e) => void updateSettings({ autoImportToProject: e.target.checked })}
                  />
                  <span>{L('下载并校验后自动导入素材库', 'Auto-import verified media into project')}</span>
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <span>{L('并发数', 'Concurrency')}:</span>
                  <select
                    value={settings.concurrentDownloads}
                    onChange={(e) => void updateSettings({ concurrentDownloads: Number(e.target.value) === 2 ? 2 : 1 })}
                    className="px-1.5 py-0.5 rounded text-[11px]"
                    style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                  >
                    <option value={1}>1</option>
                    <option value={2}>2</option>
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2" style={{ borderTop: '1px solid var(--stroke)' }}>
                <button
                  onClick={() => void runEngineAction('dtk')}
                  disabled={engineAction !== null}
                  className="vt-hover inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] disabled:opacity-50"
                  style={{ background: 'var(--button)' }}
                >
                  {engineAction === 'dtk' && <Loader2 size={11} className="animate-spin" />}
                  {L('按需安装/修复 DTK Python 依赖', 'Install / Repair DTK Runtime')}
                </button>
                <button
                  onClick={() => void runEngineAction('ytdlp')}
                  disabled={engineAction !== null}
                  className="vt-hover inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] disabled:opacity-50"
                  style={{ background: 'var(--button)' }}
                >
                  {engineAction === 'ytdlp' && <Loader2 size={11} className="animate-spin" />}
                  {L('在线更新 yt-dlp（SHA-256 校验）', 'Update yt-dlp (SHA-256 Verified)')}
                </button>
              </div>
            </div>
          )}

          {view === 'logs' && (
            <div className="p-3 rounded-lg space-y-2" style={{ background: 'var(--panel)', border: '1px solid var(--stroke)' }}>
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold">{L('插件诊断日志', 'Diagnostics & Logs')}</span>
                <button
                  onClick={() => void window.vectrail.clearMediaImportLogs().then(setLogs)}
                  className="vt-hover text-[10.5px]"
                  style={{ color: 'var(--text-dim)' }}
                >
                  {L('清空日志', 'Clear logs')}
                </button>
              </div>
              <div className="max-h-56 overflow-y-auto space-y-1 font-mono text-[10px]">
                {logs.length === 0 ? (
                  <div className="py-6 text-center" style={{ color: 'var(--text-faint)' }}>
                    {L('暂无日志记录。', 'No logs yet.')}
                  </div>
                ) : (
                  [...logs].reverse().map((entry) => (
                    <div key={entry.id} className="flex gap-2 py-0.5" style={{ borderBottom: '1px solid var(--stroke)' }}>
                      <span style={{ color: 'var(--text-faint)' }}>
                        {new Date(entry.timestamp).toLocaleTimeString()}
                      </span>
                      <span
                        style={{
                          color: entry.level === 'error' ? '#FF453A' : entry.level === 'warn' ? '#FF9F0A' : '#30D158',
                        }}
                      >
                        [{entry.source}]
                      </span>
                      <span className="break-all" style={{ color: 'var(--text)' }}>
                        {entry.message}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between text-[10.5px]" style={{ color: 'var(--text-dim)' }}>
              <span>{L('粘贴分享文本或视频链接，支持多条换行批量解析下载。', 'Paste share text or video links; batch multi-line links supported.')}</span>
              {detectedUrlCount > 0 && (
                <span className="mono-num" style={{ color: 'var(--accent)' }}>
                  {L(`已识别 ${detectedUrlCount} 条链接`, `${detectedUrlCount} link(s) detected`)}
                </span>
              )}
            </div>
            <textarea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              rows={4}
              placeholder={L('https://... 或 “7.47 复制打开抖音... https://v.douyin.com/xxx”', 'https://... or share text containing links')}
              className="w-full p-2.5 rounded-lg bg-transparent text-[12px] outline-none resize-none"
              style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
            />
            <div className="flex items-center gap-2">
              <button
                onClick={() => void resolve()}
                disabled={busy || !input.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11.5px] font-semibold disabled:opacity-40"
                style={{ background: 'var(--button)', color: 'var(--text)' }}
              >
                {busy ? <Loader2 size={13} className="animate-spin" /> : <Globe size={13} />}
                {L('解析预览', 'Resolve')}
              </button>
              <button
                onClick={() => void download()}
                disabled={busy || !input.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11.5px] font-semibold disabled:opacity-40"
                style={{ background: 'var(--accent)', color: '#FFF' }}
              >
                <Download size={13} />
                {detectedUrlCount > 1 && !preview
                  ? L(`批量下载导入 (${detectedUrlCount})`, `Batch Download (${detectedUrlCount})`)
                  : L('直接下载导入', 'Download & Import')}
              </button>
            </div>
            {error && (
              <div className="flex items-start gap-2 px-2.5 py-2 rounded text-[11px]" style={{ background: 'rgba(255,69,58,.12)', border: '1px solid rgba(255,69,58,.35)', color: '#FF6961' }}>
                <AlertCircle size={13} className="mt-0.5 shrink-0" />
                <span className="break-words">{error}</span>
              </div>
            )}
          </div>

          {preview && (
            <div className="p-3 rounded-lg space-y-3" style={{ background: 'var(--sheet-field)', border: '1px solid var(--stroke)' }}>
              <div className="flex gap-3">
                <div className="w-48 h-28 rounded-md overflow-hidden shrink-0 relative" style={{ background: 'var(--well)' }}>
                  {(() => {
                    const playable = preview.formats.find((format) => format.hasVideo && format.url);
                    const previewUrl = selectedFormat
                      ? preview.formats.find((format) => format.id === selectedFormat && format.url)?.url
                      : playable?.url;
                    const streamUrl = previewUrl
                      ? `vectrail-webimport://preview/video?url=${encodeURIComponent(previewUrl)}`
                      : null;
                    return streamUrl ? (
                      <video src={streamUrl} controls className="w-full h-full object-contain" />
                    ) : preview.thumbnailUrl ? (
                      <img src={preview.thumbnailUrl} alt="" className="w-full h-full object-cover" />
                    ) : null;
                  })()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] font-semibold truncate">{preview.title}</div>
                  <div className="text-[10.5px] truncate" style={{ color: 'var(--text-dim)' }}>
                    {preview.author || preview.platform} · {preview.duration ? `${preview.duration.toFixed(0)}s` : 'unknown'} · {preview.engine}
                  </div>
                  <div className="mt-2 text-[10px]" style={{ color: 'var(--text-faint)' }}>
                    {L('当前清晰度可直接预览，切换清晰度后播放器会同步更新。', 'The selected quality can be previewed directly; changing quality updates the player.')}
                  </div>
                </div>
              </div>
              <div className="space-y-1 max-h-52 overflow-y-auto">
                {preview.formats.map((format) => (
                  <button
                    key={format.id}
                    onClick={() => setSelectedFormat(format.id)}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded text-[11px]"
                    style={{ background: selectedFormat === format.id ? 'rgba(255,74,28,.14)' : 'var(--raised)', border: `1px solid ${selectedFormat === format.id ? 'var(--accent)' : 'var(--stroke)'}` }}
                  >
                    <span className="truncate">{format.label} · {format.extension}</span>
                    <span className="mono-num" style={{ color: 'var(--text-dim)' }}>
                      {format.hasVideo ? `${format.height || '?'}p` : 'audio'} · {format.filesize ? formatBytes(format.filesize) : format.filesizeApprox ? `~${formatBytes(format.filesizeApprox)}` : '--'}
                    </span>
                  </button>
                ))}
              </div>
              {preview.gallery.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[10.5px]" style={{ color: 'var(--text-dim)' }}>
                    {L(`图集预览 (${preview.gallery.length} 张)`, `Gallery (${preview.gallery.length} images)`)}
                  </div>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {preview.gallery.slice(0, 12).map((imgUrl, idx) => (
                      <img
                        key={`${idx}-${imgUrl}`}
                        src={imgUrl}
                        alt=""
                        className="w-16 h-16 shrink-0 rounded object-cover"
                        style={{ background: 'var(--well)' }}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-semibold">{L(`任务队列 (${activeTasks.length})`, `Tasks (${activeTasks.length})`)}</span>
              {tasks.some((task) => task.status !== 'downloading' && task.status !== 'resolving') && (
                <button onClick={() => void window.vectrail.clearMediaImportTasks().then(setTasks)} className="vt-hover text-[10.5px]" style={{ color: 'var(--text-dim)' }}>
                  {L('清理已完成', 'Clear finished')}
                </button>
              )}
            </div>
            {tasks.length === 0 ? (
              <div className="py-8 text-center text-[11px]" style={{ color: 'var(--text-faint)' }}>
                {L('下载完成后会自动通过 FFprobe 校验并导入素材库。', 'Completed downloads are verified with FFprobe and imported automatically.')}
              </div>
            ) : (
              tasks.map((task) => {
                const percentage = task.totalBytes ? Math.min(100, Math.round((task.downloadedBytes / task.totalBytes) * 100)) : task.status === 'done' ? 100 : 0;
                return (
                  <div key={task.id} className="p-2.5 rounded-lg space-y-1.5" style={{ background: 'var(--raised)', border: '1px solid var(--stroke)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-medium truncate">{task.title}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        {['resolving', 'downloading', 'merging'].includes(task.status) && (
                          <button onClick={() => void window.vectrail.cancelMediaImportTask(task.id).then(setTasks)} className="vt-hover p-0.5 rounded" style={{ color: 'var(--text-dim)' }}>
                            <Square size={11} />
                          </button>
                        )}
                        {['failed', 'cancelled'].includes(task.status) && (
                          <button onClick={() => void window.vectrail.retryMediaImportTask(task.id).then(setTasks)} className="vt-hover p-0.5 rounded" style={{ color: 'var(--accent)' }}>
                            <RotateCcw size={12} />
                          </button>
                        )}
                        {task.status === 'done' && <CheckCircle2 size={13} style={{ color: '#30D158' }} />}
                        {task.status === 'failed' && <AlertCircle size={13} style={{ color: '#FF453A' }} />}
                      </div>
                    </div>
                    <div className="h-1 rounded-full overflow-hidden" style={{ background: 'var(--well)' }}>
                      <div className="h-full transition-all" style={{ width: `${percentage}%`, background: task.status === 'failed' ? '#FF453A' : task.status === 'done' ? '#30D158' : 'var(--accent)' }} />
                    </div>
                    <div className="flex items-center justify-between text-[10px] mono-num" style={{ color: 'var(--text-faint)' }}>
                      <span>{formatBytes(task.downloadedBytes)} / {task.totalBytes ? formatBytes(task.totalBytes) : '--'} · {percentage}%</span>
                      <span>{task.status === 'downloading' ? `${formatBytes(task.speedBytesPerSec)}/s · ETA ${formatEta(task.etaSeconds)}` : task.status}</span>
                    </div>
                    {task.error && <div className="text-[10px]" style={{ color: '#FF453A' }}>{task.error}</div>}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
