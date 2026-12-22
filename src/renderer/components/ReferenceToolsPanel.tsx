import { useEffect, useState } from 'react';
import type { EditorSnapshot } from '../../main/state';
import type { Project } from '../../shared/types';
import { clipName } from '../../shared/project';
import { RESOURCE_SOUNDS, RESOURCE_TRANSITIONS, type ReferenceToolInput, type ReferenceToolMode } from '../../shared/referenceTools';

const MODES = [
  { id:'transition',zh:'转场',en:'Transition' },
  { id:'pip',zh:'画中画',en:'Picture in picture' },
  { id:'keyframe',zh:'关键帧',en:'Keyframes' },
  { id:'sound',zh:'音效',en:'Sounds' },
] as const;
const TRANSITION_ZH: Record<string,string> = {dissolve:'溶解',dipToBlack:'黑场',wipe:'擦除',slideLeft:'左推',slideUp:'上推',zoomIn:'推进',whipPan:'甩镜',flashWhite:'闪白',circleIris:'圆形揭幕',zoomOut:'拉远'};
const SOUND_ZH: Record<string,string> = {whoosh:'掠过',flashback:'回闪',ding:'提示',pop:'弹出',click:'点击',typing:'打字',impact:'重击',radio:'电波'};

export function ReferenceToolsPanel({project,zh,onSnapshotApplied,onNotify}:{
  project:Project;zh:boolean;
  onSnapshotApplied?:(snapshot:EditorSnapshot,clipId?:string)=>void;
  onNotify?:(message:string,tone?:'info'|'error')=>void;
}){
  const [mode,setMode]=useState<ReferenceToolMode>('transition');
  const [params,setParams]=useState<ReferenceToolInput>({mode:'transition',transition:'dissolve',shape:'circle',motion:'fade_up',sound:'click'});
  const [audioSrc,setAudioSrc]=useState('');
  const [preview,setPreview]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const patch=(change:Partial<ReferenceToolInput>)=>setParams((p)=>({...p,...change}));
  const switchMode=(next:ReferenceToolMode)=>{
    setError('');
    setMode(next);
    setPreview((n)=>n+1);
    patch({mode:next,duration:next==='transition'?.22:next==='keyframe'?.30:next==='pip'?4:undefined});
  };
  const clips=project.clips.filter(c=>c.kind==='video'||c.kind==='image'||(mode==='transition'&&c.kind==='solid'));
  const sources=project.assets.filter(a=>a.kind!=='audio');
  const asset=sources.find(a=>a.id===params.assetId);
  const href=asset?'vectrail-media://local?path='+encodeURIComponent(asset.playablePath||asset.path):'';
  useEffect(()=>{
    if(mode!=='sound')return;
    let live=true;
    setAudioSrc('');
    window.vectrail.previewReferenceSound(params.sound??'click').then((wav)=>{
      if(live)setAudioSrc('data:audio/wav;base64,'+wav);
    }).catch((e)=>{if(live)setError(String(e));});
    return()=>{live=false;};
  },[mode,params.sound]);
  const act=async()=>{
    setBusy(true);setError('');
    try{
      const live=await window.vectrail.getSnapshot();
      const clipId=params.clipId||live.uiState.selectedIds[0];
      const r=await window.vectrail.applyReferenceTool({...params,mode,clipId});
      onSnapshotApplied?.(r.snapshot,r.clipId);
      onNotify?.(zh?'已应用到剪辑。':'Applied to edit.');
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  };
  const number=(title:string,value:number,min:number,max:number,step:number,update:(n:number)=>void)=>
    <label className="block text-xs">{title}<input className="vt-input w-full" type="number" value={value} min={min} max={max} step={step}
      onChange={(e)=>{if(Number.isFinite(e.currentTarget.valueAsNumber))update(e.currentTarget.valueAsNumber);}} /></label>;
  return <div className="space-y-2 p-2">
    <div className="grid grid-cols-4 gap-1">{MODES.map((item)=><button type="button" className="vt-btn p-1 text-xs" key={item.id}
      aria-pressed={mode===item.id} onClick={()=>switchMode(item.id)}>{zh?item.zh:item.en}</button>)}</div>
    <style>{`
      @keyframes ref-demo-dissolve {from{opacity:0}to{opacity:1}}
      @keyframes ref-demo-fade-up {from{opacity:0;transform:translateY(22%)} to{opacity:1;transform:translateY(0)}}
      @keyframes ref-demo-slide {from{transform:translateX(-100%)}to{transform:translateX(0)}}
      @keyframes ref-demo-slide-up {from{transform:translateY(100%)}to{transform:translateY(0)}}
      @keyframes ref-demo-wipe {from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0)}}
      @keyframes ref-demo-iris {from{clip-path:circle(0%)}to{clip-path:circle(73%)}}
      @keyframes ref-demo-flash {0%{opacity:0}50%{opacity:1;filter:brightness(3)}100%{opacity:1;filter:brightness(1)}}
      @keyframes ref-demo-dip {0%{opacity:0}45%{opacity:1;filter:brightness(0)}100%{filter:brightness(1)}}
      @keyframes ref-demo-zoom-in {from{opacity:0;transform:scale(.70)}to{opacity:1;transform:scale(1)}}
      @keyframes ref-demo-zoom-out {from{opacity:0;transform:scale(1.33)}to{opacity:1;transform:scale(1)}}
    `}</style>
    {(mode==='transition'||mode==='keyframe')&&<div className="relative overflow-hidden rounded bg-slate-800" style={{height:90}}>
      <span className="absolute inset-0 grid place-items-center text-white text-sm">{mode==='transition'?(zh?'前一镜':'A'):''}</span>
      <span key={preview} className="absolute inset-0 grid place-items-center text-sm text-white bg-emerald-800"
        style={{animation:`${mode==='keyframe'?(params.motion==='slide_in'?'ref-demo-slide':params.motion==='fade_in'?'ref-demo-dissolve':'ref-demo-fade-up'):({
          wipe:'ref-demo-wipe',slideLeft:'ref-demo-slide',slideUp:'ref-demo-slide-up',whipPan:'ref-demo-slide',circleIris:'ref-demo-iris',flashWhite:'ref-demo-flash',
          dipToBlack:'ref-demo-dip',zoomIn:'ref-demo-zoom-in',zoomOut:'ref-demo-zoom-out',dissolve:'ref-demo-dissolve',
        })[params.transition??'dissolve']} ${params.duration??.30}s ease-out both`}}>
         {mode==='transition'?(zh?'后一镜':'B'):(zh?'片段进场':'Layer entrance')}
      </span>
    </div>}
    {mode==='pip'&&<div className="relative mx-auto w-full overflow-hidden rounded bg-slate-900" style={{height:110}}>
      <div className="absolute overflow-hidden bg-slate-600 text-white text-xs grid place-items-center"
        style={{left:(params.x??.85)*100+'%',top:(params.y??.38)*100+'%',width:(params.size??.23)*100+'%',aspectRatio:params.shape==='rect'?'16/9':'1',
          transform:'translate(-50%, -50%)',borderRadius:params.shape==='rect'?4:'50%',border:'2px solid '+(params.border??'#fff')}}>
        {asset?.kind==='image'?<img alt={asset.name} src={href} className="object-cover h-full w-full" />:
          asset?.kind==='video'?<video aria-label={asset.name} src={href} preload="metadata" muted className="object-cover h-full w-full" />:(zh?'人物':'Host')}
      </div>
    </div>}
    {(mode==='transition'||mode==='keyframe')&&<label className="block text-xs">{zh?'作用片段':'Target clip'}
      <select className="vt-input w-full" value={params.clipId??''} onChange={(e)=>patch({clipId:e.currentTarget.value||undefined})}>
        <option value="">{zh?'用时间线选中的片段':'Use selected timeline clip'}</option>
        {clips.map(c=><option key={c.id} value={c.id}>{c.start.toFixed(2)}s · {clipName(project,c)}</option>)}
      </select>
    </label>}
    {mode==='transition'&&<>
      <select aria-label={zh?'转场':'Transition'} className="vt-input w-full" value={params.transition} onChange={(e)=>{
        patch({transition:e.currentTarget.value as ReferenceToolInput['transition']});setPreview(preview+1);
      }}>
        {RESOURCE_TRANSITIONS.map((n)=><option key={n} value={n}>{zh?TRANSITION_ZH[n]:n}</option>)}
      </select>
      <p className="text-[10px]">{zh?'默认 0.22 秒溶解；选同轨相邻两段中的后一段。':'Default: .22s dissolve; select the incoming adjacent clip.'}</p>
    </>}
    {mode==='keyframe'&&<select aria-label={zh?'入场动作':'Entrance'} className="vt-input w-full" value={params.motion} onChange={(e)=>{
      patch({motion:e.currentTarget.value as ReferenceToolInput['motion']});setPreview(preview+1);
    }}>
      <option value="fade_up">{zh?'淡入上浮':'Fade + rise'}</option>
      <option value="fade_in">{zh?'原位淡入':'Fade in place'}</option>
      <option value="slide_in">{zh?'侧滑淡入':'Slide + fade'}</option>
    </select>}
    {mode==='pip'&&<>
      <select aria-label={zh?'素材':'Media'} className="vt-input w-full" value={params.assetId??''} onChange={(e)=>patch({assetId:e.currentTarget.value||undefined})}>
        <option value="">{zh?'选择已导入素材':'Choose imported asset'}</option>
        {sources.map(a=><option value={a.id} key={a.id}>{a.name}</option>)}
      </select>
      <select aria-label={zh?'形状':'Shape'} className="vt-input w-full" value={params.shape} onChange={(e)=>patch({shape:e.currentTarget.value as ReferenceToolInput['shape']})}>
        <option value="circle">{zh?'圆窗':'Circle'}</option><option value="rect">{zh?'矩形':'Rectangle'}</option>
      </select>
      <div className="grid grid-cols-2 gap-1">
        {number('X',params.x??.85,.05,.95,.01,(x)=>patch({x}))}{number('Y',params.y??.38,.05,.95,.01,(y)=>patch({y}))}
        {number(zh?'大小':'Size',params.size??.23,.05,.65,.01,(size)=>patch({size}))}
        <label className="text-xs">{zh?'描边':'Border'} <input type="color" value={params.border??'#ffffff'} onChange={(e)=>patch({border:e.currentTarget.value})} /></label>
      </div>
    </>}
    {mode==='sound'?<>
      <select aria-label={zh?'音效':'Sound'} className="vt-input w-full" value={params.sound} onChange={(e)=>patch({sound:e.currentTarget.value as ReferenceToolInput['sound']})}>
        {RESOURCE_SOUNDS.map(n=><option key={n} value={n}>{zh?SOUND_ZH[n]:n}</option>)}
      </select>
      {audioSrc&&<audio className="w-full" src={audioSrc} controls preload="none" />}
      {number(zh?'电平（dB）':'Gain (dB)',params.gain??-12,-36,3,1,(gain)=>patch({gain}))}
    </>:number(zh?'时长（秒）':'Duration (s)',params.duration??(mode==='transition'?.22:.3),.04,mode==='pip'?60:2,.01,(duration)=>patch({duration}))}
    {(mode==='transition'||mode==='keyframe')&&<button className="vt-btn px-2 py-1 text-xs" type="button" onClick={()=>setPreview(preview+1)}>{zh?'重播示意':'Replay preview'}</button>}
    <button className="vt-btn w-full p-1 text-xs" type="button" disabled={busy||(mode==='pip'&&!params.assetId)} onClick={()=>void act()}>
      {busy?(zh?'正在应用…':'Applying…'):(zh?'应用到时间线':'Apply to timeline')}
    </button>
    {error&&<p role="alert" className="text-xs text-red-400">{error}</p>}
  </div>;
}

