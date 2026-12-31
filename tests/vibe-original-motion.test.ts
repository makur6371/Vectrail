import { findTestElectron, testElectronArgs } from './test-electron-runtime';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {describe,it,expect} from 'vitest';
import {vibeOriginalDefaults,vibeOriginalMotionPresets} from '../src/shared/vibeOriginalMotionPresets';
import {defaultOpenDesignTheme,openDesignCodeMotionSpec} from '../src/shared/openDesignPresets';
import {getResourcePreset,createResourceValues} from '../src/shared/editingResourceCatalog';
import {ProjectStore} from '../src/main/state';
import {createEmptyProject} from '../src/shared/project';
import {callMCPTool} from '../src/main/mcp/tools';
import {encodeRgbaPng} from '../src/main/engine/boardGenerator';
import {FFMPEG_BIN,FFPROBE_BIN} from '../src/main/engine/ffmpeg';
const exec=promisify(execFile);
const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-vibe-original-'));
const sheetPath=path.join(root,'contact-sheet.png');
const rgba=new Uint8Array(120*90*4);
for(let y=0;y<90;y++)for(let x=0;x<120;x++){const i=(y*120+x)*4,k=Math.floor(x/30)+Math.floor(y/30)*4;rgba.set([25+k*18,230-k*11,80+k*9,255],i)}
const contactSheet=encodeRgbaPng(120,90,rgba);fs.writeFileSync(sheetPath,contactSheet);
const custom:Record<string,{title:string;subtitle:string}>={
  od_vibe_prompt_composer:{title:'交给 GPT 构思',subtitle:'请帮我制作一个可实时预览并逐段修改的剪辑软件。'},
  od_vibe_fisheye_keywords:{title:'不只是操作软件',subtitle:'理解内容、构思分镜，然后寻找适合的素材表达。'},
  od_vibe_chapter_ruler:{title:'实拍剪辑流程',subtitle:'实拍|录屏|分镜|精剪|验收'},
  od_vibe_focus_spotlight:{title:'内容作主',subtitle:'复杂工具|现有资源|表达目标'},
  od_vibe_continuous_world:{title:'从零散素材到统一工程',subtitle:'脚本|实拍|录屏|工作台'},
  od_vibe_halftone_chapter:{title:'真正的区别',subtitle:'PART 03'},
 od_vibe_review_grid:{title:'选择可用素材',subtitle:'3|6|11'},
 od_vibe_cascade_steps:{title:'让素材为内容服务',subtitle:'理解语义|决定分镜|匹配素材|实测效果'},
};

