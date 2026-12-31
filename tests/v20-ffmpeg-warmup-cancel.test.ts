import { it, expect } from 'vitest';
import { runFfmpegBuffer } from '../src/main/engine/ffmpeg';

it('real FFmpeg cancels a paced synthetic job and rejects after termination', async ()=>{
  const controller=new AbortController();
  const start=Date.now();
  const pending=runFfmpegBuffer(['-v','error','-re','-f','lavfi','-i','color=c=black:s=16x16:r=10:d=30','-f','null','-'],controller.signal,5000);
  const timer=setTimeout(()=>controller.abort(),120);
  try{await expect(pending).rejects.toThrow('cancelled');expect(Date.now()-start).toBeLessThan(3500);}
  finally{clearTimeout(timer);}
  const fresh=await runFfmpegBuffer(['-v','error','-f','lavfi','-i','color=c=red:s=16x16:r=1:d=1','-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
  expect(fresh.length).toBe(16*16*3);
},10000);
