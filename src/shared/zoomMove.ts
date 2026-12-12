import { ClipTransform, TransformKeyframe, ZoomMode, ZoomMove } from './types';

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export interface EvaluatedTransform {
  scale: number;
  scaleX: number;
  scaleY: number;
  x: number;
  y: number;
  rotation: number;
  skewX: number;
  skewY: number;
  opacity: number;
}

export function starterZoomMove(mode: ZoomMode, length: number): ZoomMove {
  const m = Math.min(Math.max(length * 0.25, 0.5), 2, length / 2);
  switch (mode) {
    case 'in':
      return { mode, p1: 0, p2: m, p3: length, p4: length, smooth: true };
    case 'out':
      return { mode, p1: 0, p2: 0, p3: length - m, p4: length, smooth: true };
    case 'inOut':
      return { mode, p1: 0, p2: m, p3: length - m, p4: length, smooth: true };
  }
}

function rampValue(u: number, a: number, b: number, smooth: boolean): number {
  if (b - a <= 1e-6) return u >= a ? 1 : 0;
  const k = Math.min(1, Math.max(0, (u - a) / (b - a)));
  return smooth ? k * k * (3 - 2 * k) : k;
}

export function zoomAmountAt(zoom: ZoomMove, u: number): number {
  const smooth = zoom.smooth ?? true;
  switch (zoom.mode) {
    case 'in':
      return rampValue(u, zoom.p1, zoom.p2, smooth);
    case 'out':
      return 1 - rampValue(u, zoom.p3, zoom.p4, smooth);
    case 'inOut':
      return u < zoom.p3 ? rampValue(u, zoom.p1, zoom.p2, smooth) : 1 - rampValue(u, zoom.p3, zoom.p4, smooth);
  }
}

export function fitZoomMove(zoom: ZoomMove, length: number): ZoomMove {
  const c = (v: number) => Math.min(Math.max(v, 0), length);
  const p1 = c(zoom.p1);
  const p2 = Math.max(p1, c(zoom.p2));
  const p3 = Math.max(p2, c(zoom.p3));
  const p4 = Math.max(p3, c(zoom.p4));
  return { ...zoom, p1, p2, p3, p4 };
}

export function shiftZoomMove(zoom: ZoomMove, d: number, length: number): ZoomMove {
  return fitZoomMove(
    {
      ...zoom,
      p1: zoom.p1 - d,
      p2: zoom.p2 - d,
      p3: zoom.p3 - d,
      p4: zoom.p4 - d,
    },
    length
  );
}

export function zoomedOffset(t: ClipTransform): { x: number; y: number } {
  if (t.scale <= 1.001) return { x: t.x, y: t.y };
  const m = (t.scale - 1) / 2;
  return {
    x: Math.min(Math.max(t.x, -m), m),
    y: Math.min(Math.max(t.y, -m), m),
  };
}

export function sortedKeyframes(keyframes?: TransformKeyframe[]): TransformKeyframe[] {
  if (!keyframes?.length) return [];
  return [...keyframes].sort((a, b) => a.time - b.time);
}

function interpolateKeyframeProp(
  sorted: TransformKeyframe[],
  u: number,
  pick: (kf: TransformKeyframe) => number | undefined,
  fallback: number
): number {
  const defined = sorted
    .map((kf) => ({ time: kf.time, val: pick(kf), easing: kf.easing ?? 'smooth' }))
    .filter((entry): entry is { time: number; val: number; easing: 'linear' | 'smooth' } => entry.val !== undefined);
  if (!defined.length) return fallback;
  if (u <= defined[0].time || defined.length === 1) return defined[0].val;
  const last = defined[defined.length - 1];
  if (u >= last.time) return last.val;
  for (let i = 0; i < defined.length - 1; i++) {
    const a = defined[i];
    const b = defined[i + 1];
    if (u >= a.time && u <= b.time) {
      const span = b.time - a.time;
      if (span <= 1e-6) return b.val;
      const raw = clamp01((u - a.time) / span);
      const t = a.easing === 'linear' ? raw : raw * raw * (3 - 2 * raw);
      return a.val + (b.val - a.val) * t;
    }
  }
  return last.val;
}

