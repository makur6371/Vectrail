import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { layoutReferenceTitle, normalizeReferenceTitle } from '../src/shared/referenceLaunchEffects';
import { createEmptyProject, createSolidClip } from '../src/shared/project';
import { encodeRgbaPng } from '../src/main/engine/boardGenerator';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { applyReferencePointer, applyReferenceTitle } from '../src/main/engine/referenceLaunchEffects';
import { ProjectStore } from '../src/main/state';
const exec = promisify(execFile);

describe('native launch effects', () => {
  it('separates price units and keeps long Chinese text within a 9:16 safe width', () => {
    const v = normalizeReferenceTitle({ variant: 'version' });
    const price = normalizeReferenceTitle({ variant: 'price', title: '1699', unit: '元/次' });
    const short = normalizeReferenceTitle({ variant: 'short', title: '自动剪辑全流程', size: 650 });
    expect(v.depth).toBeGreaterThan(price.depth);
    expect(price.face).not.toBe(v.face);
    expect(short.title).toHaveLength(6);
    const a = layoutReferenceTitle(price, 540, 960);
    expect(a.unitX).toBeGreaterThan(a.x);
    expect(a.unitSize).toBeLessThan(a.size / 2);
    expect(layoutReferenceTitle(short, 540, 960).totalW).toBeLessThan(.9);
    expect(layoutReferenceTitle(normalizeReferenceTitle({ variant: 'price', unit: '' }), 540, 960).unitSize).toBe(0);
  });

  it('layers an independently editable green ring and percentage with a transparent-title foreground and exports the result', async () => {
    const beforeCache = process.env.VECTRAIL_CACHE_DIR;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-launch-effect-'));
    process.env.VECTRAIL_CACHE_DIR = tmp;
    const store = new ProjectStore();
    try {
      const clip = createEmptyProject(320, 240, 30);
      createSolidClip(clip, '#222222', 0, 4);
      store.replaceProject(clip, false);
      const outPng = path.join(tmp, 'foreground.png');
      const pixels = new Uint8Array(320 * 240 * 4);
      for (let y = 106; y < 200; y++) {
        for (let x = 133; x < 171; x++) pixels.set([215, 35, 35, 255], (y * 320 + x) * 4);
      }
      fs.writeFileSync(outPng, encodeRgbaPng(320, 240, pixels));
      const [front] = await store.importFiles([outPng]);
      const first = await applyReferenceTitle(store, { title: '3.0', y: .48, size: 410, depth: .026, duration: 2, foregroundId: front.id, foregroundMask: 'alpha' });
      const layered = first.snapshot.project;
      expect(layered.clips.filter((c) => c.kind === 'text')).toHaveLength(5);
      expect(layered.clips.at(-1)?.assetID).toBe(front.id);
      store.setPlayhead(2);
      const second = await applyReferencePointer(store, { value: '+64%', anchorX: .7, anchorY: .47, size: .21, trigger: .45, duration: 2,
        moveEnabled: true, moveStart: .54, moveEnd: .87, endAnchorX: .84, endAnchorY: .62 });
      const ring = second.snapshot.project.clips.find((c) => c.id === second.clipId);
      expect(ring?.transform).toMatchObject({ scale: .21, y: expect.closeTo(-.03), x: expect.closeTo(.2) });
      expect(ring?.transform?.keyframes?.[0].opacity).toBe(0);
      expect(ring?.transform?.keyframes).toContainEqual({ time: .87, x: expect.closeTo(.34), y: expect.closeTo(.12) });
      expect(second.snapshot.project.clips.some((c) => c.text?.string === '+64%')).toBe(true);

      const out = await store.exports.startExport(store.project, {
        format: 'video', shape: 'original', height: 240, codec: 'h264', quality: 'web', includeAudio: false, reframeX: .5, reframeY: .5, rangeOnly: false,
      }, path.join(tmp, 'preview.mp4'));
      expect(out.status, out.error).toBe('done');
      const frame = (s: number) => exec(FFMPEG_BIN, ['-v', 'error', '-ss', String(s), '-i', out.file, '-frames:v', '1',
        '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { encoding: 'buffer', maxBuffer: 1024 * 1024, windowsHide: true });
      const a = (await frame(1)).stdout;
      const b = (await frame(2.15)).stdout;
      const c = (await frame(2.95)).stdout;
      const moved = (await frame(3.57)).stdout;
      const read = (f: Buffer, x: number, y: number, ch: number) => f[(y * 320 + x) * 3 + ch];
      expect(read(a, 149, 116, 0)).toBeGreaterThan(170);
      expect(read(a, 149, 116, 1)).toBeLessThan(75);
      let before = 0, after = 0, far = 0, newPlace = 0, oldPlace = 0;
      for(let y=81;y<143;y++) for(let x=196;x<251;x++) {
        if (read(b,x,y,1) - read(b,x,y,0)>38) before++;
        if (read(c,x,y,1) - read(c,x,y,0)>38) after++;
        if (read(moved,x,y,1) - read(moved,x,y,0)>38) oldPlace++;
      }
      for(let y=59;y<166;y++) {
        if (read(c,286,y,1) - read(c,286,y,0)>38) far++;
      }
      for(let y=126;y<174;y++) for(let x=246;x<292;x++) {
        if (read(moved,x,y,1) - read(moved,x,y,0)>38) newPlace++;
      }
      expect(before).toBe(0);
      expect(after).toBeGreaterThan(20);
      expect(far).toBe(0);
      expect(oldPlace).toBeLessThan(10);
      expect(newPlace).toBeGreaterThan(20);
    } finally {
      await store.waitForIdle();
      if (beforeCache === undefined) delete process.env.VECTRAIL_CACHE_DIR;
      else process.env.VECTRAIL_CACHE_DIR = beforeCache;
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }, 60000);
});

