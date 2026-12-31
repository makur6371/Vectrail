import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DependencyManager, extractFfmpegBinariesFromZip, listSourceCandidates } from '../src/main/engine/dependencyManager';
import { ExportManager } from '../src/main/engine/exporter';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { AgentSessionManager } from '../src/main/magic/agentSessionManager';
import { MCPServer } from '../src/main/mcp/server';
import { NekoDropWatcher } from '../src/main/plugins/ios-import/nekodrop';
import { IosImportPlugin } from '../src/main/plugins/ios-import/service';
import { ProjectStore } from '../src/main/state';

const execFileAsync = promisify(execFile);

function buildSyntheticZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const compressed = zlib.deflateRawSync(entry.data);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(entry.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localParts.push(localHeader, nameBuf, compressed);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(8, 10);
    cdHeader.writeUInt32LE(compressed.length, 20);
    cdHeader.writeUInt32LE(entry.data.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt32LE(offset, 42);
    cdParts.push(cdHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + compressed.length;
  }
  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

describe('Vectrail v1.4/2.0 Core Safety, Dependency Doctor & NekoDrop QA', () => {
  let tmpDir: string;
  let prevCache: string | undefined;

  beforeEach(() => {
    prevCache = process.env.VECTRAIL_CACHE_DIR;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-v14-safety-'));
    process.env.VECTRAIL_CACHE_DIR = path.join(tmpDir, 'cache');
  });

  afterEach(() => {
    if (prevCache === undefined) delete process.env.VECTRAIL_CACHE_DIR;
    else process.env.VECTRAIL_CACHE_DIR = prevCache;
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  });

  it('performs atomic project save, crash recovery restore, missing asset detection/relink, and project-bound session rebinding', async () => {
    const mediaA = path.join(tmpDir, 'clip-a.mp4');
    const mediaB = path.join(tmpDir, 'clip-b.mp4');
    await execFileAsync(
      FFMPEG_BIN,
      ['-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=1', '-c:v', 'libx264', mediaA],
      { windowsHide: true }
    );
    fs.copyFileSync(mediaA, mediaB);

    const store = new ProjectStore();
    const mcp = new MCPServer(store);
    const mgr = new AgentSessionManager(store, mcp);

    await store.importFiles([mediaA]);
    await store.waitForIdle();
    expect(store.project.assets).toHaveLength(1);
    expect(store.getMissingAssetIds()).toEqual([]);

    mgr.createSession('codex');
    expect(mgr.listSessions(true)).toHaveLength(1);

    // Wait slightly past recovery debounce (1200ms) and verify recovery snapshot exists while dirty
    await new Promise((r) => setTimeout(r, 1400));
    const recInfo = store.getRecoveryInfo();
    expect(recInfo).not.toBeNull();
    expect(recInfo?.assetCount).toBe(1);

    // Save project atomically -> recovery cleared, session rebound to saved filePath
    const oldKey = store.sessionProjectKey;
    const projPath = path.join(tmpDir, 'projects', 'demo.vectrail');
    store.saveToFile(projPath);
    mgr.rebindProjectKey(oldKey, store.sessionProjectKey);
    expect(fs.existsSync(projPath)).toBe(true);
    expect(store.getRecoveryInfo()).toBeNull();
    expect(mgr.listSessions(true)[0]?.projectKey).toBe(path.resolve(projPath));

    // Simulate moving mediaA -> missing asset detected -> relink to mediaB preserves timeline
    fs.unlinkSync(mediaA);
    expect(store.getMissingAssetIds()).toEqual([store.project.assets[0].id]);
    await store.relinkAsset(store.project.assets[0].id, mediaB);
    expect(store.getMissingAssetIds()).toEqual([]);
    expect(store.project.assets[0].path).toBe(path.resolve(mediaB));

    // Creating a new project isolates its session list from the saved project's sessions
    store.newProject();
    expect(mgr.listSessions(true)).toHaveLength(0);
    store.openFromFile(projPath);
    expect(mgr.listSessions(true)).toHaveLength(1);

    store.dispose();
  }, 30000);

  it('stages exports in a temp file and preserves an existing output file if FFmpeg fails or is cancelled', async () => {
    const outPath = path.join(tmpDir, 'final.mp4');
    const originalBytes = Buffer.from('ORIGINAL_EXPORT_CONTENT_DO_NOT_OVERWRITE');
    const originalHash = createHash('sha256').update(originalBytes).digest('hex');
    fs.writeFileSync(outPath, originalBytes);

    const exporter = new ExportManager(() => {});
    const store = new ProjectStore();
    store.mutate((p) => {
      p.clips.push({
        id: 'c1',
        trackID: p.videoTracks[0].id,
        kind: 'solid',
        color: { r: 0.2, g: 0.3, b: 0.4, a: 1 },
        start: 0,
        duration: 4,
      });
    });

    // Trigger a genuine FFmpeg muxer failure independently of hardware encoder.
    const invalidTarget = path.join(tmpDir, 'existing.not_a_media_container');
    fs.writeFileSync(invalidTarget, originalBytes);
    const job = await exporter.startExport(
      store.project,
      { format: 'video', height: 180, codec: 'h264', quality: 'web', includeAudio: false, shape: 'original', reframeX: 0, reframeY: 0, rangeOnly: false },
      invalidTarget
    );
    expect(job.status).toBe('failed');
    expect(createHash('sha256').update(fs.readFileSync(invalidTarget)).digest('hex')).toBe(originalHash);
    const afterHash = createHash('sha256').update(fs.readFileSync(outPath)).digest('hex');
    expect(afterHash).toBe(originalHash);

    // Also test mid-export cancel preserves existing output file
    const cancelPromise = exporter.startExport(
      store.project,
      { format: 'video', height: 360, codec: 'h264', quality: 'web', includeAudio: false, shape: 'original', reframeX: 0, reframeY: 0, rangeOnly: false },
      outPath
    );
    await new Promise((r) => setTimeout(r, 80));
    const running = exporter.list().find((j) => j.status === 'running');
    if (running) exporter.cancel(running.id);
    const cancelledJob = await cancelPromise;
    expect(['cancelled', 'done']).toContain(cancelledJob.status);
    if (cancelledJob.status === 'cancelled') {
      expect(createHash('sha256').update(fs.readFileSync(outPath)).digest('hex')).toBe(originalHash);
    }

    const leftovers = fs.readdirSync(tmpDir).filter((f) => f.includes('.tmp'));
    expect(leftovers).toEqual([]);
    store.dispose();
  }, 30000);

  it('runs DependencyDoctor, blocks zip-slip entries, and flags legacy 6.1.1 and unverified platform candidates honestly', async () => {
    const dm = new DependencyManager();
    const report = await dm.runDoctor();
    expect(report.appDataWritable).toBe(true);
    expect(report.ffmpegAvailable).toBe(true);
    expect(report.ffprobeAvailable).toBe(true);
    expect(report.items.some((i) => i.id === 'ffmpeg' && i.status !== 'missing')).toBe(true);

    const winSources = listSourceCandidates('win32-x64');
    const legacy = winSources.find((s) => s.id === 'npmmirror-611');
    expect(legacy?.isLegacy).toBe(true);
    expect(legacy?.missingCapabilities).toContain('whisper filter');

    const macSources = listSourceCandidates('darwin-arm64', 'darwin', 'arm64');
    expect(macSources.find((s) => s.id === 'npmmirror-611')?.verifiedOnHost).toBe(false);

    const exeName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
    const probeName = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe';
    const goodZip = buildSyntheticZip([
      { name: `pkg/bin/${exeName}`, data: Buffer.from('MZ-ffmpeg-test') },
      { name: `pkg/bin/${probeName}`, data: Buffer.from('MZ-ffprobe-test') },
    ]);
    const destBin = path.join(tmpDir, 'zip-out');
    const extracted = extractFfmpegBinariesFromZip(goodZip, destBin);
    expect(extracted).toHaveLength(2);

    const badZip = buildSyntheticZip([{ name: `../../evil-${exeName}`, data: Buffer.from('bad') }]);
    expect(() => extractFfmpegBinariesFromZip(badZip, destBin)).toThrow(/Unsafe ZIP entry/);
  }, 30000);

  it('NekoDrop watcher ignores partial files, rejects corrupt headers, deduplicates by SHA-256, and stops cleanly', async () => {
    const inbox = path.join(tmpDir, 'nekodrop-inbox');
    const staging = path.join(tmpDir, 'nekodrop-staging');
    fs.mkdirSync(inbox, { recursive: true });

    const events: string[] = [];
    const watcher = new NekoDropWatcher((ev) => {
      events.push(`${ev.type}:${ev.type === 'staged' ? ev.file.name : ev.name}`);
    });

    // Write partial download + corrupt mov + valid mov header
    fs.writeFileSync(path.join(inbox, 'inprogress.mov.part'), Buffer.from('0000ftypqt  '));
    fs.writeFileSync(path.join(inbox, 'corrupt.mov'), Buffer.from('NOT_A_VALID_MOV_HEADER_1234'));
    const validMov = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypqt  '), Buffer.alloc(64, 1)]);
    fs.writeFileSync(path.join(inbox, 'IMG_1001.MOV'), validMov);
    fs.writeFileSync(path.join(inbox, 'IMG_1001_copy.MOV'), validMov);

    await watcher.start(inbox, staging, 5000);
    // First scan records mtime/size stability baseline; second scan confirms stability and processes
    await new Promise((r) => setTimeout(r, 40));
    await watcher.scanOnce();
    await watcher.stop();
    expect(watcher.isWatching()).toBe(false);

    expect(events).toContain('rejected:corrupt.mov');
    expect(events.some((e) => e.startsWith('staged:IMG_1001'))).toBe(true);
    expect(events.some((e) => e.startsWith('duplicate:IMG_1001'))).toBe(true);
    expect(events.some((e) => e.includes('inprogress.mov.part'))).toBe(false);
    expect(fs.readdirSync(staging)).toHaveLength(1);

    // Also verify IosImportPlugin snapshot exposes NekoDrop fields & stops on closeDialog
    const store = new ProjectStore();
    const plugin = new IosImportPlugin(store, path.join(tmpDir, 'ios-root'));
    plugin.init();
    plugin.openDialog();
    const st = await plugin.startNekodrop(inbox);
    expect(st.nekodrop?.watching).toBe(true);
    await plugin.closeDialog();
    expect(plugin.snapshot().nekodrop?.watching).toBe(false);
    store.dispose();
  });
});
