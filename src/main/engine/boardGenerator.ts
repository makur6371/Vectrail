import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { getDurableDataDir } from './ffmpeg';

export type ExplainerBoardStyle =
  | 'xuan_paper'
  | 'blackboard'
  | 'grid_dark'
  | 'grid_light'
  | 'studio_dark'
  | 'linen_warm';

export const VALID_BOARD_STYLES: ExplainerBoardStyle[] = [
  'xuan_paper',
  'blackboard',
  'grid_dark',
  'grid_light',
  'studio_dark',
  'linen_warm',
];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.allocUnsafe(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/**
 * Encodes raw RGBA pixels into an uncompressed-filter PNG buffer without external dependencies.
 */
export function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const w = Math.max(2, Math.round(width));
  const h = Math.max(2, Math.round(height));
  const stride = w * 4;
  const raw = Buffer.allocUnsafe(h * (stride + 1));
  for (let y = 0; y < h; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    raw.set(rgba.subarray(y * stride, y * stride + stride), rowStart + 1);
  }
  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const compressed = zlib.deflateSync(raw, { level: 3 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function hash2D(x: number, y: number): number {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return h - Math.floor(h);
}

function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);
  return (a + (b - a) * ux) + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x: number, y: number): number {
  return (
    valueNoise2D(x, y) * 0.55 +
    valueNoise2D(x * 2.03 + 17.3, y * 2.03 + 9.1) * 0.3 +
    valueNoise2D(x * 4.11 + 5.7, y * 4.11 + 31.4) * 0.15
  );
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/**
 * Generates and caches a crisp procedural explainer board PNG (宣纸 / 黑板 / 网格 / 暖麻布 / 暗紫柔光)
 * suitable for talking-head V1/V2 backgrounds without requiring external stock files.
 */
export function ensureExplainerBoardPng(
  style: ExplainerBoardStyle,
  width = 1080,
  height = 1920
): string {
  const w = Math.max(160, Math.min(3840, Math.round(width / 2) * 2));
  const h = Math.max(160, Math.min(3840, Math.round(height / 2) * 2));
  const dir = getDurableDataDir('Boards');
  const outPath = path.join(dir, `board-${style}-v2-${w}x${h}.png`);
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 256) {
    return outPath;
  }

  const rgba = new Uint8Array(w * h * 4);
  const cx = w * 0.5;
  const cy = h * 0.5;
  const maxDist = Math.hypot(cx, cy);
  const gridStep = Math.max(24, Math.round(Math.min(w, h) / 20));
  const majorStep = gridStep * 4;
  const frameInset = Math.round(Math.min(w, h) * 0.032);

  for (let y = 0; y < h; y++) {
    const ny = y / h;
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const radial = Math.hypot(x - cx, y - cy) / maxDist;
      const grain = (hash2D(x, y) - 0.5) * 2;
      let r = 246;
      let g = 240;
      let b = 226;

      if (style === 'xuan_paper') {
        // Fine organic handmade Xuan paper clouds + isotropic cellulose flecks (no horizontal bands)
        const cloud = (fbm2D(x * 0.014, y * 0.014) - 0.5) * 11;
        const micro = (fbm2D(x * 0.09 + 40, y * 0.09 + 12) - 0.5) * 5 + grain * 2.2;
        const fleck = hash2D(x * 0.7, y * 0.7) > 0.996 ? -12 : 0;
        const edge = radial * radial * 10;
        r = 247 + cloud + micro + fleck - edge;
        g = 241 + cloud * 0.95 + micro * 0.92 + fleck - edge;
        b = 228 + cloud * 0.85 + micro * 0.85 + fleck - edge * 1.05;
        const dEdge = Math.min(x, w - 1 - x, y, h - 1 - y);
        if (dEdge === frameInset || dEdge === frameInset + 1) {
          r -= 14;
          g -= 16;
          b -= 20;
        }
      } else if (style === 'linen_warm') {
        const warp = Math.sin(x * 0.9) * 1.8;
        const weft = Math.sin(y * 0.9) * 1.8;
        const cloud = (fbm2D(x * 0.018, y * 0.018) - 0.5) * 9;
        const weave = warp + weft + cloud + grain * 2.2;
        const edge = radial * radial * 11;
        r = 236 + weave - edge;
        g = 227 + weave - edge;
        b = 208 + weave * 0.92 - edge * 1.05;
      } else if (style === 'blackboard') {
        const smudge = (fbm2D(x * 0.012, y * 0.012) - 0.5) * 15;
        const dust = (fbm2D(x * 0.055 + 9, y * 0.055 + 3) - 0.5) * 6 + grain * 3.5;
        const edge = radial * radial * 9;
        r = 24 + smudge + dust - edge * 0.6;
        g = 37 + smudge + dust - edge * 0.6;
        b = 32 + smudge + dust - edge * 0.6;
        const border = Math.min(x, w - 1 - x, y, h - 1 - y);
        if (border >= 18 && border <= 20) {
          r += 18;
          g += 24;
          b += 21;
        }
      } else if (style === 'grid_dark') {
        const mx = x % majorStep;
        const my = y % majorStep;
        const gx = x % gridStep;
        const gy = y % gridStep;
        const isMajor = mx === 0 || my === 0;
        const isMinor = gx === 0 || gy === 0;
        const isCross = (mx <= 5 || majorStep - mx <= 5) && my === 0 || (my <= 5 || majorStep - my <= 5) && mx === 0;
        const boost = isCross ? 36 : isMajor ? 20 : isMinor ? 8 : 0;
        const glow = (1 - radial) * 12;
        r = 13 + glow + boost + grain * 1.1;
        g = 18 + glow + boost * 1.18 + grain * 1.1;
        b = 30 + glow * 1.35 + boost * 1.5 + grain * 1.1;
      } else if (style === 'grid_light') {
        const mx = x % majorStep;
        const my = y % majorStep;
        const gx = x % gridStep;
        const gy = y % gridStep;
        const isMajor = mx === 0 || my === 0;
        const isMinor = gx === 0 || gy === 0;
        const isCross = (mx <= 5 || majorStep - mx <= 5) && my === 0 || (my <= 5 || majorStep - my <= 5) && mx === 0;
        const drop = isCross ? 34 : isMajor ? 20 : isMinor ? 9 : 0;
        r = 249 - drop + grain * 1.1;
        g = 247 - drop + grain * 1.1;
        b = 241 - drop * 0.8 + grain * 1.1;
      } else {
        const dx = (x - cx) / Math.max(1, w * 0.5);
        const dy = (y - h * 0.38) / Math.max(1, h * 0.5);
        const spot = Math.max(0, 1 - Math.hypot(dx, dy) * 0.92);
        const spotSq = spot * spot;
        r = 12 + spotSq * 26 + (1 - ny) * 6 + grain * 1.4;
        g = 14 + spotSq * 23 + (1 - ny) * 5 + grain * 1.4;
        b = 23 + spotSq * 52 + (1 - ny) * 12 + grain * 1.4;
      }

      rgba[idx] = clampByte(r);
      rgba[idx + 1] = clampByte(g);
      rgba[idx + 2] = clampByte(b);
      rgba[idx + 3] = 255;
    }
  }

  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(outPath, encodeRgbaPng(w, h, rgba));
  return outPath;
}