export function upsertTransformKeyframe(
  keyframes: TransformKeyframe[] | undefined,
  nextKf: TransformKeyframe,
  tolerance = 0.04
): TransformKeyframe[] {
  const list = sortedKeyframes(keyframes).map((k) => ({ ...k }));
  const time = Math.max(0, Number(nextKf.time.toFixed(4)));
  const idx = list.findIndex((k) => Math.abs(k.time - time) <= tolerance);
  const merged: TransformKeyframe = idx >= 0 ? { ...list[idx], ...nextKf, time: list[idx].time } : { ...nextKf, time };
  if (idx >= 0) list[idx] = merged;
  else list.push(merged);
  return list.sort((a, b) => a.time - b.time);
}

export function removeTransformKeyframe(
  keyframes: TransformKeyframe[] | undefined,
  time: number,
  tolerance = 0.05
): TransformKeyframe[] | undefined {
  if (!keyframes?.length) return undefined;
  const kept = keyframes.filter((k) => Math.abs(k.time - time) > tolerance);
  return kept.length ? kept : undefined;
}

export function shiftTransformKeyframes(
  keyframes: TransformKeyframe[] | undefined,
  delta: number,
  length: number
): TransformKeyframe[] | undefined {
  if (!keyframes?.length) return undefined;
  const kept = keyframes
    .map((k) => ({ ...k, time: Number((k.time - delta).toFixed(4)) }))
    .filter((k) => k.time >= -1e-4 && k.time <= length + 1e-4)
    .map((k) => ({ ...k, time: Math.min(length, Math.max(0, k.time)) }));
  return kept.length ? kept.sort((a, b) => a.time - b.time) : undefined;
}

export function fitTransformKeyframes(
  keyframes: TransformKeyframe[] | undefined,
  length: number
): TransformKeyframe[] | undefined {
  if (!keyframes?.length) return undefined;
  const kept = keyframes.filter((k) => k.time <= length + 1e-4);
  return kept.length ? kept.sort((a, b) => a.time - b.time) : undefined;
}

export function transformAt(t: ClipTransform | undefined, u: number): EvaluatedTransform {
  if (!t) {
    return { scale: 1, scaleX: 1, scaleY: 1, x: 0, y: 0, rotation: 0, skewX: 0, skewY: 0, opacity: 1 };
  }
  const baseRotation = t.rotation ?? 0;
  const baseScaleX = t.scaleX ?? 1;
  const baseScaleY = t.scaleY ?? 1;
  const baseSkewX = t.skewX ?? 0;
  const baseSkewY = t.skewY ?? 0;
  const baseOpacity = clamp01(t.opacity ?? 1);
  if (t.keyframes?.length) {
    const sorted = sortedKeyframes(t.keyframes);
    return {
      scale: Math.max(0.05, interpolateKeyframeProp(sorted, u, (k) => k.scale, t.scale)),
      scaleX: Math.max(0.1, interpolateKeyframeProp(sorted, u, (k) => k.scaleX, baseScaleX)),
      scaleY: Math.max(0.1, interpolateKeyframeProp(sorted, u, (k) => k.scaleY, baseScaleY)),
      x: interpolateKeyframeProp(sorted, u, (k) => k.x, t.x),
      y: interpolateKeyframeProp(sorted, u, (k) => k.y, t.y),
      rotation: interpolateKeyframeProp(sorted, u, (k) => k.rotation, baseRotation),
      skewX: interpolateKeyframeProp(sorted, u, (k) => k.skewX, baseSkewX),
      skewY: interpolateKeyframeProp(sorted, u, (k) => k.skewY, baseSkewY),
      opacity: clamp01(interpolateKeyframeProp(sorted, u, (k) => k.opacity, baseOpacity)),
    };
  }
  const o = zoomedOffset(t);
  if (!t.zoom) {
    return {
      scale: t.scale,
      scaleX: baseScaleX,
      scaleY: baseScaleY,
      x: o.x,
      y: o.y,
      rotation: baseRotation,
      skewX: baseSkewX,
      skewY: baseSkewY,
      opacity: baseOpacity,
    };
  }
  const k = zoomAmountAt(t.zoom, u);
  return {
    scale: 1 + (t.scale - 1) * k,
    scaleX: 1 + (baseScaleX - 1) * k,
    scaleY: 1 + (baseScaleY - 1) * k,
    x: o.x * k,
    y: o.y * k,
    rotation: baseRotation,
    skewX: baseSkewX,
    skewY: baseSkewY,
    opacity: baseOpacity,
  };
}

