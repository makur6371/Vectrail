import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ExportManager } from '../src/main/engine/exporter';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { ProjectStore, writeFileAtomicSync } from '../src/main/state';

const execFileAsync = promisify(execFile);

describe('Shared Core P0/P1: Atomic Save, Recovery, Export Probe/Fault-Injection & Relink/Portable Migration', () => {
  let tmpDir: string;
  let prevCache: string | undefined;

  beforeEach(() => {
    prevCache = process.env.VECTRAIL_CACHE_DIR;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-p0p1-'));
    process.env.VECTRAIL_CACHE_DIR = path.join(tmpDir, 'cache');
  });

  afterEach(() => {
    if (prevCache === undefined) delete process.env.VECTRAIL_CACHE_DIR;
    else process.env.VECTRAIL_CACHE_DIR = prevCache;
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  });

  it('atomic save protects existing project on injected write/rename faults and exposes visible save error', () => {
    const projPath = path.join(tmpDir, 'project', 'safe.vectrail');
    const store = new ProjectStore();
    store.mutate((p) => {
      p.clips.push({
        id: 'solid-1',
        trackID: p.videoTracks[0].id,
        kind: 'solid',
        color: { r: 0.1, g: 0.4, b: 0.8, a: 1 },
        start: 0,
        duration: 2,
      });
    });
    store.saveToFile(projPath);
    const originalBytes = fs.readFileSync(projPath);
    const originalHash = createHash('sha256').update(originalBytes).digest('hex');

    store.mutate((p) => {
      p.clips[0].duration = 5;
    });

    // Fault 1: before-write
    expect(() => store.saveToFile(projPath, { faultInject: 'before-write' })).toThrow(/Injected fault/);
    expect(store.lastSaveError).toMatch(/Injected fault/);
    expect(store.snapshot().lastSaveError).toMatch(/Injected fault/);
    expect(createHash('sha256').update(fs.readFileSync(projPath)).digest('hex')).toBe(originalHash);

    // Fault 2: before-rename
    expect(() => store.saveToFile(projPath, { faultInject: 'before-rename' })).toThrow(/Injected fault/);
    expect(createHash('sha256').update(fs.readFileSync(projPath)).digest('hex')).toBe(originalHash);
    expect(fs.readdirSync(path.dirname(projPath)).filter((f) => f.includes('.tmp.'))).toEqual([]);

    // Direct writeFileAtomicSync fault check
    expect(() => writeFileAtomicSync(projPath, '{"broken":true}', { faultInject: 'before-rename' })).toThrow();
    expect(createHash('sha256').update(fs.readFileSync(projPath)).digest('hex')).toBe(originalHash);

    // Successful save clears lastSaveError
    store.saveToFile(projPath);
    expect(store.lastSaveError).toBeUndefined();
    expect(store.snapshot().lastSaveError).toBeUndefined();
    store.dispose();
  });

  it('writes unsaved recovery snapshot and restores dirty work cleanly', async () => {
    const store1 = new ProjectStore();
    store1.mutate((p) => {
      p.clips.push({
        id: 'rec-clip',
        trackID: p.videoTracks[0].id,
        kind: 'solid',
        color: { r: 0.9, g: 0.2, b: 0.3, a: 1 },
        start: 0,
        duration: 3,
      });
    });
    await new Promise((r) => setTimeout(r, 1400));
    const info = store1.getRecoveryInfo();
    expect(info).not.toBeNull();
    expect(info?.clipCount).toBe(1);
    store1.dispose();

    const store2 = new ProjectStore();
    expect(store2.restoreRecoverySnapshot()).toBe(true);
    expect(store2.isDirty).toBe(true);
    expect(store2.project.clips).toHaveLength(1);
    expect(store2.project.clips[0].id).toBe('rec-clip');
    store2.clearRecoverySnapshot();
    expect(store2.getRecoveryInfo()).toBeNull();
    store2.dispose();
  });

  it('exporter uses same-dir temp output, probes before promote, and preserves existing file on fault/failure/cancel', async () => {
    const outDir = path.join(tmpDir, 'exports');
    fs.mkdirSync(outDir, { recursive: true });
    const outPath = path.join(outDir, 'existing.mp4');
    const sentinel = Buffer.from('SENTINEL_DO_NOT_OVERWRITE_VIDEO');
    const sentinelHash = createHash('sha256').update(sentinel).digest('hex');
    fs.writeFileSync(outPath, sentinel);

    const exporter = new ExportManager(() => {});
    const store = new ProjectStore();
    store.mutate((p) => {
      p.clips.push({
        id: 'c1',
        trackID: p.videoTracks[0].id,
        kind: 'solid',
        color: { r: 0.2, g: 0.5, b: 0.7, a: 1 },
        start: 0,
        duration: 1.5,
      });
    });

    // 1. Real FFmpeg muxer error preserves an existing target (independent of encoder).
    const invalidTarget = path.join(outDir, 'existing.not_a_media_container');
    fs.writeFileSync(invalidTarget, sentinel);
    const failJob = await exporter.startExport(
      store.project,
      { format: 'video', height: 180, codec: 'h264', quality: 'web', includeAudio: false, shape: 'original', reframeX: 0, reframeY: 0, rangeOnly: false },
      invalidTarget
    );
    expect(failJob.status).toBe('failed');
    expect(createHash('sha256').update(fs.readFileSync(invalidTarget)).digest('hex')).toBe(sentinelHash);
    expect(createHash('sha256').update(fs.readFileSync(outPath)).digest('hex')).toBe(sentinelHash);

    // 2. Fault injection right before atomic rename (after real FFmpeg + ffprobe succeeded!)
    const faultJob = await exporter.startExport(
      store.project,
      { format: 'video', height: 180, codec: 'h264', quality: 'web', includeAudio: false, shape: 'original', reframeX: 0, reframeY: 0, rangeOnly: false },
      outPath,
      {},
      {},
      {
        beforePromote: (staging) => {
          expect(path.dirname(staging)).toBe(outDir);
          expect(fs.existsSync(staging)).toBe(true);
          throw new Error('Injected post-probe promotion fault');
        },
      }
    );
    expect(faultJob.status).toBe('failed');
    expect(faultJob.error).toMatch(/Injected post-probe promotion fault/);
    expect(createHash('sha256').update(fs.readFileSync(outPath)).digest('hex')).toBe(sentinelHash);
    expect(fs.readdirSync(outDir).filter((f) => f.includes('.tmp'))).toEqual([]);

    // 3. Cancellation preserves existing output
    const cancelPromise = exporter.startExport(
      store.project,
      { format: 'video', height: 360, codec: 'h264', quality: 'web', includeAudio: false, shape: 'original', reframeX: 0, reframeY: 0, rangeOnly: false },
      outPath
    );
    await new Promise((r) => setTimeout(r, 60));
    const running = exporter.list().find((j) => j.status === 'running');
    if (running) exporter.cancel(running.id);
    const cancelJob = await cancelPromise;
    if (cancelJob.status === 'cancelled') {
      expect(createHash('sha256').update(fs.readFileSync(outPath)).digest('hex')).toBe(sentinelHash);
    }

    // 4. Clean export replaces output after ffprobe verification
    const okJob = await exporter.startExport(
      store.project,
      { format: 'video', height: 180, codec: 'h264', quality: 'web', includeAudio: false, shape: 'original', reframeX: 0, reframeY: 0, rangeOnly: false },
      outPath
    );
    expect(okJob.status).toBe('done');
    expect(createHash('sha256').update(fs.readFileSync(outPath)).digest('hex')).not.toBe(sentinelHash);
    expect(fs.readdirSync(outDir).filter((f) => f.includes('.tmp'))).toEqual([]);
    store.dispose();
  }, 45000);

  it('detects missing media, batch-relinks, and exports portable project across moved directories', async () => {
    const srcDir = path.join(tmpDir, 'source');
    fs.mkdirSync(srcDir, { recursive: true });
    const mediaA = path.join(srcDir, 'footage-a.mp4');
    await execFileAsync(
      FFMPEG_BIN,
      ['-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=1', '-c:v', 'libx264', mediaA],
      { windowsHide: true }
    );

    const store = new ProjectStore();
    await store.importFiles([mediaA]);
    await store.waitForIdle();
    expect(store.getMissingAssetIds()).toEqual([]);

    // Pack into portable bundle
    const portableDir = path.join(tmpDir, 'portable-bundle');
    const packReport = store.exportPortableProject(portableDir, { projectFileName: 'portable.vectrail' });
    expect(packReport.copiedAssets).toHaveLength(1);
    expect(packReport.missingAssets).toHaveLength(0);
    expect(fs.existsSync(packReport.projectFile)).toBe(true);

    // Move portable folder to simulate another OS / directory path where original absolute path is gone
    const movedDir = path.join(tmpDir, 'moved-machine');
    fs.renameSync(portableDir, movedDir);
    fs.unlinkSync(mediaA);

    const store2 = new ProjectStore();
    store2.openFromFile(path.join(movedDir, 'portable.vectrail'));
    await store2.waitForIdle();
    expect(store2.getMissingAssetIds()).toEqual([]);
    expect(store2.project.assets[0].path).toBe(path.join(movedDir, 'media', 'footage-a.mp4'));

    // Also test batch relinkMissingAssets when media was moved externally
    const externalMediaDir = path.join(tmpDir, 'external-footage');
    fs.mkdirSync(externalMediaDir, { recursive: true });
    const movedAsset = path.join(externalMediaDir, 'footage-a.mp4');
    fs.renameSync(store2.project.assets[0].path, movedAsset);
    expect(store2.getMissingAssetIds()).toHaveLength(1);

    const relinkReport = await store2.relinkMissingAssets([externalMediaDir]);
    expect(relinkReport.relinked).toHaveLength(1);
    expect(relinkReport.unresolved).toHaveLength(0);
    expect(store2.getMissingAssetIds()).toEqual([]);
    expect(store2.project.assets[0].path).toBe(fs.realpathSync(movedAsset));

    store.dispose();
    store2.dispose();
  }, 30000);
});
