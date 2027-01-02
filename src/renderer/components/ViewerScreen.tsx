import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  Film,
  Grid,
  Maximize2,
  Pause,
  Play,
  Plus,
  Repeat,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import { Clip, MediaAsset, Project, ScrubStripInfo, Transcript, ViewerGuideMode } from '../../shared/types';
import { clipEnd, formatTimecode, parseTimecode, projectDuration } from '../../shared/project';
import { PreviewCompositor } from '../engine/compositor';
import { clampPreviewTime } from '../engine/previewPlayback';
import { useI18n } from '../i18n';

export interface PinnedSourceState {
  asset: MediaAsset;
  time: number;
  inTime?: number;
  outTime?: number;
}

interface ViewerScreenProps {
  project: Project;
  playhead: number;
  livePlayheadRef?: React.MutableRefObject<number>;
  liveMeterRef?: React.MutableRefObject<{ left: number; right: number }>;
  playing: boolean;
  loop: boolean;
  meter: { left: number; right: number };
  transcripts: Record<string, Transcript>;
  scrubStrips?: Record<string, ScrubStripInfo>;
  selectedClip?: Clip;
  shuttleRate?: number;
  skimTime?: number | null;
  sourcePreview?: { asset: MediaAsset; time: number } | null;
  pinnedSource?: PinnedSourceState | null;
  onChangePinnedSource?: (next: PinnedSourceState | null) => void;
  onInsertSourceRange?: (asset: MediaAsset, inTime?: number, outTime?: number) => void;
  onMutate?: (fn: (p: Project) => void, recordHistory?: boolean) => void;
  onTogglePlay: () => void;
  onSeek: (t: number) => void;
  onStep: (frames: number) => void;
  onJumpEdit?: (forward: boolean) => void;
  onToggleLoop: () => void;
  onImport: () => void;
  readOnly?: boolean;
  /** Only the playback strip may cross the Magic interaction shield. */
  playbackAboveMagicLock?: boolean;
}

