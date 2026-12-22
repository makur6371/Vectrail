import { addTrack, cloneProject, hexToRgba, makeClipsForAsset, newId, snapFrame } from './project';
import type { Clip, Project } from './types';

export const PIKA_ID = 'pika_browser_gallery';
export type PikaMode = 'camera' | 'lighting';
export type PikaShape = { x:number; y:number; w:number; h:number; fill:string; r?:number; opacity?:number; roll?:boolean; portrait?:boolean };
type PikaLabel = { x:number; y:number; text:string; fill:string; size:number; stroke?:boolean };
export const pikaScroll = 160;
export const pikaPortrait = { x:56, y:48, w:240, h:381 };
export function pikaScene(mode: PikaMode, title?:string, keyword?:string) {
  const shapes:PikaShape[] = [], labels:PikaLabel[] = [];
  const rect = (x:number,y:number,w:number,h:number,fill:string,r=0,opacity=1,roll=false,portrait=false) =>
    shapes.push({x,y,w,h,fill,r,opacity,roll,portrait});
  const ivory = '#f7f3e9';
  rect(0,0,960,540,ivory);
  // Separate low-density score-paper stipple strips keep the timeline lightweight.
  for (const y of [25,115,205,295,385,475]) labels.push({x:480,y,text:'·　'.repeat(25),fill:'#e5dbc8',size:16});
  rect(58,51,243,384,'#7a6250',12,.14);
  rect(52,44,248,389,'#ffffff',12);
  rect(pikaPortrait.x,pikaPortrait.y,pikaPortrait.w,pikaPortrait.h,'#b59e88',9,1,false,true);
  rect(190,87,81,163,'#f0d7a8',7,.67);
  rect(56,357,240,72,'#815f4a',9);
  rect(132,168,89,96,'#775845',43);
  rect(105,248,145,181,'#453b35',45);
  rect(334,45,574,391,'#70574b',13,.12);
  rect(328,40,574,389,'#ffffff',13);
  const top=83, bottom=418;
  const palette = mode === 'camera' ? ['#86add0','#bcc8dc','#647f9c','#809ead','#aebec3','#778fca'] : ['#202939','#334155','#1b2333','#2b2239','#141e30','#2e304b'];
  const accent = mode === 'lighting' ? ['#e9a35d','#c7745e','#eabf78'] : ['#3f79bf','#688aaa','#45678b'];
  for (let row=0; row<3; row++) for (let col=0;col<3;col++) {
    const x=343+col*183,y=87+row*pikaScroll,c=(row*3+col)%palette.length;
    rect(x,y,174,147,palette[c],8,1,true);
    rect(x+10,y+64+(col%2)*17,145,79-(col%2)*17,accent[(row+col)%3],8,.63,true);
    rect(x+70,y+28,39,40,mode==='camera'?'#163e73':'#090f18',19,1,true);
    rect(x+59,y+64,62,71,mode==='camera'?'#163e73':'#090f18',23,1,true);
  }
  // Frosted borders are native occluders: do not bake cropping into the editable cards.
  rect(328,0,574,40,ivory);
  rect(328,40,574,top-40,'#ffffff',8);
  rect(328,bottom,574,12,'#ffffff',7);
  rect(328,430,574,240,ivory);
  ['#fa645e','#f7bd4d','#50c364'].forEach((c,i)=>rect(347+i*16,54,9,9,c,4));
  labels.push({x:615,y:65,text: mode==='camera'?'CAMERA · SHOT LIBRARY':'LIGHTING · SETUP LIBRARY',fill:'#817a70',size:16});
  const clipText=(v:string|undefined,d:string,n:number)=>Array.from(v?.trim()||d).slice(0,n).join('');
  const main=clipText(title,'学会控制',10), gold=clipText(keyword,mode==='camera'?'镜头运动':'光照方向',10);
  const n=Array.from(main).length,m=Array.from(gold).length;
  const size=Math.min(37,820/(Math.max(1,n+m)*1.02)), step=size*.96;
  labels.push({x:480-(m*step+10)/2,y:483,text:main,fill:'#fffefa',size,stroke:true},
    {x:480+(n*step+10)/2,y:483,text:gold,fill:'#ffe28d',size,stroke:true});
  return {shapes,labels};
}

