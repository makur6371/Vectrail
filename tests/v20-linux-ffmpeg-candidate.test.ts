import { execFile } from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractFfmpegBinariesFromTarXz, listSourceCandidates } from '../src/main/engine/dependencyManager';

const execFileAsync = promisify(execFile);

describe('Vectrail 2.0 Linux FFmpeg candidate with drawtext/ass', () => {
  let tmpDir: string;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-tarxz-'));
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('offers a linux-x64 candidate that is not the legacy build without drawtext', () => {
    const linux = listSourceCandidates('linux-x64');
    const btbn = linux.find((c) => c.id === 'btbn-linux');
    expect(btbn).toBeDefined();
    expect(btbn!.format).toBe('tar-xz');
    expect(btbn!.files.length).toBe(1);
    // Pinned to a dated, immutable release with an upstream checksum.
    expect(btbn!.files[0].url).toMatch(/autobuild-\d{4}-\d{2}-\d{2}/);
    expect(btbn!.files[0].sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(btbn!.files[0].size).toBeGreaterThan(0);
    // It must not be claimed as host-verified before a Linux runtime check.
    expect(btbn!.verifiedOnHost).toBe(false);
    // The legacy mirror/upstream candidates stay flagged as lacking drawtext.
    for (const id of ['npmmirror-611', 'github-b611']) {
      const legacy = linux.find((c) => c.id === id);
      expect(legacy).toBeDefined();
      expect(legacy!.missingCapabilities).toContain('drawtext filter');
    }
  });

  it('extracts ffmpeg and ffprobe from a tar.xz archive', async () => {
    const src = path.join(tmpDir, 'ffmpeg-n9.1-amd64-static');
    const bin = path.join(src, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'ffmpeg'), 'fake-elf-ffmpeg');
    fs.writeFileSync(path.join(bin, 'ffprobe'), 'fake-elf-ffprobe');
    const archive = path.join(tmpDir, 'build.tar.xz');
    await execFileAsync('tar', ['-cJf', path.basename(archive), 'ffmpeg-n9.1-amd64-static'], {
      cwd: tmpDir,
      windowsHide: true,
      timeout: 60000,
    });
    const dest = path.join(tmpDir, 'out');
    fs.mkdirSync(dest, { recursive: true });
    const extracted = await extractFfmpegBinariesFromTarXz(fs.readFileSync(archive), dest);
    const names = extracted.map((p) => path.basename(p).replace(/\.exe$/i, '').toLowerCase()).sort();
    expect(names).toEqual(['ffmpeg', 'ffprobe']);
    for (const p of extracted) {
      expect(fs.existsSync(p)).toBe(true);
      expect(fs.statSync(p).size).toBeGreaterThan(0);
    }
  }, 60000);

  it('fails clearly when the archive holds no ffmpeg binary', async () => {
    const src = path.join(tmpDir, 'empty-build');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(src, 'README'), 'nothing useful');
    const archive = path.join(tmpDir, 'empty.tar.xz');
    await execFileAsync('tar', ['-cJf', path.basename(archive), 'empty-build'], {
      cwd: tmpDir,
      windowsHide: true,
      timeout: 60000,
    });
    const dest = path.join(tmpDir, 'out-empty');
    fs.mkdirSync(dest, { recursive: true });
    await expect(
      extractFfmpegBinariesFromTarXz(fs.readFileSync(archive), dest)
    ).rejects.toThrow(/did not contain an ffmpeg binary/i);
  }, 60000);
  it('never writes a traversal entry outside the fresh extraction directory', async () => {
    // A hand-built valid ustar avoids platform-specific tar creation flags.
    const victim = 'vectrail-traversal-' + crypto.randomUUID();
    const outside = path.join(os.tmpdir(), victim);
    const header = Buffer.alloc(512);
    header.write('../' + victim, 0, 100, 'ascii');
    header.write('0000644\0', 100, 8, 'ascii');
    header.write('0000000\0', 108, 8, 'ascii');
    header.write('0000000\0', 116, 8, 'ascii');
    header.write('00000000001\0', 124, 12, 'ascii');
    header.write('00000000000\0', 136, 12, 'ascii');
    header.fill(32, 148, 156);
    header.write('0', 156, 1, 'ascii');
    header.write('ustar\0', 257, 6, 'ascii');
    header.write('00', 263, 2, 'ascii');
    const sum = header.reduce((total, byte) => total + byte, 0);
    header.write(sum.toString(8).padStart(6,'0') + '\0 ', 148, 8, 'ascii');
    const data = Buffer.alloc(512); data[0] = 42;
    const archive = Buffer.concat([header, data, Buffer.alloc(1024)]);
    const dest = path.join(tmpDir, 'out-traversal'); fs.mkdirSync(dest, { recursive: true });
    expect(fs.existsSync(outside)).toBe(false);
    try {
      await expect(extractFfmpegBinariesFromTarXz(archive, dest)).rejects.toThrow();
      expect(fs.existsSync(outside)).toBe(false);
      expect(fs.readdirSync(dest)).toEqual([]);
    } finally {
      if (fs.existsSync(outside)) fs.unlinkSync(outside);
    }
  }, 60000);

});
