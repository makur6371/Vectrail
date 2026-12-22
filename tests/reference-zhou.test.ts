import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProjectStore } from '../src/main/state';
import { createEmptyProject, createSolidClip } from '../src/shared/project';
import { normalizeZhouReference, ZHOU_BACKDROPS, zhouChapterLabels, zhouRecordingPan } from '../src/shared/referenceZhou';
import { applyZhouReference, previewZhouBackdrop } from '../src/main/engine/referenceZhou';
import { encodeRgbaPng } from '../src/main/engine/boardGenerator';

describe('Zhou native tutorial resource cards', () => {
  it('renders four different 16:9 backgrounds and bounds chapters and focal pan', () => {
    const four = ZHOU_BACKDROPS.map(({id})=>previewZhouBackdrop(320,180,{kind:id}));
    expect(new Set(four.map(x=>x.toString('base64'))).size).toBe(4);
    for(const png of four) expect([png.readUInt32BE(16),png.readUInt32BE(20)]).toEqual([320,180]);
    expect(zhouChapterLabels(normalizeZhouReference({kind:'chapter'}).labels)).toHaveLength(8);
    expect(zhouRecordingPan(0,1,1.3)).toEqual({x:expect.closeTo(.15),y:expect.closeTo(-.15)});
  });
  it('keeps background, chapter states and recording focus editable and outputs them', async()=>{
    const prior=process.env.VECTRAIL_CACHE_DIR;
    const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-zhou-test-'));
    process.env.VECTRAIL_CACHE_DIR=tmp;
    const s=new ProjectStore();
    try {
      const p=createEmptyProject(320,180,30);
      const original=createSolidClip(p,'#111111',0,.3);
      s.replaceProject(p,false);
      s.setPlayhead(.3);
      const bg=await applyZhouReference(s,{kind:'checker',duration:4});
      expect(bg.snapshot.project.clips.find(c=>c.id===bg.clipId)?.trackID).toBe(bg.snapshot.project.videoTracks[0].id);
      expect(bg.snapshot.project.clips.find(c=>c.id===original.id)).toMatchObject(original);
      const chapter=await applyZhouReference(s,{kind:'chapter',duration:3,labels:'录屏｜剪辑｜交付'});
      expect(chapter.snapshot.project.clips.filter(c=>c.text?.string.includes('剪辑'))).toHaveLength(1);
      expect(chapter.snapshot.project.clips.filter(c=>/^0[1-3]$/.test(c.text?.string||''))).toHaveLength(3);
      const pixels=new Uint8Array(320*180*4);
      for(let i=0;i<pixels.length;i+=4) pixels.set([35,135,212,255],i);
      const source=path.join(tmp,'user-recording.png');
      fs.writeFileSync(source,encodeRgbaPng(320,180,pixels));
      const [recording] = await s.importFiles([source]);
      s.setPlayhead(3.3);
      const staged=await applyZhouReference(s,{kind:'recording_focus',assetId:recording.id,duration:1,startOffset:.3,labels:'看这个按钮'});
      const c=staged.snapshot.project.clips.find(x=>x.id===staged.clipId)!;
      expect(c.assetID).toBe(recording.id);
      expect(c.transform?.borderColor).toBe('#ef78ac');
      expect(staged.snapshot.project.clips.find(x=>x.text?.string==='看这个按钮')).toBeDefined();
      const result=await s.exports.startExport(s.project,{
        format:'video',shape:'original',height:180,codec:'h264',quality:'web',includeAudio:false,reframeX:.5,reframeY:.5,rangeOnly:false,
      },path.join(tmp,'zhou.mp4'));
      expect(result.status,result.error).toBe('done');
      expect(fs.statSync(result.file).size).toBeGreaterThan(4096);
    } finally {
      await s.waitForIdle();
      if(prior===undefined) delete process.env.VECTRAIL_CACHE_DIR; else process.env.VECTRAIL_CACHE_DIR=prior;
      fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
    }
  },60000);
});

