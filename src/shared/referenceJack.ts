import { addTrack, cloneProject, hexToRgba, makeClipsForAsset, newId, projectDuration, snapFrame } from './project';
import type { Clip, Project, TextStyle } from './types';

export interface JackOptions {
  kind: 'split-bars' | 'flow';
  title?: string;
  duration?: number;
  start?: number;
  leftLabel?: string;
  rightLabel?: string;
  thirdLabel?: string;
  leftValue?: number;
  rightValue?: number;
  presenterAssetId?: string;
}

const finite = (v: number | undefined, fallback: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
const clean = (v: string | undefined, fallback: string, count: number) =>
  Array.from(v?.replace(/\s+/g, ' ').trim() || fallback).slice(0, count).join('');
const numberLabel = (n: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n);
const COLORS = {
  indigo: '#3e339a', green: '#116953', indigoBase: '#302572', greenBase: '#10523f',
  leftBars: ['#5f56b8', '#8173db', '#aa9af3', '#dad0ff'], rightBars: ['#338a6a', '#55ad84', '#83ca9d', '#caf0cc'],
  cream: '#fff7dd', white: '#ffffff', navy: '#171940', ink: '#142031',
};

export function jackColumnGeometry(left: number, right: number) {
  const max = Math.max(left, right, 1);
  const height = (v: number) => .34 * v / max;
  return { baseline: .81, leftHeight: height(left), rightHeight: height(right) };
}

/** Builds an editable, self-contained timeline scene from Jack-style presentation mechanics. */
export function appendJackTemplate(input: Project, options: JackOptions, zh = true): { project: Project; firstClipId: string } {
  const project = cloneProject(input);
  const width = project.width, height = project.height, aspect = width / height;
  const tick = (s: number) => snapFrame(s, project.fps);
  const duration = tick(finite(options.duration, options.kind === 'flow' ? 5 : 4.5, 2, 20));
  const start = typeof options.start === 'number' && Number.isFinite(options.start) ? tick(Math.max(0, options.start))
    : Math.ceil(projectDuration(project) * project.fps - 1e-6) / project.fps;
  const when = (s: number) => tick(Math.min(s, duration - .3));
  const track = () => addTrack(project, 'video').id;
  const layer = (kind: Clip['kind'], delay = 0) => {
    const from = when(delay);
    const c: Clip = { id: newId(), trackID: track(), kind, start: start + from, duration: duration - from };
    project.clips.push(c);
    return c;
  };
  const rect = (x: number, y: number, w: number, h: number, color: string, delay = 0) => {
    const c = layer('solid', delay);
    c.transform = { x: x - .5, y: y - .5, scale: 1, scaleX: w, scaleY: h };
    c.color = hexToRgba(color)!;
    return c;
  };
  const text = (string: string, x: number, y: number, size: number, color: string, maxW: number, delay = 0,
    style: Partial<TextStyle> = {}) => {
    const c = layer('text', delay);
    const em = Math.max(1, [...string].reduce((n, ch) => n + (/[^\x00-\xff]/.test(ch) ? 1.08 : /[,. ]/.test(ch) ? .41 : .72), 0));
    c.text = { string, x, y, size: Math.min(size, aspect * 1080 * maxW / em), fontName: 'Microsoft YaHei',
      bold: true, color: hexToRgba(color)!, entrance: delay ? 'fade' : 'none', ...style };
    return c;
  };
  const pip = (x: number, y: number, w: number, h: number, circle: boolean) => {
    const a = project.assets.find(asset => asset.id === options.presenterAssetId && asset.kind !== 'audio');
    if (!a || !(a.width > 0) || !(a.height > 0)) return;
    const availableFrames = Math.floor(a.duration * project.fps + 1e-7);
    if (a.kind === 'video' && !(availableFrames >= 1)) return;
    const aRatio = a.width / a.height, frameRatio = (w / h) * aspect;
    const cropWidth = Math.min(1, frameRatio / aRatio), cropHeight = Math.min(1, aRatio / frameRatio);
    const fitW = Math.min(width, height * aRatio * cropWidth / cropHeight);
    const scale = w * width / fitW;
    const videoTrack = track();
    const length = a.kind === 'image' ? duration : Math.min(duration, availableFrames / project.fps);
    const c = makeClipsForAsset(project, a, start, videoTrack, project.audioTracks[0]?.id ?? '', 0, length).find(c => c.kind !== 'audio');
    if (!c) return;
    delete c.linkID;
    c.transform = { x: x - .5, y: y - .5, scale,
      cropLeft: (1 - cropWidth) * .5, cropRight: (1 - cropWidth) * .5,
      cropTop: (1 - cropHeight) * .5, cropBottom: (1 - cropHeight) * .5,
      cornerRadius: circle ? 0 : .064, borderColor: '#ffffff', borderWidth: 3 };
    if (circle) c.mask = { shape: 'circle', x: .5, y: .5, width: 1, height: 1, feather: .003, borderWidth: 3, borderColor: '#ffffff' };
    project.clips.push(c);
    if (length + .5 / project.fps < duration) project.clips.push({
      ...c, id: newId(), start: start + length, duration: duration - length,
      sourceStart: Math.max(0, length - 1 / project.fps), freeze: true,
    });
  };
  const dot = (x: number, y: number, color: string, delay: number) =>
    text('●', x, y, 17, color, .06, delay, { fontName: 'Segoe UI Symbol' });

  if (options.kind === 'flow') {
    rect(.5, .5, 1, 1, '#fbfaf7');
    const main = text(clean(options.title, zh ? '三个角色，两步走' : 'Three roles, two steps', 24),
      .5, .13, 58, COLORS.ink, .88);
    const p1 = { x: .264, y: .71 }, p2 = { x: .738, y: .71 }, p3 = { x: .738, y: .37 };
    // Right-angle arrows remain native, individually editable geometry.
    rect(.5, p1.y, .100, .005, '#285ca8', .62);
    text('▶', .534, p1.y, 26, '#285ca8', .06, .62, { fontName: 'Segoe UI Symbol' });
    rect(p2.x, .538, .007, .128, '#285ca8', .97);
    text('▲', p2.x, .472, 26, '#285ca8', .06, .97, { fontName: 'Segoe UI Symbol' });
    const card = (p: typeof p1, s: string, index: string, bg: string, edge: string, delay: number) => {
      rect(p.x + .006, p.y + .005, .376, .184, '#c9d4e5', delay);
      rect(p.x, p.y, .376, .184, edge, delay);
      rect(p.x, p.y, .363, .176, bg, delay);
      text(index, p.x, p.y - .039, 27, edge, .31, delay + .06);
      text(s, p.x, p.y + .033, 42, COLORS.ink, .315, delay + .06);
    };
    card(p1, clean(options.leftLabel, zh ? '发起方' : 'Requestor', 18), '01', '#eff5ff', '#265ca7', .22);
    card(p2, clean(options.rightLabel, zh ? '执行方' : 'Operator', 18), '02', '#f1f7fe', '#28687b', .62);
    card(p3, clean(options.thirdLabel, zh ? '接收方' : 'Recipient', 18), '03', '#edf8f1', '#237450', .98);
    const diameter = Math.min(.25 * width, .15 * height);
    pip(.264, .37, diameter / width, diameter / height, true);
    return { project, firstClipId: main.id };
  }

  rect(.25, .5, .5, 1, COLORS.indigo);
  rect(.75, .5, .5, 1, COLORS.green);
  const main = text(clean(options.title, zh ? '一眼看懂差距' : 'See the difference', 24),
    .5, .12, 64, COLORS.cream, .86);
  const left = finite(options.leftValue, 64, 0, 99_999_999), right = finite(options.rightValue, 88, 0, 99_999_999);
  const { baseline, leftHeight, rightHeight } = jackColumnGeometry(left, right);
  const lx = .252, rx = .748;
  rect(.25, .902, .5, .184, COLORS.indigoBase);
  rect(.75, .902, .5, .184, COLORS.greenBase);
  rect(.5, baseline, .86, .003, '#cee4dc');
  const makeBar = (x: number, h: number, shades: string[], delay: number) => {
    if (h < .004) return;
    const segments = 4, segH = h / segments, gap = Math.min(.004, segH * .22);
    for (let i = 0; i < segments; i++) {
      rect(x, baseline - segH * (i + .5), .267, segH - gap, shades[i], delay + i * .12);
    }
  };
  makeBar(lx, leftHeight, COLORS.leftBars, .19);
  makeBar(rx, rightHeight, COLORS.rightBars, .35);
  const ly = baseline - leftHeight - .018, ry = baseline - rightHeight - .018;
  // The connector is separate so the editor can reposition it without baking text or numbers.
  const lineX = (lx + rx) / 2, lineY = (ly + ry) / 2;
  const delta = right - left;
  const span = Math.hypot((rx - lx) * aspect, ry - ly);
  const angle = Math.atan2(ry - ly, (rx - lx) * aspect) * 180 / Math.PI;
  text('━'.repeat(16), lineX, lineY, Math.min(88, span * 1080 / 16), COLORS.cream, .95, .84,
    { fontName: 'Consolas', bold: false, size: span * 1080 / 16 / .60, rotation: angle, entrance: 'none' });
  dot(lx, ly, COLORS.cream, .84);
  dot(rx, ry, COLORS.cream, .84);
  text(numberLabel(left), lx, ly - .059, 69, COLORS.cream, .37, .71, { fontName: 'Georgia' });
  text(numberLabel(right), rx, ry - .059, 69, COLORS.cream, .37, .83, { fontName: 'Georgia' });
  const deltaText = delta === 0 ? '0' : `${delta > 0 ? '+' : '−'}${numberLabel(Math.abs(delta))}`;
  text(deltaText, lineX, lineY, 38, COLORS.white, .27, .93, { bgColor: hexToRgba(COLORS.navy), bgPadding: 11 });
  text(clean(options.leftLabel, zh ? '方案 A' : 'OPTION A', 18), lx, .896, 43, COLORS.white, .40);
  text(clean(options.rightLabel, zh ? '方案 B' : 'OPTION B', 18), rx, .896, 43, COLORS.white, .40);
  pip(.5, .288, .20, Math.min(.17, .24 * aspect), false);
  return { project, firstClipId: main.id };
}
