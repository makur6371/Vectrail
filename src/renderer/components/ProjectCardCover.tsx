import React,{useEffect,useRef,useState} from 'react';
import type {RecentProjectCard} from '../../shared/agentTypes';
/** Only visible saved cards request their own revision; no project is opened. */
export function ProjectCardCover({record,title,fallbackThumb,children}:{record?:RecentProjectCard;title:string;fallbackThumb?:string;children?:React.ReactNode}){
 const node=useRef<HTMLDivElement>(null),key=record?.exists&&record.revision?`${record.filePath}:${record.revision}`:'';
 const [cover,setCover]=useState<{key:string;url:string}>();const [bad,setBad]=useState<string>();
 useEffect(()=>{
  if(!key||!record?.revision||!node.current||typeof window.vectrail.getProjectCover!=='function')return;
  const file=record.filePath,revision=record.revision;let cancelled=false,visible=false,retries=0,inFlight=false,done=false,timer:ReturnType<typeof setTimeout>|undefined;
  const request=()=>{if(cancelled||!visible||inFlight||done)return;inFlight=true;void window.vectrail.getProjectCover(file,revision).then(result=>{
    if(cancelled)return;if(result.status==='ready'){done=true;setCover({key,url:result.imageUrl});return;}if(result.status==='unavailable')done=true;if(result.status==='deferred'&&visible&&retries++<4)timer=setTimeout(request,1500);
  }).catch(()=>undefined).finally(()=>{inFlight=false;});};
  let observer:IntersectionObserver|undefined;
  if(typeof IntersectionObserver==='undefined'){visible=true;request();}else{observer=new IntersectionObserver(entries=>{visible=!!entries[0]?.isIntersecting;if(visible)request();});observer.observe(node.current);}
  return()=>{cancelled=true;observer?.disconnect();if(timer)clearTimeout(timer);};
 },[key,record?.filePath,record?.revision]);
 const selected=cover?.key===key?cover.url:fallbackThumb;const image=selected&&bad!==selected?selected:fallbackThumb&&bad!==fallbackThumb?fallbackThumb:undefined;
 return <div ref={node} className="w-full h-full flex items-center justify-center">{image?<img src={image} alt={title} loading="lazy" onError={()=>setBad(image)} className="w-full h-full object-cover opacity-90 group-hover:scale-[1.02] transition-transform"/>:children}</div>;
}
