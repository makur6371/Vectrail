import {useEffect,useRef,useState} from 'react';
import type {MascotVisual,MascotPose} from './mascotPose';
import {useI18n} from '../i18n';
const webp=import.meta.glob<string>('../assets/mascot/*.webp',{eager:true,query:'?url',import:'default'});
const flat=import.meta.glob<string>('../assets/mascot/*.svg',{eager:true,query:'?url',import:'default'});
const animated=new Set<MascotPose>(['cursor','handoff','success']);
// Renderer-lifetime, bounded motion deduplication across collapse/navigation.
// Persisted chats never re-create live keys. Initial mount is static even if
// seeing an already-running operation; only a new observed edge can play.
const consumed=new Set<string>();
const consume=(key:string)=>{consumed.add(key);if(consumed.size>256){const first=consumed.values().next().value;if(first)consumed.delete(first);}};
export function MascotStatus({visual,scope,size=34,visible=true,motion=true}:{visual:MascotVisual;scope:string;size?:number;visible?:boolean;motion?:boolean}){
 const {L}=useI18n(),node=useRef<HTMLSpanElement>(null);
 const [onScreen,setOnScreen]=useState(false),[observed,setObserved]=useState(false),[documentVisible,setDocumentVisible]=useState(()=>typeof document!=='undefined'&&document.visibilityState==='visible');
 const [reduce,setReduce]=useState(()=>typeof window!=='undefined'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches);
 const [playing,setPlaying]=useState<string>(),[broken,setBroken]=useState<string>();
 const key=visual.motionKey&&animated.has(visual.pose)?scope+':'+visual.pose+':'+visual.motionKey:undefined;
 const previous=useRef(key);
 useEffect(()=>{
  // Header and nonanimated icons need no visibility observers or motion timers.
  if(!motion)return;
  const update=()=>setDocumentVisible(document.visibilityState==='visible');
  const media=window.matchMedia('(prefers-reduced-motion: reduce)'),pref=()=>setReduce(media.matches);
  document.addEventListener('visibilitychange',update);media.addEventListener('change',pref);
  const observer=new IntersectionObserver(entries=>{setOnScreen(entries[0]?.isIntersecting===true);setObserved(true);},{threshold:0.1});
  if(node.current)observer.observe(node.current);
  return()=>{observer.disconnect();document.removeEventListener('visibilitychange',update);media.removeEventListener('change',pref);};
 },[motion]);
 useEffect(()=>{
  if(key&&!observed)return;
  const changed=key!==previous.current;previous.current=key;
  if(!key){setPlaying(undefined);return;}
  if(!changed||consumed.has(key)){setPlaying(undefined);consume(key);return;}
  consume(key);
  // Not seen or hidden at arrival: consume the event without replay.
  if(!motion||!visible||!documentVisible||!onScreen||reduce){setPlaying(undefined);return;}
  setPlaying(key);const timer=window.setTimeout(()=>setPlaying(undefined),650);
  return()=>window.clearTimeout(timer);
 },[key,motion,visible,documentVisible,onScreen,observed,reduce]);
 const canAnimate=!!key&&playing===key&&visible&&documentVisible&&onScreen&&!reduce&&motion;
 const root='../assets/mascot/';
 const still=webp[root+visual.pose+'.webp'];
 const src=canAnimate?webp[root+visual.pose+'-once.webp']||still:still;
 const fallback=flat[root+visual.pose+'.svg']||flat[root+'idle.svg'];
 const actual=broken===src?fallback:src;
 return <span ref={node} data-testid="mascot-status" data-pose={visual.pose} data-motion={canAnimate&&broken!==src?'once':'static'} className="inline-flex shrink-0 items-center justify-center overflow-hidden align-middle" style={{width:size,height:size}} role="img" aria-label={L(...visual.label)} title={L(...visual.label)}>
   {actual&&<img src={actual} alt="" draggable={false} width={size} height={size} style={{objectFit:'contain',maxWidth:'100%',maxHeight:'100%'}} onError={()=>setBroken(src)}/>}
 </span>;
}
