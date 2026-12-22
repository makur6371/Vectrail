import { addTrack, cloneProject, hexToRgba, makeClipsForAsset, newId, projectDuration, snapFrame } from './project';
import type { Clip, MediaAsset, Project } from './types';

export interface SuperDouOptions {
  kind: 'paragraph' | 'comparison';
  title?: string;
  duration?: number;
  start?: number;
  leftAssetId?: string;
  rightAssetId?: string;
  leftLabel?: string;
  rightLabel?: string;
}
type Window = { x: number; y: number; w: number; h: number };
const paper = '#f5f3ef', panel = '#fffdf9', ink = '#17171b', red = '#c42729', shade = '#e9e6e1';

function clean(s: string | undefined, fallback: string, length: number) {
  const normalized = s?.replace(/\s+/g, ' ').trim() || fallback;
  return Array.from(normalized).slice(0, length).join('');
}

/** Uses native editable solids, text, and media. The two preview panes never add source audio. */
export function appendSuperDouTemplate(input: Project, options: SuperDouOptions, zh = true): { project: Project; firstClipId: string } {
  const project = cloneProject(input);
  const tick = (s: number) => snapFrame(s, project.fps);
  const start = typeof options.start === 'number' && Number.isFinite(options.start)
    ? tick(Math.max(0, options.start))
    : Math.ceil(projectDuration(project) * project.fps - 1e-6) / project.fps;
  const requested = typeof options.duration === 'number' && Number.isFinite(options.duration) ? options.duration : 4;
  const duration = tick(Math.max(1, Math.min(30, requested)));
  const vertical = project.width / project.height < 1;
  const comparison = options.kind === 'comparison';
  const source = (id?: string): MediaAsset | undefined => project.assets.find(a => a.id === id && (a.kind === 'image' || a.kind === 'video'));
  const left = source(options.leftAssetId);
  const right = source(options.rightAssetId);
  const track = () => addTrack(project, 'video').id;
  const delay = (s: number) => Math.min(duration - tick(.5), tick(s));
  const layer = (kind: Clip['kind'], from = 0): Clip => {
    const clip: Clip = { id: newId(), trackID: track(), kind, start: start + from, duration: duration - from };
    project.clips.push(clip);
    return clip;
  };
  const box = (b: Window, color: string, from = 0) => {
    const clip = layer('solid', from);
    clip.color = hexToRgba(color)!;
    clip.transform = { x: b.x - .5, y: b.y - .5, scale: 1, scaleX: b.w, scaleY: b.h, opacity: 1, rotation: 0 };
    return clip;
  };
  const text = (string: string, x: number, y: number, nominal: number, color: string, maxWidth: number, from = 0): Clip => {
    const clip = layer('text', from);
    const em = Array.from(string).reduce((n, c) => n + (/[^\u0000-\u00ff]/u.test(c) ? 1.1 : .78), 0);
    const size = Math.min(nominal, project.width / project.height * 1080 * maxWidth / Math.max(1, em));
    clip.text = {
      string, x, y, size, fontName: 'Microsoft YaHei', bold: true,
      color: hexToRgba(color)!, entrance: from > 0 ? 'fade' : 'none',
    };
    return clip;
  };
  const mediaWindow = (asset: MediaAsset | undefined, b: Window, placeholder: string, from: number) => {
    box(b, '#25262b', from);
    if (!asset || !(asset.width > 0) || !(asset.height > 0)) {
      text(placeholder, b.x, b.y, 29, '#ffffff', b.w * .86, from);
      return;
    }
    const aspect = asset.width / asset.height;
    const fitW = Math.min(project.width, project.height * aspect);
    const fitH = fitW / aspect;
    const scale = Math.min(b.w * project.width / fitW, b.h * project.height / fitH) * .98;
    const targetTrack = track();
    const frames = asset.kind === 'image' ? Math.round((duration - from) * project.fps)
      : Math.min(Math.round((duration - from) * project.fps), Math.floor(asset.duration * project.fps + 1e-7));
    // Keep a short source editable and freeze its last decoded frame rather than reading past EOF.
    if (!(frames >= 1)) {
      text(placeholder, b.x, b.y, 29, '#ffffff', b.w * .86, from);
      return;
    }
    const transform = { x: b.x - .5, y: b.y - .5, scale, rotation: 0, opacity: 1 };
    const visualDuration = frames / project.fps;
    const visual = makeClipsForAsset(project, asset, start + from, targetTrack, project.audioTracks[0]?.id ?? '', 0, visualDuration)
      .find(c => c.kind !== 'audio')!;
    visual.transform = transform;
    delete visual.linkID;
    project.clips.push(visual);
    const remain = tick(duration - from - visualDuration);
    if (remain >= 1 / project.fps - 1e-7) {
      project.clips.push({ ...visual, id: newId(), start: start + from + visualDuration, duration: remain,
        sourceStart: Math.max(0, (frames - 1) / project.fps), freeze: true });
    }
  };
  box({ x: .5, y: .5, w: 1, h: 1 }, paper);
  box({ x: .5, y: .106, w: .86, h: .005 }, red);
  const title = clean(options.title, comparison ? (zh ? '剪辑效果对照' : 'Edit comparison') : (zh ? '一句话，讲清这段' : 'Explain the next beat'), 36);
  const main = text(title, .5, .181, vertical ? 57 : 65, ink, .82, delay(.08));

  const card = (b: Window, label: string, asset: MediaAsset | undefined, from: number, active: boolean) => {
    box({ ...b, x: b.x + .005, y: b.y + .007 }, active ? red : ink, from);
    box(b, active ? red : ink, from);
    box({ ...b, w: b.w - .005, h: b.h - .007 }, panel, from);
    const top = b.y - b.h / 2;
    const head = vertical && comparison ? .062 : .09;
    box({ x: b.x, y: top + head, w: b.w - .035, h: .002 }, active ? red : shade, from);
    const abbreviated = vertical && !comparison && b.w < .50;
    text(label, b.x, top + head * .52, abbreviated ? 27 : 35, active ? red : ink, b.w - .04, from);
    const inner = { x: b.x, y: b.y + head / 2, w: b.w - .035, h: b.h - head - .03 };
    mediaWindow(asset, inner, zh ? '替换为你的素材' : 'Replace with your media', delay(from + .07));
  };

  if (comparison) {
    const a = vertical ? { x: .5, y: .398, w: .84, h: .31 } : { x: .272, y: .56, w: .428, h: .60 };
    const b = vertical ? { x: .5, y: .75, w: .84, h: .31 } : { ...a, x: .728 };
    const labelA = clean(options.leftLabel, zh ? '01  原片' : '01  ORIGINAL', 22);
    const labelB = clean(options.rightLabel, zh ? '02  套用后' : '02  APPLIED', 22);
    // Equal pane media onset makes the clips directly comparable even if they carry the same source.
    card(a, labelA, left, delay(.16), false);
    card(b, labelB, right, delay(.16), true);
  } else if (right) {
    const a = { x: .272, y: .55, w: .428, h: .60 };
    const b = { ...a, x: .728 };
    card(a, clean(options.leftLabel, zh ? '01  画面' : '01  VISUAL', 22), left, delay(.14), true);
    card(b, clean(options.rightLabel, zh ? '02  补充' : '02  SUPPORT', 22), right, delay(.26), false);
  } else {
    card({ x: .5, y: .55, w: .84, h: .60 }, clean(options.leftLabel, zh ? '01  段落卡片' : '01  PARAGRAPH CARD', 22),
      left, delay(.14), true);
  }
  return { project, firstClipId: main.id };
}
