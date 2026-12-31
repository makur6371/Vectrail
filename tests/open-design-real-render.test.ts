import { findTestElectron, testElectronArgs } from './test-electron-runtime';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { openDesignPresets, openDesignCodeMotionSpec } from '../src/shared/openDesignPresets';
import { getOpenDesignMotionTheme } from '../src/shared/openDesignMotionThemes';
import { buildOpenDesignMotionHtml, sampleOpenDesignCompositeSpec } from '../src/shared/openDesignMotionRuntime';
import { openDesignEducationPresets } from '../src/shared/openDesignEducationMotion';
import { previewCodeMotionFrames, renderCodeMotionVideo } from '../src/main/engine/codeMotion';
import { ProjectStore } from '../src/main/state';
import { createEmptyProject } from '../src/shared/project';
import { placeOpenDesignMotion, previewOpenDesignMotion } from '../src/main/engine/openDesignPlacement';
import { FFPROBE_BIN, FFMPEG_BIN } from '../src/main/engine/ffmpeg';
const exec=promisify(execFile);
const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-open-design-qa-'));
const presets=openDesignPresets;
const title='视觉讲解 / A < B & C';
const subtitle='真实场景 | 数据变化 | 下一步行动';
type RenderCase={id:string;width:number;height:number;html:string;expectedColors?:string[]};
const cases:RenderCase[]=presets.flatMap(p=>[[640,360],[360,640]].map(([width,height])=>({id:p.id,width,height,html:openDesignCodeMotionSpec({presetId:p.id,title,subtitle,accentColor:'#79d6a8',duration:4,themeId:'telemetry'},width,height,12).html!})));
for(const p of presets.filter(p=>p.id.startsWith('od_editorial_'))) {
  for(const [width,height] of [[640,360],[360,640]]) {
    const html=openDesignCodeMotionSpec({presetId:p.id,title:p.titleZh,subtitle:'展示 / 讲解 / 实操',accentColor:'',duration:4},width,height,12).html!;
    cases.push({id:'default_'+p.id,width,height,html});
  }
}
const themeCaseIds = ['od_product_promo','od_edu_stat'];
const themeIds = ['paper-editorial','modular-mint','night-cinema','studio-violet'];
for(const presetId of themeCaseIds)for(const themeId of themeIds){
 const theme=getOpenDesignMotionTheme(themeId);
 const width=640,height=360;
 const html=openDesignCodeMotionSpec({presetId,title:'Actual theme content',subtitle:'88% | Example data',duration:4,themeId,accentColor:theme.tokens.accent},width,height,12).html!;
 cases.push({id:'theme_'+presetId+'_'+themeId,width,height,html,expectedColors:[theme.tokens.background,theme.tokens.text]});
}
const imageDataUrl='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAMklEQVR4nGP8oBHAgA1Y9CzAKs7EQCJgGtVABGAUuZSCVeIZ1w2s4kzEmIoMRjUwEAEAH7UF/bgziGYAAAAASUVORK5CYII=';
cases.push({id:'runtime_shapes_image',width:640,height:360,html:buildOpenDesignMotionHtml(sampleOpenDesignCompositeSpec(imageDataUrl))});
describe('OpenDesign real rendering QA',()=>{
  it('captures every preset in two formats; seek frame is byte-identical after backward seek',async()=>{
    const config=cases.map((v,i)=>{ const file=path.join(root,`scene-${i}.html`); fs.writeFileSync(file,v.html); return {id:v.id,width:v.width,height:v.height,file,expectedColors:v.expectedColors}; });
    const worker=path.join(root,'worker.cjs');
    fs.writeFileSync(worker, `
const {app,BrowserWindow,session,nativeImage}=require('electron');const fs=require('fs'),path=require('path'),crypto=require('crypto');
const config=${JSON.stringify(config)},out=${JSON.stringify(root)};
app.setPath('userData',path.join(out,'electron-user')); app.disableHardwareAcceleration(); app.commandLine.appendSwitch('force-device-scale-factor','1'); if(process.platform==='win32'){app.commandLine.appendSwitch('no-sandbox');app.commandLine.appendSwitch('disable-gpu-sandbox');} app.commandLine.appendSwitch('disable-features','RendererCodeIntegrity');
app.whenReady().then(async()=>{const reports=[];
try{session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(details,callback)=>callback({cancel:true}));
for(let i=0;i<config.length;i++){const c=config[i];const win=new BrowserWindow({width:c.width,height:c.height,show:false,frame:false,useContentSize:true,webPreferences:{offscreen:true,backgroundThrottling:false,contextIsolation:true,nodeIntegration:false,sandbox:true}});
const errors=[];win.webContents.on('console-message',(_e,level,msg)=>{ if(level>=3)errors.push(msg); });
let frames=[];
try{await win.loadFile(c.file); await win.webContents.executeJavaScript('document.fonts.ready'); await win.webContents.executeJavaScript('Promise.all(Array.from(document.images).map(i => i.complete ? Promise.resolve() : new Promise(r => { i.onload = r; i.onerror = r; })))');
for(const t of [0.2,1.8,3.6,1.8]){
const bounds=await win.webContents.executeJavaScript(\`(async()=>{if(typeof window.__vectrailSeek!=='function')throw Error('Missing seek');window.__vectrailSeek(\${t});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))));const body=document.body;const nodes=[...document.querySelectorAll('body *')].filter(x=>x.children.length===0&&x.textContent.trim()&&getComputedStyle(x).visibility==='visible'&&Number(getComputedStyle(x).opacity)>0);return {viewport:[innerWidth,innerHeight],body:[body.scrollWidth,body.scrollHeight],doc:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],textOutside:nodes.filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&(r.left<-2||r.top<-2||r.right>innerWidth+2||r.bottom>innerHeight+2);}).map(el=>el.textContent.slice(0,40)).slice(0,12)};})()\`);
// The offscreen compositor can capture the preceding frame while the canvas has already been drawn.
// Wait for the requested frame, and for this full-screen opaque Canvas2D scene verify against its actual pixels.
const canvasData=c.id==='od_adu_semantic_portal'?await win.webContents.executeJavaScript('document.getElementById("stage").toDataURL("image/png")'):null;
const expected=canvasData?nativeImage.createFromDataURL(canvasData).toBitmap():null;
const waitPaint=()=>new Promise(resolve=>{let timer;const finish=()=>{clearTimeout(timer);win.webContents.removeListener('paint',finish);resolve()};win.webContents.once('paint',finish);timer=setTimeout(finish,400);win.webContents.invalidate()});
let img;const deadline=Date.now()+2500;
do{await waitPaint();img=await win.webContents.capturePage();if(!img.isEmpty()&&(!expected||img.toBitmap().equals(expected)))break;}while(Date.now()<deadline);
if(!img||img.isEmpty())throw Error('empty image');
if(expected&&!img.toBitmap().equals(expected))throw Error('offscreen capture did not match requested canvas frame at '+t);
const bitmap=img.toBitmap(), colors=new Set();let bright=0, samples=0;
for(let j=0;j<bitmap.length;j+=148){const b=bitmap[j],g=bitmap[j+1],r=bitmap[j+2]; if(Math.max(r,g,b)>25)bright++; samples++; colors.add((r>>4)*256+(g>>4)*16+(b>>4));}
const name=c.id+'-'+c.width+'x'+c.height+'-'+frames.length+'.png';fs.writeFileSync(path.join(out,name),img.toPNG());
const probes=[[.02,.02],[.98,.02],[.20,.27],[.66,.25],[.32,.64],[.86,.64]].map(([x,y])=>{const k=(Math.floor(y*c.height)*c.width+Math.floor(x*c.width))*4;return [bitmap[k+2],bitmap[k+1],bitmap[k]];});
const palette=(c.expectedColors||[]).map(hex=>{const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));let hits=0;for(let k=0;k<bitmap.length;k+=4){if(Math.abs(bitmap[k+2]-rgb[0])<=2&&Math.abs(bitmap[k+1]-rgb[1])<=2&&Math.abs(bitmap[k]-rgb[2])<=2)hits++;}return hits;});
frames.push({probes,palette,t,size:img.getSize(),colors:colors.size,bright:bright/samples,hash:crypto.createHash('sha256').update(bitmap).digest('hex'),bounds,name});}
reports.push({...c,frames,errors});
}catch(e){reports.push({...c,frames,errors:[...errors,String(e)]});}
finally{win.close();}}
fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(reports,null,2));app.exit(0);
}catch(e){console.error(e);app.exit(1);}
});
`);
    const electron=findTestElectron();
    await exec(electron,testElectronArgs(worker),{windowsHide:true,timeout:360000,maxBuffer:1024*1024*8});
    const reports=JSON.parse(fs.readFileSync(path.join(root,'report.json'),'utf8')) as Array<any>;
    console.log('OPEN_DESIGN_QA_DIR',root);
    const summary=reports.map(r=>({id:r.id,size:r.width+'x'+r.height,frames:r.frames.length,colors:r.frames.map((f:any)=>f.colors),bright:r.frames.map((f:any)=>f.bright.toFixed(2)),distinct:new Set(r.frames.map((f:any)=>f.hash)).size,repeat:r.frames[1]?.hash===r.frames[3]?.hash,palette:r.frames[1]?.palette,overflow:r.frames.map((f:any)=>f.bounds.textOutside),scroll:r.frames.map((f:any)=>f.bounds.doc),errors:r.errors}));
    console.log(JSON.stringify(summary));
    expect(reports.length).toBe(cases.length);for(const r of reports){expect(r.errors,`${r.id} ${r.width}`).toEqual([]);expect(r.frames.length).toBe(4);for(const f of r.frames){expect(f.size).toEqual({width:r.width,height:r.height});// Transparent reveal presets may intentionally begin empty; the settled frame must still be visible and motion deterministic.
      const earlyReveal=f.t===.2&&['od_caption_layered_hit','od_caption_drop_reveal'].includes(r.id);expect(f.colors,r.id+String(f.t)).toBeGreaterThan(earlyReveal?0:r.id==='od_product_organic'&&f.t===.2?1:r.id==='runtime_shapes_image'?3:4);expect(f.bright).toBeGreaterThan(.01);}expect(r.frames[1].colors).toBeGreaterThan(r.id==='runtime_shapes_image'?4:8);if(r.expectedColors){expect(r.frames[1].palette[0],r.id+' actual background').toBeGreaterThan(1000);expect(r.frames[1].palette[1],r.id+' actual foreground').toBeGreaterThan(30);}expect(r.frames[1].hash,`${r.id} backward seek`).toBe(r.frames[3].hash);if(r.id==='runtime_shapes_image'){
 const near=(actual:number[],target:number[])=>expect(actual.every((v,i)=>Math.abs(v-target[i])<5)).toBe(true);
 near(r.frames[1].probes[0],[240,40,80]);near(r.frames[1].probes[1],[40,180,240]);near(r.frames[1].probes[2],[82,197,255]);near(r.frames[1].probes[3],[255,186,79]);
 near(r.frames[0].probes[4],[51,68,85]);near(r.frames[1].probes[4],[53,214,171]);near(r.frames[2].probes[5],[53,214,171]);
}expect(new Set(r.frames.map((f:any)=>f.hash)).size,`${r.id} motion`).toBeGreaterThan(1);}
  },420000);
  it('renders real MP4 via the Vectrail renderer, plus preview strip',async()=>{
    const prevCache=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
    try{for(const [index,p] of [presets[0],openDesignEducationPresets[0],presets[presets.length-1]].entries()){
      const file=path.join(root,`export-${index}.html`);
      const width=index===1?360:640,height=index===1?640:360,duration=2;
      fs.writeFileSync(file,p.build({width,height,duration,title,subtitle,accentColor:'#79d6a8',dark:true,transparent:false}));
      const spec={template:'custom_html' as const,htmlPath:file,width,height,duration,fps:12,transparent:false};
      const preview=await previewCodeMotionFrames(spec,[0.2,0.8,1.7]);expect(preview.base64.length).toBeGreaterThan(3000);
      fs.writeFileSync(path.join(root,`preview-${p.id}.jpg`),Buffer.from(preview.base64,'base64'));
      const video=await renderCodeMotionVideo(spec);
      const {stdout}=await exec(FFPROBE_BIN,['-v','error','-show_entries','stream=width,height,codec_name,nb_frames:format=duration','-of','json',video.filePath],{windowsHide:true});
      const probe=JSON.parse(stdout);expect(probe.streams[0].codec_name).toBe('h264');expect(probe.streams[0].width).toBe(width);expect(probe.streams[0].height).toBe(height);expect(Number(probe.streams[0].nb_frames)).toBe(24);expect(Number(probe.format.duration)).toBeCloseTo(2,1);const decoded=await exec(FFMPEG_BIN,['-v','error','-ss','0.9','-i',video.filePath,'-frames:v','1','-vf','scale=100:100','-f','rawvideo','-pix_fmt','rgb24','-'],{windowsHide:true,encoding:'buffer',maxBuffer:100000});const pixels=decoded.stdout as Buffer; const colors=new Set();for(let k=0;k<pixels.length;k+=3){colors.add((pixels[k]>>4)*256+(pixels[k+1]>>4)*16+(pixels[k+2]>>4));}expect(colors.size,p.id+' real export color diversity').toBeGreaterThan(8);fs.copyFileSync(video.filePath,path.join(root,`${p.id}.mp4`));
      console.log('QA_MP4',p.id,probe,fs.statSync(video.filePath).size);
    }
      const shape=sampleOpenDesignCompositeSpec(imageDataUrl);
      const shapeFile=path.join(root,'shapes-image.html');fs.writeFileSync(shapeFile,buildOpenDesignMotionHtml(shape));
      const shapeVideo=await renderCodeMotionVideo({template:'custom_html',htmlPath:shapeFile,width:shape.width,height:shape.height,duration:4,fps:10,transparent:false});
      const decoded=await exec(FFMPEG_BIN,['-v','error','-ss','1.8','-i',shapeVideo.filePath,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'],{windowsHide:true,encoding:'buffer',maxBuffer:2000000});const data=decoded.stdout as Buffer;
      const at=(x:number,y:number)=>{const k=(Math.floor(y*shape.height)*shape.width+Math.floor(x*shape.width))*3;return [...data.subarray(k,k+3)];};
      const near=(actual:number[],target:number[])=>expect(actual.every((v,i)=>Math.abs(v-target[i])<15)).toBe(true);near(at(.02,.02),[240,40,80]);near(at(.20,.27),[82,197,255]);near(at(.32,.64),[53,214,171]);fs.copyFileSync(shapeVideo.filePath,path.join(root,'shapes-image.mp4'));
      console.log('QA_COMPOSITE_MP4',fs.statSync(shapeVideo.filePath).size);
      const store=new ProjectStore();store.replaceProject(createEmptyProject(640,360,12),false);
      const fixture=path.join(root,'local-project-image.png');fs.writeFileSync(fixture,Buffer.from(imageDataUrl.split(',')[1],'base64'));
      const [asset]=await store.importFiles([fixture]);
      expect(asset.kind).toBe('image');
      const setting={presetId:'od_product_promo',title:'Project image',subtitle:'Source material',accentColor:'#79d6a8',themeId:'telemetry',duration:2};
      const before=JSON.stringify(store.project);
      const without=await previewOpenDesignMotion(store,setting,[.5,1.5]);
      const withImage=await previewOpenDesignMotion(store,{...setting,imageAssetId:asset.id},[.5,1.5]);
      expect(withImage.base64).not.toBe(without.base64);
      expect(JSON.stringify(store.project)).toBe(before);
      fs.writeFileSync(path.join(root,'preview-project-image.jpg'),Buffer.from(withImage.base64,'base64'));
      const result=await placeOpenDesignMotion(store,{...setting,imageAssetId:asset.id});
      const clip=store.project.clips.find(c=>c.id===result.clipId);
      expect(clip?.openDesignMotion?.imageAssetId).toBe(asset.id);
      expect(clip?.openDesignMotion?.title).toBe(setting.title);
    }finally{if(prevCache===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prevCache;}
  },420000);
});
