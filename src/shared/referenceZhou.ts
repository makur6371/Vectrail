export type ZhouBackdrop = 'warm_room' | 'checker' | 'dark_repeat' | 'comic_radial';
export type ZhouReferenceKind = ZhouBackdrop | 'chapter' | 'recording_focus';

export const ZHOU_BACKDROPS = [
  { id: 'warm_room', zh: '暖房间', en: 'Warm room', a: '#654b40', b: '#bb9974' },
  { id: 'checker', zh: '灰棋盘', en: 'Gray checker', a: '#a6a7a9', b: '#b5b6b8' },
  { id: 'dark_repeat', zh: '暗纹重复', en: 'Dark repeat', a: '#16181e', b: '#242631' },
  { id: 'comic_radial', zh: '漫画放射', en: 'Comic burst', a: '#ffe462', b: '#f875ad' },
] as const;

export interface ZhouReferenceOptions {
  kind: ZhouReferenceKind;
  duration: number;
  startOffset: number;
  scale: number;
  a: string;
  b: string;
  labels: string;
  focusX: number;
  focusY: number;
  assetId?: string;
  sourceOffset: number;
}
const safeNumber = (v: unknown, fallback: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
const hex = (v: unknown, fallback: string) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : fallback;

export function normalizeZhouReference(input: Partial<ZhouReferenceOptions> = {}): ZhouReferenceOptions {
  const kind = input.kind === 'chapter' || input.kind === 'recording_focus' || ZHOU_BACKDROPS.some((x) => x.id === input.kind)
    ? input.kind! : 'warm_room';
  const palette = ZHOU_BACKDROPS.find((entry) => entry.id === kind);
  const duration = safeNumber(input.duration, kind === 'chapter' ? 6 : 3.5, kind === 'chapter' ? 3 : 1, 120);
  return {
    kind, duration,
    startOffset: safeNumber(input.startOffset, 0, 0, duration - .5),
    scale: safeNumber(input.scale, kind === 'recording_focus' ? 1.5 : 1, kind === 'recording_focus' ? 1 : .35, kind === 'recording_focus' ? 3 : 2),
    a: hex(input.a, palette?.a ?? '#ef78ac'),
    b: hex(input.b, palette?.b ?? '#544251'),
    labels: typeof input.labels === 'string' ? input.labels.replace(/[\r\n\t]/g, ' ').slice(0, 132) : '开场｜材料｜搭建｜录屏｜镜头｜字幕｜导出｜复盘',
    focusX: safeNumber(input.focusX, .55, 0, 1),
    focusY: safeNumber(input.focusY, .47, 0, 1),
    assetId: typeof input.assetId === 'string' ? input.assetId.slice(0, 128) : undefined,
    sourceOffset: safeNumber(input.sourceOffset, 0, 0, 14400),
  };
}

export function zhouChapterLabels(s: string): string[] {
  return s.split(/[|｜]/).map((part) => part.trim().slice(0, 14)).filter(Boolean).slice(0, 8);
}

export function zhouRecordingPan(x: number, y: number, zoom: number) {
  const max = (zoom - 1) / 2;
  const pan = (v: number) => Math.max(-max, Math.min(max, (.5 - v) * zoom));
  return { x: pan(x), y: pan(y) };
}

