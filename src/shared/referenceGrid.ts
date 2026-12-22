/** Reference-grid pixel measurements are stored relative to each source's short edge. */
export type ReferenceGridGeometry = 'flat' | 'floor' | 'mirrored';

export interface ReferenceGrid {
  geometry: ReferenceGridGeometry;
  featherProfile: 'original' | 'revised';
  speed: number;
  horizon: number;
  background: string;
  line: string;
  spacing: number;
  lineWidth: number;
  offsetX: number;
  offsetY: number;
  opacity: number;
  tilt: number;
}

const finite = (v: unknown, fallback: number, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
const color = (v: unknown, fallback: string): string =>
  typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v) ? v.toLowerCase() : fallback;

export const REFERENCE_GRIDS: Array<{ id: string; label: string; labelZh: string; grid: ReferenceGrid }> = [
  { id: 'diandian-flat-scroll', label: 'Scrolling square grid', labelZh: '平面滚动', grid: normalizeReferenceGrid({
    geometry: 'flat', background: '#000000', line: '#c8c8c8', spacing: 104, lineWidth: 5, opacity: .62, speed: 69,
  }) },
  { id: 'diandian-perspective-floor', label: 'Perspective floor', labelZh: '单面透视（初版）', grid: normalizeReferenceGrid({
    geometry: 'floor', background: '#000000', line: '#e0e0e0', spacing: 102, lineWidth: 4, opacity: .73, speed: 69, horizon: .63,
  }) },
  { id: 'diandian-mirrored', label: 'Mirrored 3D grid', labelZh: '双面 3D（初版）', grid: normalizeReferenceGrid({
    geometry: 'mirrored', background: '#000000', line: '#e0e0e0', spacing: 102, lineWidth: 4, opacity: .73, speed: 69, horizon: .63,
  }) },
  { id: 'diandian-perspective-floor-revised', label: 'Perspective floor revised', labelZh: '单面透视（修正）', grid: normalizeReferenceGrid({
    geometry: 'floor', featherProfile:'revised', background:'#000000',line:'#e0e0e0', spacing:102,lineWidth:4,opacity:.73,speed:69,horizon:.60,
  }) },
  { id: 'diandian-mirrored-revised', label: 'Mirrored 3D revised', labelZh: '双面 3D（修正）', grid: normalizeReferenceGrid({
    geometry:'mirrored',featherProfile:'revised',background:'#000000',line:'#e0e0e0',spacing:102,lineWidth:4,opacity:.73,speed:69,horizon:.60,
  }) },
];

export function normalizeReferenceGrid(input: Partial<ReferenceGrid> | undefined): ReferenceGrid {
  return {
    geometry: input?.geometry === 'floor' || input?.geometry === 'mirrored' ? input.geometry : 'flat',
    featherProfile: input?.featherProfile === 'revised' ? 'revised' : 'original',
    speed: finite(input?.speed, 0, -280, 280),
    horizon: finite(input?.horizon, .63, .50, .88),
    background: color(input?.background, '#101821'),
    line: color(input?.line, '#758394'),
    spacing: finite(input?.spacing, 40, 8, 280),
    lineWidth: finite(input?.lineWidth, 1, 0.25, 16),
    offsetX: finite(input?.offsetX, 0, -280, 280),
    offsetY: finite(input?.offsetY, 0, -280, 280),
    opacity: finite(input?.opacity, 0.42, 0, 1),
    tilt: finite(input?.tilt, 0, -45, 45),
  };
}

