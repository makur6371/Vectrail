import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { ProjectStore } from '../src/main/state';

const exec = promisify(execFile);

describe('ProjectStore background scrub lifecycle', () => {
  it('does not resolve waitForIdle until all queued video scrub strips finish writing', async () => {
    const prior = process.env.VECTRAIL_CACHE_DIR;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-scrub-idle-'));
    process.env.VECTRAIL_CACHE_DIR = tmp;
    const store = new ProjectStore();
    try {
      const paths = ['red', 'blue'].map((color) => path.join(tmp, color + '.mp4'));
      for (const [index, color] of ['red', 'blue'].entries()) {
        await exec(FFMPEG_BIN, ['-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:r=24:d=2`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', paths[index]], { windowsHide: true });
      }
      const assets = await store.importFiles(paths);
      expect(assets).toHaveLength(2);
      await store.waitForIdle();
      for (const asset of assets) {
        const strip = store.scrubCache.get(asset.id);
        expect(strip?.files.length).toBeGreaterThan(0);
        expect(strip?.files.every((file) => fs.existsSync(file))).toBe(true);
        expect(fs.existsSync(path.join(path.dirname(strip!.files[0]), 'manifest.json'))).toBe(true);
      }
    } finally {
      await store.waitForIdle();
      if (prior === undefined) delete process.env.VECTRAIL_CACHE_DIR;
      else process.env.VECTRAIL_CACHE_DIR = prior;
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }, 60000);
});
