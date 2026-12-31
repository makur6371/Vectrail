import fs from 'node:fs';
import path from 'node:path';
import { getDurableDataDir, probeHasAlpha } from './ffmpeg';
import { encodeRgbaPng } from './boardGenerator';
import { addTrack, makeClipsForAsset, newId, snapFrame } from '../../shared/project';
import { layoutReferenceTitle, normalizeReferencePointer, normalizeReferenceTitle, ReferencePointerOptions, ReferenceTitleOptions } from '../../shared/referenceLaunchEffects';
import type { ProjectStore } from '../state';
import type { Clip, Project, RGBA, TextStyle, TransformKeyframe } from '../../shared/types';

const toRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toRgba = (hex: string, a = 1): RGBA => {
  const [r, g, b] = toRgb(hex);
  return { r: r / 255, g: g / 255, b: b / 255, a };
};

function imagePaint(width: number, height: number, f: (x: number, y: number) => number[]) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) data.set(f(x + .5, y + .5), i);
  }
  return encodeRgbaPng(width, height, data);
}

const plotPoints = [[.089, .72], [.22, .60], [.33, .65], [.48, .43], [.58, .51], [.70, .35], [.81, .40], [.92, .23]];
function distanceSegment(x: number, y: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax; const dy = by - ay;
  const p = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (ax + p * dx), y - (ay + p * dy));
}

export function renderPointerImage(accent: string) {
  const rgb = toRgb(accent);
  return imagePaint(240, 240, (x, y) => {
    const dx = Math.abs(x - 120), dy = Math.abs(y - 120);
    const r = Math.hypot(dx, dy);
    const d1 = Math.abs(r - 78), d2 = Math.abs(r - 55);
    const ray = ((dx >= 85 && dx <= 108 && dy < 1.4) || (dy >= 85 && dy <= 108 && dx < 1.4));
    const core = dx < 1.2 && dy < 10 || dy < 1.2 && dx < 10;
    const strength = Math.max(d1 <= 2.2 ? .82 : 0, d2 <= 2.5 ? .97 : 0, ray ? .72 : 0, core ? .90 : 0,
      .29 * Math.exp(-d1 / 7), .56 * Math.exp(-d2 / 7));
    return [...rgb, Math.round(strength * 255)];
  });
}

export function renderPointerPlot(accent: string) {
  const rgb = toRgb(accent);
  return imagePaint(540, 286, (x, y) => {
    const edge = Math.hypot(Math.max(18 - Math.min(x, 540 - x), 0), Math.max(18 - Math.min(y, 286 - y), 0));
    if (edge > 18) return [0, 0, 0, 0];
    const strengths = [Math.abs(x % 54 - 27), Math.abs(y % 44 - 22)];
    let dist = Infinity;
    for (let i = 1; i < plotPoints.length; i++) {
      const [ax, ay] = plotPoints[i - 1]; const [bx, by] = plotPoints[i];
      dist = Math.min(dist, distanceSegment(x, y, ax * 540, ay * 286, bx * 540, by * 286));
    }
    const [px, py] = plotPoints[plotPoints.length - 1];
    const peak = Math.hypot(px * 540 - x, py * 286 - y);
    if (dist < 2.8 || peak < 6) return [...rgb, 255];
    if (dist < 9 || peak < 14) return rgb.map((v, i) => Math.round(v * .34 + [7, 22, 18][i] * .66)).concat(242);
    if (Math.min(...strengths) < .65) return [27, 64, 49, 224];
    return [8, 23, 19, 235];
  });
}

function addText(draft: Project, start: number, duration: number, string: string, patch: Partial<TextStyle>): Clip {
  const clip: Clip = {
    id: newId(), trackID: addTrack(draft, 'video').id, kind: 'text', start, duration,
    text: { string, x: .5, y: .5, size: 52, fontName: 'Microsoft YaHei', bold: true, color: toRgba('#ffffff'), ...patch },
  };
  draft.clips.push(clip);
  return clip;
}

