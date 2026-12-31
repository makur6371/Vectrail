import { findTestElectron, testElectronArgs } from './test-electron-runtime';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {describe,it,expect} from 'vitest';
import {vibeExplainerMotionPresets as presets,parseVibeExplainerInput as parse,type VibeExplainerId} from '../src/shared/vibeExplainerMotionPresets';
import {previewCodeMotionFrames,renderCodeMotionVideo} from '../src/main/engine/codeMotion';
import {FFPROBE_BIN} from '../src/main/engine/ffmpeg';
import {getOpenDesignMotionTheme} from '../src/shared/openDesignMotionThemes';

const exec=promisify(execFile);
const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-vibe-explainer-'));
const samples=[
 '输入>规划|规划>素材|规划>剪辑|剪辑>审片',
 '102|87|原素材|精简版',
 '素材|节奏|表达=>表达|素材|节奏',
 '项目说明|保持相邻片段不变|本段仅做实际局部修改',
];
const themes=['modular-mint','signal-grid','paper-editorial','paper-editorial'];
const build=(index:number,width:number,height:number,subtitle=samples[index],duration=3)=>{
 const t=getOpenDesignMotionTheme(themes[index]);
 return presets[index].build({width,height,duration,title:presets[index].titleZh,subtitle,accentColor:t.tokens.accent,themeTokens:t.tokens,dark:t.dark});
};

