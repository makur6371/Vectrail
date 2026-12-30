import { addTrack, cloneProject, hexToRgba, makeClipsForAsset, newId, snapFrame } from './project';
import type { Clip, Project } from './types';
import { zhouChapterLabels } from './referenceZhou';

export interface ChapterRailOptions {title:string; starts:string; duration:number; start:number; avatarId?:string}
export function chapterRailAnchors(title:string, starts:string, duration:number, fps:number) {
 const labels=zhouChapterLabels(title);
 if(labels.length<2||labels.length>8)throw Error('需要2–8个章节');
 const values=starts.trim().split(/[|｜,，]+/).map(x=>x.trim());
 if(values.some(x=>!x||!/^\d+(?:\.\d+)?$/.test(x)))throw Error('章节时间须为秒数，例如 0|10|32|53');
 const times=values.map(Number).map(s=>snapFrame(s,fps));
 const end=snapFrame(duration,fps);
 if(times.length!==labels.length||times[0]!==0||times.some((x,i)=>x>=end||(i>0&&x-times[i-1]<.25))||end-times[times.length-1]<.25)throw Error('章节起点必须从0开始、严格递增，且位于总时长以内');
 return {labels,times,end};
}
export function appendChapterAvatarRail(input:Project,opts:ChapterRailOptions){
 const p=cloneProject(input),{labels,times,end}=chapterRailAnchors(opts.title,opts.starts,opts.duration,p.fps),at=snapFrame(opts.start,p.fps);
 const avatar=opts.avatarId?p.assets.find(a=>a.id===opts.avatarId&&a.kind==='image'&&a.width>0&&a.height>0):undefined;
 if(opts.avatarId&&!avatar)throw Error('头像必须是已导入图片');
 const n=labels.length,w=.86,left=.07,seg=w/n,y=.105,h=p.width<p.height?.035:.055;
 const center=(i:number)=>left+seg*(i+.5),track=()=>addTrack(p,'video').id;
 const solid=(tr:string,x:number,yy:number,ww:number,hh:number,color:string,start:number,duration:number,r=.025)=>{
  const c:Clip={id:newId(),trackID:tr,kind:'solid',start,duration,color:hexToRgba(color)!,transform:{x:x-.5,y:yy-.5,scale:1,scaleX:ww,scaleY:hh,opacity:1,rotation:0,cornerRadius:r}};p.clips.push(c);return c;
 };
 const bar=solid(track(),.5,y,w,h,'#393630',at,end,.045),highlight=track(),texts=labels.map(()=>track());
 for(let stage=0;stage<n;stage++){
  const t=times[stage],dur=(times[stage+1]??end)-t;
  solid(highlight,center(stage),y,seg*.98,h*.91,'#F8EAD0',at+t,dur,.04);
  labels.forEach((s,i)=>{
   const c:Clip={id:newId(),trackID:texts[i],kind:'text',start:at+t,duration:dur,text:{string:s,x:center(i),y,size:Math.min(1080*h*.72,1080*p.width/p.height*seg*.86/Math.max(1,Array.from(s).length)),fontName:'Microsoft YaHei',bold:true,color:hexToRgba(i===stage?'#312D27':'#FFF5E6')!,entrance:'none'}};
   p.clips.push(c);
  });
 }
 const markerY=y-h*.6-(p.width<p.height?.017:.025),markerTrack=track(),diam=.078*Math.min(p.width,p.height);
 const ratio=avatar?avatar.width/avatar.height:1;
 let marker:Clip;
 if(avatar){
  marker=makeClipsForAsset(p,avatar,at,markerTrack,p.audioTracks[0]?.id??'',0,end).find(c=>c.kind==='image')!;
  delete marker.linkID;
  const fitW=Math.min(p.width,p.height*ratio);
  marker.transform={x:center(0)-.5,y:markerY-.5,scale:diam/Math.min(1,1/ratio)/fitW,opacity:1,rotation:0};
  marker.mask={shape:'circle',x:.5,y:.5,width:Math.min(1,1/ratio),height:Math.min(1,ratio),feather:.005,borderWidth:3,borderColor:'#FFFFFF'};p.clips.push(marker);
 }else{
  marker=solid(markerTrack,center(0),markerY,diam/p.width,diam/p.height,'#F8EAD0',at,end,.5);
 }
 const keys=[{time:0,x:center(0)-.5}];
 for(let i=1;i<n;i++){
  const transition=Math.min(.26,((times[i+1]??end)-times[i])*.5);
  keys.push({time:times[i],x:center(i-1)-.5},{time:snapFrame(times[i]+transition,p.fps),x:center(i)-.5});
 }
 marker.transform!.keyframes=keys.map(k=>({...k,easing:'smooth'}));
 return {project:p,firstClipId:bar.id};
}
