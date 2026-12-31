import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  History,
  Lightbulb,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  AppUpdateInfo,
  CloudAiConfig,
  ExportSettings,
  MagicHistoryEntry,
  MagicRunRecord,
  MagicStage,
  MediaAsset,
  Project,
  ScrubStripInfo,
  Transcript,
} from '../../shared/types';
import { AppThemeName, THEMES } from '../../shared/themes';
import type { MagicBackend } from '../../main/magic/agentConnect';
import type { AgentProviderId, AgentProviderStatus } from '../../shared/agentTypes';
import { MCPStatusInfo } from '../../preload';
import { buildMcpSetupPrompt } from '../../shared/mcpPrompt';
import { computeExportRenderSize, formatTimecode, projectDuration } from '../../shared/project';
import { buildClipLabels, buildMarkerLabels, formatClock } from '../../shared/magicMentions';
import { DEFAULT_SHORTCUTS, formatEventCombo, mergeShortcutBindings, ShortcutActionId } from '../../shared/shortcuts';
import type { WhisperStatus } from '../../main/engine/analyzer';
import type { FfmpegStatus } from '../../main/engine/ffmpeg';
import type { PluginSummary } from '../../shared/djiTypes';
import type { EditorSnapshot } from '../../main/state';
import { PreviewCompositor } from '../engine/compositor';
import { useI18n } from '../i18n';
import { DependencyCenterPanel } from './DependencyCenterPanel';
import { TemplateStudio } from './TemplateStudio';
import { ModelsProvidersPanel } from './ModelsProvidersPanel';

const THEME_LABELS_ZH: Record<AppThemeName, string> = {
  dark: '深黑',
  grey: '深灰',
  amber: '琥珀',
  light: '浅白',
};

const SHORTCUT_LABELS_ZH: Record<ShortcutActionId, string> = {
  playPause: '播放 / 暂停',
  shuttleReverse: '倒放倍速',
  shuttlePause: '穿梭暂停',
  shuttleForward: '快进倍速',
  stepBack: '上一帧',
  stepForward: '下一帧',
  previousEdit: '上一剪辑点',
  nextEdit: '下一剪辑点',
  split: '在播放头处分割',
  addDissolve: '在播放头添加叠化',
  deleteClip: '删除所选片段',
  rippleDelete: '波纹删除',
  rippleTrimStart: '波纹裁剪起点至播放头',
  rippleTrimEnd: '波纹裁剪终点至播放头',
  closeAllGaps: '清除所有空隙',
  markIn: '设置入点',
  markOut: '设置出点',
  clearInOut: '清除入/出点',
  addMarker: '添加标记',
  selectTool: '选择工具',
  cutTool: '剃刀工具',
  toggleSnap: '切换吸附',
  toggleSticky: '切换磁吸边沿',
  toggleStrip: '切换胶片条',
  toggleSkim: '切换浏览',
  toggleAudioScrub: '切换音频擦洗',
  toggleLoop: '切换循环播放',
  fullscreen: '全屏检视器',
  zoomIn: '时间轴放大',
  zoomOut: '时间轴缩小',
  zoomToFit: '缩放至适配',
  selectAll: '全选片段',
  copyClips: '复制片段',
  cutClips: '剪切片段',
  pasteClips: '粘贴片段',
  undo: '撤销',
  redo: '重做',
  copyGrade: '复制调色参数',
  pasteGrade: '粘贴调色参数',
  importMedia: '导入媒体',
  saveProject: '保存工程',
  exportVideo: '导出视频',
  magic: '打开魔法栏',
  commandPalette: '命令面板',
};

