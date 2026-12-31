import {applyEditingResource} from '../src/main/mcp/resourceTools';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {describe,it,expect} from 'vitest';
import {editorialMotionPresets,editorialImagePresetIds} from '../src/shared/editorialMotionPresets';
import {getResourcePreset,resourcePresets} from '../src/shared/editingResourceCatalog';
import {defaultOpenDesignTheme} from '../src/shared/openDesignPresets';
import {ProjectStore} from '../src/main/state';
import {createEmptyProject} from '../src/shared/project';
import {callMCPTool} from '../src/main/mcp/tools';
import {encodeRgbaPng} from '../src/main/engine/boardGenerator';
import {FFPROBE_BIN,FFMPEG_BIN} from '../src/main/engine/ffmpeg';
const exec=promisify(execFile);
const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-editorial-qa-'));
async function call(tool:string,args:Record<string,unknown>,store:ProjectStore){
 const blocks=await callMCPTool(tool,args,store);
 const t=blocks.find(b=>b.type==='text');
 return {blocks,json:t?.type==='text'?JSON.parse(t.text):undefined};
}
describe('Editorial reference resource QA',()=>{
 it('discovers all 10 editorial resources, previews, applies via real MCP, exports and undoes each',async()=>{
  const previous=process.env.VECTRAIL_CACHE_DIR;
  process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
  const filenames:string[]=[];
  try{
   const img=Buffer.alloc(96*64*4);
   for(let y=0;y<64;y++)for(let x=0;x<96;x++){
    const k=(y*96+x)*4;img[k]=50+x*2;img[k+1]=60+y*2;img[k+2]=200-x;img[k+3]=255;
   }
   const still=path.join(root,'sample.png');fs.writeFileSync(still,encodeRgbaPng(96,64,img));
   expect(resourcePresets.length).toBe(124);
   const titles=['AI 创作','三屏开场','作品回顾','双语排版','创意揭幕','一键动效','案例展墙','工程目录','对照折页','审片标注'];
   for(const [index,preset] of editorialMotionPresets.entries()){
    const entry=getResourcePreset(preset.id)!;
    expect(entry.mcpReady).toBe(true);
    expect(entry.previewFidelity).toBe('rendered');
    const store=new ProjectStore();store.replaceProject(createEmptyProject(640,360,12),false);
    const [asset]=await store.importFiles([still]);
    const imageParam=(editorialImagePresetIds as readonly string[]).includes(preset.id)?{assetId:asset.id}:{};
    const theme=defaultOpenDesignTheme(preset.id);
    const args={resource_id:preset.id,start:0,parameters:{title:titles[index],subtitle:preset.id==='od_editorial_folder_index'?'脚本|素材|预览|成片':preset.id==='od_editorial_accordion'?'输入|处理|输出':preset.id==='od_editorial_review_pins'?'12:构图|48:字幕|84:节奏':'MAKUR / MOTION LAB',duration:1.5,themeId:theme.id,primary:theme.tokens.accent,...imageParam}};
    const before=JSON.stringify(store.project);
    const preview=await call('preview_editing_resource',args,store);
    expect(preview.blocks.some(b=>b.type==='image'&&b.data.length>500)).toBe(true);
    expect(JSON.stringify(store.project)).toBe(before);
    const result=preset.id==='od_editorial_metric_wall'?{json:await applyEditingResource(store,args)}:await call('apply_editing_resource',{...args,...(preset.id==='od_editorial_review_pins'?{evidence_refs:[{kind:'user_statement',ref:'Fixture review points: 12:构图|48:字幕|84:节奏'}]}:{})},store);
    expect(result.json.ok).toBe(true);
    const clip=store.project.clips.find(c=>c.openDesignMotion?.presetId===preset.id)!;
    expect(clip.openDesignMotion?.title).toBe(titles[index]);
    const file=store.project.assets.find(a=>a.id===clip.assetID)!.path;
    const {stdout}=await exec(FFPROBE_BIN,['-v','error','-select_streams','v:0','-show_entries','stream=codec_name,width,height,nb_frames','-of','json',file],{windowsHide:true});
    const stream=JSON.parse(stdout).streams[0];expect(stream).toMatchObject({codec_name:'h264',width:640,height:360,nb_frames:'18'});
    const output=path.join(root,preset.id+'.mp4');fs.copyFileSync(file,output);filenames.push(output);
    // Import and render steps do not mutate an existing file; one resource application => one undo.
    expect(store.undo()).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
   }
   const concat=path.join(root,'list.txt');
   fs.writeFileSync(concat,filenames.map(x=>"file '"+x.replace(/\\/g,'/')+"'").join('\n'));
   const demo=path.join(root,'Vectrail-Editorial-Showcase.mp4');
   await exec(FFMPEG_BIN,['-v','error','-f','concat','-safe','0','-i',concat,'-c','copy','-an',demo],{windowsHide:true});
   const {stdout}=await exec(FFPROBE_BIN,['-v','error','-show_entries','stream=codec_type:format=duration','-of','json',demo],{windowsHide:true});
   const probe=JSON.parse(stdout);expect(probe.streams.map((x:any)=>x.codec_type)).toEqual(['video']);expect(Number(probe.format.duration)).toBeCloseTo(15,1);
   console.log('EDITORIAL_SHOWCASE',demo);
  }finally{if(previous===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=previous;}
 },180000);
});
