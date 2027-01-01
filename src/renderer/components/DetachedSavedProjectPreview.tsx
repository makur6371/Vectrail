import {useEffect,useRef,useState} from 'react';
import type {RecentProjectCard} from '../../shared/agentTypes';
import type {DetachedProjectView} from '../../shared/detachedProjectView';
import {projectDuration} from '../../shared/project';
import {ViewerScreen} from './ViewerScreen';
import {useI18n} from '../i18n';
/** Uses existing ViewerScreen/PreviewCompositor, separate local playhead.
 * Does not open/mutate the editor, restore sessions, or start other agents. */
export function DetachedSavedProjectPreview({homeId,cards}:{homeId:string;cards:RecentProjectCard[]}){
 const {L}=useI18n(),[selection,setSelection]=useState(''),[view,setView]=useState<DetachedProjectView>(),[time,setTime]=useState(0),[playing,setPlaying]=useState(false),[loop,setLoop]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const current=useRef<DetachedProjectView>(),alive=useRef(true);
 const items=cards.filter(c=>c.exists&&c.workspaceId&&c.revision);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;const old=current.current;if(old)void window.vectrail.workbenchCloseSavedView(homeId,old.viewId).catch(()=>{});};},[homeId]);
 const close=()=>{const old=current.current;current.current=undefined;setPlaying(false);setView(undefined);setTime(0);if(old)void window.vectrail.workbenchCloseSavedView(homeId,old.viewId).catch(()=>{});};
 const open=async()=>{if(busy)return;const matches=items.filter(c=>c.workspaceId===selection);if(matches.length!==1)return;
  const card=matches[0];setBusy(true);setPlaying(false);setError('');
  try{const next=await window.vectrail.workbenchOpenSavedView({homeId,workspaceId:card.workspaceId!,revision:card.revision!});
   if(!alive.current){void window.vectrail.workbenchCloseSavedView(homeId,next.viewId);return;}
   current.current=next;setView(next);setTime(0);
  }catch{setError(L('无法打开该保存版本，请刷新项目列表。','Cannot open that saved revision; refresh projects.'));}
  finally{if(alive.current)setBusy(false);}
 };
 const duration=view?projectDuration(view.project):0;
 useEffect(()=>{if(!playing||!view)return;let raf=0,last=performance.now();
  const tick=(now:number)=>{const delta=Math.min(.15,(now-last)/1000);last=now;setTime(prev=>loop&&duration>0?(prev+delta)%duration:Math.min(duration,prev+delta));raf=requestAnimationFrame(tick);};
  raf=requestAnimationFrame(tick);return()=>cancelAnimationFrame(raf);
 },[playing,view,duration,loop]);
 useEffect(()=>{if(time>=duration&&!loop)setPlaying(false);},[time,duration,loop]);
 return <section className="rounded-lg p-2 space-y-2" data-testid="detached-saved-project-preview">
  <strong>{L('查看其他项目 · 保存快照','Inspect another project · saved snapshot')}</strong>
  <div className="flex gap-2"><select aria-label={L('选择保存工程','Choose saved project')} className="min-w-0 flex-1" value={selection} onChange={e=>setSelection(e.target.value)}><option value="">{L('选择项目','Choose project')}</option>{items.map(c=><option key={c.filePath} value={c.workspaceId}>{c.title}</option>)}</select><button type="button" disabled={!selection||busy} onClick={()=>void open()}>{L('查看','View')}</button></div>
  {error&&<p role="alert">{error}</p>}
  {view&&<div role="dialog" aria-modal="true" onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();close();}}} aria-label={L('只读保存工程预览','Read-only saved project preview')} className="fixed inset-0 z-50 flex items-center justify-center p-6" style={{background:'#0009'}}>
   <div className="w-full max-w-5xl h-[80vh] flex flex-col rounded-2xl overflow-hidden p-3" style={{background:'var(--panel)'}}>
    <header className="flex justify-between items-center gap-4 pb-2"><div><strong>{view.title}</strong><p className="text-xs">{L('保存版本，只读静音预览；不切换或停止当前剪辑。','Saved revision, read-only muted preview; current edit is not switched or stopped.')}</p></div><button type="button" onClick={close}>{L('返回小 V','Return to Little V')}</button></header>
    <div className="flex-1 min-h-0"><ViewerScreen key={view.viewId} readOnly project={view.project} playhead={time} playing={playing} loop={loop} meter={{left:0,right:0}} transcripts={{}} onTogglePlay={()=>{if(time>=duration)setTime(0);setPlaying(v=>!v);}} onSeek={t=>setTime(Math.max(0,Math.min(duration,t)))} onStep={frames=>setTime(t=>Math.max(0,Math.min(duration,t+frames/view.project.fps)))} onToggleLoop={()=>setLoop(v=>!v)} onImport={()=>{}}/></div>
    <footer className="text-xs py-2">{view.director.linked?L('保留原导演关联；当前仅查看，不启动新导演回合。','Original director link retained; viewing only, no new director turn.'):L('该项目尚无小 V 关联导演；未新建会话。','No linked director; no conversation created.')}{view.missingAssetIds.length>0&&' · '+L('不可预览素材：','Unavailable media: ')+view.missingAssetIds.length}</footer>
   </div>
  </div>}
 </section>;
}
