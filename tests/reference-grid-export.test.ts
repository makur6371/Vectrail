import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { placeReferenceGrid } from '../src/main/engine/referenceGrid';
import { MCPServer } from '../src/main/mcp/server';
import { ProjectStore } from '../src/main/state';
import { createSolidClip, createEmptyProject } from '../src/shared/project';
import { normalizeReferenceGrid, REFERENCE_GRIDS } from '../src/shared/referenceGrid';

const execAsync = promisify(execFile);

describe('reference-grid placement and video output', () => {
  const originalCache = process.env.VECTRAIL_CACHE_DIR;
  let tmp: string;
  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-reference-grid-'));
    process.env.VECTRAIL_CACHE_DIR = tmp;
  });
  afterAll(() => {
    if (originalCache === undefined) delete process.env.VECTRAIL_CACHE_DIR;
    else process.env.VECTRAIL_CACHE_DIR = originalCache;
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('adds a separate bottom layer at the playhead, preserves the old layer, and exports visible grid pixels', async () => {
    const store = new ProjectStore();
    const p = createEmptyProject(640, 360, 30);
    const existing = createSolidClip(p, '#ff5500', 0, 0.5);
    store.replaceProject(p, false);
    store.playhead = 0.5;
    const grid = normalizeReferenceGrid({ background: '#111111', line: '#ffffff', spacing: 64, lineWidth: 8, opacity: .8 });
    const placed = await placeReferenceGrid(store, grid, 1, 'Grid QA');
    const v = placed.snapshot.project;
    expect(v.videoTracks).toHaveLength(2);
    expect(v.clips.find((c) => c.id === existing.id)).toMatchObject(existing);
    expect(v.clips.find((c) => c.id === placed.clipId)).toMatchObject({
      trackID: v.videoTracks[0].id, start: .5, duration: 1, kind: 'image',
    });

    const changed = await placeReferenceGrid(store, { ...grid, spacing: 56 }, 10, 'Grid QA', placed.clipId);
    expect(changed.clipId).toBe(placed.clipId);
    expect(changed.snapshot.project.videoTracks).toEqual(v.videoTracks);
    expect(changed.snapshot.project.clips.find((c) => c.id === placed.clipId)).toMatchObject({ start: .5, duration: 1 });
    expect(changed.snapshot.project.assets.find((a) => a.id === changed.snapshot.project.clips.find((c) => c.id === placed.clipId)?.assetID)?.referenceGrid?.spacing).toBe(56);
    const out = await new MCPServer(store).handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'export', arguments: { name: 'reference-grid-qa', height: 360, quality: 'web', wait: true } },
    });
    const result = JSON.parse((out?.result as { content: { text: string }[] }).content[0].text);
    expect(result).toMatchObject({ status: 'done' });
    const { stdout } = await execAsync(FFMPEG_BIN,
      ['-v', 'error', '-ss', '0.9', '-i', result.file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
      { encoding: 'buffer', maxBuffer: 1024 * 1024 * 8, windowsHide: true });
    expect(stdout.length).toBe(640 * 360 * 3);
    const reds: number[] = [];
    for (let x = 0; x < 640; x++) reds.push(stdout[(24 * 640 + x) * 3]);
    expect(Math.min(...reds)).toBeLessThan(45);
    expect(Math.max(...reds)).toBeGreaterThan(130);
  }, 60000);

  it('imports the mirrored preset as motion, preserves the canvas, and decodes different phases', async () => {
    const store = new ProjectStore();
    store.replaceProject(createEmptyProject(320, 180, 30), false);
    const placed = await placeReferenceGrid(store, REFERENCE_GRIDS[2].grid, 1, 'Grid motion');
    await store.waitForIdle();
    expect(placed.snapshot.project).toMatchObject({ width: 320, height: 180, fps: 30 });
    const item = placed.snapshot.project.clips.find((c) => c.id === placed.clipId)!;
    expect(item.kind).toBe('video');
    const media = placed.snapshot.project.assets.find((m) => m.id === item.assetID)!;
    expect(media.hasAudio).toBe(false);
    const raw = (at: number) => execAsync(FFMPEG_BIN,
      ['-v', 'error', '-ss', String(at), '-i', media.path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
      { encoding: 'buffer', maxBuffer: 1024 * 1024 * 4, windowsHide: true });
    const a = (await raw(.1)).stdout;
    const b = (await raw(.5)).stdout;
    expect(a.length).toBe(320 * 180);
    expect(a.equals(b)).toBe(false);
    const center = a.subarray(77 * 320, 102 * 320);
    expect(Math.max(...center)).toBeLessThan(4);
  }, 60000);
});

