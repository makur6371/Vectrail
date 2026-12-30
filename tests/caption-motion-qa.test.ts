import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {describe,it,expect} from 'vitest';
import {captionMotionPresets} from '../src/shared/captionMotionPresets';
import {openDesignCodeMotionSpec} from '../src/shared/openDesignPresets';
import {createResourceValues,getResourcePreset} from '../src/shared/editingResourceCatalog';
import {previewCodeMotionFrames,renderCodeMotionVideo} from '../src/main/engine/codeMotion';
import {FFMPEG_BIN,FFPROBE_BIN} from '../src/main/engine/ffmpeg';
import {ProjectStore} from '../src/main/state';
import {createEmptyProject} from '../src/shared/project';
import {callMCPTool} from '../src/main/mcp/tools';
const exec = promisify(execFile);
describe('Original transparent kinetic caption overlays',()=>{
 it('registers eight silent, editable, discoverable overlays',()=>{
  expect(captionMotionPresets.length).toBe(8);
  for (const p of captionMotionPresets) {
    const r=getResourcePreset(p.id)!;const v=createResourceValues(r);
    expect(r.visualIntents).toContain('opinion');
    expect(r.route).toBe('renderOpenDesignMotion');
    const s=openDesignCodeMotionSpec({presetId:p.id,title:v.title,subtitle:v.subtitle,accentColor:v.primary,duration:1.5},360,640,12);
    expect(s.transparent).toBe(true);expect(s.html).toContain('__vectrailSeek');expect(s.html).not.toMatch(/https?:\/\/|Math\.random\(|Date\.now\(/);
  }
 });
 it('renders real transparent media, previews via MCP and can place and undo an editable timeline overlay',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-caption-qa-'));
  const prior=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
  try {
   for(const [i,p] of captionMotionPresets.entries()){
    const r=getResourcePreset(p.id)!;const v=createResourceValues(r);
    const width=i%2?640:360,height=i%2?360:640;
    const params={presetId:p.id,title:v.title,subtitle:v.subtitle,accentColor:v.primary,duration:1.5,themeId:v.themeId};
    const spec=openDesignCodeMotionSpec(params,width,height,12);
    const preview=await previewCodeMotionFrames(spec,[.2,.7,1.2]);expect(preview.base64.length,p.id).toBeGreaterThan(500);
    fs.writeFileSync(path.join(root,p.id+'.jpg'),Buffer.from(preview.base64,'base64'));
    const vid=await renderCodeMotionVideo(spec);
    const data=JSON.parse((await exec(FFPROBE_BIN,['-v','error','-show_streams','-of','json',vid.filePath],{windowsHide:true})).stdout);
    expect(data.streams.length).toBe(1);expect(data.streams[0]).toMatchObject({codec_name:'vp9',width,height});expect(data.streams[0].tags?.alpha_mode).toBe('1');
    const decoded=await exec(FFMPEG_BIN,['-v','error','-c:v','libvpx-vp9','-ss','0.7','-i',vid.filePath,'-frames:v','1','-f','rawvideo','-pix_fmt','rgba','-'],{encoding:'buffer',maxBuffer:width*height*4+1000,windowsHide:true});
    const px=decoded.stdout as Buffer;expect(px.length).toBe(width*height*4);expect(px[3]).toBe(0);
    let visible=0;for(let k=3;k<px.length;k+=4)if(px[k]>128)visible++;
    expect(visible,p.id).toBeGreaterThan(200);expect(visible,p.id).toBeLessThan(width*height*.38);
   }
   const id='od_caption_zoom_shake',store=new ProjectStore();store.replaceProject(createEmptyProject(360,640,12),false);
   const v=createResourceValues(getResourcePreset(id)!); const before=JSON.stringify(store.project);
   const args={resource_id:id,start:0,parameters:{title:v.title,subtitle:v.subtitle,duration:1.5,themeId:v.themeId,primary:v.primary}};
   const preview=await callMCPTool('preview_editing_resource',args,store);expect(preview.some(b=>b.type==='image')).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
   const result=await callMCPTool('apply_editing_resource',args,store);const msg=result.find(b=>b.type==='text');expect(msg?.type==='text'&&JSON.parse(msg.text).ok).toBe(true);
   const clip=store.project.clips.find(c=>c.openDesignMotion?.presetId===id);expect(clip?.openDesignMotion?.title).toBe(v.title);
   const withCaption=JSON.stringify(store.project);
   const sound=await callMCPTool('apply_editing_resource',{resource_id:'impact',start:0.167,parameters:{gain:-20}},store);
   const response=sound.find(b=>b.type==='text');expect(response?.type==='text'&&JSON.parse(response.text).ok).toBe(true);
   expect(store.project.clips.length).toBeGreaterThan(1);
   expect(store.undo()).toBe(true);expect(JSON.stringify(store.project)).toBe(withCaption);
   expect(store.undo()).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
   console.log('CAPTION_MOTION_QA_DIR',root);
  } finally {if(prior===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prior}
 },240000);
});
