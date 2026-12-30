import { addTrack, cloneProject, hexToRgba, makeClipsForAsset, newId, snapFrame } from './project';
import type { Clip, MediaAsset, Project } from './types';
export const PROOF_BOARD_ID='proof_board';
export type ProofBox={x:number;y:number;w:number;h:number};
export const proofBoardColors={paper:'#E8DFD1',ink:'#423B32',line:'#B8AA97',frame:'#F7F3EA',shadow:'#B3A797',panel:'#2D3035'};
export function proofBoardLayout(width:number,height:number){
 const portrait=width<height;
 return {portrait,titleY:portrait?.065:.08,
  left:portrait?{x:.25,y:.475,w:.34,h:.34}:{x:.25,y:.43,w:.30,h:.40},
  right:portrait?{x:.70,y:.425,w:.48,h:.51}:{x:.67,y:.435,w:.46,h:.46},
  timeline:portrait?{x:.5,y:.81,w:.86,h:.18}:{x:.5,y:.81,w:.84,h:.19}};
}
const sanitize=(text:string|undefined,fallback:string,max=36)=>Array.from(text?.replace(/\s+/g,' ').trim()||fallback).slice(0,max).join('');
export interface ProofBoardOptions {
 title?:string; duration?:number; start?:number;
 beforeAssetId?:string; afterAssetId?:string; timelineAssetId?:string; primary?:string;
}
export function appendProofBoard(input:Project,opts:ProofBoardOptions,zh=true){
 const p=cloneProject(input),snap=(s:number)=>snapFrame(s,p.fps),start=snap(Math.max(0,Number.isFinite(opts.start)?opts.start!:0));
 const duration=snap(Math.max(1,Math.min(30,Number.isFinite(opts.duration)?opts.duration!:5)));
 const {portrait,titleY,left,right,timeline}=proofBoardLayout(p.width,p.height);
 const colors=proofBoardColors,paper=/^#[0-9A-Fa-f]{6}$/.test(opts.primary??'')?opts.primary!:colors.paper;
 const asset=(id?:string)=>p.assets.find(a=>a.id===id&&(a.kind==='image'||a.kind==='video'));
 if([opts.beforeAssetId,opts.afterAssetId,opts.timelineAssetId].some(id=>id&&!asset(id)))throw Error('Invalid proof board visual asset');
 const a=asset(opts.beforeAssetId),b=asset(opts.afterAssetId),t=asset(opts.timelineAssetId);
 const layers:Clip[]=[];
 const layer=(kind:Clip['kind']):Clip=>{const c:Clip={id:newId(),trackID:addTrack(p,'video').id,kind,start,duration};p.clips.push(c);layers.push(c);return c};
 const box=(box:ProofBox,color:string,r=0)=>{
  const c=layer('solid');c.color=hexToRgba(color)!;c.transform={x:box.x-.5,y:box.y-.5,scale:1,scaleX:box.w,scaleY:box.h,rotation:0,opacity:1,cornerRadius:r};return c;
 };
 const text=(s:string,x:number,y:number,n:number,w:number,color=colors.ink)=>{
  const c=layer('text'), em=Array.from(s).reduce((sum,v)=>sum+(/[\u0000-\u00ff]/u.test(v)?.64:1.03),0);
  c.text={string:s,x,y,size:Math.min(n,p.width/p.height*1080*w/Math.max(1,em)),fontName:'Microsoft YaHei',bold:true,color:hexToRgba(color)!,entrance:'none'};return c;
 };
 const media=(source:MediaAsset|undefined,window:ProofBox,label:string)=>{
  box({...window,x:window.x+.007,y:window.y+.008},colors.shadow,.045);
  box(window,colors.frame,.045);
  const inner={...window,w:window.w-.014,h:window.h-.012};
  box(inner,colors.panel,.04);
  if(!source||!source.width||!source.height){text(label,inner.x,inner.y,27,inner.w*.90,'#F5EEE4');return}
  const ar=source.width/source.height,fitW=Math.min(p.width,p.height*ar),fitH=fitW/ar;
  const scale=Math.min(inner.w*p.width/fitW,inner.h*p.height/fitH);
  const frames=source.kind==='image'?Math.round(duration*p.fps):Math.min(Math.round(duration*p.fps),Math.floor(source.duration*p.fps+1e-6));
  if(frames<1){text(label,inner.x,inner.y,27,inner.w*.90,'#F5EEE4');return}
  const tr=addTrack(p,'video').id;
  const c=makeClipsForAsset(p,source,start,tr,p.audioTracks[0]?.id??'',0,frames/p.fps).find(x=>x.kind!=='audio')!;
  c.transform={x:inner.x-.5,y:inner.y-.5,scale,opacity:1,rotation:0,cornerRadius:.04};delete c.linkID;p.clips.push(c);layers.push(c);
  // Never freeze a supposedly synchronized recording. Mark a short video tail instead.
  if(frames<Math.round(duration*p.fps)){
   const gap=duration-frames/p.fps;
   const note=text(zh?'素材已结束':'Source ended',inner.x,inner.y,26,inner.w*.9,'#F5EEE4');note.start=snap(start+frames/p.fps);note.duration=snap(gap);
  }
 };
 box({x:.5,y:.5,w:1,h:1},paper);
 box({x:.5,y:titleY+.043,w:portrait?.80:.86,h:.0025},colors.line);
 const first=text(sanitize(opts.title,zh?'口播 · 前后对照':'EDIT / BEFORE & AFTER'),.5,titleY,portrait?53:58,.84);
 text(zh?'原始口播':'ORIGINAL',left.x,left.y-left.h/2-.027,29,left.w);
 text(zh?'精剪成片':'EDITED',right.x,right.y-right.h/2-.027,29,right.w);
 text(zh?'真实时间线':'TIMELINE',timeline.x,timeline.y-timeline.h/2-.022,23,timeline.w);
 media(a,left,zh?'待放入原片':'ADD ORIGINAL');
 media(b,right,zh?'待放入成片':'ADD EDIT');
 media(t,timeline,zh?'待放入时间线截图':'ADD TIMELINE CAPTURE');
 if(!a||!b||!t)text(zh?'布局示意 · 缺失素材请替换':'LAYOUT DEMO / MISSING MEDIA',.5,.955,24,.86);
 else text(zh?'素材同步由剪辑者确认':'SYNC TO BE VERIFIED BY EDITOR',.5,.955,22,.84);
 return {project:p,firstClipId:first.id};
}
