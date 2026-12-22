import { describe, expect, it } from 'vitest';
import { runInNewContext } from 'node:vm';
import { openDesignProductPresets } from '../src/shared/openDesignProductMotion';
function render(html: string) {
 const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g));
 expect(scripts).toHaveLength(1);
 const trace: unknown[][] = [];
 const ctx = new Proxy({ measureText: (s: string) => ({width: s.length*21}), createRadialGradient: () => ({addColorStop: (...a:unknown[])=>trace.push(['gradient',...a])}) } as Record<string, unknown>, {
   get(target,key) { return key in target ? target[String(key)] : (...args:unknown[])=>trace.push([key,...args]); },
   set(_target,key,value){trace.push([key,value]);return true;}
 });
 const window: { __vectrailSeek?: (t:number)=>void } = {};
 const cv={ width:0,height:0,getContext:()=>ctx };
 runInNewContext(scripts[0][1],{window,document:{getElementById:()=>cv}});
 const seek=(t:number)=>{trace.length=0;window.__vectrailSeek!(t);return JSON.stringify(trace)};
 return {seek,cv};
}
describe('OpenDesign product motion independent vector presets',()=>{
 it('offers fourteen distinct render builders',()=>{
   expect(openDesignProductPresets).toHaveLength(14);
   expect(new Set(openDesignProductPresets.map(x=>x.id)).size).toBe(14);
 });
 for(const p of openDesignProductPresets) it(p.id+' renders absolute time and safe parameters for landscape and portrait',()=>{
  for(const [width,height] of [[1920,1080],[1080,1920]]) {
   const html=p.build({width,height,duration:8,title:'A <script>alert(1)</script> title',subtitle:'A & B',accentColor:'#abcdef'});
   expect(html).not.toContain('<script>alert(1)</script>');
   const {seek,cv}=render(html);
   expect(cv.width).toBe(width); expect(cv.height).toBe(height);
   const first=seek(2),next=seek(6);
   expect(next).not.toEqual(first); expect(seek(2)).toEqual(first);
   expect(seek(0)).toEqual(seek(-2)); expect(seek(10)).toEqual(seek(8));
  }
 });
 it('validates accent and numeric parameters',()=>{
  const html=openDesignProductPresets[0].build({width:NaN,height:Infinity,duration:-5,title:'',subtitle:'',accentColor:'url(https://evil.example)'});
  expect(html).not.toContain('evil.example');
  const {cv}=render(html); expect(cv.width).toBe(1920);expect(cv.height).toBe(1080);
 });
});

import { previewCodeMotionFrames, renderCodeMotionVideo } from '../src/main/engine/codeMotion';
import { existsSync } from 'node:fs';
it('real editor engine renders the product launch as preview frames and MP4', async()=>{
 const p=openDesignProductPresets[0];
 const spec={width:320,height:180,duration:.8,title:'Product update',subtitle:'New layout',accentColor:'#5be3b0'};
 const motion={template:'custom_html' as const, width:320,height:180,duration:.8,fps:10,html:p.build(spec)};
 const preview=await previewCodeMotionFrames(motion,[.08,.4,.65]);
 expect(preview.base64.length).toBeGreaterThan(2000);
 const video=await renderCodeMotionVideo(motion);
 expect(existsSync(video.filePath)).toBe(true);
 expect(video.width).toBe(320);
 expect(video.height).toBe(180);
},90000);

