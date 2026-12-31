import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Clock,
  Eye,
  Film,
  History,
  Layers,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Radio,
  Sun,
} from 'lucide-react';
import type { ReviewEnvelope } from '../shared/reviewTypes';
import { clipEnd, clipName, formatTimecode, nearestEditPoint, projectDuration, trackLabel } from '../shared/project';
import { AppThemeName, THEMES } from '../shared/themes';
import { AudioMixer } from './engine/audioMixer';
import { setMediaUrlResolver, setTextFileReader } from './engine/mediaUrl';
import { ViewerScreen } from './components/ViewerScreen';
import { TimelinePanel } from './components/TimelinePanel';
import { useI18n } from './i18n';

const ASSET_PREFIX = 'vectrail-asset://';
const LUT_PREFIX = 'vectrail-lut://';

function configureBrowserMediaBridge(token: string): void {
  const q = encodeURIComponent(token);
  setMediaUrlResolver((filePath: string) => {
    if (filePath.startsWith(ASSET_PREFIX)) {
      const id = filePath.slice(ASSET_PREFIX.length);
      return `/api/media/${encodeURIComponent(id)}?token=${q}`;
    }
    if (filePath.startsWith('/api/')) return filePath;
    return `about:blank`;
  });
  setTextFileReader(async (filePath: string) => {
    if (!filePath.startsWith(LUT_PREFIX)) return undefined;
    const id = filePath.slice(LUT_PREFIX.length);
    try {
      const res = await fetch(`/api/lut/${encodeURIComponent(id)}?token=${q}`);
      return res.ok ? await res.text() : undefined;
    } catch {
      return undefined;
    }
  });
}

function applyThemeVariables(theme: AppThemeName): void {
  const pal = THEMES[theme] ?? THEMES.dark;
  const root = document.documentElement.style;
  root.setProperty('--bg', pal.bg);
  root.setProperty('--panel', pal.panel);
  root.setProperty('--lane', pal.lane);
  root.setProperty('--lane-alt', pal.laneAlt);
  root.setProperty('--raised', pal.raised);
  root.setProperty('--field', pal.field);
  root.setProperty('--stroke', pal.stroke);
  root.setProperty('--hover', pal.hover);
  root.setProperty('--text', pal.text);
  root.setProperty('--text-dim', pal.textDim);
  root.setProperty('--text-faint', pal.textFaint);
  root.setProperty('--on-text', pal.onText);
  root.setProperty('--accent', pal.accent);
  root.setProperty('--video', pal.video);
  root.setProperty('--audio', pal.audio);
  root.setProperty('--text-clip', pal.textClip);
  root.setProperty('--clip-stroke', pal.clipStroke);
  root.setProperty('--hint', pal.hint);
  root.setProperty('--well', pal.well);
  root.setProperty('--control', pal.control);
  root.setProperty('--button', pal.button);
  root.setProperty('--button-hover', pal.buttonHover);
  root.setProperty('--transport', pal.transport);
  root.setProperty('--outline', pal.outline);
  root.setProperty('--meter-low', pal.meterLow);
  root.setProperty('--chip', pal.chip);
  root.setProperty('--sheet', pal.sheet);
  root.setProperty('--sheet-field', pal.sheetField);
  root.setProperty('--sheet-field-hover', pal.sheetFieldHover);
  root.setProperty('--sheet-field-stroke', pal.sheetFieldStroke);
  root.setProperty('--sheet-label', pal.sheetLabel);
}

