import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FolderOpen,
  Gauge,
  Loader2,
  RefreshCw,
  Square,
  Wrench,
  XCircle,
} from 'lucide-react';
import type {
  DependencyInstallProgress,
  DependencySourceId,
  DependencySpeedResult,
  DoctorReport,
} from '../../shared/dependencyTypes';
import { useI18n } from '../i18n';

interface DependencyCenterPanelProps {
  onDoctorUpdated?: (report: DoctorReport) => void;
}

export const DependencyCenterPanel: React.FC<DependencyCenterPanelProps> = ({ onDoctorUpdated }) => {
  const { L } = useI18n();
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [selectedSource, setSelectedSource] = useState<DependencySourceId>('gyan-official');
  const [speeds, setSpeeds] = useState<Record<string, DependencySpeedResult>>({});
  const [probingSpeed, setProbingSpeed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<DependencyInstallProgress | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [statusError, setStatusError] = useState(false);

  const refreshDoctor = async () => {
    const next = await window.vectrail.depsDoctor();
    setReport(next);
    onDoctorUpdated?.(next);
    if (!next.sources.some((s) => s.id === selectedSource) && next.sources[0]) {
      setSelectedSource(next.sources.find((s) => s.id === 'gyan-official')?.id ?? next.sources[0].id);
    }
  };

  useEffect(() => {
    void refreshDoctor();
    const unsub = window.vectrail.onDepsProgress((ev) => {
      setProgress(ev);
    });
    return () => unsub();
  }, []);

  const handleProbeSpeed = async () => {
    setProbingSpeed(true);
    try {
      const results = await window.vectrail.depsProbeSpeed();
      const map: Record<string, DependencySpeedResult> = {};
      for (const r of results) map[r.sourceId] = r;
      setSpeeds(map);
    } finally {
      setProbingSpeed(false);
    }
  };

  const handleInstall = async () => {
    if (busy) return;
    setStatusMessage('');
    setStatusError(false);
    if (selectedSource === 'offline-import') {
      setBusy(true);
      try {
        const res = await window.vectrail.depsImportOffline();
        if (res) {
          setReport(res.report);
          onDoctorUpdated?.(res.report);
          setStatusMessage(res.message);
          setStatusError(!res.ok);
        }
      } finally {
        setBusy(false);
      }
      return;
    }
    setBusy(true);
    try {
      const res = await window.vectrail.depsInstall(selectedSource);
      setReport(res.report);
      onDoctorUpdated?.(res.report);
      setStatusMessage(res.message);
      setStatusError(!res.ok && !res.cancelled);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
      setStatusError(true);
    } finally {
      setBusy(false);
    }
  };

  const activeCandidate = report?.sources.find((s) => s.id === selectedSource);

  return (
    <div className="space-y-3" data-testid="dependency-center-panel">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[10px] font-semibold tracking-[0.08em]" style={{ color: 'var(--text-dim)' }}>
          {L('依赖检测与下载源中心 (DOCTOR)', 'DEPENDENCY DOCTOR & TOOLCHAIN SOURCES')}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleProbeSpeed()}
            disabled={probingSpeed || busy}
            data-testid="btn-deps-probe-speed"
            className="vt-btn inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] disabled:opacity-40"
            style={{ background: 'var(--button)', color: 'var(--text)' }}
          >
            <Gauge size={11} />
            <span>{probingSpeed ? L('测速中...', 'Probing...') : L('源测速', 'Probe Speed')}</span>
          </button>
          <button
            type="button"
            onClick={() => void refreshDoctor()}
            disabled={busy}
            data-testid="btn-deps-refresh"
            className="vt-btn p-1 rounded disabled:opacity-40"
            style={{ background: 'var(--button)', color: 'var(--text)' }}
            title={L('重新检测环境', 'Rerun Doctor')}
          >
            <RefreshCw size={11} />
          </button>
        </div>
      </div>

      {report && (
        <div
          className="p-2.5 rounded-lg space-y-2"
          style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)' }}
        >
          <div className="flex items-center justify-between text-[10.5px]" style={{ color: 'var(--text-dim)' }}>
            <span>
              {L('平台：', 'Platform: ')}
              <span className="mono-num font-medium" style={{ color: 'var(--text)' }}>{report.platform}</span>
              {report.hwEncoders.length > 0 && ` · GPU: ${report.hwEncoders.join(', ')}`}
            </span>
            {report.freeSpaceMB !== undefined && (
              <span className="mono-num">{report.freeSpaceMB} MB {L('可用', 'free')}</span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {report.items.map((item) => (
              <div
                key={item.id}
                className="flex items-start gap-1.5 p-1.5 rounded text-[10.5px]"
                style={{ background: 'var(--panel)', border: '1px solid var(--stroke)' }}
                title={item.path || item.detail}
              >
                {item.status === 'ready' ? (
                  <CheckCircle2 size={12} className="shrink-0 mt-0.5" style={{ color: '#22A849' }} />
                ) : item.status === 'degraded' ? (
                  <AlertTriangle size={12} className="shrink-0 mt-0.5" style={{ color: '#F59E0B' }} />
                ) : (
                  <XCircle size={12} className="shrink-0 mt-0.5" style={{ color: '#EF4444' }} />
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-medium truncate" style={{ color: 'var(--text)' }}>
                    {L(item.nameZh, item.name)}
                  </div>
                  <div className="text-[9.5px] truncate" style={{ color: 'var(--text-faint)' }}>
                    {L(item.detailZh, item.detail)}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="pt-1.5 space-y-1.5" style={{ borderTop: '1px solid var(--stroke)' }}>
            <div className="text-[10.5px] font-medium" style={{ color: 'var(--text)' }}>
              {L('选择 FFmpeg / FFprobe 获取源（不覆盖用户系统安装）', 'Choose FFmpeg / FFprobe Source (Non-destructive)')}
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <select
                value={selectedSource}
                onChange={(e) => setSelectedSource(e.target.value as DependencySourceId)}
                data-testid="deps-source-select"
                className="flex-1 min-w-[200px] px-2 py-1 rounded text-[11px] outline-none"
                style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
              >
                {report.sources.map((src) => {
                  const sp = speeds[src.id];
                  const speedLabel = sp ? (sp.ok ? ` · ${sp.latencyMs}ms` : ' · failed') : '';
                  return (
                    <option key={src.id} value={src.id} style={{ background: 'var(--panel)', color: 'var(--text)' }}>
                      {L(src.labelZh, src.label)} ({src.estimatedSizeLabel}){speedLabel}
                    </option>
                  );
                })}
              </select>

              {busy ? (
                <button
                  type="button"
                  onClick={() => void window.vectrail.depsCancel()}
                  data-testid="btn-deps-cancel"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold"
                  style={{ background: 'var(--accent)', color: '#FFFFFF' }}
                >
                  <Square size={10} fill="#FFFFFF" stroke="#FFFFFF" />
                  <span>{L('取消', 'Cancel')}</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void handleInstall()}
                    data-testid="btn-deps-install"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold"
                    style={{ background: 'var(--accent)', color: '#FFFFFF' }}
                  >
                    <Download size={11} />
                    <span>{selectedSource === 'offline-import' ? L('选择 .zip', 'Pick .zip') : L('应用 / 安装', 'Install / Use')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const res = await window.vectrail.depsImportOfflineDir();
                        if (res) {
                          setReport(res.report);
                          onDoctorUpdated?.(res.report);
                          setStatusMessage(res.message);
                          setStatusError(!res.ok);
                        }
                      } finally {
                        setBusy(false);
                      }
                    }}
                    data-testid="btn-deps-import-dir"
                    className="vt-btn inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px]"
                    style={{ background: 'var(--button)', color: 'var(--text)' }}
                    title={L('选择本地已有 ffmpeg/bin 目录', 'Select local directory with ffmpeg & ffprobe')}
                  >
                    <FolderOpen size={11} />
                    <span>{L('本地目录', 'Local Folder')}</span>
                  </button>
                </>
              )}
            </div>

            {activeCandidate && (
              <div className="text-[10px] leading-snug space-y-0.5" style={{ color: 'var(--text-dim)' }}>
                <div>{L(activeCandidate.notesZh, activeCandidate.notes)}</div>
                {activeCandidate.isLegacy && (
                  <div className="flex items-center gap-1 text-amber-400">
                    <AlertTriangle size={10} />
                    <span>
                      {L(
                        '兼容提示：6.1.1 为备用旧版且缺少内置 whisper 滤镜；全功能字幕建议使用 Gyan 9.1 或本地 Whisper/云端 ASR。',
                        'Compatibility note: 6.1.1 is a legacy fallback without built-in whisper filter.'
                      )}
                    </span>
                  </div>
                )}
                {!activeCandidate.verifiedOnHost && (
                  <div className="flex items-center gap-1 text-amber-400">
                    <Wrench size={10} />
                    <span>
                      {L(
                        '跨平台提示：该非 Windows 源仅为候选清单，尚未在目标原生系统实机验证。',
                        'Candidate manifest only: not yet verified on native non-Windows hardware.'
                      )}
                    </span>
                  </div>
                )}
              </div>
            )}

            {busy && progress && (
              <div className="space-y-1 pt-1">
                <div className="flex items-center justify-between text-[10px]" style={{ color: 'var(--text-dim)' }}>
                  <span className="inline-flex items-center gap-1">
                    <Loader2 size={10} className="animate-spin" />
                    {progress.message}
                  </span>
                  <span className="mono-num">{progress.percent}%</span>
                </div>
                <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--well)' }}>
                  <div
                    className="h-full transition-all"
                    style={{ width: `${Math.max(4, progress.percent)}%`, background: 'var(--accent)' }}
                  />
                </div>
              </div>
            )}

            {statusMessage && !busy && (
              <div
                className="text-[10.5px] pt-0.5"
                style={{ color: statusError ? '#F87171' : '#22A849' }}
              >
                {statusMessage}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
