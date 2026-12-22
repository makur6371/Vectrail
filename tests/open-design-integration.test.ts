import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodeRgbaPng } from '../src/main/engine/boardGenerator';
import { getOpenDesignMotionTheme } from '../src/shared/openDesignMotionThemes';
import { callMCPTool, MCP_TOOL_DEFINITIONS } from '../src/main/mcp/tools';
import { sampleOpenDesignMotionSpec } from '../src/shared/openDesignMotionRuntime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectStore } from '../src/main/state';
import { createEmptyProject, createSolidClip } from '../src/shared/project';
import { openDesignPresets, openDesignCodeMotionSpec, defaultOpenDesignTheme, supportsOpenDesignImage } from '../src/shared/openDesignPresets';
import { resourcePresets, searchResourcePresets } from '../src/renderer/components/resourceCatalog';
import { applyResourcePreset, createResourceValues } from '../src/renderer/components/EditingResourceLibrary';
import { placeOpenDesignMotion, projectOpenDesignSpec, readOpenDesignProjectImage, previewOpenDesignMotion } from '../src/main/engine/openDesignPlacement';
import * as renderer from '../src/main/engine/codeMotion';
import * as ffmpeg from '../src/main/engine/ffmpeg';
import { BUILTIN_VERTICAL_SKILLS } from '../src/shared/skillsRegistry';