export type PipLayoutPreset =
  | 'corner_br'
  | 'corner_bl'
  | 'corner_tr'
  | 'corner_tl'
  | 'split_left'
  | 'split_right'
  | 'split_top'
  | 'split_bottom'
  | 'center_card'
  | 'full_frame';

export type CroppedAspectPreset = 'source' | '1:1' | '4:3' | '16:9' | '9:16';

export interface NormalizedCrop {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Clamps crop edges so remaining visible fraction is always at least 10% on each axis. */
export function normalizeCrop(t?: Partial<ClipTransform>): NormalizedCrop {
  const clampEdge = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(0.45, Math.max(0, v)) : 0;
  let left = clampEdge(t?.cropLeft);
  let right = clampEdge(t?.cropRight);
  let top = clampEdge(t?.cropTop);
  let bottom = clampEdge(t?.cropBottom);
  if (left + right > 0.9) {
    const s = 0.9 / (left + right);
    left *= s;
    right *= s;
  }
  if (top + bottom > 0.9) {
    const s = 0.9 / (top + bottom);
    top *= s;
    bottom *= s;
  }
  return {
    left: Number(left.toFixed(4)),
    right: Number(right.toFixed(4)),
    top: Number(top.toFixed(4)),
    bottom: Number(bottom.toFixed(4)),
  };
}

/** Computes symmetric normalized crop margins so `sourceW x sourceH` matches `targetAspect`. */
export function computeCropForAspectRatio(
  sourceW: number,
  sourceH: number,
  targetAspect: number
): NormalizedCrop {
  const sw = Math.max(1, sourceW);
  const sh = Math.max(1, sourceH);
  const srcA = sw / sh;
  const tgtA = Math.max(0.1, targetAspect);
  if (Math.abs(srcA - tgtA) <= 0.01) {
    return { left: 0, right: 0, top: 0, bottom: 0 };
  }
  if (srcA > tgtA) {
    const keepFrac = Math.max(0.1, Math.min(1, tgtA / srcA));
    const margin = Math.min(0.45, (1 - keepFrac) / 2);
    return { left: Number(margin.toFixed(4)), right: Number(margin.toFixed(4)), top: 0, bottom: 0 };
  }
  const keepFrac = Math.max(0.1, Math.min(1, srcA / tgtA));
  const margin = Math.min(0.45, (1 - keepFrac) / 2);
  return { left: 0, right: 0, top: Number(margin.toFixed(4)), bottom: Number(margin.toFixed(4)) };
}

function parseAspectPreset(preset: CroppedAspectPreset | undefined): number | undefined {
  switch (preset) {
    case '1:1':
      return 1;
    case '4:3':
      return 4 / 3;
    case '16:9':
      return 16 / 9;
    case '9:16':
      return 9 / 16;
    case 'source':
    default:
      return undefined;
  }
}

function cropFields(crop: NormalizedCrop): Pick<ClipTransform, 'cropLeft' | 'cropRight' | 'cropTop' | 'cropBottom'> {
  return {
    cropLeft: crop.left,
    cropRight: crop.right,
    cropTop: crop.top,
    cropBottom: crop.bottom,
  };
}

/**
 * Computes exact ClipTransform for Picture-in-Picture, split-screen, and card overlays
 * while keeping corner PiPs inside vertical platform safe zones.
 */
export function computePipLayoutTransform(
  preset: PipLayoutPreset,
  canvasW: number,
  canvasH: number,
  sourceW: number,
  sourceH: number,
  options: { scale?: number; cropAspect?: CroppedAspectPreset; cornerRadius?: number } = {}
): ClipTransform {
  const W = Math.max(2, canvasW);
  const H = Math.max(2, canvasH);
  const sw = Math.max(2, sourceW);
  const sh = Math.max(2, sourceH);
  const isPortrait = H > W;

  if (preset === 'full_frame') {
    const crop = computeCropForAspectRatio(sw, sh, W / H);
    return { scale: 1, x: 0, y: 0, ...cropFields(crop), cornerRadius: 0 };
  }

  if (preset === 'split_left' || preset === 'split_right') {
    const halfAspect = W / 2 / H;
    const crop = computeCropForAspectRatio(sw, sh, halfAspect);
    return {
      scale: 1,
      x: preset === 'split_left' ? -0.25 : 0.25,
      y: 0,
      ...cropFields(crop),
      cornerRadius: options.cornerRadius ?? 0,
    };
  }

  if (preset === 'split_top' || preset === 'split_bottom') {
    const halfAspect = W / (H / 2);
    const crop = computeCropForAspectRatio(sw, sh, halfAspect);
    return {
      scale: 1,
      x: 0,
      y: preset === 'split_top' ? -0.25 : 0.25,
      ...cropFields(crop),
      cornerRadius: options.cornerRadius ?? 0,
    };
  }

  if (preset === 'center_card') {
    const targetA = parseAspectPreset(options.cropAspect);
    const crop = targetA ? computeCropForAspectRatio(sw, sh, targetA) : { left: 0, right: 0, top: 0, bottom: 0 };
    return {
      scale: Math.min(0.9, Math.max(0.2, options.scale ?? 0.72)),
      x: 0,
      y: 0,
      ...cropFields(crop),
      cornerRadius: options.cornerRadius ?? 0.08,
    };
  }

  const targetA = parseAspectPreset(options.cropAspect ?? '1:1');
  const crop = targetA ? computeCropForAspectRatio(sw, sh, targetA) : { left: 0, right: 0, top: 0, bottom: 0 };
  const effW = sw * Math.max(0.1, 1 - crop.left - crop.right);
  const effH = sh * Math.max(0.1, 1 - crop.top - crop.bottom);
  const fitS = Math.min(W / effW, H / effH);
  const scale = Math.min(0.55, Math.max(0.15, options.scale ?? (isPortrait ? 0.34 : 0.28)));
  const fracW = (effW * fitS * scale) / W;
  const fracH = (effH * fitS * scale) / H;
  const padX = isPortrait ? 0.06 : 0.04;
  const padTop = isPortrait ? 0.08 : 0.05;
  // Reserve bottom 24% on portrait 9:16 so corner PiP stays clear of captions and Reels/Douyin UI chrome.
  const padBottom = isPortrait ? 0.24 : 0.06;

  const isLeft = preset === 'corner_bl' || preset === 'corner_tl';
  const isTop = preset === 'corner_tl' || preset === 'corner_tr';
  const x = isLeft ? -(0.5 - padX - fracW / 2) : 0.5 - padX - fracW / 2;
  const y = isTop ? -(0.5 - padTop - fracH / 2) : 0.5 - padBottom - fracH / 2;

  return {
    scale: Number(scale.toFixed(4)),
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    ...cropFields(crop),
    cornerRadius: options.cornerRadius ?? 0.14,
  };
}
