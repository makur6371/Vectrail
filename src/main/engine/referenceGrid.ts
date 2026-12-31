import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createHash, randomUUID } from 'node:crypto';
import { normalizeReferenceGrid, ReferenceGrid } from '../../shared/referenceGrid';
import { snapFrame, addTrack, makeClipsForAsset } from '../../shared/project';
import type { ProjectStore } from '../state';
import { encodeRgbaPng } from './boardGenerator';
import { FFMPEG_BIN, getDurableDataDir } from './ffmpeg';

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export function renderReferenceGrid(width: number, height: number, spec: ReferenceGrid, time = 0): Uint8Array {
  const s = normalizeReferenceGrid(spec);
  const ratio = Math.min(width, height) / 1080;
  const spacing = s.spacing * ratio;
  const half = s.lineWidth * ratio / 2;
  const theta = s.tilt * Math.PI / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const bg = rgb(s.background);
  const fg = rgb(s.line);
  const deltas = fg.map((c, i) => c - bg[i]);
  const buf = new Uint8Array(width * height * 4);
  const phase = ((time * s.speed) % s.spacing) * ratio;
  const distance = (v: number, step = spacing) => Math.abs(v - step * Math.round(v / step));
  for (let y = 0, i = 0; y < height; y++) {
    const vy = y + .5 - height / 2;
    const directedY = (s.geometry === 'mirrored' && vy < 0 ? height - y - .5 : y + .5) / height;
    const depth = (directedY - s.horizon) / (1 - s.horizon);
    const planeScale = .72 + .28 * depth;
    const yGradient = .67 + .33 * depth;
    const normalizedTaper = Math.min(1, Math.max(0, s.featherProfile === 'revised' ? depth * 3.7 : depth * 1.34 - .04));
    const taper = normalizedTaper * normalizedTaper * (3 - 2 * normalizedTaper);
    const projectedY = (1 - depth) * (1 - s.horizon) * height / Math.max(.35, yGradient);
    for (let x = 0; x < width; x++, i += 4) {
      const vx = x + .5 - width / 2;
      let coverage = 0;
      if (s.geometry === 'flat') {
        const dx = distance(vx * cos + vy * sin + width / 2 - s.offsetX * ratio);
        const dy = distance(vy * cos - vx * sin + height / 2 - s.offsetY * ratio - phase);
        coverage = Math.min(1, Math.max(0, half + .5 - Math.min(dx, dy))) * s.opacity;
      } else if (depth >= 0 && depth <= 1 && Math.abs(vx) <= planeScale * width / 2) {
        const localX = vx / planeScale - s.offsetX * ratio;
        const dx = distance(localX) * planeScale;
        const dy = distance(projectedY - s.offsetY * ratio + phase * .43, spacing * .43) * yGradient * yGradient;
        coverage = Math.min(1, Math.max(0, half * (.48 + .52 * depth) + .5 - Math.min(dx, dy))) * s.opacity * taper;
      }
      for (let ch = 0; ch < 3; ch++) buf[i + ch] = Math.round(bg[ch] + deltas[ch] * coverage);
      buf[i + 3] = 255;
    }
  }
  return buf;
}

export function referenceGridPng(width: number, height: number, spec: ReferenceGrid, time = 0): Buffer {
  return encodeRgbaPng(width, height, renderReferenceGrid(width, height, spec, time));
}

async function writeAnimatedGrid(filePath: string, width: number, height: number, spec: ReferenceGrid, fps: number, duration: number) {
  const tmp = filePath + '.' + randomUUID() + '.mp4';
  const proc = spawn(FFMPEG_BIN, ['-hide_banner', '-v', 'error', '-y', '-f', 'rawvideo', '-pixel_format', 'rgba',
    '-video_size', width + 'x' + height, '-framerate', String(fps), '-i', 'pipe:0', '-an',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tmp],
    { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', (s: string) => { err = (err + s).slice(-5000); });
  const completed = new Promise<void>((resolve, reject) => {
    proc.once('error', reject);
    proc.once('close', (code) => code === 0 ? resolve() : reject(new Error(err || 'Grid encoding failed: ' + code)));
  });
  function* frames() {
    for (let i = 0; i < Math.ceil(duration * fps); i++) {
      yield Buffer.from(renderReferenceGrid(width, height, spec, i / fps).buffer);
    }
  }
  try {
    await Promise.all([pipeline(Readable.from(frames()), proc.stdin), completed]);
    if (!fs.existsSync(filePath)) fs.renameSync(tmp, filePath);
  } catch (e) {
    if (!proc.killed && proc.exitCode === null) proc.kill();
    throw e;
  } finally {
    if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true });
  }
}

