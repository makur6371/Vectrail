import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { EditorSnapshot } from '../main/state';
import { cloneProject } from '../shared/project';

export const MEDIA_MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};

export const ASSET_URI_PREFIX = 'vectrail-asset://';
export const LUT_URI_PREFIX = 'vectrail-lut://';

function isSafeLocalFile(rawPath: string): string | undefined {
  if (!rawPath || typeof rawPath !== 'string') return undefined;
  if (!path.isAbsolute(rawPath) || /^\\\\|^\/\//.test(rawPath) || /^[a-z]+:\/\//i.test(rawPath)) {
    return undefined;
  }
  try {
    const real = fs.realpathSync(rawPath);
    if (/^\\\\|^\/\//.test(real)) return undefined;
    const stat = fs.statSync(real);
    if (!stat.isFile()) return undefined;
    return real;
  } catch {
    return undefined;
  }
}

export class MediaWhitelist {
  private readonly salt = crypto.randomBytes(16).toString('hex');
  private readonly mediaById = new Map<string, string>();
  private readonly lutById = new Map<string, string>();

  reset(): void {
    this.mediaById.clear();
    this.lutById.clear();
  }

  private register(rawPath: string | undefined, kind: 'media' | 'lut'): string | undefined {
    if (!rawPath) return undefined;
    const real = isSafeLocalFile(rawPath);
    if (!real) return undefined;
    const id = crypto
      .createHmac('sha256', this.salt)
      .update(`${kind}:${real}`)
      .digest('hex')
      .slice(0, 24);
    if (kind === 'media') {
      this.mediaById.set(id, real);
      return `${ASSET_URI_PREFIX}${id}`;
    }
    this.lutById.set(id, real);
    return `${LUT_URI_PREFIX}${id}`;
  }

  resolveMedia(id: string): string | undefined {
    if (!/^[a-f0-9]{24}$/.test(id)) return undefined;
    const filePath = this.mediaById.get(id);
    return filePath && fs.existsSync(filePath) ? filePath : undefined;
  }

  resolveLut(id: string): string | undefined {
    if (!/^[a-f0-9]{24}$/.test(id)) return undefined;
    const filePath = this.lutById.get(id);
    return filePath && fs.existsSync(filePath) ? filePath : undefined;
  }

  sanitizeSnapshot(raw: EditorSnapshot): EditorSnapshot {
    const project = cloneProject(raw.project);
    delete project.exportDir;

    for (const asset of project.assets) {
      const safePath = this.register(asset.path, 'media');
      const safePlayable = asset.playablePath ? this.register(asset.playablePath, 'media') : undefined;
      asset.path = safePath ?? '';
      if (safePlayable) {
        asset.playablePath = safePlayable;
      } else {
        delete asset.playablePath;
      }
      delete asset.relativePath;
    }

    for (const clip of project.clips) {
      if (clip.grade?.look && clip.grade.look.toLowerCase().endsWith('.cube')) {
        const safeLut = this.register(clip.grade.look, 'lut');
        if (safeLut) {
          clip.grade.look = safeLut;
        }
      }
    }

    const scrubStrips: EditorSnapshot['scrubStrips'] = {};
    for (const [assetId, strip] of Object.entries(raw.scrubStrips)) {
      const safeFiles = strip.files
        .map((f) => this.register(f, 'media'))
        .filter((u): u is string => Boolean(u));
      if (safeFiles.length > 0) {
        scrubStrips[assetId] = {
          rate: strip.rate,
          files: safeFiles,
        };
      }
    }

    const exports = raw.exports.map((job) => ({
      ...job,
      file: path.basename(job.file),
    }));

    return {
      ...raw,
      filePath: raw.filePath ? path.basename(raw.filePath) : undefined,
      project,
      scrubStrips,
      exports,
    };
  }
}

export function serveNodeRangeFile(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  filePath: string
): void {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  if (!stat.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const size = stat.size;
  const ext = path.extname(filePath).toLowerCase();
  const mime = MEDIA_MIME_TYPES[ext] ?? 'application/octet-stream';
  const baseHeaders: Record<string, string> = {
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=60',
    'X-Content-Type-Options': 'nosniff',
  };

  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === 'string' && rangeHeader.trim()) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (!match || (!match[1] && !match[2]) || size === 0) {
      res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${size}` });
      res.end();
      return;
    }
    let start: number;
    let end: number;
    if (!match[1]) {
      const suffix = Number.parseInt(match[2], 10);
      if (!Number.isFinite(suffix) || suffix <= 0) {
        res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${size}` });
        res.end();
        return;
      }
      start = Math.max(0, size - suffix);
      end = size - 1;
    } else {
      start = Number.parseInt(match[1], 10);
      end = match[2] ? Math.min(size - 1, Number.parseInt(match[2], 10)) : size - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= size || end < start) {
      res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': String(end - start + 1),
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'Content-Length': String(size),
  });
  if (req.method === 'HEAD' || size === 0) {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
}
