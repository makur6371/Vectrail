import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { ProjectStore } from '../src/main/state';
import { createEmptyProject, createSolidClip, projectDuration } from '../src/shared/project';
import { appendSuperDouTemplate } from '../src/shared/referenceSuperDou';

const run = promisify(execFile);
describe('SuperDou native reference layouts', () => {
  it('keeps titles, media, duration and playhead location independently editable', () => {
    const p = createEmptyProject(720, 1280, 24);
    const prior = createSolidClip(p, '#ffffff', 0, 5);
    p.assets.push({ id: 'still', kind: 'image', name: 'Still', path: 'example.png', duration: 0, width: 720, height: 1280, fps: 0, hasAudio: false });
    const r = appendSuperDouTemplate(p, { kind: 'paragraph', title: 'Custom title', duration: 2.5, leftAssetId: 'still', start: 1.5 }, false);
    expect(p.clips).toEqual([prior]);
    expect(r.project.clips[0]).toEqual(prior);
    expect(r.project.clips.find(c => c.id === r.firstClipId)?.text?.string).toBe('Custom title');
    expect(r.project.clips.find(c => c.assetID === 'still')?.kind).toBe('image');
    expect(r.project.clips.slice(1).every(c => Math.abs(c.start + c.duration - 4) < 1e-6)).toBe(true);
    expect(projectDuration(r.project)).toBe(5);
  });

  it('keeps a short source on its own track and freezes to the card end, without adding source audio', () => {
    const p = createEmptyProject(1920, 1080, 24);
    p.assets.push({ id: 'raw', kind: 'video', name: 'Source', path: 'example.mp4', duration: 1, width: 1920, height: 1080, fps: 24, hasAudio: true });
    const { project } = appendSuperDouTemplate(p, { kind: 'comparison', duration: 4, leftAssetId: 'raw', rightAssetId: 'raw' }, false);
    const videos = project.clips.filter(c => c.kind === 'video');
    expect(videos).toHaveLength(4);
    const playback = videos.filter(c => !c.freeze);
    expect(playback[0].start).toBe(playback[1].start);
    expect(playback[0].trackID).not.toBe(playback[1].trackID);
    expect(playback[0].transform!.x).toBeLessThan(0);
    expect(playback[1].transform!.x).toBeGreaterThan(0);
    expect(videos.filter(c => c.freeze).every(c => Math.abs(c.start + c.duration - 4) < 1e-6)).toBe(true);
    expect(project.clips.some(c => c.kind === 'audio')).toBe(false);
  });

  it('exports actual media in the panes and paper between them', async () => {
    const previous = process.env.VECTRAIL_CACHE_DIR;
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'vectrail-superdou-'));
    process.env.VECTRAIL_CACHE_DIR = tmp;
    const app = new ProjectStore();
    try {
      const source = path.join(tmp, 'green.mp4');
      await run(FFMPEG_BIN, ['-v','error','-f','lavfi','-i','color=c=lime:s=320x180:r=24:d=2','-c:v','libx264','-pix_fmt','yuv420p',source], { windowsHide: true });
      app.replaceProject(createEmptyProject(320, 180, 24), false);
      const [asset] = await app.importFiles([source]);
      const r = appendSuperDouTemplate(app.project, { kind: 'comparison', duration: 2, leftAssetId: asset.id, rightAssetId: asset.id }, false);
      app.replaceProject(r.project, true);
      const target = path.join(tmp, 'comparison.mp4');
      const job = await app.exports.startExport(app.project, {
        format: 'video', shape: 'original', height: 180, codec: 'h264', quality: 'web',
        includeAudio: false, reframeX: .5, reframeY: .5, rangeOnly: false,
      }, target);
      expect(job.status, job.error).toBe('done');
      const { stdout: bytes } = await run(FFMPEG_BIN, ['-v','error','-ss','1','-i',target,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'], { encoding: 'buffer', windowsHide: true });
      const pixel = (x: number, y: number) => [...bytes.subarray((y * 320 + x) * 3, (y * 320 + x) * 3 + 3)];
      for (const x of [87, 233]) {
        const [red, green, blue] = pixel(x, 105);
        expect(green - Math.max(red, blue)).toBeGreaterThan(100);
      }
      expect(Math.min(...pixel(160, 105))).toBeGreaterThan(180);
    } finally {
      if (previous === undefined) delete process.env.VECTRAIL_CACHE_DIR;
      else process.env.VECTRAIL_CACHE_DIR = previous;
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 40000);
});
