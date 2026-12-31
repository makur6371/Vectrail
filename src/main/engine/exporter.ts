import { execFile, spawn, ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { Clip, ExportJobInfo, ExportSettings, LumaKeyConfig, MaskConfig, MediaAsset, Project, TextStyle, Transcript } from '../../shared/types';
import {
  clipEnd,
  computeExportRenderSize,
  dbToLinear,
  hexToRgba,
  newId,
  projectCroppedToRange,
  projectDuration,
  rgbaToHex,
  transitionPlanForClip,
} from '../../shared/project';
import { clipPlaysSource, clipSourceLength, clipSourceTimeAt, clipTimelineSpan } from '../../shared/speedRamp';
import { parseCubeText, serializeGradeAsCubeText } from '../../shared/colorGrade';
import { buildAssCaptionsDocument, buildCaptionBlocks } from '../../shared/captions';
import { normalizeCrop, sortedKeyframes, transformAt, zoomedOffset } from '../../shared/zoomMove';
import { trackAudioActivity, WaveformEnvelopeInput } from '../../shared/audioLevels';
import { detectSilenceCandidates, mapTranscriptToTimeline } from '../../shared/transcriptEdit';
import { checkHardwareEncoders, FFMPEG_BIN, FFPROBE_BIN, getFilterComplexFileFlag, hasFfmpegFilter, resolveDrawtextFontOption, runFfmpegBuffer } from './ffmpeg';
import { encodeRgbaPng } from './boardGenerator';

const execFileAsync = promisify(execFile);

export interface ExportStartOptions {
  /** Optional test/fault-injection hook executed after ffprobe verification and before atomic promote. */
  beforePromote?: (stagingPath: string) => Promise<void> | void;
  /** Skip ffprobe verification only if explicitly requested in synthetic unit mocks. */
  skipProbeVerification?: boolean;
}

async function verifyStagingExportWithProbe(
  stagingFile: string,
  format: ExportSettings['format']
): Promise<void> {
  const { stdout } = await execFileAsync(
    FFPROBE_BIN,
    ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', stagingFile],
    { windowsHide: true, timeout: 15000 }
  );
  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{ codec_type?: string }>;
  };
  const streams = parsed.streams ?? [];
  if (format === 'audio') {
    if (!streams.some((s) => s.codec_type === 'audio')) {
      throw new Error('Staged export probe failed: missing audio stream.');
    }
  } else if (!streams.some((s) => s.codec_type === 'video')) {
    throw new Error('Staged export probe failed: missing video stream.');
  }
  const duration = Number(parsed.format?.duration ?? '0');
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('Staged export probe failed: invalid output duration.');
  }
}

export function formatFfmpegFailure(stderr: string, code: number | null): string {
  // A missing filter is a capability problem, not a graph problem. FFmpeg echoes
  // the entire filter graph into stderr, so surface a short actionable message
  // instead of dumping kilobytes of graph into the error text.
  const missingFilter = /No such filter: '([^']+)'|Filter not found/i.exec(stderr);
  if (missingFilter) {
    const filterName = missingFilter[1] ?? 'unknown';
    const hint =
      filterName === 'drawtext'
        ? 'The active FFmpeg build has no drawtext filter (no libfreetype), so text clips cannot be rendered. Install an FFmpeg build with freetype support or remove the text clip.'
        : `The active FFmpeg build does not provide the "${filterName}" filter.`;
    return `FFmpeg is missing a required filter: ${hint}`;
  }
  const lines = stderr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const diagLines = lines.filter(
    (l) =>
      /error|invalid|failed|no such|unable|cannot|changed without/i.test(l) &&
      !/^conversion failed!?$/i.test(l) &&
      // Drop filter-graph echo lines: a single line can be many kilobytes.
      l.length < 1200
  );
  const tail = stderr.slice(-800).trim();
  if (diagLines.length > 0) {
    const headline = diagLines.slice(-4).join('\n');
    return tail && !tail.includes(headline) ? `${headline}\n${tail}` : tail || headline;
  }
  return tail || `FFmpeg failed with code ${code}`;
}

function buildNormalizedCropFilter(transform?: Clip['transform']): string | undefined {
  const crop = normalizeCrop(transform);
  if (crop.left <= 0.001 && crop.right <= 0.001 && crop.top <= 0.001 && crop.bottom <= 0.001) {
    return undefined;
  }
  const keepW = Math.max(0.1, 1 - crop.left - crop.right).toFixed(4);
  const keepH = Math.max(0.1, 1 - crop.top - crop.bottom).toFixed(4);
  return `crop=w='max(2,trunc(iw*${keepW}/2)*2)':h='max(2,trunc(ih*${keepH}/2)*2)':x='trunc(iw*${crop.left.toFixed(4)})':y='trunc(ih*${crop.top.toFixed(4)})'`;
}

/**
 * Pixel format used when a clip is converted for compositing.
 *
 * VP9 yuva420p WebM (rembg cutouts, transparent Code Motion overlays) must be decoded with the
 * `libvpx-vp9` wrapper: FFmpeg's native vp9 decoder silently drops the alpha block and renders the overlay
 * fully opaque. The wrapper exposes the straight alpha that `overlay` expects.
 */
function alphaSafeFormatOp(_asset: MediaAsset | undefined): string {
  return 'format=rgba';
}

function buildChromaKeyFilter(chromaKey?: Clip['chromaKey']): string | undefined {
  if (!chromaKey) return undefined;
  const parsed = hexToRgba(chromaKey.color) ?? { r: 0, g: 1, b: 0, a: 1 };
  const hex = rgbaToHex(parsed).replace('#', '0x');
  const sim = Math.min(0.6, Math.max(0.02, chromaKey.similarity)).toFixed(3);
  const blend = Math.min(0.3, Math.max(0, chromaKey.blend ?? 0.08)).toFixed(3);
  return `chromakey=color=${hex}:similarity=${sim}:blend=${blend}`;
}

function buildLumaKeyFilter(lumaKey?: LumaKeyConfig): string | undefined {
  if (!lumaKey) return undefined;
  const threshold = Math.min(1, Math.max(0, lumaKey.threshold)).toFixed(3);
  const tolerance = Math.min(0.5, Math.max(0.005, lumaKey.tolerance)).toFixed(3);
  const softness = Math.min(0.5, Math.max(0, lumaKey.softness ?? 0.04)).toFixed(3);
  return `lumakey=threshold=${threshold}:tolerance=${tolerance}:softness=${softness}`;
}

function buildStabilizeFilter(stabilize?: Clip['stabilize']): string | undefined {
  if (!stabilize || stabilize === 'off') return undefined;
  const range = stabilize === 'light' ? 16 : stabilize === 'strong' ? 48 : 32;
  return `deshake=x=-1:y=-1:w=-1:h=-1:rx=${range}:ry=${range}`;
}

function computeFittedDimensions(
  sourceW: number,
  sourceH: number,
  boxW: number,
  boxH: number,
  transform?: Clip['transform']
): { w: number; h: number } {
  const crop = normalizeCrop(transform);
  const effW = Math.max(2, (sourceW || boxW) * Math.max(0.1, 1 - crop.left - crop.right));
  const effH = Math.max(2, (sourceH || boxH) * Math.max(0.1, 1 - crop.top - crop.bottom));
  const s = Math.min(boxW / effW, boxH / effH);
  return {
    w: Math.max(2, Math.round((effW * s) / 2) * 2),
    h: Math.max(2, Math.round((effH * s) / 2) * 2),
  };
}

/**
 * Resolves the pixel size a visual clip has when it reaches the alpha-mask stage.
 *
 * The rounded-corner mask and the sticker border are rasterised at exactly this size, and the
 * scale operation that produces the layer has to agree with it. When the two are computed from
 * different formulas FFmpeg's `alphamerge` rejects the pair ("Input frame sizes do not match")
 * and the whole layer degrades into horizontal bands — so both call sites go through this
 * function and the result is passed along explicitly.
 */
export function resolveLayerBox(input: {
  assetWidth: number;
  assetHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  scaledWidth: number;
  scaledHeight: number;
  hasDynamicScale: boolean;
  transform?: Clip['transform'];
}): { w: number; h: number } {
  return computeFittedDimensions(
    input.assetWidth,
    input.assetHeight,
    input.hasDynamicScale ? input.canvasWidth : input.scaledWidth,
    input.hasDynamicScale ? input.canvasHeight : input.scaledHeight,
    input.transform
  );
}

/**
 * Builds an animated zoom that keeps the frame size constant.
 *
 * A per-frame `scale` with a varying output size breaks every downstream filter that needs fixed
 * dimensions (`alphamerge` for rounded masks, `overlay` for compositing) and shows up as horizontal
 * banding in the exported video. Instead the layer is blown up to a fixed canvas, a time-varying
 * window is cropped out of it and the result is scaled back to the original size — the zoom stays
 * visible while the frame dimensions never change.
 */
export function buildConstantZoomOps(opts: {
  baseW: number;
  baseH: number;
  /** Time expression yielding the relative zoom factor (1 = 100%). */
  zoomExpr: string;
  zoomMin: number;
  zoomMax: number;
  /** Optional independent vertical zoom expression. */
  zoomYExpr?: string;
  zoomYMin?: number;
  zoomYMax?: number;
  /** Timeline frame rate, used to translate the timestamp variable into the frame counter. */
  fps: number;
}): string[] {
  const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  const zoomMin = Math.max(0.0001, opts.zoomMin);
  const zoomMax = Math.max(zoomMin, opts.zoomMax);
  const yMin = Math.max(0.0001, opts.zoomYMin ?? zoomMin);
  const yMax = Math.max(yMin, opts.zoomYMax ?? zoomMax);
  const k = Math.max(1.0005, zoomMax / zoomMin);
  const ky = Math.max(1.0005, yMax / yMin);
  const canvasW = even(opts.baseW * k);
  const canvasH = even(opts.baseH * ky);
  // `crop` does not expose the timestamp variable in every FFmpeg build, but it always knows the frame
  // counter `n`, so the time-based zoom expression is rewritten to use it.
  const tReplacement = `(n/${Math.max(1, Math.round(opts.fps))})`;
  const toFrameExpr = (expr: string) => expr.replace(/\bt\b/g, tReplacement);
  const zoomExpr = toFrameExpr(opts.zoomExpr);
  const zoomYExpr = toFrameExpr(opts.zoomYExpr ?? opts.zoomExpr);
  const winW = `max(2,trunc(${opts.baseW}*${zoomMax.toFixed(5)}/(${zoomExpr})/2)*2)`;
  const winH = `max(2,trunc(${opts.baseH}*${yMax.toFixed(5)}/(${zoomYExpr})/2)*2)`;
  return [
    `scale=${canvasW}:${canvasH}:flags=lanczos+accurate_rnd`,
    `crop=w='${winW}':h='${winH}':x='trunc((${canvasW}-${winW})/2)':y='trunc((${canvasH}-${winH})/2)'`,
    `scale=${even(opts.baseW)}:${even(opts.baseH)}:flags=lanczos+accurate_rnd`,
  ];
}

function buildPerspectiveSkewOps(
  w: number,
  h: number,
  skewXExpr: string,
  skewYExpr: string,
  maxAbsSkewXDeg: number,
  maxAbsSkewYDeg: number,
  evalPerFrame: boolean
): string[] {
  const maxKx = Math.tan((Math.min(42, Math.max(0, maxAbsSkewXDeg)) * Math.PI) / 180);
  const maxKy = Math.tan((Math.min(42, Math.max(0, maxAbsSkewYDeg)) * Math.PI) / 180);
  if (maxKx < 0.001 && maxKy < 0.001) return [];
  const padX = Math.max(2, Math.ceil(maxKx * h * 0.5) + 4);
  const padY = Math.max(2, Math.ceil(maxKy * w * 0.5) + 4);
  const padW = Math.max(2, Math.ceil((w + padX * 2) / 2) * 2);
  const padH = Math.max(2, Math.ceil((h + padY * 2) / 2) * 2);
  const hw = (padW * 0.5).toFixed(2);
  const hh = (padH * 0.5).toFixed(2);
  const padOp = `pad=w=${padW}:h=${padH}:x=${Math.floor((padW - w) / 2)}:y=${Math.floor((padH - h) / 2)}:color=black@0`;
  if (!evalPerFrame) {
    const kx = Math.tan((Number(skewXExpr) * Math.PI) / 180);
    const ky = Math.tan((Number(skewYExpr) * Math.PI) / 180);
    const dx = (kx * padH * 0.5).toFixed(2);
    const dy = (ky * padW * 0.5).toFixed(2);
    const x0 = (-Number(dx)).toFixed(2);
    const y0 = (-Number(dy)).toFixed(2);
    const x1 = (padW - Number(dx)).toFixed(2);
    const y1 = Number(dy).toFixed(2);
    const x2 = Number(dx).toFixed(2);
    const y2 = (padH - Number(dy)).toFixed(2);
    const x3 = (padW + Number(dx)).toFixed(2);
    const y3 = (padH + Number(dy)).toFixed(2);
    return [
      padOp,
      `perspective=x0='${x0}':y0='${y0}':x1='${x1}':y1='${y1}':x2='${x2}':y2='${y2}':x3='${x3}':y3='${y3}':interpolation=linear:sense=destination`,
    ];
  }
  // FFmpeg `perspective` does not expose `t`/`T` in expressions; use `geq` for animated skew keyframes.
  const kx = maxAbsSkewXDeg > 0.05 ? `tan((${skewXExpr})*PI/180)` : '0';
  const ky = maxAbsSkewYDeg > 0.05 ? `tan((${skewYExpr})*PI/180)` : '0';
  const rawDet = maxAbsSkewXDeg > 0.05 && maxAbsSkewYDeg > 0.05 ? `(1-(${kx})*(${ky}))` : '1';
  const safeDet = rawDet === '1' ? '1' : `if(lt(abs(${rawDet}),0.05),0.05,${rawDet})`;
  const u = `(X-${hw})`;
  const v = `(Y-${hh})`;
  const sx = `(${hw}+((${u})-${kx === '0' ? '0' : `(${kx})*${v}`})/${safeDet})`;
  const sy = `(${hh}+((${v})-${ky === '0' ? '0' : `(${ky})*${u}`})/${safeDet})`;
  return [
    padOp,
    `geq=r='r(${sx},${sy})':g='g(${sx},${sy})':b='b(${sx},${sy})':a='alpha(${sx},${sy})'`,
  ];
}