describe('Independent Vibe explainers',()=>{
 it('accepts constrained text contracts and labels malformed input as examples',()=>{
  expect(presets).toHaveLength(4);
  presets.forEach((p,i)=>{expect(parse(p.id as VibeExplainerId,samples[i]).sample).toBe(false); expect(parse(p.id as VibeExplainerId,'').sample).toBe(true)});
  expect(parse('od_vibe_relation_topology','A>B|B>A').sample).toBe(true);
  expect(parse('od_vibe_relation_topology','A>B|A>B').sample).toBe(true);
  expect(parse('od_vibe_relation_topology','A>B|B>C|C>D|D>E').sample).toBe(true);
  expect(parse('od_vibe_time_compression','100|250')).toMatchObject({sample:false,before:100,after:250});
  expect(parse('od_vibe_time_compression','-1|100').sample).toBe(true);
  expect(parse('od_vibe_time_compression','0.1|36000').sample).toBe(false);
  expect(parse('od_vibe_time_compression','Infinity|3').sample).toBe(true);
  expect(parse('od_vibe_semantic_reorder','A|B=>A|B').sample).toBe(true);
  expect(parse('od_vibe_semantic_reorder','A|B=>C|B').sample).toBe(true);
  expect(parse('od_vibe_document_evidence','source|quote|note').sample).toBe(false);
  expect(build(3,640,360,'source|</script><script>alert(1)</script>|test')).not.toContain('</script><script>alert(1)</script>');
 });
 it('renders both aspect ratios, themed real pixels, motion and backward scrubbing in Electron',async()=>{
   const cfg=presets.flatMap((p,i)=>[[640,360],[360,640]].map(([width,height])=>{
     const file=path.join(root,p.id+'-'+width+'.html');fs.writeFileSync(file,build(i,width,height));
     const t=getOpenDesignMotionTheme(themes[i]);
     return {file,id:p.id,width,height,bg:t.tokens.background,accent:t.tokens.accent};
   }));
   const worker=path.join(root,'worker.cjs'),report=path.join(root,'report.json');
   fs.writeFileSync(worker,`
const {app,BrowserWindow,session}=require('electron'),fs=require('fs'),crypto=require('crypto'),path=require('path');
const cfg=${JSON.stringify(cfg)},out=${JSON.stringify(root)},report=${JSON.stringify(report)};
app.setPath('userData',path.join(out,'electron-user'));app.disableHardwareAcceleration();app.commandLine.appendSwitch('force-device-scale-factor','1');if(process.platform==='win32'){app.commandLine.appendSwitch('no-sandbox');app.commandLine.appendSwitch('disable-gpu-sandbox');}app.commandLine.appendSwitch('disable-features','RendererCodeIntegrity');
app.whenReady().then(async()=>{const rows=[];try{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 for(const z of cfg){const win=new BrowserWindow({width:z.width,height:z.height,show:false,frame:false,useContentSize:true,webPreferences:{offscreen:true,contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});const errs=[],frames=[];win.webContents.on('console-message',(_e,level,msg)=>{if(level>=3)errs.push(msg)});
 try{await win.loadFile(z.file); await win.webContents.executeJavaScript('document.fonts.ready');for(const t of [.3,1.2,2.7,1.2]){await win.webContents.executeJavaScript('window.__vectrailSeek('+t+'); new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');const im=await win.webContents.capturePage(),b=im.toBitmap(),colors=new Set();const close=(r,g,b,hex)=>[r,g,b].every((v,i)=>Math.abs(v-parseInt(hex.slice(1+2*i,3+2*i),16))<=3);let bg=0,acc=0;for(let k=0;k<b.length;k+=4){const r=b[k+2],g=b[k+1],bl=b[k];colors.add((r>>4)*256+(g>>4)*16+(bl>>4));if(close(r,g,bl,z.bg))bg++;if(close(r,g,bl,z.accent))acc++;}frames.push({size:im.getSize(),hash:crypto.createHash('sha256').update(b).digest('hex'),colors:colors.size,bg,acc});fs.writeFileSync(path.join(out,z.id+'-'+z.width+'-'+frames.length+'.png'),im.toPNG());}}catch(e){errs.push(String(e))}finally{win.close()}rows.push({...z,errs,frames});}
 fs.writeFileSync(report,JSON.stringify(rows));app.exit(0);
}catch(e){console.error(e);app.exit(1)}});
`);
   await exec(findTestElectron(),testElectronArgs(worker),{windowsHide:true,timeout:120000,maxBuffer:1024*1024});
   const result=JSON.parse(fs.readFileSync(report,'utf8')) as Array<any>;
   expect(result).toHaveLength(8);
   for(const r of result){expect(r.errs,r.id+' '+r.width).toEqual([]);expect(r.frames).toHaveLength(4);for(const f of r.frames){expect(f.size).toEqual({width:r.width,height:r.height});expect(f.colors).toBeGreaterThan(8);expect(f.bg).toBeGreaterThan(1000);}expect(r.frames[2].acc).toBeGreaterThan(30);expect(r.frames[0].hash).not.toBe(r.frames[2].hash);expect(r.frames[1].hash).toBe(r.frames[3].hash);}
   console.log('VIBE EXPLAINER FRAMES',root, result.map(r=>[r.id,r.width,r.frames.map((f:any)=>f.colors)]));
 },150000);
 it('renders actual Vectrail previews and silent H.264 clips with native renderer',async()=>{
   const previous=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
   try{for(let i=0;i<presets.length;i++){
     const width=i%2===0?640:360,height=i%2===0?360:640,duration=1.5,fps=12;
     const p=presets[i],file=path.join(root,p.id+'-native.html');
     fs.writeFileSync(file,build(i,width,height,samples[i],duration));
     const spec={template:'custom_html' as const,htmlPath:file,width,height,duration,fps,transparent:false};
     const preview=await previewCodeMotionFrames(spec,[.2,.7,1.1]);expect(preview.base64.length).toBeGreaterThan(3000);
     const video=await renderCodeMotionVideo(spec);
     const {stdout}=await exec(FFPROBE_BIN,['-v','error','-show_entries','stream=codec_name,codec_type,width,height,nb_frames:format=duration','-of','json',video.filePath],{windowsHide:true});
     const probe=JSON.parse(stdout);expect(probe.streams).toHaveLength(1);expect(probe.streams[0]).toMatchObject({codec_name:'h264',codec_type:'video',width,height,nb_frames:'18'});expect(Number(probe.format.duration)).toBeCloseTo(duration,1);
     const clip=path.join(root,p.id+'.mp4');fs.copyFileSync(video.filePath,clip);console.log('VIBE EXPLAINER CLIP',clip);
   }}finally{if(previous===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=previous;}
 },150000);
});