const preset=searchResourcePresets('graphic','OpenDesign')[0];
const settings={presetId:preset.id,title:'Demo',subtitle:'Edited',accentColor:'#5511aa',duration:5};
let n=0;
function fixture(){
  const store=new ProjectStore(); store.replaceProject(createEmptyProject(640,360,24),false);
  vi.spyOn(renderer,'renderCodeMotionVideo').mockImplementation(async s=>({filePath:'C:/temp/motion-'+(++n)+'.mp4',width:640,height:360,duration:s.duration!,fps:24,transparent:false,cached:false}));
  vi.spyOn(ffmpeg,'probeMediaAsset').mockImplementation(async p=>({id:'asset-'+n,path:p,name:'Motion',duration:5,width:640,height:360,fps:24,kind:'video',hasAudio:false}));
  return store;
}
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
describe('OpenDesign resource integration',()=>{
  it('adds all searchable graphics and builds actual deterministic HTML without project mutation',()=>{
    expect(openDesignPresets.length).toBeGreaterThanOrEqual(24);expect(resourcePresets).toHaveLength(50+openDesignPresets.length);
    expect(searchResourcePresets('graphic','OpenDesign')).toHaveLength(openDesignPresets.length);
    expect(BUILTIN_VERTICAL_SKILLS.find(s=>s.id==='open-design-code-motion')).toBeTruthy();
    const project=createEmptyProject(640,360,24);const snapshot=JSON.stringify(project);
    for(const preset of openDesignPresets){
      const spec=openDesignCodeMotionSpec({...settings,presetId:preset.id},640,360,24);
      expect(spec.html).toContain('__vectrailSeek');expect(spec.duration).toBe(5);
    }
    expect(JSON.stringify(project)).toBe(snapshot);
  });
  it('exposes real MCP preview dispatch for preset and validated composition without mutating the project',async()=>{
    const store=fixture();const before=JSON.stringify(store.project);
    const preview=vi.spyOn(renderer,'previewCodeMotionFrames').mockImplementation(async spec=>({base64:'mock',times:[0,1],width:spec.width!,height:spec.height!,duration:spec.duration!,transparent:!!spec.transparent}));
    expect(MCP_TOOL_DEFINITIONS.find(t=>t.name==='preview_code_motion')).toBeTruthy();
    await callMCPTool('preview_code_motion',{open_design_preset:preset.id,title:'Test',duration:2},store);
    expect(preview.mock.calls[0][0].html).toContain('__vectrailSeek');
    await callMCPTool('preview_code_motion',{open_design_motion:sampleOpenDesignMotionSpec()},store);
    expect(preview.mock.calls[1][0].html).toContain('__vectrailSeek');
    expect(JSON.stringify(store.project)).toBe(before);
    await expect(callMCPTool('preview_code_motion',{open_design_motion:{id:'bad'}},store)).rejects.toThrow();
    const placed=await callMCPTool('render_code_motion',{open_design_preset:preset.id,title:'Agent',duration:2},store);
    expect(placed[0].type).toBe('text');expect(store.project.clips[0].openDesignMotion?.title).toBe('Agent');
  });
  it('uses different full-palette defaults and custom themes',()=>{
    expect(new Set(openDesignPresets.map(p=>defaultOpenDesignTheme(p.id).id)).size).toBeGreaterThan(4);
    const one=openDesignCodeMotionSpec({...settings,themeId:'paper-editorial'},640,360,24).html!;
    const two=openDesignCodeMotionSpec({...settings,themeId:'night-cinema'},640,360,24).html!;
    expect(one).not.toBe(two);
    expect(one.toLowerCase()).toContain(getOpenDesignMotionTheme('paper-editorial').tokens.background.toLowerCase());
    expect(two.toLowerCase()).toContain(getOpenDesignMotionTheme('night-cinema').tokens.background.toLowerCase());
  });
  it('validates local project-image identifiers and persists selection across re-render',async()=>{
    const store=fixture(),root=fs.mkdtempSync(path.join(os.tmpdir(),'od-image-fixture-'));
    const png=path.join(root,'fixture.png'),bad=path.join(root,'invalid.png');
    try {
      // Known-valid 2x2 opaque PNG created by the local rendering helper.
      fs.writeFileSync(png,encodeRgbaPng(2,2,Buffer.alloc(16,255))); fs.writeFileSync(bad,Buffer.alloc(48,42));
      const img={id:'image-in-project',path:png,name:'Fixture',duration:5,width:2,height:2,fps:24,kind:'image' as const,hasAudio:false};
      store.project.assets.push(img,{...img,path:bad,id:'bad'},{...img,id:'wrong-kind',kind:'video'});
      expect(readOpenDesignProjectImage(store,img.id)).toMatch(/^data:image\/png;base64,/);
      expect(()=>readOpenDesignProjectImage(store,png)).toThrow(/existing project image/);
      expect(()=>readOpenDesignProjectImage(store,'wrong-kind')).toThrow(/existing project image/);
      expect(()=>readOpenDesignProjectImage(store,'bad')).toThrow(/signature/);
      const input={...settings,presetId:'od_product_promo',imageAssetId:img.id};
      expect(supportsOpenDesignImage(input.presetId)).toBe(true);
      expect(projectOpenDesignSpec(store,input,640,360,24).html).toContain('data:image/png;base64,');
      expect(()=>projectOpenDesignSpec(store,{...input,presetId:'od_edu_decision'},640,360,24)).toThrow(/does not accept/);
      const before=JSON.stringify(store.project);
      vi.spyOn(renderer,'previewCodeMotionFrames').mockImplementation(async spec=>({base64:'mock',times:[0],width:spec.width!,height:spec.height!,duration:spec.duration!,transparent:false}));
      await previewOpenDesignMotion(store,input);
      expect(JSON.stringify(store.project)).toBe(before);
      const placed=await placeOpenDesignMotion(store,input,{start:2});
      expect(store.project.clips[0].openDesignMotion?.imageAssetId).toBe(img.id);
      const saved=JSON.parse(JSON.stringify(store.project));
      const reopened=fixture();reopened.replaceProject(saved,false);
      await placeOpenDesignMotion(reopened,{...input,title:'Changed'}, {replaceClipId:placed.clipId});
      expect(reopened.project.clips[0].openDesignMotion?.imageAssetId).toBe(img.id);
    } finally {
      // Only delete this exact generated test fixture files and then remove empty fixture directory.
      fs.rmSync(png,{force:true});fs.rmSync(bad,{force:true});fs.rmdirSync(root);
    }
  });
  it('routes selected resource to the native render bridge with persisted parameters',async()=>{
    const store=fixture();
    const bridge=vi.fn(async (..._args:unknown[])=>({snapshot:store.snapshot(),clipId:'demo'}));
    vi.stubGlobal('window',{vectrail:{getSnapshot:async()=>({...store.snapshot(),playhead:2}),renderOpenDesignMotion:bridge}});
    await applyResourcePreset(preset,{...createResourceValues(preset),title:'Changed',subtitle:'Two',primary:'#123456',duration:7,replaceClipId:'clip'} ,false);
    expect(bridge).toHaveBeenCalledWith(expect.objectContaining({title:'Changed',subtitle:'Two',accentColor:'#123456',duration:7}),{start:2,replaceClipId:'clip'});
  });
  it('places on separate track, retains prior clips and removes everything with one undo',async()=>{
    const store=fixture(); const old=createSolidClip(store.project,'#dddddd',0,10);const before=JSON.stringify(store.project);
    const {clipId}=await placeOpenDesignMotion(store,settings,{start:2});
    const clip=store.project.clips.find(c=>c.id===clipId)!;
    expect(clip.start).toBe(2);expect(clip.trackID).not.toBe(old.trackID);
    expect(clip.openDesignMotion?.title).toBe('Demo');expect(store.project.clips.find(c=>c.id===old.id)?.duration).toBe(10);
    expect(store.undo()).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
  });
  it('retains settings after JSON round trip and replaces clip at same position with one undo',async()=>{
    const store=fixture();const {clipId}=await placeOpenDesignMotion(store,settings,{start:2});
    const saved=JSON.parse(JSON.stringify(store.project));const reopened=fixture();reopened.replaceProject(saved,false);
    const before=JSON.stringify(reopened.project);
    await placeOpenDesignMotion(reopened,{...settings,title:'Changed',duration:3},{replaceClipId:clipId});
    expect(reopened.project.clips).toHaveLength(1);expect(reopened.project.clips[0]).toMatchObject({id:clipId,start:2,duration:3,openDesignMotion:{title:'Changed'}});
    expect(reopened.undo()).toBe(true);expect(JSON.stringify(reopened.project)).toBe(before);
  });
  it('rejects locked track or overlap instead of corrupting neighboring edits',async()=>{
    const store=fixture();const {clipId}=await placeOpenDesignMotion(store,settings,{start:2});
    const clip=store.project.clips[0],track=store.project.videoTracks.find(t=>t.id===clip.trackID)!;
    track.locked=true;await expect(placeOpenDesignMotion(store,settings,{replaceClipId:clipId})).rejects.toThrow(/locked/);
    track.locked=false;createSolidClip(store.project,'#ffffff',7.5,4,track.id);
    const before=JSON.stringify(store.project);
    await expect(placeOpenDesignMotion(store,{...settings,duration:8},{replaceClipId:clipId})).rejects.toThrow(/overlaps/);
    expect(JSON.stringify(store.project)).toBe(before);
  });
});
