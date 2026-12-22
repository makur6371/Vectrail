import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { encodeRgbaPng } from '../src/main/engine/boardGenerator';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { ProjectStore } from '../src/main/state';
import { createEmptyProject, createSolidClip, projectDuration } from '../src/shared/project';
import { appendJackTemplate, jackColumnGeometry } from '../src/shared/referenceJack';

const run = promisify(execFile);
describe('Jack reference resources', () => {
  it('adds separate, proportional bar segments, editable labels and a true difference', () => {
    const p = createEmptyProject(1080,1920,24);
    createSolidClip(p,'#000000',0,10);
    const { project, firstClipId } = appendJackTemplate(p,{
      kind:'split-bars', start:2.25, duration:4, leftValue:40, rightValue:80, leftLabel:'Baseline', rightLabel:'New',
    }, false);
    expect(p.clips).toHaveLength(1);
    expect(project.clips.find(c => c.id===firstClipId)?.start).toBeCloseTo(2.25);
    expect(project.clips.some(c=>c.text?.string==='+40')).toBe(true);
    expect(project.clips.some(c=>c.text?.string==='Baseline')).toBe(true);
    expect(project.clips.some(c=>c.text?.string==='New')).toBe(true);
    const bars = project.clips.filter(c => c.transform?.scaleX === .267);
    expect(bars).toHaveLength(8);
    const sum = (side: number) => bars.filter(c => Math.sign(c.transform!.x) === side)
      .reduce((acc,c) => acc + c.transform!.scaleY!, 0);
    expect(sum(1)).toBeGreaterThan(sum(-1));
    expect(bars[3].start).toBeGreaterThan(bars[0].start);
    expect(project.clips.slice(1).every(c => c.start+c.duration <= 6.25 + 1e-5)).toBe(true);
    expect(jackColumnGeometry(0,0)).toEqual({ baseline:.81, leftHeight:0, rightHeight:0 });
  });

  it('creates three standalone role cards with separately editable arrow layers', () => {
    const p = createEmptyProject(1080,1920,24);
    const {project}=appendJackTemplate(p,{kind:'flow',leftLabel:'One',rightLabel:'Two',thirdLabel:'Three'},false);
    const words=project.clips.map(c=>c.text?.string);
    expect(words).toEqual(expect.arrayContaining(['One','Two','Three','▶','▲']));
    expect(project.clips.filter(c=>c.text?.string==='▲')[0].start).toBeGreaterThan(project.clips.filter(c=>c.text?.string==='▶')[0].start);
    expect(projectDuration(project)).toBeCloseTo(5);
    expect(project.assets).toHaveLength(0);
  });

  it('exports both scenes, validates split and chart colors and accepts a portrait insert', async () => {
    const env = process.env.VECTRAIL_CACHE_DIR;
    const demo = process.env.VECTRAIL_JACK_DEMO;
    const tmp = demo || mkdtempSync(path.join(os.tmpdir(),'vectrail-jack-'));
    if(demo) mkdirSync(demo,{recursive:true});
    process.env.VECTRAIL_CACHE_DIR = path.join(tmp,'cache');
    try {
      const app=new ProjectStore();
      const w=demo?540:270, h=demo?960:480;
      const seed=createEmptyProject(w,h,24);
      seed.settingsLocked=true;
      app.replaceProject(seed,false);
      const insert=path.join(tmp,'illustration.png');
      if (demo) {
        // An original illustrated avatar rather than any creator footage.
        const size=240, rgba = Buffer.alloc(size*size*4);
        const circle=(x:number,y:number,cx:number,cy:number,rx:number,ry:number)=>((x-cx)/rx)**2+((y-cy)/ry)**2<1;
        for (let y=0;y<size;y++) for(let x=0;x<size;x++) {
          let v=[35,46,67];
          if (circle(x,y,120,240,102,91)) v=[91,130,116];
          if (circle(x,y,121,103,66,77)) v=[52,35,36];
          if (circle(x,y,122,111,58,63)) v=[233,166,102];
          if (circle(x,y,108,64,45,23) || circle(x,y,89,82,34,15)) v=[54,38,36];
          if (circle(x,y,104,111,4,4) || circle(x,y,145,111,4,4)) v=[52,41,46];
          if (circle(x,y,126,140,13,2.5)) v=[126,65,55];
          const p=(y*size+x)*4; rgba[p]=v[0]; rgba[p+1]=v[1]; rgba[p+2]=v[2]; rgba[p+3]=255;
        }
        writeFileSync(insert, encodeRgbaPng(size,size,rgba));
      } else {
        await run(FFMPEG_BIN,['-y','-v','error','-f','lavfi','-i','color=c=orange:s=120x120','-frames:v','1',insert],{windowsHide:true});
      }
      const [asset] = await app.importFiles([insert]);
      const {project}=appendJackTemplate(app.project,{kind:'split-bars',title:'同一指标，两种结果',duration:3,
        leftValue:64,rightValue:88,presenterAssetId:asset.id},true);
      const flow=appendJackTemplate(project,{kind:'flow',title:'从需求到交付',duration:3,presenterAssetId:asset.id},true).project;
      app.replaceProject(flow,true);
      const target=path.join(tmp,'Vectrail-Jack-presets.mp4');
      const result=await app.exports.startExport(app.project,{format:'video',shape:'original',height:h,codec:'h264',
        quality:'web',includeAudio:false,reframeX:.5,reframeY:.5,rangeOnly:false},target);
      expect(result.status,result.error).toBe('done');
      const frame = async (t: string) => {
        const {stdout}=await run(FFMPEG_BIN,['-v','error','-ss',t,'-i',target,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'],
          {encoding:'buffer',maxBuffer:4*1024*1024,windowsHide:true});
        return (x: number,y: number)=>{const index=(Math.floor(y*h/480)*w+Math.floor(x*w/270))*3; return [...stdout.subarray(index,index+3)];};
      };
      const first=await frame('1.7');
      const [,g1,b1]=first(12,145), [r2,g2,b2]=first(250,145);
      expect(b1-g1).toBeGreaterThan(40);
      expect(g2-r2).toBeGreaterThan(50);
      expect(g2-b2).toBeGreaterThan(10);
      const [r3,g3,b3]=first(135,138);
      expect(r3-b3).toBeGreaterThan(70);
      expect(g3-b3).toBeGreaterThan(45);
      const second=await frame('5');
      expect(Math.min(...second(12,145))).toBeGreaterThan(210);
      if(demo) console.log(target);
    } finally {
      if(env===undefined) delete process.env.VECTRAIL_CACHE_DIR;
      else process.env.VECTRAIL_CACHE_DIR=env;
      if(!demo)rmSync(tmp,{recursive:true,force:true});
    }
  },60000);
});
