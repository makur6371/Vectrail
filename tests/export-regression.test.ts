import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FFMPEG_BIN, probeMediaAsset, inspectExportQa } from '../src/main/engine/ffmpeg';
import { ExportManager } from '../src/main/engine/exporter';
import { createEmptyProject, newId } from '../src/shared/project';
const exec = promisify(execFile);

describe('export duration and black flash regression (real FFmpeg)', () => {
  let tmp: string;
  const colors = ['red', 'lime', 'blue', 'yellow'];
  beforeAll(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-export-regression-'));
    for (const [idx, color] of colors.entries()) {
      const ext = idx === 3 ? 'mkv' : 'mp4';
      await exec(FFMPEG_BIN, [
        '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=' + color + ':s=320x180:r=60:d=1.5',
        '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=1.55',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(tmp, idx + '.' + ext),
      ], { windowsHide: true });
    }
  }, 30000);
  afterAll(() => {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('imports visual stream duration for MP4 and Matroska and exports four cuts with no black flash', async () => {
    const p = createEmptyProject(320, 180, 60);
    let start = 0;
    for (let i = 0; i < colors.length; i++) {
      const asset = await probeMediaAsset(path.join(tmp, i + (i === 3 ? '.mkv' : '.mp4')));
      // Both formats carry an audio tail; the timeline must use picture stream duration.
      expect(asset.duration).toBeCloseTo(1.5, 3);
      p.assets.push(asset);
      const linkID = newId();
      p.clips.push({ id: newId(), trackID: p.videoTracks[0].id, kind: 'video', assetID: asset.id, start, duration: asset.duration, sourceStart: 0, linkID });
      p.clips.push({ id: newId(), trackID: p.audioTracks[0].id, kind: 'audio', assetID: asset.id, start, duration: asset.duration, sourceStart: 0, linkID });
      start += asset.duration;
    }
    const target = path.join(tmp, 'actual-export.mp4');
    const mgr = new ExportManager(() => {});
    const job = await mgr.startExport(p, {format: 'video', codec:'h264', quality:'web', includeAudio:true, shape:'original', height:180, reframeX:.5, reframeY:.5, rangeOnly:false}, target);
    const until = Date.now() + 60000;
    while (mgr.list().find(j => j.id === job.id)?.status === 'running' && Date.now() < until) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    expect(mgr.list().find(j => j.id === job.id), JSON.stringify(mgr.list())).toMatchObject({ status:'done' });
    const qa = await inspectExportQa(target,{expectedFps:60,expectedHeight:180,expectedWidth:320,expectedSampleRate:48000});
    expect(qa.video?.nbFrames).toBe(360);
    expect(qa.duration).toBeCloseTo(6, 2);
    expect(qa.blackSegments).toEqual([]);
    expect(qa.warnings).toEqual([]);
    expect(qa.ok).toBe(true);
  }, 80000);
  it('detects intentional black flash, rejects wrong dimensions and missing expected audio', async () => {
    const target = path.join(tmp,'flash.mp4');
    await exec(FFMPEG_BIN,['-y','-v','error','-f','lavfi','-i','color=c=red:s=320x180:r=60:d=1',
      '-f','lavfi','-i','color=c=black:s=320x180:r=60:d=0.05','-f','lavfi','-i','color=c=lime:s=320x180:r=60:d=1',
      '-filter_complex','[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]','-map','[v]','-c:v','libx264','-pix_fmt','yuv420p',target], {windowsHide:true});
    const qa = await inspectExportQa(target,{expectedWidth:640,expectedSampleRate:48000});
    expect(qa.ok).toBe(false);
    expect(qa.blackSegments[0].duration).toBeGreaterThanOrEqual(.049);
    expect(qa.warnings.join(' ')).toMatch(/width/);
    expect(qa.warnings.join(' ')).toMatch(/audio stream/);
  }, 30000);
});
