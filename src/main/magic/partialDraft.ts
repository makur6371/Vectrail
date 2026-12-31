import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {Project} from '../../shared/types';
import {inspectOverlayLayout,inspectPreservedBaseline} from './overlayLayout';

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
