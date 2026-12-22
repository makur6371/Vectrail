import { getOpenDesignPreset, supportsOpenDesignImage, type OpenDesignClipSettings } from '../../shared/openDesignPresets';
import { openDesignMotionThemes, getOpenDesignMotionTheme } from '../../shared/openDesignMotionThemes';
import { useEffect, useRef, useState } from 'react';
import { AudioLines, Captions, Clapperboard, Image, PanelsTopLeft, Search, Shapes, Sparkles, X } from 'lucide-react';
import type { EditorSnapshot } from '../../main/state';
import { buildCaptionBlocks, defaultCaptionStyle } from '../../shared/captions';
import { addTrack, clipEnd, clipName, createSolidClip, formatTimecode } from '../../shared/project';
import { normalizeReferenceGrid, REFERENCE_GRIDS } from '../../shared/referenceGrid';
import { normalizeReferencePointer, normalizeReferenceTitle, type ReferenceTitleVariant } from '../../shared/referenceLaunchEffects';
import { appendDataExplainer, DATA_EXPLAINER_ID, type DataExplainerOptions } from '../../shared/referenceDataExplainer';
import { appendJackTemplate } from '../../shared/referenceJack';
import { appendPikaGallery, PIKA_ID } from '../../shared/referencePika';
import { appendSuperDouTemplate } from '../../shared/referenceSuperDou';
import type { ReferenceSound, ReferenceToolInput } from '../../shared/referenceTools';
import { normalizeZhouReference, ZHOU_BACKDROPS, type ZhouReferenceKind } from '../../shared/referenceZhou';
import type { CaptionPreset, Clip, Project, TransitionKind } from '../../shared/types';
import { DataExplainerPreview } from './DataExplainerPreview';
import { PikaGalleryPreview, ResourcePreview } from './ResourcePreview';
import { OpenDesignLivePreview } from './OpenDesignLivePreview';
import { resourceCategories, searchResourcePresets, getResourcePreset, createResourceValues, type ResourceValues, type ResourceCategory, type ResourcePreset } from './resourceCatalog';

export { createResourceValues, type ResourceValues };

const icons = { sound: AudioLines, background: Image, caption: Captions, transition: Clapperboard,
  pip: PanelsTopLeft, motion: Sparkles, graphic: Shapes };

export type AppliedResource = { title: string; result: string; clipId?: string };

export function EditingResourceBrowser({ zh, selected, onSelect, onClose, locked, applied, onReveal }: {
  zh: boolean; selected: ResourcePreset | null; onSelect: (preset: ResourcePreset | null) => void;
  onClose: () => void; locked: boolean; applied: AppliedResource | null; onReveal: (clipId: string) => void;
}) {
  const [category, setCategory] = useState<ResourceCategory>('background');
  const [query, setQuery] = useState('');
  useEffect(()=>{ if(selected && selected.category!==category){setCategory(selected.category);setQuery('');} },[selected?.id]);
  const entries = searchResourcePresets(category, query);
  const selectedIndex = entries.findIndex(p=>p.id===selected?.id);
  const prev=selectedIndex>0?entries[selectedIndex-1]:undefined;
  const next=selectedIndex>=0?entries[selectedIndex+1]:entries[0];
  return <section className="flex min-h-0 flex-1 flex-col" aria-label={zh ? '剪辑资源库' : 'Editing resource library'}>
    <header className="shrink-0 border-b px-3 py-2" style={{ borderColor: 'var(--stroke)' }}>
      <div className="flex items-center justify-between"><strong className="text-xs">{zh ? '剪辑资源库' : 'Editing resources'}</strong>
        <button type="button" className="vt-btn p-1" disabled={locked} aria-label={zh ? '关闭剪辑资源库' : 'Close editing resources'} onClick={onClose}><X size={14}/></button>
      </div>
      <p className="mt-1 text-[10px]" style={{ color: 'var(--text-dim)' }}>{zh ? '先选样式看效果，再套用' : 'Select to preview, then apply'}</p>
      <div className="mt-2 flex flex-wrap gap-1" aria-label={zh ? '资源分类' : 'Resource categories'}>
        {resourceCategories.map(([id, cn, en]) => { const Icon = icons[id]; return <button key={id} type="button"
          disabled={locked} aria-pressed={category === id} onClick={() => { if (category !== id) { setCategory(id); setQuery(''); onSelect(null); } }}
          className="vt-btn inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px]"
          style={category === id ? { borderColor: 'var(--accent)', color: 'var(--accent)', background: 'var(--raised)' } : undefined}>
          <Icon size={12}/>{zh ? cn : en}
        </button>; })}
      </div>
      <label className="mt-2 flex items-center gap-1.5" style={{ color: 'var(--text-dim)' }}>
        <Search size={13}/><input className="vt-input min-w-0 flex-1" value={query} onChange={e => setQuery(e.currentTarget.value)}
          aria-label={zh ? '搜索当前资源分类' : 'Search current resource category'} placeholder={zh ? '搜索当前分类' : 'Search this category'}/>
      </label>
      <div className="mt-2 flex items-center justify-between gap-1">
        <button className="vt-btn px-2 py-1 text-[10px]" disabled={locked||!prev} type="button" onClick={()=>prev&&onSelect(prev)} aria-label={zh?'上一个同类样式':'Previous style in category'}>{zh?'‹ 上一个':'‹ Previous'}</button>
        <span className="text-[10px]" style={{color:'var(--text-dim)'}}>{selectedIndex>=0?selectedIndex+1:0} / {entries.length}</span>
        <button className="vt-btn px-2 py-1 text-[10px]" disabled={locked||!next} type="button" onClick={()=>next&&onSelect(next)} aria-label={zh?'下一个同类样式':'Next style in category'}>{zh?'下一个 ›':'Next ›'}</button>
      </div>
    </header>
    {!selected && applied && <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2" style={{ borderColor: 'var(--stroke)' }}>
      <p role="status" data-testid="resource-applied" className="min-w-0 flex-1 text-[11px]">
        <strong className="block truncate" title={applied.title} style={{ color: 'var(--accent)' }}>{zh ? '已套用：' : 'Applied: '}{applied.title}</strong>
        <span style={{ color: 'var(--text-dim)' }}>{applied.result}</span>
      </p>
      {applied.clipId && !locked && <button type="button" className="vt-btn shrink-0 px-2 py-1 text-[10px]" onClick={() => onReveal(applied.clipId!)}>{zh ? '定位片段' : 'Locate clip'}</button>}
    </div>}
    <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2">
      {entries.length ? <div className="grid grid-cols-2 gap-2">
        {entries.map(p => <button key={p.id} type="button" className="vt-btn min-w-0 overflow-hidden rounded-lg p-1 text-left"
          aria-label={zh ? p.titleZh : p.titleEn} aria-pressed={selected?.id === p.id} disabled={locked}
          style={selected?.id === p.id ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : undefined} onClick={() => onSelect(p)}>
          <div aria-hidden="true" className="pointer-events-none"><ResourcePreview preset={p} zh={zh} compact/></div>
          <span className="block truncate p-1 text-[11px] font-semibold" title={zh ? p.titleZh : p.titleEn}>{zh ? p.titleZh : p.titleEn}</span>
        </button>)}
      </div> : <p className="p-3 text-center text-xs" style={{ color: 'var(--text-dim)' }}>{zh ? '没找到对应资源' : 'No matching presets'}</p>}
    </div>
  </section>;
}

