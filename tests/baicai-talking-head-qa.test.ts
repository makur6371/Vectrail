import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {describe,it,expect} from 'vitest';
import {TALKING_HEAD_METRIC_ID,parseMetricRings} from '../src/shared/talkingHeadMetricPresets';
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
describe('Semantic talking-head quality toolkit',()=>{
 it('strict percentage parsing preserves unknown, exact zero, noninteger and 100; rejects unsupported inputs',()=>{
  expect(parseMetricRings('完播率:0|点击率:8.95%|转化率:?')).toEqual([{label:'完播率',value:0},{label:'点击率',value:8.95},{label:'转化率',value:null}]);
  expect(parseMetricRings('实际比例:100')).toEqual([{label:'实际比例',value:100}]);
  for(const bad of ['','A:101','A:-2','A:2.222','A:?|A:6','A:1|B:2|C:3|D:4','A:8元','A:12|'])expect(parseMetricRings(bad),bad).toBeUndefined();
 });
 it('exposes seven contextual decisions and actual resource IDs through Vectrail skill',()=>{
  const method=getVideoDirectorMethod('semantic-quality-talking-head')!;
  expect(method.resourceCandidates.some(c=>c.id===TALKING_HEAD_METRIC_ID)).toBe(true);
  expect(findBuiltinSkill('director-method-semantic-quality-talking-head')?.content).toContain('set_grade saturation=-100');
  expect(findBuiltinSkill('director-method-semantic-quality-talking-head')?.content).toContain('place_broll');
  expect(findBuiltinSkill('video-style-library')?.content).toContain('semantic-quality-talking-head');
  const r=getResourcePreset(TALKING_HEAD_METRIC_ID)!;expect(r.visualIntents).toContain('comparison');expect(r.mcpReady).toBe(true);
  const v=createResourceValues(r),def=openDesignCodeMotionSpec({presetId:r.id,title:v.title,subtitle:v.subtitle,accentColor:v.primary,duration:1.5},360,640,12);
  expect(def.transparent).toBe(true);expect(def.html).toContain('"value":null');expect(def.html).not.toMatch(/https?:\/\/|Math\.random\(|Date\.now\(/);
 });
 it('renders portrait/landscape transparent ring clips, preserves unfilled alpha and native edit plus undo',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-baicai-qa-')),prior=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
  const v=createResourceValues(getResourcePreset(TALKING_HEAD_METRIC_ID)!);
  try{
    for (const [width,height] of [[360,640],[640,360]]) {
      const params={presetId:TALKING_HEAD_METRIC_ID,title:'可核实测试值',subtitle:'A:12.5|B:50|C:?',accentColor:v.primary,duration:1.5,themeId:v.themeId};
      const spec=openDesignCodeMotionSpec(params,width,height,12);
      const preview=await previewCodeMotionFrames(spec,[.2,.8,1.25]);expect(preview.base64.length).toBeGreaterThan(1000);
      fs.writeFileSync(path.join(root,width+'x'+height+'.jpg'),Buffer.from(preview.base64,'base64'));
      const video=await renderCodeMotionVideo(spec);
      const probe=JSON.parse((await exec(FFPROBE_BIN,['-v','error','-show_streams','-of','json',video.filePath],{windowsHide:true})).stdout);
      expect(probe.streams.length).toBe(1);expect(probe.streams[0]).toMatchObject({codec_name:'vp9',width,height});expect(probe.streams[0].tags.alpha_mode).toBe('1');
      const data=await exec(FFMPEG_BIN,['-v','error','-c:v','libvpx-vp9','-ss','0.8','-i',video.filePath,'-frames:v','1','-f','rawvideo','-pix_fmt','rgba','-'],{encoding:'buffer',maxBuffer:width*height*4+1000,windowsHide:true});
      const px=data.stdout as Buffer;expect(px.length).toBe(width*height*4);expect(px[3]).toBe(0);expect(px[(Math.floor(height*.70)*width+Math.floor(width/2))*4+3]).toBeGreaterThan(128);
    }
    const store=new ProjectStore();store.replaceProject(createEmptyProject(360,640,12),false);
    const before=JSON.stringify(store.project),a={resource_id:TALKING_HEAD_METRIC_ID,start:0,parameters:{title:v.title,subtitle:'真实值:0|未知:?',duration:1.5,themeId:v.themeId,primary:v.primary}};
    const frame=await callMCPTool('preview_editing_resource',a,store);expect(frame.some(b=>b.type==='image')).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
    const output=await callMCPTool('apply_editing_resource',{...a,evidence_refs:[{kind:'user_statement',ref:'Synthetic fixture supplies 真实值:0|未知:?'}]},store);const msg=output.find(b=>b.type==='text');expect(msg?.type==='text'&&JSON.parse(msg.text).ok).toBe(true);
    expect(store.project.clips.find(c=>c.openDesignMotion?.presetId===TALKING_HEAD_METRIC_ID)?.openDesignMotion?.subtitle).toBe('真实值:0|未知:?');
    expect(store.undo()).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
    console.log('BAICAI_QA_DIR',root);
  }finally{if(prior===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prior}
 },150000);
});
