import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { activeCaptionWordIndex, buildAssCaptionsDocument, buildCaptionBlocks } from '../src/shared/captions';
import { createEmptyProject, makeClipsForAsset } from '../src/shared/project';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';

function fixture(single = false) {
  const p = createEmptyProject(320, 180, 30);
  const asset = { id: 'caption-fixture', path: 'caption.mp4', name: 'caption.mp4',
    kind: 'video' as const, duration: 2, width: 320, height: 180, fps: 30, hasAudio: true };
  p.assets.push(asset);
  const [clip] = makeClipsForAsset(p, asset, 0, p.videoTracks[0].id, p.audioTracks[0].id);
  p.clips.push({ ...clip, captioned: true });
  p.captions = { size: 180, position: .70, highlight: true, preset: 'classic' };
  const first = { start: .1, end: .3, text: 'FIRST' };
  const second = { start: .55, end: .75, text: 'SECOND' };
  const tr = { [asset.id]: { duration: 2, words: single ? [first] : [first, second] } };
  return { p, tr, size: { width: p.width, height: p.height } };
}

describe('caption highlight preview/export timing', () => {
  it('uses actual word boundaries in multi-word and single-word captions', () => {
    for (const single of [false, true]) {
      const { p, tr, size } = fixture(single);
      const [block] = buildCaptionBlocks(p, tr);
      const timeline = buildAssCaptionsDocument(p, tr, size);
      expect(activeCaptionWordIndex(block.words, .3)).toBe(-1);
      expect(activeCaptionWordIndex(block.words, .55)).toBe(single ? -1 : 1);
      expect(timeline).toMatch(/Dialogue: 1,0:00:00.10,0:00:00.30,.*\\1c&H001C4AFF/);
      expect(timeline).toMatch(single
        ? /Dialogue: 1,0:00:00.30,0:00:00.70,Default,,0,0,0,,FIRST/
        : /Dialogue: 1,0:00:00.30,0:00:00.55,Default,,0,0,0,,FIRST SECOND/);
      expect(buildAssCaptionsDocument(p, tr, size, .3)).toMatch(/Dialogue: .*,,FIRST(?: SECOND)?$/m);
      expect(buildAssCaptionsDocument(p, tr, size, block.end)).not.toContain('Dialogue:');
    }
  });

  it('burns highlights only while words are spoken, preserving plain text in both pauses', () => {
    const { p, tr, size } = fixture();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-caption-timing-'));
    try {
      fs.writeFileSync(path.join(tmp, 'captions.ass'), buildAssCaptionsDocument(p, tr, size));
      const frames = execFileSync(FFMPEG_BIN, [
        '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=320x180:r=20:d=1',
        '-vf', 'ass=captions.ass', '-threads:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-',
      ], { cwd: tmp, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
      const count = (frame: number) => {
        let red = 0, white = 0;
        const frameBytes = 320 * 180 * 3;
        for (let i = frame * frameBytes; i < (frame + 1) * frameBytes; i += 3) {
          const [r, g, b] = [frames[i], frames[i + 1], frames[i + 2]];
          if (r > 160 && r > g + 70 && r > b + 70) red++;
          if (r > 160 && g > 160 && b > 160) white++;
        }
        return { red, white };
      };
      expect(count(4).red).toBeGreaterThan(30); // 0.20 sec, first word
      expect(count(8)).toEqual({ red: 0, white: expect.any(Number) }); // 0.40 sec, pause
      expect(count(8).white).toBeGreaterThan(30);
      expect(count(13).red).toBeGreaterThan(30); // 0.65 sec, second word
      expect(count(17).red).toBe(0); // 0.85 sec, caption tail
      expect(count(17).white).toBeGreaterThan(30);
    } finally {
      fs.unlinkSync(path.join(tmp, 'captions.ass'));
      fs.rmdirSync(tmp);
    }
  }, 20000);
});

