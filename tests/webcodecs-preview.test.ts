import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ALL_FORMATS, BufferSource, Input } from 'mediabunny';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { isWebCodecsAvailable, WebCodecsVideoProvider } from '../src/renderer/engine/webcodecsPlayer';
import type { MediaAsset } from '../src/shared/types';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function makeSampleMp4(filePath: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      FFMPEG_BIN,
      ['-y', '-f', 'lavfi', '-i', 'color=c=green:s=320x240:d=0.6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', filePath],
      { windowsHide: true }
    );
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exit ${code}`))));
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Mediabunny + WebCodecs preview provider', () => {
  it('demuxes real MP4 tracks cleanly via Mediabunny Input', async () => {
    const dir = makeTempDir('vectrail-wc-');
    const mp4Path = path.join(dir, 'sample.mp4');
    await makeSampleMp4(mp4Path);
    const bytes = fs.readFileSync(mp4Path);
    const input = new Input({
      formats: ALL_FORMATS,
      source: new BufferSource(bytes),
    });
    try {
      const track = await input.getPrimaryVideoTrack();
      expect(track).not.toBeNull();
      expect(track!.displayWidth).toBe(320);
      expect(track!.displayHeight).toBe(240);
    } finally {
      input.dispose();
    }
  });

  it('degrades gracefully without throwing when WebCodecs VideoDecoder is unavailable in Node', () => {
    expect(isWebCodecsAvailable()).toBe(false);
    const provider = new WebCodecsVideoProvider();
    const asset: MediaAsset = {
      id: 'v1',
      name: 'sample.mp4',
      path: 'C:\\missing\\sample.mp4',
      kind: 'video',
      duration: 2,
      width: 1920,
      height: 1080,
      fps: 30,
      hasAudio: false,
    };
    expect(provider.isAssetUnsupported(asset)).toBe(true);
    expect(provider.isAssetReady(asset)).toBe(false);
    provider.syncClip(asset, 0.5, true, false);
    expect(provider.getFrame(asset, 0.5, true)).toBeNull();
    provider.pauseAll();
    provider.dispose();
  });
});