export async function applyReferencePointer(store: ProjectStore, input: Partial<ReferencePointerOptions>) {
  const opts = normalizeReferencePointer(input);
  const cache = getDurableDataDir('Boards');
  const suffix = opts.accent.slice(1) + '-v1.png';
  const ringPath = path.join(cache, 'pointer-ring-' + suffix);
  const plotPath = path.join(cache, 'pointer-plot-' + suffix);
  if (!fs.existsSync(ringPath)) fs.writeFileSync(ringPath, renderPointerImage(opts.accent));
  if (!fs.existsSync(plotPath)) fs.writeFileSync(plotPath, renderPointerPlot(opts.accent));
  const playhead = store.playhead;
  const [ringAsset, plotAsset] = await store.importFiles([ringPath, plotPath]);
  if (!ringAsset || !plotAsset) throw new Error('Could not import the two reference-effect layers.');
  let clipId = '';
  store.mutate((p) => {
    const fsnap = (t: number) => snapFrame(t, p.fps);
    const start = fsnap(playhead + opts.trigger);
    const duration = Math.max(.45, fsnap(opts.duration - opts.trigger));
    const ring = makeClipsForAsset(p, ringAsset, start, addTrack(p, 'video').id, p.audioTracks[0].id, 0, duration)[0];
    const plot = makeClipsForAsset(p, plotAsset, start, addTrack(p, 'video').id, p.audioTracks[0].id, 0, duration)[0];
    // Plot is always on the side opposite the tracked finger so it doesn't cover the point.
    const panelX = opts.anchorX > .55 ? .29 : .71;
    const panelY = Math.min(.65, Math.max(.27, opts.anchorY - .15));
    const fitW = Math.min(p.width, p.height * 540 / 286);
    plot.transform = { scale: p.width * .44 / fitW, x: panelX - .5, y: panelY - .5, opacity: 1, rotation: 0,
      keyframes: [{ time: 0, opacity: 0 }, { time: .10, opacity: .25 }, { time: .34, opacity: 1, easing: 'smooth' }] };
    // The marker belongs above the panel even if the layout is manually moved.
    const ringTrack = p.videoTracks.findIndex((track) => track.id === ring.trackID);
    const [track] = p.videoTracks.splice(ringTrack, 1);
    p.videoTracks.push(track);
    const positions: TransformKeyframe[] = [{ time: opts.moveStart, x: opts.anchorX - .5, y: opts.anchorY - .5, easing: 'smooth' },
      { time: opts.moveEnd, x: opts.endAnchorX - .5, y: opts.endAnchorY - .5 }];
    const keyframes: TransformKeyframe[] = [{ time: 0, opacity: 0 }, { time: .12, opacity: 1 },
      { time: .25, opacity: .67, easing: 'smooth' }, { time: .43, opacity: 1, easing: 'smooth' }];
    if (opts.moveEnabled) for (const point of positions) {
      const pulse = keyframes.find((k) => Math.abs(k.time - point.time) < .0001);
      if (pulse) Object.assign(pulse, point);
      else keyframes.push(point);
    }
    ring.transform = {
      scale: opts.size, x: opts.anchorX - .5, y: opts.anchorY - .5, opacity: 1, rotation: 0,
      keyframes: keyframes.sort((a,b) => a.time-b.time),
    };
    p.clips.push(plot, ring);
    const panelH = p.width * .44 / (540 / 286) / p.height;
    addText(p, start, duration, opts.label, { x: panelX, y: Math.max(.06, panelY - panelH * .36), size: 28, color: toRgba('#ddf6e7'), entrance: 'fade' });
    addText(p, start, duration, opts.value, { x: panelX, y: Math.min(.92, panelY + panelH * .35), size: 54, color: toRgba(opts.accent), entrance: 'slideUp' });
    clipId = ring.id;
  }, true);
  return { snapshot: store.snapshot(), clipId };
}

