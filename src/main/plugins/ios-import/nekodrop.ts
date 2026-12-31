import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const TEMP_SUFFIXES = ['.part', '.tmp', '.crdownload', '.download', '.!ut', '.partial'];
const ALLOWED_EXTS = new Set([
  '.mov',
  '.mp4',
  '.m4v',
  '.avi',
  '.mkv',
  '.webm',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.bmp',
  '.tif',
  '.tiff',
  '.heic',
  '.heif',
  '.dng',
]);

export function hasValidMediaMagic(name: string, head: Buffer): boolean {
  const ext = path.extname(name).toLowerCase();
  if (head.length < 4) return false;
  if (ext === '.jpg' || ext === '.jpeg') return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  if (ext === '.png') {
    return head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (ext === '.gif') return head.subarray(0, 4).toString('ascii') === 'GIF8';
  if (ext === '.bmp') return head.subarray(0, 2).toString('ascii') === 'BM';
  if (ext === '.webp') {
    return head.length >= 12 && head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  if (ext === '.avi') {
    return head.length >= 12 && head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'AVI ';
  }
  if (ext === '.mkv' || ext === '.webm') {
    return head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
  }
  if (ext === '.mov' || ext === '.mp4' || ext === '.m4v' || ext === '.heic' || ext === '.heif') {
    return head.length >= 8 && head.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (ext === '.tif' || ext === '.tiff' || ext === '.dng') {
    const magic = head.subarray(0, 4);
    return magic.equals(Buffer.from([0x49, 0x49, 0x2a, 0x00])) || magic.equals(Buffer.from([0x4d, 0x4d, 0x00, 0x2a]));
  }
  return false;
}

export type NekoDropEvent =
  | { type: 'staged'; file: { id: string; name: string; size: number; path: string; sha256: string } }
  | { type: 'duplicate'; name: string; sha256: string }
  | { type: 'rejected'; name: string; reason: string };

async function hashAndValidateMedia(filePath: string, name: string): Promise<{ sha256: string; size: number }> {
  const handle = await fs.open(filePath, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 8) {
      throw new Error('File is empty or incomplete.');
    }
    const head = Buffer.alloc(Math.min(64, stat.size));
    await handle.read(head, 0, head.length, 0);
    if (!hasValidMediaMagic(name, head)) {
      throw new Error(`Unsupported or corrupt media header for ${name}`);
    }
    const hasher = createHash('sha256');
    const buf = Buffer.allocUnsafe(256 * 1024);
    let offset = 0;
    while (offset < stat.size) {
      const { bytesRead } = await handle.read(buf, 0, buf.length, offset);
      if (bytesRead <= 0) break;
      hasher.update(buf.subarray(0, bytesRead));
      offset += bytesRead;
    }
    return { sha256: hasher.digest('hex'), size: stat.size };
  } finally {
    await handle.close();
  }
}

async function atomicCopyToStaging(srcPath: string, stagingDir: string, name: string, expectedSize: number): Promise<string> {
  await fs.mkdir(stagingDir, { recursive: true });
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  const partPath = path.join(stagingDir, `.vectrail-nd-${randomUUID()}.part`);
  let srcHandle: Awaited<ReturnType<typeof fs.open>> | undefined;
  let dstHandle: Awaited<ReturnType<typeof fs.open>> | undefined;
  try {
    srcHandle = await fs.open(srcPath, 'r');
    dstHandle = await fs.open(partPath, 'wx');
    const buf = Buffer.allocUnsafe(512 * 1024);
    let offset = 0;
    while (true) {
      const { bytesRead } = await srcHandle.read(buf, 0, buf.length, offset);
      if (bytesRead <= 0) break;
      let written = 0;
      while (written < bytesRead) {
        const w = await dstHandle.write(buf, written, bytesRead - written, null);
        if (!w.bytesWritten) throw new Error('Staging write failed.');
        written += w.bytesWritten;
      }
      offset += bytesRead;
    }
    if (offset !== expectedSize) {
      throw new Error('File size changed during staging copy.');
    }
    await dstHandle.sync();
    await dstHandle.close();
    dstHandle = undefined;
    await srcHandle.close();
    srcHandle = undefined;

    for (let i = 0; i < 10000; i++) {
      const candidate = path.join(stagingDir, i === 0 ? name : `${base} (${i})${ext}`);
      try {
        await fs.link(partPath, candidate);
        await fs.unlink(partPath).catch(() => {});
        return candidate;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'EEXIST') continue;
        if (code === 'EXDEV' || code === 'ENOTSUP' || code === 'ENOSYS' || code === 'EPERM') {
          const exists = await fs.lstat(candidate).then(() => true, () => false);
          if (exists) continue;
          await fs.rename(partPath, candidate);
          return candidate;
        }
        throw err;
      }
    }
    throw new Error('Too many duplicate filenames in staging directory.');
  } catch (err) {
    await srcHandle?.close().catch(() => {});
    await dstHandle?.close().catch(() => {});
    await fs.unlink(partPath).catch(() => {});
    throw err;
  }
}

export class NekoDropWatcher {
  private running = false;
  private timer?: NodeJS.Timeout;
  private inboxDir = '';
  private stagingDir = '';
  private scanning = false;
  private lastObserved = new Map<string, { size: number; mtimeMs: number }>();
  private processedPaths = new Map<string, string>();
  private knownHashes = new Set<string>();

  constructor(private readonly onEvent: (ev: NekoDropEvent) => void) {}

  isWatching(): boolean {
    return this.running;
  }

  getInboxDir(): string {
    return this.inboxDir;
  }

  seedKnownHashes(hashes: Iterable<string>): void {
    for (const h of hashes) {
      if (h) this.knownHashes.add(h);
    }
  }

  async start(inboxDir: string, stagingDir: string, pollMs = 900): Promise<void> {
    await this.stop();
    const resolvedInbox = path.resolve(inboxDir);
    await fs.mkdir(resolvedInbox, { recursive: true });
    const stat = await fs.lstat(resolvedInbox);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error('NekoDrop inbox must be a real local folder.');
    }
    const realInbox = await fs.realpath(resolvedInbox);
    const resolvedStaging = path.resolve(stagingDir);
    await fs.mkdir(resolvedStaging, { recursive: true });
    const realStaging = await fs.realpath(resolvedStaging);
    if (realStaging === realInbox || realStaging.startsWith(realInbox + path.sep)) {
      throw new Error('NekoDrop staging directory must be outside the inbox folder.');
    }
    this.inboxDir = realInbox;
    this.stagingDir = realStaging;
    this.running = true;
    await this.scanOnce();
    this.timer = setInterval(() => {
      void this.scanOnce();
    }, pollMs);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    this.lastObserved.clear();
  }

  async scanOnce(): Promise<void> {
    if (!this.running || this.scanning || !this.inboxDir) return;
    this.scanning = true;
    try {
      const entries = await fs.readdir(this.inboxDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!this.running) break;
        if (!entry.isFile() || entry.isSymbolicLink()) continue;
        const name = entry.name;
        if (name.startsWith('.')) continue;
        const lower = name.toLowerCase();
        if (TEMP_SUFFIXES.some((sfx) => lower.endsWith(sfx))) continue;
        const ext = path.extname(lower);
        if (!ALLOWED_EXTS.has(ext)) continue;

        const fullPath = path.join(this.inboxDir, name);
        const lstat = await fs.lstat(fullPath).catch(() => null);
        if (!lstat || !lstat.isFile() || lstat.isSymbolicLink() || lstat.size < 8) continue;

        const stamp = `${lstat.size}:${lstat.mtimeMs}`;
        if (this.processedPaths.get(fullPath) === stamp) continue;

        const prev = this.lastObserved.get(fullPath);
        if (!prev || prev.size !== lstat.size || prev.mtimeMs !== lstat.mtimeMs) {
          this.lastObserved.set(fullPath, { size: lstat.size, mtimeMs: lstat.mtimeMs });
          continue;
        }

        this.processedPaths.set(fullPath, stamp);
        try {
          const { sha256, size } = await hashAndValidateMedia(fullPath, name);
          if (this.knownHashes.has(sha256)) {
            this.onEvent({ type: 'duplicate', name, sha256 });
            continue;
          }
          this.knownHashes.add(sha256);
          const stagedPath = await atomicCopyToStaging(fullPath, this.stagingDir, name, size);
          this.onEvent({
            type: 'staged',
            file: {
              id: randomUUID(),
              name: path.basename(stagedPath),
              size,
              path: stagedPath,
              sha256,
            },
          });
        } catch (err) {
          this.onEvent({
            type: 'rejected',
            name,
            reason: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } finally {
      this.scanning = false;
    }
  }
}