function writeClipMaskPgm(
  dir: string,
  seed: number,
  w: number,
  h: number,
  cornerRadius: number,
  mask?: MaskConfig
): string {
  const maskPath = path.join(dir, `mask-${seed}.pgm`);
  const header = Buffer.from(`P5\n${w} ${h}\n255\n`, 'ascii');
  const pixels = Buffer.allocUnsafe(w * h);
  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const rad = Math.min(0.5, Math.max(0, cornerRadius)) * Math.min(w, h);
  const innerW = halfW - rad;
  const innerH = halfH - rad;
  const hasRound = cornerRadius > 0.001;
  const mcx = (mask?.x ?? 0.5) * w;
  const mcy = (mask?.y ?? 0.5) * h;
  const mhw = Math.max(2, (mask?.width ?? 0.6) * w * 0.5);
  const mhh = Math.max(2, (mask?.height ?? 0.6) * h * 0.5);
  const mMinHalf = Math.min(mhw, mhh);
  const isTrueCircle = mask?.shape === 'circle' && Math.abs((mask.width ?? 0.6) - (mask.height ?? 0.6)) < 1e-3;
  const cRx = isTrueCircle ? mMinHalf : mhw;
  const cRy = isTrueCircle ? mMinHalf : mhh;
  const mRot = -((mask?.rotation ?? 0) * Math.PI) / 180;
  const mCos = Math.cos(mRot);
  const mSin = Math.sin(mRot);
  const mFeatherHalf = Math.max(0.75, Math.min(0.5, Math.max(0, mask?.feather ?? 0.04)) * Math.min(w, h) * 0.5);
  const smoothstep01 = (edge0: number, edge1: number, x: number): number => {
    const t = Math.min(1, Math.max(0, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };

  for (let y = 0; y < h; y++) {
    const yc = y + 0.5;
    const py = Math.abs(yc - halfH) - innerH;
    const qy = py > 0 ? py : 0;
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const xc = x + 0.5;
      let cov = 1;
      if (hasRound) {
        const px = Math.abs(xc - halfW) - innerW;
        const qx = px > 0 ? px : 0;
        const sdf = Math.hypot(qx, qy) + Math.min(Math.max(px, py), 0) - rad;
        cov *= sdf <= -0.75 ? 1 : sdf >= 0.75 ? 0 : (0.75 - sdf) / 1.5;
      }
      if (mask) {
        const dx = xc - mcx;
        const dy = yc - mcy;
        const rx = dx * mCos - dy * mSin;
        const ry = dx * mSin + dy * mCos;
        let mSdf = 0;
        if (mask.shape === 'circle') {
          mSdf = (Math.hypot(rx / cRx, ry / cRy) - 1) * Math.min(cRx, cRy);
        } else if (mask.shape === 'rect') {
          const bx = Math.abs(rx) - mhw;
          const by = Math.abs(ry) - mhh;
          mSdf = Math.hypot(Math.max(0, bx), Math.max(0, by)) + Math.min(Math.max(bx, by), 0);
        } else {
          mSdf = rx;
        }
        let mCov = 1 - smoothstep01(-mFeatherHalf, mFeatherHalf, mSdf);
        if (mask.invert) mCov = 1 - mCov;
        cov *= mCov;
      }
      pixels[rowOff + x] = Math.max(0, Math.min(255, Math.round(cov * 255)));
    }
  }
  fs.writeFileSync(maskPath, Buffer.concat([header, pixels]));
  return maskPath;
}

function writeClipBorderPng(
  dir: string,
  seed: number,
  w: number,
  h: number,
  cornerRadius: number,
  mask: MaskConfig | undefined,
  borderPx: number,
  borderColorHex: string
): string {
  const borderPath = path.join(dir, `border-${seed}.png`);
  const rgba = new Uint8Array(w * h * 4);
  const col = hexToRgba(borderColorHex) ?? { r: 1, g: 1, b: 1, a: 1 };
  const cr = Math.round(Math.min(1, Math.max(0, col.r)) * 255);
  const cg = Math.round(Math.min(1, Math.max(0, col.g)) * 255);
  const cb = Math.round(Math.min(1, Math.max(0, col.b)) * 255);
  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const rad = cornerRadius > 0.001 ? Math.min(0.5, Math.max(0, cornerRadius)) * Math.min(w, h) : 0;
  const innerW = halfW - rad;
  const innerH = halfH - rad;
  const mcx = (mask?.x ?? 0.5) * w;
  const mcy = (mask?.y ?? 0.5) * h;
  const mhw = Math.max(2, (mask?.width ?? 0.6) * w * 0.5);
  const mhh = Math.max(2, (mask?.height ?? 0.6) * h * 0.5);
  const mMinHalf = Math.min(mhw, mhh);
  const isTrueCircle = mask?.shape === 'circle' && Math.abs((mask.width ?? 0.6) - (mask.height ?? 0.6)) < 1e-3;
  const cRx = isTrueCircle ? mMinHalf : mhw;
  const cRy = isTrueCircle ? mMinHalf : mhh;
  const mRot = -((mask?.rotation ?? 0) * Math.PI) / 180;
  const mCos = Math.cos(mRot);
  const mSin = Math.sin(mRot);
  const halfB = Math.max(0.5, borderPx * 0.5);
  const smoothstep01 = (edge0: number, edge1: number, x: number): number => {
    const t = Math.min(1, Math.max(0, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };

  for (let y = 0; y < h; y++) {
    const yc = y + 0.5;
    const py = Math.abs(yc - halfH) - innerH;
    const qy = py > 0 ? py : 0;
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const xc = x + 0.5;
      let alpha = 0;
      let isShadow = false;
      let shadowAlpha = 0;
      if (mask) {
        const dx = xc - mcx;
        const dy = yc - mcy;
        const rx = dx * mCos - dy * mSin;
        const ry = dx * mSin + dy * mCos;
        let mSdf = 0;
        if (mask.shape === 'circle') {
          mSdf = (Math.hypot(rx / cRx, ry / cRy) - 1) * Math.min(cRx, cRy);
        } else if (mask.shape === 'rect') {
          const bx = Math.abs(rx) - mhw;
          const by = Math.abs(ry) - mhh;
          mSdf = Math.hypot(Math.max(0, bx), Math.max(0, by)) + Math.min(Math.max(bx, by), 0);
        } else {
          mSdf = rx;
        }
        alpha = 1 - smoothstep01(halfB - 0.85, halfB + 0.85, Math.abs(mSdf));
        const outerDist = (mask.invert ? -mSdf : mSdf) - halfB;
        if (outerDist > -0.5 && outerDist < 8.5) {
          shadowAlpha = smoothstep01(-0.5, 1.0, outerDist) * (1 - smoothstep01(1.0, 8.5, outerDist)) * 0.28;
          isShadow = shadowAlpha > 0.004 && alpha < 0.99;
        }
      } else {
        const px = Math.abs(xc - halfW) - innerW;
        const qx = px > 0 ? px : 0;
        const sdf = Math.hypot(qx, qy) + Math.min(Math.max(px, py), 0) - rad;
        alpha = smoothstep01(-borderPx - 0.9, -borderPx + 0.6, sdf) * (1 - smoothstep01(-0.5, 0.9, sdf));
        if (sdf > -0.5 && sdf < 8.5) {
          shadowAlpha = smoothstep01(-0.5, 1.0, sdf) * (1 - smoothstep01(1.0, 8.5, sdf)) * 0.28;
          isShadow = shadowAlpha > 0.004 && alpha < 0.99;
        }
      }
      if (alpha > 0.004 || isShadow) {
        const idx = (rowOff + x) * 4;
        const outA = Math.min(1, alpha + shadowAlpha * (1 - alpha));
        const wBorder = outA > 1e-4 ? alpha / outA : 1;
        rgba[idx] = Math.round(cr * wBorder);
        rgba[idx + 1] = Math.round(cg * wBorder);
        rgba[idx + 2] = Math.round(cb * wBorder);
        rgba[idx + 3] = Math.max(0, Math.min(255, Math.round(outA * 255)));
      }
    }
  }
  fs.writeFileSync(borderPath, encodeRgbaPng(w, h, rgba));
  return borderPath;
}

function estimateTextWidthPx(txt: string, fontSize: number): number {
  let units = 0;
  for (const ch of Array.from(txt || ' ')) {
    if (ch.charCodeAt(0) > 0x2e80) units += 1.02;
    else if (/[A-ZMW@%#]/.test(ch)) units += 0.68;
    else if (/[ijlI1.,:'!|()[\] ]/.test(ch)) units += 0.34;
    else units += 0.56;
  }
  return Math.max(fontSize * 0.8, units * fontSize);
}

function writeTextPillPng(
  dir: string,
  seed: number,
  tStyle: TextStyle | undefined,
  size: { width: number; height: number },
  centerCanvas: boolean,
  overrideText?: string
): string | undefined {
  if (!tStyle?.bgColor || (tStyle.bgColor.a ?? 1) <= 0.01) return undefined;
  const txt = overrideText ?? tStyle.string ?? 'Text';
  const w = size.width;
  const h = size.height;
  const fontSize = Math.round(((tStyle.size ?? 110) / 1080) * h);
  const pad = Math.max(4, Math.round(((tStyle.bgPadding ?? 16) / 1080) * h));
  const boxW = Math.min(w - 8, Math.round(estimateTextWidthPx(txt, fontSize) + pad * 2.2));
  const boxH = Math.min(h - 8, Math.round(fontSize * 1.18 + pad * 1.25));
  const rad = Math.min(boxH * 0.48, pad * 0.85 + 6);
  const cx = centerCanvas ? Math.round(w * 0.5) : Math.round((tStyle.x ?? 0.5) * w);
  const cy = centerCanvas ? Math.round(h * 0.5) : Math.round((tStyle.y ?? 0.5) * h);
  const halfW = boxW * 0.5;
  const halfH = boxH * 0.5;
  const innerW = Math.max(0, halfW - rad);
  const innerH = Math.max(0, halfH - rad);
  const shOffset = Math.max(2, Math.round(pad * 0.22));
  const shBlur = Math.max(4, Math.round(pad * 0.55));
  const fillA = Math.min(1, Math.max(0, tStyle.bgColor.a ?? 0.88));
  const r = Math.round(Math.min(1, Math.max(0, tStyle.bgColor.r)) * 255);
  const g = Math.round(Math.min(1, Math.max(0, tStyle.bgColor.g)) * 255);
  const b = Math.round(Math.min(1, Math.max(0, tStyle.bgColor.b)) * 255);
  const rgba = new Uint8Array(w * h * 4);
  const smoothstep01 = (edge0: number, edge1: number, x: number): number => {
    const t = Math.min(1, Math.max(0, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };
  const y0 = Math.max(0, Math.floor(cy - halfH - shBlur - 2));
  const y1 = Math.min(h - 1, Math.ceil(cy + halfH + shOffset + shBlur + 2));
  const x0 = Math.max(0, Math.floor(cx - halfW - shBlur - 2));
  const x1 = Math.min(w - 1, Math.ceil(cx + halfW + shBlur + 2));

  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - cy;
    const py = Math.abs(dy) - innerH;
    const qy = py > 0 ? py : 0;
    const sy = Math.abs(dy - shOffset) - innerH;
    const sqy = sy > 0 ? sy : 0;
    const rowOff = y * w;
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const px = Math.abs(dx) - innerW;
      const qx = px > 0 ? px : 0;
      const sdf = Math.hypot(qx, qy) + Math.min(Math.max(px, py), 0) - rad;
      const cov = (1 - smoothstep01(-0.75, 0.75, sdf)) * fillA;
      const sx = Math.abs(dx) - innerW;
      const sqx = sx > 0 ? sx : 0;
      const shSdf = Math.hypot(sqx, sqy) + Math.min(Math.max(sx, sy), 0) - rad;
      const shA = (1 - smoothstep01(-1.0, shBlur, shSdf)) * 0.28 * fillA;
      const rim = sdf > -1.4 && sdf < 0.1 && dy < -halfH + 4 ? 0.16 * (1 - Math.abs(sdf + 0.6)) : 0;
      const outA = Math.min(1, cov + shA * (1 - cov));
      if (outA > 0.004) {
        const idx = (rowOff + x) * 4;
        const wb = cov / outA;
        rgba[idx] = Math.min(255, Math.round((r + (255 - r) * rim) * wb));
        rgba[idx + 1] = Math.min(255, Math.round((g + (255 - g) * rim) * wb));
        rgba[idx + 2] = Math.min(255, Math.round((b + (255 - b) * rim) * wb));
        rgba[idx + 3] = Math.max(0, Math.min(255, Math.round(outA * 255)));
      }
    }
  }
  const pillPath = path.join(dir, `pill-${seed}.png`);
  fs.writeFileSync(pillPath, encodeRgbaPng(w, h, rgba));
  return pillPath;
}

function buildClipEffectsOps(effects: Clip['effects']): string[] {
  if (!effects) return [];
  const out: string[] = [];
  if ((effects.blur ?? 0) > 0.005) {
    out.push(`gblur=sigma=${(Math.min(1, effects.blur!) * 12).toFixed(2)}`);
  }
  if ((effects.grain ?? 0) > 0.005) {
    const str = Math.round(Math.min(45, Math.max(2, effects.grain! * 32)));
    out.push(`noise=alls=${str}:allf=t+u`);
  }
  if ((effects.vignette ?? 0) > 0.005) {
    const angle = (0.18 + Math.min(1, effects.vignette!) * 0.5).toFixed(3);
    out.push(`vignette=angle=${angle}`);
  }
  if ((effects.scanlines ?? 0) > 0.005) {
    const alpha = Math.min(0.6, effects.scanlines! * 0.45).toFixed(2);
    out.push(`drawgrid=w=0:h=4:t=1:c=black@${alpha}`);
  }
  return out;
}

function buildGradeLutFilter(clip: Clip, tmpDir: string, idxSeed: number): string | undefined {
  if (!clip.grade) return undefined;
  let externalCube;
  if (clip.grade.look && clip.grade.look.toLowerCase().endsWith('.cube') && fs.existsSync(clip.grade.look)) {
    externalCube = parseCubeText(fs.readFileSync(clip.grade.look, 'utf8'));
  }
  const cubeText = serializeGradeAsCubeText(clip.grade, externalCube);
  if (!cubeText) return undefined;
  const rawPath = path.join(tmpDir, `grade-${idxSeed}.cube`);
  fs.writeFileSync(rawPath, cubeText, 'utf8');
  return `lut3d=file='${rawPath.replace(/\\/g, '/').replace(':', '\\:')}'`;
}

function nativeSolidRounding(clip: Clip): string | undefined {
  const radius = Math.min(.5, Math.max(0, clip.transform?.cornerRadius ?? 0));
  if (radius < .001) return undefined;
  const r = `max(1,${radius.toFixed(5)}*min(W,H))`;
  const d = `hypot(max(0,${r}-min(X,W-1-X)),max(0,${r}-min(Y,H-1-Y)))`;
  return `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*max(0,min(1,${r}+0.5-${d}))'`;
}

function nativeSolidBox(clip: Clip, width: number, height: number, localTime: number) {
  const t = transformAt(clip.transform, localTime);
  const even = (n: number) => Math.max(2, 2 * Math.round(n / 2));
  const w = even(width * t.scale * t.scaleX);
  const h = even(height * t.scale * t.scaleY);
  return { w, h, x: Math.round((width - w) / 2 + t.x * width),
    y: Math.round((height - h) / 2 + t.y * height), opacity: t.opacity };
}

function buildScaledOffset(clip: Clip, size: { width: number; height: number }, atLocalTime = 0): {
  scaledW: number;
  scaledH: number;
  xExpr: string;
  yExpr: string;
} {
  const tr = transformAt(clip.transform, atLocalTime);
  const scaledW = Math.max(2, Math.round(size.width * tr.scale));
  const scaledH = Math.max(2, Math.round(size.height * tr.scale));
  const dx = Math.round(tr.x * size.width);
  const dy = Math.round(tr.y * size.height);
  return {
    scaledW,
    scaledH,
    xExpr: `(W-w)/2+(${dx})`,
    yExpr: `(H-h)/2+(${dy})`,
  };
}

function buildKeyframeTimeExpr(
  keyframes: NonNullable<Clip['transform']>['keyframes'],
  pick: (k: NonNullable<Clip['transform']>['keyframes'] extends Array<infer T> | undefined ? T : never) => number | undefined,
  fallback: number,
  tExpr: string
): { animated: boolean; expr: string } {
  const sorted = sortedKeyframes(keyframes)
    .map((k) => ({ time: k.time, val: pick(k), easing: k.easing ?? 'smooth' }))
    .filter((entry): entry is { time: number; val: number; easing: 'linear' | 'smooth' } => entry.val !== undefined);
  if (!sorted.length) return { animated: false, expr: fallback.toFixed(5) };
  if (sorted.length === 1) return { animated: false, expr: sorted[0].val.toFixed(5) };
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  let inner = last.val.toFixed(5);
  for (let i = sorted.length - 2; i >= 0; i--) {
    const a = sorted[i];
    const b = sorted[i + 1];
    const span = Math.max(1e-5, b.time - a.time);
    const raw = `min(1,max(0,(${tExpr}-${a.time.toFixed(4)})/${span.toFixed(4)}))`;
    const p = a.easing === 'linear' ? raw : `(${raw}*${raw}*(3-2*${raw}))`;
    const seg = `(${a.val.toFixed(5)}+(${(b.val - a.val).toFixed(5)})*${p})`;
    inner = `if(lt(${tExpr},${b.time.toFixed(4)}),${seg},${inner})`;
  }
  const full = `if(lte(${tExpr},${first.time.toFixed(4)}),${first.val.toFixed(5)},${inner})`;
  return { animated: true, expr: full };
}

function computeReframeLayout(
  project: Project,
  outputSize: { width: number; height: number },
  reframeX = 0.5,
  reframeY = 0.5
): {
  canvas: { width: number; height: number };
  crop?: { width: number; height: number; x: number; y: number };
} {
  const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  const pa = project.width / Math.max(1, project.height);
  const oa = outputSize.width / Math.max(1, outputSize.height);
  if (Math.abs(pa - oa) <= 0.005) {
    return { canvas: outputSize };
  }
  const canvas =
    pa > oa
      ? { width: even(outputSize.height * pa), height: outputSize.height }
      : { width: outputSize.width, height: even(outputSize.width / pa) };
  const clampVal = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const x = Math.round(clampVal(reframeX * canvas.width - outputSize.width / 2, 0, canvas.width - outputSize.width));
  const y = Math.round(clampVal(reframeY * canvas.height - outputSize.height / 2, 0, canvas.height - outputSize.height));
  return {
    canvas,
    crop: { width: outputSize.width, height: outputSize.height, x, y },
  };
}

function buildPiecewiseRampSetpts(clip: Clip, s0: number, srcSpan: number): string {
  const segs = 12;
  const pts: Array<{ u: number; t: number }> = [];
  for (let i = 0; i <= segs; i++) {
    const u = (srcSpan * i) / segs;
    const t = clipTimelineSpan(clip, s0, s0 + u);
    pts.push({ u, t });
  }
  let expr = `${pts[segs].t.toFixed(5)}`;
  for (let i = segs - 1; i >= 0; i--) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const du = Math.max(1e-5, p1.u - p0.u);
    const slope = (p1.t - p0.t) / du;
    const segExpr = `(${p0.t.toFixed(5)}+(T-${p0.u.toFixed(5)})*${slope.toFixed(5)})`;
    if (i === segs - 1) {
      expr = segExpr;
    } else {
      expr = `if(lt(T,${p1.u.toFixed(5)}),${segExpr},${expr})`;
    }
  }
  return `setpts='(${expr})/TB'`;
}

function buildFfmpegZoomExpr(clip: Clip, canvas: { width: number; height: number }, fps: number, leadIn: number): string {
  const tr = clip.transform!;
  const zoom = tr.zoom!;
  const smooth = zoom.smooth ?? true;
  const rampPart = (a: number, b: number) => {
    if (b - a <= 1e-5) return `gte(u,${a.toFixed(4)})`;
    const raw = `min(1,max(0,(u-${a.toFixed(4)})/${(b - a).toFixed(4)}))`;
    return smooth ? `(${raw}*${raw}*(3-2*${raw}))` : raw;
  };
  const uExpr = `(it-${leadIn.toFixed(4)})`;
  const inPart = rampPart(zoom.p1, zoom.p2).replace(/\bu\b/g, uExpr);
  const outPart = `(1-${rampPart(zoom.p3, zoom.p4).replace(/\bu\b/g, uExpr)})`;
  let kExpr = inPart;
  if (zoom.mode === 'out') kExpr = outPart;
  else if (zoom.mode === 'inOut') kExpr = `if(lt(${uExpr},${zoom.p3.toFixed(4)}),${inPart},${outPart})`;

  const o = zoomedOffset(tr);
  const zExpr = `1+(${(tr.scale - 1).toFixed(5)})*(${kExpr})`;
  const xExpr = `min(max(0,iw/2-(iw/zoom/2)-(${o.x.toFixed(5)}*(${kExpr})*iw/zoom)),iw-iw/zoom)`;
  const yExpr = `min(max(0,ih/2-(ih/zoom/2)-(${o.y.toFixed(5)}*(${kExpr})*ih/zoom)),ih-ih/zoom)`;
  return `zoompan=z='${zExpr}':x='${xExpr}':y='${yExpr}':d=1:s=${canvas.width}x${canvas.height}:fps=${fps}`;
}

function chainAtempo(spd: number): string[] {
  const out: string[] = [];
  let rem = Math.min(100, Math.max(0.05, spd));
  while (rem > 2.0) {
    out.push('atempo=2.0');
    rem /= 2.0;
  }
  while (rem < 0.5) {
    out.push('atempo=0.5');
    rem /= 0.5;
  }
  if (Math.abs(rem - 1) > 1e-3) out.push(`atempo=${rem.toFixed(4)}`);
  return out;
}

function buildTextDrawtextFilter(
  tStyle: TextStyle | undefined,
  size: { width: number; height: number },
  centerCanvas = false,
  overrideText?: string,
  enableExpr?: string,
  skipBox = false
): string {
  const txt = overrideText ?? tStyle?.string ?? 'Text';
  const hex = rgbaToHex(tStyle?.color).replace('#', '0x');
  const fontSize = Math.round(((tStyle?.size ?? 110) / 1080) * size.height);
  const tx = centerCanvas ? Math.round(size.width * 0.5) : Math.round((tStyle?.x ?? 0.5) * size.width);
  const ty = centerCanvas ? Math.round(size.height * 0.5) : Math.round((tStyle?.y ?? 0.5) * size.height);
  const fontOpt = resolveDrawtextFontOption(txt, tStyle?.fontName, tStyle?.bold);
  const parts = [
    `drawtext=text='${escapeDrawtext(txt)}'${fontOpt}`,
    'expansion=none',
    `fontsize=${fontSize}`,
    `fontcolor=${hex}`,
    `x=${tx}-text_w/2`,
    `y=${ty}-text_h/2`,
  ];
  const strokePx = Math.round(((tStyle?.strokeWidth ?? 0) / 1080) * size.height);
  if (strokePx > 0) {
    const strokeHex = rgbaToHex(tStyle?.strokeColor ?? { r: 0, g: 0, b: 0, a: 1 }).replace('#', '0x');
    parts.push(`borderw=${strokePx}`, `bordercolor=${strokeHex}`);
  } else {
    const col = tStyle?.color ?? { r: 1, g: 1, b: 1, a: 1 };
    const luma = 0.2126 * col.r + 0.7152 * col.g + 0.0722 * col.b;
    const shAlpha = luma < 0.45 ? '0.10' : '0.26';
    parts.push(`shadowcolor=black@${shAlpha}`, 'shadowx=2', 'shadowy=3');
  }
  if (!skipBox && tStyle?.bgColor && (tStyle.bgColor.a ?? 1) > 0) {
    const bgHex = rgbaToHex(tStyle.bgColor).replace('#', '0x');
    const bgAlpha = Math.min(1, Math.max(0, tStyle.bgColor.a ?? 0.75)).toFixed(2);
    const padPx = Math.max(2, Math.round(((tStyle.bgPadding ?? 16) / 1080) * size.height));
    parts.push('box=1', `boxcolor=${bgHex}@${bgAlpha}`, `boxborderw=${padPx}`);
  }
  if (enableExpr) {
    parts.push(`enable='${enableExpr}'`);
  }
  return parts.join(':');
}

function buildTextClipFilterParts(
  tStyle: TextStyle | undefined,
  size: { width: number; height: number },
  typewriterLeadIn?: number,
  previewLocalT?: number,
  skipBox = false
): { ops: string[]; xExpr: string; yExpr: string } {
  const rotDeg = tStyle?.rotation ?? 0;
  const hasRot = Math.abs(rotDeg) > 0.05;
  let ops: string[];
  if (tStyle?.entrance === 'typewriter') {
    const chars = Array.from(tStyle.string || 'Text');
    if (previewLocalT !== undefined) {
      const ratio = Math.min(1, Math.max(0.02, previewLocalT / 0.55));
      const count = Math.max(1, Math.min(chars.length, Math.ceil(chars.length * ratio)));
      ops = [buildTextDrawtextFilter(tStyle, size, hasRot, chars.slice(0, count).join(''), undefined, skipBox)];
    } else if (typewriterLeadIn !== undefined && chars.length > 1) {
      const steps = Math.min(chars.length, 10);
      const dur = 0.55;
      ops = [];
      for (let i = 0; i < steps; i++) {
        const sT = typewriterLeadIn + (i / steps) * dur;
        const eT = typewriterLeadIn + ((i + 1) / steps) * dur;
        const charCount = i === steps - 1 ? chars.length : Math.max(1, Math.ceil(((i + 1) / steps) * chars.length));
        const sub = chars.slice(0, charCount).join('');
        const en = i === steps - 1 ? `gte(t,${sT.toFixed(4)})` : `between(t,${sT.toFixed(4)},${eT.toFixed(4)})`;
        ops.push(buildTextDrawtextFilter(tStyle, size, hasRot, sub, en, skipBox));
      }
    } else {
      ops = [buildTextDrawtextFilter(tStyle, size, hasRot, undefined, undefined, skipBox)];
    }
  } else {
    ops = [buildTextDrawtextFilter(tStyle, size, hasRot, undefined, undefined, skipBox)];
  }
  if (hasRot) {
    const rad = ((rotDeg * Math.PI) / 180).toFixed(6);
    ops.push(`rotate=${rad}:ow=iw:oh=ih:c=black@0`);
  }
  if (tStyle?.opacity !== undefined && tStyle.opacity < 0.999) {
    ops.push(`colorchannelmixer=aa=${Math.max(0, tStyle.opacity).toFixed(4)}`);
  }
  if (!hasRot) return { ops, xExpr: '0', yExpr: '0' };
  const dx = Math.round(((tStyle?.x ?? 0.5) - 0.5) * size.width);
  const dy = Math.round(((tStyle?.y ?? 0.5) - 0.5) * size.height);
  return { ops, xExpr: String(dx), yExpr: String(dy) };
}

/** Renders a single composited JPEG frame of all active video tracks, titles, grades, transforms, and captions at `time`. */
export async function renderTimelineFrameJpeg(
  project: Project,
  time: number,
  transcripts: Record<string, Transcript> = {},
  maxWidth = 854
): Promise<Buffer | undefined> {
  const activeClips: Clip[] = [];
  for (const track of project.videoTracks) {
    if (track.hidden) continue;
    const hit = project.clips
      .filter((c) => c.trackID === track.id && c.kind !== 'audio' && c.start <= time && clipEnd(c) >= time)
      .sort((a, b) => a.start - b.start)[0];
    if (hit) activeClips.push(hit);
  }
  if (!activeClips.length) return undefined;

  const w = Math.max(2, Math.min(maxWidth, project.width) & ~1);
  const h = Math.max(2, Math.round((w * project.height) / Math.max(1, project.width)) & ~1);
  const size = { width: w, height: h };
  const fps = Math.max(1, project.fps || 30);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-frame-'));
  try {
    const args: string[] = ['-hide_banner', '-v', 'error'];
    const inputs: string[] = [];
    const filterSteps: string[] = [`color=c=black:s=${w}x${h}:r=${fps}:d=0.2,setpts=PTS-STARTPTS[base]`];
    let currentV = '[base]';
    let layer = 0;

    for (const clip of activeClips) {
      layer++;
      const tag = `[flayer${layer}]`;
      const nextTag = `[fcomp${layer}]`;
      if (clip.kind === 'solid') {
        const hex = rgbaToHex(clip.color).replace('#', '0x');
        const box = nativeSolidBox(clip, w, h, time - clip.start);
        const opacity = box.opacity < 1 ? `,colorchannelmixer=aa=${box.opacity.toFixed(5)}` : '';
        const round = nativeSolidRounding(clip);
        filterSteps.push(`color=c=${hex}:s=${box.w}x${box.h}:r=${fps}:d=0.2,setpts=PTS-STARTPTS,format=rgba${round ? ',' + round : ''}${opacity}${tag}`);
        filterSteps.push(`${currentV}${tag}overlay=${box.x}:${box.y}:eof_action=repeat${nextTag}`);
        currentV = nextTag;
      } else if (clip.kind === 'text') {
        const localT = Math.max(0, time - clip.start);
        const hasRot = Math.abs(clip.text?.rotation ?? 0) > 0.05;
        const pillPath =
          clip.text?.entrance !== 'typewriter'
            ? writeTextPillPng(tmpDir, layer, clip.text, size, hasRot)
            : undefined;
        const tp = buildTextClipFilterParts(clip.text, size, undefined, localT, Boolean(pillPath));
        if (pillPath) {
          const pIdx = inputs.length;
          inputs.push(pillPath);
          args.push('-i', pillPath);
          filterSteps.push(`[${pIdx}:v]setpts=PTS-STARTPTS,format=rgba,${tp.ops.join(',')}${tag}`);
        } else {
          filterSteps.push(
            `color=c=black@0.0:s=${w}x${h}:r=${fps}:d=0.2,setpts=PTS-STARTPTS,format=rgba,${tp.ops.join(',')}${tag}`
          );
        }
        filterSteps.push(`${currentV}${tag}overlay=x='${tp.xExpr}':y='${tp.yExpr}':eof_action=repeat${nextTag}`);
        currentV = nextTag;
      } else if (clip.assetID) {
        const asset = project.assets.find((a) => a.id === clip.assetID);
        if (!asset || !fs.existsSync(asset.path)) continue;
        const inIdx = inputs.length;
        inputs.push(asset.path);
        if (clip.kind === 'video') {
          const rawSrc = clipSourceTimeAt(clip, time);
          const srcTime = Math.max(0, Math.min(asset.duration - 0.02, clip.reversed ? asset.duration - rawSrc : rawSrc));
          // VP9 alpha WebM needs the libvpx decoder: FFmpeg's native vp9 decoder drops the alpha
          // plane entirely, which would render rembg cutouts and transparent overlays as solid black.
          if (asset.path.toLowerCase().endsWith('.webm')) args.push('-c:v', 'libvpx-vp9');
          args.push('-ss', srcTime.toFixed(4), '-t', '0.1', '-i', asset.path);
        } else {
          args.push('-i', asset.path);
        }
        const { scaledW, scaledH, xExpr, yExpr } = buildScaledOffset(clip, size, time - clip.start);
        const ops = [
          'setpts=PTS-STARTPTS',
        ];
        const cropOp = buildNormalizedCropFilter(clip.transform);
        if (cropOp) ops.push(cropOp);
        const cornerRadius = clip.transform?.cornerRadius ?? 0;
        const trAtTime = transformAt(clip.transform, time - clip.start);
        const hasMask = cornerRadius > 0.001 || Boolean(clip.mask);
        const borderRaw = Math.max(0, clip.mask?.borderWidth ?? clip.transform?.borderWidth ?? 0);
        const borderPx = borderRaw > 0 ? Math.max(1, (borderRaw / 1080) * Math.min(size.width, size.height)) : 0;
        const borderColorHex = clip.mask?.borderColor ?? clip.transform?.borderColor ?? '#FFFFFF';
        const hasStretch = Math.abs(trAtTime.scaleX - 1) > 0.01 || Math.abs(trAtTime.scaleY - 1) > 0.01;
        const hasSkew = Math.abs(trAtTime.skewX) > 0.05 || Math.abs(trAtTime.skewY) > 0.05;
        const fitted = computeFittedDimensions(asset.width, asset.height, scaledW, scaledH, clip.transform);
        const exactBox = hasMask || hasStretch || hasSkew || borderPx > 0
          ? {
              w: Math.max(2, Math.round((fitted.w * trAtTime.scaleX) / 2) * 2),
              h: Math.max(2, Math.round((fitted.h * trAtTime.scaleY) / 2) * 2),
            }
          : undefined;
        ops.push(
          exactBox
            ? `scale=${exactBox.w}:${exactBox.h}:flags=lanczos+accurate_rnd`
            : `scale=${scaledW}:${scaledH}:force_original_aspect_ratio=decrease`
        );
        const lut = buildGradeLutFilter(clip, tmpDir, layer);
        if (lut) ops.push(lut);
        ops.push(alphaSafeFormatOp(asset));
        ops.push(...buildClipEffectsOps(clip.effects));
        const keyOp = buildChromaKeyFilter(clip.chromaKey);
        const lumaOp = buildLumaKeyFilter(clip.lumaKey);
        const skewOps = exactBox && hasSkew
          ? buildPerspectiveSkewOps(exactBox.w, exactBox.h, String(trAtTime.skewX), String(trAtTime.skewY), Math.abs(trAtTime.skewX), Math.abs(trAtTime.skewY), false)
          : [];
        if ((hasMask || borderPx > 0) && exactBox) {
          const preTag = `[fpre${layer}]`;
          filterSteps.push(`[${inIdx}:v]${ops.join(',')}${preTag}`);
          let curMaskedInput = preTag;
          if (hasMask) {
            const maskPath = writeClipMaskPgm(tmpDir, layer, exactBox.w, exactBox.h, cornerRadius, clip.mask);
            const maskIdx = inputs.length;
            inputs.push(maskPath);
            args.push('-i', maskPath);
            const mOutTag = `[fmout${layer}]`;
            filterSteps.push(`${curMaskedInput}[${maskIdx}:v]alphamerge=shortest=1${mOutTag}`);
            curMaskedInput = mOutTag;
          }
          if (borderPx > 0) {
            const borderPath = writeClipBorderPng(tmpDir, layer, exactBox.w, exactBox.h, cornerRadius, clip.mask, borderPx, borderColorHex);
            const borderIdx = inputs.length;
            inputs.push(borderPath);
            args.push('-i', borderPath);
            const bOutTag = `[fbout${layer}]`;
            filterSteps.push(`${curMaskedInput}[${borderIdx}:v]overlay=0:0:eof_action=repeat:format=rgb${bOutTag}`);
            curMaskedInput = bOutTag;
          }
          const postMaskOps: string[] = [];
          if (keyOp) postMaskOps.push(keyOp);
          if (lumaOp) postMaskOps.push(lumaOp);
          postMaskOps.push(...skewOps);
          if (Math.abs(trAtTime.rotation) > 0.05) {
            const rad = ((trAtTime.rotation * Math.PI) / 180).toFixed(6);
            postMaskOps.push(`rotate=${rad}:ow='rotw(${rad})':oh='roth(${rad})':c=black@0`);
          }
          if (trAtTime.opacity < 0.999) {
            postMaskOps.push(`colorchannelmixer=aa=${Math.max(0, trAtTime.opacity).toFixed(4)}`);
          }
          filterSteps.push(`${curMaskedInput}${postMaskOps.length ? postMaskOps.join(',') : 'null'}${tag}`);
        } else {
          if (keyOp) ops.push(keyOp);
          if (lumaOp) ops.push(lumaOp);
          ops.push(...skewOps);
          if (Math.abs(trAtTime.rotation) > 0.05) {
            const rad = ((trAtTime.rotation * Math.PI) / 180).toFixed(6);
            ops.push(`rotate=${rad}:ow='rotw(${rad})':oh='roth(${rad})':c=black@0`);
          }
          if (trAtTime.opacity < 0.999) {
            ops.push(`colorchannelmixer=aa=${Math.max(0, trAtTime.opacity).toFixed(4)}`);
          }
          filterSteps.push(`[${inIdx}:v]${ops.join(',')}${tag}`);
        }
        filterSteps.push(`${currentV}${tag}overlay=x='${xExpr}':y='${yExpr}':eof_action=repeat${nextTag}`);
        currentV = nextTag;
      }
    }

    if (project.captions && !project.captions.hidden) {
      const blk = buildCaptionBlocks(project, transcripts).find((b) => time >= b.start && time <= b.end);
      if (blk) {
        const assFramePath = path.join(tmpDir, 'frame-captions.ass');
        fs.writeFileSync(assFramePath, buildAssCaptionsDocument(project, transcripts, size, time), 'utf8');
        const escapedAss = assFramePath.replace(/\\/g, '/').replace(':', '\\:');
        filterSteps.push(`${currentV}ass=filename='${escapedAss}'[fcap]`);
        currentV = '[fcap]';
      }
    }

    args.push('-filter_complex', filterSteps.join(';'), '-map', currentV, '-frames:v', '1', '-f', 'image2', '-vcodec', 'mjpeg', 'pipe:1');
    return await runFfmpegBuffer(args);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export interface TimelineStripCompositeResult {
  base64: string;
  times: number[];
  cuts: number[];
  words: Array<{ text: string; start: number; end: number }>;
  gaps: Array<{ start: number; end: number; duration: number }>;
}

/**
 * Renders a compact filmstrip + waveform + cut-boundary composite JPEG for an inspection window `[start, end]`,
 * inspired by token-efficient timeline_view inspection.
 */
export async function renderTimelineStripComposite(
  project: Project,
  start: number,
  end: number,
  transcripts: Record<string, Transcript> = {},
  waveforms: Record<string, { peaks: number[]; peaksPerSecond: number }> = {},
  steps = 5
): Promise<TimelineStripCompositeResult | undefined> {
  const totalDur = Math.max(0.1, projectDuration(project));
  const winStart = Math.max(0, Math.min(totalDur - 0.1, start));
  const winEnd = Math.max(winStart + 0.1, Math.min(totalDur, end));
  const count = Math.min(8, Math.max(2, Math.round(steps)));
  const tileW = 240;
  const tileH = Math.max(90, Math.round((tileW * project.height) / Math.max(1, project.width)) & ~1);
  const stripW = tileW * count;
  const waveH = 44;

  const times = Array.from({ length: count }, (_, i) => {
    const frac = (i + 0.5) / count;
    return winStart + frac * (winEnd - winStart);
  });

  const cutSet = new Set<number>();
  for (const c of project.clips) {
    if (c.start >= winStart && c.start <= winEnd) cutSet.add(Number(c.start.toFixed(3)));
    const cEnd = clipEnd(c);
    if (cEnd >= winStart && cEnd <= winEnd) cutSet.add(Number(cEnd.toFixed(3)));
  }
  const cuts = [...cutSet].sort((a, b) => a - b);

  const { tokens } = mapTranscriptToTimeline(project, transcripts);
  const words = tokens
    .filter((tok) => tok.end >= winStart && tok.start <= winEnd)
    .map((tok) => ({
      text: tok.text,
      start: Math.round(tok.start * 1000) / 1000,
      end: Math.round(tok.end * 1000) / 1000,
    }));
  const gaps = detectSilenceCandidates(project, transcripts, { minGapSec: 0.45, includeClipEdges: false })
    .filter((g) => g.end >= winStart && g.start <= winEnd)
    .map((g) => ({
      start: Math.round(g.start * 1000) / 1000,
      end: Math.round(g.end * 1000) / 1000,
      duration: Math.round(g.duration * 1000) / 1000,
    }));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-tstrip-'));
  try {
    const tilePaths: string[] = [];
    const args: string[] = ['-hide_banner', '-v', 'error'];
    const filterSteps: string[] = [];

    for (let i = 0; i < times.length; i++) {
      const buf = await renderTimelineFrameJpeg(project, times[i], transcripts, tileW);
      if (buf) {
        const p = path.join(tmpDir, `tile-${i}.jpg`);
        fs.writeFileSync(p, buf);
        tilePaths.push(p);
        args.push('-i', p);
        filterSteps.push(`[${tilePaths.length - 1}:v]scale=${tileW}:${tileH}:force_original_aspect_ratio=decrease,pad=${tileW}:${tileH}:(ow-iw)/2:(oh-ih)/2:color=#111111[t${i}]`);
      } else {
        filterSteps.push(`color=c=#111111:s=${tileW}x${tileH}:d=0.1,frames=1[t${i}]`);
      }
    }

    const rowTag = '[row]';
    filterSteps.push(`${times.map((_, i) => `[t${i}]`).join('')}hstack=inputs=${times.length}${rowTag}`);

    const barOps: string[] = [`color=c=#18181b:s=${stripW}x${waveH}:d=0.1`];
    // Sample waveform envelope across 60 buckets in [winStart, winEnd]
    const buckets = 60;
    const bucketW = Math.max(2, Math.floor(stripW / buckets));
    for (let b = 0; b < buckets; b++) {
      const tMid = winStart + ((b + 0.5) / buckets) * (winEnd - winStart);
      let amp = 0;
      for (const c of project.clips) {
        if ((c.kind !== 'audio' && c.kind !== 'video') || !c.assetID || tMid < c.start || tMid > clipEnd(c)) continue;
        const wf = waveforms[c.assetID];
        if (!wf?.peaks.length) {
          amp = Math.max(amp, 0.28);
          continue;
        }
        const srcT = clipSourceTimeAt(c, tMid);
        const idx = Math.min(wf.peaks.length - 1, Math.max(0, Math.floor(srcT * wf.peaksPerSecond)));
        amp = Math.max(amp, wf.peaks[idx] ?? 0);
      }
      const barH = Math.max(2, Math.round(Math.min(1, amp) * (waveH - 10)));
      const x = Math.round((b / buckets) * stripW);
      const y = Math.round((waveH - barH) / 2);
      barOps.push(`drawbox=x=${x}:y=${y}:w=${Math.max(1, bucketW - 2)}:h=${barH}:color=#38bdf8@0.85:t=fill`);
    }
    // Overlay red vertical markers for cut edges inside [winStart, winEnd]
    for (const cutT of cuts) {
      const x = Math.min(stripW - 3, Math.max(0, Math.round(((cutT - winStart) / (winEnd - winStart)) * stripW)));
      barOps.push(`drawbox=x=${x}:y=0:w=2:h=${waveH}:color=#ef4444@0.95:t=fill`);
    }
    filterSteps.push(`${barOps.join(',')}[wave]`);
    filterSteps.push(`${rowTag}[wave]vstack=inputs=2[out]`);

    args.push('-filter_complex', filterSteps.join(';'), '-map', '[out]', '-frames:v', '1', '-f', 'image2', '-vcodec', 'mjpeg', 'pipe:1');
    const outBuf = await runFfmpegBuffer(args);
    return {
      base64: outBuf.toString('base64'),
      times: times.map((t) => Math.round(t * 1000) / 1000),
      cuts,
      words,
      gaps,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function escapeDrawtext(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

function ffmpegFadeCurve(curve?: string): string {
  switch (curve) {
    case 'linear':
      return 'tri';
    case 'easeIn':
      return 'qsin';
    case 'easeOut':
      return 'iqsin';
    case 'smooth':
    default:
      return 'hsin';
  }
}

function buildDuckVolumeFilter(
  project: Project,
  waveforms: Record<string, WaveformEnvelopeInput>,
  trackDuckUnder?: string,
  duckDB = -10
): string | undefined {
  if (!trackDuckUnder) return undefined;
  const anySolo = project.audioTracks.some((t) => t.solo);
  const underTrack = project.audioTracks.find((t) => t.id === trackDuckUnder);
  if (!underTrack || underTrack.muted || (anySolo && !underTrack.solo)) return undefined;
  const spans = trackAudioActivity(trackDuckUnder, project, waveforms);
  if (!spans.length) return undefined;
  const attack = 0.15;
  const release = 0.5;
  const low = dbToLinear(duckDB);
  const diff = (1 - low).toFixed(4);
  const lowStr = low.toFixed(4);
  const exprs = spans.slice(0, 24).map((s) => {
    const a0 = Math.max(0, s.start - attack).toFixed(3);
    const s0 = s.start.toFixed(3);
    const s1 = s.end.toFixed(3);
    const r1 = (s.end + release).toFixed(3);
    return `if(between(t,${a0},${r1}),if(lt(t,${s0}),${lowStr}+${diff}*(${s0}-t)/${attack},if(gt(t,${s1}),${lowStr}+${diff}*(t-${s1})/${release},${lowStr})),1)`;
  });
  let combined = exprs[0];
  for (let i = 1; i < exprs.length; i++) {
    combined = `min(${combined},${exprs[i]})`;
  }
  return `volume='${combined}':eval=frame`;
}

export class ExportManager {
  private pendingWrites=0;
  hasPendingWrites():boolean {return this.pendingWrites>0;}
  private jobs = new Map<string, { info: ExportJobInfo; proc?: ChildProcess; cancelled?: boolean }>();
  private onUpdate: (jobs: ExportJobInfo[]) => void;

  constructor(onUpdate: (jobs: ExportJobInfo[]) => void) {
    this.onUpdate = onUpdate;
  }

  list(): ExportJobInfo[] {
    return [...this.jobs.values()].map((j) => ({ ...j.info }));
  }

  cancel(id: string): void {
    const j = this.jobs.get(id);
    if (!j) return;
    j.cancelled = true;
    j.proc?.kill('SIGTERM');
    j.info.status = 'cancelled';
    this.emit();
  }

  private emit(): void {
    this.onUpdate(this.list());
  }

  async startExport(...args:Parameters<ExportManager['runExport']>):Promise<ExportJobInfo> {
    this.pendingWrites++;try{return await this.runExport(...args);}finally{this.pendingWrites--;}
  }

  private async runExport(
    rawProject: Project,
    settings: ExportSettings,
    targetFile: string,
    transcripts: Record<string, Transcript> = {},
    waveforms: Record<string, WaveformEnvelopeInput> = {},
    options?: ExportStartOptions
  ): Promise<ExportJobInfo> {
    const project =
      settings.rangeOnly && rawProject.playRange
        ? projectCroppedToRange(rawProject, rawProject.playRange.in, rawProject.playRange.out)
        : rawProject;

    const totalDuration = Math.max(0.1, projectDuration(project));
    const size = computeExportRenderSize(project, settings.shape, settings.height);
    const id = newId();
    const resolvedTarget = path.resolve(targetFile);
    const targetDir = path.dirname(resolvedTarget);
    const targetExt = path.extname(resolvedTarget) || (settings.format === 'audio' ? '.wav' : '.mp4');
    const stagingFile = path.join(
      targetDir,
      `.vectrail-export-${id}-${process.pid}-${Date.now()}.tmp${targetExt}`
    );
    const info: ExportJobInfo = {
      id,
      file: resolvedTarget,
      status: 'running',
      progress: 0,
      sizeLabel: settings.format === 'audio' ? 'audio' : `${size.width}x${size.height}`,
    };
    const entry: { info: ExportJobInfo; proc?: ChildProcess; cancelled?: boolean } = { info };
    this.jobs.set(id, entry);
    this.emit();

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-export-'));
    try {
      fs.mkdirSync(targetDir, { recursive: true });
      // Pre-flight: a text clip needs the `drawtext` filter. Some FFmpeg builds
      // (e.g. the ffmpeg-static linux-x64 asset) ship without libfreetype, so
      // fail fast with an actionable message instead of a 4 KB filter-graph dump.
      const needsDrawtext = project.clips.some((clip) => clip.kind === 'text');
      if (needsDrawtext && !(await hasFfmpegFilter('drawtext'))) {
        throw new Error(
          `The active FFmpeg build has no "drawtext" filter (built without libfreetype), so text clips cannot be exported. ` +
            `Install an FFmpeg build with freetype support (Dependency Doctor -> official source) or remove the text clip.`
        );
      }
      // The caller may have cancelled while the preflight awaited FFmpeg.
      if (entry.cancelled) return { ...info };
      const args = await this.buildFfmpegArgs(
        project,
        settings,
        size,
        totalDuration,
        stagingFile,
        tmpDir,
        transcripts,
        waveforms
      );
      // Argument preparation may await frame/overlay work. A cancelled
      // export must not launch a fresh encoding process after that await.
      if (entry.cancelled) return { ...info };
      await new Promise<void>((resolve, reject) => {
        const proc = spawn(FFMPEG_BIN, args, { windowsHide: true });
        entry.proc = proc;
        let stderr = '';
        proc.stderr.on('data', (chunk: Buffer) => {
          const text = chunk.toString('utf8');
          stderr += text;
          if (process.env.VECTRAIL_DUMP_FILTER) {
            try {
              fs.appendFileSync(`${process.env.VECTRAIL_DUMP_FILTER}.stderr.log`, text, 'utf8');
            } catch {
              // debug dump is best-effort
            }
          }
          const match = text.match(/time=(\d+):(\d+):(\d+\.\d+)/);
          if (match) {
            const sec = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
            info.progress = Math.min(0.99, Math.max(0, sec / totalDuration));
            this.emit();
          }
        });
        proc.on('error', reject);
        proc.on('close', (code) => {
          if (entry.cancelled) {
            resolve();
            return;
          }
          if (code === 0) {
            resolve();
          } else {
            reject(new Error(formatFfmpegFailure(stderr, code)));
          }
        });
      });

      if (entry.cancelled) {
        return { ...info };
      }
      if (!fs.existsSync(stagingFile) || fs.statSync(stagingFile).size <= 0) {
        throw new Error('FFmpeg completed without producing a valid staging output file.');
      }
      if (!options?.skipProbeVerification) {
        await verifyStagingExportWithProbe(stagingFile, settings.format);
      }
      if (entry.cancelled) {
        return { ...info };
      }
      if (options?.beforePromote) {
        await options.beforePromote(stagingFile);
      }
      if (entry.cancelled) {
        return { ...info };
      }
      fs.renameSync(stagingFile, resolvedTarget);
      info.progress = 1;
      info.status = 'done';
      this.emit();
    } catch (err) {
      try {
        if (fs.existsSync(stagingFile)) fs.unlinkSync(stagingFile);
      } catch {
        // ignore staging cleanup failure
      }
      if (!entry.cancelled) {
        info.status = 'failed';
        info.error = err instanceof Error ? err.message : String(err);
        this.emit();
      }
    } finally {
      try {
        if (fs.existsSync(stagingFile)) fs.unlinkSync(stagingFile);
      } catch {
        // ignore staging cleanup error
      }
      if (process.env.VECTRAIL_KEEP_TMP !== '1') fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    return { ...info };
  }

  private async buildFfmpegArgs(
    project: Project,
    settings: ExportSettings,
    size: { width: number; height: number },
    totalDuration: number,
    targetFile: string,
    tmpDir: string,
    transcripts: Record<string, Transcript>,
    waveforms: Record<string, WaveformEnvelopeInput>
  ): Promise<string[]> {
    const args: string[] = ['-hide_banner', '-y'];
    const inputs: string[] = [];
    const filterSteps: string[] = [];

    const addInput = (filePath: string, extraArgs: string[] = []): number => {
      const idx = inputs.length;
      inputs.push(filePath);
      args.push(...extraArgs, '-i', filePath);
      return idx;
    };

    const isAudioOnly = settings.format === 'audio';
    let videoLabel = '';
    const reframe = computeReframeLayout(project, size, settings.reframeX, settings.reframeY);
    const canvasSize = reframe.canvas;

    if (!isAudioOnly) {
      // Base black canvas
      filterSteps.push(
        `color=c=black:s=${canvasSize.width}x${canvasSize.height}:r=${project.fps}:d=${totalDuration.toFixed(4)}[base]`
      );
      let currentV = '[base]';
      let layerCounter = 0;

      for (let ti = 0; ti < project.videoTracks.length; ti++) {
        const track = project.videoTracks[ti];
        if (track.hidden) continue;
        const trackClips = project.clips
          .filter((c) => c.trackID === track.id && c.kind !== 'audio')
          .sort((a, b) => a.start - b.start);

        for (const clip of trackClips) {
          layerCounter++;
          const nextTag = `[vcomp${layerCounter}]`;
          const plan = transitionPlanForClip(project, clip);
          const built = await this.buildVideoClipFilter(
            clip,
            plan,
            project,
            canvasSize,
            tmpDir,
            addInput,
            filterSteps,
            layerCounter
          );
          if (!built) continue;
          const layerStart = Math.max(0, clip.start - plan.leadIn);
          const layerEnd = clipEnd(clip) + plan.tailOut;
          filterSteps.push(
            `${currentV}${built.label}overlay=x='${built.xExpr}':y='${built.yExpr}':enable='between(t,${layerStart.toFixed(4)},${layerEnd.toFixed(4)})':eof_action=pass${nextTag}`
          );
          currentV = nextTag;
        }
      }

      if (reframe.crop) {
        const cropTag = '[vreframe]';
        filterSteps.push(
          `${currentV}crop=w=${reframe.crop.width}:h=${reframe.crop.height}:x=${reframe.crop.x}:y=${reframe.crop.y}${cropTag}`
        );
        currentV = cropTag;
      }

      // Burn in captions if present and visible
      if (project.captions && !project.captions.hidden) {
        const blocks = buildCaptionBlocks(project, transcripts);
        if (blocks.length > 0) {
          const assPath = path.join(tmpDir, 'captions.ass');
          fs.writeFileSync(assPath, buildAssCaptionsDocument(project, transcripts, size), 'utf8');
          const escapedAss = assPath.replace(/\\/g, '/').replace(':', '\\:');
          const nextTag = '[vcap]';
          filterSteps.push(`${currentV}ass=filename='${escapedAss}'${nextTag}`);
          currentV = nextTag;
        }
      }
      if (settings.enhanceDetail || size.height > project.height) {
        const sharpTag = '[vcas]';
        filterSteps.push(`${currentV}format=yuv420p,cas=strength=0.42${sharpTag}`);
        currentV = sharpTag;
      }
      videoLabel = currentV;
    }

    // Audio pipeline
    const wantsAudio = isAudioOnly || settings.includeAudio;
    const audioLabels: string[] = [];
    if (wantsAudio) {
      const anySolo = project.audioTracks.some((t) => t.solo);
      let aCount = 0;
      for (const track of project.audioTracks) {
        if (track.muted) continue;
        if (anySolo && !track.solo) continue;
        const clips = project.clips
          .filter((c) => c.trackID === track.id && c.kind === 'audio')
          .sort((a, b) => a.start - b.start);
        const duckFilter = buildDuckVolumeFilter(project, waveforms, track.duckUnder, track.duckDB ?? -10);
        for (const clip of clips) {
          const asset = project.assets.find((a) => a.id === clip.assetID);
          if (!asset || !fs.existsSync(asset.path)) continue;
          aCount++;
          const inIdx = addInput(asset.path);
          const aTag = `[aclip${aCount}]`;
          const s0 = clip.sourceStart ?? 0;
          const srcSpan = clipSourceLength(clip);
          const trimStart = clip.reversed ? Math.max(0, asset.duration - (s0 + srcSpan)) : s0;
          const totalGain = dbToLinear((clip.gainDB ?? 0) + (track.gainDB ?? 0));
          let audioHead = `[${inIdx}:a]atrim=start=${trimStart.toFixed(4)}:duration=${srcSpan.toFixed(4)},asetpts=PTS-STARTPTS`;
          if (clip.reversed) audioHead += ',areverse';

          if (clip.ramp && !clip.freeze) {
            const segs = 8;
            const splitLabels = Array.from({ length: segs }, (_, i) => `[ar${aCount}_${i}]`);
            filterSteps.push(`${audioHead},asplit=${segs}${splitLabels.join('')}`);
            const segOuts: string[] = [];
            for (let i = 0; i < segs; i++) {
              const u0 = (srcSpan * i) / segs;
              const u1 = (srcSpan * (i + 1)) / segs;
              const localDt = Math.max(0.01, clipTimelineSpan(clip, s0 + u0, s0 + u1));
              const segSpd = Math.max(0.05, (u1 - u0) / localDt);
              const segOut = `[ars${aCount}_${i}]`;
              const tempoParts = chainAtempo(segSpd);
              filterSteps.push(
                `${splitLabels[i]}atrim=start=${u0.toFixed(4)}:end=${u1.toFixed(4)},asetpts=PTS-STARTPTS${
                  tempoParts.length ? `,${tempoParts.join(',')}` : ''
                }${segOut}`
              );
              segOuts.push(segOut);
            }
            const joined = `[arj${aCount}]`;
            filterSteps.push(`${segOuts.join('')}concat=n=${segs}:v=0:a=1${joined}`);
            audioHead = joined;
          } else {
            const spd = Math.min(100, Math.max(0.05, srcSpan / Math.max(0.05, clip.duration)));
            const tempoParts = chainAtempo(spd);
            if (tempoParts.length) audioHead += `,${tempoParts.join(',')}`;
          }
          const parts: string[] = [];
          if (clip.audioEnhance === 'denoise') {
            parts.push('highpass=f=75', 'afftdn=nf=-22');
          } else if (clip.audioEnhance === 'studio') {
            parts.push(
              'highpass=f=85',
              'afftdn=nf=-25',
              'equalizer=f=220:t=q:w=1.1:g=-2',
              'equalizer=f=3200:t=q:w=1.2:g=3',
              'acompressor=threshold=-18dB:ratio=3:attack=5:release=80'
            );
          }
          if ((clip.fadeIn ?? 0) > 0) {
            parts.push(`afade=t=in:st=0:d=${(clip.fadeIn ?? 0).toFixed(4)}:curve=${ffmpegFadeCurve(clip.fadeInCurve)}`);
          }
          if ((clip.fadeOut ?? 0) > 0) {
            const st = Math.max(0, clip.duration - (clip.fadeOut ?? 0));
            parts.push(`afade=t=out:st=${st.toFixed(4)}:d=${(clip.fadeOut ?? 0).toFixed(4)}:curve=${ffmpegFadeCurve(clip.fadeOutCurve)}`);
          }
          parts.push(`volume=${totalGain.toFixed(4)}`);
          const delayMs = Math.max(0, Math.round(clip.start * 1000));
          parts.push(`adelay=${delayMs}|${delayMs}`);
          if (duckFilter) parts.push(duckFilter);
          const sep = audioHead.endsWith(']') ? '' : ',';
          filterSteps.push(`${audioHead}${sep}${parts.join(',')}${aTag}`);
          audioLabels.push(aTag);
        }
      }
    }

    let finalAudio = '';
    if (audioLabels.length > 0) {
      const mixedTag = '[amixout]';
      filterSteps.push(
        `${audioLabels.join('')}amix=inputs=${audioLabels.length}:duration=longest:normalize=0${mixedTag}`
      );
      if (settings.loudness !== undefined) {
        filterSteps.push(`${mixedTag}loudnorm=I=${settings.loudness.toFixed(1)}:TP=-1.5:LRA=11[anorm]`);
        finalAudio = '[anorm]';
      } else {
        finalAudio = mixedTag;
      }
    } else if (isAudioOnly) {
      filterSteps.push(`anullsrc=r=48000:cl=stereo:d=${totalDuration.toFixed(4)}[asilent]`);
      finalAudio = '[asilent]';
    }

    if (filterSteps.length > 0) {
      // Windows caps the total command line at ~32k characters. Long timelines easily exceed that
      // with inline filter graphs, so the graph is written to a script file and read via
      // `-/filter_complex <file>` (FFmpeg's file-backed option syntax).
      const filterScriptPath = path.join(tmpDir, 'filter_complex.txt');
      fs.writeFileSync(filterScriptPath, filterSteps.join(';'), 'utf8');
      if (process.env.VECTRAIL_DUMP_FILTER) {
        try {
          fs.writeFileSync(process.env.VECTRAIL_DUMP_FILTER, filterSteps.join(';\n'), 'utf8');
          const argsDumpPath = `${process.env.VECTRAIL_DUMP_FILTER}.args.json`;
          fs.writeFileSync(argsDumpPath, JSON.stringify({ args, inputs }, null, 2), 'utf8');
        } catch {
          // debug dump is best-effort
        }
      }
      args.push(await getFilterComplexFileFlag(), filterScriptPath);
    }

    if (isAudioOnly) {
      args.push('-map', finalAudio, '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2', targetFile);
      return args;
    }

    const encoders = await checkHardwareEncoders();
    const vCodec = settings.codec === 'hevc' ? encoders.hevc : encoders.h264;
    const bpp = (settings.quality === 'high' ? 0.2 : 0.085) * (settings.codec === 'hevc' ? 0.62 : 1);
    const bitrate = Math.round(size.width * size.height * Math.min(project.fps, 60) * bpp);

    args.push('-map', videoLabel);
    if (finalAudio) args.push('-map', finalAudio);
    args.push('-t', totalDuration.toFixed(4), '-c:v', vCodec, '-pix_fmt', 'yuv420p', '-b:v', String(bitrate));
    if (finalAudio) {
      args.push('-c:a', 'aac', '-b:a', settings.quality === 'high' ? '256k' : '160k', '-ar', '48000');
    } else {
      args.push('-an');
    }
    args.push('-movflags', '+faststart', targetFile);
    return args;
  }

  private async buildVideoClipFilter(
    clip: Clip,
    plan: ReturnType<typeof transitionPlanForClip>,
    project: Project,
    size: { width: number; height: number },
    tmpDir: string,
    addInput: (filePath: string, extraArgs?: string[]) => number,
    filterSteps: string[],
    idxSeed: number
  ): Promise<{ label: string; xExpr: string; yExpr: string } | undefined> {
    const outTag = `[vclip${idxSeed}]`;
    const layerStart = Math.max(0, clip.start - plan.leadIn);
    const layerEnd = clipEnd(clip) + plan.tailOut;
    const layerDur = Math.max(0.02, layerEnd - layerStart);
    const leadIn = clip.start - layerStart;

    const appendFadesAndReveal = (ops: string[]) => {
      if ((clip.fadeIn ?? 0) > 0) {
        ops.push(`fade=t=in:st=${leadIn.toFixed(4)}:d=${(clip.fadeIn ?? 0).toFixed(4)}:alpha=1`);
      }
      if ((clip.fadeOut ?? 0) > 0) {
        const st = Math.max(0, leadIn + clip.duration - (clip.fadeOut ?? 0));
        ops.push(`fade=t=out:st=${st.toFixed(4)}:d=${(clip.fadeOut ?? 0).toFixed(4)}:alpha=1`);
      }
      const revealUsesFade =
        plan.reveal &&
        (plan.reveal.kind === 'dissolve' ||
          plan.reveal.kind === 'dipToBlack' ||
          plan.reveal.kind === 'zoomIn' ||
          plan.reveal.kind === 'zoomOut' ||
          plan.reveal.kind === 'whipPan');
      if (plan.reveal && revealUsesFade) {
        const st = Math.max(0, plan.reveal.start - layerStart);
        const rawDur = Math.max(0.02, plan.reveal.end - plan.reveal.start);
        const d = plan.reveal.kind === 'whipPan' ? Math.min(rawDur, 0.22) : rawDur;
        ops.push(`fade=t=in:st=${st.toFixed(4)}:d=${d.toFixed(4)}:alpha=1`);
      }
      if (plan.reveal?.kind === 'flashWhite') {
        const st = Math.max(0, plan.reveal.start - layerStart);
        const d = Math.max(0.04, (plan.reveal.end - plan.reveal.start) * 0.65);
        ops.push(`fade=t=in:st=${st.toFixed(4)}:d=${d.toFixed(4)}:color=white`);
      }
      if (plan.conceal) {
        const st = Math.max(0, plan.conceal.start - layerStart);
        const d = Math.max(0.02, plan.conceal.end - plan.conceal.start);
        ops.push(`fade=t=out:st=${st.toFixed(4)}:d=${d.toFixed(4)}:alpha=1`);
      }
    };

    const finalizeClipChain = (
      inputExpr: string,
      ops: string[],
      xExpr: string,
      yExpr: string,
      dynamicScaleOps?: string[],
      /** Pixel size of the layer when it reaches the mask step — the alpha mask must use the same size. */
      layerBox?: { w: number; h: number }
    ) => {
      let currentInput = inputExpr;
      let localOps = ops;
      const cornerRad = clip.transform?.cornerRadius ?? 0;
      const hasShapeMask = cornerRad > 0.001 || Boolean(clip.mask);
      const borderRaw = Math.max(0, clip.mask?.borderWidth ?? clip.transform?.borderWidth ?? 0);
      const borderPx = borderRaw > 0 ? Math.max(1, (borderRaw / 1080) * Math.min(size.width, size.height)) : 0;
      const borderColorHex = clip.mask?.borderColor ?? clip.transform?.borderColor ?? '#FFFFFF';
      const needsClipMask = hasShapeMask || borderPx > 0;
      if (
        clip.kind !== 'solid' &&
        clip.kind !== 'text' &&
        needsClipMask &&
        plan.reveal?.kind !== 'zoomIn' &&
        plan.reveal?.kind !== 'zoomOut' &&
        clip.assetID
      ) {
        const clipAsset = project.assets.find((a) => a.id === clip.assetID);
        if (clipAsset) {
          const baseScaled = buildScaledOffset(clip, size);
          const exactBox = resolveLayerBox({
            assetWidth: clipAsset.width,
            assetHeight: clipAsset.height,
            canvasWidth: size.width,
            canvasHeight: size.height,
            scaledWidth: baseScaled.scaledW,
            scaledHeight: baseScaled.scaledH,
            hasDynamicScale: false,
            transform: clip.transform,
          });
          const preMaskTag = `[vmpre${idxSeed}]`;
          // The alpha mask / border overlay must match the pixel size of the layer that reaches
          // this stage. `layerBox` is the size the layer actually has after the constant-size
          // zoom chain, so it wins over the legacy `exactBox` estimate.
          const maskW = layerBox?.w ?? exactBox.w;
          const maskH = layerBox?.h ?? exactBox.h;
          // Apply alpha mask right after chroma/luma/LUT RGBA conversion (before skew/rotation/opacity/fades)
          const rotIdx = localOps.findIndex(
            (o) =>
              o.startsWith('chromakey=') ||
              o.startsWith('lumakey=') ||
              o.startsWith('pad=') ||
              o.startsWith('perspective=') ||
              o.startsWith('rotate=') ||
              o.startsWith('colorchannelmixer=') ||
              o.startsWith('geq=')
          );
          const headOps = rotIdx >= 0 ? localOps.slice(0, rotIdx) : localOps;
          const tailOps = rotIdx >= 0 ? localOps.slice(rotIdx) : [];
          filterSteps.push(`${currentInput}${headOps.join(',')}${preMaskTag}`);
          currentInput = preMaskTag;
          if (hasShapeMask) {
            const maskPath = writeClipMaskPgm(tmpDir, idxSeed, maskW, maskH, cornerRad, clip.mask);
            const maskIdx = addInput(maskPath, ['-loop', '1', '-framerate', String(Math.max(1, project.fps)), '-t', layerDur.toFixed(4)]);
            const maskedTag = `[vmmask${idxSeed}]`;
            filterSteps.push(`${currentInput}[${maskIdx}:v]alphamerge=shortest=1${maskedTag}`);
            currentInput = maskedTag;
          }
          if (borderPx > 0) {
            const borderPath = writeClipBorderPng(tmpDir, idxSeed, maskW, maskH, cornerRad, clip.mask, borderPx, borderColorHex);
            const borderIdx = addInput(borderPath, ['-loop', '1', '-framerate', String(Math.max(1, project.fps)), '-t', layerDur.toFixed(4)]);
            const borderedTag = `[vmbord${idxSeed}]`;
            filterSteps.push(`${currentInput}[${borderIdx}:v]overlay=0:0:eof_action=repeat:format=rgb${borderedTag}`);
            currentInput = borderedTag;
          }
          localOps = tailOps;
        }
      }
      let finalXExpr = xExpr;
      let finalYExpr = yExpr;
      if (plan.reveal && (plan.reveal.kind === 'slideLeft' || plan.reveal.kind === 'slideUp' || plan.reveal.kind === 'whipPan')) {
        const rStart = plan.reveal.start;
        const rDur = Math.max(0.02, plan.reveal.end - plan.reveal.start);
        const raw = `min(1,max(0,(t-${rStart.toFixed(4)})/${rDur.toFixed(4)}))`;
        const smooth = `(${raw}*${raw}*(3-2*${raw}))`;
        if (plan.reveal.kind === 'whipPan') {
          const whipEase = `(1-pow(1-${raw},3))`;
          finalXExpr = `(${xExpr})+if(lt(t,${plan.reveal.end.toFixed(4)}),${size.width}*(1-${whipEase}),0)`;
        } else if (plan.reveal.kind === 'slideLeft') {
          finalXExpr = `(${xExpr})+if(lt(t,${plan.reveal.end.toFixed(4)}),${size.width}*(1-${smooth}),0)`;
        } else {
          finalYExpr = `(${yExpr})+if(lt(t,${plan.reveal.end.toFixed(4)}),${size.height}*(1-${smooth}),0)`;
        }
      }
      appendFadesAndReveal(localOps);
      const dynamicScaleSuffix = dynamicScaleOps?.length ? `,${dynamicScaleOps.join(',')}` : '';
      if (plan.reveal && (plan.reveal.kind === 'wipe' || plan.reveal.kind === 'circleIris')) {
        const rStart = Math.max(0, plan.reveal.start - layerStart);
        const rEnd = Math.min(layerDur, Math.max(rStart + 0.02, plan.reveal.end - layerStart));
        const rDur = Math.max(0.02, rEnd - rStart);
        const preTag = `[vwpre${idxSeed}]`;
        const progressExpr = `(3*pow(min(1,(T-${rStart.toFixed(4)})/${rDur.toFixed(4)}),2)-2*pow(min(1,(T-${rStart.toFixed(4)})/${rDur.toFixed(4)}),3))`;
        const alphaCond =
          plan.reveal.kind === 'circleIris'
            ? `lte(hypot(X-W/2,Y-H/2),hypot(W/2,H/2)*${progressExpr})`
            : `lte(X,W*${progressExpr})`;
        const wipeExpr = `if(lt(T,${rStart.toFixed(4)}),0,if(${alphaCond},alpha(X,Y),0))`;
        if (layerDur > rEnd + 0.04) {
          const splitA = `[vwsa${idxSeed}]`;
          const splitB = `[vwsb${idxSeed}]`;
          const postTag = `[vwpost${idxSeed}]`;
          filterSteps.push(`${currentInput}${localOps.join(',')},split=2${splitA}${splitB}`);
          filterSteps.push(
            `${splitA}trim=start=0:end=${rEnd.toFixed(4)},setpts=PTS-STARTPTS,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${wipeExpr}'${preTag}`
          );
          filterSteps.push(`${splitB}trim=start=${rEnd.toFixed(4)},setpts=PTS-STARTPTS${postTag}`);
          filterSteps.push(`${preTag}${postTag}concat=n=2:v=1:a=0${dynamicScaleSuffix},setpts=PTS+${layerStart.toFixed(4)}/TB${outTag}`);
        } else {
          filterSteps.push(
            `${currentInput}${localOps.join(',')},geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${wipeExpr}'${dynamicScaleSuffix},setpts=PTS+${layerStart.toFixed(4)}/TB${outTag}`
          );
        }
        return { label: outTag, xExpr: finalXExpr, yExpr: finalYExpr };
      }
      if (dynamicScaleOps?.length) localOps.push(...dynamicScaleOps);
      localOps.push(`setpts=PTS+${layerStart.toFixed(4)}/TB`);
      filterSteps.push(`${currentInput}${localOps.join(',')}${outTag}`);
      return { label: outTag, xExpr: finalXExpr, yExpr: finalYExpr };
    };

    if (clip.kind === 'solid') {
      const hex = rgbaToHex(clip.color).replace('#', '0x');
      const box = nativeSolidBox(clip, size.width, size.height, layerStart - clip.start);
      const ops = [
        `color=c=${hex}:s=${box.w}x${box.h}:r=${project.fps}:d=${layerDur.toFixed(4)}`,
        'format=rgba',
      ];
      const round = nativeSolidRounding(clip);
      if (round) ops.push(round);
      if (box.opacity < 1) ops.push(`colorchannelmixer=aa=${box.opacity.toFixed(5)}`);
      const localT = `(t-${clip.start.toFixed(4)})`;
      const x = buildKeyframeTimeExpr(clip.transform?.keyframes, k => k.x, clip.transform?.x ?? 0, localT);
      const y = buildKeyframeTimeExpr(clip.transform?.keyframes, k => k.y, clip.transform?.y ?? 0, localT);
      return finalizeClipChain('', ops,
        x.animated ? `(main_w-overlay_w)/2+${x.expr}*main_w` : String(box.x),
        y.animated ? `(main_h-overlay_h)/2+${y.expr}*main_h` : String(box.y));
    }

    if (clip.kind === 'text') {
      const hasRot = Math.abs(clip.text?.rotation ?? 0) > 0.05;
      const pillPath =
        clip.text?.entrance !== 'typewriter'
          ? writeTextPillPng(tmpDir, idxSeed, clip.text, size, hasRot)
          : undefined;
      const tp = buildTextClipFilterParts(clip.text, size, leadIn, undefined, Boolean(pillPath));
      let textInExpr = '';
      const ops: string[] = [];
      if (pillPath) {
        const pIdx = addInput(pillPath, ['-loop', '1', '-framerate', String(Math.max(1, project.fps)), '-t', layerDur.toFixed(4)]);
        textInExpr = `[${pIdx}:v]`;
        ops.push('setpts=PTS-STARTPTS', 'format=rgba', ...tp.ops);
      } else {
        ops.push(
          `color=c=black@0.0:s=${size.width}x${size.height}:r=${project.fps}:d=${layerDur.toFixed(4)}`,
          'format=rgba',
          ...tp.ops
        );
      }
      let textX = tp.xExpr;
      let textY = tp.yExpr;
      let textScaleOp: string | undefined;
      const ent = clip.text?.entrance;
      const dur = 0.28;
      const st = leadIn.toFixed(4);
      const endT = (leadIn + dur).toFixed(4);
      const p = `min(1,max(0,(t-${st})/${dur}))`;
      const sm = `(${p}*${p}*(3-2*${p}))`;
      if (ent === 'slideLeft') {
        textX = `(${tp.xExpr})+if(lt(t,${endT}),${Math.round(size.width * 0.08)}*(1-${sm}),0)`;
      } else if (ent === 'slideRight') {
        textX = `(${tp.xExpr})-if(lt(t,${endT}),${Math.round(size.width * 0.08)}*(1-${sm}),0)`;
      } else if (ent === 'slideUp') {
        textY = `(${tp.yExpr})+if(lt(t,${endT}),${Math.round(size.height * 0.04)}*(1-${sm}),0)`;
      } else if (ent === 'glitch') {
        const jit = Math.max(2, Math.round((12 * size.width) / 1920));
        textX = `(${tp.xExpr})+if(lt(t,${endT}),round(sin((t-${st})*110)*(1-${p})*${jit}),0)`;
      } else if (ent === 'flipX') {
        const sc = `max(0.05,if(lt(t,${endT}),sin(${sm}*PI/2),1))`;
        textScaleOp = `scale=w='max(2,trunc(iw*${sc}/2)*2)':h=ih:eval=frame:flags=lanczos`;
        const oxFrac = (clip.text?.x ?? 0.5).toFixed(4);
        textX = `(${tp.xExpr})+${oxFrac}*(${size.width}-w)`;
      }
      if (ent && ent !== 'none' && ent !== 'typewriter' && ent !== 'glitch' && (clip.fadeIn ?? 0) <= 0.01) {
        ops.push(`fade=t=in:st=${st}:d=0.24:alpha=1`);
      }
      return finalizeClipChain(textInExpr, ops, textX, textY, textScaleOp ? [textScaleOp] : undefined);
    }

    const asset = project.assets.find((a) => a.id === clip.assetID);
    if (!asset || !fs.existsSync(asset.path)) return undefined;

    // Transparent Code Motion scenes ship a straight-alpha RGB companion plus an alpha matte.
    // Rebuilding straight alpha with `alphamerge` avoids the VP9 premultiplied-alpha double multiply.
    const extra =
      clip.kind === 'image'
        ? ['-loop', '1', '-t', layerDur.toFixed(4)]
        : clip.kind === 'video' && asset.path.toLowerCase().endsWith('.webm')
        ? ['-c:v', 'libvpx-vp9']
        : [];
    const inIdx = addInput(asset.path, extra);
    const sourceExpr = `[${inIdx}:v]`;
    const s0 = clip.sourceStart ?? 0;
    const ops: string[] = [];

    if (clip.kind === 'video') {
      if (clip.freeze) {
        ops.push(
          `trim=start=${s0.toFixed(4)}:frames=1`,
          'setpts=PTS-STARTPTS',
          `tpad=stop_mode=clone:stop_duration=${layerDur.toFixed(4)}`
        );
      } else {
        const srcAtLayerStart = Math.max(0, clipSourceTimeAt(clip, layerStart));
        const srcAtLayerEnd = Math.min(asset.duration, clipSourceTimeAt(clip, layerEnd));
        const srcSpan = Math.max(0.02, srcAtLayerEnd - srcAtLayerStart);
        const trimStart = clip.reversed ? Math.max(0, asset.duration - (srcAtLayerStart + srcSpan)) : srcAtLayerStart;
        ops.push(`trim=start=${trimStart.toFixed(4)}:duration=${srcSpan.toFixed(4)}`, 'setpts=PTS-STARTPTS');
        if (clip.reversed) ops.push('reverse');
        if (clip.ramp && clipPlaysSource(clip)) {
          ops.push(buildPiecewiseRampSetpts(clip, srcAtLayerStart, srcSpan));
        } else {
          const avgSpd = Math.min(100, Math.max(0.05, srcSpan / Math.max(0.05, layerDur)));
          if (Math.abs(avgSpd - 1) > 1e-3) ops.push(`setpts=PTS/${avgSpd.toFixed(4)}`);
        }
      }
    }

    const lut = buildGradeLutFilter(clip, tmpDir, idxSeed);
    const tf = clip.transform;
    const hasKfs = Boolean(tf?.keyframes?.length);
    const baseTr = transformAt(tf, 0);
    const cropOp = buildNormalizedCropFilter(tf);
    const stabOp = clip.kind === 'video' ? buildStabilizeFilter(clip.stabilize) : undefined;
    const keyOp = buildChromaKeyFilter(clip.chromaKey);
    const lumaOp = buildLumaKeyFilter(clip.lumaKey);
    const fxOps = buildClipEffectsOps(clip.effects);
    const hasBorder = (clip.mask?.borderWidth ?? tf?.borderWidth ?? 0) > 0;
    const hasDeformBase =
      Math.abs(baseTr.scaleX - 1) > 0.01 ||
      Math.abs(baseTr.scaleY - 1) > 0.01 ||
      Math.abs(baseTr.skewX) > 0.05 ||
      Math.abs(baseTr.skewY) > 0.05;

    if (
      !hasKfs &&
      !cropOp &&
      !keyOp &&
      !lumaOp &&
      !clip.mask &&
      !hasBorder &&
      fxOps.length === 0 &&
      !hasDeformBase &&
      !stabOp &&
      !(tf?.cornerRadius && tf.cornerRadius > 0.001) &&
      tf?.zoom &&
      tf.scale >= 1.0 &&
      Math.abs(baseTr.rotation) < 0.05 &&
      baseTr.opacity >= 0.999
    ) {
      const fmtOp = alphaSafeFormatOp(asset);
      ops.push(
        fmtOp,
        `scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease:flags=lanczos+accurate_rnd`,
        `pad=${size.width}:${size.height}:(ow-iw)/2:(oh-ih)/2:color=black@0`,
        buildFfmpegZoomExpr(clip, size, project.fps, leadIn)
      );
      if (lut) ops.push(lut);
      ops.push(fmtOp);
      return finalizeClipChain(sourceExpr, ops, '0', '0');
    }

    const layerLocalT = `(t-${leadIn.toFixed(4)})`;
    const layerLocalTGeQ = `(T-${leadIn.toFixed(4)})`;
    const timelineClipLocalT = `(t-${clip.start.toFixed(4)})`;
    const scaleKf = buildKeyframeTimeExpr(tf?.keyframes, (k) => k.scale, tf?.scale ?? 1, layerLocalT);
    const scaleXKf = buildKeyframeTimeExpr(tf?.keyframes, (k) => k.scaleX, tf?.scaleX ?? 1, layerLocalT);
    const scaleYKf = buildKeyframeTimeExpr(tf?.keyframes, (k) => k.scaleY, tf?.scaleY ?? 1, layerLocalT);
    const xKf = buildKeyframeTimeExpr(tf?.keyframes, (k) => k.x, tf?.x ?? 0, timelineClipLocalT);
    const yKf = buildKeyframeTimeExpr(tf?.keyframes, (k) => k.y, tf?.y ?? 0, timelineClipLocalT);
    const rotKf = buildKeyframeTimeExpr(tf?.keyframes, (k) => k.rotation, tf?.rotation ?? 0, layerLocalT);
    const skewXKf = buildKeyframeTimeExpr(tf?.keyframes, (k) => k.skewX, tf?.skewX ?? 0, layerLocalT);
    const skewYKf = buildKeyframeTimeExpr(tf?.keyframes, (k) => k.skewY, tf?.skewY ?? 0, layerLocalT);
    const skewXGeQ = buildKeyframeTimeExpr(tf?.keyframes, (k) => k.skewX, tf?.skewX ?? 0, layerLocalTGeQ);
    const skewYGeQ = buildKeyframeTimeExpr(tf?.keyframes, (k) => k.skewY, tf?.skewY ?? 0, layerLocalTGeQ);
    const opKf = buildKeyframeTimeExpr(tf?.keyframes, (k) => k.opacity, tf?.opacity ?? 1, layerLocalTGeQ);

    const { scaledW, scaledH, xExpr, yExpr } = buildScaledOffset(clip, size);
    if (stabOp) ops.push(stabOp);
    if (cropOp) ops.push(cropOp);
    const hasClipMask = (tf?.cornerRadius ?? 0) > 0.001 || Boolean(clip.mask) || hasBorder;
    const hasAnyDynamicScale = scaleKf.animated || scaleXKf.animated || scaleYKf.animated;
    const hasStaticMaskedStretch =
      !hasAnyDynamicScale &&
      hasClipMask &&
      (Math.abs(baseTr.scaleX - 1) > 0.01 || Math.abs(baseTr.scaleY - 1) > 0.01);
    const baseBox = resolveLayerBox({
      assetWidth: asset.width,
      assetHeight: asset.height,
      canvasWidth: size.width,
      canvasHeight: size.height,
      scaledWidth: scaledW,
      scaledHeight: scaledH,
      hasDynamicScale: hasAnyDynamicScale,
      transform: tf,
    });
    // Pixel size the layer actually has when it reaches the alpha-mask stage. Filled in by the
    // scale branch below; the mask and the sticker border are rasterised at exactly this size.
    let layerBox: { w: number; h: number } = baseBox;
    // Animated zoom is expressed as a constant-size crop (see buildConstantZoomOps) so that masks
    // and overlays always receive frames with identical dimensions.
    let dynamicScaleOps: string[] | undefined;
    if (hasAnyDynamicScale || hasStaticMaskedStretch) {
      const kfScales = (tf?.keyframes ?? [])
        .map((k) => k.scale)
        .filter((v): v is number => typeof v === 'number');
      const kfScaleY = (tf?.keyframes ?? [])
        .map((k) => k.scaleY)
        .filter((v): v is number => typeof v === 'number');
      const zoomMin = Math.min(baseTr.scale, ...kfScales, 1);
      const zoomMax = Math.max(baseTr.scale, ...kfScales, 1);
      const zoomYMin = Math.min(baseTr.scaleY, ...kfScaleY, 1);
      const zoomYMax = Math.max(baseTr.scaleY, ...kfScaleY, 1);
      dynamicScaleOps = buildConstantZoomOps({
        baseW: baseBox.w,
        baseH: baseBox.h,
        zoomExpr: scaleKf.expr,
        zoomMin,
        zoomMax,
        zoomYExpr: scaleYKf.animated ? scaleYKf.expr : undefined,
        zoomYMin: scaleYKf.animated ? zoomYMin : undefined,
        zoomYMax: scaleYKf.animated ? zoomYMax : undefined,
        fps: project.fps,
      });
    } else if (plan.reveal?.kind === 'zoomIn' || plan.reveal?.kind === 'zoomOut') {
      const rStart = Math.max(0, plan.reveal.start - layerStart);
      const rDur = Math.max(0.02, plan.reveal.end - plan.reveal.start);
      const raw = `min(1,max(0,(t-${rStart.toFixed(4)})/${rDur.toFixed(4)}))`;
      const smooth = `(${raw}*${raw}*(3-2*${raw}))`;
      const zoomFactor =
        plan.reveal.kind === 'zoomOut' ? `(1.24-0.24*${smooth})` : `(0.78+0.22*${smooth})`;
      dynamicScaleOps = buildConstantZoomOps({
        baseW: baseBox.w,
        baseH: baseBox.h,
        zoomExpr: zoomFactor,
        zoomMin: plan.reveal.kind === 'zoomOut' ? 1 : 0.78,
        zoomMax: plan.reveal.kind === 'zoomOut' ? 1.24 : 1,
        fps: project.fps,
      });
    }

    if (hasAnyDynamicScale) {
      layerBox = baseBox;
      ops.push(`scale=${layerBox.w}:${layerBox.h}:flags=lanczos+accurate_rnd`);
    } else if (plan.reveal?.kind === 'zoomIn' || plan.reveal?.kind === 'zoomOut') {
      // `force_original_aspect_ratio=decrease` renders at the *fitted* size, which is baseBox.
      layerBox = baseBox;
      ops.push(`scale=${scaledW}:${scaledH}:force_original_aspect_ratio=decrease:flags=lanczos+accurate_rnd`);
    } else if (hasClipMask || Math.abs(baseTr.scaleX - 1) > 0.01 || Math.abs(baseTr.scaleY - 1) > 0.01) {
      const stretchW = Math.max(2, Math.round((baseBox.w * (hasClipMask ? 1 : baseTr.scaleX)) / 2) * 2);
      const stretchH = Math.max(2, Math.round((baseBox.h * (hasClipMask ? 1 : baseTr.scaleY)) / 2) * 2);
      // This branch scales to an exact pixel size (no aspect preservation), so the layer is
      // literally stretchW x stretchH — the mask must be rasterised at that size.
      layerBox = { w: stretchW, h: stretchH };
      ops.push(`scale=${layerBox.w}:${layerBox.h}:flags=lanczos+accurate_rnd`);
    } else {
      layerBox = baseBox;
      ops.push(`scale=${scaledW}:${scaledH}:force_original_aspect_ratio=decrease:flags=lanczos+accurate_rnd`);
    }
    // The zoom is applied before the mask so rounded corners and borders stay crisp.
    if (dynamicScaleOps) ops.push(...dynamicScaleOps);
    // Keep frame dimensions constant through lut3d, keying, rotate, geq, and fades; FFmpeg 9.1+
    // rejects per-frame dimension changes in downstream filters before overlay.
    if (lut) ops.push(lut);
    ops.push(alphaSafeFormatOp(asset));
    ops.push(...fxOps);
    if (keyOp) ops.push(keyOp);
    if (lumaOp) ops.push(lumaOp);
    const maxAbsSkewX = Math.max(
      Math.abs(tf?.skewX ?? 0),
      ...(tf?.keyframes?.map((k) => Math.abs(k.skewX ?? 0)) ?? [0])
    );
    const maxAbsSkewY = Math.max(
      Math.abs(tf?.skewY ?? 0),
      ...(tf?.keyframes?.map((k) => Math.abs(k.skewY ?? 0)) ?? [0])
    );
    if (maxAbsSkewX > 0.05 || maxAbsSkewY > 0.05) {
      const skewAnimated = skewXKf.animated || skewYKf.animated;
      ops.push(
        ...buildPerspectiveSkewOps(
          baseBox.w,
          baseBox.h,
          skewAnimated ? skewXGeQ.expr : skewXKf.expr,
          skewAnimated ? skewYGeQ.expr : skewYKf.expr,
          maxAbsSkewX,
          maxAbsSkewY,
          skewAnimated
        )
      );
    }
    if (rotKf.animated) {
      const radExpr = `((${rotKf.expr})*PI/180)`;
      ops.push(`rotate='${radExpr}':ow='hypot(iw,ih)':oh='hypot(iw,ih)':c=black@0`);
    } else if (Math.abs(baseTr.rotation) > 0.05) {
      const rad = ((baseTr.rotation * Math.PI) / 180).toFixed(6);
      ops.push(`rotate=${rad}:ow='rotw(${rad})':oh='roth(${rad})':c=black@0`);
    }

    if (opKf.animated) {
      const opExpr = `min(1,max(0,${opKf.expr}))`;
      ops.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(${opExpr})'`);
    } else if (baseTr.opacity < 0.999) {
      ops.push(`colorchannelmixer=aa=${Math.max(0, baseTr.opacity).toFixed(4)}`);
    }

    const overlayX = xKf.animated
      ? `(W-w)/2+(${xKf.expr})*${size.width}`
      : xExpr;
    const overlayY = yKf.animated
      ? `(H-h)/2+(${yKf.expr})*${size.height}`
      : yExpr;
    return finalizeClipChain(sourceExpr, ops, overlayX, overlayY, undefined, layerBox);
  }
}