export async function placeReferenceGrid(store: ProjectStore, raw: ReferenceGrid, durationInput: number, label: string, updateClipId?: string) {
  const spec = normalizeReferenceGrid(raw);
  const p = store.project;
  const isGridClip = (id: string) => {
    const clip = store.project.clips.find((c) => c.id === id && (c.kind === 'image' || c.kind === 'video'));
    const src = store.project.assets.find((a) => a.id === clip?.assetID);
    return clip && src && /^reference-grid-[a-f0-9]{18}\.(?:png|mp4)$/.test(path.basename(src.path)) &&
      !store.project.videoTracks.find((track) => track.id === clip.trackID)?.locked;
  };
  if (updateClipId && !isGridClip(updateClipId)) throw new Error('The grid clip is missing or its track is locked.');
  const moving = Math.abs(spec.speed) > .01;
  const previousClip = updateClipId ? p.clips.find((c) => c.id === updateClipId) : undefined;
  const seconds = Number.isFinite(durationInput) ? Math.min(moving ? 30 : 360, Math.max(1, durationInput)) : 5;
  const fps = Math.max(24, Math.min(30, p.fps));
  const timeNeeded = previousClip ? Math.max(previousClip.duration + (previousClip.sourceStart ?? 0), 1) : seconds;
  if (moving && timeNeeded > 31) throw new Error('Animated grids are limited to 30 seconds per clip.');
  const maxSide = Math.max(p.width, p.height);
  const scale = Math.min(1, (moving ? 1280 : 3840) / maxSide);
  const width = Math.max(2, Math.round(p.width * scale / 2) * 2);
  const height = Math.max(2, Math.round(p.height * scale / 2) * 2);
  const signature = [width, height, spec, label, moving ? [fps, timeNeeded] : undefined];
  const name = 'reference-grid-' + createHash('sha256').update(JSON.stringify(signature)).digest('hex').slice(0, 18) + (moving ? '.mp4' : '.png');
  const filePath = path.join(getDurableDataDir('Boards'), name);
  if (!fs.existsSync(filePath)) {
    if (moving) await writeAnimatedGrid(filePath, width, height, spec, fps, timeNeeded + 1 / fps);
    else fs.writeFileSync(filePath, referenceGridPng(width, height, spec));
  }
  const restoreCanvas = moving && !store.project.settingsLocked && store.project.clips.length === 0;
  const originalCanvas = { width: store.project.width, height: store.project.height, fps: store.project.fps };
  const assets = await store.importFiles([filePath]);
  const asset = assets[0] ?? store.project.assets.find((a) => a.path === filePath);
  if (!asset) throw new Error('Could not import the generated grid image.');
  if (updateClipId && !isGridClip(updateClipId)) throw new Error('The grid clip changed while preparing the replacement.');
  let clipId = '';
  store.mutate((draft) => {
    if (restoreCanvas && draft.clips.length === 0 && draft.width === asset.width && draft.height === asset.height) {
      Object.assign(draft, originalCanvas);
    }
    const gridAsset = draft.assets.find((candidate) => candidate.id === asset.id);
    if (gridAsset) { gridAsset.name = label.slice(0, 80); gridAsset.referenceGrid = spec; }
    const target = updateClipId ? draft.clips.find((c) => c.id === updateClipId) : undefined;
    if (target) {
      target.assetID = asset.id;
      target.kind = moving ? 'video' : 'image';
      if (!moving) delete target.sourceStart;
      clipId = target.id;
      return;
    }
    const track = addTrack(draft, 'video');
    // Track order is bottom-to-top; a background must never overwrite existing clips.
    draft.videoTracks.pop();
    draft.videoTracks.unshift(track);
    const clips = makeClipsForAsset(draft, asset, snapFrame(store.playhead, draft.fps), track.id,
      (draft.audioTracks[0] ?? addTrack(draft, 'audio')).id, 0, seconds);
    for (const clip of clips) {
      clipId = clip.id;
      draft.clips.push(clip);
    }
  }, true);
  return { snapshot: store.snapshot(), clipId };
}

