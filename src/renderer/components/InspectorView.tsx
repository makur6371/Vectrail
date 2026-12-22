import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ClipboardPaste, Copy, RotateCcw } from 'lucide-react';
import {
  AudioEnhanceMode,
  CaptionPreset,
  Clip,
  ColorGrade,
  FadeCurve,
  InspectorTabKind,
  Project,
  StabilizeMode,
  Transcript,
  TransitionKind,
  WheelPoint,
} from '../../shared/types';
import { BUILT_IN_LOOKS } from '../../shared/colorGrade';
import { clipName, formatDB, hexToRgba, rgbaToHex, snapFrame, STANDARD_FPS } from '../../shared/project';
import { retimeClip } from '../../shared/speedRamp';
import {
  computePipLayoutTransform,
  PipLayoutPreset,
  removeTransformKeyframe,
  sortedKeyframes,
  starterZoomMove,
  transformAt,
  upsertTransformKeyframe,
} from '../../shared/zoomMove';
import { defaultCaptionStyle } from '../../shared/captions';
import { useI18n } from '../i18n';
import { TranscriptCutPanel } from './TranscriptCutPanel';

interface InspectorViewProps {
  project: Project;
  selectedClip?: Clip;
  transcripts?: Record<string, Transcript>;
  playhead?: number;
  copiedGrade?: ColorGrade;
  width?: number;
  tab?: InspectorTabKind;
  onTabChange?: (tab: InspectorTabKind) => void;
  onUpdateClip: (clipID: string, fn: (c: Clip) => void) => void;
  onUpdateSequence: (fn: (p: Project) => void) => void;
  onSeek?: (t: number) => void;
  onCopyGrade: (grade: ColorGrade) => void;
  onFreezeFrame: (clipID: string) => void;
  onReverseClip: (clipID: string) => void;
  onDetachAudio: (clipID: string) => void;
  onTranscribeAll?: () => void;
  onOpenRembg?: () => void;
  onEditOpenDesignMotion?: (clip: Clip) => void;
}

const ColorWheel: React.FC<{
  label: string;
  point: WheelPoint;
  onChange: (pt: WheelPoint) => void;
}> = ({ label, point, onChange }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const updateFromEvent = (clientX: number, clientY: number) => {
    if (!ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const dx = (clientX - (r.left + r.width / 2)) / (r.width / 2);
    const dy = (clientY - (r.top + r.height / 2)) / (r.height / 2);
    const dist = Math.hypot(dx, dy);
    const clamped = dist > 1 ? { x: dx / dist, y: dy / dist } : { x: dx, y: dy };
    onChange({ x: Math.round(clamped.x * 100) / 100, y: Math.round(clamped.y * 100) / 100 });
  };

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: MouseEvent) => updateFromEvent(e.clientX, e.clientY);
    const onUp = () => setDragging(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragging]);

  return (
    <div className="flex flex-col items-center gap-1">
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuetext={`${point.x.toFixed(2)}, ${point.y.toFixed(2)}`}
        className="relative w-16 h-16 rounded-full cursor-crosshair"
        style={{
          background:
            'conic-gradient(from 90deg, #e55, #ee5, #5e5, #5ee, #55e, #e5e, #e55)',
          border: '1px solid var(--stroke)',
        }}
        onMouseDown={(e) => {
          setDragging(true);
          updateFromEvent(e.clientX, e.clientY);
        }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.15 : 0.05;
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            onChange({ x: Math.max(-1, point.x - step), y: point.y });
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            onChange({ x: Math.min(1, point.x + step), y: point.y });
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            onChange({ x: point.x, y: Math.max(-1, point.y - step) });
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            onChange({ x: point.x, y: Math.min(1, point.y + step) });
          } else if (e.key === '0' || e.key === 'Backspace') {
            e.preventDefault();
            onChange({ x: 0, y: 0 });
          }
        }}
        onDoubleClick={() => onChange({ x: 0, y: 0 })}
        title={`${label} (double-click to reset)`}
      >
        <div
          className="absolute inset-0 rounded-full pointer-events-none"
          style={{ background: 'radial-gradient(circle, rgba(22,22,22,0.85) 0%, rgba(22,22,22,0.2) 100%)' }}
        />
        <div
          className="absolute w-2.5 h-2.5 rounded-full pointer-events-none -translate-x-1/2 -translate-y-1/2"
          style={{
            left: `${50 + point.x * 42}%`,
            top: `${50 + point.y * 42}%`,
            background: '#FFFFFF',
            border: '1.5px solid #000',
          }}
        />
      </div>
      <span className="text-[10px]" style={{ color: 'var(--text-dim)' }}>
        {label}
      </span>
    </div>
  );
};

const FONT_CHOICES = [
  { label: 'System (Inter / Segoe)', value: '' },
  { label: 'Segoe UI', value: 'Segoe UI' },
  { label: 'Microsoft YaHei', value: 'Microsoft YaHei' },
  { label: 'SimHei', value: 'SimHei' },
  { label: 'Arial', value: 'Arial' },
  { label: 'Georgia', value: 'Georgia' },
  { label: 'Consolas', value: 'Consolas' },
  { label: 'Impact', value: 'Impact' },
  { label: 'Times New Roman', value: 'Times New Roman' },
];

const Section: React.FC<{ title: string; right?: React.ReactNode; defaultCollapsed?: boolean; children: React.ReactNode }> = ({
  title,
  right,
  defaultCollapsed = false,
  children,
}) => {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  return (
    <div className="py-2.5 px-3" style={{ borderBottom: '1px solid var(--stroke)' }}>
      <div className="flex items-center justify-between" style={{ marginBottom: collapsed ? 0 : 8 }}>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
          className="inline-flex items-center gap-1 text-[10px] font-semibold tracking-[0.08em]"
          style={{ color: 'var(--text-dim)' }}
        >
          {collapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
          {title}
        </button>
        {right}
      </div>
      {!collapsed && <div className="space-y-2">{children}</div>}
    </div>
  );
};

const SliderRow: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (v: number) => void;
}> = ({ label, value, min, max, step, display, onChange }) => (
  <div className="flex items-center gap-2">
    <span className="w-20 text-[11px] shrink-0" style={{ color: 'var(--text-dim)' }}>
      {label}
    </span>
    <input
      type="range"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={display}
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="flex-1"
    />
    <span className="mono-num w-14 shrink-0 whitespace-nowrap text-right text-[11px]" style={{ color: 'var(--text)' }}>
      {display}
    </span>
  </div>
);

