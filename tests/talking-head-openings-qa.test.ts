import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {describe,it,expect} from 'vitest';
import {talkingHeadOpeningIds} from '../src/shared/talkingHeadOpeningPresets';
import {getResourcePreset,createResourceValues} from '../src/shared/editingResourceCatalog';
import {getVideoDirectorMethod} from '../src/shared/videoDirectorMethods';
import {findBuiltinSkill} from '../src/shared/skillsRegistry';
import {openDesignCodeMotionSpec} from '../src/shared/openDesignPresets';
import {previewCodeMotionFrames,renderCodeMotionVideo} from '../src/main/engine/codeMotion';
import {FFMPEG_BIN,FFPROBE_BIN} from '../src/main/engine/ffmpeg';
import {createEmptyProject} from '../src/shared/project';
import {ProjectStore} from '../src/main/state';
import {callMCPTool} from '../src/main/mcp/tools';
const exec=promisify(execFile);
describe('six opening effects',()=>{
 it('registers six honest compositing choices through human and agent catalogs',()=>{
  expect(talkingHeadOpeningIds).toHaveLength(6);
  const method=getVideoDirectorMethod('five-second-talking-head-opening')!;
  expect(method.resourceCandidates.map(r=>r.id)).toEqual(expect.arrayContaining([...talkingHeadOpeningIds]));
  expect(findBuiltinSkill('director-method-five-second-talking-head-opening')?.content).toContain('而非自动抠像');
  for(const id of talkingHeadOpeningIds){
   const r=getResourcePreset(id)!;expect(r.mcpReady).toBe(true);expect(r.visualIntents).toContain('opinion');
   const v=createResourceValues(r),s=openDesignCodeMotionSpec({presetId:id,title:v.title,subtitle:v.subtitle,accentColor:v.primary,duration:1.5,themeId:v.themeId},360,640,12);
   expect(s.transparent).toBe(true);expect(s.html).not.toMatch(/https?:\/\/|Math\.random\(|Date\.now\(/);
  }
 });
 it('renders every opening as a silent alpha clip, preserves transparency and opens a real MCP preview',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-openings-qa-')),prior=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
  try{
   for(const [i,id] of talkingHeadOpeningIds.entries()){
    const v=createResourceValues(getResourcePreset(id)!);
    const settings={presetId:id,title:'观察画面',subtitle:'先看结果',accentColor:'#FF555C',duration:1.5,themeId:v.themeId};
    for(const [w,h] of [[360,640],[640,360]]){
     const spec=openDesignCodeMotionSpec(settings,w,h,12);
     const preview=await previewCodeMotionFrames(spec,[.25,.65,1.15]);expect(preview.base64.length).toBeGreaterThan(1000);
     fs.writeFileSync(path.join(root,id+'-'+w+'x'+h+'.jpg'),Buffer.from(preview.base64,'base64'));
     if(w===360){
      const video=await renderCodeMotionVideo(spec);
      const probe=JSON.parse((await exec(FFPROBE_BIN,['-v','error','-show_streams','-of','json',video.filePath],{windowsHide:true})).stdout);
      expect(probe.streams.length,id).toBe(1);expect(probe.streams[0]).toMatchObject({codec_name:'vp9',width:w,height:h});expect(probe.streams[0].tags.alpha_mode).toBe('1');
      const bytes=await exec(FFMPEG_BIN,['-v','error','-c:v','libvpx-vp9','-ss','0.65','-i',video.filePath,'-frames:v','1','-f','rawvideo','-pix_fmt','rgba','-'],{encoding:'buffer',maxBuffer:w*h*4+1000,windowsHide:true});
      const px=bytes.stdout as Buffer;let transparent=0,visible=0;for(let j=3;j<px.length;j+=4){if(px[j]<20)transparent++;if(px[j]>40)visible++}
      expect(transparent,id).toBeGreaterThan(w*h*.025);expect(visible,id).toBeGreaterThan(w*h*.025);
      if(i===0)expect(px.length).toBe(w*h*4);
     }
    }
   }
   const store=new ProjectStore();store.replaceProject(createEmptyProject(360,640,12),false);
   const id=talkingHeadOpeningIds[3],v=createResourceValues(getResourcePreset(id)!);
   const before=JSON.stringify(store.project),args={resource_id:id,start:0,parameters:{title:'真实开场',subtitle:'试用窗口',duration:1.5,themeId:v.themeId,primary:'#FF555C'}};
   const preview=await callMCPTool('preview_editing_resource',args,store);expect(preview.some(b=>b.type==='image')).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
   const out=await callMCPTool('apply_editing_resource',args,store),msg=out.find(b=>b.type==='text');expect(msg?.type==='text'&&JSON.parse(msg.text).ok).toBe(true);
   expect(store.project.clips.find(c=>c.openDesignMotion?.presetId===id)?.openDesignMotion?.subtitle).toBe('试用窗口');expect(store.undo()).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
   console.log('OPENINGS_QA_DIR',root);
  }finally{if(prior===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prior}
 },240000);
});
