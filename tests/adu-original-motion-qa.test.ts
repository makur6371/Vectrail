import { findTestElectron, testElectronArgs } from './test-electron-runtime';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {describe,it,expect} from 'vitest';
import {aduOriginalMotionPresets,parseAduDataPairs} from '../src/shared/aduOriginalMotionPresets';
import {getOpenDesignMotionTheme} from '../src/shared/openDesignMotionThemes';
import {previewCodeMotionFrames,renderCodeMotionVideo} from '../src/main/engine/codeMotion';
import {FFPROBE_BIN,FFMPEG_BIN} from '../src/main/engine/ffmpeg';
import {getResourcePreset} from '../src/shared/editingResourceCatalog';
import {defaultOpenDesignTheme} from '../src/shared/openDesignPresets';
import {ProjectStore} from '../src/main/state';
import {createEmptyProject} from '../src/shared/project';
import {callMCPTool} from '../src/main/mcp/tools';
const exec=promisify(execFile);
const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-adu-motion-qa-'));
const inputs=['2023:1|2024:3|2025:6|2026:10','速度:3|品质:8','需求|脚本|实拍|预览|成片','旧流程|可编辑时间线'];
const themes=['night-cinema','paper-editorial','modular-mint','studio-violet'];
const build=(index:number,width:number,height:number,title:string,subtitle=inputs[index],duration=1.5)=>{
  const theme=getOpenDesignMotionTheme(themes[index]);
  return aduOriginalMotionPresets[index].build({width,height,duration,title,subtitle,accentColor:theme.tokens.accent,dark:theme.dark,themeTokens:theme.tokens,transparent:false});
};
describe('Original semantic motion presets inspired by spatial visual language',()=>{
  it('has strict nonnegative data contracts and stable unique preset ids',()=>{
    expect(aduOriginalMotionPresets).toHaveLength(4);
    expect(new Set(aduOriginalMotionPresets.map(p=>p.id)).size).toBe(4);
    expect(parseAduDataPairs('甲:0|乙:0.125')).toEqual([{label:'甲',value:0},{label:'乙',value:.125}]);
    for(const bad of ['A:4|B:-1','A:4|B:n/a','A:4|B:0.0001','A:4|A:2','A:4|B:1000000001','A:4|','A:4|B:5|C:6|D:7|E:8|F:9'])expect(parseAduDataPairs(bad)).toBeUndefined();
    expect(parseAduDataPairs('A:4|B:5|C:6',2,2)).toBeUndefined();
    for(const [i,preset] of aduOriginalMotionPresets.entries()){
      const html=build(i,640,360,'项目 <first> & second');
      expect(html).toContain('window.__vectrailSeek');
      expect(html).not.toContain('<first>');
      expect(html).not.toMatch(/https?:\/\/|Math\.random\(|Date\.now\(|setInterval\(|requestAnimationFrame\(/);
      expect(html).toContain('"sample":false');
      expect(build(i,360,640,preset.titleZh,'malformed input')).toContain('"sample":true');
    }
  });
  it('offscreen Electron renderer: same time backward seek is byte-identical and both aspect ratios animate',async()=>{
    const cases=[];
    for(let i=0;i<4;i++)for(const [width,height]of [[640,360],[360,640]]){
      const id=aduOriginalMotionPresets[i].id+'-'+width+'x'+height;
      const file=path.join(root,id+'.html');fs.writeFileSync(file,build(i,width,height,aduOriginalMotionPresets[i].titleZh));
      cases.push({id,width,height,file});
    }
    const worker=path.join(root,'worker.cjs');
    fs.writeFileSync(worker,`
const {app,BrowserWindow,session}=require('electron');const fs=require('fs'),path=require('path'),crypto=require('crypto');
const cases=${JSON.stringify(cases)},root=${JSON.stringify(root)};
app.setPath('userData',path.join(root,'semantic-qa-user'));app.disableHardwareAcceleration();app.commandLine.appendSwitch('force-device-scale-factor','1');if(process.platform==='win32'){app.commandLine.appendSwitch('no-sandbox');app.commandLine.appendSwitch('disable-gpu-sandbox');}
app.whenReady().then(async()=>{const report=[];
session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
for(const row of cases){
 const win=new BrowserWindow({width:row.width,height:row.height,show:false,frame:false,useContentSize:true,webPreferences:{offscreen:true,backgroundThrottling:false,contextIsolation:true,nodeIntegration:false,sandbox:true}});
 const errors=[],frames=[];
 win.webContents.on('console-message',(_e,l,m)=>{if(l>=3)errors.push(m)});
 try{
 await win.loadFile(row.file);await win.webContents.executeJavaScript('document.fonts.ready');
 for(const t of [0.1,0.6,1.4,0.6]){
   await win.webContents.executeJavaScript('window.__vectrailSeek('+t+');new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
   const img=await win.webContents.capturePage();if(img.isEmpty())throw new Error('empty frame');
   const bitmap=img.toBitmap(),bins=new Set();for(let j=0;j<bitmap.length;j+=16)bins.add(((bitmap[j+2]>>4)<<8)|((bitmap[j+1]>>4)<<4)|(bitmap[j]>>4));
   const png=path.join(root,row.id+'-'+frames.length+'.png');fs.writeFileSync(png,img.toPNG());
   frames.push({hash:crypto.createHash('sha256').update(bitmap).digest('hex'),size:img.getSize(),colors:bins.size,png});
 }
 }catch(e){errors.push(String(e))}finally{win.close()}
 report.push({...row,errors,frames});
}
fs.writeFileSync(path.join(root,'seek-report.json'),JSON.stringify(report));app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
`);
    await exec(findTestElectron(),testElectronArgs(worker),{windowsHide:true,timeout:180000,maxBuffer:1024*1024});
    const results=JSON.parse(fs.readFileSync(path.join(root,'seek-report.json'),'utf8'));
    expect(results).toHaveLength(8);
    for(const r of results){
      expect(r.errors,r.id).toEqual([]);expect(r.frames.length,r.id).toBe(4);
      for(const f of r.frames){expect(f.size).toEqual({width:r.width,height:r.height});expect(f.colors,r.id).toBeGreaterThan(9)}
      expect(r.frames[1].hash,r.id).toBe(r.frames[3].hash);
      expect(new Set(r.frames.map((f:{hash:string})=>f.hash)).size,r.id).toBeGreaterThan(2);
    }
    console.log('ADU_QA_DIR',root);
  },220000);
  it('actual Vectrail Code Motion preview and MP4 render paths accept each scene, including portrait output and silence',async()=>{
    const prev=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'code-motion-cache');
    try{
      for(let i=0;i<4;i++){
        const width=i%2?360:640,height=i%2?640:360,duration=1.5;
        const id=aduOriginalMotionPresets[i].id,file=path.join(root,id+'-export.html');
        fs.writeFileSync(file,build(i,width,height,'实际测试 / '+aduOriginalMotionPresets[i].titleZh));
        const spec={template:'custom_html' as const,htmlPath:file,width,height,duration,fps:12,transparent:false};
        const preview=await previewCodeMotionFrames(spec,[.1,.6,1.4]);expect(preview.base64.length,id).toBeGreaterThan(4000);
        fs.writeFileSync(path.join(root,id+'-preview.jpg'),Buffer.from(preview.base64,'base64'));
        const video=await renderCodeMotionVideo(spec);
        const {stdout}=await exec(FFPROBE_BIN,['-v','error','-show_entries','stream=codec_type,codec_name,width,height,nb_frames:format=duration','-of','json',video.filePath],{windowsHide:true});
        const p=JSON.parse(stdout);expect(p.streams.length).toBe(1);expect(p.streams[0]).toMatchObject({codec_type:'video',codec_name:'h264',width,height,nb_frames:'18'});expect(Number(p.format.duration)).toBeCloseTo(duration,1);
        // Full-decode, not a metadata-only success.
        await exec(FFMPEG_BIN,['-v','error','-i',video.filePath,'-f','null','-'],{windowsHide:true,timeout:30000});
        const out=path.join(root,id+'-export.mp4');fs.copyFileSync(video.filePath,out);
        console.log('ADU_RENDER',id,width+'x'+height,fs.statSync(out).size);
      }
    }finally{if(prev===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prev;}
  },240000);
  it('registered resources work through MCP discovery, read-only preview, native editable placement and one-step undo',async()=>{
    const prev=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'mcp-cache');
    try {
      for(let i=0;i<4;i++){
        const preset=aduOriginalMotionPresets[i],entry=getResourcePreset(preset.id);expect(entry?.mcpReady,preset.id).toBe(true);
        const store=new ProjectStore();store.replaceProject(createEmptyProject(640,360,12),false);
        const theme=defaultOpenDesignTheme(preset.id),before=JSON.stringify(store.project);
        const args={resource_id:preset.id,start:0,parameters:{title:'MCP 自定义 '+i,subtitle:inputs[i],duration:1.5,themeId:theme.id,primary:theme.tokens.accent}};
        const preview=await callMCPTool('preview_editing_resource',args,store);
        expect(preview.some(b=>b.type==='image'&&b.data.length>500),preset.id).toBe(true);
        expect(JSON.stringify(store.project)).toBe(before);
        const result=await callMCPTool('apply_editing_resource',{...args,evidence_refs:[{kind:'user_statement',ref:'Synthetic fixture input: '+inputs[i]}]},store);
        const out=result.find(b=>b.type==='text');expect(out?.type,preset.id).toBe('text');
        expect(out?.type==='text'&&JSON.parse(out.text).ok,preset.id).toBe(true);
        const clip=store.project.clips.find(c=>c.openDesignMotion?.presetId===preset.id);
        expect(clip?.openDesignMotion).toMatchObject({title:'MCP 自定义 '+i,subtitle:inputs[i]});
        expect(store.undo()).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
      }
    }finally{if(prev===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prev;}
  },200000);
});

