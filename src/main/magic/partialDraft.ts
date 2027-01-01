import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {Project} from '../../shared/types';
import {inspectOverlayLayout,inspectPreservedBaseline} from './overlayLayout';

/** Append-only native solid drafts carry no external asset bytes. This
 * narrowly permits safe starter geometry only; no text, media, animation,
 * effects, masks or any temporal overlap over existing footage. The user still must review. */
function safeAppendOnlySolidDraft(live:Project,candidate:Project):boolean{
 const originals=new Set(live.clips.map(c=>c.id)),added=candidate.clips.filter(c=>!originals.has(c.id));
 if(!added.length||added.length>100)return false;
 const finite=(v:unknown,min:number,max:number)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
 for(const c of added){
  const lane=candidate.videoTracks.find(t=>t.id===c.trackID);
  if(c.kind!=='solid'||!lane||lane.kind!=='video'||lane.hidden||lane.locked||Object.keys(c).some(k=>!['id','trackID','kind','start','duration','color','transform','fadeIn','fadeOut'].includes(k)&&c[k as keyof typeof c]!==undefined)||((c.fadeIn??0)!==0||(c.fadeOut??0)!==0)||
    !finite(c.start,0,86400)||!finite(c.duration,.001,86400)||c.start+c.duration>86400||!c.color||
    Object.keys(c.color).some(k=>!['r','g','b','a'].includes(k))||!['r','g','b','a'].every(k=>finite(c.color?.[k as keyof typeof c.color],0,1)))return false;
  const t=c.transform;if(t){
   const limits:Record<string,[number,number]>={scale:[.05,10],scaleX:[.2,4],scaleY:[.2,4],x:[-2,2],y:[-2,2],rotation:[-360,360],opacity:[0,1],cropLeft:[0,.9],cropRight:[0,.9],cropTop:[0,.9],cropBottom:[0,.9],cornerRadius:[0,.5],borderWidth:[0,100]};
   if(Object.keys(t).filter(k=>t[k as keyof typeof t]!==undefined).some(k=>k==='borderColor'?typeof t.borderColor!=='string'||!/^#[a-f0-9]{6}$/i.test(t.borderColor):!limits[k]||!finite(t[k as keyof typeof t],...limits[k]))||
      !finite(t.scale,.05,10)||!finite(t.x,-2,2)||!finite(t.y,-2,2)||(t.cropLeft??0)+(t.cropRight??0)>.9||(t.cropTop??0)+(t.cropBottom??0)>.9)return false;
  }
  if(candidate.clips.some(o=>o!==c&&(originals.has(o.id)||o.trackID===c.trackID)&&o.start<c.start+c.duration-.001&&c.start<o.start+o.duration-.001))return false;
 }
 return true;
}

/** Conservative timeout rescue: only append-only existing static media
 * overlays whose actual geometry and asset references can be verified.
 * A normal completed edit is not subject to this narrower recovery gate. */
export function verifiedPartialDraft(live:Project,candidate:Project):boolean{
 live=JSON.parse(JSON.stringify(live));candidate=JSON.parse(JSON.stringify(candidate));
 if(!inspectPreservedBaseline(live,candidate,'all').ok)return false;
 if(!isDeepStrictEqual(live.assets,candidate.assets)||!isDeepStrictEqual(live.audioTracks,candidate.audioTracks))return false;
 const {clips:old,videoTracks:oldTracks,...rest}=live,{clips:next,videoTracks:nextTracks,...nextRest}=candidate;
 if(!isDeepStrictEqual(rest,nextRest)||nextTracks.length>16||oldTracks.some((t,i)=>!isDeepStrictEqual(t,nextTracks[i])))return false;
 const ids=new Set(old.map(c=>c.id)),added=next.filter(c=>!ids.has(c.id));
 if(!added.length||next.length!==old.length+added.length||new Set(next.map(c=>c.id)).size!==next.length||new Set(nextTracks.map(t=>t.id)).size!==nextTracks.length)return false;
 if(safeAppendOnlySolidDraft(live,candidate))return true;
 const layout=inspectOverlayLayout(live,candidate);
 if(layout.truncated||layout.issues.length||layout.unknown.length)return false;
 for(const c of added){
  const a=candidate.assets.find(a=>a.id===c.assetID),lane=nextTracks.findIndex(t=>t.id===c.trackID),r=layout.placements.find(p=>p.clipId===c.id)?.rect;
  if(c.kind!=='image'||a?.kind!=='image'||lane<1||nextTracks[lane].hidden||nextTracks[lane].locked||!a.width||!a.height||!r||![c.start,c.duration,r.left,r.right,r.top,r.bottom].every(Number.isFinite)||c.start<0||c.duration<=0||r.left<0||r.top<0||r.bottom>1||r.right>1||r.right<=r.left||r.bottom<=r.top)return false;
  try{if(!fs.statSync(a.path).isFile())return false;}catch{return false;}
  if(next.some(o=>o!==c&&o.trackID===c.trackID&&o.start<c.start+c.duration-.001&&c.start<o.start+o.duration-.001))return false;
 }
 return true;
}

/** Snapshot only actual added image bytes, not the original entire media library.
 * Bounded and non-symlink; exact source hashes are required on restore. */
export function partialAssetHashes(live:Project,draft:Project):Record<string,string>|undefined{
 if(safeAppendOnlySolidDraft(live,draft))return {};
 const original=new Set(live.clips.map(c=>c.id)),assets=new Set(draft.clips.filter(c=>!original.has(c.id)).map(c=>c.assetID));
 if(assets.size>12)return;
 const hashes:Record<string,string>={};let total=0;
 try{for(const id of assets){const a=draft.assets.find(a=>a.id===id);if(!a||a.kind!=='image')return;
   const stat=fs.lstatSync(a.path);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>20*1024*1024||stat.size<=0)return;
   total+=stat.size;if(total>32*1024*1024)return;
   const fd=fs.openSync(a.path,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));try{if(fs.fstatSync(fd).size!==stat.size)return;hashes[a.id]=createHash('sha256').update(fs.readFileSync(fd)).digest('hex');}finally{fs.closeSync(fd);}
  }return hashes;
 }catch{return;}
}
