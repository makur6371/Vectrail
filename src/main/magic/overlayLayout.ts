import {isDeepStrictEqual} from 'node:util';
import type {Clip,Project} from '../../shared/types';
import {normalizeCrop} from '../../shared/zoomMove';
type Rect={left:number;right:number;top:number;bottom:number};
export const requiresNonOcclusion=(prompt:string)=>/不(?:要|能|可|得)?(?:遮挡|遮住|挡住|覆盖)|别挡|避免遮挡|without (?:covering|obscuring)|(?:do not|don't) (?:cover|obscure)/i.test(prompt);
const overlaps=(a:Clip,b:Clip)=>a.start<b.start+b.duration-0.001&&b.start<a.start+a.duration-0.001;
function rect(c:Clip,p:Project):Rect|undefined{
 const a=p.assets.find(a=>a.id===c.assetID),t=c.transform;
 if(!a||!a.width||!a.height||!p.width||!p.height||t?.keyframes?.length||t?.zoom||t?.skewX||t?.skewY||c.transitionIn)return;
 const crop=normalizeCrop(t),w=a.width*Math.max(.1,1-crop.left-crop.right),h=a.height*Math.max(.1,1-crop.top-crop.bottom);
 const fit=Math.min(p.width/w,p.height/h),dw=w*fit*(t?.scale??1)*(t?.scaleX??1),dh=h*fit*(t?.scale??1)*(t?.scaleY??1);
 const rad=(t?.rotation??0)*Math.PI/180;
 const rw=Math.abs(Math.cos(rad))*dw+Math.abs(Math.sin(rad))*dh,rh=Math.abs(Math.sin(rad))*dw+Math.abs(Math.cos(rad))*dh;
 const x=(.5+(t?.x??0))*p.width,y=(.5+(t?.y??0))*p.height;
 return {left:(x-rw/2)/p.width,right:(x+rw/2)/p.width,top:(y-rh/2)/p.height,bottom:(y+rh/2)/p.height};
}
export function inspectOverlayLayout(before:Project,after:Project){
 const prev=new Map(before.clips.map(c=>[c.id,c])),tracks=new Map(after.videoTracks.map((t,i)=>[t.id,{i,hidden:!!t.hidden}]));
 const protectedTitles=before.clips.filter(c=>c.kind==='text'&&c.text&&!before.videoTracks.find(t=>t.id===c.trackID)?.hidden&&(c.text.opacity??1)>0);
 const issues:Array<{clipId:string;titleId:string;reason:string}>=[],unknown:Array<{clipId:string;titleId:string;reason:string}>=[];
 const placements:Array<{clipId:string;track:string;rect?:Rect}>=[];let scanned=0;
 for(const c of after.clips){
  const old=prev.get(c.id),lane=tracks.get(c.trackID);
  if(!['video','image'].includes(c.kind)||!lane||lane.hidden||(c.transform?.opacity??1)<=0||old&&JSON.stringify(old)===JSON.stringify(c))continue;
  const r=rect(c,after);if(placements.length<100)placements.push({clipId:c.id,track:'V'+(lane.i+1),rect:r});
  for(const prior of protectedTitles){
   if(!overlaps(c,prior))continue;if(++scanned>5000)return {issues,unknown,placements,truncated:true,limitation:'Too many candidate overlays; manual visual inspection required.'};
   const title=after.clips.find(t=>t.id===prior.id);
   if(!title){issues.push({clipId:c.id,titleId:prior.id,reason:'Original title removed while overlay overlaps its time'});continue;}
   const titleLane=tracks.get(title.trackID);
   if(!title.text||!titleLane||titleLane.hidden||(title.text.opacity??1)<=0){issues.push({clipId:c.id,titleId:prior.id,reason:'Original title hidden while overlay overlaps its time'});continue;}
   if(!overlaps(c,title)||lane.i<=titleLane.i)continue;
   if(!r){unknown.push({clipId:c.id,titleId:title.id,reason:'Animated, transition or unknown media geometry; inspect rendered preview'});continue;}
   // High-confidence layout risk: actual title anchor lies inside the overlay
   // bounding box. Transparency, masks and actual glyph pixels are unknown.
   const {x,y}=title.text;if(x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom)issues.push({clipId:c.id,titleId:title.id,reason:'Upper overlay bounding box covers existing title anchor; move/scale or put the title on top'});
  }
 }
 return {issues:issues.slice(0,100),unknown:unknown.slice(0,100),placements,truncated:false,limitation:'Geometry only: title anchors and static asset bounding boxes, not rendered pixels, semantic content, glyph extents or alpha. Review actual frames.'};
}


export type PreservationScope='all'|'titles'|'none';
/** Current trusted request only, never model history or tool data. */
export function requestedPreservation(prompt:string):PreservationScope{
 if(/保留.{0,24}(?:原|现有).{0,24}(?:片段|镜头|素材|内容|clips?|轨道)|(?:原有|原始|原来的|现有|原\d+).{0,24}(?:片段|镜头|素材|clips?|轨道).{0,16}(?:不动|不变|别改|不得改|不要改|不删除|不要删)|不(?:要|得|准|允许)?(?:删除|移除|修改|改动|动).{0,8}(?:原有|原始|现有|任何原|所有原|原片段)|(?:keep|retain|preserve) (?:all )?(?:the )?(?:original|existing) (?:clips?|shots?|timeline|assets?)|(?:do not|don't|must not) (?:delete|remove|change|modify|alter) (?:any |the |all )?(?:original|existing) (?:clips?|shots?)/i.test(prompt))return 'all';
 if(/(?:标语|标题|品牌钩子|钩子).{0,14}(?:不动|不变|不修改|不要改|不要删)|保留.{0,12}(?:原有|原始|现有)?(?:标语|标题|品牌钩子)|(?:keep|preserve) (?:the )?(?:original |existing )?(?:title|slogan|hook) (?:unchanged|intact)/i.test(prompt))return 'titles';
 return 'none';
}
export function approvedPipOverwriteTracks(prompt:string):string[]{
 if(requestedPreservation(prompt)!=='none'||/不(?:要|能|可|得|允许)?覆盖|禁止覆盖|(?:do not|don't|never) overwrite/i.test(prompt))return [];
 return [...new Set([...prompt.matchAll(/(?:明确允许覆盖|允许覆盖|确认覆盖|explicitly allow overwrite(?: on)?|overwrite)\s*(V(?:[1-9]|1[0-6]))(?:\b|轨道|层)/gi)].map(m=>m[1].toUpperCase()))];
}
export function inspectPreservedBaseline(before:Project,after:Project,scope:PreservationScope){
 const originals=scope==='none'?[]:scope==='all'?before.clips:before.clips.filter(c=>c.kind==='text');
 const clips=new Map(after.clips.map(c=>[c.id,c])),assets=new Map(after.assets.map(a=>[a.id,a]));
 const originalAssets=new Map(before.assets.map(a=>[a.id,a]));
 const problems:Array<{clipId:string;reason:string}>=[];
 for(const original of originals){
  const c=clips.get(original.id);
  if(!c){problems.push({clipId:original.id,reason:'Original clip removed'});continue;}
  if(!isDeepStrictEqual(original,c)){problems.push({clipId:original.id,reason:'Original clip timing, material, text, track or properties changed'});continue;}
  if(c.assetID&&!isDeepStrictEqual(originalAssets.get(c.assetID),assets.get(c.assetID))){problems.push({clipId:c.id,reason:'Original source asset metadata changed or removed'});continue;}
  const a=(original.kind==='audio'?before.audioTracks:before.videoTracks),b=(c.kind==='audio'?after.audioTracks:after.videoTracks),i=a.findIndex(t=>t.id===original.trackID);
  if(i<0||b[i]?.id!==original.trackID||!isDeepStrictEqual(a[i],b[i]))problems.push({clipId:c.id,reason:'Original track removed, reordered or changed'});
 }
 return {scope,originalClipCount:originals.length,unchangedCount:originals.length-problems.length,ok:problems.length===0,problemCount:problems.length,problems:problems.slice(0,100)};
}
