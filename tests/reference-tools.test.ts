import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProjectStore } from '../src/main/state';
import { createEmptyProject, makeClipsForAsset } from '../src/shared/project';
import { encodeRgbaPng } from '../src/main/engine/boardGenerator';
import { applyReferenceTool, previewReferenceSound } from '../src/main/engine/referenceTools';

describe('reusable edit components',()=>{
  it('uses native transitions, circular PiP, editable keyframes and separate synthesized audio in one export',async()=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-edit-components-'));
    const prior=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=root;
    const s=new ProjectStore();
    try{
      s.replaceProject(createEmptyProject(320,180,30),false);
      const make=(name:string,color:number[])=>{
        const d=new Uint8Array(320*180*4);
        for(let i=0;i<d.length;i+=4)d.set(color,i);
        const f=path.join(root,name);
        fs.writeFileSync(f,encodeRgbaPng(320,180,d));
        return f;
      };
      const [a,b]=await s.importFiles([make('first.png',[39,62,98,255]),make('second.png',[124,72,31,255])]);
      let nextId='';
      s.mutate(p=>{
        const v=p.videoTracks[0], au=p.audioTracks[0];
        p.clips.push(...makeClipsForAsset(p,a,0,v.id,au.id,0,1.5));
        const next=makeClipsForAsset(p,b,1.5,v.id,au.id,0,1.5)[0];
        p.clips.push(next);nextId=next.id;
      });
      await applyReferenceTool(s,{mode:'transition',clipId:nextId,transition:'dissolve',duration:.22});
      expect(s.project.clips.find(c=>c.id===nextId)?.transitionIn).toEqual({kind:'dissolve',duration:.22});
      s.setPlayhead(1.55);
      const overlay=await applyReferenceTool(s,{mode:'pip',assetId:a.id,shape:'circle',duration:1.4});
      expect(s.project.clips.find(c=>c.id===overlay.clipId)?.mask?.shape).toBe('circle');
      expect(s.project.clips.find(c=>c.id===overlay.clipId)?.transform?.scale).toBeCloseTo(.23,4);
      await applyReferenceTool(s,{mode:'keyframe',clipId:overlay.clipId,duration:.28});
      expect(s.project.clips.find(c=>c.id===overlay.clipId)?.transform?.keyframes).toHaveLength(2);
      await expect(applyReferenceTool(s,{mode:'keyframe',clipId:overlay.clipId,duration:.5})).rejects.toThrow(/已有关键帧/);
      const sound=await applyReferenceTool(s,{mode:'sound',sound:'click',gain:-12});
      expect(s.project.clips.find(c=>c.id===sound.clipId)).toMatchObject({kind:'audio',gainDB:-12});
      expect(Buffer.from(previewReferenceSound('click'),'base64').subarray(0,4).toString()).toBe('RIFF');
      const result=await s.exports.startExport(s.project,{
        format:'video',shape:'original',height:180,codec:'h264',quality:'web',includeAudio:true,reframeX:.5,reframeY:.5,rangeOnly:false,
      },path.join(root,'components.mp4'));
      expect(result.status,result.error).toBe('done');
      expect(fs.statSync(result.file).size).toBeGreaterThan(3000);
    }finally{
      await s.waitForIdle();
      if(prior===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prior;
      fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});
    }
  },60000);
});