export async function applyReferenceTitle(store: ProjectStore, input: Partial<ReferenceTitleOptions>) {
  const opts = normalizeReferenceTitle(input);
  const foreground = opts.foregroundId ? store.project.assets.find((a) => a.id === opts.foregroundId && a.kind !== 'audio') : undefined;
  if (opts.foregroundId && !foreground) throw new Error('Foreground media is no longer available in this project.');
  if (foreground && opts.foregroundMask === 'alpha' && !foreground.hasAlpha && !(await probeHasAlpha(foreground.path))) {
    throw new Error('This foreground has no verified alpha channel. Choose the circle or rectangle mask, or import a transparent foreground.');
  }
  let clipId = '';
  const playhead = store.playhead;
  store.mutate((p) => {
    if (foreground && !p.assets.some((a) => a.id === foreground.id)) throw new Error('Foreground changed while checking its alpha.');
    const start = snapFrame(playhead, p.fps);
    const available = foreground?.kind === 'video' ? foreground.duration - opts.foregroundOffset : opts.duration;
    const duration = snapFrame(Math.min(available, opts.duration), p.fps);
    if (duration < .3) throw new Error('The foreground ends before the title; choose an earlier foreground point.');
    const geometry = layoutReferenceTitle(opts, p.width, p.height);
    const dy = opts.depth;
    const dx = opts.depth * .77;
    const shadow = opts.variant === 'price' ? '#352009' : opts.variant === 'short' ? '#06191d' : '#061810';
    const highlight = opts.variant === 'price' ? '#fff4cf' : opts.variant === 'short' ? '#eafbff' : '#e0ffe9';
    const steps = opts.variant === 'version' && opts.depth > .035 ? 6 : opts.depth > 0 ? 3 : 0;
    addText(p, start, duration, opts.title, { x: geometry.x + dx, y: geometry.y + dy + .009, size: geometry.size,
      color: toRgba(shadow, .88), strokeColor: toRgba(shadow, .6), strokeWidth: 7, entrance: 'slideUp' });
    for (let i = steps; i >= 1; i--) {
      addText(p, start, duration, opts.title, { x: geometry.x + dx * i / steps, y: geometry.y + dy * i / steps,
        size: geometry.size, color: toRgba(opts.extrusion), strokeColor: toRgba(opts.extrusion), strokeWidth: 4, entrance: 'slideUp' });
    }
    const face = addText(p, start, duration, opts.title, { x: geometry.x, y: geometry.y, size: geometry.size,
      color: toRgba(opts.face), strokeColor: toRgba(highlight, .58), strokeWidth: 1.2, entrance: 'slideUp' });
    if (geometry.unitSize > 0) {
      addText(p, start, duration, opts.unit, { x: geometry.unitX + dx * .30, y: geometry.unitY + dy * .48,
        size: geometry.unitSize, color: toRgba(shadow), strokeColor: toRgba(shadow), strokeWidth: 4, entrance: 'slideUp' });
      addText(p, start, duration, opts.unit, { x: geometry.unitX, y: geometry.unitY, size: geometry.unitSize,
        color: toRgba(highlight), strokeColor: toRgba(opts.extrusion, .75), strokeWidth: 2, entrance: 'slideUp' });
    }
    clipId = face.id;
    if (foreground) {
      const video = addTrack(p, 'video');
      const media = makeClipsForAsset(p, foreground, start, video.id, p.audioTracks[0].id, opts.foregroundOffset, duration)
        .find((c) => c.kind !== 'audio')!;
      delete media.linkID;
      media.transform = { x: opts.fgX - .5, y: opts.fgY - .5, scale: opts.fgSize, opacity: 1, rotation: 0 };
      if (opts.foregroundMask !== 'alpha') {
        const aspect = foreground.width / foreground.height || 1;
        media.mask = { shape: opts.foregroundMask, x: .5, y: .5,
          width: opts.foregroundMask === 'circle' ? .72 * Math.min(1, 1 / aspect) : .72,
          height: opts.foregroundMask === 'circle' ? .72 * Math.min(1, aspect) : .72, feather: .02 };
      }
      p.clips.push(media);
    }
  }, true);
  return { snapshot: store.snapshot(), clipId };
}

