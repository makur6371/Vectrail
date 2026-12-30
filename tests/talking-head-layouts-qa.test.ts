import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe,it,expect } from 'vitest';
import { appendTalkingHeadLayout,TALKING_HEAD_LAYOUTS,talkingHeadLayoutGeometry } from '../src/shared/talkingHeadLayoutPresets';
import { createEmptyProject } from '../src/shared/project';
import { getResourcePreset,createResourceValues } from '../src/shared/editingResourceCatalog';
import { resourceApplyArguments } from '../src/renderer/components/EditingResourceLibrary';
import { encodeRgbaPng } from '../src/main/engine/boardGenerator';
import { ProjectStore } from '../src/main/state';
import { callMCPTool } from '../src/main/mcp/tools';
import { FFMPEG_BIN,probeMediaAsset } from '../src/main/engine/ffmpeg';

describe('Seven original editable talking-head layouts',()=>{
 it('declares seven distinct geometries with safe rectangles and real inputs',()=>{
  expect(TALKING_HEAD_LAYOUTS).toHaveLength(7);
  for(const [w,h] of [[360,640],[640,360]]){
    const p=createEmptyProject(w,h,24),before=JSON.stringify(p),geometries=new Set<string>();
    for(const d of TALKING_HEAD_LAYOUTS){
      const def=getResourcePreset(d.id)!;
      expect(def.route).toBe('appendTalkingHeadLayout');expect(def.mcpReady).toBe(true);
      const values=createResourceValues(def);
      expect(values.title).toBe(d.title);expect(values.subtitle).toBe(d.subtitle);expect(values.unit).toBe(d.unit);
      const layout=talkingHeadLayoutGeometry(d.id,w,h);geometries.add(JSON.stringify(layout));
      for(const b of Object.values(layout).filter(v=>typeof v==='object') as Array<{x:number;y:number;w:number;h:number}>){
        expect(b.x-b.w/2).toBeGreaterThanOrEqual(-.00001);expect(b.x+b.w/2).toBeLessThanOrEqual(1.00001);
        expect(b.y-b.h/2).toBeGreaterThanOrEqual(-.00001);expect(b.y+b.h/2).toBeLessThanOrEqual(1.00001);
      }
      const next=appendTalkingHeadLayout(p,{id:d.id,start:1,duration:2},true);
      expect(JSON.stringify(p)).toBe(before);expect(next.project.clips.some(c=>c.text?.string.includes('请选择'))).toBe(true);
      expect(next.project.clips.every(c=>c.kind!=='audio')).toBe(true);
      expect(next.project.clips.some(c=>c.id===next.firstClipId)).toBe(true);
    }
    expect(geometries.size).toBe(7);
  }
 });
 it('renders native MCP previews and applies all seven via actual UI arguments with existing real media and one undo',async()=>{
   const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-lujie-test-'));
   // Three original diagnostic visual assets, including a transparent geometric presenter, not reference footage.
   for(const [i,w,h] of [[0,90,160],[1,160,90],[2,90,160]]){
     const buf=Buffer.alloc(w*h*4);
     for(let y=0;y<h;y++)for(let x=0;x<w;x++){
       const off=(y*w+x)*4;
       buf[off]=i===0?240:i===1?55:73;buf[off+1]=i===0?70:i===1?197:90;buf[off+2]=i===0?95:i===1?155:190;
       buf[off+3]=i===0&&(x<24||x>65||y<25||y>135)?0:255;
     }
     fs.writeFileSync(path.join(root,'fixture-'+i+'.png'),encodeRgbaPng(w,h,buf));
   }
   for(const [w,h] of [[360,640],[640,360]]){
     const store=new ProjectStore();store.replaceProject(createEmptyProject(w,h,15),false);
     const [person,visual,background]=await store.importFiles([0,1,2].map(i=>path.join(root,'fixture-'+i+'.png')));
     expect(person&&visual&&background).toBeTruthy();
     expect(person.hasAlpha).toBe(true);expect(store.project.assets.find(a=>a.id===person.id)?.hasAlpha).toBe(true);
     for(const [i,d] of TALKING_HEAD_LAYOUTS.entries()){
       const resource=getResourcePreset(d.id)!;const values=createResourceValues(resource);
       const args=resourceApplyArguments(resource,{...values,title:'真实视觉路径',subtitle:'字幕独立编辑',unit:d.id==='talking_head_spatial_labels'?'甲|乙|丙':'测试标签',assetId:person.id,secondAssetId:visual.id,thirdAssetId:background.id,duration:1.6},0);
       const before=JSON.stringify(store.project);
       // All seven portrait native render routes plus horizontal circle + layered + spatial stress cases.
       if(w<h||[1,2,5].includes(i)){
         const preview=await callMCPTool('preview_editing_resource',{...args,preview_time:1.1},store);
         const img=preview.find(x=>x.type==='image');expect(img?.type).toBe('image');
         if(img?.type==='image')fs.writeFileSync(path.join(root,d.id+'_'+w+'x'+h+'.jpg'),Buffer.from(img.data,'base64'));
         expect(JSON.stringify(store.project)).toBe(before);
       }
       const applied=await callMCPTool('apply_editing_resource',args,store);
       const msg=applied.find(x=>x.type==='text');if(msg?.type!=='text')throw Error('Missing apply result');
       expect(JSON.parse(msg.text).ok).toBe(true);
       expect(store.project.clips.some(c=>c.assetID===visual.id)).toBe(true);
       expect(store.project.clips.some(c=>c.assetID===background.id)).toBe(true);
       if(d.id!=='talking_head_spatial_labels')expect(store.project.clips.some(c=>c.assetID===person.id)).toBe(true);
       expect(store.project.clips.filter(c=>c.kind==='audio')).toHaveLength(0);
       expect(store.project.clips.find(c=>c.text?.string==='字幕独立编辑')).toBeTruthy();
       if(d.id==='talking_head_vertical_stack')expect(store.project.clips.find(c=>c.assetID===person.id)?.mask?.shape).toBe('circle');
       if(d.id==='talking_head_layered_overlap')expect(store.project.clips.find(c=>c.assetID===person.id)?.transform?.cornerRadius).toBe(0);
       if(d.id==='talking_head_spatial_labels'){const starts=store.project.clips.filter(c=>['甲','乙','丙'].includes(c.text?.string??'')).map(c=>c.start);expect(starts).toHaveLength(3);expect(starts[0]).toBeLessThan(starts[1]);expect(starts[1]).toBeLessThan(starts[2]);}
       expect(store.undo()).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
     }
   }
   const ordinaryJpeg=path.join(root,'opaque-jpeg.jpg');
   execFileSync(FFMPEG_BIN,['-v','error','-i',path.join(root,'fixture-1.png'),'-frames:v','1',ordinaryJpeg],{windowsHide:true});
   expect((await probeMediaAsset(ordinaryJpeg)).hasAlpha).toBeUndefined();
   const clipPath=path.join(root,'short-video.mp4');
   execFileSync(FFMPEG_BIN,['-v','error','-f','lavfi','-i','color=c=orange:s=90x160:r=15:d=1','-f','lavfi','-i','sine=frequency=440:duration=1','-shortest','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',clipPath],{windowsHide:true});
   const store=new ProjectStore();store.replaceProject(createEmptyProject(360,640,15),false);
   const [video]=await store.importFiles([clipPath]);const result=appendTalkingHeadLayout(store.project,{id:'talking_head_upper_lower',start:0,duration:2,presenterAssetId:video.id,visualAssetId:video.id});
   expect(result.project.clips.filter(c=>c.assetID===video.id)).toHaveLength(2);
   expect(result.project.clips.filter(c=>c.assetID===video.id).every(c=>c.kind==='video'&&!c.freeze&&c.duration<=video.duration)).toBe(true);
   expect(result.project.clips.filter(c=>c.kind==='audio')).toHaveLength(0);
   expect(result.project.clips.filter(c=>c.text?.string==='素材已结束')).toHaveLength(2);
   console.log('LUJIE_QA_DIR',root);
 },180000);
});


