import fs from 'node:fs';
import { ensureSfxWav } from './sfxGenerator';
import { addTrack, clipEnd, makeClipsForAsset, snapFrame } from '../../shared/project';
import { RESOURCE_SOUNDS, RESOURCE_TRANSITIONS, type ReferenceToolInput, type ReferenceSound } from '../../shared/referenceTools';
import type { ProjectStore } from '../state';

const bounded=(n:unknown,f:number,min:number,max:number) => typeof n==='number' && Number.isFinite(n) ? Math.min(max,Math.max(min,n)):f;
const validSound = (value:unknown): ReferenceSound => RESOURCE_SOUNDS.includes(value as ReferenceSound) ? value as ReferenceSound : 'click';

export function previewReferenceSound(kind: ReferenceSound): string {
  return fs.readFileSync(ensureSfxWav(validSound(kind))).toString('base64');
}

export async function applyReferenceTool(store:ProjectStore,input:ReferenceToolInput) {
  const at=snapFrame(store.playhead,store.project.fps);
  const snd = input.mode==='sound' ? (await store.importFiles([ensureSfxWav(validSound(input.sound))]))[0] : undefined;
  let clipId='';
  store.mutate((p)=>{
    if(input.mode==='transition' || input.mode==='keyframe'){
      const c=p.clips.find(x=>x.id===input.clipId&&(x.kind==='video'||x.kind==='image'||x.kind==='solid'));
      if(!c) throw new Error('先选择一个时间线画面片段。');
      if(p.videoTracks.find(t=>t.id===c.trackID)?.locked) throw new Error('这条视频轨已锁定。');
      if(input.mode==='transition'){
        const from=p.clips.filter(x=>x.trackID===c.trackID&&x.id!==c.id&&x.kind!=='audio'&&x.start<c.start-1e-6)
          .sort((a,b)=>b.start-a.start)[0];
        if(!from || Math.abs(clipEnd(from)-c.start)>.12) throw new Error('选择右侧片段，两段需要在同一轨上相邻。');
        const kind = RESOURCE_TRANSITIONS.includes(input.transition as typeof RESOURCE_TRANSITIONS[number]) ? input.transition! : 'dissolve';
        const duration = bounded(input.duration,.22,.04,Math.min(c.duration/2,from.duration/2,1.6));
        c.transitionIn={kind,duration};
      } else {
        if(c.kind==='solid') throw new Error('请选择图片或视频片段，用于保留实时预览与导出一致。');
        if(c.transform?.keyframes?.length) throw new Error('该片段已有关键帧。为保留手工动画，请选择没有关键帧的片段。');
        const base=c.transform??{x:0,y:0,scale:1,opacity:1,rotation:0};
        const duration=bounded(input.duration,.3,.05,Math.min(c.duration,2));
        const shift = input.motion==='slide_in' ? -.06 : 0;
        const up = input.motion==='fade_in'||input.motion==='slide_in' ? 0 : .028;
        c.transform={...base,keyframes:[
          {time:0,x:base.x+shift,y:base.y+up,opacity:0},
          {time:duration,x:base.x,y:base.y,opacity:base.opacity,easing:'smooth'},
        ]};
      }
      clipId=c.id;
    } else if(input.mode==='pip'){
      const source=p.assets.find(a=>a.id===input.assetId&&a.kind!=='audio');
      if(!source) throw new Error('请选择已导入的视频或图片。');
      const offset=bounded(input.startOffset,0,0,14400);
      const duration=bounded(input.duration,4,.3,60);
      const actual=Math.min(duration,source.kind==='video'?source.duration-offset:duration);
      if(actual<.29) throw new Error('这个素材起点后没有足够的画面。');
      const a=p.audioTracks[0]??addTrack(p,'audio');
      const v=addTrack(p,'video');
      const c=makeClipsForAsset(p,source,at,v.id,a.id,offset,actual).find(x=>x.kind!=='audio')!;
      delete c.linkID;
      const ratio=Math.max(.1,source.width/source.height)||1;
      const short=Math.min(p.width,p.height);
      const diameter=bounded(input.size,.23,.05,.65)*short;
      const circle=input.shape!=='rect';
      const wpx=circle ? diameter / Math.min(1,1/ratio) : Math.min(diameter,.9*p.height*ratio);
      const hx=(circle?diameter:wpx)/(2*p.width);
      const hy=(circle?diameter:wpx/ratio)/(2*p.height);
      const canvasX=bounded(input.x,.85,hx+.01,1-hx-.01);
      const canvasY=bounded(input.y,.38,hy+.01,1-hy-.01);
      const fitW=Math.min(p.width,p.height*ratio);
      c.transform={scale:wpx/fitW,x:canvasX-.5,y:canvasY-.5,opacity:1,rotation:0};
      const border=typeof input.border==='string'&&/^#[a-f0-9]{6}$/i.test(input.border)?input.border:'#ffffff';
      c.mask=input.shape==='rect'
        ? {shape:'rect',x:.5,y:.5,width:1,height:1,feather:.008,borderWidth:3,borderColor:border}
        : {shape:'circle',x:.5,y:.5,width:Math.min(1,1/ratio),height:Math.min(1,ratio),
          feather:.014,borderWidth:4,borderColor:border};
      p.clips.push(c);
      clipId=c.id;
    } else if(input.mode==='sound'){
      if(!snd) throw new Error('未能导入音效。');
      const a=addTrack(p,'audio');
      const c=makeClipsForAsset(p,snd,at,(p.videoTracks[0]??addTrack(p,'video')).id,a.id)[0];
      const target=p.assets.find(x=>x.id===snd.id);
      if(target) target.name='SFX · '+validSound(input.sound);
      c.gainDB=bounded(input.gain,-12,-36,3);
      c.fadeIn=.015;
      c.fadeOut=.04;
      p.clips.push(c);
      clipId=c.id;
    } else throw new Error('未知的剪辑资源。');
  },true);
  return {snapshot:store.snapshot(),clipId};
}

