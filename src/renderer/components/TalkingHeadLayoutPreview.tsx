import type { CSSProperties } from 'react';
import { useEffect,useMemo,useState } from 'react';
import { createEmptyProject } from '../../shared/project';
import type { Project, RGBA } from '../../shared/types';
import { appendTalkingHeadLayout, getTalkingHeadLayout, type TalkingHeadLayoutOptions } from '../../shared/talkingHeadLayoutPresets';

function color(c?:RGBA){return c?`rgba(${Math.round(c.r*255)},${Math.round(c.g*255)},${Math.round(c.b*255)},${c.a})`:'transparent'}
interface Props {id:string; values?:Omit<TalkingHeadLayoutOptions,'id'>;project?:Project;paused?:boolean;compact?:boolean;zh:boolean}
/** Layout preview derives the same editable clips as the native timeline; footage preview is illustrative and always mute. */
export function TalkingHeadLayoutPreview({id,values,project,paused=false,compact=false,zh}:Props){
  const def=getTalkingHeadLayout(id)!;
  const width=project?.width??640,height=project?.height??360,ratio=width/height;
  const result=useMemo(()=>{
    const demo=createEmptyProject(width,height,project?.fps??24);demo.assets=project?.assets??[];
    try{return appendTalkingHeadLayout(demo,{...values,id,start:0,duration:values?.duration??5,title:values?.title??(zh?def.title:def.titleEn),subtitle:values?.subtitle,unit:values?.unit},zh).project;}
    catch{return appendTalkingHeadLayout(createEmptyProject(width,height,24),{id},zh).project;}
  },[id,width,height,project?.fps,project?.assets,values?.duration,values?.title,values?.subtitle,values?.unit,values?.primary,values?.secondary,values?.presenterAssetId,values?.visualAssetId,values?.backgroundAssetId,zh]);
  const length=Math.max(1,...result.clips.map(c=>c.start+c.duration));
  const [elapsed,setElapsed]=useState(0);
  useEffect(()=>setElapsed(0),[result]);
  useEffect(()=>{if(paused||compact)return;const handle=window.setInterval(()=>setElapsed(t=>Math.min(length-1/result.fps,t+.08)),80);return()=>window.clearInterval(handle)},[paused,compact,length,result.fps]);
  const time=compact?Math.min(1.2,length*.7):elapsed;
  const anchor=(x:number,y:number):CSSProperties=>({position:'absolute',left:x*100+'%',top:y*100+'%',transform:'translate(-50%, -50%)'});
  return <div className="relative overflow-hidden" style={{width:compact?'100%':`min(100%, 42rem, calc(100cqh * ${ratio}))`,aspectRatio:ratio,containerType:'size'}}>
    {result.clips.filter(c=>time>=c.start-1e-6&&time<c.start+c.duration).map(c=>{
      if(c.kind==='text'&&c.text){const t=c.text;return <div key={c.id} style={{...anchor(t.x,t.y),color:color(t.color),fontWeight:t.bold?700:400,fontSize:`max(3px, ${t.size/1080*100}cqh)`,textAlign:'center',whiteSpace:'nowrap',background:color(t.bgColor),padding:t.bgPadding?2:0,opacity:t.opacity??1}}>{t.string}</div>}
      const t=c.transform;if(!t)return null;
      if(c.kind==='solid')return <div key={c.id} style={{...anchor(t.x+.5,t.y+.5),width:t.scale*(t.scaleX??1)*100+'%',height:t.scale*(t.scaleY??1)*100+'%',background:color(c.color),opacity:t.opacity??1,borderRadius:(t.cornerRadius??0)*100+'%'}}/>;
      const a=result.assets.find(a=>a.id===c.assetID);if(!a)return null;
      const ar=a.width/a.height,fw=Math.min(width,height*ar)*t.scale,fh=fw/ar;
      const circle=c.mask?.shape==='circle',diam=Math.min(fw,fh);
      const href='vectrail-media://local?path='+encodeURIComponent(a.playablePath||a.path);
      const styles:CSSProperties={...anchor(t.x+.5,t.y+.5),width:(circle?diam:fw)/width*100+'%',height:(circle?diam:fh)/height*100+'%',borderRadius:circle?'50%':(t.cornerRadius??0)*100+'%',overflow:'hidden',opacity:t.opacity??1,border:circle?'1px solid white':undefined};
      return <div key={c.id} style={styles}>{a.kind==='video'?<video src={href} muted autoPlay={!paused&&!compact} playsInline style={{width:'100%',height:'100%',objectFit:circle?'cover':'contain'}}/>:<img src={href} alt={a.name} style={{width:'100%',height:'100%',objectFit:circle?'cover':'contain'}}/>}</div>;
    })}
  </div>;
}

