import { useState } from 'react';
import type { EditorSnapshot } from '../../main/state';
import type { Project } from '../../shared/types';
import { layoutReferenceTitle, normalizeReferencePointer, normalizeReferenceTitle, type ReferenceTitleVariant } from '../../shared/referenceLaunchEffects';

export function ReferenceLaunchEffectsPanel({ project, zh, onSnapshotApplied, onNotify }: {
  project: Project; zh: boolean;
  onSnapshotApplied?: (snapshot: EditorSnapshot, clipId?: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
}) {
  const [mode, setMode] = useState<'pointer' | 'title'>('pointer');
  const [pointer, setPointer] = useState(() => normalizeReferencePointer());
  const [title, setTitle] = useState(() => normalizeReferenceTitle());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const apply = async () => {
    setBusy(true);
    setError('');
    try {
      const output = mode === 'pointer' ? await window.vectrail.applyReferencePointer(pointer) : await window.vectrail.applyReferenceTitle(title);
      onSnapshotApplied?.(output.snapshot, output.clipId);
      onNotify?.(zh ? '效果已叠加到播放头，图层可分别继续编辑。' : 'Effect added at playhead with independently editable layers.');
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  };
  const slider = (name: string, value: number, min: number, max: number, step: number, set: (v: number) => void) =>
    <label className="block text-xs">
      <div>{name}: {value.toFixed(step < .1 ? 2 : 1)}</div>
      <input type="range" className="w-full" min={min} max={max} step={step} value={value} onChange={(e) => set(e.currentTarget.valueAsNumber)} />
    </label>;
  const panelX = pointer.anchorX > .55 ? 29 : 71;
  const panelY = Math.min(.65, Math.max(.27, pointer.anchorY - .15)) * 100;
  const titleLayout = layoutReferenceTitle(title, project.width, project.height);
  const previewWidth = project.width / project.height * 90;
  const chooseTitle = (variant: ReferenceTitleVariant) => setTitle(normalizeReferenceTitle({ variant,
    duration: title.duration, foregroundId: title.foregroundId, foregroundMask: title.foregroundMask,
    fgX: title.fgX, fgY: title.fgY, fgSize: title.fgSize, foregroundOffset: title.foregroundOffset,
  }));
  return <div className="space-y-2 p-2">
    <div className="grid grid-cols-2 gap-1">
      <button className="vt-btn p-1 text-xs" aria-pressed={mode === 'pointer'} onClick={() => setMode('pointer')}>{zh ? '定位环＋指标' : 'Contact ring + chart'}</button>
      <button className="vt-btn p-1 text-xs" aria-pressed={mode === 'title'} onClick={() => setMode('title')}>{zh ? '人物挡住立体字' : 'Title behind subject'}</button>
    </div>
    {mode === 'pointer' ? <>
      <svg viewBox="0 0 160 90" role="img" aria-label={zh ? '定位环预览' : 'Pointer preview'} className="w-full rounded bg-slate-950">
        <rect x={panelX * 1.6 - 35} y={panelY * .9 - 17} width={70} height={34} rx={4} fill="#102a20" />
        <path d="M0 24 L10 17 L19 20 L28 10 L36 15 L48 6 L56 10 L64 1" transform={`translate(${panelX * 1.6 - 32} ${panelY * .9 - 10})`} stroke={pointer.accent} strokeWidth={1.15} fill="none" />
        <text x={panelX * 1.6} y={panelY * .9-11} fontSize={4} textAnchor="middle" fill="#dff8e7">{pointer.label}</text>
        <text x={panelX * 1.6} y={panelY * .9+14} fontSize={7} textAnchor="middle" fill={pointer.accent}>{pointer.value}</text>
        {pointer.moveEnabled && <g fill="none" stroke={pointer.accent} opacity={.66}>
          <path d={`M ${pointer.anchorX*160} ${pointer.anchorY*90} L ${pointer.endAnchorX*160} ${pointer.endAnchorY*90}`} strokeWidth={.55} strokeDasharray="1.8 1.3" />
          <circle cx={pointer.endAnchorX * 160} cy={pointer.endAnchorY * 90} r={5.4 * pointer.size / .13} strokeWidth={.65} />
        </g>}
        <g transform={`translate(${pointer.anchorX * 160} ${pointer.anchorY * 90}) scale(${pointer.size / .13})`} fill="none" stroke={pointer.accent}>
          <circle r={6.2} strokeWidth={.5} /><circle r={4.4} strokeWidth={.65} /><path d="M-8 0h3m10 0h3M0 -8v3m0 10v3m-1-5h2m-1-1v2" strokeWidth={.5} />
        </g>
      </svg>
      <div className="grid grid-cols-2 gap-1">
        {slider(zh ? '指尖横坐标' : 'Contact X', pointer.anchorX, .06, .94, .01, (anchorX) => setPointer({ ...pointer, anchorX }))}
        {slider(zh ? '指尖纵坐标' : 'Contact Y', pointer.anchorY, .06, .94, .01, (anchorY) => setPointer({ ...pointer, anchorY }))}
        {slider(zh ? '定位环大小' : 'Ring size', pointer.size, .03, .4, .01, (size) => setPointer({ ...pointer, size }))}
        {slider(zh ? '触发（秒）' : 'Trigger (s)', pointer.trigger, 0, pointer.duration - .5, .05, (trigger) => setPointer({ ...pointer, trigger }))}
        <label className="text-xs">{zh ? '指标名' : 'Metric'}<input className="vt-input w-full" value={pointer.label} maxLength={20} onChange={(e) => setPointer({ ...pointer, label: e.currentTarget.value })} /></label>
        <label className="text-xs">{zh ? '显示数值' : 'Value'}<input className="vt-input w-full" value={pointer.value} maxLength={14} onChange={(e) => setPointer({ ...pointer, value: e.currentTarget.value })} /></label>
        <label className="text-xs">{zh ? '强调色' : 'Accent'}<input type="color" value={pointer.accent} onChange={(e) => setPointer({ ...pointer, accent: e.currentTarget.value })} /></label>
      </div>
      <label className="inline-flex items-center gap-1 text-xs">
        <input type="checkbox" checked={pointer.moveEnabled} onChange={(e)=>setPointer({...pointer,moveEnabled:e.currentTarget.checked})} />
        {zh?'手动设置移动关键帧':'Set movement keyframes manually'}
      </label>
      {pointer.moveEnabled && <>
        <p className="text-[10px]">{zh?'虚线是预览提示，不进成片。落轨后可选定位环，在检查器里继续加关键帧。':'The preview line is not footage. Add more keyframes for the ring in the Inspector.'}</p>
        <div className="grid grid-cols-2 gap-1">
          {slider(zh?'终点 X':'End X',pointer.endAnchorX,.06,.94,.01,(endAnchorX)=>setPointer({...pointer,endAnchorX}))}
          {slider(zh?'终点 Y':'End Y',pointer.endAnchorY,.06,.94,.01,(endAnchorY)=>setPointer({...pointer,endAnchorY}))}
          {slider(zh?'开始移（触发后秒）':'Move at (seconds since trigger)',pointer.moveStart,0,pointer.duration-pointer.trigger-.13,.05,(moveStart)=>
            setPointer(normalizeReferencePointer({...pointer,moveStart})))}
          {slider(zh?'抵达（触发后秒）':'Arrive (seconds since trigger)',pointer.moveEnd,pointer.moveStart+.105,pointer.duration-pointer.trigger-.024,.05,(moveEnd)=>
            setPointer(normalizeReferencePointer({...pointer,moveEnd})))}
        </div>
      </>}
    </> : <>
      <div aria-label={zh ? '立体字预设' : '3D title presets'} className="grid grid-cols-3 gap-1">
        {([
          ['version', '版本号', 'Version', '3.0', '#87f9b6'],
          ['price', '价格/数字', 'Price/stat', '299 元', '#ffe186'],
          ['short', '中文短标题', 'Short title', '剪辑开场', '#b0f6ff'],
        ] as const).map(([id, zhLabel, enLabel, sample, color]) =>
          <button key={id} type="button" className="vt-btn px-1 py-2" aria-pressed={title.variant === id} onClick={() => chooseTitle(id)}
            style={{ borderColor: title.variant === id ? color : undefined }}>
            <span className="block text-xs font-semibold" style={{ color }}>{sample}</span>
            <span className="block text-[10px]">{zh ? zhLabel : enLabel}</span>
          </button>)}
      </div>
      <svg viewBox={`0 0 ${previewWidth} 90`} role="img" aria-label={zh ? '分层标题示意预览' : 'Layered title schematic'} className="mx-auto w-auto max-w-full max-h-40 rounded" style={{ background: '#1b312d' }}>
        <text x={(titleLayout.x + title.depth * .77) * previewWidth} y={(titleLayout.y + title.depth) * 90} fontSize={titleLayout.size / 1080 * 90} dominantBaseline="central" textAnchor="middle" fill={title.extrusion} fontWeight="bold">{title.title}</text>
        <text x={titleLayout.x * previewWidth} y={titleLayout.y * 90} fontSize={titleLayout.size / 1080 * 90} dominantBaseline="central" textAnchor="middle" fill={title.face} fontWeight="bold">{title.title}</text>
        {titleLayout.unitSize > 0 && <text x={titleLayout.unitX * previewWidth} y={titleLayout.unitY * 90} fontSize={titleLayout.unitSize / 1080 * 90} dominantBaseline="central" textAnchor="middle" fill="#fff4cf" fontWeight="bold">{title.unit}</text>}
        {title.foregroundId && <g fill="#162222" transform={`translate(${title.fgX * previewWidth} ${title.fgY * 90}) scale(${title.fgSize})`}><circle cy={0} r={11} /><path d="M-21 39 C-24 11 -12 7 0 9 C12 7 24 11 21 39Z" /></g>}
      </svg>
      <label className="text-xs block">{zh ? '换字' : 'Replace text'}<input className="vt-input w-full" value={title.title} maxLength={title.variant === 'short' ? 6 : 10} onChange={(e) => setTitle({ ...title, title: e.currentTarget.value })} /></label>
      {title.variant === 'price' && <label className="text-xs block">{zh ? '单位（单独可编辑）' : 'Unit (separate layer)'}
        <input className="vt-input w-full" value={title.unit} maxLength={4} onChange={(e) => setTitle({ ...title, unit: e.currentTarget.value })} />
      </label>}
      <div className="grid grid-cols-2 gap-1">
        {slider(zh ? '标题横坐标' : 'Title X', title.x, .05, .95, .01, (x) => setTitle({ ...title, x }))}
        {slider(zh ? '标题纵坐标' : 'Title Y', title.y, .05, .95, .01, (y) => setTitle({ ...title, y }))}
        {slider(zh ? '字号' : 'Size', title.size, 35, 650, 5, (size) => setTitle({ ...title, size }))}
        {slider(zh ? '厚度' : 'Depth', title.depth, 0, .08, .002, (depth) => setTitle({ ...title, depth }))}
        <label className="text-xs">{zh ? '字面色' : 'Face'}<input type="color" value={title.face} onChange={(e) => setTitle({ ...title, face: e.currentTarget.value })} /></label>
        <label className="text-xs">{zh ? '挤出色' : 'Depth color'}<input type="color" value={title.extrusion} onChange={(e) => setTitle({ ...title, extrusion: e.currentTarget.value })} /></label>
      </div>
      <label className="text-xs block">{zh ? '前景素材（可选）' : 'Foreground (optional)'}
        <select className="vt-input w-full" value={title.foregroundId ?? ''} onChange={(e) => setTitle({ ...title, foregroundId: e.currentTarget.value || undefined })}>
          <option value="">{zh ? '不加前景，先放标题' : 'Add title without foreground'}</option>
          {project.assets.filter((asset) => asset.kind !== 'audio').map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
        </select>
      </label>
      {title.foregroundId && <>
        <select aria-label={zh ? '前景方式' : 'Foreground mode'} className="vt-input w-full" value={title.foregroundMask}
          onChange={(e) => setTitle({ ...title, foregroundMask: e.currentTarget.value as typeof title.foregroundMask })}>
          <option value="alpha">{zh ? '使用素材自带透明度' : 'Use media transparency'}</option>
          <option value="circle">{zh ? '手动圆形蒙版' : 'Manual circle mask'}</option>
          <option value="rect">{zh ? '手动矩形蒙版' : 'Manual rectangle mask'}</option>
        </select>
        {slider(zh ? '前景大小' : 'Foreground scale', title.fgSize, .08, 2.5, .02, (fgSize) => setTitle({ ...title, fgSize }))}
        {slider(zh ? '前景横坐标' : 'Foreground X', title.fgX, .05, .95, .01, (fgX) => setTitle({ ...title, fgX }))}
        {slider(zh ? '前景纵坐标' : 'Foreground Y', title.fgY, .05, .95, .01, (fgY) => setTitle({ ...title, fgY }))}
      </>}
    </>}
    <button className="vt-btn p-1 w-full text-xs" type="button" disabled={busy} onClick={() => void apply()}>
      {zh ? '叠加到播放头' : 'Add effect at playhead'}
    </button>
    {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
  </div>;
}