export const ReviewApp: React.FC = () => {
  const { locale, toggleLocale, L } = useI18n();
  const token = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('token')?.trim() ?? '';
  }, []);

  useLayoutEffect(() => {
    configureBrowserMediaBridge(token);
  }, [token]);

  const [theme, setTheme] = useState<AppThemeName>('dark');
  useLayoutEffect(() => {
    applyThemeVariables(theme);
  }, [theme]);

  const [envelope, setEnvelope] = useState<ReviewEnvelope | null>(null);
  const [sseStatus, setSseStatus] = useState<'connecting' | 'live' | 'reconnecting' | 'error'>('connecting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [followAgent, setFollowAgent] = useState(true);
  const [showStrip, setShowStrip] = useState(true);
  const [skim, setSkim] = useState(false);
  const [skimTime, setSkimTime] = useState<number | null>(null);
  const [zoomPx, setZoomPx] = useState(56);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerTab, setDrawerTab] = useState<'activity' | 'clips' | 'history'>('activity');
  const [meter, setMeter] = useState({ left: 0, right: 0 });

  const mixerRef = useRef<AudioMixer | null>(null);
  if (!mixerRef.current) mixerRef.current = new AudioMixer();
  const livePlayheadRef = useRef<number>(0);
  const liveMeterRef = useRef<{ left: number; right: number }>({ left: 0, right: 0 });
  const envelopeRef = useRef<ReviewEnvelope | null>(null);
  envelopeRef.current = envelope;
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const followAgentRef = useRef(followAgent);
  followAgentRef.current = followAgent;
  const lastRevisionRef = useRef<number>(0);

  if (!playing) {
    livePlayheadRef.current = playhead;
  }

  useEffect(() => {
    if (!token) {
      setSseStatus('error');
      setErrorMsg(L('缺少只读审片令牌 (?token=...)。请打开 CLI 输出的完整 URL。', 'Missing review session token (?token=...). Open the full URL printed by the CLI.'));
      return;
    }

    let cancelled = false;
    const encoded = encodeURIComponent(token);

    const applyEnvelope = (next: ReviewEnvelope) => {
      if (cancelled) return;
      const prevRev = lastRevisionRef.current;
      lastRevisionRef.current = next.revision;
      setEnvelope(next);
      setErrorMsg(null);

      const dur = Math.max(0.1, projectDuration(next.snapshot.project));
      if (next.revision !== prevRev && !playingRef.current) {
        const cursorTime = next.snapshot.agentCursor?.time;
        if (followAgentRef.current && typeof cursorTime === 'number' && Number.isFinite(cursorTime)) {
          const clamped = Math.min(dur, Math.max(0, cursorTime));
          livePlayheadRef.current = clamped;
          setPlayhead(clamped);
        } else {
          setPlayhead((cur) => Math.min(dur, Math.max(0, cur)));
        }
      }
      if (next.snapshot.agentCursor?.clipID && followAgentRef.current) {
        setSelectedIds([next.snapshot.agentCursor.clipID]);
      }
      document.title = `Vectrail Review — ${next.projectTitle} (rev #${next.revision})`;
    };

    void fetch(`/api/review/snapshot?token=${encoded}`, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || `HTTP ${res.status}`);
        }
        return (await res.json()) as ReviewEnvelope;
      })
      .then((initial) => applyEnvelope(initial))
      .catch((err: unknown) => {
        if (cancelled) return;
        setSseStatus('error');
        setErrorMsg(err instanceof Error ? err.message : String(err));
      });

    const es = new EventSource(`/api/review/events?token=${encoded}`);
    es.onopen = () => {
      if (!cancelled) setSseStatus('live');
    };
    es.addEventListener('snapshot', (ev: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(ev.data) as ReviewEnvelope;
        setSseStatus('live');
        applyEnvelope(parsed);
      } catch {
        // ignore malformed SSE frame
      }
    });
    es.onerror = () => {
      if (!cancelled) setSseStatus('reconnecting');
    };

    return () => {
      cancelled = true;
      es.close();
    };
  }, [token, L]);

  useEffect(() => {
    if (!playing) {
      mixerRef.current?.pauseAll();
      liveMeterRef.current = { left: 0, right: 0 };
      setMeter({ left: 0, right: 0 });
      return;
    }
    let last = performance.now();
    let curTime = livePlayheadRef.current;
    let raf = 0;

    const tick = (now: number) => {
      const snap = envelopeRef.current?.snapshot;
      if (!snap) return;
      const dt = (now - last) / 1000;
      last = now;
      const dur = Math.max(0.1, projectDuration(snap.project));
      curTime += dt;
      if (curTime >= dur) {
        if (loop) {
          curTime = snap.project.playRange?.in ?? 0;
        } else {
          livePlayheadRef.current = dur;
          setPlayhead(dur);
          setPlaying(false);
          return;
        }
      }
      livePlayheadRef.current = curTime;
      const m = mixerRef.current?.sync(snap.project, curTime, true, snap.waveforms) ?? { left: 0, right: 0 };
      liveMeterRef.current = m;
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      setPlayhead(curTime);
    };
  }, [playing, loop]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const snap = envelopeRef.current?.snapshot;
      if (!snap) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPlaying(false);
        setPlayhead((t) => Math.max(0, t - 1 / snap.project.fps));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPlaying(false);
        setPlayhead((t) => Math.min(projectDuration(snap.project), t + 1 / snap.project.fps));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const seekTo = (t: number) => {
    const dur = envelope ? Math.max(0.1, projectDuration(envelope.snapshot.project)) : 1;
    const clamped = Math.min(dur, Math.max(0, t));
    livePlayheadRef.current = clamped;
    setPlayhead(clamped);
  };

  const handleZoomToFit = () => {
    if (!envelope) return;
    const dur = Math.max(1, projectDuration(envelope.snapshot.project));
    const avail = Math.max(320, window.innerWidth - (drawerOpen ? 320 : 0) - 140);
    setZoomPx(Math.min(240, Math.max(12, Math.floor(avail / dur))));
  };

  if (errorMsg && !envelope) {
    return (
      <div className="w-full h-full flex items-center justify-center p-6" style={{ background: 'var(--bg)', color: 'var(--text)' }}>
        <div className="max-w-md w-full rounded-xl p-5" style={{ background: 'var(--panel)', border: '1px solid var(--stroke)' }}>
          <div className="text-[14px] font-semibold mb-1.5" style={{ color: 'var(--accent)' }}>
            Vectrail Live Review
          </div>
          <div className="text-[12px] leading-relaxed" style={{ color: 'var(--text-dim)' }}>
            {errorMsg}
          </div>
        </div>
      </div>
    );
  }

  if (!envelope) {
    return (
      <div className="w-full h-full flex items-center justify-center" style={{ background: 'var(--bg)', color: 'var(--text-dim)' }}>
        {L('正在连接 Vectrail 本地实时审片服务...', 'Connecting to Vectrail local live review daemon...')}
      </div>
    );
  }

  const snap = envelope.snapshot;
  const project = snap.project;
  const selectedClip = project.clips.find((c) => c.id === selectedIds[0]);
  const activeExport = snap.exports.find((j) => j.status === 'running') ?? snap.exports[snap.exports.length - 1];
  const dur = projectDuration(project);
  const missingCount = snap.missingAssetIds?.length ?? 0;
  const visibleError = snap.lastSaveError || snap.lastRecoveryError;

  return (
    <div data-testid="vectrail-review-app" className="w-full h-full flex flex-col" style={{ background: 'var(--bg)', color: 'var(--text)' }}>
      {/* Review Status Header */}
      <header
        className="h-10 shrink-0 px-3 flex items-center justify-between gap-3"
        style={{ background: 'var(--panel)', borderBottom: '1px solid var(--stroke)' }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-semibold shrink-0"
            style={{ background: 'rgba(255, 74, 28, 0.16)', color: 'var(--accent)' }}
          >
            <Eye size={11} />
            VECTRAIL REVIEW
          </span>
          <span className="text-[12px] font-semibold truncate" data-testid="review-project-title">
            {envelope.projectTitle}
            {snap.isDirty ? ' *' : ''}
          </span>
          {envelope.projectFileName && (
            <span className="text-[11px] truncate hidden sm:inline" style={{ color: 'var(--text-faint)' }}>
              ({envelope.projectFileName})
            </span>
          )}
          <span
            data-testid="review-revision"
            className="mono-num px-2 py-0.5 rounded text-[10.5px] shrink-0"
            style={{ background: 'var(--raised)', border: '1px solid var(--stroke)', color: 'var(--text-dim)' }}
          >
            rev #{envelope.revision}
          </span>
          <span
            data-testid="review-sse-status"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0"
            style={{
              background: sseStatus === 'live' ? 'rgba(48, 209, 88, 0.14)' : 'rgba(255, 159, 10, 0.15)',
              color: sseStatus === 'live' ? '#30D158' : '#FF9F0A',
            }}
          >
            <Radio size={10} />
            {sseStatus === 'live'
              ? L('实时同步', 'LIVE')
              : sseStatus === 'reconnecting'
              ? L('重连中', 'RECONNECTING')
              : L('连接中', 'CONNECTING')}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {missingCount > 0 && (
            <span
              data-testid="review-missing-pill"
              className="mono-num inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-medium"
              style={{ background: 'rgba(255, 159, 10, 0.16)', color: '#FF9F0A', border: '1px solid rgba(255, 159, 10, 0.35)' }}
            >
              {L(`缺失媒体: ${missingCount}`, `Missing media: ${missingCount}`)}
            </span>
          )}
          {visibleError && (
            <span
              data-testid="review-error-pill"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-medium max-w-xs truncate"
              style={{ background: 'rgba(255, 69, 58, 0.16)', color: '#FF453A', border: '1px solid rgba(255, 69, 58, 0.35)' }}
              title={visibleError}
            >
              {visibleError}
            </span>
          )}
          {snap.agentCursor && (
            <span
              data-testid="review-agent-cursor"
              className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10.5px]"
              style={{ background: 'rgba(48, 209, 88, 0.12)', color: '#30D158' }}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[#30D158]" />
              {snap.agentCursor.name}
              {snap.agentCursor.activity ? ` · ${snap.agentCursor.activity}` : ''}
            </span>
          )}
          {activeExport && (
            <span
              data-testid="review-export-pill"
              className="mono-num inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10.5px]"
              style={{ background: 'var(--raised)', border: '1px solid var(--stroke)', color: 'var(--text-dim)' }}
            >
              {activeExport.status === 'done' && <CheckCircle2 size={11} style={{ color: '#30D158' }} />}
              {activeExport.status === 'running'
                ? `${L('导出中', 'Exporting')} ${Math.round(activeExport.progress * 100)}%`
                : `${activeExport.file} · ${activeExport.status}`}
            </span>
          )}
          <span className="mono-num text-[11px] hidden lg:inline" style={{ color: 'var(--text-dim)' }}>
            {project.assets.length} {L('素材', 'assets')} · {project.clips.length} {L('片段', 'clips')} · {formatTimecode(dur, project.fps, true)}
          </span>
          <button
            type="button"
            onClick={() => setFollowAgent((v) => !v)}
            className="vt-hover px-2 py-1 rounded text-[10.5px] font-medium"
            style={{
              background: followAgent ? 'rgba(255, 74, 28, 0.14)' : 'var(--raised)',
              color: followAgent ? 'var(--accent)' : 'var(--text-dim)',
              border: `1px solid ${followAgent ? 'var(--accent)' : 'var(--stroke)'}`,
            }}
            title={L('随 Agent 编辑位置自动跳转播放头', 'Auto-follow playhead to latest CLI/Agent edit')}
          >
            {L('跟随编辑', 'Follow Agent')}
          </button>
          <button
            type="button"
            onClick={toggleLocale}
            className="vt-hover px-2 py-1 rounded text-[10.5px]"
            style={{ background: 'var(--raised)', color: 'var(--text-dim)', border: '1px solid var(--stroke)' }}
          >
            {locale === 'zh' ? 'EN' : '中文'}
          </button>
          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            className="vt-hover p-1.5 rounded"
            style={{ background: 'var(--raised)', color: 'var(--text-dim)', border: '1px solid var(--stroke)' }}
            title={L('切换明暗主题', 'Toggle Light/Dark Theme')}
          >
            {theme === 'light' ? <Moon size={12} /> : <Sun size={12} />}
          </button>
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            className="vt-hover p-1.5 rounded"
            style={{ background: 'var(--raised)', color: 'var(--text-dim)', border: '1px solid var(--stroke)' }}
            title={L('切换进度与属性面板', 'Toggle Activity & Inspector Drawer')}
          >
            {drawerOpen ? <PanelRightClose size={12} /> : <PanelRightOpen size={12} />}
          </button>
        </div>
      </header>

      {/* Main Stage: Viewer + Read-only Activity/Inspector Drawer */}
      <div className="flex-1 flex min-h-0">
        <div className="flex-1 flex min-w-0 min-h-0">
          <ViewerScreen
            readOnly
            project={project}
            playhead={playhead}
            livePlayheadRef={livePlayheadRef}
            liveMeterRef={liveMeterRef}
            playing={playing}
            loop={loop}
            meter={meter}
            transcripts={snap.transcripts ?? {}}
            scrubStrips={snap.scrubStrips}
            selectedClip={selectedClip}
            skimTime={skim ? skimTime : null}
            onTogglePlay={() => setPlaying((p) => !p)}
            onSeek={(t) => {
              setPlaying(false);
              seekTo(t);
            }}
            onStep={(frames) => {
              setPlaying(false);
              seekTo((playing ? livePlayheadRef.current : playhead) + frames / Math.max(1, project.fps));
            }}
            onJumpEdit={(forward) => {
              const cur = playing ? livePlayheadRef.current : playhead;
              const target = nearestEditPoint(project, cur, forward);
              if (target !== undefined) {
                setPlaying(false);
                seekTo(target);
              }
            }}
            onToggleLoop={() => setLoop((l) => !l)}
            onImport={() => {}}
          />
        </div>

        {drawerOpen && (
          <aside
            data-testid="review-drawer"
            className="w-80 shrink-0 flex flex-col min-h-0"
            style={{ background: 'var(--panel)', borderLeft: '1px solid var(--stroke)' }}
          >
            <div className="flex items-center gap-1 p-1.5 shrink-0" style={{ borderBottom: '1px solid var(--stroke)' }}>
              {(
                [
                  { id: 'activity', icon: Activity, label: L('实时动态', 'Activity') },
                  { id: 'clips', icon: Layers, label: L('片段', 'Clips') },
                  { id: 'history', icon: History, label: L('历史', 'History') },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = drawerTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setDrawerTab(tab.id)}
                    className="flex-1 inline-flex items-center justify-center gap-1 py-1 rounded text-[11px] font-medium"
                    style={{
                      background: active ? 'var(--raised)' : 'transparent',
                      color: active ? 'var(--text)' : 'var(--text-dim)',
                    }}
                  >
                    <Icon size={11} />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
              {drawerTab === 'activity' && (
                <>
                  {envelope.activity.length === 0 ? (
                    <div className="text-[11px] p-3 rounded-lg" style={{ background: 'var(--field)', color: 'var(--text-faint)' }}>
                      {L('暂无 CLI 操作记录。在终端执行命令后这里会实时显示。', 'No CLI actions yet. Commands run in the terminal appear here live.')}
                    </div>
                  ) : (
                    envelope.activity.map((ev) => (
                      <div
                        key={ev.id}
                        className="p-2 rounded-lg text-[11px]"
                        style={{ background: 'var(--field)', border: '1px solid var(--stroke)' }}
                      >
                        <div className="flex items-center justify-between gap-2 mb-0.5">
                          <span className="font-semibold truncate" style={{ color: ev.status === 'error' ? '#FF453A' : 'var(--accent)' }}>
                            {ev.command}
                          </span>
                          <span className="mono-num text-[10px]" style={{ color: 'var(--text-faint)' }}>
                            rev #{ev.revision}
                          </span>
                        </div>
                        <div className="text-[11px] leading-snug" style={{ color: 'var(--text-dim)' }}>
                          {ev.summary}
                        </div>
                      </div>
                    ))
                  )}
                </>
              )}

              {drawerTab === 'clips' && (
                <>
                  {project.clips.length === 0 ? (
                    <div className="text-[11px] p-3 rounded-lg" style={{ background: 'var(--field)', color: 'var(--text-faint)' }}>
                      {L('时间线尚无片段。', 'Timeline has no clips yet.')}
                    </div>
                  ) : (
                    project.clips.map((c) => {
                      const isSel = selectedIds.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setSelectedIds([c.id]);
                            setPlaying(false);
                            seekTo(c.start);
                          }}
                          className="w-full text-left p-2 rounded-lg text-[11px] transition-colors"
                          style={{
                            background: isSel ? 'var(--raised)' : 'var(--field)',
                            border: `1px solid ${isSel ? 'var(--accent)' : 'var(--stroke)'}`,
                          }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium truncate inline-flex items-center gap-1">
                              <Film size={11} style={{ color: 'var(--accent)' }} />
                              {clipName(project, c)}
                            </span>
                            <span className="mono-num text-[10px]" style={{ color: 'var(--text-dim)' }}>
                              {trackLabel(project, c.trackID)}
                            </span>
                          </div>
                          <div className="mono-num text-[10px] mt-1 flex items-center gap-2" style={{ color: 'var(--text-faint)' }}>
                            <span>{c.start.toFixed(2)}s - {clipEnd(c).toFixed(2)}s</span>
                            <span>({c.duration.toFixed(2)}s)</span>
                            {c.openDesignMotion && <span style={{ color: 'var(--accent)' }}>{c.openDesignMotion.presetId}</span>}
                          </div>
                        </button>
                      );
                    })
                  )}
                </>
              )}

              {drawerTab === 'history' && (
                <>
                  <div className="flex items-center justify-between text-[10.5px] px-1" style={{ color: 'var(--text-dim)' }}>
                    <span>{L(`可撤销步数: ${snap.actionHistory.length}`, `Undo steps: ${snap.actionHistory.length}`)}</span>
                    <span>{snap.canRedo ? L('可重做', 'Redo ready') : ''}</span>
                  </div>
                  {snap.actionHistory.length === 0 ? (
                    <div className="text-[11px] p-3 rounded-lg" style={{ background: 'var(--field)', color: 'var(--text-faint)' }}>
                      {L('暂无历史版本快照。', 'No undo history entries yet.')}
                    </div>
                  ) : (
                    [...snap.actionHistory].reverse().map((h) => (
                      <div
                        key={h.id}
                        className="p-2 rounded-lg text-[11px]"
                        style={{ background: 'var(--field)', border: '1px solid var(--stroke)' }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium truncate">{h.label}</span>
                          <span className="mono-num text-[10px] inline-flex items-center gap-1" style={{ color: 'var(--text-faint)' }}>
                            <Clock size={10} />
                            #{h.index + 1}
                          </span>
                        </div>
                        <div className="text-[10px] mt-0.5" style={{ color: 'var(--text-dim)' }}>
                          {h.actor} · {h.role}{h.toolName ? ` · ${h.toolName}` : ''}
                        </div>
                      </div>
                    ))
                  )}
                </>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Original Vectrail Timeline in Read-Only Review Mode */}
      <TimelinePanel
        readOnly
        project={project}
        playhead={playhead}
        livePlayheadRef={livePlayheadRef}
        playing={playing}
        selectedIds={selectedIds}
        theme={theme}
        tool="select"
        snapping={false}
        sticky={false}
        showStrip={showStrip}
        skim={skim}
        zoomPx={zoomPx}
        height={260}
        thumbs={snap.thumbs}
        waveforms={snap.waveforms}
        agentCursor={snap.agentCursor}
        onSetTool={() => {}}
        onToggleSnap={() => {}}
        onToggleSticky={() => {}}
        onToggleStrip={() => setShowStrip((s) => !s)}
        onToggleSkim={() => setSkim((s) => !s)}
        onSetZoom={setZoomPx}
        onZoomToFit={handleZoomToFit}
        onSeek={(t) => {
          setPlaying(false);
          seekTo(t);
        }}
        onSkimTime={setSkimTime}
        onSelectClips={setSelectedIds}
        onMutate={() => {}}
        onSplitAtPlayhead={() => {}}
        onDeleteSelected={() => {}}
        onAddText={() => {}}
        onAddMarker={() => {}}
        onAutoEdit={() => {}}
      />
    </div>
  );
};
