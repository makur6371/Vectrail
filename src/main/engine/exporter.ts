import { spawn, ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Clip, ExportJobInfo, ExportSettings, LumaKeyConfig, MaskConfig, Project, TextStyle, Transcript } from '../../shared/types';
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
import { checkHardwareEncoders, FFMPEG_BIN, pushFilterComplexArg, runFfmpegBuffer } from './ffmpeg';

function formatFfmpegFailure(stderr: string, code: number | null): string {
  const lines = stderr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const diagLines = lines.filter(
    (l) =>
      /error|invalid|failed|no such|unable|cannot|changed without/i.test(l) &&
      !/^conversion failed!?$/i.test(l)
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
          mSdf = (Math.hypot(rx / mhw, ry / mhh) - 1) * mMinHalf;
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
  centerCanvas = false
): string {
  const txt = tStyle?.string ?? 'Text';
  const hex = rgbaToHex(tStyle?.color).replace('#', '0x');
  const fontSize = Math.round(((tStyle?.size ?? 110) / 1080) * size.height);
  const tx = centerCanvas ? Math.round(size.width * 0.5) : Math.round((tStyle?.x ?? 0.5) * size.width);
  const ty = centerCanvas ? Math.round(size.height * 0.5) : Math.round((tStyle?.y ?? 0.5) * size.height);
  const fontOpt = resolveDrawtextFontOption(txt, tStyle?.fontName, tStyle?.bold);
  const parts = [
    `drawtext=text='${escapeDrawtext(txt)}'${fontOpt}`,
    `fontsize=${fontSize}`,
    `fontcolor=${hex}`,
    `x=${tx}-text_w/2`,
    `y=${ty}-text_h/2`,
  ];
  const strokePx = Math.round(((tStyle?.strokeWidth ?? 0) / 1080) * size.height);
  if (strokePx > 0) {
    const strokeHex = rgbaToHex(tStyle?.strokeColor ?? { r: 0, g: 0, b: 0, a: 1 }).replace('#', '0x');
    parts.push(`borderw=${strokePx}`, `bordercolor=${strokeHex}`);
  }
  if (tStyle?.bgColor && (tStyle.bgColor.a ?? 1) > 0) {
    const bgHex = rgbaToHex(tStyle.bgColor).replace('#', '0x');
    const bgAlpha = Math.min(1, Math.max(0, tStyle.bgColor.a ?? 0.75)).toFixed(2);
    const padPx = Math.max(2, Math.round(((tStyle.bgPadding ?? 16) / 1080) * size.height));
    parts.push('box=1', `boxcolor=${bgHex}@${bgAlpha}`, `boxborderw=${padPx}`);
  }
  return parts.join(':');
}

function buildTextClipFilterParts(
  tStyle: TextStyle | undefined,
  size: { width: number; height: number }
): { ops: string[]; xExpr: string; yExpr: string } {
  const rotDeg = tStyle?.rotation ?? 0;
  const hasRot = Math.abs(rotDeg) > 0.05;
  const ops = [buildTextDrawtextFilter(tStyle, size, hasRot)];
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
        filterSteps.push(`color=c=${hex}:s=${w}x${h}:r=${fps}:d=0.2,setpts=PTS-STARTPTS,format=rgba${tag}`);
        filterSteps.push(`${currentV}${tag}overlay=0:0:eof_action=repeat${nextTag}`);
        currentV = nextTag;
      } else if (clip.kind === 'text') {
        const tp = buildTextClipFilterParts(clip.text, size);
        filterSteps.push(
          `color=c=black@0.0:s=${w}x${h}:r=${fps}:d=0.2,setpts=PTS-STARTPTS,format=rgba,${tp.ops.join(',')}${tag}`
        );
        filterSteps.push(`${currentV}${tag}overlay=x='${tp.xExpr}':y='${tp.yExpr}':eof_action=repeat${nextTag}`);
        currentV = nextTag;
      } else if (clip.assetID) {
        const asset = project.assets.find((a) => a.id === clip.assetID);
        if (!asset || !fs.existsSync(asset.path)) continue;
        const inIdx = inputs.length;
        inputs.push(asset.path);
        const isWebm = asset.path.toLowerCase().endsWith('.webm');
        if (clip.kind === 'video') {
          const rawSrc = clipSourceTimeAt(clip, time);
          const srcTime = Math.max(0, Math.min(asset.duration - 0.02, clip.reversed ? asset.duration - rawSrc : rawSrc));
          if (isWebm) args.push('-c:v', 'libvpx-vp9');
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
        const hasStretch = Math.abs(trAtTime.scaleX - 1) > 0.01 || Math.abs(trAtTime.scaleY - 1) > 0.01;
        const hasSkew = Math.abs(trAtTime.skewX) > 0.05 || Math.abs(trAtTime.skewY) > 0.05;
        const fitted = computeFittedDimensions(asset.width, asset.height, scaledW, scaledH, clip.transform);
        const exactBox = hasMask || hasStretch || hasSkew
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
        ops.push('format=rgba');
        const keyOp = buildChromaKeyFilter(clip.chromaKey);
        const lumaOp = buildLumaKeyFilter(clip.lumaKey);
        const skewOps = exactBox && hasSkew
          ? buildPerspectiveSkewOps(exactBox.w, exactBox.h, String(trAtTime.skewX), String(trAtTime.skewY), Math.abs(trAtTime.skewX), Math.abs(trAtTime.skewY), false)
          : [];
        if (hasMask && exactBox) {
          const maskPath = writeClipMaskPgm(tmpDir, layer, exactBox.w, exactBox.h, cornerRadius, clip.mask);
          const maskIdx = inputs.length;
          inputs.push(maskPath);
          args.push('-i', maskPath);
          const preTag = `[fpre${layer}]`;
          filterSteps.push(`[${inIdx}:v]${ops.join(',')}${preTag}`);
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
          filterSteps.push(
            `${preTag}[${maskIdx}:v]alphamerge=shortest=1${postMaskOps.length ? `,${postMaskOps.join(',')}` : ''}${tag}`
          );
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
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%');
}

const WIN_FONT_MAP: Record<string, string[]> = {
  'microsoft yahei': ['msyhbd.ttc', 'msyh.ttc'],
  simhei: ['simhei.ttf'],
  'segoe ui': ['segoeuib.ttf', 'segoeui.ttf'],
  arial: ['arialbd.ttf', 'arial.ttf'],
  georgia: ['georgiab.ttf', 'georgia.ttf'],
  consolas: ['consolab.ttf', 'consola.ttf'],
  impact: ['impact.ttf'],
  'times new roman': ['timesbd.ttf', 'times.ttf'],
};

function resolveDrawtextFontOption(text: string, fontName?: string, bold = false): string {
  const hasNonAscii = /[^\x00-\x7F]/.test(text);
  const winPreferred: string[] = [];
  if (process.platform === 'win32' && fontName) {
    const mapped = WIN_FONT_MAP[fontName.trim().toLowerCase()];
    if (mapped) {
      const ordered = bold ? mapped : [...mapped].reverse();
      ordered.forEach((f) => winPreferred.push(path.join('C:\\Windows\\Fonts', f)));
    }
  }
  const candidates =
    process.platform === 'win32'
      ? hasNonAscii
        ? [
            ...winPreferred,
            'C:\\Windows\\Fonts\\msyh.ttc',
            'C:\\Windows\\Fonts\\simhei.ttf',
            'C:\\Windows\\Fonts\\segoeui.ttf',
            'C:\\Windows\\Fonts\\arial.ttf',
          ]
        : [
            ...winPreferred,
            'C:\\Windows\\Fonts\\segoeui.ttf',
            'C:\\Windows\\Fonts\\arial.ttf',
            'C:\\Windows\\Fonts\\msyh.ttc',
          ]
      : ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/System/Library/Fonts/Helvetica.ttc'];

  for (const fontPath of candidates) {
    if (fs.existsSync(fontPath)) {
      const escaped = fontPath.replace(/\\/g, '/').replace(':', '\\:');
      return `:fontfile='${escaped}'`;
    }
  }
  return '';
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

  async startExport(
    rawProject: Project,
    settings: ExportSettings,
    targetFile: string,
    transcripts: Record<string, Transcript> = {},
    waveforms: Record<string, WaveformEnvelopeInput> = {}
  ): Promise<ExportJobInfo> {
    const project =
      settings.rangeOnly && rawProject.playRange
        ? projectCroppedToRange(rawProject, rawProject.playRange.in, rawProject.playRange.out)
        : rawProject;

    const totalDuration = Math.max(0.1, projectDuration(project));
    const size = computeExportRenderSize(project, settings.shape, settings.height);
    const id = newId();
    const info: ExportJobInfo = {
      id,
      file: targetFile,
      status: 'running',
      progress: 0,
      sizeLabel: settings.format === 'audio' ? 'audio' : `${size.width}x${size.height}`,
    };
    const entry: { info: ExportJobInfo; proc?: ChildProcess; cancelled?: boolean } = { info };
    this.jobs.set(id, entry);
    this.emit();

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-export-'));
    try {
      const args = await this.buildFfmpegArgs(
        project,
        settings,
        size,
        totalDuration,
        targetFile,
        tmpDir,
        transcripts,
        waveforms
      );
      await new Promise<void>((resolve, reject) => {
        const proc = spawn(FFMPEG_BIN, args, { windowsHide: true });
        entry.proc = proc;
        let stderr = '';
        proc.stderr.on('data', (chunk: Buffer) => {
          const text = chunk.toString('utf8');
          stderr += text;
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
            try {
              if (fs.existsSync(targetFile)) fs.unlinkSync(targetFile);
            } catch {
              // ignore
            }
            resolve();
            return;
          }
          if (code === 0) {
            info.progress = 1;
            info.status = 'done';
            this.emit();
            resolve();
          } else {
            reject(new Error(formatFfmpegFailure(stderr, code)));
          }
        });
      });
    } catch (err) {
      if (!entry.cancelled) {
        info.status = 'failed';
        info.error = err instanceof Error ? err.message : String(err);
        this.emit();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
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
      await pushFilterComplexArg(args, filterSteps.join(';'), tmpDir);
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
        plan.reveal && (plan.reveal.kind === 'dissolve' || plan.reveal.kind === 'dipToBlack' || plan.reveal.kind === 'zoomIn');
      if (plan.reveal && revealUsesFade) {
        const st = Math.max(0, plan.reveal.start - layerStart);
        const d = Math.max(0.02, plan.reveal.end - plan.reveal.start);
        ops.push(`fade=t=in:st=${st.toFixed(4)}:d=${d.toFixed(4)}:alpha=1`);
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
      dynamicScaleOp?: string
    ) => {
      let currentInput = inputExpr;
      let localOps = ops;
      const needsClipMask = (clip.transform?.cornerRadius ?? 0) > 0.001 || Boolean(clip.mask);
      if (
        clip.kind !== 'solid' &&
        clip.kind !== 'text' &&
        needsClipMask &&
        plan.reveal?.kind !== 'zoomIn' &&
        clip.assetID
      ) {
        const clipAsset = project.assets.find((a) => a.id === clip.assetID);
        if (clipAsset) {
          const baseScaled = buildScaledOffset(clip, size);
          const hasAnimScale = Boolean(clip.transform?.keyframes?.some((k) => k.scale !== undefined || k.scaleX !== undefined || k.scaleY !== undefined));
          const exactBox = computeFittedDimensions(
            clipAsset.width,
            clipAsset.height,
            hasAnimScale ? size.width : baseScaled.scaledW,
            hasAnimScale ? size.height : baseScaled.scaledH,
            clip.transform
          );
          const maskPath = writeClipMaskPgm(tmpDir, idxSeed, exactBox.w, exactBox.h, clip.transform?.cornerRadius ?? 0, clip.mask);
          const maskIdx = addInput(maskPath, ['-loop', '1', '-framerate', String(Math.max(1, project.fps)), '-t', layerDur.toFixed(4)]);
          const preMaskTag = `[vmpre${idxSeed}]`;
          const maskedTag = `[vmmask${idxSeed}]`;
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
          filterSteps.push(`${preMaskTag}[${maskIdx}:v]alphamerge=shortest=1${maskedTag}`);
          currentInput = maskedTag;
          localOps = tailOps;
        }
      }
      let finalXExpr = xExpr;
      let finalYExpr = yExpr;
      if (plan.reveal && (plan.reveal.kind === 'slideLeft' || plan.reveal.kind === 'slideUp')) {
        const rStart = plan.reveal.start;
        const rDur = Math.max(0.02, plan.reveal.end - plan.reveal.start);
        const raw = `min(1,max(0,(t-${rStart.toFixed(4)})/${rDur.toFixed(4)}))`;
        const smooth = `(${raw}*${raw}*(3-2*${raw}))`;
        if (plan.reveal.kind === 'slideLeft') {
          finalXExpr = `(${xExpr})+if(lt(t,${plan.reveal.end.toFixed(4)}),${size.width}*(1-${smooth}),0)`;
        } else {
          finalYExpr = `(${yExpr})+if(lt(t,${plan.reveal.end.toFixed(4)}),${size.height}*(1-${smooth}),0)`;
        }
      }
      appendFadesAndReveal(localOps);
      const dynamicScaleSuffix = dynamicScaleOp ? `,${dynamicScaleOp}` : '';
      if (plan.reveal && plan.reveal.kind === 'wipe') {
        const rStart = Math.max(0, plan.reveal.start - layerStart);
        const rEnd = Math.min(layerDur, Math.max(rStart + 0.02, plan.reveal.end - layerStart));
        const rDur = Math.max(0.02, rEnd - rStart);
        const preTag = `[vwpre${idxSeed}]`;
        const wipeExpr = `if(lt(T,${rStart.toFixed(4)}),0,if(lte(X,W*(3*pow(min(1,(T-${rStart.toFixed(4)})/${rDur.toFixed(4)}),2)-2*pow(min(1,(T-${rStart.toFixed(4)})/${rDur.toFixed(4)}),3))),alpha(X,Y),0))`;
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
      if (dynamicScaleOp) localOps.push(dynamicScaleOp);
      localOps.push(`setpts=PTS+${layerStart.toFixed(4)}/TB`);
      filterSteps.push(`${currentInput}${localOps.join(',')}${outTag}`);
      return { label: outTag, xExpr: finalXExpr, yExpr: finalYExpr };
    };

    if (clip.kind === 'solid') {
      const hex = rgbaToHex(clip.color).replace('#', '0x');
      const ops = [
        `color=c=${hex}:s=${size.width}x${size.height}:r=${project.fps}:d=${layerDur.toFixed(4)}`,
        'format=rgba',
      ];
      return finalizeClipChain('', ops, '0', '0');
    }

    if (clip.kind === 'text') {
      const tp = buildTextClipFilterParts(clip.text, size);
      const ops = [
        `color=c=black@0.0:s=${size.width}x${size.height}:r=${project.fps}:d=${layerDur.toFixed(4)}`,
        'format=rgba',
        ...tp.ops,
      ];
      if (clip.text?.entrance && clip.text.entrance !== 'none' && (clip.fadeIn ?? 0) <= 0.01) {
        ops.push(`fade=t=in:st=${leadIn.toFixed(4)}:d=0.24:alpha=1`);
      }
      return finalizeClipChain('', ops, tp.xExpr, tp.yExpr);
    }

    const asset = project.assets.find((a) => a.id === clip.assetID);
    if (!asset || !fs.existsSync(asset.path)) return undefined;

    const isWebm = clip.kind === 'video' && asset.path.toLowerCase().endsWith('.webm');
    const extra =
      clip.kind === 'image'
        ? ['-loop', '1', '-t', layerDur.toFixed(4)]
        : isWebm
        ? ['-c:v', 'libvpx-vp9']
        : [];
    const inIdx = addInput(asset.path, extra);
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
      !hasDeformBase &&
      !stabOp &&
      !(tf?.cornerRadius && tf.cornerRadius > 0.001) &&
      tf?.zoom &&
      tf.scale >= 1.0 &&
      Math.abs(baseTr.rotation) < 0.05 &&
      baseTr.opacity >= 0.999
    ) {
      ops.push(
        'format=rgba',
        `scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease:flags=lanczos+accurate_rnd`,
        `pad=${size.width}:${size.height}:(ow-iw)/2:(oh-ih)/2:color=black@0`,
        buildFfmpegZoomExpr(clip, size, project.fps, leadIn)
      );
      if (lut) ops.push(lut);
      ops.push('format=rgba');
      return finalizeClipChain(`[${inIdx}:v]`, ops, '0', '0');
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
    const hasClipMask = (tf?.cornerRadius ?? 0) > 0.001 || Boolean(clip.mask);
    const hasAnyDynamicScale = scaleKf.animated || scaleXKf.animated || scaleYKf.animated;
    const hasStaticMaskedStretch =
      !hasAnyDynamicScale &&
      hasClipMask &&
      (Math.abs(baseTr.scaleX - 1) > 0.01 || Math.abs(baseTr.scaleY - 1) > 0.01);
    const baseBox = computeFittedDimensions(
      asset.width,
      asset.height,
      hasAnyDynamicScale ? size.width : scaledW,
      hasAnyDynamicScale ? size.height : scaledH,
      tf
    );
    if (hasAnyDynamicScale) {
      ops.push(
        hasClipMask
          ? `scale=${baseBox.w}:${baseBox.h}:flags=lanczos+accurate_rnd`
          : `scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease:flags=lanczos+accurate_rnd`
      );
    } else if (plan.reveal?.kind === 'zoomIn') {
      ops.push(`scale=${scaledW}:${scaledH}:force_original_aspect_ratio=decrease:flags=lanczos+accurate_rnd`);
    } else if (hasClipMask || Math.abs(baseTr.scaleX - 1) > 0.01 || Math.abs(baseTr.scaleY - 1) > 0.01) {
      const stretchW = Math.max(2, Math.round((baseBox.w * (hasClipMask ? 1 : baseTr.scaleX)) / 2) * 2);
      const stretchH = Math.max(2, Math.round((baseBox.h * (hasClipMask ? 1 : baseTr.scaleY)) / 2) * 2);
      ops.push(`scale=${stretchW}:${stretchH}:flags=lanczos+accurate_rnd`);
    } else {
      ops.push(`scale=${scaledW}:${scaledH}:force_original_aspect_ratio=decrease:flags=lanczos+accurate_rnd`);
    }
    // Keep frame dimensions constant through lut3d, keying, rotate, geq, and fades; FFmpeg 9.1+
    // rejects per-frame dimension changes in downstream filters before overlay.
    if (lut) ops.push(lut);
    ops.push('format=rgba');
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
    let dynamicScaleOp: string | undefined;
    if (hasAnyDynamicScale || hasStaticMaskedStretch) {
      const wMul = scaleXKf.animated || Math.abs(baseTr.scaleX - 1) > 0.01 ? `*(${scaleXKf.expr})` : '';
      const hMul = scaleYKf.animated || Math.abs(baseTr.scaleY - 1) > 0.01 ? `*(${scaleYKf.expr})` : '';
      const hExpr = hMul
        ? `max(2,trunc(ih*(${scaleKf.expr})${hMul}/2)*2)`
        : '-2';
      dynamicScaleOp = `scale=w='max(2,trunc(iw*(${scaleKf.expr})${wMul}/2)*2)':h='${hExpr}':eval=frame:flags=lanczos`;
    } else if (plan.reveal?.kind === 'zoomIn') {
      const rStart = Math.max(0, plan.reveal.start - layerStart);
      const rDur = Math.max(0.02, plan.reveal.end - plan.reveal.start);
      const raw = `min(1,max(0,(t-${rStart.toFixed(4)})/${rDur.toFixed(4)}))`;
      const smooth = `(${raw}*${raw}*(3-2*${raw}))`;
      dynamicScaleOp = `scale=w='max(2,trunc(iw*(0.78+0.22*${smooth})/2)*2)':h=-2:eval=frame:flags=lanczos`;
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
    return finalizeClipChain(`[${inIdx}:v]`, ops, overlayX, overlayY, dynamicScaleOp);
  }
}