export function appendPikaGallery(input:Project, options:{ mode:PikaMode; duration:number; start:number; title?:string; keyword?:string; assetId?:string }) {
  if (Math.abs(input.width/input.height-16/9)>.04) throw new Error('This preset requires a 16:9 project / 请先把项目切换到 16:9。');
  const project=cloneProject(input), {fps}=project;
  const start=snapFrame(Math.max(0,Number.isFinite(options.start)?options.start:0),fps);
  const duration=snapFrame(Math.min(30,Math.max(1,Number.isFinite(options.duration)?options.duration:5)),fps);
  const layer=(kind:Clip['kind'],trackID?:string):Clip=>({id:newId(),trackID:trackID||addTrack(project,'video').id,kind,start,duration});
  const asset=project.assets.find(a=>a.id===options.assetId&&['image','video'].includes(a.kind));
  const {shapes,labels}=pikaScene(options.mode,options.title,options.keyword);
  const stamp=(b:typeof labels[number])=>{ const c=layer('text'); c.text={string:b.text,x:b.x/960,y:b.y/540,size:b.size*2,fontName:'Microsoft YaHei',bold:!!b.stroke,color:hexToRgba(b.fill)!,entrance:'none',...(b.stroke?{strokeColor:hexToRgba('#171415')!,strokeWidth:5}:{})}; project.clips.push(c); return c; };
  for (const [i,s] of shapes.entries()) {
    if(i===1) labels.filter(b=>b.text.startsWith('·')).forEach(stamp);
    if(asset && ((s.x>=56&&s.x+s.w<=296&&s.y>=48&&s.y+s.h<=429&&!s.roll&&!s.portrait))) continue;
    if (s.portrait && asset) {
      const tw=pikaPortrait.w/960*project.width,th=pikaPortrait.h/540*project.height;
      const scale=Math.min(tw/asset.width,th/asset.height)/Math.min(project.width/asset.width,project.height/asset.height);
      if (Number.isFinite(scale)&&scale>0) {
        const d=asset.kind==='image'?duration:Math.min(duration,Math.floor(asset.duration*fps+1e-7)/fps), track=addTrack(project,'video').id;
        if (d>=1/fps) {
          const clip=makeClipsForAsset(project,asset,start,track,project.audioTracks[0]?.id??'',0,d).find(c=>c.kind!=='audio')!;
          clip.transform={x:(s.x+s.w/2)/960-.5,y:(s.y+s.h/2)/540-.5,scale,rotation:0,opacity:1,cornerRadius:9/Math.min(s.w,s.h)};
          delete clip.linkID;
          project.clips.push(clip);
          if(duration-d>=1/fps-1e-7) project.clips.push({...clip,id:newId(),start:start+d,duration:duration-d,freeze:true,sourceStart:Math.max(0,d-1/fps)});
          continue;
        }
      }
    }
    const clip=layer('solid');
    // Parallel overlapping items must remain on separate tracks for compositor/export parity.
    clip.color=hexToRgba(s.fill)!;
    const x=(s.x+s.w/2)/960-.5,y=(s.y+s.h/2)/540-.5;
    clip.transform={ x,y,scale:1,scaleX:s.w/960,scaleY:s.h/540,opacity:s.opacity??1,rotation:0,cornerRadius:(s.r??0)/Math.min(s.w,s.h),
      ...(s.roll?{keyframes:[{time:0,x,y},{time:duration,x,y:y-pikaScroll/540}]}:{}) };
    project.clips.push(clip);
  }
  let firstClipId='';
  for(const b of labels){
    if(b.text.startsWith('·')) continue;
    const clip=stamp(b); if(b.stroke&&!firstClipId) firstClipId=clip.id;
  }
  return { project, firstClipId };
}