describe('Vibe original native motion resources',()=>{
 it('registers editable defaults, supported visual intent, and original no-network HTML',()=>{
  expect(vibeOriginalMotionPresets).toHaveLength(8);
  expect(new Set(vibeOriginalMotionPresets.map(x=>x.id)).size).toBe(8);
  for(const p of vibeOriginalMotionPresets){
   const d=vibeOriginalDefaults[p.id],r=getResourcePreset(p.id)!;expect(r).toBeDefined();expect(r.previewFidelity).toBe('rendered');expect(r.mcpReady).toBe(true);
   expect(defaultOpenDesignTheme(p.id).id).toBe(d.themeId);
   expect(r.parameters.find(x=>x.key==='title')).toBeDefined();expect(r.parameters.find(x=>x.key==='subtitle')).toBeDefined();
   const defs=createResourceValues(r);expect(defs.title).toBe(d.title);expect(defs.subtitle).toBe(d.subtitle);
   expect(r.visualIntents.length).toBeGreaterThan(0);
   const html=openDesignCodeMotionSpec({presetId:p.id,title:'<&</script><script>alert(1)</script>',subtitle:'可编辑',duration:4,accentColor:'#CEEF59',themeId:d.themeId},640,360,12).html!;
   expect(html).toContain('__vectrailSeek');expect(html).not.toContain('<script>alert(1)</script>');expect(html.match(/<script>/g)?.length).toBe(1);
   expect(html).not.toMatch(/\b(?:fetch\(|WebSocket\(|XMLHttpRequest\()/);
  }
 });
 it('renders all eight native scenes on real Chromium, both orientations, verifies exact backward seek and editable visual changes',async()=>{
  const cases=vibeOriginalMotionPresets.flatMap(p=>[[640,360],[360,640]].map(([width,height])=>{
   const d=vibeOriginalDefaults[p.id];const file=path.join(root,p.id+'-'+width+'x'+height+'.html');
   const theme=defaultOpenDesignTheme(p.id);
   fs.writeFileSync(file,openDesignCodeMotionSpec({presetId:p.id,...custom[p.id],accentColor:theme.tokens.accent,duration:4,themeId:d.themeId},width,height,12).html!);
   const alternate=path.join(root,p.id+'-'+width+'x'+height+'-alternate.html');
   fs.writeFileSync(alternate,openDesignCodeMotionSpec({presetId:p.id,title:'不同标题 / B',subtitle:p.id==='od_vibe_review_grid'?'1|12':'甲|乙|丙|丁',accentColor:'#2244AE',duration:4,themeId:d.themeId},width,height,12,p.id==='od_vibe_review_grid'?'data:image/png;base64,'+contactSheet.toString('base64'):undefined).html!);
   return {id:p.id,width,height,file,alternate};
  }));
  const worker=path.join(root,'render-worker.cjs');
  fs.writeFileSync(worker,`
const {app,BrowserWindow,session}=require('electron');const fs=require('fs'),path=require('path'),crypto=require('crypto');
const cases=${JSON.stringify(cases)},out=${JSON.stringify(root)};
app.setPath('userData',path.join(out,'isolated-electron'));app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-device-scale-factor','1');if(process.platform==='win32'){app.commandLine.appendSwitch('no-sandbox');app.commandLine.appendSwitch('disable-gpu-sandbox');}app.commandLine.appendSwitch('disable-features','RendererCodeIntegrity');
app.whenReady().then(async()=>{
 const reports=[];let networkRequests=0;
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,callback)=>{networkRequests++;callback({cancel:true})});
 try{
 for(const x of cases){
   const win=new BrowserWindow({width:x.width,height:x.height,useContentSize:true,show:false,frame:false,webPreferences:{offscreen:true,backgroundThrottling:false,contextIsolation:true,nodeIntegration:false,sandbox:true}});
   const errors=[],frames=[];
   win.webContents.on('console-message',(_e,l,m)=>{if(l>=3)errors.push(m)});
   const snap=async(t,index)=>{
    const data=await win.webContents.executeJavaScript(\`(async()=>{await document.fonts.ready;window.__vectrailSeek(\${t}); const c=document.getElementById('stage'),b=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let colors=new Set(),bright=0,yellow=0,light=0;for(let j=0;j<b.length;j+=16){const r=b[j],g=b[j+1],bl=b[j+2];colors.add(((r>>4)<<8)|((g>>4)<<4)|(bl>>4));if(Math.max(r,g,bl)>40)bright++;if(r>185&&g>165&&bl<130)yellow++;if(Math.min(r,g,bl)>200)light++;}return {data:c.toDataURL('image/png'),width:c.width,height:c.height,colors:colors.size,bright,yellow,light};})()\`);
    const png=Buffer.from(data.data.split(',')[1],'base64');delete data.data;
    fs.writeFileSync(path.join(out,x.id+'-'+x.width+'x'+x.height+'-'+index+'.png'),png);
    return {...data,t,hash:crypto.createHash('sha256').update(png).digest('hex')};
   };
   try{await win.loadFile(x.file);for(const [i,t] of [0.25,1.8,3.45,1.8].entries())frames.push(await snap(t,i));await win.loadFile(x.alternate);const edited=await snap(1.8,'edited');reports.push({...x,frames,edited,errors});}
   catch(e){reports.push({...x,frames,errors:[...errors,String(e)]});}finally{win.close();}
 }
 fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({reports,networkRequests}));app.exit(0);
 }catch(e){console.error(e);app.exit(1)}
});
`);
  await exec(findTestElectron(),testElectronArgs(worker),{windowsHide:true,timeout:120000,maxBuffer:2*1024*1024});
  const report=JSON.parse(fs.readFileSync(path.join(root,'report.json'),'utf8'));
  console.log('VIBE_ORIGINAL_QA_DIR',root);
  expect(report.networkRequests).toBe(0);expect(report.reports).toHaveLength(16);
  for(const r of report.reports){
   expect(r.errors,r.id+' '+r.width).toEqual([]);expect(r.frames).toHaveLength(4);
   for(const f of r.frames){expect([f.width,f.height]).toEqual([r.width,r.height]);expect(f.colors).toBeGreaterThan(8);expect(f.bright).toBeGreaterThan(500);}
   expect(r.frames[1].hash).toBe(r.frames[3].hash);expect(new Set(r.frames.map((f:any)=>f.hash)).size).toBeGreaterThan(2);
   expect(r.frames[1].hash).not.toBe(r.edited.hash);
   if(r.id==='od_vibe_fisheye_keywords')expect(r.frames[2].yellow).toBeGreaterThan(500);
   if(r.id==='od_vibe_prompt_composer')expect(r.frames[2].light).toBeGreaterThan(2500);
  }
 },160000);
 it('preview/apply/undo and probe actual eight silent H264 files through resource MCP',async()=>{
  const prior=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'mcp-cache');
  try{
   for(const [i,p] of vibeOriginalMotionPresets.entries()){
    const width=i%2?360:640,height=i%2?640:360;
    const store=new ProjectStore();store.replaceProject(createEmptyProject(width,height,12),false);
    const imageParam=p.id==='od_vibe_review_grid'?{assetId:(await store.importFiles([sheetPath]))[0].id}:{};
    const before=JSON.stringify(store.project);
    const theme=defaultOpenDesignTheme(p.id),params={...custom[p.id],duration:1.5,themeId:theme.id,primary:theme.tokens.accent,...imageParam};
    const args={resource_id:p.id,start:0,parameters:params};
    const preview=await callMCPTool('preview_editing_resource',args,store);
    expect(preview.some(b=>b.type==='image'&&b.data.length>500),p.id).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
    const applied=await callMCPTool('apply_editing_resource',{...args,...(imageParam.assetId?{evidence_refs:[{kind:'asset',ref:imageParam.assetId}]}:{})},store);
    const b=applied.find(x=>x.type==='text');expect(b?.type==='text'&&JSON.parse(b.text).ok,p.id).toBe(true);
    const clip=store.project.clips.find(c=>c.openDesignMotion?.presetId===p.id)!;expect(clip).toBeDefined();expect(clip.openDesignMotion?.title).toBe(params.title);expect(clip.openDesignMotion?.subtitle).toBe(params.subtitle);if(p.id==='od_vibe_review_grid')expect(clip.openDesignMotion?.imageAssetId).toBe(imageParam.assetId);
    const media=store.project.assets.find(a=>a.id===clip.assetID)!.path;
    const {stdout}=await exec(FFPROBE_BIN,['-v','error','-show_entries','stream=codec_type,codec_name,width,height,nb_frames:format=duration','-of','json',media],{windowsHide:true});
    const probe=JSON.parse(stdout);expect(probe.streams).toHaveLength(1);expect(probe.streams[0]).toMatchObject({codec_type:'video',codec_name:'h264',width,height,nb_frames:'18'});expect(Number(probe.format.duration)).toBeCloseTo(1.5,1);
    const decoded=await exec(FFMPEG_BIN,['-v','error','-ss','0.8','-i',media,'-frames:v','1','-vf','scale=96:96','-f','rawvideo','-pix_fmt','rgb24','-'],{windowsHide:true,encoding:'buffer',maxBuffer:100000});
    const pixels=decoded.stdout as Buffer;const colors=new Set();for(let k=0;k<pixels.length;k+=3)colors.add((pixels[k]>>4)*256+(pixels[k+1]>>4)*16+(pixels[k+2]>>4));expect(colors.size,p.id).toBeGreaterThan(8);
    fs.copyFileSync(media,path.join(root,p.id+'.mp4'));expect(store.undo()).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
   }
  }finally{if(prior===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prior;}
 },180000);
});
