import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { encodeRgbaPng } from '../src/main/engine/boardGenerator';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { ProjectStore } from '../src/main/state';
import { applyResourcePreset, createResourceValues } from '../src/renderer/components/EditingResourceLibrary';
import { ResourcePreview } from '../src/renderer/components/ResourcePreview';
import { searchResourcePresets } from '../src/renderer/components/resourceCatalog';
import { createEmptyProject } from '../src/shared/project';
import { dataExplainerScene, DATA_COLORS, DATA_EXPLAINER_ID } from '../src/shared/referenceDataExplainer';

const run=promisify(execFile);
const preset=searchResourcePresets('graphic','数据 双柱').find(x=>x.id===DATA_EXPLAINER_ID)!;
describe('native data explainer resource', () => {
  it('uses a finite, duration-relative sequence and handles zero data', () => {
    const s=dataExplainerScene({duration:2,values:[0,-1],colors:['bad','#557799']},1080,1920,24);
    expect(s.bars.map(x=>x.height)).toEqual([0,0]);
    expect(s.bars[0].color).toEqual(DATA_COLORS.mint);
    expect(s.bars[1].color).toEqual('#557799');
    expect(s.bars[0].at+s.travel).toBeLessThan(s.bars[1].at);
    expect(s.captionAt).toBeLessThan(s.duration);
    expect(s.delta).toEqual('0');
  });
  it('appears in 图文组件 with a preview which needs no project mutation', () => {
    const p=createEmptyProject(540,960,24);
    expect(preset).toBeTruthy();
    expect(createResourceValues(preset).assetId).toEqual('');
    const snapshot=JSON.stringify(p);
    const svg=renderToStaticMarkup(createElement(ResourcePreview,{preset,zh:true,compact:true}));
    expect(svg).toContain('两组之差');
    expect(svg).toContain('+26');
    expect(JSON.stringify(p)).toEqual(snapshot);
  });
  it('applies via resource dispatcher and exports the sequential heights, timed difference and circular presenter', async () => {
    const previous=process.env.VECTRAIL_CACHE_DIR;
    const demo=process.env.VECTRAIL_DATA_EXPLAINER_DEMO;
    const tmp=demo||mkdtempSync(path.join(os.tmpdir(),'vectrail-explainer-'));
    if(demo) mkdirSync(tmp,{recursive:true});
    process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'cache');
    try {
      const app=new ProjectStore();
      const w=demo?540:270, h=demo?960:480;
      const seed=createEmptyProject(w,h,24);
      seed.settingsLocked=true;
      app.replaceProject(seed,false);
      const portrait=path.join(tmp,'original-avatar.png');
      const size=128,rgb=Buffer.alloc(size*size*4);
      for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
        const ellipse=(cx:number,cy:number,rx:number,ry:number)=>((x-cx)/rx)**2+((y-cy)/ry)**2<1;
        const v=ellipse(65,66,28,33)?[242,172,137]:ellipse(64,65,34,41)?[26,46,62]:ellipse(65,129,49,30)?[31,105,118]:[127,84,161];
        const at=(y*size+x)*4; rgb[at]=v[0]; rgb[at+1]=v[1]; rgb[at+2]=v[2]; rgb[at+3]=255;
      }
      writeFileSync(portrait,encodeRgbaPng(size,size,rgb));
      const [asset]=await app.importFiles([portrait]);
      const original=JSON.stringify(app.project);
      const mutateProject=vi.fn(async (next, undo)=>{app.replaceProject(next,undo);return {project:app.project};});
      vi.stubGlobal('window',{vectrail:{getSnapshot:async()=>({project:app.project,uiState:{selectedIds:[]},playhead:0}),mutateProject}});
      const vals={...createResourceValues(preset),duration:5,title:'同一预算，两种结果',leftValue:36,rightValue:62,assetId:asset.id};
      const result=await applyResourcePreset(preset,vals,true);
      expect(mutateProject).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(seed.clips)).toEqual('[]');
      expect(JSON.stringify(app.project)).not.toEqual(original);
      expect(app.project.clips.find(c=>c.id===result.clipId)?.text?.string).toEqual(vals.title);
      const bars=app.project.clips.filter(c=>c.kind==='solid'&&c.transform?.keyframes?.length===2);
      expect(bars).toHaveLength(2);
      expect(bars[0].start).toBeLessThan(bars[1].start);
      expect(app.project.clips.find(c=>c.text?.string==='+26')!.start).toBeGreaterThan(bars[1].start);
      expect(app.project.clips.some(c=>c.kind==='image'&&c.mask?.shape==='circle')).toBe(true);
      const target=path.join(tmp,'Vectrail-data-explainer.mp4');
      const exported=await app.exports.startExport(app.project,{format:'video',shape:'original',height:h,codec:'h264',
        quality:'web',includeAudio:false,reframeX:.5,reframeY:.5,rangeOnly:false},target);
      expect(exported.status,exported.error).toEqual('done');
      const frame=async (time:string)=>{
        const {stdout}=await run(FFMPEG_BIN,['-v','error','-ss',time,'-i',target,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'],
          {encoding:'buffer',maxBuffer:4*1024*1024,windowsHide:true});
        expect(stdout.length).toEqual(w*h*3);
        return (x:number,y:number)=>{const k=(Math.floor(y*h)*w+Math.floor(x*w))*3;return [...stdout.subarray(k,k+3)];};
      };
      const before=await frame('.6'.replace(/^\./,'0.'));
      const middle=await frame('1.45');
      const settle=await frame('3');
      const isMint=([r,g,b]:number[])=>g-r>70&&g-b>25;
      const isGold=([r,g,b]:number[])=>r>180&&g>140&&b<146&&r-g>27;
      expect(isMint(before(.517,.57))).toBe(false);
      expect(isMint(middle(.517,.57))).toBe(true);
      expect(isGold(middle(.763,.57))).toBe(false);
      expect(isGold(settle(.763,.42))).toBe(true);
      expect(isGold(settle(.763,.74))).toBe(false);
      const goldFooter=(f:typeof before)=> {
        let n=0;
        for(let y=86;y<95;y++) for(let x=48;x<88;x++) if(isGold(f(x/100,y/100)))n++;
        return n;
      };
      expect(goldFooter(middle)).toEqual(0);
      expect(goldFooter(settle)).toBeGreaterThan(1);
      expect(settle(.195,.64)[0]).toBeGreaterThan(160);
      expect(settle(.31,.70)[0]).toBeLessThan(100);
      if(demo) console.log(target);
    } finally {
      vi.unstubAllGlobals();
      if(previous===undefined) delete process.env.VECTRAIL_CACHE_DIR;
      else process.env.VECTRAIL_CACHE_DIR=previous;
      if(!demo) {
        const resolved=path.resolve(tmp);
        if(path.dirname(resolved)!==path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith('vectrail-explainer-'))
          throw new Error('Refusing to clean data explainer fixture outside the test temp directory');
        rmSync(resolved,{recursive:true,force:true});
      }
    }
  },90000);
});

