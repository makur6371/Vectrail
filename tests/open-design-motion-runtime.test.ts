import { describe, expect, it } from 'vitest';
import vm from 'node:vm';
import { buildOpenDesignMotionHtml, validateOpenDesignMotionSpec, sampleOpenDesignMotionSpec } from '../src/shared/openDesignMotionRuntime';
import { buildCodeMotionHtml } from '../src/shared/codeMotionTemplates';

function evaluate(html: string) {
  type Node = { style: Record<string,string>; children: Node[]; attrs: Record<string,string>; textContent?: string; id?: string; setAttribute: (key:string,val:string)=>void; appendChild: (e:Node)=>void };
  function node():Node {
    const style = {}, children:Node[] = [], attrs:Record<string,string> = {};
    return {style, children, attrs, setAttribute(k,v){attrs[k]=v;}, appendChild(e){children.push(e);}};
  }
  const stage = node(); const window: any = {};
  const document = {getElementById:()=>stage,createElement:node,getAnimations:()=>[]};
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  for (const s of scripts) vm.runInNewContext(s[1], {window,document});
  return {stage,window,scripts};
}
describe('OpenDesign-inspired declarative motion', () => {
  it('uses the existing custom_html bridge and seeks deterministically forwards and backwards',()=>{
    const sample=sampleOpenDesignMotionSpec();
    const scene=buildCodeMotionHtml({template:'custom_html',html:buildOpenDesignMotionHtml(sample),width:sample.width,height:sample.height,duration:sample.duration});
    const {stage,window}=evaluate(scene);
    expect(stage.attrs['data-composition-id']).toBe(sample.id);
    expect(stage.children[2].attrs['data-track-index']).toBe('2');
    expect(stage.children[2].style.visibility).toBe('hidden');
    const frame=(t:number)=>{window.__vectrailSeek(t);return JSON.stringify(stage.children.map(c=>c.style));};
    const a=frame(1.5); expect(stage.children[2].style.visibility).toBe('visible');
    expect(frame(.5)).not.toBe(a);
    expect(frame(1.5)).toBe(a);
    window.__timelines[sample.id].pause(0).seek(1.5);
    expect(window.__timelines[sample.id].time()).toBe(1.5);
    expect(window.__hf.duration).toBe(4);
    window.__hf.seek(4);
    expect(stage.children.every(c=>c.style.visibility==='hidden')).toBe(true);
  });
  it('rejects invalid geometry, unknown instructions, clip bounds and keyframes',()=>{
    const s=sampleOpenDesignMotionSpec();
    expect(()=>validateOpenDesignMotionSpec({...s,clips:[]})).toThrow();
    expect(()=>validateOpenDesignMotionSpec({...s,html:'<script></script>'})).toThrow();
    expect(()=>validateOpenDesignMotionSpec({...s,background:'url(https://example.test)'})).toThrow();
    expect(()=>validateOpenDesignMotionSpec({...s,width:NaN})).toThrow();
    expect(()=>validateOpenDesignMotionSpec({...s,clips:[{...s.clips[0],duration:8}]})).toThrow();
    expect(()=>validateOpenDesignMotionSpec({...s,clips:[s.clips[0],s.clips[0]]})).toThrow();
    const c=s.clips[1];expect(()=>validateOpenDesignMotionSpec({...s,clips:[{...c,frames:[c.frames![1],c.frames![0]]}]})).toThrow();
  });
  it('embeds adversarial text as text, never as executable HTML',()=>{
    const s=sampleOpenDesignMotionSpec();
    s.clips[1].text='</script><script>window.BAD=true</script><b>text</b>';
    const html=buildOpenDesignMotionHtml(s);
    const {stage,window,scripts}=evaluate(html);
    expect(scripts.length).toBe(1);
    expect(window.BAD).toBeUndefined();
    expect(stage.children[1].textContent).toBe(s.clips[1].text);
    expect(html).not.toMatch(/requestAnimationFrame\(|fetch\(|setTimeout\(|performance\.now\(/);
  });
});

import { previewCodeMotionFrames, renderCodeMotionVideo } from '../src/main/engine/codeMotion';
import {FFMPEG_BIN} from '../src/main/engine/ffmpeg';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

it('captures actual Electron preview and FFmpeg video with a timed visible layer',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-od-qa-'));
  const old=process.env.VECTRAIL_CACHE_DIR;
  process.env.VECTRAIL_CACHE_DIR=tmp;
  try {
    const spec=sampleOpenDesignMotionSpec();
    const motion={template:'custom_html' as const,html:buildOpenDesignMotionHtml(spec),width:spec.width,height:spec.height,duration:spec.duration,fps:10,transparent:false};
    const preview=await previewCodeMotionFrames(motion,[.5,2.5]);
    expect(preview.times).toEqual([.5,2.5]); expect(Buffer.from(preview.base64,'base64').length).toBeGreaterThan(1000);
    const rendered=await renderCodeMotionVideo(motion);
    const exec=promisify(execFile);
    // The center of the bar has panel color before its start, green after entry.
    const get=async(t:string)=>{
      const {stdout}=await exec(FFMPEG_BIN,['-v','error','-ss',t,'-i',rendered.filePath,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'],{encoding:'buffer',windowsHide:true,maxBuffer:1024*1024});
      return Array.from(stdout.subarray((210*640+320)*3,(210*640+320)*3+3));
    };
    const before=await get('0.5'),after=await get('2.5');
    expect(after[1]).toBeGreaterThan(before[1]+50);
  } finally {
    if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
},120000);

import { inspectOpenDesignImage, sampleOpenDesignCompositeSpec } from '../src/shared/openDesignMotionRuntime';
it('renders multishapes, progress and a bounded embedded local bitmap, and rejects invalid/animated formats',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-od-shape-qa-'));
  const old=process.env.VECTRAIL_CACHE_DIR;
  process.env.VECTRAIL_CACHE_DIR=tmp;
  try {
    const exec=promisify(execFile);
    const make=async(format:string,mime:string)=>{
      const file=path.join(tmp,'image.'+format);
      await exec(FFMPEG_BIN,['-v','error','-f','lavfi','-i','color=c=red:s=160x90','-frames:v','1','-threads','1',file],{windowsHide:true});
      return 'data:'+mime+';base64,'+fs.readFileSync(file).toString('base64');
    };
    const png=await make('png','image/png'),jpg=await make('jpg','image/jpeg'),webp=await make('webp','image/webp');
    for(const url of [png,jpg,webp])expect(inspectOpenDesignImage(url)).toMatchObject({width:160,height:90});
    expect(()=>inspectOpenDesignImage('https://example.test/a.png')).toThrow();
    expect(()=>inspectOpenDesignImage('C:/private.png')).toThrow();
    expect(()=>inspectOpenDesignImage('data:image/svg+xml;base64,PHN2Zy8+')).toThrow();
    expect(()=>inspectOpenDesignImage(png.replace('image/png','image/jpeg'))).toThrow();
    const b=Buffer.from(png.split(',')[1],'base64');b.writeUInt32BE(100000,16);expect(()=>inspectOpenDesignImage('data:image/png;base64,'+b.toString('base64'))).toThrow();
    const offset=33;const fake=Buffer.concat([b.subarray(0,offset),Buffer.from([0,0,0,0,97,99,84,76,0,0,0,0]),b.subarray(offset)]);
    expect(()=>inspectOpenDesignImage('data:image/png;base64,'+fake.toString('base64'))).toThrow();
    const spec=sampleOpenDesignCompositeSpec(png);
    expect(()=>validateOpenDesignMotionSpec({...spec,clips:[{...spec.clips[0],imageDataUrl:'file:///C:/private.png'}]})).toThrow();
    expect(()=>validateOpenDesignMotionSpec({...spec,clips:Array.from({length:9},(_,i)=>({...spec.clips[0],id:'image-'+i}))})).toThrow('raster budget');
    const progress=spec.clips.find(c=>c.kind==='progress')!;
    expect(()=>validateOpenDesignMotionSpec({...spec,clips:[{...progress,progress:2}]})).toThrow();
    expect(()=>validateOpenDesignMotionSpec({...spec,clips:[{...progress,frames:[{...progress.frames![0],progress:-1}]}]})).toThrow();
    const html=buildOpenDesignMotionHtml(spec);
    const {stage,window}=evaluate(html);
    const capture=(t:number)=>{window.__vectrailSeek(t);return stage.children.at(-1)?.children[0].style.width;};
    const v=capture(2);expect(v).toBe('70%');expect(capture(.5)).not.toBe(v);expect(capture(2)).toBe(v);
    const motion={template:'custom_html' as const,html,width:spec.width,height:spec.height,duration:spec.duration,fps:10,transparent:false};
    const preview=await previewCodeMotionFrames(motion,[.5,2.5]);
    expect(Buffer.from(preview.base64,'base64').length).toBeGreaterThan(1000);
    const rendered=await renderCodeMotionVideo(motion);
    const grab=async(t:string)=>{
      const {stdout}=await exec(FFMPEG_BIN,['-v','error','-ss',t,'-i',rendered.filePath,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'],{encoding:'buffer',windowsHide:true,maxBuffer:1024*1024});
      return (x:number,y:number)=>Array.from(stdout.subarray((y*640+x)*3,(y*640+x)*3+3));
    };
    const before=await grab('0.5'),after=await grab('2.5');
    expect(before(127,90)[2]).toBeGreaterThan(180); // ellipse blue
    expect(before(300,101)[0]).toBeGreaterThan(190);expect(before(300,101)[1]).toBeGreaterThan(190); // divider white
    expect(before(440,90)[1]).toBeLessThan(60);expect(after(440,90)[1]).toBeGreaterThan(130); // arrow appears
    expect(before(460,235)[1]).toBeLessThan(110);expect(after(460,235)[1]).toBeGreaterThan(150); // progress
    expect(after(10,350)[0]).toBeGreaterThan(190);expect(after(10,350)[1]).toBeLessThan(60); // embedded raster
  }finally{
    if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
},120000);