export const InspectorView: React.FC<InspectorViewProps> = ({
  project,
  selectedClip,
  transcripts = {},
  playhead = 0,
  copiedGrade,
  width = 296,
  tab: controlledTab,
  onTabChange,
  onUpdateClip,
  onUpdateSequence,
  onSeek,
  onCopyGrade,
  onFreezeFrame,
  onReverseClip,
  onDetachAudio,
  onTranscribeAll,
  onOpenRembg,
  onEditOpenDesignMotion,
}) => {
  const { L } = useI18n();
  const [localTab, setLocalTab] = useState<InspectorTabKind>('clip');
  const [emphasisDraft, setEmphasisDraft] = useState<string | null>(null);
  const tab = controlledTab ?? localTab;
  const setTab = (next: InspectorTabKind) => {
    setLocalTab(next);
    onTabChange?.(next);
  };

  const activeTab = tab === 'transcript' ? 'transcript' : selectedClip ? tab : 'sequence';

  return (
    <aside
      aria-label={L('检查器面板', 'Inspector')}
      data-testid="inspector-panel"
      data-magic-anchor="inspector"
      className="flex flex-col h-full shrink-0 min-w-0 overflow-y-auto overflow-x-hidden"
      style={{ width, background: 'var(--panel)' }}
    >
      <div
        className="flex items-center justify-between px-3 h-9 shrink-0"
        style={{ borderBottom: '1px solid var(--stroke)' }}
      >
        <div className="flex items-center gap-1" role="tablist" aria-label={L('检查器标签', 'Inspector Tabs')}>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'clip'}
            data-testid="inspector-tab-clip"
            onClick={() => setTab('clip')}
            disabled={!selectedClip}
            className="px-2 py-0.5 rounded text-[10px] font-semibold tracking-[0.06em]"
            style={{
              background: activeTab === 'clip' ? 'var(--raised)' : 'transparent',
              color: activeTab === 'clip' ? 'var(--text)' : 'var(--text-dim)',
            }}
          >
            {L('片段', 'CLIP')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'sequence'}
            data-testid="inspector-tab-sequence"
            onClick={() => setTab('sequence')}
            className="px-2 py-0.5 rounded text-[10px] font-semibold tracking-[0.06em]"
            style={{
              background: activeTab === 'sequence' ? 'var(--raised)' : 'transparent',
              color: activeTab === 'sequence' ? 'var(--text)' : 'var(--text-dim)',
            }}
          >
            {L('序列', 'SEQUENCE')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'transcript'}
            data-testid="inspector-tab-transcript"
            onClick={() => setTab('transcript')}
            className="px-2 py-0.5 rounded text-[10px] font-semibold tracking-[0.06em]"
            style={{
              background: activeTab === 'transcript' ? 'var(--raised)' : 'transparent',
              color: activeTab === 'transcript' ? 'var(--text)' : 'var(--text-dim)',
            }}
          >
            {L('文稿', 'TEXT')}
          </button>
        </div>
        {selectedClip && (
          <span className="truncate max-w-[120px] text-[11px]" style={{ color: 'var(--text-dim)' }}>
            {clipName(project, selectedClip)}
          </span>
        )}
      </div>

      {activeTab === 'transcript' ? (
        <TranscriptCutPanel
          project={project}
          transcripts={transcripts}
          playhead={playhead}
          onSeek={(t) => onSeek?.(t)}
          onUpdateProject={onUpdateSequence}
          onTranscribeAll={onTranscribeAll}
        />
      ) : activeTab === 'sequence' || !selectedClip ? (
        <>
          <Section title={L('序列设置', 'SEQUENCE')}>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                {L('宽度', 'Width')}
                <input
                  type="number"
                  value={project.width}
                  onChange={(e) => {
                    const w = Math.max(16, Math.min(8192, Number(e.target.value) || 1920));
                    onUpdateSequence((p) => {
                      p.width = w;
                      p.settingsLocked = true;
                    });
                  }}
                  className="mono-num mt-1 w-full px-2 py-1 rounded text-[11px] outline-none"
                  style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                />
              </label>
              <label className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                {L('高度', 'Height')}
                <input
                  type="number"
                  value={project.height}
                  onChange={(e) => {
                    const h = Math.max(16, Math.min(8192, Number(e.target.value) || 1080));
                    onUpdateSequence((p) => {
                      p.height = h;
                      p.settingsLocked = true;
                    });
                  }}
                  className="mono-num mt-1 w-full px-2 py-1 rounded text-[11px] outline-none"
                  style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                />
              </label>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                {L('帧率', 'Frame Rate')}
              </span>
              <select
                aria-label={L('帧率', 'Frame Rate')}
                value={project.fps}
                onChange={(e) => {
                  const fps = Number(e.target.value);
                  onUpdateSequence((p) => {
                    p.fps = fps;
                    p.settingsLocked = true;
                  });
                }}
                className="mono-num px-2 py-1 rounded text-[11px] outline-none"
                style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
              >
                {STANDARD_FPS.map((f) => (
                  <option key={f} value={f}>
                    {f} fps
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {[
                { label: '16:9 1080p', w: 1920, h: 1080 },
                { label: '16:9 4K', w: 3840, h: 2160 },
                { label: L('9:16 竖屏', '9:16 Reels'), w: 1080, h: 1920 },
                { label: L('1:1 方形', '1:1 Square'), w: 1080, h: 1080 },
              ].map((preset) => (
                <button
                  key={preset.label}
                  onClick={() =>
                    onUpdateSequence((p) => {
                      p.width = preset.w;
                      p.height = preset.h;
                      p.settingsLocked = true;
                    })
                  }
                  className="vt-btn px-2 py-1 rounded text-[10px] transition-colors"
                  style={{ background: 'var(--button)', color: 'var(--chip)' }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </Section>

          <Section
            title={L('字幕', 'CAPTIONS')}
            right={
              onTranscribeAll && (
                <button
                  onClick={onTranscribeAll}
                  className="vt-btn px-2 py-0.5 rounded text-[10px] transition-colors"
                  style={{ background: 'var(--button)', color: 'var(--chip)' }}
                >
                  {L('一键转写', 'Transcribe')}
                </button>
              )
            }
          >
            <label className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-dim)' }}>
              <span>{L('显示字幕', 'Show Captions')}</span>
              <input
                type="checkbox"
                checked={Boolean(project.captions && !project.captions.hidden)}
                onChange={(e) =>
                  onUpdateSequence((p) => {
                    if (e.target.checked) {
                      p.captions = p.captions ? { ...p.captions, hidden: false } : defaultCaptionStyle();
                      p.clips.forEach((c) => {
                        if (c.kind === 'audio' || c.kind === 'video') c.captioned = true;
                      });
                    } else if (p.captions) {
                      p.captions.hidden = true;
                    }
                  })
                }
              />
            </label>
            {project.captions && !project.captions.hidden && (
              <>
                <SliderRow
                  label={L('字号', 'Size')}
                  value={project.captions.size}
                  min={28}
                  max={120}
                  step={2}
                  display={`${Math.round(project.captions.size)}px`}
                  onChange={(v) =>
                    onUpdateSequence((p) => {
                      if (p.captions) p.captions.size = v;
                    })
                  }
                />
                <SliderRow
                  label={L('垂直位置', 'Y Pos')}
                  value={project.captions.position}
                  min={0.15}
                  max={0.92}
                  step={0.01}
                  display={`${Math.round(project.captions.position * 100)}%`}
                  onChange={(v) =>
                    onUpdateSequence((p) => {
                      if (p.captions) p.captions.position = v;
                    })
                  }
                />
                <label className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  <span>{L('高亮当前词', 'Highlight Active Word')}</span>
                  <input
                    type="checkbox"
                    checked={project.captions.highlight}
                    onChange={(e) =>
                      onUpdateSequence((p) => {
                        if (p.captions) p.captions.highlight = e.target.checked;
                      })
                    }
                  />
                </label>
                <div className="flex items-center justify-between pt-0.5">
                  <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                    {L('字幕样式预设', 'Caption Style')}
                  </span>
                  <select
                    aria-label={L('字幕样式预设', 'Caption Style')}
                    value={project.captions.preset ?? 'classic'}
                    onChange={(e) => {
                      const val = e.target.value as CaptionPreset;
                      onUpdateSequence((p) => {
                        if (p.captions) p.captions.preset = val;
                      });
                    }}
                    className="px-2 py-0.5 rounded text-[11px] outline-none"
                    style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                  >
                    <option value="classic">{L('经典描边', 'Classic')}</option>
                    <option value="viralPill">{L('爆款胶囊 (Submagic)', 'Viral Pill')}</option>
                    <option value="neonGlow">{L('霓虹高亮', 'Karaoke Neon')}</option>
                    <option value="editorialMix">{L('高级感混排对比', 'Editorial Mix')}</option>
                    <option value="varietyYellow">{L('综艺口播亮黄', 'Variety Yellow')}</option>
                    <option value="referenceKeywordOutline">{L('\u8bcd\u7ea7\u52a8\u6548\u00b7\u9ec4\u63cf\u8fb9', 'Word Cue: Yellow Outline')}</option>
                    <option value="layeredSerif">{L('层次叠字水印', 'Layered Serif')}</option>
                  </select>
                </div>
                <SliderRow
                  label={L('单行字数', 'Line Width')}
                  value={project.captions.maxCharsPerLine ?? (project.height > project.width ? 22 : 38)}
                  min={10}
                  max={56}
                  step={2}
                  display={`${Math.round(project.captions.maxCharsPerLine ?? (project.height > project.width ? 22 : 38))}`}
                  onChange={(v) =>
                    onUpdateSequence((p) => {
                      if (p.captions) p.captions.maxCharsPerLine = v;
                    })
                  }
                />
                <div className="space-y-1">
                  <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                    {L('强调关键词（逗号分隔）', 'Emphasis Keywords (comma-separated)')}
                  </span>
                  <input
                    type="text"
                    aria-label={L('强调关键词', 'Emphasis Keywords')}
                    value={emphasisDraft ?? (project.captions.emphasisWords ?? []).join(', ')}
                    onBlur={() => setEmphasisDraft(null)}
                    placeholder={L('例：免费, 核心, 爆款', 'e.g. free, core, hook')}
                    onChange={(e) => {
                      setEmphasisDraft(e.target.value);
                      const list = e.target.value
                        .split(/[,，]/)
                        .map((s) => s.trim())
                        .filter(Boolean);
                      onUpdateSequence((p) => {
                        if (p.captions) p.captions.emphasisWords = list;
                      });
                    }}
                    className="w-full px-2 py-1 rounded text-[11px] outline-none"
                    style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                  />
                </div>
                <div className="flex items-center gap-1.5 pt-1">
                  <button
                    onClick={() => void window.vectrail.exportCaptions('srt')}
                    className="flex-1 py-1 rounded text-[11px]"
                    style={{ background: 'var(--button)', color: 'var(--text)' }}
                  >
                    {L('导出 .SRT', 'Export .SRT')}
                  </button>
                  <button
                    onClick={() => void window.vectrail.exportCaptions('ass')}
                    className="flex-1 py-1 rounded text-[11px]"
                    style={{ background: 'var(--button)', color: 'var(--text)' }}
                  >
                    {L('导出 .ASS', 'Export .ASS')}
                  </button>
                </div>
              </>
            )}
          </Section>

          {project.audioTracks.length > 1 && (
            <Section title={L('自动闪避', 'AUDIO DUCKING')}>
              {project.audioTracks.slice(1).map((tr, idx) => (
                <div key={tr.id} className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span style={{ color: 'var(--text-dim)' }}>
                      {L(`A${idx + 2} 避让人声轨`, `A${idx + 2} Duck Under`)}
                    </span>
                    <select
                      aria-label={L(`A${idx + 2} 避让人声轨`, `A${idx + 2} Duck Under`)}
                      value={tr.duckUnder ?? ''}
                      onChange={(e) => {
                        const val = e.target.value || undefined;
                        onUpdateSequence((p) => {
                          const target = p.audioTracks.find((x) => x.id === tr.id);
                          if (target) {
                            target.duckUnder = val;
                            if (val && target.duckDB === undefined) target.duckDB = -10;
                          }
                        });
                      }}
                      className="px-2 py-0.5 rounded text-[11px] outline-none"
                      style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                    >
                      <option value="">{L('关闭', 'Off')}</option>
                      {project.audioTracks
                        .filter((other) => other.id !== tr.id)
                        .map((other) => (
                          <option key={other.id} value={other.id}>
                            A{project.audioTracks.findIndex((x) => x.id === other.id) + 1}
                          </option>
                        ))}
                    </select>
                  </div>
                  {tr.duckUnder && (
                    <SliderRow
                      label={L('压低音量', 'Duck dB')}
                      value={tr.duckDB ?? -10}
                      min={-24}
                      max={-2}
                      step={1}
                      display={`${Math.round(tr.duckDB ?? -10)} dB`}
                      onChange={(v) =>
                        onUpdateSequence((p) => {
                          const target = p.audioTracks.find((x) => x.id === tr.id);
                          if (target) target.duckDB = v;
                        })
                      }
                    />
                  )}
                </div>
              ))}
            </Section>
          )}
        </>
      ) : (
        <>
          {selectedClip.openDesignMotion && onEditOpenDesignMotion && <button type="button" className="vt-btn w-full p-2 text-xs" onClick={()=>onEditOpenDesignMotion(selectedClip)}>{L("编辑代码动效参数","Edit motion generator")}</button>}
          {selectedClip.kind !== 'audio' && (
            <>
              <Section
                title={L('画面变换', 'TRANSFORM')}
                right={
                  <button
                    onClick={() => onUpdateClip(selectedClip.id, (c) => (c.transform = undefined))}
                    style={{ color: 'var(--text-dim)' }}
                    title={L('重置变换', 'Reset transform')}
                  >
                    <RotateCcw size={11} />
                  </button>
                }
              >
                <SliderRow
                  label={L('缩放', 'Scale')}
                  value={selectedClip.transform?.scale ?? 1}
                  min={0.25}
                  max={4}
                  step={0.05}
                  display={`${Math.round((selectedClip.transform?.scale ?? 1) * 100)}%`}
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      c.transform = { ...(c.transform ?? { scale: 1, x: 0, y: 0 }), scale: val };
                    })
                  }
                />
                <SliderRow
                  label={L('水平 X', 'Pos X')}
                  value={selectedClip.transform?.x ?? 0}
                  min={-0.5}
                  max={0.5}
                  step={0.01}
                  display={(selectedClip.transform?.x ?? 0).toFixed(2)}
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      c.transform = { ...(c.transform ?? { scale: 1, x: 0, y: 0 }), x: val };
                    })
                  }
                />
                <SliderRow
                  label={L('垂直 Y', 'Pos Y')}
                  value={selectedClip.transform?.y ?? 0}
                  min={-0.5}
                  max={0.5}
                  step={0.01}
                  display={(selectedClip.transform?.y ?? 0).toFixed(2)}
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      c.transform = { ...(c.transform ?? { scale: 1, x: 0, y: 0 }), y: val };
                    })
                  }
                />
                <SliderRow
                  label={L('旋转', 'Rotation')}
                  value={selectedClip.transform?.rotation ?? 0}
                  min={-180}
                  max={180}
                  step={1}
                  display={`${Math.round(selectedClip.transform?.rotation ?? 0)}°`}
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      c.transform = { ...(c.transform ?? { scale: 1, x: 0, y: 0 }), rotation: val };
                    })
                  }
                />
                <SliderRow
                  label={L('不透明度', 'Opacity')}
                  value={selectedClip.transform?.opacity ?? 1}
                  min={0}
                  max={1}
                  step={0.02}
                  display={`${Math.round((selectedClip.transform?.opacity ?? 1) * 100)}%`}
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      c.transform = { ...(c.transform ?? { scale: 1, x: 0, y: 0 }), opacity: val };
                    })
                  }
                />
                <div className="pt-1 space-y-1.5 border-t" style={{ borderColor: 'var(--stroke)' }}>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                      {L('关键帧动画', 'Keyframes')}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() =>
                          onUpdateClip(selectedClip.id, (c) => {
                            const localT = Math.max(0, Math.min(c.duration, (playhead ?? c.start) - c.start));
                            const cur = c.transform ?? { scale: 1, x: 0, y: 0 };
                            const ev = transformAt(cur, localT);
                            c.transform = {
                              ...cur,
                              zoom: undefined,
                              keyframes: upsertTransformKeyframe(cur.keyframes, {
                                time: localT,
                                scale: cur.keyframes?.length ? cur.scale : ev.scale,
                                x: cur.keyframes?.length ? cur.x : ev.x,
                                y: cur.keyframes?.length ? cur.y : ev.y,
                                rotation: cur.keyframes?.length ? (cur.rotation ?? 0) : ev.rotation,
                                opacity: cur.keyframes?.length ? (cur.opacity ?? 1) : ev.opacity,
                                easing: 'smooth',
                              }),
                            };
                          })
                        }
                        className="px-2 py-0.5 rounded text-[10px] font-medium"
                        style={{ background: 'var(--accent)', color: '#FFF' }}
                        title={L('在当前播放头记录变换关键帧', 'Add or update keyframe at playhead')}
                      >
                        {L('◆ 打关键帧', '◆ Add KF')}
                      </button>
                      {(selectedClip.transform?.keyframes?.length ?? 0) > 0 && (
                        <button
                          onClick={() =>
                            onUpdateClip(selectedClip.id, (c) => {
                              if (c.transform) c.transform.keyframes = undefined;
                            })
                          }
                          className="px-1.5 py-0.5 rounded text-[10px]"
                          style={{ background: 'var(--button)', color: 'var(--text-dim)' }}
                        >
                          {L('清空', 'Clear')}
                        </button>
                      )}
                    </div>
                  </div>
                  {(selectedClip.transform?.keyframes?.length ?? 0) > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {sortedKeyframes(selectedClip.transform?.keyframes).map((kf) => (
                        <div
                          key={kf.time}
                          className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] mono-num"
                          style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                        >
                          <button
                            onClick={() => onSeek?.(selectedClip.start + kf.time)}
                            className="hover:underline"
                            title={L('跳转到此关键帧', 'Seek to keyframe')}
                          >
                            ◆ {kf.time.toFixed(2)}s
                          </button>
                          <button
                            onClick={() =>
                              onUpdateClip(selectedClip.id, (c) => {
                                if (c.transform) {
                                  c.transform.keyframes = removeTransformKeyframe(c.transform.keyframes, kf.time);
                                }
                              })
                            }
                            style={{ color: 'var(--text-dim)' }}
                            title={L('删除此关键帧', 'Remove keyframe')}
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                    {L('动态推拉', 'Zoom Move')}
                  </span>
                  <div className="flex gap-1">
                    {(['none', 'in', 'inOut', 'out'] as const).map((m) => (
                      <button
                        key={m}
                        onClick={() =>
                          onUpdateClip(selectedClip.id, (c) => {
                            if (m === 'none') {
                              if (c.transform) c.transform.zoom = undefined;
                            } else {
                              const cur = c.transform ?? { scale: 1.25, x: 0, y: 0 };
                              if (cur.scale <= 1.02) cur.scale = 1.25;
                              cur.zoom = starterZoomMove(m, c.duration);
                              c.transform = cur;
                            }
                          })
                        }
                        className="px-1.5 py-0.5 rounded text-[10px]"
                        style={{
                          background:
                            (selectedClip.transform?.zoom?.mode ?? 'none') === m
                              ? 'var(--accent)'
                              : 'var(--button)',
                          color:
                            (selectedClip.transform?.zoom?.mode ?? 'none') === m
                              ? '#FFF'
                              : 'var(--chip)',
                        }}
                      >
                        {m === 'none'
                          ? L('无', 'none')
                          : m === 'in'
                          ? L('推进', 'in')
                          : m === 'out'
                          ? L('拉远', 'out')
                          : L('呼吸', 'inOut')}
                      </button>
                    ))}
                  </div>
                </div>
                <SliderRow
                  label={L('圆角', 'Corner Rad')}
                  value={selectedClip.transform?.cornerRadius ?? 0}
                  min={0}
                  max={0.5}
                  step={0.02}
                  display={`${Math.round((selectedClip.transform?.cornerRadius ?? 0) * 100)}%`}
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      c.transform = { ...(c.transform ?? { scale: 1, x: 0, y: 0 }), cornerRadius: val };
                    })
                  }
                />
                <SliderRow
                  label={L('描边边框', 'Border')}
                  value={selectedClip.mask?.borderWidth ?? selectedClip.transform?.borderWidth ?? 0}
                  min={0}
                  max={24}
                  step={1}
                  display={`${Math.round(selectedClip.mask?.borderWidth ?? selectedClip.transform?.borderWidth ?? 0)}px`}
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      if (c.mask) {
                        c.mask = { ...c.mask, borderWidth: val };
                      } else {
                        c.transform = { ...(c.transform ?? { scale: 1, x: 0, y: 0 }), borderWidth: val };
                      }
                    })
                  }
                />
                {(selectedClip.mask?.borderWidth ?? selectedClip.transform?.borderWidth ?? 0) > 0 && (
                  <div className="flex items-center justify-between">
                    <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                      {L('描边颜色', 'Border Color')}
                    </span>
                    <input
                      type="color"
                      aria-label={L('描边颜色', 'Border Color')}
                      value={selectedClip.mask?.borderColor ?? selectedClip.transform?.borderColor ?? '#FFFFFF'}
                      onChange={(e) =>
                        onUpdateClip(selectedClip.id, (c) => {
                          if (c.mask) c.mask = { ...c.mask, borderColor: e.target.value };
                          else c.transform = { ...(c.transform ?? { scale: 1, x: 0, y: 0 }), borderColor: e.target.value };
                        })
                      }
                    />
                  </div>
                )}
                <div className="pt-1 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                      {L('画中画/分屏', 'PiP & Split')}
                    </span>
                    <div className="flex flex-wrap gap-1 justify-end">
                      {(
                        [
                          { id: 'corner_br', label: L('右下角', 'BR') },
                          { id: 'corner_bl', label: L('左下角', 'BL') },
                          { id: 'split_left', label: L('左分屏', 'Split L') },
                          { id: 'split_right', label: L('右分屏', 'Split R') },
                        ] as Array<{ id: PipLayoutPreset; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          onClick={() =>
                            onUpdateClip(selectedClip.id, (c) => {
                              const asset = c.assetID ? project.assets.find((a) => a.id === c.assetID) : undefined;
                              c.transform = computePipLayoutTransform(
                                opt.id,
                                project.width,
                                project.height,
                                asset?.width || project.width,
                                asset?.height || project.height
                              );
                            })
                          }
                          className="px-1.5 py-0.5 rounded text-[10px]"
                          style={{ background: 'var(--button)', color: 'var(--chip)' }}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="pt-1 space-y-1.5">
                  <span className="block text-[10px] font-semibold tracking-[0.06em]" style={{ color: 'var(--text-dim)' }}>
                    {L('边缘裁剪 CROP', 'CROP')}
                  </span>
                  <SliderRow
                    label={L('左裁', 'Crop L')}
                    value={selectedClip.transform?.cropLeft ?? 0}
                    min={0}
                    max={0.45}
                    step={0.01}
                    display={`${Math.round((selectedClip.transform?.cropLeft ?? 0) * 100)}%`}
                    onChange={(val) =>
                      onUpdateClip(selectedClip.id, (c) => {
                        c.transform = { ...(c.transform ?? { scale: 1, x: 0, y: 0 }), cropLeft: val };
                      })
                    }
                  />
                  <SliderRow
                    label={L('右裁', 'Crop R')}
                    value={selectedClip.transform?.cropRight ?? 0}
                    min={0}
                    max={0.45}
                    step={0.01}
                    display={`${Math.round((selectedClip.transform?.cropRight ?? 0) * 100)}%`}
                    onChange={(val) =>
                      onUpdateClip(selectedClip.id, (c) => {
                        c.transform = { ...(c.transform ?? { scale: 1, x: 0, y: 0 }), cropRight: val };
                      })
                    }
                  />
                  <SliderRow
                    label={L('上裁', 'Crop T')}
                    value={selectedClip.transform?.cropTop ?? 0}
                    min={0}
                    max={0.45}
                    step={0.01}
                    display={`${Math.round((selectedClip.transform?.cropTop ?? 0) * 100)}%`}
                    onChange={(val) =>
                      onUpdateClip(selectedClip.id, (c) => {
                        c.transform = { ...(c.transform ?? { scale: 1, x: 0, y: 0 }), cropTop: val };
                      })
                    }
                  />
                  <SliderRow
                    label={L('下裁', 'Crop B')}
                    value={selectedClip.transform?.cropBottom ?? 0}
                    min={0}
                    max={0.45}
                    step={0.01}
                    display={`${Math.round((selectedClip.transform?.cropBottom ?? 0) * 100)}%`}
                    onChange={(val) =>
                      onUpdateClip(selectedClip.id, (c) => {
                        c.transform = { ...(c.transform ?? { scale: 1, x: 0, y: 0 }), cropBottom: val };
                      })
                    }
                  />
                </div>
              </Section>

              <Section
                title={L('色彩调色', 'COLOR')}
                right={
                  <div className="flex items-center gap-1.5">
                    {selectedClip.grade && (
                      <button
                        onClick={() => onCopyGrade(selectedClip.grade!)}
                        style={{ color: 'var(--text-dim)' }}
                        title={L('复制调色', 'Copy grade')}
                      >
                        <Copy size={11} />
                      </button>
                    )}
                    {copiedGrade && (
                      <button
                        onClick={() =>
                          onUpdateClip(selectedClip.id, (c) => {
                            c.grade = JSON.parse(JSON.stringify(copiedGrade)) as ColorGrade;
                          })
                        }
                        style={{ color: 'var(--text-dim)' }}
                        title={L('粘贴调色', 'Paste grade')}
                      >
                        <ClipboardPaste size={11} />
                      </button>
                    )}
                    <button
                      onClick={() => onUpdateClip(selectedClip.id, (c) => (c.grade = undefined))}
                      style={{ color: 'var(--text-dim)' }}
                      title={L('重置调色', 'Reset color')}
                    >
                      <RotateCcw size={11} />
                    </button>
                  </div>
                }
              >
                <div className="flex items-center gap-2">
                  <select
                    aria-label={L('调色预设 LUT', 'Color Look Preset')}
                    value={selectedClip.grade?.look ?? ''}
                    onChange={(e) => {
                      const val = e.target.value || undefined;
                      onUpdateClip(selectedClip.id, (c) => {
                        c.grade = { ...(c.grade ?? {}), look: val };
                      });
                    }}
                    className="flex-1 px-2 py-1 rounded text-[11px] outline-none"
                    style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                  >
                    <option value="">{L('无滤镜', 'No Look')}</option>
                    {BUILT_IN_LOOKS.map((l) => (
                      <option key={l.name} value={l.name}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={async () => {
                      const p = await window.vectrail.pickCubeFile();
                      if (p) {
                        onUpdateClip(selectedClip.id, (c) => {
                          c.grade = { ...(c.grade ?? {}), look: p };
                        });
                      }
                    }}
                    className="px-2 py-1 rounded text-[10px]"
                    style={{ background: 'var(--button)', color: 'var(--chip)' }}
                  >
                    .cube
                  </button>
                </div>
                {selectedClip.grade?.look && (
                  <SliderRow
                    label={L('滤镜强度', 'Intensity')}
                    value={selectedClip.grade?.lookIntensity ?? 1}
                    min={0}
                    max={1}
                    step={0.05}
                    display={`${Math.round((selectedClip.grade?.lookIntensity ?? 1) * 100)}%`}
                    onChange={(v) =>
                      onUpdateClip(selectedClip.id, (c) => {
                        c.grade = { ...(c.grade ?? {}), lookIntensity: v };
                      })
                    }
                  />
                )}
                <SliderRow
                  label={L('曝光', 'Exposure')}
                  value={selectedClip.grade?.exposure ?? 0}
                  min={-2}
                  max={2}
                  step={0.05}
                  display={(selectedClip.grade?.exposure ?? 0).toFixed(2)}
                  onChange={(v) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      c.grade = { ...(c.grade ?? {}), exposure: v };
                    })
                  }
                />
                <SliderRow
                  label={L('对比度', 'Contrast')}
                  value={selectedClip.grade?.contrast ?? 0}
                  min={-50}
                  max={50}
                  step={1}
                  display={String(Math.round(selectedClip.grade?.contrast ?? 0))}
                  onChange={(v) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      c.grade = { ...(c.grade ?? {}), contrast: v };
                    })
                  }
                />
                <SliderRow
                  label={L('饱和度', 'Saturation')}
                  value={selectedClip.grade?.saturation ?? 0}
                  min={-100}
                  max={100}
                  step={1}
                  display={String(Math.round(selectedClip.grade?.saturation ?? 0))}
                  onChange={(v) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      c.grade = { ...(c.grade ?? {}), saturation: v };
                    })
                  }
                />
                <SliderRow
                  label={L('色温', 'Temp')}
                  value={selectedClip.grade?.temperature ?? 0}
                  min={-50}
                  max={50}
                  step={1}
                  display={String(Math.round(selectedClip.grade?.temperature ?? 0))}
                  onChange={(v) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      c.grade = { ...(c.grade ?? {}), temperature: v };
                    })
                  }
                />
                <SliderRow
                  label={L('色调', 'Tint')}
                  value={selectedClip.grade?.tint ?? 0}
                  min={-50}
                  max={50}
                  step={1}
                  display={String(Math.round(selectedClip.grade?.tint ?? 0))}
                  onChange={(v) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      c.grade = { ...(c.grade ?? {}), tint: v };
                    })
                  }
                />
                <div className="flex justify-between pt-2">
                  <ColorWheel
                    label={L('阴影', 'Shadows')}
                    point={selectedClip.grade?.shadows ?? { x: 0, y: 0 }}
                    onChange={(pt) =>
                      onUpdateClip(selectedClip.id, (c) => {
                        c.grade = { ...(c.grade ?? {}), shadows: pt };
                      })
                    }
                  />
                  <ColorWheel
                    label={L('中间调', 'Midtones')}
                    point={selectedClip.grade?.midtones ?? { x: 0, y: 0 }}
                    onChange={(pt) =>
                      onUpdateClip(selectedClip.id, (c) => {
                        c.grade = { ...(c.grade ?? {}), midtones: pt };
                      })
                    }
                  />
                  <ColorWheel
                    label={L('高光', 'Highlights')}
                    point={selectedClip.grade?.highlights ?? { x: 0, y: 0 }}
                    onChange={(pt) =>
                      onUpdateClip(selectedClip.id, (c) => {
                        c.grade = { ...(c.grade ?? {}), highlights: pt };
                      })
                    }
                  />
                </div>
              </Section>
              <Section
                title={L('抠像与防抖', 'KEYING & STABILIZE')}
                defaultCollapsed={!selectedClip.chromaKey && (!selectedClip.stabilize || selectedClip.stabilize === 'off')}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                    {L('绿幕抠像', 'Chroma Key')}
                  </span>
                  <div className="flex items-center gap-2">
                    {selectedClip.chromaKey && (
                      <input
                        type="color"
                        aria-label={L('抠像颜色', 'Chroma Key Color')}
                        value={selectedClip.chromaKey.color}
                        onChange={(e) =>
                          onUpdateClip(selectedClip.id, (c) => {
                            if (c.chromaKey) c.chromaKey = { ...c.chromaKey, color: e.target.value };
                          })
                        }
                      />
                    )}
                    <button
                      onClick={() =>
                        onUpdateClip(selectedClip.id, (c) => {
                          c.chromaKey = c.chromaKey
                            ? undefined
                            : { color: '#00FF00', similarity: 0.18, blend: 0.08 };
                        })
                      }
                      className="px-2 py-0.5 rounded text-[10px] font-medium"
                      style={{
                        background: selectedClip.chromaKey ? 'var(--accent)' : 'var(--button)',
                        color: selectedClip.chromaKey ? '#FFF' : 'var(--text)',
                      }}
                    >
                      {selectedClip.chromaKey ? L('已开启', 'On') : L('开启', 'Off')}
                    </button>
                  </div>
                </div>
                {selectedClip.chromaKey && (
                  <>
                    <SliderRow
                      label={L('容差', 'Similarity')}
                      value={selectedClip.chromaKey.similarity}
                      min={0.04}
                      max={0.5}
                      step={0.01}
                      display={selectedClip.chromaKey.similarity.toFixed(2)}
                      onChange={(val) =>
                        onUpdateClip(selectedClip.id, (c) => {
                          if (c.chromaKey) c.chromaKey = { ...c.chromaKey, similarity: val };
                        })
                      }
                    />
                    <SliderRow
                      label={L('羽化', 'Blend')}
                      value={selectedClip.chromaKey.blend ?? 0.08}
                      min={0}
                      max={0.25}
                      step={0.01}
                      display={(selectedClip.chromaKey.blend ?? 0.08).toFixed(2)}
                      onChange={(val) =>
                        onUpdateClip(selectedClip.id, (c) => {
                          if (c.chromaKey) c.chromaKey = { ...c.chromaKey, blend: val };
                        })
                      }
                    />
                  </>
                )}
                {selectedClip.kind === 'video' && (
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                      {L('画面防抖', 'Stabilize')}
                    </span>
                    <div className="flex gap-1">
                      {(['off', 'light', 'medium', 'strong'] as StabilizeMode[]).map((m) => (
                        <button
                          key={m}
                          onClick={() =>
                            onUpdateClip(selectedClip.id, (c) => {
                              c.stabilize = m === 'off' ? undefined : m;
                            })
                          }
                          className="px-1.5 py-0.5 rounded text-[10px]"
                          style={{
                            background: (selectedClip.stabilize ?? 'off') === m ? 'var(--accent)' : 'var(--button)',
                            color: (selectedClip.stabilize ?? 'off') === m ? '#FFF' : 'var(--chip)',
                          }}
                        >
                          {m === 'off' ? L('关', 'Off') : m === 'light' ? L('轻', 'Light') : m === 'medium' ? L('中', 'Med') : L('强', 'Strong')}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {onOpenRembg && (selectedClip.kind === 'video' || selectedClip.kind === 'image') && (
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                      {L('无绿幕去背', 'AI Cutout')}
                    </span>
                    <button
                      onClick={onOpenRembg}
                      className="px-2 py-0.5 rounded text-[10px] font-semibold"
                      style={{ background: 'rgba(255,74,28,0.16)', color: 'var(--accent)', border: '1px solid rgba(255,74,28,0.35)' }}
                    >
                      {L('AI 抠人像/白边 (rembg)', 'rembg Cutout')}
                    </button>
                  </div>
                )}
              </Section>
              <Section
                title={L('画面特效与质感', 'VISUAL FX')}
                defaultCollapsed={!selectedClip.effects}
              >
                <SliderRow
                  label={L('暗角', 'Vignette')}
                  value={selectedClip.effects?.vignette ?? 0}
                  min={0}
                  max={1}
                  step={0.05}
                  display={`${Math.round((selectedClip.effects?.vignette ?? 0) * 100)}%`}
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      c.effects = val > 0.01 ? { ...(c.effects ?? {}), vignette: val } : c.effects ? { ...c.effects, vignette: undefined } : undefined;
                    })
                  }
                />
                <SliderRow
                  label={L('胶片颗粒', 'Grain')}
                  value={selectedClip.effects?.grain ?? 0}
                  min={0}
                  max={1}
                  step={0.05}
                  display={`${Math.round((selectedClip.effects?.grain ?? 0) * 100)}%`}
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      c.effects = val > 0.01 ? { ...(c.effects ?? {}), grain: val } : c.effects ? { ...c.effects, grain: undefined } : undefined;
                    })
                  }
                />
                <SliderRow
                  label={L('背景模糊', 'Blur')}
                  value={selectedClip.effects?.blur ?? 0}
                  min={0}
                  max={1}
                  step={0.05}
                  display={`${Math.round((selectedClip.effects?.blur ?? 0) * 100)}%`}
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      c.effects = val > 0.01 ? { ...(c.effects ?? {}), blur: val } : c.effects ? { ...c.effects, blur: undefined } : undefined;
                    })
                  }
                />
                <SliderRow
                  label={L('扫描线', 'Scanlines')}
                  value={selectedClip.effects?.scanlines ?? 0}
                  min={0}
                  max={1}
                  step={0.05}
                  display={`${Math.round((selectedClip.effects?.scanlines ?? 0) * 100)}%`}
                  onChange={(val) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      c.effects = val > 0.01 ? { ...(c.effects ?? {}), scanlines: val } : c.effects ? { ...c.effects, scanlines: undefined } : undefined;
                    })
                  }
                />
              </Section>
            </>
          )}

          {selectedClip.kind === 'solid' && (
            <Section title={L('纯色背景', 'SOLID')}>
              <div className="flex items-center justify-between">
                <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  {L('颜色', 'Color')}
                </span>
                <input
                  type="color"
                  aria-label={L('纯色片段颜色', 'Solid Color')}
                  value={rgbaToHex(selectedClip.color ?? { r: 0.07, g: 0.07, b: 0.09, a: 1 })}
                  onChange={(e) => {
                    const col = hexToRgba(e.target.value);
                    if (col) {
                      onUpdateClip(selectedClip.id, (c) => {
                        c.color = col;
                      });
                    }
                  }}
                />
              </div>
            </Section>
          )}

          {selectedClip.kind === 'text' && selectedClip.text && (
            <Section title={L('标题文字', 'TITLE')}>
              <input
                aria-label={L('标题文本内容', 'Title Text')}
                value={selectedClip.text.string}
                onChange={(e) =>
                  onUpdateClip(selectedClip.id, (c) => {
                    if (c.text) c.text.string = e.target.value;
                  })
                }
                className="w-full px-2 py-1 rounded text-[11px] outline-none"
                style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
              />
              <div className="flex items-center gap-1.5">
                <select
                  aria-label={L('标题字体', 'Title Font')}
                  value={selectedClip.text.fontName ?? ''}
                  onChange={(e) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      if (c.text) c.text.fontName = e.target.value;
                    })
                  }
                  className="flex-1 px-2 py-1 rounded text-[11px] outline-none"
                  style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                >
                  {FONT_CHOICES.map((f) => (
                    <option key={f.label} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() =>
                    onUpdateClip(selectedClip.id, (c) => {
                      if (c.text) c.text.bold = !c.text.bold;
                    })
                  }
                  className="px-2 py-1 rounded text-[11px] font-bold"
                  style={{
                    background: selectedClip.text.bold ? 'var(--accent)' : 'var(--button)',
                    color: selectedClip.text.bold ? '#FFF' : 'var(--text)',
                  }}
                  title="Bold"
                >
                  B
                </button>
              </div>
              <SliderRow
                label={L('字号', 'Size')}
                value={selectedClip.text.size}
                min={24}
                max={320}
                step={2}
                display={`${Math.round(selectedClip.text.size)}pt`}
                onChange={(v) =>
                  onUpdateClip(selectedClip.id, (c) => {
                    if (c.text) c.text.size = v;
                  })
                }
              />
              <SliderRow
                label={L('旋转', 'Rotation')}
                value={selectedClip.text.rotation ?? 0}
                min={-180}
                max={180}
                step={1}
                display={`${Math.round(selectedClip.text.rotation ?? 0)}°`}
                onChange={(v) =>
                  onUpdateClip(selectedClip.id, (c) => {
                    if (c.text) c.text.rotation = v;
                  })
                }
              />
              <div className="flex items-center justify-between pt-0.5">
                <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  {L('入场动效', 'Entrance')}
                </span>
                <div className="flex flex-wrap gap-1 justify-end max-w-[190px]">
                  {(
                    [
                      { id: 'none', label: L('无', 'None') },
                      { id: 'pop', label: L('弹跳', 'Pop') },
                      { id: 'slideUp', label: L('上滑', 'Up') },
                      { id: 'slideLeft', label: L('左滑', 'Left') },
                      { id: 'slideRight', label: L('右滑', 'Right') },
                      { id: 'flipX', label: L('翻转', 'Flip') },
                      { id: 'typewriter', label: L('打字机', 'Type') },
                      { id: 'glitch', label: L('故障', 'Glitch') },
                      { id: 'fade', label: L('淡入', 'Fade') },
                    ] as const
                  ).map((ent) => (
                    <button
                      key={ent.id}
                      onClick={() =>
                        onUpdateClip(selectedClip.id, (c) => {
                          if (c.text) c.text.entrance = ent.id === 'none' ? undefined : ent.id;
                        })
                      }
                      className="px-1.5 py-0.5 rounded text-[10px]"
                      style={{
                        background: (selectedClip.text?.entrance ?? 'none') === ent.id ? 'var(--accent)' : 'var(--button)',
                        color: (selectedClip.text?.entrance ?? 'none') === ent.id ? '#FFF' : 'var(--chip)',
                      }}
                    >
                      {ent.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  {L('文字颜色', 'Color')}
                </span>
                <input
                  type="color"
                  aria-label={L('文字颜色', 'Title Text Color')}
                  value={rgbaToHex(selectedClip.text.color)}
                  onChange={(e) => {
                    const col = hexToRgba(e.target.value);
                    if (col) {
                      onUpdateClip(selectedClip.id, (c) => {
                        if (c.text) c.text.color = col;
                      });
                    }
                  }}
                />
              </div>
              <SliderRow
                label={L('描边粗细', 'Stroke')}
                value={selectedClip.text.strokeWidth ?? 0}
                min={0}
                max={16}
                step={1}
                display={`${Math.round(selectedClip.text.strokeWidth ?? 0)}px`}
                onChange={(v) =>
                  onUpdateClip(selectedClip.id, (c) => {
                    if (c.text) {
                      c.text.strokeWidth = v;
                      if (v > 0 && !c.text.strokeColor) c.text.strokeColor = { r: 0, g: 0, b: 0, a: 1 };
                    }
                  })
                }
              />
              {(selectedClip.text.strokeWidth ?? 0) > 0 && (
                <div className="flex items-center justify-between">
                  <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                    {L('描边颜色', 'Stroke Color')}
                  </span>
                  <input
                    type="color"
                    aria-label={L('文字描边颜色', 'Title Stroke Color')}
                    value={rgbaToHex(selectedClip.text.strokeColor ?? { r: 0, g: 0, b: 0, a: 1 })}
                    onChange={(e) => {
                      const col = hexToRgba(e.target.value);
                      if (col) {
                        onUpdateClip(selectedClip.id, (c) => {
                          if (c.text) c.text.strokeColor = col;
                        });
                      }
                    }}
                  />
                </div>
              )}
              <div className="flex items-center justify-between pt-0.5">
                <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  {L('背景底框', 'Background Pill')}
                </span>
                <div className="flex items-center gap-2">
                  {selectedClip.text.bgColor && (selectedClip.text.bgColor.a ?? 1) > 0 && (
                    <input
                      type="color"
                      aria-label={L('底框颜色', 'Background Pill Color')}
                      value={rgbaToHex(selectedClip.text.bgColor)}
                      onChange={(e) => {
                        const col = hexToRgba(e.target.value);
                        if (col) {
                          onUpdateClip(selectedClip.id, (c) => {
                            if (c.text) c.text.bgColor = { ...col, a: c.text.bgColor?.a ?? 0.75 };
                          });
                        }
                      }}
                    />
                  )}
                  <button
                    onClick={() =>
                      onUpdateClip(selectedClip.id, (c) => {
                        if (!c.text) return;
                        if (c.text.bgColor && (c.text.bgColor.a ?? 1) > 0) {
                          delete c.text.bgColor;
                        } else {
                          c.text.bgColor = { r: 0.06, g: 0.06, b: 0.08, a: 0.75 };
                          c.text.bgPadding = c.text.bgPadding ?? 16;
                        }
                      })
                    }
                    className="px-2 py-0.5 rounded text-[10px] font-medium"
                    style={{
                      background:
                        selectedClip.text.bgColor && (selectedClip.text.bgColor.a ?? 1) > 0
                          ? 'var(--accent)'
                          : 'var(--button)',
                      color:
                        selectedClip.text.bgColor && (selectedClip.text.bgColor.a ?? 1) > 0
                          ? '#FFF'
                          : 'var(--text)',
                    }}
                  >
                    {selectedClip.text.bgColor && (selectedClip.text.bgColor.a ?? 1) > 0 ? L('开启', 'On') : L('关闭', 'Off')}
                  </button>
                </div>
              </div>
              {selectedClip.text.bgColor && (selectedClip.text.bgColor.a ?? 1) > 0 && (
                <>
                  <SliderRow
                    label={L('底框不透明度', 'Bg Opacity')}
                    value={selectedClip.text.bgColor.a ?? 0.75}
                    min={0.1}
                    max={1}
                    step={0.05}
                    display={`${Math.round((selectedClip.text.bgColor.a ?? 0.75) * 100)}%`}
                    onChange={(v) =>
                      onUpdateClip(selectedClip.id, (c) => {
                        if (c.text?.bgColor) c.text.bgColor = { ...c.text.bgColor, a: v };
                      })
                    }
                  />
                  <SliderRow
                    label={L('底框边距', 'Bg Padding')}
                    value={selectedClip.text.bgPadding ?? 16}
                    min={4}
                    max={40}
                    step={2}
                    display={`${Math.round(selectedClip.text.bgPadding ?? 16)}px`}
                    onChange={(v) =>
                      onUpdateClip(selectedClip.id, (c) => {
                        if (c.text) c.text.bgPadding = v;
                      })
                    }
                  />
                </>
              )}
            </Section>
          )}

          <Section title={L('播放与淡入淡出', 'PLAYBACK & FADES')}>
            {(selectedClip.kind === 'video' || selectedClip.kind === 'audio') && (
              <>
                <SliderRow
                  label={L('倍速', 'Speed')}
                  value={selectedClip.speed ?? 1}
                  min={0.25}
                  max={4}
                  step={0.05}
                  display={`${(selectedClip.speed ?? 1).toFixed(2)}x`}
                  onChange={(v) =>
                    onUpdateClip(selectedClip.id, (c) => {
                      retimeClip(c, (t) => snapFrame(t, project.fps), 1 / project.fps, (cl) => {
                        cl.ramp = undefined;
                        cl.speed = v;
                      });
                    })
                  }
                />
                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                    {L('变速曲线', 'Speed Ramp')}
                  </span>
                  <button
                    onClick={() =>
                      onUpdateClip(selectedClip.id, (c) => {
                        if (c.ramp) {
                          retimeClip(c, (t) => snapFrame(t, project.fps), 1 / project.fps, (cl) => {
                            cl.ramp = undefined;
                          });
                        } else {
                          const span = c.duration * (c.speed ?? 1);
                          const ease = Math.min(0.4, span * 0.2);
                          retimeClip(c, (t) => snapFrame(t, project.fps), 1 / project.fps, (cl) => {
                            cl.speed = 0.5;
                            cl.ramp = {
                              inFrom: Math.max(0, span * 0.15),
                              inTo: Math.max(0.05, span * 0.15 + ease),
                              outFrom: Math.max(span * 0.15 + ease + 0.05, span * 0.85 - ease),
                              outTo: Math.min(span, span * 0.85),
                              startSpeed: 1,
                              endSpeed: 1,
                            };
                          });
                        }
                      })
                    }
                    className="px-2 py-0.5 rounded text-[10px]"
                    style={{
                      background: selectedClip.ramp ? 'var(--accent)' : 'var(--button)',
                      color: selectedClip.ramp ? '#FFF' : 'var(--chip)',
                    }}
                  >
                    {selectedClip.ramp ? L('清除曲线', 'Clear Ramp') : L('添加缓动变速', 'Ease Ramp')}
                  </button>
                </div>
                {selectedClip.ramp && (
                  <SliderRow
                    label={L('中段速度', 'Mid Speed')}
                    value={selectedClip.speed ?? 0.5}
                    min={0.15}
                    max={3}
                    step={0.05}
                    display={`${(selectedClip.speed ?? 0.5).toFixed(2)}x`}
                    onChange={(v) =>
                      onUpdateClip(selectedClip.id, (c) => {
                        retimeClip(c, (t) => snapFrame(t, project.fps), 1 / project.fps, (cl) => {
                          cl.speed = v;
                        });
                      })
                    }
                  />
                )}
                <div className="flex gap-1.5 pt-1">
                  {selectedClip.kind === 'video' && (
                    <button
                      onClick={() => onFreezeFrame(selectedClip.id)}
                      className="vt-btn flex-1 py-1 rounded text-[10px] transition-colors"
                      style={{ background: 'var(--button)', color: 'var(--chip)' }}
                    >
                      {L('定格帧', 'Freeze Frame')}
                    </button>
                  )}
                  <button
                    onClick={() => onReverseClip(selectedClip.id)}
                    className="flex-1 py-1 rounded text-[10px]"
                    style={{
                      background: selectedClip.reversed ? 'var(--accent)' : 'var(--button)',
                      color: selectedClip.reversed ? '#FFF' : 'var(--chip)',
                    }}
                  >
                    {L('倒放', 'Reverse')}
                  </button>
                  {selectedClip.linkID && (
                    <button
                      onClick={() => onDetachAudio(selectedClip.id)}
                      className="vt-btn flex-1 py-1 rounded text-[10px] transition-colors"
                      style={{ background: 'var(--button)', color: 'var(--chip)' }}
                    >
                      {L('分离音画', 'Detach')}
                    </button>
                  )}
                </div>
              </>
            )}
            {selectedClip.kind === 'audio' && (
              <>
              <SliderRow
                label={L('音量增益', 'Gain')}
                value={selectedClip.gainDB ?? 0}
                min={-60}
                max={12}
                step={0.5}
                display={formatDB(selectedClip.gainDB ?? 0)}
                onChange={(v) =>
                  onUpdateClip(selectedClip.id, (c) => {
                    c.gainDB = v;
                  })
                }
              />
              <div className="flex items-center justify-between pt-0.5">
                <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  {L('人声降噪 / 增强', 'Voice Enhance')}
                </span>
                <select
                  aria-label={L('人声降噪或增强模式', 'Voice Enhance Mode')}
                  value={selectedClip.audioEnhance ?? 'off'}
                  onChange={(e) => {
                    const val = e.target.value as AudioEnhanceMode;
                    onUpdateClip(selectedClip.id, (c) => {
                      c.audioEnhance = val;
                    });
                  }}
                  className="px-2 py-1 rounded text-[11px] outline-none"
                  style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                >
                  <option value="off">{L('关闭', 'Off')}</option>
                  <option value="denoise">{L('智能降噪', 'Denoise')}</option>
                  <option value="studio">{L('Studio 人声增强', 'Studio Sound')}</option>
                </select>
              </div>
              </>
            )}
            <SliderRow
              label={L('淡入', 'Fade In')}
              value={selectedClip.fadeIn ?? 0}
              min={0}
              max={Math.min(5, selectedClip.duration)}
              step={0.05}
              display={`${(selectedClip.fadeIn ?? 0).toFixed(2)}s`}
              onChange={(v) =>
                onUpdateClip(selectedClip.id, (c) => {
                  c.fadeIn = v;
                })
              }
            />
            <SliderRow
              label={L('淡出', 'Fade Out')}
              value={selectedClip.fadeOut ?? 0}
              min={0}
              max={Math.min(5, selectedClip.duration)}
              step={0.05}
              display={`${(selectedClip.fadeOut ?? 0).toFixed(2)}s`}
              onChange={(v) =>
                onUpdateClip(selectedClip.id, (c) => {
                  c.fadeOut = v;
                })
              }
            />
            {((selectedClip.fadeIn ?? 0) > 0 || (selectedClip.fadeOut ?? 0) > 0) && (
              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  {L('淡变曲线', 'Fade Curve')}
                </span>
                <select
                  aria-label={L('淡变曲线', 'Fade Curve')}
                  value={selectedClip.fadeInCurve ?? 'smooth'}
                  onChange={(e) => {
                    const val = e.target.value as FadeCurve;
                    onUpdateClip(selectedClip.id, (c) => {
                      c.fadeInCurve = val;
                      c.fadeOutCurve = val;
                    });
                  }}
                  className="px-2 py-1 rounded text-[11px] outline-none"
                  style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                >
                  <option value="smooth">{L('平滑 S 曲线', 'Smooth')}</option>
                  <option value="linear">{L('线性', 'Linear')}</option>
                  <option value="easeIn">{L('缓入', 'Ease In')}</option>
                  <option value="easeOut">{L('缓出', 'Ease Out')}</option>
                </select>
              </div>
            )}
          {selectedClip.kind !== 'audio' && (
              <>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                    {L('入场转场', 'Transition In')}
                  </span>
                  <select
                    aria-label={L('入场转场效果', 'Transition In')}
                    value={selectedClip.transitionIn?.kind ?? 'none'}
                    onChange={(e) => {
                      const val = e.target.value;
                      onUpdateClip(selectedClip.id, (c) => {
                        c.transitionIn =
                          val === 'none'
                            ? undefined
                            : { kind: val as TransitionKind, duration: c.transitionIn?.duration ?? 0.5 };
                      });
                    }}
                    className="px-2 py-1 rounded text-[11px] outline-none"
                    style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                  >
                    <option value="none">{L('无', 'None')}</option>
                    <option value="dissolve">{L('叠化 (Dissolve)', 'Dissolve')}</option>
                    <option value="dipToBlack">{L('黑场过渡', 'Dip to Black')}</option>
                    <option value="wipe">{L('擦除 (Wipe)', 'Wipe')}</option>
                    <option value="slideLeft">{L('左推入 (Slide Left)', 'Slide Left')}</option>
                    <option value="slideUp">{L('上推入 (Slide Up)', 'Slide Up')}</option>
                    <option value="zoomIn">{L('缩放切入 (Zoom In)', 'Zoom In')}</option>
                    <option value="zoomOut">{L('缩放拉远 (Zoom Out)', 'Zoom Out')}</option>
                    <option value="whipPan">{L('快速摇镜 (Whip Pan)', 'Whip Pan')}</option>
                    <option value="flashWhite">{L('白闪冲击 (Flash White)', 'Flash White')}</option>
                    <option value="circleIris">{L('圆形虹膜 (Circle Iris)', 'Circle Iris')}</option>
                  </select>
                </div>
                {selectedClip.transitionIn && (
                  <SliderRow
                    label={L('转场时长', 'Trans Dur')}
                    value={selectedClip.transitionIn.duration}
                    min={0.1}
                    max={Math.min(3, selectedClip.duration)}
                    step={0.05}
                    display={`${selectedClip.transitionIn.duration.toFixed(2)}s`}
                    onChange={(v) =>
                      onUpdateClip(selectedClip.id, (c) => {
                        if (c.transitionIn) c.transitionIn.duration = v;
                      })
                    }
                  />
                )}
              </>
            )}
          </Section>
        </>
      )}
    </aside>
  );
};