function zhouOptions(p: ResourcePreset, v: ResourceValues) {
  return normalizeZhouReference({ kind: p.id as ZhouReferenceKind, duration: v.duration, a: v.primary, b: v.secondary,
    labels: v.title.trim() || undefined, startOffset: p.id === 'recording_focus' ? .65 : undefined, assetId: v.assetId || undefined });
}

function dataOptions(v: ResourceValues): DataExplainerOptions {
  return { title:v.title, duration:v.duration, labels:[v.subtitle,v.unit], values:[v.leftValue,v.rightValue],
    colors:[v.primary,v.secondary], presenterAssetId:v.assetId || undefined };
}

export function openDesignSettings(p: ResourcePreset, v: ResourceValues): OpenDesignClipSettings {
  return { presetId:p.id, title:v.title, subtitle:v.subtitle, accentColor:v.primary, duration:v.duration, themeId:v.themeId, imageAssetId: v.assetId || undefined };
}
function NativePreview({ preset, values, zh, project, replay, paused }: {
  preset: ResourcePreset; values: ResourceValues; zh: boolean; project: Project; replay: number; paused:boolean;
}) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState(false);
  const pauseRef=useRef(paused); pauseRef.current=paused;
  const grid = REFERENCE_GRIDS.find(g => g.id === preset.id)?.grid;
  const backdrop = ZHOU_BACKDROPS.find(z => z.id === preset.id);
  const sound = preset.category === 'sound' ? preset.id as ReferenceSound : undefined;
  const isNative = Boolean(grid || backdrop || sound);
  const isSolid = preset.id === 'solid';
  const previewAsset = ['circle','rect','recording_focus',PIKA_ID,DATA_EXPLAINER_ID].includes(preset.id)
    ? project.assets.find(a => a.id === values.assetId && a.kind !== 'audio') : undefined;
  const href = previewAsset ? 'vectrail-media://local?path=' + encodeURIComponent(previewAsset.playablePath || previewAsset.path) : undefined;
  useEffect(() => {
    setSrc(''); setError(false);
    if (!isNative) return;
    let live = true;
    let pending = false;
    let elapsed=0, last=performance.now(), initial=true;
    const tick = () => {
      const now=performance.now(); if(!pauseRef.current) elapsed+=(now-last)/1000; last=now;
      if (pending || (!initial&&pauseRef.current)) return;
      initial=false;
      pending = true;
      const render = grid
        ? window.vectrail.previewReferenceGrid(normalizeReferenceGrid({ ...grid, background: values.primary, line: values.secondary, speed: values.speed }), elapsed % 6)
        : backdrop ? window.vectrail.previewZhouBackdrop(zhouOptions(preset, values)) : window.vectrail.previewReferenceSound(sound!);
      render.then(value => { if (live) setSrc(`data:${sound ? 'audio/wav' : 'image/png'};base64,${value}`); })
        .catch(() => { if (live) setError(true); }).finally(() => { pending = false; });
    };
    tick();
    const interval = grid && Math.abs(values.speed) > .01 ? window.setInterval(tick, 1000 / 12) : undefined;
    return () => { live = false; window.clearInterval(interval); };
  }, [backdrop, grid, isNative, preset, replay, sound, values]);
  if (error) return <p role="status" className="p-8 text-sm">{zh ? '未能加载资源预览。' : 'Could not load resource preview.'}</p>;
  if (sound) return <div className="w-full max-w-sm rounded-xl border p-5 text-center" style={{ borderColor: 'var(--stroke)', background: 'var(--raised)' }}>
    <AudioLines className="mx-auto mb-2" size={34}/><p className="mb-3 text-sm font-semibold">{zh ? preset.titleZh : preset.titleEn}</p>
    {src ? <audio aria-label={zh ? '试听音效' : 'Audition sound'} src={src} controls autoPlay preload="metadata" className="w-full"/>
      : <p role="status" className="text-xs">{zh ? '正在准备试听…' : 'Preparing audition…'}</p>}
  </div>;
  if (grid || backdrop || isSolid) return <div className="flex h-full w-full items-center justify-center">
    {isSolid ? <div role="img" aria-label={zh ? '纯色背景预览' : 'Solid background preview'} className="w-full max-w-2xl border" style={{ aspectRatio: project.width / project.height, maxHeight: '100%', background: values.primary, borderColor: 'var(--stroke)' }}/>
      : src ? <img src={src} draggable={false} alt={zh ? preset.titleZh + '预览' : preset.titleEn + ' preview'} className="max-h-full w-full object-contain"/>
        : <span role="status" className="text-xs">{zh ? '加载预览…' : 'Loading preview…'}</span>}
  </div>;
  if (preset.id === DATA_EXPLAINER_ID) return <DataExplainerPreview key={replay} paused={paused} options={dataOptions(values)}
    canvasWidth={project.width} canvasHeight={project.height} fps={project.fps} zh={zh}
    source={previewAsset && href ? { href, video:previewAsset.kind==='video', name:previewAsset.name } : undefined}/>;
  if(preset.id===PIKA_ID) return <div className="w-full max-w-2xl"><PikaGalleryPreview key={replay} values={values} portrait={previewAsset&&href?{href,video:previewAsset.kind==='video'}:undefined}/></div>;
  const demoPreset = { ...preset, titleZh: values.title.trim() || preset.titleZh, titleEn: values.title.trim() || preset.titleEn };
  const canvasRatio = project.width / project.height;
  const mediaRatio = previewAsset ? Math.max(.1, previewAsset.width / Math.max(1, previewAsset.height)) : 1;
  const circle = preset.id === 'circle';
  const limit = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
  const diameter = limit(values.size, .05, .65) * Math.min(project.width, project.height);
  const insetWidth = circle ? diameter : Math.min(diameter, .9 * project.height * mediaRatio);
  const insetHeight = circle ? diameter : insetWidth / mediaRatio;
  const hx = insetWidth / (2 * project.width);
  const hy = insetHeight / (2 * project.height);
  if (previewAsset && href) return <div className="relative overflow-hidden rounded-lg bg-slate-900"
    style={{ width: 'min(100%, 42rem, calc(100cqh * ' + canvasRatio + '))', aspectRatio: canvasRatio }}>
    <ResourcePreview key={replay} preset={demoPreset} zh={zh} values={values} hideMediaDemo/>
    <div className="absolute overflow-hidden" style={preset.id === 'recording_focus'
      ? { inset: '9%', border: '2px solid ' + values.primary, borderRadius: 5 }
      : { left: limit(values.x, hx + .01, 1 - hx - .01) * 100 + '%', top: limit(values.y, hy + .01, 1 - hy - .01) * 100 + '%',
          width: insetWidth / project.width * 100 + '%', aspectRatio: insetWidth / insetHeight, borderRadius: circle ? '50%' : 5,
          transform: 'translate(-50%, -50%)', border: '2px solid ' + values.primary }}>
      {previewAsset.kind === 'image' ? <img src={href} alt={previewAsset.name} className="h-full w-full object-cover"/>
        : <video src={href} aria-label={previewAsset.name} className="h-full w-full object-cover" muted autoPlay loop playsInline/>}
    </div>
  </div>;
  return <div className="w-full max-w-2xl min-h-0 overflow-hidden"><ResourcePreview key={replay} preset={demoPreset} zh={zh} values={values}/></div>;
}