import { execFileSync } from 'node:child_process';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
function pixelStats(base64: string,width:number,height:number) {
 const tileW=480, tileH=Math.max(90,Math.round(tileW*height/width/2)*2), totalW=tileW*3;
 const bytes=execFileSync(FFMPEG_BIN,['-hide_banner','-v','error','-i','pipe:0','-f','rawvideo','-pix_fmt','rgb24','-'],{input:Buffer.from(base64,'base64'),maxBuffer:32*1024*1024,windowsHide:true});
 expect(bytes.length).toBe(totalW*tileH*3);
 const palettes=Array.from({length:3},()=>new Set<number>());
 let changed=0;
 for(let y=0;y<tileH;y+=3)for(let x=0;x<tileW;x+=3){
   const first=(y*totalW+x)*3,last=first+tileW*2*3;
   for(let t=0;t<3;t++){
      const i=first+t*tileW*3;
      palettes[t].add(((bytes[i]>>4)<<8)|((bytes[i+1]>>4)<<4)|(bytes[i+2]>>4));
   }
   if(Math.abs(bytes[first]-bytes[last])+Math.abs(bytes[first+1]-bytes[last+1])+Math.abs(bytes[first+2]-bytes[last+2])>28)changed++;
 }
 return {palette:palettes.map(p=>p.size),changed};
}
describe('real Chromium product preset pixels (not merely successful file creation)',()=>{
 for(const p of openDesignProductPresets)it(p.id+' visible and changing over seeks',async()=>{
  for(const [width,height] of [[320,180],[180,320]]) {
   const input={width,height,duration:2,title:'A < B & C',subtitle:'A real timeline',accentColor:'#5BE3B0',dark:true};
   const frame=await previewCodeMotionFrames({template:'custom_html',width,height,duration:2,fps:10,html:p.build(input)},[.4,1,1.6]);
   const stats=pixelStats(frame.base64,width,height);
   expect(Math.min(...stats.palette)).toBeGreaterThan(6);
   expect(stats.changed).toBeGreaterThan(15);
  }
 },60000);
});

describe('custom design system and trusted local image material',()=>{
 it('accepts only fixed hex theme tokens and authorized image data URL shape',()=>{
   const p=openDesignProductPresets.find(p=>p.id==='od_product_warm_grain')!;
   const input={width:320,height:180,duration:2,title:'Title',subtitle:'Subtitle',accentColor:'#234567'};
   const html=p.build({...input,themeTokens:{background:'#ABCDEF',surface:'#112233',text:'#334455',muted:'#445566',accentSecondary:'#556677',border:'#667788'},
     imageDataUrl:'data:image/png;base64,AA=='});
   expect(html).toContain('#ABCDEF');expect(html).toContain('#112233');expect(html).toContain('#334455');expect(html).toContain('#445566');expect(html).toContain('#556677');expect(html).toContain('#667788');
   expect(html).toContain('<img id="od-image"');
   expect(p.build({...input,themeTokens:{background:'url(https://evil.example)'},imageDataUrl:'https://evil.example/x.png'})).not.toContain('evil.example');
   expect(p.build({...input,imageDataUrl:'data:image/svg+xml;base64,AAAA'})).not.toContain('<img id="od-image"');
   expect(p.build({...input,imageDataUrl:'data:image/png;base64,AAAA" onload="alert(1)'})).not.toContain('alert(1)');
 });
 for(const id of ['od_product_promo','od_product_light_leak','od_product_warm_grain'])it(id+' actually uses local image in rendered pixels',async()=>{
   const p=openDesignProductPresets.find(x=>x.id===id)!;
   const png=execFileSync(FFMPEG_BIN,['-hide_banner','-v','error','-f','lavfi','-i','color=c=red:s=32x32','-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1'],{windowsHide:true});
   const input={width:320,height:180,duration:2,title:'Title',subtitle:'Subtitle',accentColor:'#5BE3B0'};
   const render=async(imageDataUrl?:string)=>previewCodeMotionFrames({template:'custom_html',width:320,height:180,duration:2,fps:10,html:p.build({...input,imageDataUrl})},[.4,1,1.6]);
   const first=await render(), image=await render('data:image/png;base64,'+png.toString('base64'));
   expect(image.base64).not.toEqual(first.base64);
   expect(pixelStats(image.base64,320,180).changed).toBeGreaterThan(15);
 },60000);
});
