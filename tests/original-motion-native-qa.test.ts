import {applyEditingResource} from '../src/main/mcp/resourceTools';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {describe,it,expect} from 'vitest';
import {getResourcePreset,createResourceValues} from '../src/shared/editingResourceCatalog';
import {ORIGINAL_MOTION_INPUTS} from '../src/shared/originalMotionInputs';
import {captionMotionIds} from '../src/shared/captionMotionPresets';
import {talkingHeadOpeningIds} from '../src/shared/talkingHeadOpeningPresets';
import {TALKING_HEAD_METRIC_ID} from '../src/shared/talkingHeadMetricPresets';
import {ProjectStore} from '../src/main/state';
import {createEmptyProject} from '../src/shared/project';
import {callMCPTool} from '../src/main/mcp/tools';
import {FFPROBE_BIN} from '../src/main/engine/ffmpeg';
const exec=promisify(execFile);
const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-original-showcase-'));
const values = Object.keys(ORIGINAL_MOTION_INPUTS);
async function call(name:string,args:Record<string,unknown>,store:ProjectStore) {
 const blocks=await callMCPTool(name,args,store);
 const t=blocks.find(b=>b.type==='text');return {blocks,json:t?.type==='text'?JSON.parse(t.text):undefined};
}
describe('Original reference effects native application and silent preview',()=>{
 it('renders every preset via shared editing resource entry point, saves editable parameters, verifies actual video then undoes',async()=>{
  const prev=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
  const checked:string[]=[];
  try{
   for(const id of values){
    const resource=getResourcePreset(id)!;const defaults=createResourceValues(resource); 
    const store=new ProjectStore();store.replaceProject(createEmptyProject(360,640,15),false);
    const args={resource_id:id,start:0,parameters:{title:defaults.title,subtitle:defaults.subtitle,themeId:defaults.themeId,primary:defaults.primary,duration:2.4}};
    const before=JSON.stringify(store.project);
    const preview=await call('preview_editing_resource',args,store);
    expect(preview.blocks.some(b=>b.type==='image'&&b.data.length>500),id).toBe(true);
    expect(JSON.stringify(store.project),id+' preview is read-only').toBe(before);
    // This suite intentionally renders default sample values, not factual Agent output.
    const result={json:await applyEditingResource(store,args)};
    expect(result.json?.ok,id).toBe(true);
    const clip=store.project.clips.find(c=>c.openDesignMotion?.presetId===id)!;
    expect(clip.openDesignMotion).toMatchObject({presetId:id,title:defaults.title,subtitle:defaults.subtitle,themeId:defaults.themeId});
    const asset=store.project.assets.find(a=>a.id===clip.assetID)!;
    const {stdout}=await exec(FFPROBE_BIN,['-v','error','-count_frames','-show_entries','stream=codec_type,codec_name,width,height,nb_read_frames:stream_tags=alpha_mode','-of','json',asset.path],{windowsHide:true});
    const streams=JSON.parse(stdout).streams;
    const transparent=captionMotionIds.includes(id)||talkingHeadOpeningIds.includes(id)||id===TALKING_HEAD_METRIC_ID;
    expect(streams,id).toEqual([expect.objectContaining({codec_type:'video',codec_name:transparent?'vp9':'h264',width:360,height:640,nb_read_frames:'36'})]);
    if(transparent)expect(streams[0].tags?.alpha_mode,id).toBe('1');
    checked.push(id);
    expect(store.undo()).toBe(true);expect(JSON.stringify(store.project),id).toBe(before);
   }
   expect(checked).toEqual(values);
   console.log('ORIGINAL_MOTION_ASSETS_VERIFIED',checked.length,root);
  }finally{if(prev===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prev;}
 },420000);
});
