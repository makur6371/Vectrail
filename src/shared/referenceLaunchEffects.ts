export interface ReferencePointerOptions {
  anchorX: number; anchorY: number; size: number; accent: string;
  trigger: number; duration: number; value: string; label: string;
  moveEnabled: boolean; endAnchorX: number; endAnchorY: number; moveStart: number; moveEnd: number;
}
export type ReferenceTitleVariant = 'version' | 'price' | 'short';
export interface ReferenceTitleOptions {
  variant: ReferenceTitleVariant; title: string; unit: string; x: number; y: number; size: number; depth: number; duration: number;
  face: string; extrusion: string;
  foregroundId?: string; foregroundMask: 'alpha' | 'circle' | 'rect';
  fgX: number; fgY: number; fgSize: number; foregroundOffset: number;
}
function finite(v: unknown, fallback: number, low: number, high: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(low, Math.min(high, v)) : fallback;
}
function color(v: unknown, fallback: string): string {
  return typeof v === 'string' && /^#[a-f\d]{6}$/i.test(v) ? v.toLowerCase() : fallback;
}
function label(v: unknown, fallback: string, max: number): string {
  return typeof v === 'string' ? (v.replace(/[\r\n\t]/g, ' ').trim() || fallback).slice(0, max) : fallback;
}
export function normalizeReferencePointer(input?: Partial<ReferencePointerOptions>): ReferencePointerOptions {
  const duration = finite(input?.duration, 3.8, 1, 15);
  const trigger = finite(input?.trigger, .4, 0, duration - .5);
  const available = duration - trigger;
  const moveStart = finite(input?.moveStart, Math.min(.48, available - .15), 0, available - .13);
  const moveEnd = finite(input?.moveEnd, Math.min(1.8, available - .025), moveStart + .105, available - .024);
  return {
    anchorX: finite(input?.anchorX, .66, .06, .94), anchorY: finite(input?.anchorY, .51, .06, .94),
    size: finite(input?.size, .13, .03, .4), accent: color(input?.accent, '#6cf4a6'),
    trigger, duration, moveEnabled: input?.moveEnabled === true, moveStart, moveEnd,
    endAnchorX: finite(input?.endAnchorX, .79, .06, .94), endAnchorY: finite(input?.endAnchorY, .59, .06, .94),
    value: label(input?.value, '+64%', 14), label: label(input?.label, '指标变化', 20),
  };
}
const TITLE_STYLES = {
  version: { title: '3.0', unit: '', x: .5, y: .245, size: 470, depth: .043, face: '#87f9b6', extrusion: '#157047' },
  price: { title: '299', unit: '元', x: .5, y: .261, size: 364, depth: .023, face: '#ffe186', extrusion: '#92531a' },
  short: { title: '剪辑开场', unit: '', x: .5, y: .253, size: 292, depth: .017, face: '#b0f6ff', extrusion: '#126979' },
} satisfies Record<ReferenceTitleVariant, Pick<ReferenceTitleOptions, 'title' | 'unit' | 'x' | 'y' | 'size' | 'depth' | 'face' | 'extrusion'>>;

export function normalizeReferenceTitle(input?: Partial<ReferenceTitleOptions>): ReferenceTitleOptions {
  const variant = input?.variant === 'price' || input?.variant === 'short' ? input.variant : 'version';
  const style = TITLE_STYLES[variant];
  return {
    variant, title: label(input?.title, style.title, variant === 'short' ? 6 : 10),
    unit: variant === 'price' ? (typeof input?.unit === 'string' ? input.unit.trim().slice(0, 4) : style.unit) : '',
    x: finite(input?.x, style.x, .05, .95), y: finite(input?.y, style.y, .05, .95),
    size: finite(input?.size, style.size, 35, 650), depth: finite(input?.depth, style.depth, 0, .08),
    face: color(input?.face, style.face), extrusion: color(input?.extrusion, style.extrusion),
    duration: finite(input?.duration, 2.6, .7, 15),
    foregroundId: typeof input?.foregroundId === 'string' ? input.foregroundId.slice(0, 128) : undefined,
    foregroundMask: input?.foregroundMask === 'circle' || input?.foregroundMask === 'rect' ? input.foregroundMask : 'alpha',
    fgX: finite(input?.fgX, .5, .05, .95), fgY: finite(input?.fgY, .5, .05, .95),
    fgSize: finite(input?.fgSize, 1, .08, 2.5),
    foregroundOffset: finite(input?.foregroundOffset, 0, 0, 3600),
  };
}

const titleEmWidth = (s: string) => Array.from(s).reduce((total, ch) => total + (
  /[^\u0000-\u00ff]/u.test(ch) ? 1.04 : /[.,:!'\x20]/.test(ch) ? .34 :
    /[0-9]/.test(ch) ? .67 : /[MW@]/.test(ch) ? 1.02 : .73
), 0);

/** Conservative width estimate for Microsoft YaHei Bold on the Windows compositor/drawtext path. */
export function layoutReferenceTitle(opts: ReferenceTitleOptions, width: number, height: number) {
  const aspect = Math.max(.1, width / Math.max(1, height));
  const unitRatio = opts.variant === 'price' && opts.unit ? .34 : 0;
  const gapEm = unitRatio ? .12 : 0;
  const digitsEm = titleEmWidth(opts.title);
  const unitEm = titleEmWidth(opts.unit) * unitRatio;
  const totalEm = Math.max(.2, digitsEm + gapEm + unitEm);
  const dx = opts.depth * .77;
  const safeMargin = opts.variant === 'version' ? .04 : .055;
  const heightBound = Math.max(11, (opts.y - .035) * 1080 * 2);
  const size = Math.min(opts.size, (1 - 2 * safeMargin - dx - .018) * aspect * 1080 / totalEm, heightBound);
  const factor = size / 1080 / aspect;
  const totalW = totalEm * factor;
  const groupX = Math.max(safeMargin + totalW / 2, Math.min(1 - safeMargin - dx - totalW / 2, opts.x));
  const y = Math.max(.045 + size / 2160, Math.min(.94 - opts.depth - size / 2160, opts.y));
  const titleX = groupX - totalW / 2 + digitsEm * factor / 2;
  const unitX = groupX + totalW / 2 - unitEm * factor / 2;
  return { size, x: titleX, y, unitX, unitY: Math.min(.94, y + size / 1080 * .23), unitSize: size * unitRatio, totalW };
}

