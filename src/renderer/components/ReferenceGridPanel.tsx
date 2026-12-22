import { useEffect, useRef, useState } from 'react';
import type { EditorSnapshot } from '../../main/state';
import { normalizeReferenceGrid, REFERENCE_GRIDS, type ReferenceGrid } from '../../shared/referenceGrid';
import type { Project } from '../../shared/types';

export function ReferenceGridPanel({ project, zh, onSnapshotApplied, onNotify }: {
  project: Project;
  zh: boolean;
  onSnapshotApplied?: (snapshot: EditorSnapshot, clipId?: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
}) {
  const [selected, setSelected] = useState(0);
  const [grid, setGrid] = useState<ReferenceGrid>(REFERENCE_GRIDS[0]?.grid ?? normalizeReferenceGrid({}));
  const [seconds, setSeconds] = useState(5);
  const [targetClip, setTargetClip] = useState('');
  const [sourceLabel, setSourceLabel] = useState('');
  const gridClips = project.clips.filter((clip) => (clip.kind === 'image' || clip.kind === 'video') && project.assets.some((a) =>
    a.id === clip.assetID && /reference-grid-[a-f0-9]{18}\.(?:png|mp4)$/.test(a.path)));
  const [src, setSrc] = useState('');
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const name = (i: number) => {
    const preset = REFERENCE_GRIDS[i];
    return preset ? (zh ? preset.labelZh : preset.label) : (zh ? '自定义网格' : 'Custom grid');
  };
  const previewTime = useRef(0);
  useEffect(() => {
    let current = true;
    let pending = false;
    let last = performance.now();
    const render = () => {
      if (pending) return;
      pending = true;
      const now = performance.now();
      if (playing) previewTime.current += (now - last) / 1000;
      last = now;
      window.vectrail.previewReferenceGrid(grid, previewTime.current).then((png) => {
        if (current) setSrc('data:image/png;base64,' + png);
      }).catch((err) => {
        if (current) setError(String(err));
      }).finally(() => { pending = false; });
    };
    render();
    const interval = playing ? window.setInterval(render, 83) : undefined;
    return () => { current = false; window.clearInterval(interval); };
  }, [grid, playing, project.width, project.height]);
  const place = async (update = false) => {
    setBusy(true);
    setError('');
    try {
      const label = update && selected < 0 && sourceLabel ? sourceLabel : name(selected);
      const result = await window.vectrail.placeReferenceGrid(grid, seconds, label, update ? targetClip : undefined);
      setSourceLabel(label);
      setTargetClip(result.clipId);
      onSnapshotApplied?.(result.snapshot, result.clipId);
      onNotify?.(update
        ? (zh ? '已更新网格样式，保留原时长和位置。' : 'Grid updated; timing and position preserved.')
        : (zh ? '网格已加到播放头处的独立底轨。' : 'Grid added on its own bottom track at the playhead.'));
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };
  const fields = [
    ['spacing', zh ? '网格间距' : 'Spacing', 8, 280, 1],
    ['lineWidth', zh ? '线宽' : 'Line width', .25, 16, .25],
    ['opacity', zh ? '线条不透明度' : 'Line opacity', 0, 1, .01],
    ['offsetX', zh ? '横向偏移' : 'Offset X', -280, 280, 1],
    ['offsetY', zh ? '纵向偏移' : 'Offset Y', -280, 280, 1],
    ['tilt', zh ? '旋转角度' : 'Rotation', -45, 45, .5],
    ['speed', zh ? '滚动速度' : 'Scroll speed', -280, 280, 1],
    ['horizon', zh ? '透视线位置' : 'Horizon', .50, .88, .01],
  ] as const;
  return <div className="space-y-2 overflow-y-auto p-1">
    <h3 className="text-xs font-semibold">{zh ? '剪辑资源库 · 网格背景' : 'Resources · Grid backgrounds'}</h3>
    <div className="grid gap-1" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>{REFERENCE_GRIDS.map((item, i) =>
      <button key={item.id} type="button" className="vt-btn p-1" aria-pressed={selected === i}
        onClick={() => { setSelected(i); setGrid(item.grid); }}>{name(i)}</button>)}</div>
    <div className="grid place-items-center" style={{ background: 'var(--bg)', minHeight: 100 }}>
      {src && <img src={src} alt={name(selected)} style={{ maxWidth: '100%', maxHeight: 185 }} />}
    </div>
    <button type="button" className="vt-btn px-2 py-1 text-xs" aria-pressed={playing} onClick={() => setPlaying((prev) => !prev)}>
      {playing ? (zh ? '暂停预览' : 'Pause preview') : (zh ? '播放预览' : 'Play preview')}
    </button>
    <div className="grid grid-cols-2 gap-1 text-xs">
      {(['background', 'line'] as const).map((key) => <label key={key}>
        {key === 'background' ? (zh ? '底色' : 'Background') : (zh ? '线色' : 'Line color')}
        <input className="ml-1" type="color" value={grid[key]} onChange={(e) =>
          setGrid({ ...grid, [key]: e.currentTarget.value })} />
      </label>)}
      {fields.filter(([key]) => grid.geometry === 'flat' ? key !== 'horizon' : key !== 'tilt').map(([key, label, min, max, step]) => <label key={key}>{label}
        <input className="vt-input w-full" type="number" min={min} max={max} step={step} value={grid[key]}
          onChange={(e) => {
            const v = e.currentTarget.valueAsNumber;
            if (Number.isFinite(v)) setGrid(normalizeReferenceGrid({ ...grid, [key]: v }));
          }} />
      </label>)}
      <label>{zh ? '落轨时长（秒）' : 'Duration (s)'}
        <input className="vt-input w-full" type="number" min={1} max={Math.abs(grid.speed) > .01 ? 30 : 360} value={seconds}
          onChange={(e) => setSeconds(e.currentTarget.valueAsNumber || 5)} />
      </label>
    </div>
    <button className="vt-btn p-1 w-full" type="button" disabled={busy} onClick={() => void place()}>
      {busy ? (zh ? '正在生成…' : 'Generating…') : (zh ? '在播放头处添加背景' : 'Add background at playhead')}
    </button>
    {gridClips.length > 0 && <div className="flex gap-1 items-center text-xs">
      <select aria-label={zh ? '选择已有网格' : 'Existing grid'} className="vt-input min-w-0 flex-1" value={targetClip} onChange={(e) => {
        const id = e.currentTarget.value;
        setTargetClip(id);
        const clip = gridClips.find((c) => c.id === id);
        const source = project.assets.find((a) => a.id === clip?.assetID);
        if (source?.referenceGrid) { setGrid(normalizeReferenceGrid(source.referenceGrid)); setSelected(-1); }
        if (source) setSourceLabel(source.name);
      }}>
        <option value="">{zh ? '选择已落轨网格' : 'Choose placed grid'}</option>
        {gridClips.map((clip) => <option key={clip.id} value={clip.id}>{`${clip.start.toFixed(2)}s · ${project.assets.find((a) => a.id === clip.assetID)?.name ?? 'Grid'}`}</option>)}
      </select>
      <button className="vt-btn p-1 shrink-0" type="button" disabled={busy || !gridClips.some((c) => c.id === targetClip)} onClick={() => void place(true)}>
        {zh ? '更新该网格' : 'Update grid'}
      </button>
    </div>}
    {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
  </div>;
}

