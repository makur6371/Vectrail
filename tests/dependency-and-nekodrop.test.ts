import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DependencyManager,
  extractFfmpegBinariesFromZip,
  listSourceCandidates,
} from '../src/main/engine/dependencyManager';
import {
  getDrawtextFontCandidates,
  hardwareEncoderCandidates,
  resolveDrawtextFontPath,
  resolveVectrailAppDataRoot,
} from '../src/main/engine/ffmpeg';
import { NekoDropWatcher } from '../src/main/plugins/ios-import/nekodrop';
import { IosImportPlugin } from '../src/main/plugins/ios-import/service';
import { ProjectStore } from '../src/main/state';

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

describe('Dependency Doctor, Cross-Platform Manifests, and NekoDrop Contract', () => {
  let tmpDir: string;
  let prevCache: string | undefined;

  beforeEach(() => {
    prevCache = process.env.VECTRAIL_CACHE_DIR;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-deps-nd-'));
    process.env.VECTRAIL_CACHE_DIR = path.join(tmpDir, 'cache');
  });

  afterEach(() => {
    if (prevCache === undefined) delete process.env.VECTRAIL_CACHE_DIR;
    else process.env.VECTRAIL_CACHE_DIR = prevCache;
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  });

  it('runs DependencyDoctor and exposes pinned SHA-256 manifests for win32/darwin/linux without unverified false positives', async () => {
    const dm = new DependencyManager();
    const report = await dm.runDoctor();
    expect(report.appDataWritable).toBe(true);
    expect(report.ffmpegAvailable).toBe(true);
    expect(report.ffprobeAvailable).toBe(true);
    for (const requiredId of ['ffmpeg', 'ffprobe', 'fonts', 'whisper', 'code-motion', 'agent-clis', 'storage']) {
      expect(report.items.some((i) => i.id === requiredId)).toBe(true);
    }

    for (const plat of ['win32-x64', 'darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64'] as const) {
      const list = listSourceCandidates(plat, 'win32', 'x64');
      for (const src of list) {
        for (const f of src.files) {
          expect(f.sha256, `${plat}/${src.id}/${f.url}`).toMatch(/^[a-f0-9]{64}$/);
          expect(f.size, `${plat}/${src.id}/${f.url}`).toBeGreaterThan(1_000_000);
        }
      }
      if (plat !== 'win32-x64') {
        expect(list.find((s) => s.id === 'npmmirror-611')?.verifiedOnHost).toBe(false);
        expect(list.find((s) => s.id === 'github-b611')?.verifiedOnHost).toBe(false);
      }
    }

    const winLegacy = listSourceCandidates('win32-x64', 'win32', 'x64').find((s) => s.id === 'npmmirror-611');
    expect(winLegacy?.isLegacy).toBe(true);
    expect(winLegacy?.missingCapabilities).toContain('whisper filter');
  }, 20000);

  it('blocks zip-slip archives and keeps active toolchain untouched when offline import fails', async () => {
    const exeName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
    const probeName = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe';
    const goodZip = buildSyntheticZip([
      { name: `pkg/bin/${exeName}`, data: Buffer.from('MZ-ffmpeg') },
      { name: `pkg/bin/${probeName}`, data: Buffer.from('MZ-ffprobe') },
    ]);
    const dest = path.join(tmpDir, 'zip-extract');
    expect(extractFfmpegBinariesFromZip(goodZip, dest)).toHaveLength(2);

    const badZip = buildSyntheticZip([{ name: `../../evil/${exeName}`, data: Buffer.from('bad') }]);
    expect(() => extractFfmpegBinariesFromZip(badZip, dest)).toThrow(/Unsafe ZIP entry/);

    const dm = new DependencyManager();
    await dm.useSystemFfmpeg();
    const activeFile = path.join(process.env.VECTRAIL_CACHE_DIR!, 'Toolchain', 'ffmpeg', 'active.json');
    const beforeActive = fs.readFileSync(activeFile, 'utf8');

    const failImport = await dm.importOfflineFfmpeg(path.join(tmpDir, 'nonexistent-folder'));
    expect(failImport.ok).toBe(false);
    expect(fs.readFileSync(activeFile, 'utf8')).toBe(beforeActive);
  }, 20000);

  it('resolves cross-platform AppData roots, drawtext CJK fonts, and hardware encoder candidates', () => {
    expect(resolveVectrailAppDataRoot('win32', { APPDATA: 'C:\\Users\\Test\\AppData\\Roaming' }, 'C:\\Users\\Test')).toBe(
      path.join('C:\\Users\\Test\\AppData\\Roaming', 'Vectrail')
    );
    expect(resolveVectrailAppDataRoot('darwin', {}, '/Users/alice')).toBe(
      path.join('/Users/alice', 'Library', 'Application Support', 'Vectrail')
    );
    expect(resolveVectrailAppDataRoot('linux', { XDG_DATA_HOME: '/home/bob/.data' }, '/home/bob')).toBe(
      path.join('/home/bob/.data', 'Vectrail')
    );

    const macCjk = resolveDrawtextFontPath('你好', undefined, false, 'darwin', (p) =>
      p === '/System/Library/Fonts/PingFang.ttc'
    );
    expect(macCjk).toBe('/System/Library/Fonts/PingFang.ttc');

    const linuxCjk = resolveDrawtextFontPath('你好', undefined, false, 'linux', (p) =>
      p === '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'
    );
    expect(linuxCjk).toBe('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc');
    expect(getDrawtextFontCandidates('Hello', undefined, false, 'linux')).toContain(
      '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
    );

    expect(hardwareEncoderCandidates('darwin').h264).toContain('h264_videotoolbox');
    expect(hardwareEncoderCandidates('linux').h264).toContain('h264_vaapi');
    expect(hardwareEncoderCandidates('win32').h264).toContain('h264_nvenc');
  });

  it('NekoDrop watcher rejects corrupt/partial files, deduplicates by SHA-256, and requires explicit confirmation before ProjectStore import', async () => {
    const inbox = path.join(tmpDir, 'nd-inbox');
    const staging = path.join(tmpDir, 'nd-staging');
    fs.mkdirSync(inbox, { recursive: true });

    const events: string[] = [];
    const watcher = new NekoDropWatcher((ev) => {
      events.push(`${ev.type}:${ev.type === 'staged' ? ev.file.name : ev.name}`);
    });
    await expect(watcher.start(inbox, path.join(inbox, 'nested-staging'), 5000)).rejects.toThrow(/outside the inbox/);

    fs.writeFileSync(path.join(inbox, 'partial.mov.part'), Buffer.from('0000ftypqt  '));
    fs.writeFileSync(path.join(inbox, 'corrupt.mov'), Buffer.from('CORRUPT_HEADER'));
    const validMov = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypqt  '), Buffer.alloc(64, 1)]);
    fs.writeFileSync(path.join(inbox, 'clip1.mov'), validMov);
    fs.writeFileSync(path.join(inbox, 'clip1_dup.mov'), validMov);

    await watcher.start(inbox, staging, 5000);
    await new Promise((r) => setTimeout(r, 40));
    await watcher.scanOnce();
    await watcher.stop();

    expect(events).toContain('rejected:corrupt.mov');
    expect(events.some((e) => e.startsWith('staged:clip1'))).toBe(true);
    expect(events.some((e) => e.startsWith('duplicate:clip1'))).toBe(true);
    expect(events.some((e) => e.includes('partial.mov.part'))).toBe(false);

    const store = new ProjectStore();
    const plugin = new IosImportPlugin(store, path.join(tmpDir, 'ios-root'));
    plugin.init();
    plugin.openDialog();
    const st = await plugin.startNekodrop(inbox);
    expect(st.nekodrop?.watching).toBe(true);
    // Staged files never auto-mutate ProjectStore until user explicitly confirms importSelected(ids)
    expect(store.project.assets).toHaveLength(0);
    await plugin.closeDialog();
    expect(plugin.snapshot().nekodrop?.watching).toBe(false);
    store.dispose();
  });
});