export function EditingResourceStage(props: { preset: ResourcePreset; values: ResourceValues; zh: boolean; project: Project; onClose: () => void; locked: boolean }) {
  const { preset, zh, locked, onClose } = props;
  const [replay, setReplay] = useState(0);
  const [paused,setPaused]=useState(()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const demoRef=useRef<HTMLDivElement>(null);
  const actual=Boolean(getOpenDesignPreset(preset.id));
  const fidelity=getResourcePreset(preset.id)?.previewFidelity;
  const nativeLabel=fidelity==='rendered'?(zh?'实际资源预览':'Rendered resource preview')
    :fidelity==='audio'?(zh?'真实音效试听':'Actual sound audition')
    :preset.id==='solid'?(zh?'实际颜色预览':'Actual color preview')
    :(zh?'效果示意 · 非最终成片':'Illustrative effect · not final output');
  useEffect(()=>{
    if(actual)return;
    const root=demoRef.current;if(!root)return;
    root.querySelectorAll('svg').forEach(svg=>{if(paused)svg.pauseAnimations?.();else svg.unpauseAnimations?.();});
    root.querySelectorAll('video').forEach(video=>{if(paused)video.pause();else void video.play().catch(()=>{});});
  },[paused,replay,actual,preset.id,props.values.assetId]);
  return <section className="absolute inset-0 z-10 flex min-h-0 flex-col" style={{ background: 'var(--bg)' }}
    aria-label={zh ? '资源预览区' : 'Resource preview stage'}>
    <header className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2" style={{ borderColor: 'var(--stroke)' }}>
      <div className="min-w-0"><span className="block truncate text-xs font-semibold">{zh ? preset.titleZh : preset.titleEn}</span>
        <span className="text-[10px]" style={{ color: 'var(--text-dim)' }}>{zh ? '资源预览 · 不改时间线' : 'Resource preview · No timeline changes'}</span></div>
      <div className="flex shrink-0 gap-1">
        {preset.category !== 'sound' && <>
          <button type="button" className="vt-btn px-2 py-1 text-[11px]" aria-pressed={paused} onClick={()=>setPaused(v=>!v)}>{paused?(zh?'播放':'Play'):(zh?'暂停':'Pause')}</button>
          <button type="button" className="vt-btn px-2 py-1 text-[11px]" onClick={()=>{setReplay(n=>n+1);setPaused(false);}}>{zh?'重播':'Replay'}</button></>}
        <button type="button" className="vt-btn px-2 py-1 text-[11px]" onClick={onClose} disabled={locked}>{zh ? '返回项目' : 'Back to project'}</button>
      </div>
    </header>
    <div className="min-h-0 flex-1 overflow-hidden p-4">
      <div ref={demoRef} className="flex h-full min-h-0 items-center justify-center" data-resource-paused={paused} style={{ color: 'var(--text)', containerType: 'size' }}>
        <style>{'[data-resource-paused="true"] .vr-lib-animated{animation-play-state:paused!important}'}</style>
        {actual ? <OpenDesignLivePreview settings={openDesignSettings(preset,props.values)} width={props.project.width} height={props.project.height} fps={props.project.fps} paused={paused} replay={replay} zh={zh}/> : <NativePreview key={replay} {...props} replay={replay} paused={paused}/>}
      </div>
    </div>
    {!actual && <div className="shrink-0 px-2 py-1 text-center text-[10px]" style={{color:'var(--text-dim)'}}>{nativeLabel}</div>}
  </section>;
}

const splitWords = (value: string) => [...new Set(value.split(/[，,、；;\n]+/u).map(w => w.trim()).filter(Boolean))];

function usesTimelineTarget(p: ResourcePreset) {
  return p.category === 'transition' || p.category === 'motion' && !['pointer', 'recording_focus'].includes(p.id);
}

function resourceTargetCandidates(p: ResourcePreset, project: Project): Clip[] {
  if (!usesTimelineTarget(p)) return [];
  const locked = new Set(project.videoTracks.filter(t => t.locked).map(t => t.id));
  const visual = project.clips.filter(c => c.kind !== 'audio' && !locked.has(c.trackID));
  if (p.category !== 'transition') {
    return visual.filter(c => (c.kind === 'image' || c.kind === 'video') && !c.transform?.keyframes?.length);
  }
  // The engine uses the closest preceding non-audio clip on the same track.
  const byTrack = new Map<string, Clip[]>();
  for (const clip of visual) {
    const track = byTrack.get(clip.trackID);
    if (track) track.push(clip);
    else byTrack.set(clip.trackID, [clip]);
  }
  const valid = new Set<string>();
  for (const track of byTrack.values()) {
    track.sort((a, b) => a.start - b.start);
    let prev = -1, probe = 0;
    for (let i = 0; i < track.length; i++) {
      const clip = track[i];
      while (probe < i && track[probe].start < clip.start - 1e-6) {
        if (prev < 0 || track[probe].start !== track[prev].start) prev = probe;
        probe++;
      }
      if (prev >= 0 && ['video', 'image', 'solid'].includes(clip.kind)
          && Math.abs(clipEnd(track[prev]) - clip.start) <= .12) valid.add(clip.id);
    }
  }
  return visual.filter(c => valid.has(c.id));
}

export function resolveResourceTarget(candidates: Clip[], targetId: string, selectedIds: string[]): Clip | undefined {
  if (targetId) return candidates.find(c => c.id === targetId);
  const selected = new Set(selectedIds);
  const eligible = candidates.filter(c => selected.has(c.id));
  return eligible.length === 1 ? eligible[0] : undefined;
}

export function EditingResourceSettings({ preset: p, values: v, zh, project, playhead, selectedIds, width, busy, error, onChange, onApply }: {
  preset: ResourcePreset; values: ResourceValues; zh: boolean; project: Project; playhead: number; selectedIds: string[]; width: number;
  busy: boolean; error: string; onChange: (patch: Partial<ResourceValues>) => void; onApply: () => void;
}) {
  const L = (cn: string, en: string) => zh ? cn : en;
  const candidates = resourceTargetCandidates(p, project);
  const source = project.assets.filter(a => a.kind === 'video' || a.kind === 'image');
  const schema=getResourcePreset(p.id);
  const durationSchema=schema?.parameters.find(x=>x.key==='duration');
  const titleMax=schema?.parameters.find(x=>x.key==='title')?.maxLength;
  const isGrid = REFERENCE_GRIDS.some(g => g.id === p.id);
  const isZhouBackground = ZHOU_BACKDROPS.some(z => z.id === p.id);
  const isThree = p.category === 'graphic' && ['version','price','short'].includes(p.id);
  const isKeyword = p.id === 'keyword';
  const isPika = p.id === PIKA_ID;
  const isData = p.id === DATA_EXPLAINER_ID;
  const isOpenDesign = Boolean(getOpenDesignPreset(p.id));
  const isJack = p.id === 'jack_split_bars' || p.id === 'jack_flow';
  const usesTarget = usesTimelineTarget(p);
  const needsSource = p.category === 'pip' && p.id !== 'comparison' || p.id === 'recording_focus';
  const target = resolveResourceTarget(candidates, v.targetId, selectedIds);
  const noTarget = usesTarget && !target;
  const missingTarget = p.category === 'transition'
    ? L('先在未锁定的同一轨上放两段相邻画面，然后选右侧片段。', 'Place two adjacent visual clips on an unlocked track and select the incoming clip.')
    : L('选一个未锁定、且没有关键帧的图片或视频片段。', 'Select a video/image clip without keyframes on an unlocked track.');
  const needsKeyword = isKeyword && !splitWords(v.title).length;
  const missingCaption=isKeyword&&!project.clips.some(c=>c.captioned);
  const primaryEnabled = isOpenDesign || isData || p.category === 'background' || needsSource || isThree || p.id === 'pointer';
  const titleEnabled = isOpenDesign || isData || isJack || isPika || isThree || isKeyword || ['paragraph','comparison','chapter','pointer','recording_focus'].includes(p.id);
  const notice = isOpenDesign && v.replaceClipId ? L('重新渲染所选动效片段','Re-render selected motion clip') : noTarget ? (v.targetId || selectedIds.length > 1 ? L('请在上方明确选择一个有效片段。', 'Choose one eligible clip above.') : missingTarget) : missingCaption ? L('先为至少一个时间线片段启用字幕。','Enable captions on at least one timeline clip first.') : needsKeyword ? L('输入需要描边的词；套用前须生成并启用词级字幕。', 'Enter keywords; enable word-timed captions before applying.')
    : needsSource && !source.some(a => a.id === v.assetId) ? L('先从素材库导入并选择一段图片或视频。', 'Import and select an image or video from your media.')
      : p.category === 'caption' ? L('更新项目字幕样式，不新增字幕内容。', 'Changes the project caption style, not the transcript.')
      : usesTarget && target ? L('将套用到：', 'Applies to: ') + clipName(project, target)
      : L('将插入到播放头：', 'Inserts at playhead: ') + formatTimecode(playhead, project.fps);
  const field = (key: 'duration' | 'speed' | 'gain' | 'size' | 'x' | 'y', label: string, min: number, max: number, step: number) =>
    <label className="block text-xs">{label}<input className="vt-input mt-1 w-full" type="number" min={schema?.parameters.find(x=>x.key===key)?.min??min} max={schema?.parameters.find(x=>x.key===key)?.max??max} step={step} value={v[key]}
      onChange={e => { const value = e.currentTarget.valueAsNumber; if (Number.isFinite(value)) onChange({ [key]: value }); }}/></label>;
  const media = (key: 'assetId'|'secondAssetId', title: string) => <label className="block text-xs">{title}
    <select className="vt-input mt-1 w-full" value={v[key]} onChange={e => onChange({ [key]: e.currentTarget.value })}>
      <option value="">{needsSource ? L('选择素材', 'Select media') : isData ? L('不加人物圆窗','No presenter inset') : L('使用占位画面', 'Use placeholder')}</option>
      {source.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
    </select></label>;
  return <aside className="min-h-0 shrink-0 overflow-y-auto p-3" style={{ width, background: 'var(--panel)' }}
    aria-label={L('资源套用设置', 'Resource apply settings')}>
    <div className="space-y-3">
      <header><h2 className="text-xs font-semibold">{L('资源设置', 'Resource settings')}</h2>
        <p className="mt-1 text-[11px]" style={{ color: 'var(--text-dim)' }}>{L(p.titleZh, p.titleEn)}</p></header>
      <fieldset disabled={busy} className="space-y-3">
        {usesTarget && <label className="block text-xs">{L('作用片段', 'Target clip')}
          <select className="vt-input mt-1 w-full" value={v.targetId} onChange={e => onChange({ targetId: e.currentTarget.value })}>
            <option value="">{L('跟随时间线选择', 'Follow timeline selection')}</option>
            {v.targetId && !target && <option value={v.targetId} disabled>{L('原目标已不可用', 'Previous target is unavailable')}</option>}
            {candidates.map(c => <option key={c.id} value={c.id}>{c.start.toFixed(2)}s · {clipName(project, c)}</option>)}
          </select>
        </label>}
        {(needsSource || isData || isJack || isPika || isThree || p.id === 'paragraph' || p.id === 'comparison' || p.id === 'warm_room') &&
          media('assetId', p.id === 'comparison' ? L('左侧素材', 'Left media') : isData ? L('讲解人素材（可选）','Presenter media (optional)') : L('使用素材', 'Source media'))}
        {p.id === 'comparison' && media('secondAssetId', L('右侧素材','Right media'))}
        {titleEnabled && <label className="block text-xs">{isKeyword ? L('关键词（逗号分隔）', 'Keywords (comma-separated)') : L('标题 / 文字', 'Title / text')}
          <input className="vt-input mt-1 w-full" maxLength={titleMax??32} value={v.title}
            placeholder={isKeyword ? L('例：关键帧，自动剪辑', 'e.g. motion, editing') : undefined} onChange={e => onChange({ title: e.currentTarget.value })}/>
        </label>}
        {isOpenDesign && <>
          {supportsOpenDesignImage(p.id) && <label className="block text-xs">{L("项目图片（可选）","Project image (optional)")}<select className="vt-input mt-1 w-full" value={v.assetId} onChange={e=>onChange({assetId:e.currentTarget.value})}><option value="">{L("使用预设图形","Use preset graphics")}</option>{v.assetId && !project.assets.some(a=>a.id===v.assetId&&a.kind==="image") && <option value={v.assetId} disabled>{L("原图片不可用","Original image unavailable")}</option>}{project.assets.filter(a=>a.kind==="image").map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select><small>{L("仅本地 PNG/JPEG/WebP，最多 2 MiB","Local PNG/JPEG/WebP only, max 2 MiB")}</small></label>}
          <label className="block text-xs">{L('副标题','Subtitle')}<input className="vt-input mt-1 w-full" maxLength={160} value={v.subtitle} onChange={e=>onChange({subtitle:e.currentTarget.value})}/></label>
          <label className="block text-xs">{L('主题色调','Theme palette')}<select className="vt-input mt-1 w-full" value={v.themeId??getOpenDesignMotionTheme().id} onChange={e=>{const theme=getOpenDesignMotionTheme(e.currentTarget.value);onChange({themeId:theme.id,primary:theme.tokens.accent});}}>
            {openDesignMotionThemes.map(theme=><option key={theme.id} value={theme.id}>{L(theme.titleZh,theme.titleEn)}</option>)}
          </select></label>
          <p className="text-[11px]">{L('应用后是渲染视频片段，保留参数以便再次编辑并重新渲染。','Applies as rendered footage with saved generator parameters for re-editing and re-rendering.')}</p>
        </>}
        {isData && <div className="grid grid-cols-2 gap-2">
          {(['subtitle','unit'] as const).map((key,i)=><label key={key} className="min-w-0 text-xs">
            {i ? L('第二项标签','Second label') : L('第一项标签','First label')}
            <input className="vt-input mt-1 w-full" maxLength={16} value={v[key]} placeholder={i ? L('方案 B','Option B') : L('方案 A','Option A')} onChange={e=>onChange({[key]:e.currentTarget.value})}/>
          </label>)}
          {(['leftValue','rightValue'] as const).map((key,i)=><label key={key} className="min-w-0 text-xs">
            {i ? L('第二项数值','Second value') : L('第一项数值','First value')}
            <input className="vt-input mt-1 w-full" type="number" min={0} max={99999999} step="any" value={v[key]??(i?62:36)}
              onChange={e=>onChange({[key]:Number.isFinite(e.currentTarget.valueAsNumber)?e.currentTarget.valueAsNumber:undefined})}/>
          </label>)}
        </div>}
        {isJack && <>{(['subtitle','unit',...(p.id==='jack_flow'?['secondAssetId']:[])] as const).map((key,i)=><label key={key} className="block text-xs">{L(['第一项','第二项','第三项'][i],['First item','Second item','Third item'][i])}<input className="vt-input mt-1 w-full" maxLength={16} value={v[key as 'subtitle'|'unit'|'secondAssetId']} onChange={e=>onChange({[key]:e.currentTarget.value})}/></label>)}{p.id==='jack_split_bars'&&(['leftValue','rightValue'] as const).map((key,i)=><label key={key} className="block text-xs">{i?L('第二项数值','Second value'):L('第一项数值','First value')}<input className="vt-input mt-1 w-full" type="number" min={0} max={99999999} step="any" value={v[key]??(i?88:64)} onChange={e=>onChange({[key]:Number.isFinite(e.currentTarget.valueAsNumber)?e.currentTarget.valueAsNumber:undefined})}/></label>)}</>}
        {isPika && <><label className="block text-xs">{L('示例组','Example set')}<select className="vt-input mt-1 w-full" value={v.unit || 'camera'} onChange={e=>onChange({unit:e.currentTarget.value})}><option value="camera">{L('蓝色镜头示例','Blue camera examples')}</option><option value="lighting">{L('暗蓝光照示例','Dark lighting examples')}</option></select></label><label className="block text-xs">{L('暖金强调词','Gold keyword')}<input className="vt-input mt-1 w-full" maxLength={10} value={v.subtitle} onChange={e=>onChange({subtitle:e.currentTarget.value})}/></label></>}
        {p.id === 'price' && <label className="block text-xs">{L('单位', 'Unit')}<input className="vt-input mt-1 w-full" maxLength={4}
          value={v.unit} onChange={e => onChange({ unit: e.currentTarget.value })}/></label>}
        {p.id === 'pointer' && <label className="block text-xs">{L('指标数值', 'Metric value')}<input className="vt-input mt-1 w-full" maxLength={14}
          value={v.subtitle} onChange={e => onChange({ subtitle: e.currentTarget.value })}/></label>}
        {primaryEnabled && <div className="flex flex-wrap gap-3">
          <label className="flex items-center gap-1 text-xs">{L('主色', 'Main color')}<input type="color" value={v.primary} onChange={e => onChange({ primary: e.currentTarget.value })}/></label>
          {(isData || isGrid || isZhouBackground || isThree) && <label className="flex items-center gap-1 text-xs">{L('辅色', 'Secondary color')}<input type="color" value={v.secondary}
            onChange={e => onChange({ secondary: e.currentTarget.value })}/></label>}
        </div>}
        {p.category === 'caption' ? field('size', L('字号', 'Font size'), 14, 160, 1) : p.category === 'sound'
          ? field('gain', L('音量（dB）', 'Gain (dB)'), -36, 3, 1)
          : field('duration', L('时长（秒）', 'Duration (s)'), durationSchema?.min??.3, durationSchema?.max??30, usesTarget ? .01 : .1)}
        {isGrid && field('speed', L('滚动速度', 'Scroll speed'), -280, 280, 1)}
        {p.category === 'pip' && p.id !== 'comparison' && <div className="grid grid-cols-3 gap-1">
          {field('x', 'X', .05, .95, .01)}{field('y', 'Y', .05, .95, .01)}{field('size', L('大小', 'Size'), .05, .65, .01)}
        </div>}
      </fieldset>
      <p className="text-[11px]" style={{ color: 'var(--text-dim)' }}>{notice}</p>
      <button type="button" disabled={busy || noTarget || missingCaption || needsKeyword || Boolean(needsSource && !source.some(a => a.id === v.assetId))}
        className="vt-btn w-full rounded-lg px-2 py-2 text-xs font-semibold"
        style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
        onClick={onApply}>{busy ? L('正在套用…','Applying…') : p.category === 'caption' ? L('套用到项目字幕','Apply to project captions') : L('套用到时间线','Apply to timeline')}</button>
      {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
    </div>
  </aside>;
}

/** Build exactly the catalog-authorized invocation; UI selection becomes an explicit target. */
export function resourceApplyArguments(p:ResourcePreset,v:ResourceValues,start:number,targetClipId?:string):Record<string,unknown>{
  const entry=getResourcePreset(p.id);
  if(!entry)throw new Error('Unknown editing resource');
  const parameters:Record<string,unknown>={};
  for(const param of entry.parameters){
    if(param.key==='targetId')continue;
    const value=v[param.key];
    if(value!==undefined)parameters[param.key]=value;
  }
  return {resource_id:p.id,parameters,
    ...(entry.applyMode==='clip-effect'?{target_clip_id:targetClipId}:entry.applyMode==='project-style'||(getOpenDesignPreset(p.id)&&v.replaceClipId)?{}:{start})};
}

export async function applyResourcePreset(p: ResourcePreset, v: ResourceValues, zh: boolean, selectedIds?: string[]): Promise<{snapshot: EditorSnapshot;clipId?: string}> {
  const api = window.vectrail;
  const current = await api.getSnapshot();
  const L = (cn: string, en: string) => zh ? cn : en;
  const assetId = v.assetId || undefined;
  const target = usesTimelineTarget(p)
    ? resolveResourceTarget(resourceTargetCandidates(p, current.project), v.targetId, selectedIds ?? current.uiState.selectedIds)
    : undefined;
  if (usesTimelineTarget(p) && !target) throw new Error(L('请先选定一个可用的时间线片段。', 'Choose an eligible timeline clip before applying.'));
  const clipId = target?.id;
  // Current app and MCP use one native executor. Legacy mock clients can still use the direct methods.
  // Never retry through legacy methods after a real IPC error; that could duplicate an edit.
  if(typeof api.applyEditingResource==='function')return api.applyEditingResource(resourceApplyArguments(p,v,current.playhead,clipId),zh);
  if (getOpenDesignPreset(p.id)) return api.renderOpenDesignMotion(openDesignSettings(p,v),{start:current.playhead,replaceClipId:v.replaceClipId});
  const duration = Math.min(30, Math.max(.04, v.duration));
  const grid = REFERENCE_GRIDS.find(g => g.id === p.id)?.grid;
  if (grid) return api.placeReferenceGrid(normalizeReferenceGrid({ ...grid, background: v.primary, line: v.secondary, speed: v.speed }), duration, L(p.titleZh, p.titleEn));
  if (ZHOU_BACKDROPS.some(z => z.id === p.id) || p.id === 'chapter' || p.id === 'recording_focus') return api.applyZhouReference(zhouOptions(p, v));
  if (p.id === 'solid') {
    const draft = structuredClone(current.project);
    const bg = addTrack(draft, 'video');
    draft.videoTracks = [bg, ...draft.videoTracks.filter(t => t.id !== bg.id)];
    const solid = createSolidClip(draft, v.primary, current.playhead, duration, bg.id);
    return { snapshot: await api.mutateProject(draft, true), clipId: solid.id };
  }
  if (p.category === 'caption') {
    const isKeyword = p.id === 'keyword';
    const words = splitWords(v.title);
    if (isKeyword && (!words.length || !buildCaptionBlocks(current.project, current.transcripts ?? {}).some(b => b.words.length)))
      throw new Error(L('先给时间线上的口播片段生成并启用词级字幕，再套用重点字。', 'Enable word-timed captions on a timeline clip before applying keyword outlines.'));
    const next: Project = { ...current.project, captions: { ...(current.project.captions ?? defaultCaptionStyle()),
      preset: isKeyword ? 'referenceKeywordOutline' : p.id as CaptionPreset, hidden: false, size: Math.max(14, Math.min(160, v.size)),
      ...(isKeyword ? { highlight: true, emphasisWords: words } : {}) } };
    return { snapshot: await api.mutateProject(next, true) };
  }
  if (p.category === 'sound') return api.applyReferenceTool({ mode: 'sound', sound: p.id as ReferenceSound, gain: v.gain });
  if (p.category === 'transition') return api.applyReferenceTool({ mode: 'transition', transition: p.id as TransitionKind, duration, clipId });
  if (p.id === DATA_EXPLAINER_ID) {
    const next = appendDataExplainer(current.project,{...dataOptions(v),start:current.playhead},zh);
    return {snapshot:await api.mutateProject(next.project,true),clipId:next.firstClipId};
  }
  if (p.id === 'jack_split_bars' || p.id === 'jack_flow') {
    const next=appendJackTemplate(current.project,{kind:p.id==='jack_flow'?'flow':'split-bars',duration,start:current.playhead,title:v.title,leftLabel:v.subtitle,rightLabel:v.unit,thirdLabel:v.secondAssetId,leftValue:v.leftValue,rightValue:v.rightValue,presenterAssetId:assetId},zh);
    return {snapshot:await api.mutateProject(next.project,true),clipId:next.firstClipId};
  }
  if (p.id === PIKA_ID) {
    const next=appendPikaGallery(current.project,{mode:v.unit==='lighting'?'lighting':'camera',duration,start:current.playhead,title:v.title,keyword:v.subtitle,assetId});
    return {snapshot:await api.mutateProject(next.project,true),clipId:next.firstClipId};
  }
  if (p.id === 'comparison' || p.id === 'paragraph') {
    const isCompare = p.id === 'comparison';
    const next = appendSuperDouTemplate(current.project, {
      kind: p.id, title: v.title.trim() || (isCompare ? L('套用前后','Before / After') : L('讲解段落','Explanation')),
      duration, start: current.playhead, leftAssetId: assetId,
      rightAssetId: v.secondAssetId || undefined, leftLabel: isCompare ? L('原片','Original') : L('段落卡片','Paragraph card'),
      rightLabel: L('套用后','With effects'),
    }, zh);
    return { snapshot: await api.mutateProject(next.project, true), clipId: next.firstClipId };
  }
  if (p.category === 'pip') return api.applyReferenceTool({ mode: 'pip', shape: p.id as 'circle'|'rect', assetId, duration, x: v.x, y: v.y, size: v.size, border: v.primary });
  if (p.id === 'pointer') return api.applyReferencePointer(normalizeReferencePointer({ duration, label: v.title, value: v.subtitle, accent: v.primary }));
  if (p.category === 'motion') return api.applyReferenceTool({ mode: 'keyframe', motion: p.id as ReferenceToolInput['motion'], duration, clipId });
  if (p.category === 'graphic') return api.applyReferenceTitle(normalizeReferenceTitle({ variant: p.id as ReferenceTitleVariant,
    title: v.title, unit: v.unit, duration, face: v.primary, extrusion: v.secondary, foregroundId: assetId }));
  throw new Error(L('没有对应的资源套用方式。','No apply path for this resource.'));
}