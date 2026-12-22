import { useState } from 'react';
import type { EditorSnapshot } from '../../main/state';
import { buildCaptionBlocks, defaultCaptionStyle } from '../../shared/captions';
import { appendSuperDouTemplate } from '../../shared/referenceSuperDou';
import type { Project } from '../../shared/types';

type Mode = 'keyword' | 'paragraph' | 'comparison';

export function ReferenceSuperDouPanel({ project, zh, onSnapshotApplied, onNotify }: {
  project: Project;
  zh: boolean;
  onSnapshotApplied?: (snap: EditorSnapshot, clipId?: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
}) {
  const [mode, setMode] = useState<Mode>('keyword');
  const [words, setWords] = useState('');
  const [paragraphTitle, setParagraphTitle] = useState('');
  const [comparisonTitle, setComparisonTitle] = useState('');
  const [left, setLeft] = useState('');
  const [right, setRight] = useState('');
  const [paragraphMedia, setParagraphMedia] = useState('');
  const [leftLabel, setLeftLabel] = useState('');
  const [rightLabel, setRightLabel] = useState('');
  const [duration, setDuration] = useState(5);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const L = (cn: string, en: string) => zh ? cn : en;
  const keywords = [...new Set(words.split(/[,，、;；\n]+/u).map(s => s.trim()).filter(Boolean))];
  const media = project.assets.filter(asset => asset.kind === 'video' || asset.kind === 'image');
  const title = mode === 'paragraph' ? paragraphTitle : comparisonTitle;
  const fallback = mode === 'paragraph' ? L('讲解段落', 'Explanation') : L('套用前后', 'Before / After');
  const portraitComparison = mode === 'comparison' && project.height > project.width;
  const options = [
    { id: 'keyword', name: L('词级重点字', 'Keyword outline') },
    { id: 'paragraph', name: L('段落动效卡', 'Paragraph card') },
    { id: 'comparison', name: L('双预览对比壳', 'Comparison shell') },
  ] as const;
  const apply = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      // Re-read so the action works on the latest edits and current playhead.
      const current = await window.vectrail.getSnapshot();
      if (mode === 'keyword') {
        if (!keywords.length) throw new Error(L('先输入至少一个关键词。', 'Enter at least one keyword.'));
        const blocks = buildCaptionBlocks(current.project, current.transcripts ?? {});
        if (!blocks.some(block => block.words.length)) {
          throw new Error(L('先给时间线上的口播片段生成并启用词级字幕，再套用。', 'Generate and enable word-timed captions for a timeline clip first.'));
        }
        const next: Project = { ...current.project, captions: {
          ...(current.project.captions ?? defaultCaptionStyle()),
          preset: 'referenceKeywordOutline', emphasisWords: keywords, highlight: true, hidden: false,
        } };
        const snap = await window.vectrail.mutateProject(next, true);
        onSnapshotApplied?.(snap);
        onNotify?.(L('已应用到项目字幕。说到指定词时显示描边。', 'Applied to project captions. Listed words get outlined when spoken.'));
        return;
      }
      const next = appendSuperDouTemplate(current.project, {
        kind: mode, title: title.trim() || fallback, duration, start: current.playhead,
        leftAssetId: (mode === 'paragraph' ? paragraphMedia : left) || undefined,
        rightAssetId: mode === 'comparison' ? right || undefined : undefined,
        leftLabel: mode === 'paragraph' ? L('段落卡片', 'Paragraph card') : leftLabel.trim() || L('原片', 'Original'),
        rightLabel: rightLabel.trim() || L('套用后', 'With effects'),
      }, zh);
      const snap = await window.vectrail.mutateProject(next.project, true);
      onSnapshotApplied?.(snap, next.firstClipId);
      onNotify?.(L('已加到时间线，可继续改。', 'Added as editable timeline layers.'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const selectMedia = (label: string, value: string, set: (value: string) => void) =>
    <label className="block text-xs">{label}
      <select className="vt-input w-full" value={value} onChange={e => set(e.currentTarget.value)}>
        <option value="">{L('使用示例占位', 'Use placeholder')}</option>
        {media.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
      </select>
    </label>;
  return <section className="space-y-2 p-2">
    <h3 className="text-xs font-semibold">{L('剪辑资源库 · 口播动效', 'Resources · Speech motion')}</h3>
    <div className="flex flex-wrap gap-1">
      {options.map(item => <button className="vt-btn p-1 text-xs" type="button" aria-pressed={mode === item.id}
        key={item.id} onClick={() => { setMode(item.id); setError(''); }}>{item.name}</button>)}
    </div>
    <figure>
      <svg className="w-full max-h-40 rounded" viewBox={portraitComparison ? "0 0 180 240" : "0 0 320 160"} role="img" aria-label={L('样式示意图', 'Style preview')}>
        {mode === 'keyword' ? <>
          <rect width="320" height="160" fill="#151515" />
          <text x="160" y="82" textAnchor="middle" dominantBaseline="central" fontSize="29" fontWeight="800" stroke="#ffda48" strokeWidth="2.8" paintOrder="stroke" fill="#151515">{Array.from(keywords[0] || L('重点词', 'KEYWORD')).slice(0, 12).join('')}</text>
          <text x="160" y="133" textAnchor="middle" fill="#fff" fontSize="13">{L('普通字幕继续显示', 'Regular captions stay visible')}</text>
        </> : <>
          <rect width={portraitComparison ? 180 : 320} height={portraitComparison ? 240 : 160} fill="#f5f3ef" />
          <rect x={portraitComparison ? 13 : 22} y={12} width={portraitComparison ? 154 : 276} height="2" fill="#c42729" />
          <text x={portraitComparison ? 90 : 160} y="30" textAnchor="middle" fill="#191618" fontSize="15" fontWeight="700">{Array.from(title || fallback).slice(0, 18).join('')}</text>
          {(mode === 'paragraph' ? [32] : portraitComparison ? [20, 20] : [15, 165]).map((x, i) => {
            const w = mode === 'paragraph' ? 256 : 140;
            return <g key={i} transform={portraitComparison && i === 1 ? 'translate(0 86)' : undefined}>
              <rect x={x} y="42" width={w} height={portraitComparison ? 77 : 103} rx="6" fill="#fff" stroke="#232025" />
              <rect x={x + 7} y="66" width={w - 14} height={portraitComparison ? 46 : 71} rx="3" fill={i ? '#4b2024' : '#27262a'} />
              <text x={x + w / 2} y="58" textAnchor="middle" fill="#b91c1c" fontSize="10" fontWeight="700">{mode === 'paragraph' ? L('素材窗口', 'Media') : Array.from(i ? rightLabel || L('套用后', 'With effects') : leftLabel || L('原片', 'Original')).slice(0, 12).join('')}</text>
            </g>;
          })}
        </>}
      </svg>
      <figcaption className="text-[10px] opacity-70">{L('样式示意，实际画面以时间线为准。', 'Style mockup. See the timeline for actual output.')}</figcaption>
    </figure>
    {mode === 'keyword' ? <>
      <label className="block text-xs">{L('关键词（逗号分隔）', 'Keywords (comma-separated)')}
        <input className="vt-input w-full" maxLength={120} value={words} placeholder={L('例：重点词，自动包装', 'e.g. motion, template')}
          onChange={e => setWords(e.currentTarget.value)} />
      </label>
      <p className="text-[10px]">{L('应用到项目字幕；只在指定词的时间戳上叠加描边，可在字幕设置修改。', 'Applies to project captions. Edit the keyword list in caption settings.')}</p>
    </> : <>
      <label className="block text-xs">{L('标题', 'Title')}
        <input className="vt-input w-full" maxLength={32} value={title} placeholder={fallback}
          onChange={e => (mode === 'paragraph' ? setParagraphTitle : setComparisonTitle)(e.currentTarget.value)} />
      </label>
      {mode === 'paragraph' ? selectMedia(L('段落示例素材', 'Paragraph media'), paragraphMedia, setParagraphMedia) :
        <div className="grid grid-cols-2 gap-1">
          {selectMedia(L('左侧素材', 'Left media'), left, setLeft)}
          {selectMedia(L('右侧素材', 'Right media'), right, setRight)}
          <label className="block text-xs">{L('左侧标签', 'Left label')}
            <input className="vt-input w-full" maxLength={16} value={leftLabel} onChange={e => setLeftLabel(e.currentTarget.value)} placeholder={L('原片', 'Original')} />
          </label>
          <label className="block text-xs">{L('右侧标签', 'Right label')}
            <input className="vt-input w-full" maxLength={16} value={rightLabel} onChange={e => setRightLabel(e.currentTarget.value)} placeholder={L('套用后', 'With effects')} />
          </label>
        </div>}
      <label className="block text-xs">{L('时长（秒）', 'Duration (seconds)')}
        <input className="vt-input w-full" type="number" min={2} max={20} step={0.5} value={duration}
          onChange={e => setDuration(e.currentTarget.valueAsNumber || 5)} />
      </label>
    </>}
    <button className="vt-btn p-1 w-full text-xs" type="button" disabled={busy || (mode === 'keyword' && !keywords.length)} onClick={() => void apply()}>
      {busy ? L('正在应用…', 'Applying…') : mode === 'keyword' ? L('套用到项目字幕', 'Apply to project captions') : L('添加到播放头', 'Add at playhead')}
    </button>
    {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
  </section>;
}

