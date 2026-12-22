import fs from 'node:fs';
import path from 'node:path';
import { inspectOpenDesignImage, OPEN_DESIGN_IMAGE_MAX_BYTES } from '../../shared/openDesignMotionRuntime';
import { addTrack, makeClipsForAsset, snapFrame, clipEnd, cloneProject } from '../../shared/project';
import { openDesignCodeMotionSpec, normalizeOpenDesignClipSettings, type OpenDesignClipSettings } from '../../shared/openDesignPresets';
import { previewCodeMotionFrames, renderCodeMotionVideo } from './codeMotion';
import { probeMediaAsset } from './ffmpeg';
import type { ProjectStore } from '../state';

/** Only project-listed image asset IDs; reject URLs, UNC, symlinks/reparse targets outside local drives and oversize data. */
export function readOpenDesignProjectImage(store: ProjectStore, imageAssetId: string): string {
  const asset=store.project.assets.find(a=>a.id===imageAssetId && a.kind==='image');
  if(!asset) throw new Error('Select an existing project image asset');
  const file=asset.path;
  if(!path.isAbsolute(file) || /^\\\\|^\/\//.test(file) || /^https?:/i.test(file)) throw new Error('Image asset must be a local file');
  const resolved=fs.realpathSync(file);
  if(/^\\\\|^\/\//.test(resolved)) throw new Error('Network image assets are not supported');
  const fd=fs.openSync(resolved,'r');
  try {
    const stat=fs.fstatSync(fd);
    if(!stat.isFile() || stat.size<12 || stat.size>OPEN_DESIGN_IMAGE_MAX_BYTES) throw new Error('Image must be a local PNG, JPEG or WebP no larger than 2 MiB');
    const data=Buffer.alloc(stat.size+1);
    let length=0;
    while(length<data.length){const n=fs.readSync(fd,data,length,data.length-length,null);if(!n)break;length+=n;}
    if(length!==stat.size) throw new Error('Image changed while reading');
    const bytes=data.subarray(0,length);
    const mime=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png' :
      bytes[0]===255 && bytes[1]===216 && bytes[2]===255 ? 'image/jpeg' :
      bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP' ? 'image/webp' : '';
    if(!mime) throw new Error('Invalid PNG/JPEG/WebP signature');
    const url='data:'+mime+';base64,'+bytes.toString('base64');
    inspectOpenDesignImage(url);
    return url;
  } finally { fs.closeSync(fd); }
}
export function projectOpenDesignSpec(store: ProjectStore,input:OpenDesignClipSettings,width:number,height:number,fps:number) {
  const settings=normalizeOpenDesignClipSettings(input);
  const data=settings.imageAssetId ? readOpenDesignProjectImage(store,settings.imageAssetId) : undefined;
  return openDesignCodeMotionSpec(settings,width,height,fps,data);
}
function openDesignPreviewSpec(store: ProjectStore,input:OpenDesignClipSettings) {
  const p=store.project;
  const scale=Math.min(1,720/p.width,720/p.height);
  const width=Math.max(2,Math.round(p.width*scale/2)*2),height=Math.max(2,Math.round(p.height*scale/2)*2);
  return projectOpenDesignSpec(store,input,width,height,p.fps);
}

/** Read-only trusted preset document for an opaque-origin sandboxed playback iframe. */
export function openDesignPreviewDocument(store: ProjectStore,input:OpenDesignClipSettings) {
  const spec=openDesignPreviewSpec(store,input);
  if(!spec.html || !spec.width || !spec.height || !spec.duration) throw new Error('Invalid trusted preview specification');
  return {html:spec.html,width:spec.width,height:spec.height,duration:spec.duration};
}

export async function previewOpenDesignMotion(store: ProjectStore,input:OpenDesignClipSettings, times?:number[]) {
  return previewCodeMotionFrames(openDesignPreviewSpec(store,input),times);
}
export async function placeOpenDesignMotion(store: ProjectStore, input: OpenDesignClipSettings, options?: {start?:number; replaceClipId?:string}) {
  const settings=normalizeOpenDesignClipSettings(input);
  const p=store.project; const before=JSON.stringify(p); const filePath=store.filePath;
  const at=snapFrame(Math.max(0,options?.start ?? store.playhead),p.fps);
  const replacing=options?.replaceClipId ? p.clips.find(c=>c.id===options.replaceClipId) : undefined;
  if(options?.replaceClipId && (!replacing?.openDesignMotion || replacing.openDesignMotion.presetId!==settings.presetId || p.videoTracks.find(t=>t.id===replacing.trackID)?.locked)) throw new Error('Motion clip no longer exists or track is locked');
  const video=await renderCodeMotionVideo(projectOpenDesignSpec(store,settings,p.width,p.height,p.fps));
  const asset=await probeMediaAsset(video.filePath);
  if (store.filePath!==filePath || store.project!==p || JSON.stringify(store.project)!==before) throw new Error('Project changed while rendering; retry the operation');
  const draft=cloneProject(p);
  const existing=draft.assets.find(a=>a.path===asset.path);
  const useAsset=existing??asset;
  if(!existing) draft.assets.push(asset);
  let clipId:string;
  if(replacing) {
    const clip=draft.clips.find(c=>c.id===replacing.id)!;
    const duration=snapFrame(video.duration,p.fps);
    if(draft.clips.some(c=>c.id!==clip.id&&c.trackID===clip.trackID&&c.start<clip.start+duration-1e-6&&clipEnd(c)>clip.start+1e-6)) throw new Error('Updated motion overlaps another clip. Move that clip or shorten duration.');
    Object.assign(clip,{assetID:useAsset.id, sourceStart:0,duration,speed:1,openDesignMotion:settings});
    delete clip.ramp; delete clip.reversedFrom; delete clip.reversed; delete clip.freeze;
    clipId=clip.id;
  } else {
    const track=addTrack(draft,'video');
    const audioTrack=draft.audioTracks[0]??addTrack(draft,'audio');
    const clip=makeClipsForAsset(draft,useAsset,at,track.id,audioTrack.id,0,video.duration).find(c=>c.kind!=='audio');
    if(!clip) throw new Error('Could not create motion clip');
    delete clip.linkID; clip.openDesignMotion=settings; draft.clips.push(clip); clipId=clip.id;
  }
  store.replaceProject(draft,true,{role:'Motion',actor:'Resource Library',label:'OpenDesign Motion: '+settings.title,toolName:'render_code_motion'});
  return {snapshot:store.snapshot(),clipId};
}
