import {useEffect,useMemo,useState} from 'react';
import type {Project} from '../../shared/types';
import {specialistRoleVisual,type SpecialistMark} from './SpecialistCollaboration';
import {useI18n} from '../i18n';

type Connection={mark:SpecialistMark,x1:number,y1:number,x2:number,y2:number,path:string};
export function matchReceipt(mark:SpecialistMark,project:Project){
 const c=project.clips.find(x=>x.id===mark.change.clipId);
 if(!c||mark.change.kind==='removed'||c.trackID!==mark.change.trackId||Math.abs(c.start-mark.change.start)>0.025||Math.abs(c.start+c.duration-mark.change.end)>0.025)return undefined;
 return c;
}
function visible(rect:DOMRect,clip:DOMRect){return rect.width>0&&rect.height>0&&rect.right>Math.max(0,clip.left)&&rect.left<Math.min(innerWidth,clip.right)&&rect.bottom>Math.max(0,clip.top)&&rect.top<Math.min(innerHeight,clip.bottom);}
export function SpecialistTimelineOverlay({marks,scope,project,enabled}:{marks:SpecialistMark[],scope:'draft'|'live',project:Project,enabled:boolean}){
 const {L}=useI18n();
 const eligible=useMemo(()=>{
  const byRole=new Map<string,SpecialistMark>();
  marks.filter(m=>m.workspaceId===project.workspace?.id&&scope===m.scope&&matchReceipt(m,project)).forEach(m=>byRole.set(m.role,m));
  return [...byRole.values()].slice(-3);
 },[marks,project,scope]);
 const key=eligible.map(x=>x.key).join('|');
 const [connections,setConnections]=useState<Connection[]>([]);
 useEffect(()=>{
   if(!enabled||!key){setConnections([]);return;}
   let active=true,raf=0;
   const root=document.querySelector('[data-testid="agent-workspace"]');
   const viewport=root?.querySelector<HTMLElement>('[data-magic-anchor="timeline-canvas"]');
   if(!root||!viewport){setConnections([]);return;}
   const recompute=()=>{
     raf=0;if(!active)return;
     if(root.getAttribute('data-view-mode')==='watch'||root.querySelector('[data-testid="agent-timeline-dock"]')?.getAttribute('data-open')==='false'){setConnections([]);return;}
     const bounds=viewport.getBoundingClientRect();const next:Connection[]=[];
     for(const m of eligible){
       const anchor=root.querySelector<HTMLElement>('[data-specialist-role-anchor="'+m.role+'"]');
       const clip=viewport.querySelector<HTMLElement>('[data-clip-id="'+CSS.escape(m.change.clipId)+'"]');
       if(!anchor||!clip||!matchReceipt(m,project)||anchor.closest('[aria-hidden="true"]'))continue;
       const a=anchor.getBoundingClientRect(),b=clip.getBoundingClientRect();
       const card=anchor.closest<HTMLElement>('[data-testid="specialist-transcript"]')??anchor.closest<HTMLElement>('[data-testid="specialist-collaboration"]');
       if(!card||!visible(a,card.getBoundingClientRect())||!visible(b,bounds))continue;
       const x1=a.left+a.width/2,y1=a.top+a.height/2;
       const x2=Math.min(bounds.right-5,Math.max(bounds.left+5,(b.left+b.right)/2));
       const y2=Math.min(bounds.bottom-5,Math.max(bounds.top+5,(b.top+b.bottom)/2));
       const dx=x2-x1,dy=y2-y1;
       const d='M '+x1+' '+y1+' C '+(x1+dx*.38)+' '+(y1+dy*.12)+' '+(x2-dx*.22)+' '+(y2-dy*.36)+' '+x2+' '+y2;
       next.push({mark:m,x1,y1,x2,y2,path:d});
     }
     setConnections(prev=>JSON.stringify(prev)===JSON.stringify(next)?prev:next);
   };
   const schedule=()=>{if(active&&!raf)raf=requestAnimationFrame(recompute);};
   const observer=new ResizeObserver(schedule);observer.observe(root);observer.observe(viewport);
   for(const m of eligible){
    const anchor=root.querySelector<HTMLElement>('[data-specialist-role-anchor="'+m.role+'"]');
    const clip=viewport.querySelector<HTMLElement>('[data-clip-id="'+CSS.escape(m.change.clipId)+'"]');
    if(anchor)observer.observe(anchor);if(clip)observer.observe(clip);
   }
   window.addEventListener('scroll',schedule,true);window.addEventListener('resize',schedule);
   // Existing React zoom / geometry changes re-render the overlay; only
   // inspect relevant rendered DOM during this short receipt display window.
   const counter=new MutationObserver(schedule);
   counter.observe(viewport,{attributes:true,attributeFilter:['data-magic-zoom'],subtree:false});
   const end=()=>{if(!active)return;active=false;if(raf)cancelAnimationFrame(raf);observer.disconnect();counter.disconnect();window.removeEventListener('scroll',schedule,true);window.removeEventListener('resize',schedule);setConnections([]);};
   const cancelOnPointer=()=>end();root.addEventListener('pointerdown',cancelOnPointer,{capture:true,once:true});
   schedule();const timer=window.setTimeout(end,2000);
   return()=>{window.clearTimeout(timer);root.removeEventListener('pointerdown',cancelOnPointer,true);if(active){active=false;if(raf)cancelAnimationFrame(raf);observer.disconnect();counter.disconnect();window.removeEventListener('scroll',schedule,true);window.removeEventListener('resize',schedule);}};
 // key governs actual new receipt; project layout changes are measured by DOM observers
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[enabled,key,scope]);
 if(!enabled||!connections.length)return null;
 const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
 return <svg data-testid="specialist-timeline-overlay" aria-hidden="true" width="100%" height="100%" className="fixed inset-0 pointer-events-none" style={{zIndex:35,overflow:'hidden'}}>
   {connections.map(c=>{const v=specialistRoleVisual[c.mark.role],color=v.color,tag=(scope==='draft'?L('草稿','Draft'):L('已提交','Committed'))+' · '+L(v.zh,v.en),w=scope==='draft'?86:105;return <g key={c.mark.key} data-specialist-receipt={c.mark.change.clipId} data-specialist-track={c.mark.change.trackId} data-specialist-scope={scope} data-specialist-time={c.mark.change.start}>
       <path d={c.path} fill="none" stroke={color} strokeWidth="5" opacity=".11"/>
       <path d={c.path} fill="none" stroke={color} strokeWidth="1.6" opacity=".82" strokeDasharray={scope==='draft'?'5 4':undefined}/>
       <circle cx={c.x2} cy={c.y2} r="5" stroke={color} strokeWidth="1.4" fill="none"/>
       {!reduced&&<circle r="3" fill={color}><animateMotion dur=".22s" path={c.path} repeatCount="1" fill="freeze" /></circle>}
       <rect x={Math.max(2,Math.min(innerWidth-w-2,c.x2-w/2))} y={Math.max(12,c.y2-24)} rx="5" width={w} height="16" fill={color} opacity=".95"/>
       <text x={Math.max(w/2+2,Math.min(innerWidth-w/2-2,c.x2))} y={Math.max(12,c.y2-24)+11.5} textAnchor="middle" fontSize="10" fill="#151515" fontWeight="600">{tag}</text>
   </g>})}
 </svg>;
}
