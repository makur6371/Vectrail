import { useEffect, useState } from 'react';
import type { EditorSnapshot } from '../../main/state';
import type { Project } from '../../shared/types';
import { normalizeZhouReference, ZHOU_BACKDROPS, zhouChapterLabels, type ZhouReferenceKind } from '../../shared/referenceZhou';

export function ReferenceZhouPanel({ project, zh, onSnapshotApplied, onNotify }: {
  project:Project; zh:boolean;
  onSnapshotApplied?:(snap:EditorSnapshot,clipId?:string)=>void;
  onNotify?:(msg:string,tone?:'info'|'error')=>void;
}) {
  const [opts,setOpts] = useState(() => normalizeZhouReference());
  const [preview,setPreview] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const backdrop = ZHOU_BACKDROPS.some((card) => card.id === opts.kind);
  const selected = project.assets.find((a)=>a.id===opts.assetId);
  const choose = (kind:ZhouReferenceKind) => {
    setError('');
    setPreview('');
    setOpts(normalizeZhouReference({kind, ...(kind === 'recording_focus' ? {startOffset:.65,labels:'展开操作重点'} : {})}));
  };
  useEffect(() => {
    if(!backdrop || selected) return;
    let current = true;
    const timer = window.setTimeout(() => {
      window.vectrail.previewZhouBackdrop(opts).then((value) => {
        if(current) setPreview('data:image/png;base64,'+value);
      }).catch((e) => { if(current) setError(String(e)); });
    },70);
    return () => { current = false; window.clearTimeout(timer); };
  },[opts,backdrop,selected,project.width,project.height]);
  const assetHref = selected ? 'vectrail-media://local?path=' + encodeURIComponent(selected.playablePath || selected.path) : '';
  const apply = async () => {
    setBusy(true);setError('');
    try {
      const r=await window.vectrail.applyZhouReference(opts);
      onSnapshotApplied?.(r.snapshot,r.clipId);
      onNotify?.(zh ? (backdrop ? '背景已添加到播放头处的独立底轨。' : '效果已添加到播放头，原素材轨未改。')
        : 'Added at playhead without replacing existing clips.');
    } catch(e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const chapterLabels = zhouChapterLabels(opts.labels);
  const media = selected ? (selected.kind==='image'
    ? <img alt={selected.name} src={assetHref} className="h-full w-full object-contain" />
    : <video aria-label={selected.name} src={assetHref} muted playsInline preload="metadata" className="h-full w-full object-contain" />) : null;
  const numberInput = (title:string,value:number,min:number,max:number,step:number,onChange:(n:number)=>void) =>
    <label className="block min-w-0 text-xs">{title}
      <input type="number" className="vt-input w-full" value={Number.isFinite(value)?value:''} min={min} max={max} step={step}
        onChange={(e)=>onChange(e.currentTarget.valueAsNumber)} />
    </label>;
  return <div className="space-y-2 p-2">
    <div className="grid grid-cols-3 gap-1">
      {[...ZHOU_BACKDROPS,
        {id:'chapter',zh:'章节索引',en:'Chapters'},
        {id:'recording_focus',zh:'录屏聚焦',en:'Recording focus'},
      ].map((card)=><button key={card.id}
        aria-pressed={opts.kind===card.id} type="button" className="vt-btn p-1 text-[11px]"
        onClick={()=>choose(card.id as ZhouReferenceKind)}>{zh?card.zh:card.en}</button>)}
    </div>
    <div className="mx-auto relative overflow-hidden rounded bg-neutral-900" style={{aspectRatio:String(project.width/project.height),maxHeight:190}}>
      {backdrop ? (media ?? (preview ? <img src={preview} alt={zh?'背景效果':'Background effect'} className="absolute inset-0 h-full w-full object-contain" /> : null))
        : opts.kind==='chapter' ? <>
          <div className="absolute left-[5%] right-[5%] top-[5%] flex gap-1">{chapterLabels.map((_name,i)=><span key={i}
            style={{background:i===0?opts.a:opts.b}} className="h-[4px] flex-1 rounded" />)}</div>
          <div className="absolute left-[6%] right-[6%] top-[45%] flex justify-between gap-1">{chapterLabels.map((_name,i)=><span key={i}
            className="flex-1 rounded py-0.5 text-center text-[9px]" style={{background:i===0?opts.a:'#efcee1',color:'#382338'}}>{i+1}</span>)}</div>
          <span className="absolute left-[5%] top-[14%] rounded px-1 text-[10px] text-white" style={{background:opts.a}}>{chapterLabels[0]??''}</span>
        </> : <>
          <div className="absolute left-[8%] right-[8%] top-[9%] bottom-[16%] overflow-hidden rounded border-2" style={{borderColor:opts.a}}>
            {media ?? <div className="m-[12%] text-center text-[10px] text-white/80">{zh?'导入录屏后可套用':'Import a recording to apply'}</div>}
          </div>
          <span className="absolute left-[35%] right-[35%] bottom-[9%] rounded text-center text-[9px] text-white" style={{background:opts.a}}>{opts.labels.split(/[|｜]/)[0]}</span>
        </>}
    </div>
    <div className="grid grid-cols-2 gap-1">
      <label className="text-xs">{zh?'主色':'Main color'}<input type="color" value={opts.a} onChange={(e)=>setOpts({...opts,a:e.currentTarget.value})} /></label>
      {opts.kind!=='recording_focus'&&<label className="text-xs">{zh?'辅色':'Second color'}<input type="color" value={opts.b} onChange={(e)=>setOpts({...opts,b:e.currentTarget.value})} /></label>}
      {numberInput(zh?'总时长（秒）':'Duration (s)',opts.duration,1,120,.1,(duration)=>setOpts({...opts,duration}))}
      {(opts.kind==='recording_focus'||(backdrop&&opts.kind!=='warm_room')) && numberInput(zh?(backdrop?'纹样密度':'聚焦程度'):'Scale',opts.scale,
        opts.kind==='recording_focus'?1:.35,opts.kind==='recording_focus'?1.32:2,.05,(scale)=>setOpts({...opts,scale}))}
      {opts.kind==='recording_focus'&&<>
        {numberInput(zh?'聚焦点 X':'Focus X',opts.focusX,0,1,.01,(focusX)=>setOpts({...opts,focusX}))}
        {numberInput(zh?'聚焦点 Y':'Focus Y',opts.focusY,0,1,.01,(focusY)=>setOpts({...opts,focusY}))}
        {numberInput(zh?'开始聚焦（秒）':'Focus delay (s)',opts.startOffset,0,15,.05,(startOffset)=>setOpts({...opts,startOffset}))}
        {numberInput(zh?'素材起点（秒）':'Source offset (s)',opts.sourceOffset,0,14400,.1,(sourceOffset)=>setOpts({...opts,sourceOffset}))}
      </>}
    </div>
    {opts.kind==='comic_radial'&&<div className="grid grid-cols-3 gap-1">
      {[['#ffe462','#f875ad',zh?'黄粉':'Yellow'],['#f77db9','#fdd9ea',zh?'亮粉':'Pink'],['#ad3f7b','#f495ca',zh?'深粉':'Deep pink']].map(([a,b,n])=>
        <button key={a} type="button" className="vt-btn p-1 text-xs" onClick={()=>setOpts({...opts,a,b})}>{n}</button>)}
    </div>}
    {!backdrop&&<label className="block text-xs">{zh?(opts.kind==='chapter'?'章名（2–8章，以｜分开）':'聚焦标签'):(opts.kind==='chapter'?'Chapter labels (2–8, separated by |)':'Focus tag')}
      <input className="vt-input w-full" value={opts.labels} onChange={(e)=>setOpts({...opts,labels:e.currentTarget.value})} />
    </label>}
    {(opts.kind==='warm_room'||opts.kind==='recording_focus') && <label className="block text-xs">
      {zh?(opts.kind==='warm_room'?'替换成你的真实房间背景（可选）':'选择已导入的录屏'):'Select imported media'}
      <select className="vt-input w-full" value={opts.assetId??''} onChange={(e)=>setOpts({...opts,assetId:e.currentTarget.value||undefined})}>
        <option value="">{zh?(opts.kind==='warm_room'?'用原创房间插画':'请选择录屏'):'Choose media'}</option>
        {project.assets.filter((m)=>m.kind!=='audio').map((m)=><option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
    </label>}
    <button className="vt-btn w-full p-1 text-xs" type="button" disabled={busy||(opts.kind==='recording_focus'&&!selected)} onClick={()=>void apply()}>
      {busy?(zh?'正在应用…':'Applying…'):(zh?'添加到播放头':'Add at playhead')}
    </button>
    {error&&<p role="alert" className="text-xs text-red-400">{error}</p>}
  </div>;
}