export const ExportModal: React.FC<{
  project: Project;
  title: string;
  transcripts?: Record<string, Transcript>;
  scrubStrips?: Record<string, ScrubStripInfo>;
  onClose: () => void;
  onStart: (s: ExportSettings) => void;
}> = ({ project, title, transcripts = {}, scrubStrips = {}, onClose, onStart }) => {
  const { L } = useI18n();
  const [format, setFormat] = useState<'video' | 'audio'>('video');
  const [shape, setShape] = useState<'original' | 'vertical' | 'square' | 'portrait'>('original');
  const [height, setHeight] = useState<number>(project.height);
  const [codec, setCodec] = useState<'h264' | 'hevc'>('h264');
  const [quality, setQuality] = useState<'high' | 'web'>('high');
  const [includeAudio, setIncludeAudio] = useState(true);
  const [loudness, setLoudness] = useState<string>('-14');
  const [rangeOnly, setRangeOnly] = useState(false);
  const [enhanceDetail, setEnhanceDetail] = useState(false);
  const [fileName, setFileName] = useState(title || 'Vectrail-Export');
  const [reframeX, setReframeX] = useState(0.5);
  const [reframeY, setReframeY] = useState(0.5);
  const [draggingReframe, setDraggingReframe] = useState(false);
  const totalDur = Math.max(0.1, projectDuration(project));
  const [previewTime, setPreviewTime] = useState<number>(Math.min(0.8, totalDur * 0.25));
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewFrameRef = useRef<HTMLDivElement | null>(null);
  const previewCompRef = useRef<PreviewCompositor | null>(null);
  if (!previewCompRef.current) previewCompRef.current = new PreviewCompositor();

  const size = computeExportRenderSize(project, shape, height);
  const isUpscaling = size.height > project.height;
  const srcAspect = project.width / Math.max(1, project.height);
  const dstAspect = size.width / Math.max(1, size.height);
  const isReframed = format === 'video' && shape !== 'original' && Math.abs(srcAspect - dstAspect) > 0.02;
  const cropWFrac = isReframed && srcAspect > dstAspect ? dstAspect / srcAspect : 1;
  const cropHFrac = isReframed && srcAspect < dstAspect ? srcAspect / dstAspect : 1;

  useEffect(() => {
    setReframeX(0.5);
    setReframeY(0.5);
  }, [shape]);

  useEffect(() => {
    if (format === 'audio') return;
    previewCompRef.current?.setScrubStrips(scrubStrips);
    const draw = () => {
      const canvas = previewCanvasRef.current;
      if (!canvas || !previewCompRef.current) return;
      const previewProj: Project = { ...project };
      previewCompRef.current.syncMediaElements(previewProj, previewTime, false);
      previewCompRef.current.renderFrame(canvas, previewProj, previewTime, transcripts);
    };
    previewCompRef.current?.setOnReady(draw);
    draw();
    return () => {
      previewCompRef.current?.setOnReady(undefined);
    };
  }, [format, project, previewTime, transcripts, scrubStrips]);

  const startReframeDrag = (e: React.MouseEvent) => {
    if (!isReframed || !previewFrameRef.current) return;
    e.preventDefault();
    const rect = previewFrameRef.current.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const initX = reframeX;
    const initY = reframeY;
    setDraggingReframe(true);
    const halfW = cropWFrac / 2;
    const halfH = cropHFrac / 2;
    const onMove = (ev: MouseEvent) => {
      const dx = (ev.clientX - startX) / Math.max(1, rect.width);
      const dy = (ev.clientY - startY) / Math.max(1, rect.height);
      setReframeX(Math.min(1 - halfW, Math.max(halfW, initX + dx)));
      setReframeY(Math.min(1 - halfH, Math.max(halfH, initY + dy)));
    };
    const onUp = () => {
      setDraggingReframe(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={L('导出视频', 'Export')}
        data-testid="export-dialog"
        className="w-[460px] rounded-xl p-4 space-y-3 shadow-2xl"
        style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-field-stroke)' }}
      >
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-semibold">{L('导出', 'Export')}</span>
          <button
            onClick={onClose}
            aria-label={L('关闭导出窗口', 'Close Export Dialog')}
            className="vt-hover p-1 rounded"
            style={{ color: 'var(--text-dim)' }}
          >
            <X size={15} />
          </button>
        </div>

        {format === 'video' && (
          <div className="space-y-1.5">
            <div
              className="w-full h-40 rounded-lg flex items-center justify-center overflow-hidden relative"
              style={{ background: '#050506', border: '1px solid var(--stroke)' }}
            >
              <div
                ref={previewFrameRef}
                onMouseDown={startReframeDrag}
                className={`relative h-full flex items-center justify-center overflow-hidden ${
                  isReframed ? (draggingReframe ? 'cursor-grabbing' : 'cursor-grab') : ''
                }`}
                style={{ aspectRatio: `${project.width} / ${project.height}`, maxWidth: '100%' }}
                title={isReframed ? L('拖动以调整导出裁剪区域', 'Drag to reframe export crop') : undefined}
              >
                <canvas
                  ref={previewCanvasRef}
                  width={Math.max(240, Math.round((160 * project.width) / Math.max(1, project.height)))}
                  height={160}
                  className="w-full h-full block"
                />
                {isReframed && (
                  <div
                    className="absolute pointer-events-none rounded-sm"
                    style={{
                      width: `${cropWFrac * 100}%`,
                      height: `${cropHFrac * 100}%`,
                      left: `${(reframeX - cropWFrac / 2) * 100}%`,
                      top: `${(reframeY - cropHFrac / 2) * 100}%`,
                      border: '1.5px solid rgba(255,255,255,0.9)',
                      boxShadow: '0 0 0 9999px rgba(0,0,0,0.58)',
                    }}
                  />
                )}
              </div>
              {isReframed && (
                <span
                  className="pointer-events-none absolute bottom-1.5 right-2 px-1.5 py-0.5 rounded text-[9.5px]"
                  style={{ background: 'rgba(0,0,0,0.68)', color: '#D4D4D0' }}
                >
                  {L('拖动裁剪框', 'Drag to reframe')}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 text-[10px]" style={{ color: 'var(--text-dim)' }}>
              <span className="mono-num w-16">{formatTimecode(previewTime, project.fps, true)}</span>
              <input
                type="range"
                min={0}
                max={totalDur}
                step={0.05}
                value={previewTime}
                onChange={(e) => setPreviewTime(Number(e.target.value))}
                className="flex-1"
              />
            </div>
          </div>
        )}

        <label className="block text-[11px]">
          {L('文件名', 'File Name')}
          <input
            value={fileName}
            onChange={(e) => setFileName(e.target.value)}
            className="mt-1 w-full px-2 py-1.5 rounded outline-none"
            style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)', color: 'var(--text)' }}
          />
        </label>

        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <label>
            {L('格式', 'Format')}
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as 'video' | 'audio')}
              className="mt-1 w-full px-2 py-1.5 rounded outline-none"
              style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)', color: 'var(--text)' }}
            >
              <option value="video" style={{ background: 'var(--panel)', color: 'var(--text)' }}>{L('视频 (MP4)', 'Video (MP4)')}</option>
              <option value="audio" style={{ background: 'var(--panel)', color: 'var(--text)' }}>{L('音频 (WAV)', 'Audio (WAV)')}</option>
            </select>
          </label>
          <label>
            {L('画面比例', 'Shape')}
            <select
              value={shape}
              disabled={format === 'audio'}
              onChange={(e) => setShape(e.target.value as typeof shape)}
              className="mt-1 w-full px-2 py-1.5 rounded outline-none"
              style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)', color: 'var(--text)' }}
            >
              <option value="original" style={{ background: 'var(--panel)', color: 'var(--text)' }}>{L(`序列 (${project.width}x${project.height})`, `Sequence (${project.width}x${project.height})`)}</option>
              <option value="vertical" style={{ background: 'var(--panel)', color: 'var(--text)' }}>{L('竖屏 9:16', 'Vertical 9:16')}</option>
              <option value="square" style={{ background: 'var(--panel)', color: 'var(--text)' }}>{L('方形 1:1', 'Square 1:1')}</option>
              <option value="portrait" style={{ background: 'var(--panel)', color: 'var(--text)' }}>{L('人像 4:5', 'Portrait 4:5')}</option>
            </select>
          </label>
          <label>
            {L('分辨率', 'Resolution')}
            <select
              value={height}
              disabled={format === 'audio'}
              onChange={(e) => setHeight(Number(e.target.value))}
              className="mt-1 w-full px-2 py-1.5 rounded outline-none"
              style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)', color: 'var(--text)' }}
            >
              <option value={720} style={{ background: 'var(--panel)', color: 'var(--text)' }}>720p</option>
              <option value={1080} style={{ background: 'var(--panel)', color: 'var(--text)' }}>1080p</option>
              <option value={2160} style={{ background: 'var(--panel)', color: 'var(--text)' }}>4K (2160p)</option>
            </select>
          </label>
          <label>
            {L('编码与画质', 'Codec & Quality')}
            <select
              value={`${codec}-${quality}`}
              disabled={format === 'audio'}
              onChange={(e) => {
                const [c, q] = e.target.value.split('-');
                setCodec(c as 'h264' | 'hevc');
                setQuality(q as 'high' | 'web');
              }}
              className="mt-1 w-full px-2 py-1.5 rounded outline-none"
              style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)', color: 'var(--text)' }}
            >
              <option value="h264-high" style={{ background: 'var(--panel)', color: 'var(--text)' }}>{L('H.264 高画质', 'H.264 High')}</option>
              <option value="h264-web" style={{ background: 'var(--panel)', color: 'var(--text)' }}>{L('H.264 网页', 'H.264 Web')}</option>
              <option value="hevc-high" style={{ background: 'var(--panel)', color: 'var(--text)' }}>{L('HEVC 高画质', 'HEVC High')}</option>
            </select>
          </label>
        </div>

        <div className="flex items-center justify-between text-[11px]">
          <span>{L('响度目标', 'Loudness Target')}</span>
          <select
            value={loudness}
            onChange={(e) => setLoudness(e.target.value)}
            className="px-2 py-1 rounded outline-none"
            style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)', color: 'var(--text)' }}
          >
            <option value="" style={{ background: 'var(--panel)', color: 'var(--text)' }}>{L('原始音量', 'Original levels')}</option>
            <option value="-14" style={{ background: 'var(--panel)', color: 'var(--text)' }}>{L('-14 LUFS (网络视频 / 社交平台)', '-14 LUFS (YouTube / Social)')}</option>
            <option value="-16" style={{ background: 'var(--panel)', color: 'var(--text)' }}>{L('-16 LUFS (播客)', '-16 LUFS (Podcast)')}</option>
            <option value="-23" style={{ background: 'var(--panel)', color: 'var(--text)' }}>{L('-23 LUFS (广播标准)', '-23 LUFS (Broadcast)')}</option>
          </select>
        </div>

        {project.playRange && (
          <label className="flex items-center gap-2 text-[11px]">
            <input type="checkbox" checked={rangeOnly} onChange={(e) => setRangeOnly(e.target.checked)} />
            {L('仅导出入/出点范围', 'Export In/Out range only')}
          </label>
        )}
        {format === 'video' && (
          <label className="flex items-center gap-2 text-[11px]">
            <input type="checkbox" checked={includeAudio} onChange={(e) => setIncludeAudio(e.target.checked)} />
            {L('包含音轨混音', 'Include audio track mix')}
          </label>
        )}
        <label className="flex items-center gap-2 text-[11px]">
          <input
            type="checkbox"
            checked={enhanceDetail || isUpscaling}
            onChange={(e) => setEnhanceDetail(e.target.checked)}
          />
          <span>{L(`增强细节 (Lanczos + CAS 锐化${isUpscaling ? ' · 放大时自动启用' : ''})`, `Enhance detail (Lanczos + CAS sharpen${isUpscaling ? ' · auto on upscale' : ''})`)}</span>
        </label>

        <div className="flex items-center justify-between pt-2">
          <span className="mono-num text-[11px]" style={{ color: 'var(--text-dim)' }}>
            {format === 'audio' ? '48 kHz WAV' : `${size.width}x${size.height} · ${project.fps} fps`}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => {
                void window.vectrail.exportNleProject('fcpxml', fileName.trim() || title || 'Vectrail-Export');
                onClose();
              }}
              className="px-2.5 py-1.5 rounded-full text-[10.5px] font-medium"
              style={{ background: 'var(--button)', color: 'var(--text)' }}
              title={L('导出 Final Cut Pro / 达芬奇 / Premiere 通用 XML 工程', 'Export .fcpxml for Resolve / Final Cut / Premiere')}
            >
              FCPXML
            </button>
            <button
              onClick={() => {
                void window.vectrail.exportNleProject('jianying', fileName.trim() || title || 'Vectrail-Export');
                onClose();
              }}
              className="px-2.5 py-1.5 rounded-full text-[10.5px] font-medium"
              style={{ background: 'var(--button)', color: 'var(--text)' }}
              title={L('导出剪映 / CapCut 草稿文件夹', 'Export Jianying / CapCut Draft Folder')}
            >
              {L('剪映草稿', 'CapCut Draft')}
            </button>
            <button
              onClick={() => {
                onStart({
                  format,
                  shape,
                  height,
                  codec,
                  quality,
                  includeAudio,
                  loudness: loudness ? Number(loudness) : undefined,
                  rangeOnly,
                  enhanceDetail: enhanceDetail || isUpscaling,
                  reframeX: Number(reframeX.toFixed(3)),
                  reframeY: Number(reframeY.toFixed(3)),
                  name: fileName.trim() || title || 'Vectrail-Export',
                });
                onClose();
              }}
              className="px-4 py-1.5 rounded-full text-[11px] font-semibold"
              style={{ background: 'var(--text)', color: 'var(--on-text)' }}
            >
              {L('开始导出...', 'Export...')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface MagicIdea {
  name: string;
  nameZh: string;
  prompt: string;
  promptZh: string;
}

const IDEAS_IMPROVE: MagicIdea[] = [
  {
    name: 'Tighten it',
    nameZh: '紧凑剪辑',
    prompt: 'Make this shorter so people keep watching: trim slow starts and ends of shots.',
    promptZh: '让整体节奏更紧凑以留住观众：裁剪镜头拖沓的开头和结尾。',
  },
  {
    name: 'Cut to the beat',
    nameZh: '踩点快剪',
    prompt: 'Recut this to the beat of the music with energetic pacing.',
    promptZh: '跟随背景音乐节拍重新剪辑，打造富有活力的节奏感。',
  },
  {
    name: 'Smooth it out',
    nameZh: '丝滑过渡',
    prompt: 'Smooth this out with clean dissolve transitions and balanced levels.',
    promptZh: '使用自然的叠化转场和均衡音量，让整条成片更流畅顺滑。',
  },
  {
    name: 'One look',
    nameZh: '统一影调',
    prompt: 'Give every shot the Warm film look so it feels like one cohesive film.',
    promptZh: '为所有镜头统一应用「暖色胶片」滤镜，呈现电影级统一视觉风格。',
  },
];

const IDEAS_CREATE: MagicIdea[] = [
  {
    name: 'Highlight reel',
    nameZh: '精彩集锦',
    prompt: 'Make a 30 second highlight cut of the best moments to the beat of the music.',
    promptZh: '挑选最佳画面结合音乐节拍剪出一段 30 秒高光集锦。',
  },
  {
    name: 'Vertical reel',
    nameZh: '9:16 竖屏短片',
    prompt: 'Make a fast 20 second vertical 9:16 video for Reels and TikTok, cut to the beat.',
    promptZh: '制作一段 20 秒 9:16 竖屏短视频，配合音乐节拍快剪。',
  },
  {
    name: 'Timelapse',
    nameZh: '延时混剪',
    prompt: 'Make a timelapse over the music: speed every shot up 8x.',
    promptZh: '配合背景音乐制作延时视频：将每个镜头加速至 8 倍。',
  },
  {
    name: 'Calm cut',
    nameZh: '舒缓叙事',
    prompt: 'Make a calm 45 second story cut with Film print look and gentle dissolves.',
    promptZh: '剪一段 45 秒舒缓叙事短片，应用「胶片冲印」影调与柔和叠化转场。',
  },
];

const IDEAS_SOUND: MagicIdea[] = [
  {
    name: 'Even out levels',
    nameZh: '均衡音量',
    prompt: 'Make all audio clips the same output level.',
    promptZh: '将所有音频片段的响度均衡至同一输出水准。',
  },
];

const MAGIC_TAB_STORAGE_KEY = 'vectrail.magicTab.v1';

export function loadSavedMagicTab(): MagicBackend {
  try {
    const v = localStorage.getItem(MAGIC_TAB_STORAGE_KEY);
    if (v === 'claude' || v === 'codex' || v === 'cloud') return v;
  } catch {
    // ignore storage errors
  }
  return 'cloud';
}

export function saveMagicTab(next: MagicBackend): void {
  if (next === 'local') return;
  try {
    localStorage.setItem(MAGIC_TAB_STORAGE_KEY, next);
  } catch {
    // ignore storage errors
  }
}

function formatClockTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

const MAGIC_EFFORTS = [
  { id: '', label: 'Default', labelZh: '默认思考' },
  { id: 'low', label: 'Low', labelZh: '低' },
  { id: 'medium', label: 'Medium', labelZh: '中' },
  { id: 'high', label: 'High', labelZh: '高' },
  { id: 'xhigh', label: 'Extra high', labelZh: '极高' },
];

export const MagicPopover: React.FC<{
  project: Project;
  assets: MediaAsset[];
  selectedIds: string[];
  hasEdit: boolean;
  backend: MagicBackend;
  panelTab: 'run' | 'templates' | 'activity';
  width?: number;
  isRunning: boolean;
  activeStatus?: { worker: string; stage: MagicStage; status?: string } | null;
  completionNote?: { worker: string; detail?: string; summary: string; changed: boolean } | null;
  records: MagicRunRecord[];
  prompt: string;
  history: MagicHistoryEntry[];
  onChangeBackend: (b: MagicBackend) => void;
  onChangePanelTab: (t: 'run' | 'templates' | 'activity') => void;
  onChangePrompt: (p: string) => void;
  onSubmit: (prompt: string, backend: MagicBackend, options?: { model?: string; effort?: string }) => void;
  onStop: () => void;
  onUndo: () => void;
  onDismissNote?: () => void;
  onClearRecords: () => void;
  onOpenSettings: () => void;
  onClose: () => void;
  onSnapshotApplied?: (snap: EditorSnapshot, placedClipId?: string) => void;
  onNotify?: (msg: string, tone?: 'info' | 'error') => void;
}> = ({
  project,
  assets,
  selectedIds,
  hasEdit,
  backend,
  panelTab,
  width = 376,
  isRunning,
  activeStatus,
  completionNote,
  records,
  prompt,
  history,
  onChangeBackend,
  onChangePanelTab,
  onChangePrompt,
  onSubmit,
  onStop,
  onUndo,
  onDismissNote,
  onClearRecords,
  onOpenSettings,
  onClose,
  onSnapshotApplied,
  onNotify,
}) => {
  const { locale, L } = useI18n();
  const [cloudReady, setCloudReady] = useState(false);
  const [cloudModel, setCloudModel] = useState('gpt-4o-mini');
  const [cliModels, setCliModels] = useState<Record<'claude' | 'codex', string>>(() => {
    try {
      const raw = localStorage.getItem('vectrail.magicCliModels.v2');
      if (raw) return JSON.parse(raw) as Record<'claude' | 'codex', string>;
    } catch {
      // ignore
    }
    return { claude: '', codex: '' };
  });
  const [cliEffort, setCliEffort] = useState<string>(() => {
    try {
      return localStorage.getItem('vectrail.magicCliEffort.v2') ?? '';
    } catch {
      return '';
    }
  });
  const [ideasOpen, setIdeasOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [recordFilter, setRecordFilter] = useState<'all' | MagicBackend | 'external'>('all');
  const [expandedRunId, setExpandedRunId] = useState<string | null>(() => records[0]?.id ?? null);
  const [cliDiscovery, setCliDiscovery] = useState<Partial<Record<'claude' | 'codex', AgentProviderStatus>>>({});

  useEffect(() => {
    void window.vectrail.listProviders().then((directory) => {
      const selection = directory.selected;
      const profile = directory.profiles.find(p => p.id === selection?.providerId);
      setCloudReady(Boolean(profile?.enabled && profile.credentialStatus !== 'missing'));
      setCloudModel(profile && selection ? profile.name + ' / ' + selection.model : '');
    });
  }, []);

  useEffect(() => {
    if (backend !== 'claude' && backend !== 'codex') return;
    if (cliDiscovery[backend]) return;
    void window.vectrail
      .agentDiscoverProvider(backend, false)
      .then((st) => setCliDiscovery((prev) => ({ ...prev, [backend]: st })))
      .catch(() => undefined);
  }, [backend, cliDiscovery]);

  useEffect(() => {
    if (records[0]?.id && (isRunning || !expandedRunId)) {
      setExpandedRunId(records[0].id);
    }
  }, [records, isRunning, expandedRunId]);

  const selectTab = (next: MagicBackend) => {
    if (next === 'local') return;
    onChangeBackend(next);
    saveMagicTab(next);
    setIdeasOpen(false);
    setHistoryOpen(false);
  };

  const mentionQuery = useMemo(() => {
    const m = prompt.match(/@([^\s]*)$/);
    return m ? m[1].toLowerCase() : null;
  }, [prompt]);

  const mentionOptions = useMemo(() => {
    if (mentionQuery === null) return [];
    const clipLabels = buildClipLabels(project);
    const markerLabels = buildMarkerLabels(project);
    const all = [
      { id: 'playhead', label: 'playhead', sub: L('当前播放头位置', 'Current playhead time') },
      ...(selectedIds.length ? [{ id: 'selected', label: 'selected', sub: L(`${selectedIds.length} 个已选片段`, `${selectedIds.length} selected clip(s)`) }] : []),
      ...(project.playRange
        ? [{
            id: 'in-out',
            label: 'in-out',
            sub: `${formatClock(project.playRange.in)}–${formatClock(project.playRange.out)}`,
          }]
        : []),
      ...markerLabels.map((m) => ({ id: `m-${m.id}`, label: `marker:${m.name}`, sub: formatClock(m.time) })),
      ...clipLabels.map((c) => ({ id: `c-${c.id}`, label: `clip:${c.name}`, sub: `${c.track} · ${formatClock(c.start)}` })),
      ...assets.map((a) => ({ id: a.id, label: a.name.replace(/\s+/g, '_'), sub: a.kind })),
    ];
    return all.filter((o) => o.label.toLowerCase().includes(mentionQuery)).slice(0, 8);
  }, [mentionQuery, project, assets, selectedIds.length, L]);

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionQuery]);

  const insertMention = (label: string) => {
    onChangePrompt(prompt.replace(/@([^\s]*)$/, `@${label} `));
  };

  const backends: Array<{ id: MagicBackend; label: string; dot: string }> = [
    { id: 'claude', label: 'Claude', dot: '#D97757' },
    { id: 'codex', label: 'Codex', dot: '#10A37F' },
    { id: 'cloud', label: L('云端 AI', 'Cloud AI'), dot: '#FF6B35' },
  ];

  const placeholder = (() => {
    const name = backends.find((b) => b.id === backend)?.label ?? L('魔法', 'Magic');
    if (backend === 'local') {
      return hasEdit
        ? L(
            '描述你想调整的内容（时长、节奏、影调、配乐、竖屏），或留空由系统自动润色剪辑。',
            'Describe what to change (length, pace, look, music, vertical), or leave empty to polish the cut.'
          )
        : L(
            '描述你想要的成片（时长、节奏、影调、配乐、竖屏），或留空自动生成最佳剪辑。',
            'Describe the video you want (length, pace, look, music, vertical), or leave empty for the best cut.'
          );
    }
    return hasEdit
      ? L(
          `描述你想修改的内容，或留空由 ${name} 为你优化当前时间轴。`,
          `Describe what to change, or leave empty and ${name} will make the best edit it can.`
        )
      : L(
          `描述你想要的成片效果，或留空由 ${name} 根据媒体库素材自动粗剪。`,
          `Describe the video you want, or leave empty and ${name} will cut from your Media.`
        );
  })();

  const submitWithOptions = () => {
    if (isRunning || backend === 'local') return;
    if (backend === 'claude' || backend === 'codex') {
      onSubmit(prompt, backend, { model: cliModels[backend], effort: cliEffort });
    } else {
      onSubmit(prompt, backend);
    }
  };

  const filteredRecords = useMemo(() => {
    if (recordFilter === 'all') return records;
    return records.filter((r) => r.backend === recordFilter);
  }, [records, recordFilter]);

  const modeDotFor = (b: MagicBackend | 'external') => {
    if (b === 'external') return '#60A5FA';
    return backends.find((item) => item.id === b)?.dot ?? 'var(--text)';
  };

  const modeLabelFor = (b: MagicBackend | 'external', worker?: string) => {
    if (b === 'external') return worker ? `MCP · ${worker}` : L('外部 MCP', 'External MCP');
    return backends.find((item) => item.id === b)?.label ?? worker ?? b;
  };

  const latestRecord = records[0];

  return (
    <div
      data-magic-anchor="magic-panel"
      data-testid="magic-studio-panel"
      role="region"
      aria-label={L('Magic AI 工作台', 'Magic AI Studio')}
      className="flex flex-col h-full shrink-0 min-w-0 overflow-hidden relative z-[47]"
      style={{ width, background: 'var(--panel)' }}
    >
      <div
        className="flex flex-col h-full min-h-0"
      >
        <div
          className="flex items-center justify-between gap-2 px-3 h-9 shrink-0"
          style={{ borderBottom: '1px solid var(--stroke)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles size={13} style={{ color: 'var(--accent)' }} className="shrink-0" />
            <span className="text-[11px] font-semibold tracking-[0.04em] truncate">
              {L('MAGIC 工作台', 'MAGIC STUDIO')}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <div
              className="inline-flex items-center gap-0.5 p-0.5 rounded-lg"
              style={{ background: 'var(--bg)', border: '1px solid var(--stroke)' }}
            >
              <button
                onClick={() => onChangePanelTab('run')}
                className="px-2 py-0.5 rounded-md text-[10px] font-semibold transition-colors"
                style={{
                  background: panelTab === 'run' ? 'var(--raised)' : 'transparent',
                  color: panelTab === 'run' ? 'var(--text)' : 'var(--text-dim)',
                }}
              >
                {L('操作台', 'Run')}
              </button>
              <button
                onClick={() => onChangePanelTab('templates')}
                className="px-2 py-0.5 rounded-md text-[10px] font-semibold transition-colors"
                style={{
                  background: panelTab === 'templates' ? 'var(--raised)' : 'transparent',
                  color: panelTab === 'templates' ? 'var(--text)' : 'var(--text-dim)',
                }}
              >
                {L('模板', 'Templates')}
              </button>
              <button
                onClick={() => onChangePanelTab('activity')}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold transition-colors"
                style={{
                  background: panelTab === 'activity' ? 'var(--raised)' : 'transparent',
                  color: panelTab === 'activity' ? 'var(--text)' : 'var(--text-dim)',
                }}
              >
                {isRunning && (
                  <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: 'var(--accent)' }} />
                )}
                <span>{L('记录', 'Logs')}</span>
                {records.length > 0 && (
                  <span
                    className="px-1 rounded text-[9px] mono-num"
                    style={{ background: 'var(--button)', color: 'var(--text-dim)' }}
                  >
                    {records.length}
                  </span>
                )}
              </button>
            </div>
            <button
              onClick={onClose}
              className="vt-hover p-1 rounded"
              style={{ color: 'var(--text-dim)' }}
              title={L('关闭面板 (Esc)', 'Close panel (Esc)')}
            >
              <X size={13} />
            </button>
          </div>
        </div>

        {completionNote && !isRunning && (
          <div
            className="mx-3 mt-2.5 p-2.5 rounded-lg space-y-1.5 shrink-0"
            style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                <Sparkles size={11} style={{ color: 'var(--accent)' }} />
                <span>{completionNote.worker}</span>
                {completionNote.detail && (
                  <span className="text-[10px] font-normal" style={{ color: 'var(--text-faint)' }}>
                    {completionNote.detail}
                  </span>
                )}
              </div>
              <button onClick={onDismissNote} className="vt-hover p-0.5 rounded" style={{ color: 'var(--text-dim)' }}>
                <X size={11} />
              </button>
            </div>
            <div className="text-[11px] leading-relaxed select-text max-h-24 overflow-y-auto whitespace-pre-wrap break-words" style={{ color: 'var(--text)' }}>
              {completionNote.summary || L('已完成。', 'Done.')}
            </div>
            {completionNote.changed && (
              <div className="flex justify-end">
                <button
                  onClick={onUndo}
                  className="vt-btn inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px]"
                  style={{ background: 'var(--button)', color: 'var(--text)' }}
                >
                  <RotateCcw size={10} /> {L('撤销', 'Undo')}
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex-1 min-h-0 flex flex-col p-3 gap-2.5 overflow-hidden">
        {panelTab === 'run' ? (
          <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-y-auto pr-0.5">
            <div className="space-y-1 shrink-0">
              <div className="flex items-center justify-between text-[10px]" style={{ color: 'var(--text-faint)' }}>
                <span>{L('常选执行方式（自动记住）', 'Default execution mode (pinned)')}</span>
                <span>{L('切换后自动作为下次默认', 'Remembers your pick')}</span>
              </div>
        <div
          className="grid grid-cols-4 gap-0.5 p-0.5 rounded-lg"
          style={{ background: 'var(--bg)' }}
        >
          {backends.map((b) => {
            const active = backend === b.id;
            return (
              <button
                key={b.id}
                onClick={() => selectTab(b.id)}
                className="inline-flex items-center justify-center gap-1.5 h-7 rounded-md text-[11px] font-semibold transition-colors"
                style={{
                  background: active ? 'var(--raised)' : 'transparent',
                  color: active ? 'var(--text)' : 'var(--text-dim)',
                  border: active ? '1px solid var(--stroke)' : '1px solid transparent',
                }}
              >
                <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: b.dot }} />
                {b.label}
              </button>
            );
          })}
        </div>
            </div>

            <div className="flex items-center justify-between pt-0.5">
              <span className="text-[12.5px] font-semibold">
                {hasEdit ? L('你想如何修改？', 'What should change?') : L('你想生成什么视频？', 'What should it make?')}
              </span>
              <div className="flex items-center gap-1 relative">
                <button
                  onClick={() => {
                    setIdeasOpen((v) => !v);
                    setHistoryOpen(false);
                  }}
                  className="vt-btn inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px]"
                  style={{ background: 'var(--button)', color: 'var(--text-dim)' }}
                >
                  <Lightbulb size={11} /> {L('灵感', 'Ideas')} <ChevronDown size={10} />
                </button>
                {history.length > 0 && (
                  <button
                    onClick={() => {
                      setHistoryOpen((v) => !v);
                      setIdeasOpen(false);
                    }}
                    className="vt-btn inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px]"
                    style={{ background: 'var(--button)', color: 'var(--text-dim)' }}
                    title={L('历史提示词', 'Prompt history')}
                  >
                    <History size={11} />
                  </button>
                )}
                {ideasOpen && (
                  <div
                    className="absolute right-0 top-7 z-50 w-64 rounded-lg p-1.5 shadow-2xl space-y-0.5 max-h-[420px] overflow-y-auto"
                    style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-field-stroke)' }}
                  >
                    {hasEdit && (
                      <>
                        <div className="px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-faint)' }}>
                          {L('优化', 'Improve')}
                        </div>
                        {IDEAS_IMPROVE.map((idea) => (
                          <button
                            key={idea.name}
                            onClick={() => {
                              onChangePrompt(locale === 'zh' ? idea.promptZh : idea.prompt);
                              setIdeasOpen(false);
                            }}
                            className="vt-hover w-full text-left px-2 py-1 rounded text-[11px]"
                            style={{ color: 'var(--text)' }}
                          >
                            {locale === 'zh' ? idea.nameZh : idea.name}
                          </button>
                        ))}
                      </>
                    )}
                    <div className="px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-faint)' }}>
                      {L('创作', 'Create')}
                    </div>
                    {IDEAS_CREATE.map((idea) => (
                      <button
                        key={idea.name}
                        onClick={() => {
                          onChangePrompt(locale === 'zh' ? idea.promptZh : idea.prompt);
                          setIdeasOpen(false);
                        }}
                        className="vt-hover w-full text-left px-2 py-1 rounded text-[11px]"
                        style={{ color: 'var(--text)' }}
                      >
                        {locale === 'zh' ? idea.nameZh : idea.name}
                      </button>
                    ))}
                    <div className="px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-faint)' }}>
                      {L('声音', 'Sound')}
                    </div>
                    {IDEAS_SOUND.map((idea) => (
                      <button
                        key={idea.name}
                        onClick={() => {
                          onChangePrompt(locale === 'zh' ? idea.promptZh : idea.prompt);
                          setIdeasOpen(false);
                        }}
                        className="vt-hover w-full text-left px-2 py-1 rounded text-[11px]"
                        style={{ color: 'var(--text)' }}
                      >
                        {locale === 'zh' ? idea.nameZh : idea.name}
                      </button>
                    ))}
                  </div>
                )}

                {historyOpen && (
                  <div
                    className="absolute right-0 top-7 z-50 w-72 rounded-lg p-1.5 shadow-2xl space-y-0.5 max-h-64 overflow-y-auto"
                    style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-field-stroke)' }}
                  >
                    {history.map((h, i) => (
                      <button
                        disabled={h.tab === 'local'}
                        key={`${h.timestamp}-${i}`}
                        onClick={() => {
                          onChangePrompt(h.text);
                          setHistoryOpen(false);
                        }}
                        className="vt-hover w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded text-left text-[11px]"
                      >
                        <span className="truncate" style={{ color: 'var(--text)' }}>
                          {h.text}
                        </span>
                        <span
                          className="shrink-0 px-1.5 py-0.5 rounded-full text-[9px] font-semibold capitalize"
                          style={{ background: 'var(--raised)', color: 'var(--text-dim)' }}
                        >
                          {h.tab === 'local' ? L('旧本地（已停用）','Retired Local') : h.tab}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <textarea
              autoFocus
              rows={4}
              value={prompt}
              onChange={(e) => onChangePrompt(e.target.value)}
              placeholder={placeholder}
              className="w-full p-2.5 rounded-lg text-[12px] outline-none resize-none shrink-0"
              style={{ background: 'var(--sheet-field)', color: 'var(--text)', border: '1px solid var(--sheet-field-stroke)' }}
              onKeyDown={(e) => {
                if (mentionOptions.length > 0) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setMentionIndex((i) => (i + 1) % mentionOptions.length);
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setMentionIndex((i) => (i - 1 + mentionOptions.length) % mentionOptions.length);
                    return;
                  }
                  if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                    e.preventDefault();
                    insertMention(mentionOptions[mentionIndex].label);
                    return;
                  }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submitWithOptions();
                  return;
                }
                if (e.key === 'Escape') onClose();
              }}
            />

            {mentionOptions.length > 0 && (
              <div
                className="rounded-lg p-1 space-y-0.5 max-h-36 overflow-y-auto"
                style={{ background: 'var(--field)', border: '1px solid var(--stroke)' }}
              >
                {mentionOptions.map((opt, idx) => (
                  <button
                    key={opt.id}
                    onClick={() => insertMention(opt.label)}
                    className="w-full flex items-center justify-between px-2 py-1 rounded text-[11px]"
                    style={{
                      background: idx === mentionIndex ? 'var(--hover)' : 'transparent',
                      color: 'var(--text)',
                    }}
                  >
                    <span>@{opt.label}</span>
                    <span className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
                      {opt.sub}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between pt-0.5">
              <div className="text-[10.5px] flex items-center gap-1.5 flex-wrap" style={{ color: 'var(--text-faint)' }}>
                {backend === 'cloud' ? (
                  cloudReady ? (
                    <span>{L(`模型: ${cloudModel}`, `Model: ${cloudModel}`)}</span>
                  ) : (
                    <button onClick={onOpenSettings} className="underline" style={{ color: 'var(--accent)' }}>
                      {L('前往设置配置 API Key', 'Configure API Key in Settings')}
                    </button>
                  )
                ) : backend === 'local' ? (
                  <span>{L('本地节拍与规则规划器 · 本机运行', 'Instant beat & rule planner · On this PC')}</span>
                ) : (
                  <>
                    <select
                      value={cliModels[backend]}
                      onChange={(e) => {
                        const next = { ...cliModels, [backend]: e.target.value };
                        setCliModels(next);
                        try {
                          localStorage.setItem('vectrail.magicCliModels.v2', JSON.stringify(next));
                        } catch {
                          // ignore
                        }
                      }}
                      className="px-2 py-0.5 rounded-full text-[10px] outline-none"
                      style={{ background: 'var(--button)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                      title={L('模型', 'Model')}
                    >
                      <option value="" style={{ background: 'var(--panel)', color: 'var(--text)' }}>
                        {cliDiscovery[backend]?.currentModel
                          ? `${L('CLI 默认', 'CLI Default')} (${cliDiscovery[backend]!.currentModel})`
                          : L('CLI 默认模型', 'CLI Default')}
                      </option>
                      {(cliDiscovery[backend]?.models ?? [])
                        .filter((m) => m.id)
                        .map((m) => (
                          <option key={m.id} value={m.id} style={{ background: 'var(--panel)', color: 'var(--text)' }}>
                            {m.displayName}
                          </option>
                        ))}
                    </select>
                    <select
                      value={cliEffort}
                      onChange={(e) => {
                        setCliEffort(e.target.value);
                        try {
                          localStorage.setItem('vectrail.magicCliEffort.v2', e.target.value);
                        } catch {
                          // ignore
                        }
                      }}
                      className="px-2 py-0.5 rounded-full text-[10px] outline-none"
                      style={{ background: 'var(--button)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                      title={L('思考深度', 'Reasoning effort')}
                    >
                      {MAGIC_EFFORTS.map((ef) => (
                        <option key={ef.id || 'default'} value={ef.id} style={{ background: 'var(--panel)', color: 'var(--text)' }}>
                          {locale === 'zh' ? ef.labelZh : ef.label}
                        </option>
                      ))}
                    </select>
                    {cliDiscovery[backend]?.discoveryStatus === 'error' && cliDiscovery[backend]?.discoveryError && (
                      <span className="text-[10px] text-red-400 truncate max-w-[180px]" title={cliDiscovery[backend]!.discoveryError}>
                        {cliDiscovery[backend]!.discoveryError}
                      </span>
                    )}
                  </>
                )}
              </div>
              {isRunning ? (
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => onChangePanelTab('activity')}
                    className="px-3 py-1.5 rounded-full text-[11px] font-semibold"
                    style={{ background: 'var(--button)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                  >
                    {L('查看实时过程', 'View live steps')}
                  </button>
                  <button
                    onClick={onStop}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-semibold"
                    style={{ background: 'var(--accent)', color: '#FFFFFF' }}
                  >
                    <Square size={9} fill="#FFFFFF" stroke="#FFFFFF" />
                    {L('停止', 'Stop')}
                  </button>
                </div>
              ) : (
                <button
                  disabled={backend === 'cloud' && !cloudReady}
                  onClick={submitWithOptions}
                  className="px-4 py-1.5 rounded-full text-[11px] font-semibold disabled:opacity-40"
                  style={{ background: 'var(--text)', color: 'var(--on-text)' }}
                >
                  {L('开始执行', 'Make it')}
                </button>
              )}
            </div>

            {latestRecord && (
              <button
                onClick={() => {
                  setExpandedRunId(latestRecord.id);
                  onChangePanelTab('activity');
                }}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left transition-colors vt-hover mt-auto shrink-0"
                style={{ background: 'var(--bg)', border: '1px solid var(--stroke)' }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ background: modeDotFor(latestRecord.backend) }}
                  />
                  <span className="text-[10.5px] font-semibold shrink-0">
                    {modeLabelFor(latestRecord.backend, latestRecord.worker)}
                  </span>
                  <span className="text-[10.5px] truncate" style={{ color: 'var(--text-dim)' }}>
                    {latestRecord.status === 'running'
                      ? activeStatus?.status || L('正在执行...', 'Running...')
                      : latestRecord.summary || latestRecord.prompt || L('已完成', 'Done')}
                  </span>
                </div>
                <span className="text-[10px] shrink-0" style={{ color: 'var(--accent)' }}>
                  {L('过程与记录 →', 'Steps →')}
                </span>
              </button>
            )}
          </div>
        ) : panelTab === 'templates' ? (
          <TemplateStudio
            project={project}
            backend={backend}
            isRunning={isRunning}
            cliModels={cliModels}
            cliEffort={cliEffort}
            onApplyPrompt={(nextPrompt) => {
              onChangePrompt(nextPrompt);
              onChangePanelTab('run');
            }}
            onSubmitTemplate={onSubmit}
            onSnapshotApplied={onSnapshotApplied}
            onNotify={onNotify}
          />
        ) : (
          <div className="flex flex-col min-h-0 flex-1 space-y-2">
            <div className="flex items-center justify-between gap-1.5 shrink-0">
              <div className="flex items-center gap-1 flex-wrap">
                {(
                  [
                    { id: 'all', label: L('全部', 'All') },
                    { id: 'claude', label: 'Claude' },
                    { id: 'codex', label: 'Codex' },
                    { id: 'cloud', label: L('云端', 'Cloud') },
                    { id: 'local', label: L('旧本地（已停用）', 'Retired Local') },
                    { id: 'external', label: 'MCP' },
                  ] as const
                ).map((f) => {
                  const active = recordFilter === f.id;
                  return (
                    <button
                      key={f.id}
                      onClick={() => setRecordFilter(f.id)}
                      className="px-2 py-0.5 rounded-full text-[10px] font-medium transition-colors"
                      style={{
                        background: active ? 'var(--raised)' : 'var(--bg)',
                        color: active ? 'var(--text)' : 'var(--text-dim)',
                        border: `1px solid ${active ? 'var(--stroke)' : 'transparent'}`,
                      }}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
              {records.length > 0 && (
                <button
                  onClick={onClearRecords}
                  disabled={isRunning}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] disabled:opacity-40 vt-hover"
                  style={{ color: 'var(--text-dim)' }}
                  title={L('清空历史记录', 'Clear records')}
                >
                  <Trash2 size={10} />
                  {L('清空', 'Clear')}
                </button>
              )}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
              {filteredRecords.length === 0 ? (
                <div
                  className="py-10 px-4 text-center rounded-lg text-[11.5px] space-y-1.5"
                  style={{ background: 'var(--bg)', color: 'var(--text-dim)', border: '1px solid var(--stroke)' }}
                >
                  <div>{L('暂无操作过程与记录。', 'No operation logs yet.')}</div>
                  <div className="text-[10.5px]" style={{ color: 'var(--text-faint)' }}>
                    {L(
                      '无论使用 Claude、Codex、云端 AI、本地引擎，还是外部 MCP 客户端，所有执行步骤与历史都会记录在这里。',
                      'Runs from Claude, Codex, Cloud AI, Local, or external MCP clients appear here with step-by-step details.'
                    )}
                  </div>
                </div>
              ) : (
                filteredRecords.map((rec, recIdx) => {
                  const expanded = expandedRunId === rec.id;
                  const statusBadge = (() => {
                    if (rec.status === 'running') {
                      return {
                        label: activeStatus?.status || L('执行中', 'Running'),
                        bg: 'rgba(255, 107, 53, 0.14)',
                        color: 'var(--accent)',
                      };
                    }
                    if (rec.status === 'error') {
                      return {
                        label: L('失败', 'Failed'),
                        bg: 'rgba(239, 68, 68, 0.14)',
                        color: '#EF4444',
                      };
                    }
                    if (rec.status === 'cancelled') {
                      return {
                        label: L('已停止', 'Stopped'),
                        bg: 'var(--button)',
                        color: 'var(--text-dim)',
                      };
                    }
                    return {
                      label: rec.changed ? L('已应用', 'Applied') : L('已完成', 'Done'),
                      bg: 'rgba(16, 185, 129, 0.14)',
                      color: '#10B981',
                    };
                  })();

                  return (
                    <div
                      key={rec.id}
                      className="rounded-lg overflow-hidden"
                      style={{ background: 'var(--bg)', border: '1px solid var(--stroke)' }}
                    >
                      <button
                        onClick={() => setExpandedRunId(expanded ? null : rec.id)}
                        className="w-full px-2.5 py-2 flex items-start justify-between gap-2 text-left vt-hover"
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          <span className="mt-1 shrink-0" style={{ color: 'var(--text-faint)' }}>
                            {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                          </span>
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ background: modeDotFor(rec.backend) }}
                              />
                              <span className="text-[11px] font-semibold">
                                {modeLabelFor(rec.backend, rec.worker)}
                              </span>
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full text-[9.5px] font-semibold max-w-[160px] truncate"
                                style={{ background: statusBadge.bg, color: statusBadge.color }}
                              >
                                {rec.status === 'running' && <Loader2 size={9} className="animate-spin shrink-0" />}
                                <span className="truncate">{statusBadge.label}</span>
                              </span>
                              <span className="text-[9.5px]" style={{ color: 'var(--text-faint)' }}>
                                {formatClockTime(rec.startedAt)}
                              </span>
                            </div>
                            <div className="text-[11px] truncate" style={{ color: 'var(--text)' }}>
                              {rec.prompt || L('自动智能剪辑', 'Auto Magic edit')}
                            </div>
                          </div>
                        </div>
                        <span className="text-[9.5px] shrink-0 mt-0.5" style={{ color: 'var(--text-faint)' }}>
                          {rec.steps.length} {L('步', 'steps')}
                        </span>
                      </button>

                      {expanded && (
                        <div
                          className="px-2.5 pb-2.5 pt-1.5 space-y-2 border-t"
                          style={{ borderColor: 'var(--stroke)' }}
                        >
                          {rec.detail && (
                            <div className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
                              {rec.detail}
                            </div>
                          )}

                          {rec.steps.length > 0 && (
                            <div className="space-y-1 max-h-[210px] overflow-y-auto pr-0.5">
                              {rec.steps.map((step) => (
                                <div
                                  key={step.id}
                                  className="flex items-start gap-2 px-2 py-1.5 rounded text-[10.5px]"
                                  style={{ background: 'var(--panel)' }}
                                >
                                  <span className="mt-0.5 shrink-0">
                                    {step.status === 'running' ? (
                                      <Loader2 size={11} className="animate-spin" style={{ color: 'var(--accent)' }} />
                                    ) : step.status === 'error' ? (
                                      <AlertTriangle size={11} style={{ color: '#EF4444' }} />
                                    ) : (
                                      <Check size={11} style={{ color: '#10B981' }} />
                                    )}
                                  </span>
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-medium truncate" style={{ color: 'var(--text)' }}>
                                        {step.title}
                                      </span>
                                      <span className="text-[9.5px] shrink-0" style={{ color: 'var(--text-faint)' }}>
                                        {formatClockTime(step.timestamp)}
                                      </span>
                                    </div>
                                    {step.detail && (
                                      <div
                                        className="text-[10px] leading-snug break-words select-text"
                                        style={{ color: 'var(--text-dim)' }}
                                      >
                                        {step.detail}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          {rec.summary && (
                            <div
                              className="px-2 py-1.5 rounded text-[11px] leading-relaxed whitespace-pre-wrap break-words select-text"
                              style={{ background: 'var(--raised)', color: 'var(--text)' }}
                            >
                              {rec.summary}
                            </div>
                          )}

                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <div className="flex items-center gap-1.5">
                              {rec.status === 'running' && (
                                <button
                                  onClick={onStop}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold"
                                  style={{ background: 'var(--accent)', color: '#FFFFFF' }}
                                >
                                  <Square size={8} fill="#FFFFFF" stroke="#FFFFFF" />
                                  {L('停止执行', 'Stop')}
                                </button>
                              )}
                              {rec.status !== 'running' && rec.changed && recIdx === 0 && (
                                <button
                                  onClick={onUndo}
                                  className="vt-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-medium"
                                  style={{ background: 'var(--button)', color: 'var(--text)' }}
                                >
                                  <RotateCcw size={10} />
                                  {L('撤销此次剪辑', 'Undo edit')}
                                </button>
                              )}
                            </div>
                            {rec.backend !== 'external' && rec.status !== 'running' && (
                              <button
                                onClick={() => {
                                  selectTab(rec.backend as MagicBackend);
                                  if (rec.prompt) onChangePrompt(rec.prompt);
                                  onChangePanelTab('run');
                                }}
                                className="vt-btn px-2.5 py-1 rounded-full text-[10px] font-medium"
                                style={{ background: 'var(--button)', color: 'var(--text)' }}
                              >
                                {L('回到操作台复用', 'Reuse in Run')}
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
        </div>
      </div>
    </div>
  );
};

export const MagicNotePopover: React.FC<{
  worker: string;
  detail?: string;
  summary: string;
  changed: boolean;
  onUndo: () => void;
  onClose: () => void;
}> = ({ worker, detail, summary, changed, onUndo, onClose }) => {
  const { L } = useI18n();
  return (
    <div className="fixed bottom-5 right-5 z-50 w-[340px] max-w-[calc(100vw-32px)]">
      <div
        className="rounded-xl p-3.5 space-y-2.5 shadow-2xl backdrop-blur-md"
        style={{ background: 'var(--panel)', border: '1px solid var(--sheet-field-stroke)' }}
      >
        <div className="flex items-center gap-2">
          <Sparkles size={13} style={{ color: 'var(--accent)' }} />
          <span className="text-[12px] font-semibold">{worker}</span>
          {detail && (
            <span className="text-[10.5px]" style={{ color: 'var(--text-faint)' }}>
              {detail}
            </span>
          )}
        </div>
        <div
          className="text-[12px] leading-relaxed select-text max-h-[300px] overflow-y-auto whitespace-pre-wrap break-words pr-1"
          style={{ color: 'var(--text)' }}
        >
          {summary || L('已完成。', 'Done.')}
        </div>
        <div className="flex items-center justify-between pt-0.5">
          {changed ? (
            <button
              onClick={() => {
                onClose();
                onUndo();
              }}
              className="vt-btn inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-medium"
              style={{ background: 'var(--button)', color: 'var(--text)' }}
            >
              <RotateCcw size={11} /> {L('撤销', 'Undo')}
            </button>
          ) : (
            <span />
          )}
          <button
            onClick={onClose}
            className="px-3.5 py-1 rounded-full text-[11px] font-semibold"
            style={{ background: 'var(--text)', color: 'var(--on-text)' }}
          >
            {L('完成', 'Done')}
          </button>
        </div>
      </div>
    </div>
  );
};

type SettingsCategoryId =
  | 'general'
  | 'providers'
  | 'audio'
  | 'storage'
  | 'dependencies'
  | 'advanced'
  | 'shortcuts'
  | 'about';

const SETTINGS_CATEGORIES: Array<{
  id: SettingsCategoryId;
  label: string;
  labelZh: string;
  desc: string;
  descZh: string;
}> = [
  { id: 'general', label: 'General', labelZh: '通用', desc: 'Appearance, language, workspace', descZh: '外观、语言、工作区' },
  { id: 'providers', label: 'Models & Providers', labelZh: '模型与提供商', desc: 'Local agents and API providers', descZh: '本机 Agent 与 API 供应商' },
  { id: 'audio', label: 'Audio & Subtitles', labelZh: '音频与字幕', desc: 'ASR service and local models', descZh: 'ASR 服务与本地模型' },
  { id: 'storage', label: 'Project & Storage', labelZh: '项目与存储', desc: 'Auto-save and recovery', descZh: '自动保存与恢复' },
  { id: 'dependencies', label: 'Dependencies & Performance', labelZh: '依赖与性能', desc: 'FFmpeg, fonts and toolchain', descZh: 'FFmpeg、字体与工具链' },
  { id: 'advanced', label: 'Advanced Connections', labelZh: '高级连接', desc: 'MCP and external agents', descZh: 'MCP 与外部 Agent' },
  { id: 'shortcuts', label: 'Shortcuts', labelZh: '快捷键', desc: 'Keyboard operations', descZh: '键盘操作' },
  { id: 'about', label: 'About & Updates', labelZh: '关于与更新', desc: 'Version and updates', descZh: '版本与更新' },
];

const SettingsGroup: React.FC<{
  title: string;
  hint?: string;
  children: React.ReactNode;
}> = ({ title, hint, children }) => (
  <section className="space-y-2">
    <div>
      <div className="text-[11px] font-semibold tracking-[0.04em]" style={{ color: 'var(--text-dim)' }}>
        {title}
      </div>
      {hint && (
        <div className="text-[10.5px] mt-0.5 leading-relaxed" style={{ color: 'var(--text-faint)' }}>
          {hint}
        </div>
      )}
    </div>
    {children}
  </section>
);

export const SettingsModal: React.FC<{
  theme: AppThemeName;
  shortcutMap: Record<string, string>;
  initialCategory?: SettingsCategoryId;
  magicAnimated?: boolean;
  onChangeMagicAnimated?: (enabled: boolean) => void;
  onPluginsChange?: (plugins: PluginSummary[]) => void;
  onOpenMarketplace?: () => void;
  onUseAgentModel?: (provider: AgentProviderId, model: string, effort: string) => void;
  onUpdateShortcuts: (next: Record<string, string>) => void;
  onChangeTheme: (t: AppThemeName) => void;
  onFfmpegChange?: (status: FfmpegStatus) => void;
  onClose: () => void;
}> = ({
  theme,
  shortcutMap,
  initialCategory = 'general',
  magicAnimated = true,
  onChangeMagicAnimated,
  onOpenMarketplace,
  onUseAgentModel,
  onUpdateShortcuts,
  onChangeTheme,
  onFfmpegChange,
  onClose,
}) => {
  const { locale, setLocale, L } = useI18n();
  const [category, setCategory] = useState<SettingsCategoryId>(initialCategory);
  const [mcp, setMcp] = useState<MCPStatusInfo | null>(null);
  const [whisper, setWhisper] = useState<WhisperStatus | null>(null);
  const [cloudAi, setCloudAi] = useState<CloudAiConfig>({
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
  });
  // Saving is only allowed once the real configuration has been loaded, so a
  // stale default snapshot can never overwrite the user's stored values.
  const [cloudLoaded, setCloudLoaded] = useState(false);
  const [cloudStatus, setCloudStatus] = useState('');
  const [asrBusy, setAsrBusy] = useState(false);
  const [clearAsrKey, setClearAsrKey] = useState(false);
  const [asrExpanded, setAsrExpanded] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [autoSave, setAutoSave] = useState(true);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [recordingId, setRecordingId] = useState<ShortcutActionId | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  useEffect(() => {
    void window.vectrail.getMcpStatus().then(setMcp);
    void window.vectrail.getWhisperStatus().then(setWhisper);
    void window.vectrail
      .getCloudAiConfig()
      .then((cfg) => {
        setCloudAi(cfg);
        setCloudLoaded(true);
      })
      .catch(() => undefined);
    void window.vectrail.getAutoSave().then(setAutoSave);
  }, []);

  useEffect(() => {
    if (!recordingId) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRecordingId(null);
        return;
      }
      const combo = formatEventCombo(e);
      if (!combo) return;
      const next = { ...shortcutMap, [recordingId]: combo };
      onUpdateShortcuts(next);
      setRecordingId(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recordingId, shortcutMap, onUpdateShortcuts]);

  const bindings = mergeShortcutBindings(shortcutMap);
  const active = SETTINGS_CATEGORIES.find((c) => c.id === category)!;

  const saveAsr = async () => {
    if (!cloudLoaded) return;
    setAsrBusy(true);
    try {
      // Only the ASR fields are written here. Sending the whole object would
      // overwrite a model/key change made in Models & Providers with this
      // panel's stale snapshot.
      const saved = await window.vectrail.saveCloudAiConfig({
        asrProvider: cloudAi.asrProvider,
        asrModel: cloudAi.asrModel,
        asrBaseUrl: cloudAi.asrBaseUrl,
        asrApiKey: clearAsrKey ? '' : cloudAi.asrApiKey || undefined,
      });
      setCloudAi(saved);
      setClearAsrKey(false);
      setWhisper(await window.vectrail.getWhisperStatus());
      setCloudStatus(L('已保存', 'Saved'));
    } catch (err) {
      setCloudStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setAsrBusy(false);
    }
  };

  const chipStyle = (selected: boolean) => ({
    background: selected ? 'var(--raised)' : 'var(--sheet-field)',
    color: selected ? 'var(--text)' : 'var(--text-dim)',
    border: selected ? '1px solid var(--accent)' : '1px solid var(--sheet-field-stroke)',
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={L('设置', 'Settings')}
        data-testid="settings-dialog"
        className="w-[1040px] max-w-[96vw] h-[min(720px,90vh)] flex flex-col rounded-xl shadow-2xl overflow-hidden"
        style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-field-stroke)' }}
      >
        <div
          className="flex items-center justify-between px-5 py-3 shrink-0"
          style={{ borderBottom: '1px solid var(--stroke)' }}
        >
          <span className="text-[14px] font-semibold">{L('设置', 'Settings')}</span>
          <button
            onClick={onClose}
            aria-label={L('关闭设置窗口', 'Close Settings Dialog')}
            className="vt-hover p-1 rounded"
            style={{ color: 'var(--text-dim)' }}
          >
            <X size={15} />
          </button>
        </div>

        <div className="flex flex-1 min-h-0">
          <nav
            aria-label={L('设置分类', 'Settings categories')}
            data-testid="settings-nav"
            className="w-[214px] shrink-0 overflow-y-auto py-3 pl-3 pr-2 space-y-0.5"
            style={{ borderRight: '1px solid var(--stroke)' }}
          >
            {SETTINGS_CATEGORIES.map((c) => {
              const isActive = c.id === category;
              return (
                <button
                  key={c.id}
                  onClick={() => setCategory(c.id)}
                  aria-current={isActive ? 'page' : undefined}
                  data-testid={`settings-nav-${c.id}`}
                  className="w-full text-left px-2.5 py-2 rounded-lg"
                  style={{
                    background: isActive ? 'var(--raised)' : 'transparent',
                    borderLeft: isActive ? '2px solid var(--accent)' : '2px solid transparent',
                  }}
                >
                  <div
                    className="text-[12px] font-medium"
                    style={{ color: isActive ? 'var(--text)' : 'var(--text-dim)' }}
                  >
                    {L(c.labelZh, c.label)}
                  </div>
                  <div className="text-[10px] leading-snug mt-0.5" style={{ color: 'var(--text-faint)' }}>
                    {L(c.descZh, c.desc)}
                  </div>
                </button>
              );
            })}
          </nav>

          <div className="flex-1 min-w-0 flex flex-col">
            <div
              className="px-5 pt-4 pb-3 shrink-0"
              style={{ borderBottom: '1px solid var(--stroke)' }}
            >
              <div className="text-[15px] font-semibold">{L(active.labelZh, active.label)}</div>
              <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-faint)' }}>
                {L(active.descZh, active.desc)}
              </div>
            </div>

            <div
              data-testid="settings-content"
              className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-5 py-4 space-y-6"
            >
              {category === 'general' && (
                <SettingsGroup title={L('外观', 'Appearance')}>
                  <div className="text-[11px] mb-2" style={{ color: 'var(--text-dim)' }}>
                    {L('外观主题', 'Theme')}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {(Object.keys(THEMES) as AppThemeName[]).map((name) => {
                      const selected = theme === name;
                      return (
                        <button
                          key={name}
                          onClick={() => onChangeTheme(name)}
                          aria-pressed={selected}
                          data-testid={`settings-theme-${name}`}
                          className="vt-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-[11px]"
                          style={chipStyle(selected)}
                        >
                          {selected && <Check size={11} />}
                          {locale === 'zh' ? THEME_LABELS_ZH[name] : name}
                        </button>
                      );
                    })}
                  </div>
                </SettingsGroup>
              )}

              {category === 'general' && (
                <SettingsGroup title={L('语言', 'Language')}>
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        { id: 'zh', label: '简体中文' },
                        { id: 'en', label: 'English' },
                      ] as const
                    ).map((opt) => {
                      const selected = locale === opt.id;
                      return (
                        <button
                          key={opt.id}
                          onClick={() => setLocale(opt.id)}
                          aria-pressed={selected}
                          data-testid={`settings-locale-${opt.id}`}
                          className="vt-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-[11px] font-medium"
                          style={chipStyle(selected)}
                        >
                          {selected && <Check size={11} />}
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </SettingsGroup>
              )}

              {category === 'general' && (
                <SettingsGroup title={L('工作区', 'Workspace')}>
                  <label
                    className="flex items-center justify-between px-2.5 py-2 rounded cursor-pointer"
                    style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)' }}
                  >
                    <div className="min-w-0 pr-3">
                      <div className="text-[11.5px] font-medium">
                        {L('显示 AI 动画与光标', 'Show AI animations & cursors')}
                      </div>
                      <div className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
                        {L(
                          '扫描框、闪烁光点、幽灵预览与实时 AI 协作光标',
                          'Scan brackets, shimmer dots, ghost previews, and live AI cursors'
                        )}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={magicAnimated}
                      onChange={async (e) => {
                        const val = await window.vectrail.setMagicAnimated(e.target.checked);
                        onChangeMagicAnimated?.(val);
                      }}
                    />
                  </label>
                </SettingsGroup>
              )}

              {category === 'providers' && (
                <ModelsProvidersPanel
                  onOpenPluginCenter={onOpenMarketplace}
                  onUseModel={onUseAgentModel}
                />
              )}

              {category === 'audio' && (
                <>
                  <SettingsGroup
                    title={L('云端语音转录', 'Cloud speech transcription')}
                    hint={L(
                      '转写优先走云端 API，不占本机算力。',
                      'Transcriptions run via the cloud API first.'
                    )}
                  >
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <label>
                        {L('ASR Provider', 'ASR Provider')}
                        <select
                          value={cloudAi.asrProvider ?? 'openai'}
                          data-testid="settings-asr-provider"
                          onChange={(e) =>
                            setCloudAi({
                              ...cloudAi,
                              asrProvider: e.target.value === 'elevenlabs' ? 'elevenlabs' : 'openai',
                            })
                          }
                          className="mt-1 w-full px-2 py-1 rounded outline-none"
                          style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                        >
                          <option value="openai">
                            {L('OpenAI 兼容 (Whisper / Groq / 硅基)', 'OpenAI-Compatible (Whisper / Groq)')}
                          </option>
                          <option value="elevenlabs">ElevenLabs Scribe</option>
                        </select>
                      </label>
                      <label>
                        {L('ASR 模型 (选填)', 'ASR Model (Optional)')}
                        <input
                          value={cloudAi.asrModel ?? ''}
                          data-testid="settings-asr-model"
                          onChange={(e) => setCloudAi({ ...cloudAi, asrModel: e.target.value })}
                          placeholder={(cloudAi.asrProvider ?? 'openai') === 'elevenlabs' ? 'scribe_v1' : 'whisper-1'}
                          className="mono-num mt-1 w-full px-2 py-1 rounded outline-none"
                          style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                        />
                      </label>
                    </div>
                    <div className="flex items-center justify-between gap-3 pt-1">
                      <span className="text-[10px]" style={{ color: 'var(--text-dim)' }}>
                        {cloudStatus ||
                          L(
                            'ASR 复用「模型与提供商 · API 供应商」中的接口地址与密钥。',
                            'ASR reuses the Base URL and key from Models & Providers.'
                          )}
                      </span>
                      <button
                        disabled={asrBusy || !cloudLoaded}
                        onClick={() => void saveAsr()}
                        data-testid="settings-asr-save"
                        className="vt-btn px-2.5 py-1 rounded text-[11px] font-medium shrink-0"
                        style={{ background: 'var(--button)', color: 'var(--text)' }}
                      >
                        {L('保存', 'Save')}
                      </button>
                    </div>
                  </SettingsGroup>

                  <SettingsGroup title={L('独立 ASR 覆盖（可选）', 'Independent ASR override (optional)')}>
                    <button
                      onClick={() => setAsrExpanded((v) => !v)}
                      aria-expanded={asrExpanded}
                      data-testid="settings-asr-override-toggle"
                      className="vt-btn inline-flex items-center gap-1 text-[11px]"
                      style={{ color: 'var(--text-dim)' }}
                    >
                      {asrExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      {L('展开', 'Expand')}
                    </button>
                    {asrExpanded && (
                      <div className="grid grid-cols-2 gap-2 text-[11px] mt-2">
                        <label>
                          {L('独立 ASR 接口 (留空复用)', 'ASR Base URL (optional)')}
                          <input
                            value={cloudAi.asrBaseUrl ?? ''}
                            onChange={(e) => setCloudAi({ ...cloudAi, asrBaseUrl: e.target.value })}
                            placeholder={L('留空复用 Base URL', 'Reuse Base URL')}
                            className="mono-num mt-1 w-full px-2 py-1 rounded outline-none"
                            style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                          />
                        </label>
                        <label>
                          {L('独立 ASR Key (留空复用)', 'ASR API Key (optional)')}
                          <input
                            type="password"
                            value={cloudAi.asrApiKey ?? ''}
                            onChange={(e) => {setClearAsrKey(false); setCloudAi({ ...cloudAi, asrApiKey: e.target.value });}}
                            placeholder={clearAsrKey ? L('保存后清除', 'Cleared on save') : cloudAi.asrApiKeyConfigured ? L('已配置，留空保留', 'Configured; leave blank to keep') : L('留空复用 API Key', 'Reuse API Key')}
                            className="mono-num mt-1 w-full px-2 py-1 rounded outline-none"
                            style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                          />
                          {cloudAi.asrApiKeyConfigured && <button type="button" onClick={() => {setClearAsrKey(true); setCloudAi({...cloudAi,asrApiKey:''});}} className="text-[10px] underline">{clearAsrKey ? L('待保存清除', 'Clear pending save') : L('清除独立密钥', 'Clear independent key')}</button>}
                        </label>
                      </div>
                    )}
                  </SettingsGroup>

                  <SettingsGroup title={L('本地模型状态', 'Local model status')}>
                    <div
                      className="px-2.5 py-2 rounded"
                      style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)' }}
                    >
                      <div className="text-[11.5px] font-medium">
                        {whisper?.cloudReady
                          ? L(
                              `云端 ASR 已就绪 (${whisper.cloudProvider === 'elevenlabs' ? 'ElevenLabs' : 'OpenAI 兼容'} · ${whisper.cloudModel || 'whisper-1'})`,
                              `Cloud ASR ready (${whisper.cloudModel || 'whisper-1'})`
                            )
                          : whisper?.modelName
                          ? L(`本地兜底模型已就绪: ${whisper.modelName}`, `Local fallback ready: ${whisper.modelName}`)
                          : L('未配置云端 ASR Key', 'No cloud ASR key configured')}
                      </div>
                      <div className="text-[10px] mt-0.5" style={{ color: 'var(--text-faint)' }}>
                        {whisper?.supported
                          ? L('本地 FFmpeg whisper.cpp 兜底可用', 'Local FFmpeg whisper.cpp fallback available')
                          : L(
                              '本地兜底模型需要带 whisper 滤镜的 FFmpeg，可在「依赖与性能」中查看与安装。',
                              'The local fallback needs an FFmpeg build with the whisper filter - see Dependencies & Performance.'
                            )}
                      </div>
                    </div>
                  </SettingsGroup>
                </>
              )}

              {category === 'storage' && (
                <SettingsGroup title={L('自动保存与恢复', 'Auto-save & recovery')}>
                  <label
                    className="flex items-center justify-between px-2.5 py-2 rounded cursor-pointer"
                    style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)' }}
                  >
                    <div className="min-w-0 pr-3">
                      <div className="text-[11.5px] font-medium">
                        {L('自动保存已保存的工程', 'Auto-save saved projects')}
                      </div>
                      <div className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
                        {L(
                          '自动将编辑写入已打开的 .vectrail 工程文件',
                          'Automatically writes edits to the opened .vectrail file'
                        )}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={autoSave}
                      data-testid="settings-autosave"
                      onChange={async (e) => setAutoSave(await window.vectrail.setAutoSave(e.target.checked))}
                    />
                  </label>
                  <div
                    className="px-2.5 py-2 rounded"
                    style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)' }}
                  >
                    <div className="text-[11.5px] font-medium">{L('崩溃恢复快照', 'Crash recovery snapshot')}</div>
                    <div className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
                      {L(
                        '编辑过程中会写入恢复快照，异常退出后可在「打开工程」时恢复未保存的改动。',
                        'A recovery snapshot is written while editing so unsaved changes can be restored.'
                      )}
                    </div>
                  </div>
                </SettingsGroup>
              )}

              {category === 'dependencies' && (
                <SettingsGroup
                  title={L('依赖体检与安装', 'Dependency doctor & install')}
                  hint={L(
                    '统一体检 FFmpeg / FFprobe / Whisper / yt-dlp / Python / 字体 / 磁盘，并支持官方源、国内镜像与离线导入。',
                    'One doctor for FFmpeg / FFprobe / Whisper / yt-dlp / Python / fonts / disk, with official, China-mirror and offline sources.'
                  )}
                >
                  <DependencyCenterPanel
                    onDoctorUpdated={() => {
                      void window.vectrail.getFfmpegStatus().then((st) => {
                        onFfmpegChange?.(st);
                      });
                      void window.vectrail.getWhisperStatus().then(setWhisper);
                    }}
                  />
                </SettingsGroup>
              )}

              {category === 'advanced' && (
                <SettingsGroup title={L('MCP 服务与 AI 智能体接入', 'MCP server & AI agents')}>
                  <button
                    onClick={() => setAdvancedOpen((v) => !v)}
                    aria-expanded={advancedOpen}
                    data-testid="settings-advanced-toggle"
                    className="vt-btn inline-flex items-center gap-1 text-[11px]"
                    style={{ color: 'var(--text-dim)' }}
                  >
                    {advancedOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    {L('展开高级连接设置', 'Show advanced connections')}
                  </button>
                  {advancedOpen && (
                    <div className="space-y-2 mt-2">
                      {mcp && (
                        <label className="flex items-center gap-1.5 text-[11px]">
                          <input
                            type="checkbox"
                            checked={mcp.enabled}
                            onChange={async (e) => setMcp(await window.vectrail.setMcpEnabled(e.target.checked))}
                          />
                          {L('启用 MCP 服务', 'Enable the MCP server')}
                        </label>
                      )}
                      {mcp && (
                        <div
                          className="px-2.5 py-2 rounded space-y-1"
                          style={{
                            background: 'var(--sheet-field)',
                            color: 'var(--text-dim)',
                            border: '1px solid var(--sheet-field-stroke)',
                          }}
                        >
                          <div className="mono-num text-[11px] flex items-center justify-between gap-2">
                            <span className="truncate">{mcp.endpoint}</span>
                            <span
                              className="shrink-0 font-semibold"
                              style={{ color: mcp.running ? '#30D158' : 'var(--text-faint)' }}
                            >
                              {mcp.running ? L('监听中', 'LISTENING') : L('已关闭', 'OFF')}
                            </span>
                          </div>
                          {mcp.bridgePath && (
                            <div
                              className="mono-num text-[10px] truncate"
                              style={{ color: 'var(--text-faint)' }}
                              title={mcp.bridgePath}
                            >
                              stdio: {mcp.bridgePath}
                            </div>
                          )}
                          {mcp.clients.length > 0 && (
                            <div className="text-[10px]" style={{ color: '#30D158' }}>
                              {L('已连接客户端：', 'Active clients: ')}
                              {mcp.clients.map((c) => c.name).join(' · ')}
                            </div>
                          )}
                        </div>
                      )}
                      <div
                        className="flex items-center justify-between gap-3 px-2.5 py-2.5 rounded"
                        style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)' }}
                      >
                        <div className="min-w-0">
                          <div className="text-[11.5px] font-medium">
                            {L('一键复制 MCP 配置指令', 'Copy MCP setup prompt')}
                          </div>
                          <div className="text-[10px] leading-relaxed" style={{ color: 'var(--text-faint)' }}>
                            {L(
                              '适用于 Claude Code、Codex、WorkBuddy、Cursor 等任意 Agent；由目标 Agent 按自身格式完成配置。',
                              'Works with Claude Code, Codex, WorkBuddy, Cursor or any custom Agent.'
                            )}
                          </div>
                        </div>
                        <button
                          onClick={() => {
                            const text = buildMcpSetupPrompt({
                              endpoint: mcp?.endpoint,
                              bridgePath: mcp?.bridgePath,
                              portFile: mcp?.portFile,
                              stdioCommand: mcp?.stdioCommand,
                              stdioArgs: mcp?.stdioArgs,
                              stdioEnv: mcp?.stdioEnv,
                            });
                            void navigator.clipboard.writeText(text);
                            setCopiedPrompt(true);
                            setTimeout(() => setCopiedPrompt(false), 1600);
                          }}
                          data-testid="settings-copy-mcp"
                          className="vt-btn shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded text-[11px] font-medium"
                          style={{ background: 'var(--button)', color: 'var(--text)' }}
                        >
                          {copiedPrompt ? <Check size={11} /> : <Copy size={11} />}
                          {copiedPrompt ? L('已复制', 'Copied') : L('复制', 'Copy')}
                        </button>
                      </div>
                    </div>
                  )}
                </SettingsGroup>
              )}

              {category === 'shortcuts' && (
                <SettingsGroup title={L('键盘快捷键', 'Keyboard shortcuts')}>
                  <div className="flex items-center justify-between">
                    <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                      {L('点击任意快捷键条目并按下新的组合键。', 'Click any binding and press a new key combination.')}
                    </span>
                    <button
                      onClick={() => {
                        const defaults: Record<string, string> = {};
                        DEFAULT_SHORTCUTS.forEach((b) => (defaults[b.id] = b.combo));
                        onUpdateShortcuts(defaults);
                      }}
                      className="vt-btn px-2.5 py-1 rounded text-[10.5px]"
                      style={{ background: 'var(--button)', color: 'var(--text)' }}
                    >
                      {L('恢复默认', 'Reset Defaults')}
                    </button>
                  </div>
                  <div className="space-y-1 mt-2">
                    {bindings.map((b) => (
                      <div
                        key={b.id}
                        className="flex items-center justify-between px-2.5 py-1.5 rounded"
                        style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)' }}
                      >
                        <span className="text-[11px]">{locale === 'zh' ? SHORTCUT_LABELS_ZH[b.id] : b.label}</span>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => setRecordingId(b.id)}
                            className="mono-num px-2 py-0.5 rounded text-[10px]"
                            style={{
                              background: recordingId === b.id ? 'var(--raised)' : 'var(--button)',
                              color: recordingId === b.id ? 'var(--text)' : b.combo ? 'var(--text)' : 'var(--text-faint)',
                              border: recordingId === b.id ? '1px solid var(--accent)' : '1px solid transparent',
                            }}
                          >
                            {recordingId === b.id ? L('请按键...', 'Press key...') : b.combo || L('未设置', 'None')}
                          </button>
                          {b.combo && (
                            <button
                              onClick={() => onUpdateShortcuts({ ...shortcutMap, [b.id]: '' })}
                              className="p-1 rounded hover:opacity-80"
                              style={{ color: 'var(--text-faint)' }}
                              title={L('清除快捷键', 'Clear shortcut')}
                            >
                              <X size={11} />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </SettingsGroup>
              )}

              {category === 'about' && (
                <>
                  <SettingsGroup title={L('版本', 'Version')}>
                    <div
                      className="flex items-center justify-between px-2.5 py-2 rounded"
                      style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)' }}
                    >
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-medium">
                          Vectrail v{__VECTRAIL_VERSION__} · Built by Makur
                        </div>
                        <div className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
                          {updateInfo
                            ? updateInfo.error
                              ? updateInfo.error
                              : updateInfo.hasUpdate
                              ? L(
                                  `发现新版本 v${updateInfo.latestVersion}`,
                                  `New version v${updateInfo.latestVersion} available`
                                )
                              : L(`已是最新版本 (v${updateInfo.currentVersion})`, `Up to date (v${updateInfo.currentVersion})`)
                            : L('灵感源自 macOS 版 Editroom', 'Inspired by Editroom for macOS')}
                        </div>
                      </div>
                      <div className="flex gap-1.5 shrink-0">
                        {updateInfo?.hasUpdate && updateInfo.releaseUrl && (
                          <button
                            onClick={() => void window.vectrail.openExternalUrl(updateInfo.releaseUrl!)}
                            className="px-2.5 py-1 rounded text-[11px] font-medium"
                            style={{ background: 'var(--button)', color: 'var(--text)' }}
                          >
                            {L('下载更新', 'Download')}
                          </button>
                        )}
                        <button
                          disabled={updateBusy}
                          onClick={async () => {
                            setUpdateBusy(true);
                            setUpdateInfo(await window.vectrail.checkForUpdates());
                            setUpdateBusy(false);
                          }}
                          data-testid="settings-check-update"
                          className="vt-btn inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px]"
                          style={{ background: 'var(--button)', color: 'var(--text)' }}
                        >
                          <RefreshCw size={11} className={updateBusy ? 'animate-spin' : ''} />
                          {L('检查更新', 'Check')}
                        </button>
                      </div>
                    </div>
                  </SettingsGroup>

                  <SettingsGroup title={L('插件', 'Plugins')}>
                    <div
                      className="flex items-center justify-between px-2.5 py-2 rounded"
                      style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)' }}
                    >
                      <div className="min-w-0 pr-3">
                        <div className="text-[11.5px] font-medium">{L('插件中心', 'Plugin center')}</div>
                        <div className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
                          {L(
                            '在插件中心统一启用或停用扩展插件。',
                            'Enable or disable extensions in the plugin center.'
                          )}
                        </div>
                      </div>
                      {onOpenMarketplace && (
                        <button
                          onClick={() => {
                            onClose();
                            onOpenMarketplace();
                          }}
                          data-testid="settings-open-plugin-center"
                          className="vt-btn shrink-0 px-2.5 py-1 rounded text-[11px] font-medium"
                          style={{ background: 'var(--button)', color: 'var(--text)' }}
                        >
                          {L('打开', 'Open')}
                        </button>
                      )}
                    </div>
                  </SettingsGroup>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

