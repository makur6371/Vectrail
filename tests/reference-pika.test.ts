import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { ProjectStore } from '../src/main/state';
import { createEmptyProject, createSolidClip } from '../src/shared/project';
import { PIKA_ID, appendPikaGallery } from '../src/shared/referencePika';
import { applyResourcePreset, createResourceValues } from '../src/renderer/components/EditingResourceLibrary';
import { resourcePresets } from '../src/renderer/components/resourceCatalog';
const run=promisify(execFile);
describe('Pika reference gallery',()=>{
  it('keeps chosen media and live text separate from editable moving cards',()=>{
    const p=createEmptyProject(640,360,24);
    p.assets.push({id:'host',kind:'image',path:'example.png',name:'Host',width:320,height:480,fps:0,duration:0,hasAudio:false});
    const placed=appendPikaGallery(p,{mode:'lighting',duration:2,start:3,assetId:'host',title:'Test 1',keyword:'Gold 2'});
    expect(p.clips).toHaveLength(0);
    expect(placed.project.clips.find(c=>c.id===placed.firstClipId)?.text?.string).toBe('Test 1');
    expect(placed.project.clips.filter(c=>c.assetID==='host')).toHaveLength(1);
    expect(placed.project.clips.filter(c=>c.transform?.keyframes?.length===2).length).toBeGreaterThan(8);
    expect(placed.project.clips.every(c=>c.start===3&&c.duration===2)).toBe(true);
    expect(appendPikaGallery(p,{mode:'camera',duration:1,start:-2}).project.clips[0].start).toBe(0);
    expect(()=>appendPikaGallery(createEmptyProject(360,640,24),{mode:'camera',duration:1,start:0})).toThrow('16:9');
  });
  it('applies through the resource card and exports rolling card pixels',async()=>{
    const previous=process.env.VECTRAIL_CACHE_DIR;
    const tmp=mkdtempSync(path.join(os.tmpdir(),'vectrail-pika-'));
    process.env.VECTRAIL_CACHE_DIR=tmp;
    const [w,h]=process.env.VECTRAIL_PIKA_SHOWCASE?[960,540]:[320,180];
    const app=new ProjectStore();
    try {
      app.replaceProject(createEmptyProject(w,h,24),false);
      vi.stubGlobal('window',{vectrail:{
        getSnapshot:async()=>app.snapshot(),
        mutateProject:async(project:Parameters<typeof app.replaceProject>[0])=>{app.replaceProject(project,true);return app.snapshot();}
      }});
      const card=resourcePresets.find(p=>p.id===PIKA_ID)!;
      const variants=process.env.VECTRAIL_PIKA_SHOWCASE?['camera','lighting']:['camera'];
      for(const unit of variants){
        const project=createEmptyProject(w,h,24);
        createSolidClip(project,'#cb2819',0,.5);
        app.replaceProject(project,false); app.playhead=.5;
        const applied=await applyResourcePreset(card,{...createResourceValues(card),duration:process.env.VECTRAIL_PIKA_SHOWCASE?3:1,unit},true);
        expect(applied.clipId).toBeTruthy();
        const folder=process.env.VECTRAIL_PIKA_SHOWCASE||tmp; mkdirSync(folder,{recursive:true});
        const file=path.join(folder,'pika-gallery-native-'+unit+'.mp4');
        const job=await app.exports.startExport(app.project,{format:'video',shape:'original',height:h,codec:'h264',quality:'web',includeAudio:false,reframeX:.5,reframeY:.5,rangeOnly:false},file);
        expect(job.status,job.error).toBe('done');
        const pixels=async(t:string)=>(await run(FFMPEG_BIN,['-v','error','-ss',t,'-i',file,'-frames:v','1','-vf','scale=320:180','-f','rawvideo','-pix_fmt','rgb24','-'],{encoding:'buffer',windowsHide:true})).stdout;
        const [prior,a,b]=await Promise.all([pixels('0.2'),pixels('0.58'),pixels(process.env.VECTRAIL_PIKA_SHOWCASE?'2.8':'1.25')]);
        expect(prior[0]-Math.max(prior[1],prior[2])).toBeGreaterThan(100);
        expect(a.length).toEqual(320*180*3);
        let changed=0;
        for(let y=34;y<135;y++)for(let x=115;x<291;x++){const i=(y*320+x)*3;if(Math.abs(a[i]-b[i])>18)changed++;}
        expect(changed).toBeGreaterThan(170);
        expect(Math.min(...a.subarray((8*320+312)*3,(8*320+312)*3+3))).toBeGreaterThan(200);
      }
    } finally {
      vi.unstubAllGlobals();
      if(previous===undefined)delete process.env.VECTRAIL_CACHE_DIR;
      else process.env.VECTRAIL_CACHE_DIR=previous;
      rmSync(tmp,{recursive:true,force:true});
    }
  },90000);
});