export const ViewerScreen: React.FC<ViewerScreenProps> = ({
  project,
  playhead,
  livePlayheadRef,
  liveMeterRef,
  playing,
  loop,
  meter,
  transcripts,
  scrubStrips,
  selectedClip,
  shuttleRate = 1,
  skimTime = null,
  sourcePreview = null,
  pinnedSource = null,
  onChangePinnedSource,
  onInsertSourceRange,
  onMutate,
  onTogglePlay,
  onSeek,
  onStep,
  onJumpEdit,
  onToggleLoop,
  onImport,
  readOnly = false,
  playbackAboveMagicLock = false,
}) => {
  const { L } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const compositorRef = useRef<PreviewCompositor | null>(null);
  const timecodeRef = useRef<HTMLSpanElement | null>(null);
  const seekRef = useRef<HTMLInputElement | null>(null);
  const draggingSeekRef = useRef(false);
  const playbackTimeRef = useRef<HTMLSpanElement | null>(null);
  const playbackAnchorRef = useRef<HTMLDivElement | null>(null);
  const playbackPortalRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    draggingSeekRef.current = false;
    if (!playbackAboveMagicLock) return;
    // Track the real anchor during dock transitions without rerendering the editor.
    let raf = 0;
    const sync = () => {
      const anchor = playbackAnchorRef.current, portal = playbackPortalRef.current;
      if (!anchor || !portal) return;
      const r = anchor.getBoundingClientRect();
      portal.style.left = r.left + 'px'; portal.style.top = r.top + 'px';
      portal.style.width = r.width + 'px'; portal.style.height = r.height + 'px';
      portal.style.visibility = r.width > 0 && r.height > 0 ? 'visible' : 'hidden';
      raf = requestAnimationFrame(sync);
    };
    sync(); return () => cancelAnimationFrame(raf);
  }, [playbackAboveMagicLock]);
  const meterBarRefs = useRef<[HTMLDivElement | null, HTMLDivElement | null]>([null, null]);
  const [editingTime, setEditingTime] = useState(false);
  const [timeInput, setTimeInput] = useState('');
  const [snapGuides, setSnapGuides] = useState<{ x: boolean; y: boolean }>({ x: false, y: false });
  const [viewerZoom, setViewerZoom] = useState<number | null>(null);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [guideMenuOpen, setGuideMenuOpen] = useState(false);
  const guideMode: ViewerGuideMode = project.viewerGuides ?? 'off';
  const activeSource = sourcePreview ?? (!playing ? pinnedSource : null);
  const dur = Math.max(0, projectDuration(project));
  const viewTime = clampPreviewTime(!playing && !activeSource && skimTime !== null ? skimTime : playhead,dur);
  const latestRef = useRef({ project, playhead: viewTime, transcripts, activeSource, dur });
  latestRef.current = { project, playhead: viewTime, transcripts, activeSource, dur };

  if (!compositorRef.current) compositorRef.current = new PreviewCompositor();

  useEffect(() => {
    compositorRef.current?.setScrubStrips(scrubStrips ?? {});
  }, [scrubStrips]);

  useEffect(() => {
    return () => compositorRef.current?.dispose();
  }, []);

  useEffect(() => {
    let raf = 0;
    let readyRaf = 0;
    compositorRef.current?.setOnReady(() => {
      cancelAnimationFrame(readyRaf);
      readyRaf = requestAnimationFrame(() => {
        const canvas = canvasRef.current;
        const latest = latestRef.current;
        if (!canvas || !compositorRef.current) return;
        if (latest.activeSource) {
          compositorRef.current.renderSourcePreview(canvas, latest.activeSource.asset, latest.activeSource.time);
        } else {
          const t = playing && livePlayheadRef ? livePlayheadRef.current : latest.playhead;
          compositorRef.current.renderFrame(canvas, latest.project, t, latest.transcripts, playing);
        }
      });
    });
    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(readyRaf);
    };
  }, [playing, livePlayheadRef]);

  // Uninterrupted 60fps render loop during active playback (does not tear down on playhead state updates).
  useEffect(() => {
    if (!playing || activeSource) return;
    let raf = 0;
    let lastTimecode = '';
    const loopFrame = () => {
      const canvas = canvasRef.current;
      const latest = latestRef.current;
      if (canvas && compositorRef.current) {
        const t = livePlayheadRef ? livePlayheadRef.current : latest.playhead;
        compositorRef.current.syncMediaElements(latest.project, t, true);
        compositorRef.current.renderFrame(canvas, latest.project, t, latest.transcripts, true);
        const shown = clampPreviewTime(t, latest.dur);
        if (seekRef.current && !draggingSeekRef.current) seekRef.current.value = String(shown);
        if (playbackTimeRef.current) playbackTimeRef.current.textContent = formatTimecode(shown, latest.project.fps);
        if (timecodeRef.current) {
          const formatted = formatTimecode(t, latest.project.fps);
          if (formatted !== lastTimecode) {
            lastTimecode = formatted;
            timecodeRef.current.textContent = formatted;
          }
        }
        if (liveMeterRef) {
          const m = liveMeterRef.current;
          const levels: [number, number] = [m.left, m.right];
          for (let i = 0; i < 2; i++) {
            const bar = meterBarRefs.current[i];
            if (!bar) continue;
            const lvl = levels[i];
            bar.style.width = `${Math.min(100, Math.round(lvl * 100))}%`;
            bar.style.background = lvl > 0.9 ? 'var(--accent)' : 'var(--meter-low)';
          }
        }
      }
      raf = requestAnimationFrame(loopFrame);
    };
    raf = requestAnimationFrame(loopFrame);
    return () => cancelAnimationFrame(raf);
  }, [playing, activeSource, livePlayheadRef, liveMeterRef]);

  // Immediate single-frame draw when paused, skimming, previewing source clips, or mutating the timeline.
  useEffect(() => {
    if (playing && !activeSource) return;
    const canvas = canvasRef.current;
    if (!canvas || !compositorRef.current) return;
    if (activeSource) {
      compositorRef.current.renderSourcePreview(canvas, activeSource.asset, activeSource.time);
    } else {
      compositorRef.current.syncMediaElements(project, viewTime, false);
      compositorRef.current.renderFrame(canvas, project, viewTime, transcripts, false);
    }
  }, [project, viewTime, playing, transcripts, activeSource, scrubStrips]);

  const maxPreviewLongSide = 1920;
  const previewScale = Math.min(1, maxPreviewLongSide / Math.max(1, project.width, project.height));
  const canvasW = Math.max(2, Math.round(project.width * previewScale));
  const canvasH = Math.max(2, Math.round(project.height * previewScale));

  const scrubValue = clampPreviewTime(playing && livePlayheadRef ? livePlayheadRef.current : playhead, dur);
  useLayoutEffect(() => {
    if (seekRef.current && !draggingSeekRef.current) seekRef.current.value = String(scrubValue);
  }, [scrubValue, dur, playbackAboveMagicLock]);
  const hasClips = project.clips.length > 0;
  const gizmoClip =
    !activeSource &&
    selectedClip &&
    selectedClip.kind !== 'audio' &&
    playhead >= selectedClip.start - 1e-4 &&
    playhead <= clipEnd(selectedClip) + 1e-4
      ? selectedClip
      : undefined;

  const startTransformDrag = (mode: 'move' | 'scale', e: React.MouseEvent) => {
    if (!gizmoClip || !canvasRef.current || !onMutate) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = canvasRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const isText = gizmoClip.kind === 'text';
    const initX = isText ? gizmoClip.text?.x ?? 0.5 : gizmoClip.transform?.x ?? 0;
    const initY = isText ? gizmoClip.text?.y ?? 0.5 : gizmoClip.transform?.y ?? 0;
    const initScale = isText ? (gizmoClip.text?.size ?? 110) / 110 : gizmoClip.transform?.scale ?? 1;
    const initCenterPxX = rect.left + (isText ? initX : 0.5 + initX) * rect.width;
    const initCenterPxY = rect.top + (isText ? initY : 0.5 + initY) * rect.height;
    const initDist = Math.max(12, Math.hypot(startX - initCenterPxX, startY - initCenterPxY));

    const applyDelta = (clientX: number, clientY: number, recordHistory: boolean) => {
      if (mode === 'move') {
        let nx = initX + (clientX - startX) / rect.width;
        let ny = initY + (clientY - startY) / rect.height;
        const centerTarget = isText ? 0.5 : 0;
        const snapX = Math.abs(nx - centerTarget) < 0.018;
        const snapY = Math.abs(ny - centerTarget) < 0.018;
        if (snapX) nx = centerTarget;
        if (snapY) ny = centerTarget;
        setSnapGuides({ x: snapX, y: snapY });
        onMutate((p) => {
          const target = p.clips.find((c) => c.id === gizmoClip.id);
          if (!target) return;
          if (target.kind === 'text' && target.text) {
            target.text = {
              ...target.text,
              x: Math.round(Math.min(1, Math.max(0, nx)) * 1000) / 1000,
              y: Math.round(Math.min(1, Math.max(0, ny)) * 1000) / 1000,
            };
          } else {
            target.transform = {
              ...(target.transform ?? { scale: 1, x: 0, y: 0 }),
              x: Math.round(nx * 1000) / 1000,
              y: Math.round(ny * 1000) / 1000,
            };
          }
        }, recordHistory);
      } else {
        const dist = Math.max(8, Math.hypot(clientX - initCenterPxX, clientY - initCenterPxY));
        const nextScale = Math.min(6, Math.max(0.1, initScale * (dist / initDist)));
        onMutate((p) => {
          const target = p.clips.find((c) => c.id === gizmoClip.id);
          if (!target) return;
          if (target.kind === 'text' && target.text) {
            target.text = {
              ...target.text,
              size: Math.round(Math.min(360, Math.max(20, nextScale * 110))),
            };
          } else {
            target.transform = {
              ...(target.transform ?? { scale: 1, x: 0, y: 0 }),
              scale: Math.round(nextScale * 100) / 100,
            };
          }
        }, recordHistory);
      }
    };

    const onMove = (ev: MouseEvent) => applyDelta(ev.clientX, ev.clientY, false);
    const onUp = (ev: MouseEvent) => {
      setSnapGuides({ x: false, y: false });
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 1.5) {
        applyDelta(startX, startY, false);
        applyDelta(ev.clientX, ev.clientY, true);
      }
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleFullscreen = () => {
    if (!containerRef.current) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void containerRef.current.requestFullscreen();
  };

  const gizmoBox = (() => {
    if (!gizmoClip) return null;
    if (gizmoClip.kind === 'text') {
      const scale = Math.min(1.4, Math.max(0.2, (gizmoClip.text?.size ?? 110) / 260));
      const cx = (gizmoClip.text?.x ?? 0.5) * 100;
      const cy = (gizmoClip.text?.y ?? 0.5) * 100;
      const bw = Math.min(92, Math.max(20, scale * 54));
      const bh = Math.min(70, Math.max(10, scale * 22));
      return { left: cx - bw / 2, top: cy - bh / 2, width: bw, height: bh };
    }
    const sc = gizmoClip.transform?.scale ?? 1;
    const cx = (0.5 + (gizmoClip.transform?.x ?? 0)) * 100;
    const cy = (0.5 + (gizmoClip.transform?.y ?? 0)) * 100;
    const bw = Math.min(100, Math.max(8, sc * 100));
    const bh = Math.min(100, Math.max(8, sc * 100));
    return { left: cx - bw / 2, top: cy - bh / 2, width: bw, height: bh };
  })();

  const playbackStrip = (
    <div data-preview-transport-lock-safe="" role="group" aria-label={L('预览播放控制','Preview playback controls')}
      onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation(); }}
      onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); }}
      className="flex items-center gap-2 min-w-0 h-full px-3"
      style={{background:'var(--transport)', borderRadius:8}}>
      <button
            onClick={onTogglePlay}
            disabled={!dur}
            aria-label={playing ? L('暂停 (Space)', 'Pause (Space)') : L('播放 (Space)', 'Play (Space)')}
            aria-pressed={playing}
            data-testid="btn-play-pause"
            className="w-8 h-8 rounded-full flex items-center justify-center transition-transform active:scale-95"
            style={{ background: 'var(--text)', color: 'var(--on-text)' }}
            title={L('播放 / 暂停 (Space)', 'Play / Pause (Space)')}
          >
            {playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" className="ml-0.5" />}
          </button>
      <input ref={seekRef} type="range" min={0} max={dur || 1} step={1 / Math.max(1, project.fps)}
        defaultValue={scrubValue} disabled={!dur}
        data-testid="viewer-playback-seek" aria-label={L('视频播放进度','Video playback progress')}
        className="min-w-0 flex-1 cursor-pointer" style={{accentColor:'var(--accent)'}}
        onPointerDown={(e) => { draggingSeekRef.current=true; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerUp={() => {draggingSeekRef.current=false;}}
        onPointerCancel={() => {draggingSeekRef.current=false;}}
        onLostPointerCapture={() => {draggingSeekRef.current=false;}}
        onBlur={() => {draggingSeekRef.current=false;}}
        onChange={(e) => { const value=e.currentTarget.valueAsNumber; if(Number.isFinite(value)) onSeek(clampPreviewTime(value,dur)); }} />
      <span className="mono-num shrink-0 text-[11px] whitespace-nowrap" style={{color:'var(--text-dim)'}}>
        <span ref={playbackTimeRef}>{formatTimecode(scrubValue,project.fps)}</span> / {formatTimecode(dur,project.fps)}
      </span>
    </div>
  );

  return (
    <section
      ref={containerRef}
      aria-label={L('监视器预览区', 'Video Viewer')}
      data-testid="viewer-panel"
      className="vectrail-viewer flex-1 flex flex-col min-w-0 h-full"
      style={{ background: 'var(--bg)' }}
    >
      <div
        className={`viewer-stage flex-1 relative flex p-4 min-h-0 ${viewerZoom ? 'overflow-auto items-start justify-start' : 'overflow-hidden items-center justify-center'}`}
      >
        {!hasClips && !activeSource && project.assets.length === 0 ? (
          readOnly ? (
            <div
              className="w-full max-w-md h-52 rounded-xl flex flex-col items-center justify-center px-6 text-center"
              style={{ background: 'var(--panel)', border: '1px dashed var(--outline)' }}
            >
              <Film size={28} strokeWidth={1.3} style={{ color: 'var(--text-dim)' }} className="mb-3" />
              <div className="text-[13px] font-medium" style={{ color: 'var(--text)' }}>
                {L('等待 CLI / Agent 导入素材并开始剪辑', 'Waiting for CLI / Agent to import media & edit')}
              </div>
              <div className="text-[11px] mt-1.5" style={{ color: 'var(--text-faint)' }}>
                {L('浏览器为实时只读审片视图，剪辑操作通过 SSE 自动同步', 'Browser review updates live via SSE as CLI commands run')}
              </div>
            </div>
          ) : (
            <div
              role="button"
              tabIndex={0}
              aria-label={L('点击或按 Ctrl+I 导入媒体', 'Click or press Ctrl+I to import media')}
              onClick={onImport}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onImport();
                }
              }}
              className="w-full max-w-md h-52 rounded-xl flex flex-col items-center justify-center cursor-pointer vt-hover transition-colors"
              style={{ background: 'var(--panel)', border: '1px dashed var(--outline)' }}
            >
              <Film size={28} strokeWidth={1.3} style={{ color: 'var(--text-dim)' }} className="mb-3" />
              <div className="text-[13px] font-medium" style={{ color: 'var(--text)' }}>
                {L('将视频、音频或图片拖到此处', 'Drop video, audio or images anywhere')}
              </div>
              <div className="text-[11px] mt-1" style={{ color: 'var(--text-faint)' }}>
                {L('或点击此处 / 按 Ctrl+I 导入', 'or click here / press Ctrl+I to import')}
              </div>
            </div>
          )
        ) : (
          <div
            className={viewerZoom ? "relative flex items-start justify-start m-auto" : "relative flex items-center justify-center w-full h-full"}
            style={viewerZoom ? undefined : { containerType: 'size', minWidth: 0, minHeight: 0 }}
          >
            <div
              data-magic-anchor="viewer"
              className="relative shrink-0"
              style={
                viewerZoom
                  ? {
                      width: Math.round((project.width * viewerZoom) / (window.devicePixelRatio || 1)),
                      height: Math.round((project.height * viewerZoom) / (window.devicePixelRatio || 1)),
                      flexShrink: 0,
                    }
                  : { aspectRatio: `${project.width} / ${project.height}`,
                      width: `min(100cqw, calc(100cqh * ${project.width / project.height}))`,
                      height: `min(100cqh, calc(100cqw * ${project.height / project.width}))` }
              }
            >
              <canvas
                ref={canvasRef}
                width={canvasW}
                height={canvasH}
                className="w-full h-full block rounded shadow-2xl"
                style={{ background: '#000', border: '1px solid var(--stroke)' }}
              />

              {activeSource && (
                <div
                  className="absolute top-2.5 left-2.5 right-2.5 max-w-fit flex items-center gap-2 px-2.5 py-1 rounded-full text-[10px] font-semibold pointer-events-none"
                  style={{ background: 'rgba(16,17,20,0.86)', border: '1px solid var(--accent)', color: '#F2F2F0' }}
                >
                  <span className="inline-block w-1.5 h-1.5 rounded-full shrink-0" style={{ background: 'var(--accent)' }} />
                  <span className="whitespace-nowrap shrink-0">{L('素材预览', 'SOURCE')}</span>
                  <span className="truncate min-w-0" style={{ color: '#A8A8A4' }}>{activeSource.asset.name}</span>
                  <span className="mono-num whitespace-nowrap shrink-0">{formatTimecode(activeSource.time, project.fps, true)}</span>
                </div>
              )}

              {!activeSource && (
                <div
                  className="absolute top-2.5 right-2.5 flex items-center gap-1.5 pointer-events-none"
                >
                  {!playing && skimTime !== null && (
                    <span
                      className="mono-num px-2 py-0.5 rounded-full text-[10px] font-semibold"
                      style={{ background: 'rgba(255, 74, 28, 0.88)', color: '#FFFFFF' }}
                    >
                      SKIM · {formatTimecode(skimTime, project.fps, true)}
                    </span>
                  )}
                  {Math.abs(shuttleRate - 1) > 0.05 && playing && (
                    <span
                      className="mono-num px-2 py-0.5 rounded-full text-[10px] font-semibold"
                      style={{ background: 'var(--accent)', color: '#FFFFFF' }}
                    >
                      {shuttleRate > 0 ? `${shuttleRate}x` : `${shuttleRate}x`}
                    </span>
                  )}
                  <span
                    className="viewer-resolution-label mono-num px-2 py-0.5 rounded-full text-[10px]"
                    style={{ background: 'rgba(16,17,20,0.76)', color: '#D4D4D0', border: '1px solid rgba(255,255,255,0.14)' }}
                  >
                    {project.width}x{project.height} · {project.fps}fps
                  </span>
                </div>
              )}

              {!sourcePreview && guideMode !== 'off' && (
                <svg
                  className="absolute inset-0 w-full h-full pointer-events-none"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                >
                  {(guideMode === 'thirds' || guideMode === 'all') && (
                    <g stroke="rgba(255,255,255,0.34)" strokeWidth="0.35">
                      <line x1="33.33" y1="0" x2="33.33" y2="100" />
                      <line x1="66.67" y1="0" x2="66.67" y2="100" />
                      <line x1="0" y1="33.33" x2="100" y2="33.33" />
                      <line x1="0" y1="66.67" x2="100" y2="66.67" />
                    </g>
                  )}
                  {(guideMode === 'center' || guideMode === 'all') && (
                    <g stroke="rgba(255,107,53,0.65)" strokeWidth="0.38" strokeDasharray="1.5 1.5">
                      <line x1="50" y1="0" x2="50" y2="100" />
                      <line x1="0" y1="50" x2="100" y2="50" />
                    </g>
                  )}
                  {(guideMode === 'safeZone' || guideMode === 'all') && (
                    <g fill="none">
                      <rect
                        x="7"
                        y="8"
                        width="86"
                        height="84"
                        stroke="rgba(56,189,248,0.55)"
                        strokeWidth="0.4"
                        strokeDasharray="2 1.2"
                      />
                      {project.height > project.width && (
                        <>
                          <rect x="0" y="76" width="100" height="24" fill="rgba(255,74,28,0.12)" />
                          <line x1="0" y1="76" x2="100" y2="76" stroke="rgba(255,74,28,0.75)" strokeWidth="0.4" />
                          <rect x="85" y="42" width="15" height="34" fill="rgba(255,74,28,0.10)" />
                        </>
                      )}
                    </g>
                  )}
                </svg>
              )}

              {gizmoBox && onMutate && (
                <div className="absolute inset-0 overflow-hidden pointer-events-none">
                  {snapGuides.x && (
                    <div
                      className="absolute top-0 bottom-0 w-px"
                      style={{ left: '50%', background: 'var(--accent)', opacity: 0.8 }}
                    />
                  )}
                  {snapGuides.y && (
                    <div
                      className="absolute left-0 right-0 h-px"
                      style={{ top: '50%', background: 'var(--accent)', opacity: 0.8 }}
                    />
                  )}
                  <div
                    onMouseDown={(e) => startTransformDrag('move', e)}
                    className="absolute pointer-events-auto cursor-move"
                    style={{
                      left: `${gizmoBox.left}%`,
                      top: `${gizmoBox.top}%`,
                      width: `${gizmoBox.width}%`,
                      height: `${gizmoBox.height}%`,
                      border: '1px dashed rgba(255, 74, 28, 0.85)',
                    }}
                    title={L('拖拽移动位置 · 拖拽四角缩放', 'Drag to reposition · drag corners to scale')}
                  >
                    {[
                      { pos: '-top-1 -left-1 cursor-nwse-resize' },
                      { pos: '-top-1 -right-1 cursor-nesw-resize' },
                      { pos: '-bottom-1 -left-1 cursor-nesw-resize' },
                      { pos: '-bottom-1 -right-1 cursor-nwse-resize' },
                    ].map((h, i) => (
                      <div
                        key={i}
                        onMouseDown={(e) => startTransformDrag('scale', e)}
                        className={`absolute w-2.5 h-2.5 rounded-sm ${h.pos}`}
                        style={{ background: '#FFFFFF', border: '1.5px solid var(--accent)' }}
                      />
                    ))}
                  </div>
                </div>
              )}

              {!sourcePreview && pinnedSource && onChangePinnedSource && (
                <div
                  className="absolute bottom-3 left-1/2 -translate-x-1/2 max-w-[95%] flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11px] shadow-xl"
                  style={{ background: 'rgba(16,17,20,0.92)', border: '1px solid rgba(255,255,255,0.14)' }}
                >
                  <input
                    type="range"
                    aria-label={L('素材预览时间', 'Scrub Source Time')}
                    min={0}
                    max={Math.max(0.05, pinnedSource.asset.duration)}
                    step={0.02}
                    value={pinnedSource.time}
                    onChange={(e) => onChangePinnedSource({ ...pinnedSource, time: Number(e.target.value) })}
                    className="w-20 min-w-[60px]"
                    title={L('拖动预览素材时间', 'Scrub source')}
                  />
                  <button
                    onClick={() => onChangePinnedSource({ ...pinnedSource, inTime: pinnedSource.time })}
                    className="px-1.5 py-0.5 rounded text-[10px] font-medium whitespace-nowrap shrink-0"
                    style={{ background: '#242424', color: pinnedSource.inTime !== undefined ? 'var(--accent)' : '#F2F2F0' }}
                    title={L('设置入点', 'Set Source In')}
                  >
                    In {pinnedSource.inTime !== undefined ? formatTimecode(pinnedSource.inTime, project.fps, true) : ''}
                  </button>
                  <button
                    onClick={() => onChangePinnedSource({ ...pinnedSource, outTime: pinnedSource.time })}
                    className="px-1.5 py-0.5 rounded text-[10px] font-medium whitespace-nowrap shrink-0"
                    style={{ background: '#242424', color: pinnedSource.outTime !== undefined ? 'var(--accent)' : '#F2F2F0' }}
                    title={L('设置出点', 'Set Source Out')}
                  >
                    Out {pinnedSource.outTime !== undefined ? formatTimecode(pinnedSource.outTime, project.fps, true) : ''}
                  </button>
                  <button
                    onClick={() => {
                      onInsertSourceRange?.(pinnedSource.asset, pinnedSource.inTime, pinnedSource.outTime);
                      onChangePinnedSource(null);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap shrink-0"
                    style={{ background: 'var(--accent)', color: '#FFFFFF' }}
                  >
                    <Plus size={11} /> {L('插入', 'Insert')}
                  </button>
                  <button
                    onClick={() => onChangePinnedSource(null)}
                    aria-label={L('返回时间线视图', 'Back to Timeline')}
                    className="p-0.5 rounded"
                    style={{ color: '#A8A8A4' }}
                    title={L('返回时间线视图', 'Back to Timeline')}
                  >
                    <X size={12} />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div
        className="viewer-transport flex flex-col shrink-0"
        style={{ background: 'var(--transport)', borderTop: '1px solid var(--stroke)' }}
      >
        <div ref={playbackAnchorRef} className="h-10 min-w-0 w-full">
          {playbackAboveMagicLock ? createPortal(
            <div ref={playbackPortalRef} className="fixed z-[44]" style={{visibility:'hidden'}}>{playbackStrip}</div>,
            document.fullscreenElement ?? document.body
          ) : playbackStrip}
        </div>
        <div className="viewer-transport-details flex items-center justify-between px-4 h-9">
        <div className="flex items-center gap-2">
          {editingTime ? (
            <input
              autoFocus
              onFocus={(e) => e.target.select()}
              aria-label={L('输入跳转时间码', 'Seek Timecode Input')}
              data-testid="viewer-timecode-input"
              value={timeInput}
              onChange={(e) => setTimeInput(e.target.value)}
              onBlur={() => {
                setEditingTime(false);
                const parsed = parseTimecode(timeInput, project.fps);
                if (parsed !== undefined) onSeek(Math.min(dur, Math.max(0, parsed)));
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') setEditingTime(false);
              }}
              className="mono-num w-28 px-2 py-0.5 rounded text-[13px] outline-none"
              style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--accent)' }}
            />
          ) : (
            <button
              onClick={() => {
                setTimeInput(formatTimecode(livePlayheadRef && playing ? livePlayheadRef.current : playhead, project.fps));
                setEditingTime(true);
              }}
              aria-label={L('当前播放头时间码，点击输入跳转', 'Current playhead timecode, click to seek')}
              data-testid="viewer-timecode-btn"
              className="mono-num text-[15px] font-medium tracking-tight hover:opacity-80"
              style={{ color: 'var(--text)' }}
              title={L('点击输入时间码跳转', 'Click to enter timecode')}
            >
              <span ref={timecodeRef}>{formatTimecode(playhead, project.fps)}</span>
            </button>
          )}
          <span className="mono-num text-[11px]" style={{ color: 'var(--text-faint)' }}>
            / {formatTimecode(dur, project.fps)}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {onJumpEdit && (
            <button
              onClick={() => onJumpEdit(false)}
              aria-label={L('上一剪切点 (Up)', 'Previous Edit (Up)')}
              data-testid="btn-prev-edit"
              className="p-1.5 rounded vt-hover transition-colors"
              style={{ color: 'var(--text-dim)' }}
              title={L('上一剪切点 (Up)', 'Previous edit (Up)')}
            >
              <ChevronsLeft size={14} strokeWidth={1.6} />
            </button>
          )}
          <button
            onClick={() => onStep(-1)}
            aria-label={L('上一帧 (Left)', 'Previous Frame (Left)')}
            data-testid="btn-step-back"
            className="p-1.5 rounded vt-hover transition-colors"
            style={{ color: 'var(--text-dim)' }}
            title={L('上一帧 (Left)', 'Previous frame (Left)')}
          >
            <SkipBack size={14} strokeWidth={1.5} />
          </button>
          <button
            onClick={() => onStep(1)}
            aria-label={L('下一帧 (Right)', 'Next Frame (Right)')}
            data-testid="btn-step-forward"
            className="p-1.5 rounded vt-hover transition-colors"
            style={{ color: 'var(--text-dim)' }}
            title={L('下一帧 (Right)', 'Next frame (Right)')}
          >
            <SkipForward size={14} strokeWidth={1.5} />
          </button>
          {onJumpEdit && (
            <button
              onClick={() => onJumpEdit(true)}
              aria-label={L('下一剪切点 (Down)', 'Next Edit (Down)')}
              data-testid="btn-next-edit"
              className="p-1.5 rounded vt-hover transition-colors"
              style={{ color: 'var(--text-dim)' }}
              title={L('下一剪切点 (Down)', 'Next edit (Down)')}
            >
              <ChevronsRight size={14} strokeWidth={1.6} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <div className="flex flex-col gap-0.5 w-16" title={L('立体声电平表', 'Stereo Level')}>
            {[meter.left, meter.right].map((lvl, idx) => (
              <div key={idx} className="h-1 rounded-full overflow-hidden" style={{ background: 'var(--well)' }}>
                <div
                  ref={(el) => {
                    meterBarRefs.current[idx] = el;
                  }}
                  className="h-full transition-all duration-75"
                  style={{
                    width: `${Math.min(100, Math.round(lvl * 100))}%`,
                    background: lvl > 0.9 ? 'var(--accent)' : 'var(--meter-low)',
                  }}
                />
              </div>
            ))}
          </div>
          <div className="relative">
            <button
              onClick={() => {
                setGuideMenuOpen((v) => !v);
                setZoomMenuOpen(false);
              }}
              aria-label={L('构图辅助线与安全区', 'Composition Guides & Safe Zone')}
              aria-expanded={guideMenuOpen}
              aria-haspopup="menu"
              data-testid="btn-viewer-guides"
              className="vt-hover inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-medium transition-colors"
              style={{
                background: guideMode !== 'off' ? 'rgba(255,74,28,0.16)' : 'var(--field)',
                color: guideMode !== 'off' ? 'var(--accent)' : 'var(--text-dim)',
                border: `1px solid ${guideMode !== 'off' ? 'var(--accent)' : 'var(--stroke)'}`,
              }}
              title={L('构图辅助线与安全区', 'Composition Guides & Safe Zone')}
            >
              <Grid size={10} />
              <span>{L('辅助线', 'Guides')}</span>
            </button>
            {guideMenuOpen && onMutate && (
              <div
                role="menu"
                aria-label={L('辅助线模式', 'Guide Modes')}
                className="absolute right-0 bottom-7 z-40 w-28 rounded-lg py-1 shadow-2xl"
                style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-field-stroke)' }}
              >
                {(
                  [
                    { id: 'off', zh: '关闭', en: 'Off' },
                    { id: 'thirds', zh: '九宫格', en: 'Thirds' },
                    { id: 'center', zh: '中心线', en: 'Center' },
                    { id: 'safeZone', zh: '安全区', en: 'Safe Zone' },
                    { id: 'all', zh: '全部显示', en: 'All Guides' },
                  ] as Array<{ id: ViewerGuideMode; zh: string; en: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => {
                      onMutate((draft) => {
                        draft.viewerGuides = opt.id;
                      });
                      setGuideMenuOpen(false);
                    }}
                    className="w-full text-left px-2.5 py-1 text-[11px] vt-hover"
                    style={{ color: guideMode === opt.id ? 'var(--accent)' : 'var(--text)' }}
                  >
                    {L(opt.zh, opt.en)}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="relative">
            <button
              onClick={() => {
                setZoomMenuOpen((v) => !v);
                setGuideMenuOpen(false);
              }}
              aria-label={L('监视器画面缩放', 'Viewer Zoom')}
              aria-expanded={zoomMenuOpen}
              aria-haspopup="menu"
              data-testid="btn-viewer-zoom"
              className="vt-hover inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-medium transition-colors"
              style={{ background: 'var(--field)', color: 'var(--text-dim)', border: '1px solid var(--stroke)' }}
              title={L('画面缩放', 'Viewer zoom')}
            >
              {viewerZoom === null ? L('适应', 'Fit') : `${Math.round(viewerZoom * 100)}%`}
              <ChevronDown size={10} />
            </button>
            {zoomMenuOpen && (
              <div
                role="menu"
                aria-label={L('缩放比例', 'Zoom Options')}
                className="absolute right-0 bottom-7 z-40 w-24 rounded-lg py-1 shadow-2xl"
                style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-field-stroke)' }}
              >
                {[
                  { label: L('适应', 'Fit'), value: null },
                  { label: '50%', value: 0.5 },
                  { label: '100%', value: 1 },
                  { label: '200%', value: 2 },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    onClick={() => {
                      setViewerZoom(opt.value);
                      setZoomMenuOpen(false);
                    }}
                    className="w-full text-left px-2.5 py-1 text-[11px] vt-hover"
                    style={{ color: viewerZoom === opt.value ? 'var(--accent)' : 'var(--text)' }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            onClick={onToggleLoop}
            aria-label={L('循环播放 (L)', 'Toggle Loop (L)')}
            aria-pressed={loop}
            data-testid="btn-loop"
            className="p-1.5 rounded vt-hover transition-colors"
            style={{ color: loop ? 'var(--accent)' : 'var(--text-dim)' }}
            title={L('循环播放 (L)', 'Loop (L)')}
          >
            <Repeat size={13} strokeWidth={1.5} />
          </button>
          <button
            onClick={handleFullscreen}
            aria-label={L('全屏预览 (F)', 'Fullscreen Viewer (F)')}
            data-testid="btn-fullscreen"
            className="p-1.5 rounded vt-hover transition-colors"
            style={{ color: 'var(--text-dim)' }}
            title={L('全屏预览 (F)', 'Fullscreen (F)')}
          >
            <Maximize2 size={13} strokeWidth={1.5} />
          </button>
        </div>
        </div>
      </div>
    </section>
  );
};
