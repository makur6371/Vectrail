import {useEffect,useMemo,useRef,useState} from 'react';
import {AudioLines,Search,X,Play,Layers,ChevronRight} from 'lucide-react';
import {useI18n} from '../i18n';
import {createResourceValues,listResourcePresets,resourceCategories,resourcePresets,visualIntents,type ResourceCatalogEntry,type ResourceCategory,type ResourcePreset} from './resourceCatalog';
import type {VisualIntentId} from '../../shared/visualIntentCatalog';
import type {ReferenceSound} from '../../shared/referenceTools';
import {ResourcePreview} from './ResourcePreview';
import {EDITING_TEMPLATES} from '../../shared/editingTemplates';
import {getOpenDesignPreset} from '../../shared/openDesignPresets';

export function ResourceGallery({onOpenApply,onAgent,agentReady}:{
 onOpenApply?:(preset:ResourcePreset)=>void; onAgent:(prompt:string)=>void;agentReady:boolean;
}){
 const {locale,L}=useI18n(),zh=locale==='zh';
 const [category,setCategory]=useState<ResourceCategory|'all'>('all'),[intent,setIntent]=useState<VisualIntentId|''>(''),[query,setQuery]=useState(''),[limit,setLimit]=useState(24);
 const [selection,setSelection]=useState<ResourceCatalogEntry|null>(null),[play,setPlay]=useState(false),[sound,setSound]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [rendered,setRendered]=useState('');const active=useRef(0);
 const cache=useRef(new Map<string,string>());
 const visible=useMemo(()=>listResourcePresets({category:category==='all'?undefined:category,query,intent:intent||undefined}),[category,query,intent]);
 const value=useMemo(()=>selection?createResourceValues(selection):undefined,[selection]);
 function reset(){active.current++;setPlay(false);setSound('');setError('');setBusy(false);setRendered('');}
 function choose(p:ResourceCatalogEntry|null){reset();setSelection(p);}
 useEffect(()=>()=>{active.current++;cache.current.clear();},[]);
 function filter(){setLimit(24);choose(null);}
 async function audition(){
   if(!selection||selection.category!=='sound')return;
   reset();const n=active.current;setBusy(true);
   try{const wav=await window.vectrail.previewReferenceSound(selection.id as ReferenceSound);if(n===active.current)setSound('data:audio/wav;base64,'+wav);}
   catch{if(n===active.current)setError(L('试听加载失败','Audio preview failed'));}
   finally{if(n===active.current)setBusy(false);}
 }
 async function renderMotion(){
   if(!selection||!value||!getOpenDesignPreset(selection.id))return;
   reset();const n=active.current, id=selection.id, saved=cache.current.get(id);
   if(saved){setRendered(saved);return;}
   setBusy(true);
   try {
    const result=await window.vectrail.previewOpenDesignMotion({presetId:id,title:value.title,subtitle:value.subtitle,accentColor:value.primary,duration:value.duration,themeId:value.themeId});
    if(n!==active.current)return;
    const data='data:image/jpeg;base64,'+result.base64;
    if(cache.current.size>=6)cache.current.delete(cache.current.keys().next().value!);
    cache.current.set(id,data);setRendered(data);
   }catch{if(n===active.current)setError(L('渲染预览失败。请检查本地依赖。','Rendering preview failed. Check local dependencies.'));}
   finally{if(n===active.current)setBusy(false);}
 }
 const pill=(on:boolean)=>({background:on?'var(--raised)':'transparent',border:'1px solid var(--stroke)',color:on?'var(--accent)':'var(--text-dim)'});
 return <section className="space-y-4" data-testid="resource-gallery">
  <header className="flex flex-wrap items-center justify-between gap-3">
   <div><h2 className="text-lg font-semibold">{L('剪辑素材库','Editing resources')} <span className="text-sm font-normal" style={{color:'var(--text-dim)'}}>{resourcePresets.length}</span></h2>
    <p className="text-xs mt-1" style={{color:'var(--text-dim)'}}>{L('按画面目的找素材，查看使用条件，选择后再应用。','Find by visual intent, inspect requirements, then explicitly apply.')}</p></div>
   <label className="flex gap-2 items-center rounded-lg px-3 py-2" style={{background:'var(--raised)',border:'1px solid var(--stroke)'}}><Search size={15}/><input aria-label={L('搜索素材','Search resources')} value={query} onChange={e=>{setQuery(e.target.value);filter();}} placeholder={L('搜名称、用途…','Name or purpose…')} className="bg-transparent outline-none text-xs w-44"/></label>
  </header>
  <div className="flex flex-wrap gap-2 items-center">
   <button type="button" className="px-3 py-1.5 rounded-md text-xs" style={pill(category==='all')} onClick={()=>{setCategory('all');filter();}}>{L('全部','All')}</button>
   {resourceCategories.map(([id,cn,en])=><button key={id} type="button" className="px-3 py-1.5 rounded-md text-xs" style={pill(category===id)} onClick={()=>{setCategory(id);filter();}}>{zh?cn:en}</button>)}
   <select aria-label={L('画面目的','Visual intent')} className="vt-input text-xs px-2 py-1.5 rounded-md max-w-full" value={intent} onChange={e=>{setIntent(e.target.value as VisualIntentId|'');filter();}}>
    <option value="">{L('所有画面目的','All visual intents')}</option>{visualIntents.map(i=><option key={i.id} value={i.id}>{zh?i.zh:i.en}</option>)}
   </select>
  </div>
  <div className={'grid gap-4 '+(selection?'grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(280px,340px)]':'grid-cols-1')}>
   <div className="min-w-0">
    <div className="text-xs mb-2" style={{color:'var(--text-dim)'}}>{visible.length} {L('项资源','resources')} · {L('卡面仅样式示意','Cards are illustrative samples')}</div>
    <div className="grid grid-cols-2 md:grid-cols-3 2xl:grid-cols-4 gap-3">
     {visible.slice(0,limit).map(p=><button type="button" key={p.id} aria-pressed={selection?.id===p.id} aria-label={zh?p.titleZh:p.titleEn} onClick={()=>choose(p)} className="rounded-xl overflow-hidden min-w-0 text-left" style={{background:'var(--raised)',border:'1px solid '+(selection?.id===p.id?'var(--accent)':'var(--stroke)')}}>
      <div className="aspect-video overflow-hidden flex items-center justify-center pointer-events-none" style={{background:'var(--field)'}}>
       {p.category==='sound'?<AudioLines size={28}/>:<ResourcePreview preset={p} zh={zh} compact hideMediaDemo/>}
      </div>
      <div className="px-2.5 py-2"><strong className="text-xs block truncate" title={zh?p.titleZh:p.titleEn}>{zh?p.titleZh:p.titleEn}</strong>
       <span className="text-[10px]" style={{color:'var(--text-dim)'}}>{L(resourceCategories.find(c=>c[0]===p.category)?.[1]??p.category,resourceCategories.find(c=>c[0]===p.category)?.[2]??p.category)} · {p.category==='sound'?L('可试听','Audio'):L('示意','Sample')}</span></div>
     </button>)}
    </div>
    {!visible.length&&<p className="py-8 text-center text-sm" style={{color:'var(--text-dim)'}}>{L('没有匹配的素材','No matching resources')}</p>}
    {visible.length>limit&&<button className="vt-btn w-full text-xs mt-3 py-2" onClick={()=>setLimit(n=>n+24)}>{L('显示更多','Show more')} · {visible.length-limit}</button>}
   </div>
   {selection&&<aside className="min-w-0 rounded-xl p-4 space-y-3 xl:sticky xl:top-0 self-start order-first xl:order-none" data-testid="resource-gallery-detail" style={{background:'var(--raised)',border:'1px solid var(--stroke)'}}>
    <header className="flex items-start justify-between gap-2"><div className="min-w-0"><h3 className="font-semibold text-sm">{zh?selection.titleZh:selection.titleEn}</h3><p className="text-[10px] break-all" style={{color:'var(--text-dim)'}}>{selection.id}</p></div><button type="button" className="vt-btn p-1.5" aria-label={L('关闭详情','Close details')} onClick={()=>choose(null)}><X size={16}/></button></header>
    {selection.category==='sound'?<button type="button" className="vt-btn py-2 px-3 flex gap-2 items-center text-xs" disabled={busy} onClick={audition}><Play size={14}/>{L('手动试听','Audition')}</button>:
      <div className="space-y-2"><div className="rounded-lg overflow-hidden">
       {rendered?<img alt={L('真实渲染帧','Rendered frames')} src={rendered} className="w-full"/>:<ResourcePreview key={selection.id} preset={selection} zh={zh} compact={!play} hideMediaDemo/>}
      </div><p className="text-[10px]" style={{color:'var(--text-dim)'}}>{rendered?L('实际渲染的预览帧','Actual rendered frames'):L('样式示例 · 并非工程成片','Illustrative sample · not project output')}</p>
      {getOpenDesignPreset(selection.id)?<button className="vt-btn px-2 py-1.5 text-xs" disabled={busy} onClick={renderMotion}>{L('按需渲染预览','Render preview on demand')}</button>:<button className="vt-btn px-2 py-1.5 text-xs" onClick={()=>setPlay(v=>!v)}>{play?L('暂停样式示意','Pause sample'):L('播放样式示意','Play sample')}</button>}</div>}
    {busy&&<p role="status" className="text-xs">{L('加载预览…','Loading preview…')}</p>}
    {sound&&<audio controls src={sound} autoPlay className="w-full" aria-label={L('音效试听','Sound audition')}/>}
    {error&&<p role="alert" className="text-xs">{error}</p>}
    <div className="space-y-1 text-xs"><h4 className="font-semibold">{L('适用用途','Use cases')}</h4>{selection.useCases.slice(0,4).map(x=><p key={x} style={{color:'var(--text-dim)'}}>{x}</p>)}</div>
    {!!selection.requires.length&&<div className="text-xs space-y-1"><h4 className="font-semibold">{L('使用条件','Requirements')}</h4>{selection.requires.map(x=><p key={x} style={{color:'var(--text-dim)'}}>{x}</p>)}</div>}
    <p className="text-[10px]" style={{color:'var(--text-dim)'}}>{L('参数须按真实内容填写，示例数字不是作品证据。','Use verified inputs; illustrative numbers are not evidence.')}</p>
    <div className="flex flex-wrap gap-2">
     {onOpenApply&&<button className="vt-btn px-3 py-2 text-xs font-medium flex gap-1 items-center" onClick={()=>onOpenApply(selection)}><Layers size={14}/>{L('选择参数并应用到工程','Configure and apply to project')}<ChevronRight size={12}/></button>}
     <button className="vt-btn px-3 py-2 text-xs font-medium" disabled={!agentReady} onClick={()=>onAgent(zh?`根据当前作品实际内容评估素材「${selection.titleZh}」(${selection.id})是否适用；先核对资产、参数和实际证据，不使用示例数字。如适用再应用。`:`Evaluate whether resource ${selection.id} suits actual project content; validate inputs and evidence before applying, do not use sample data.`)}>{L('交给 Agent','Give to Agent')}</button>
    </div>
   </aside>}
  </div>
  {!query&&!intent&&category==='all'&&!selection&&<details className="rounded-lg p-3" style={{border:'1px solid var(--stroke)'}}><summary className="cursor-pointer text-sm">{L('完整创作模板','Complete editing workflows')}</summary><div className="grid sm:grid-cols-2 gap-2 mt-3">{EDITING_TEMPLATES.map(t=><button type="button" className="vt-btn text-left p-2 text-xs" key={t.id} disabled={!agentReady} onClick={()=>onAgent(zh?t.promptZh:t.prompt)}><strong>{zh?t.nameZh:t.name}</strong><p className="mt-1" style={{color:'var(--text-dim)'}}>{zh?t.descriptionZh:t.description}</p></button>)}</div></details>}
 </section>;
}
