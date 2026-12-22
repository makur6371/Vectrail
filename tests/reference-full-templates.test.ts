import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { ProjectStore } from '../src/main/state';
import { createEmptyProject, projectDuration } from '../src/shared/project';
import { applyReferenceTutorialFull } from '../src/main/engine/referenceTutorialFull';
import { appendReferenceWealth } from '../src/shared/referenceWealth';
import { appendReferenceTalk } from '../src/shared/referenceTalk';
const exec=promisify(execFile);

describe('native whole edit templates',()=>{
  it('creates five editable beats with continuous speech for both complete 30-second recipes and exports both', async()=>{
    const prior=process.env.VECTRAIL_CACHE_DIR;
    const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-edit-templates-'));
    process.env.VECTRAIL_CACHE_DIR=tmp;
    const sources:ProjectStore[]=[];
    try{
      for(const mode of ['wealth','talk'] as const){
        const s=new ProjectStore();sources.push(s);
        const vertical=mode==='talk';
        const size=vertical?'180x320':'320x180';
        const [w,h]=size.split('x').map(Number);
        s.replaceProject(createEmptyProject(w,h,24),false);
        const source=path.join(tmp,mode+'.mp4');
        await exec(FFMPEG_BIN,['-v','error','-f','lavfi','-i','color=c=red:s='+size+':r=24:d=30.1',
          '-f','lavfi','-i','sine=frequency=440:duration=30.1','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',source],{windowsHide:true});
        const [host]=await s.importFiles([source]);
        const result=vertical ? appendReferenceTalk(s.project,host.id,undefined,undefined,true,'full')
          : appendReferenceWealth(s.project,host.id,undefined,true,'full');
        expect(projectDuration(result.project)).toBeCloseTo(30,3);
        expect(result.project.clips.filter(c=>c.kind==='audio')).toHaveLength(1);
        expect(result.project.clips.filter(c=>c.kind==='text').length).toBeGreaterThan(8);
        if(vertical){
          expect(result.project.clips.filter(c=>c.kind==='video')).toHaveLength(5);
          expect(result.project.clips.some(c=>c.text?.string==='对比时间线')).toBe(false);
        }else{
          expect(result.project.clips.filter(c=>c.transitionIn?.kind==='dissolve')).toHaveLength(4);
          expect(result.project.clips.filter(c=>c.text?.string.endsWith(' / 05'))).toHaveLength(5);
        }
        s.replaceProject(result.project,true);
        const out=await s.exports.startExport(s.project,{
          format:'video',shape:'original',height:h,codec:'h264',quality:'web',includeAudio:true,reframeX:.5,reframeY:.5,rangeOnly:false,
        },path.join(tmp,mode+'-native.mp4'));
        expect(out.status,out.error).toBe('done');
        expect(fs.statSync(out.file).size).toBeGreaterThan(65_000);
      }
    }finally{
      for(const s of sources)await s.waitForIdle();
      if(prior===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prior;
      fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
    }
  },60000);

  it('builds both tutorial boards with independent picture, text, click-ring and audio tracks', async()=>{
    const prior=process.env.VECTRAIL_CACHE_DIR;
    const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-edit-tutorial-'));
    process.env.VECTRAIL_CACHE_DIR=tmp;
    const stores:ProjectStore[]=[];
    try{
      const output=(name:string,duration:number,shade:string)=>path.join(tmp,name+'-'+duration+'-'+shade+'.mp4');
      const hostFile=output('host',31,'red');
      const screenFile=output('screen',21,'blue');
      for(const [target,length,color] of [[hostFile,31,'red'],[screenFile,21,'blue']] as const){
        await exec(FFMPEG_BIN,['-v','error','-f','lavfi','-i','color=c='+color+':s='+(color==='blue'?'320x160':'320x180')+':r=24:d='+length,
          '-f','lavfi','-i','sine=frequency=440:duration='+length,'-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',target],{windowsHide:true});
      }
      for(const board of ['light','dark'] as const){
        const s=new ProjectStore();stores.push(s);s.replaceProject(createEmptyProject(320,180,24),false);
        const [host,screen]=await s.importFiles([hostFile,screenFile]);
        const r=await applyReferenceTutorialFull(s,{hostId:host.id,screenId:screen.id,board,sound:true,zh:true});
        const project=r.snapshot.project;
        expect(project.width/project.height).toBeCloseTo(16/9,4);
        expect(projectDuration(project)).toBeCloseTo(30,3);
        expect(project.assets.some(a=>a.path.includes(board==='light'?'board-grid_light':'board-blackboard'))).toBe(true);
        expect(project.clips.filter(c=>c.kind==='audio')).toHaveLength(11);
        expect(project.clips.filter(c=>c.transform?.keyframes).length).toBe(3);
        expect(project.clips.filter(c=>c.mask?.shape==='circle')).toHaveLength(1);
        expect(project.clips.some(c=>c.text?.string.includes('视频节点'))).toBe(true);
        const result=await s.exports.startExport(s.project,{
          format:'video',shape:'original',height:180,codec:'h264',quality:'web',includeAudio:true,reframeX:.5,reframeY:.5,rangeOnly:false,
        },path.join(tmp,board+'-native.mp4'));
        expect(result.status,result.error).toBe('done');
        expect(fs.statSync(result.file).size).toBeGreaterThan(30_000);
      }
    }finally{
      for(const s of stores)await s.waitForIdle();
      if(prior===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prior;
      fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
    }
  },60000);
});

