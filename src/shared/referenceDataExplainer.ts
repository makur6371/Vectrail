import { addTrack, cloneProject, hexToRgba, makeClipsForAsset, newId, projectDuration, snapFrame } from './project';
import type { Clip, Project, TextStyle } from './types';

export const DATA_EXPLAINER_ID = 'data_explainer';
export const DATA_COLORS = { bg: '#10232D', panel: '#1A3541', line: '#365562', cream: '#F4F5EA', muted: '#ADC3CC', mint: '#77E9BC', gold: '#FFC76E' };

export interface DataExplainerOptions {
  title?: string; labels?: [string?, string?]; values?: [number?, number?]; colors?: [string?, string?];
  duration?: number; start?: number; presenterAssetId?: string;
}
const bounded = (v: number | undefined, fallback: number, lo: number, hi: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;
const clean = (v: string | undefined, f: string, n: number) => Array.from(v?.replace(/\s+/g, ' ').trim() || f).slice(0, n).join('');
const color = (v: string | undefined, f: string) => v && /^#[a-f0-9]{6}$/i.test(v) ? v : f;
const fmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

export function dataExplainerScene(options: DataExplainerOptions, width: number, height: number, fps = 30, zh = true) {
  const tick = (s: number) => snapFrame(s, fps);
  const duration = tick(bounded(options.duration, 5, 2, 30));
  const aspect = width / height;
  const tall = aspect <= .85;
  const title = clean(options.title, zh ? '同一预算，两种结果' : 'Same budget, two outcomes', 32);
  const numbers = [bounded(options.values?.[0], 36, 0, 99999999), bounded(options.values?.[1], 62, 0, 99999999)];
  const barLeft = tall ? .36 : .40;
  const barRight = .92;
  const panelW = barRight - barLeft;
  const baseline = .65, maxH = .28;
  const travel = Math.max(1 / fps, tick(Math.min(.48, duration * .13)));
  const bars = numbers.map((value, i) => ({
    center: barLeft + panelW * (i ? .72 : .28),
    width: panelW * .22,
    height: value === 0 ? 0 : Math.max(.005, maxH * value / Math.max(1, ...numbers)),
    color: color(options.colors?.[i], i ? DATA_COLORS.gold : DATA_COLORS.mint),
    label: clean(options.labels?.[i], zh ? (i ? '方案 B' : '方案 A') : (i ? 'Option B' : 'Option A'), 16),
    value: fmt.format(value),
    at: tick(duration * (i ? .36 : .16)),
  }));
  const captionAt = bars[1].at + travel;
  const rawDelta = Math.round((numbers[1] - numbers[0]) * 100) / 100;
  const delta = rawDelta === 0 ? '0' : (rawDelta > 0 ? '+' : '−') + fmt.format(Math.abs(rawDelta));
  const diameter = Math.min(width * .24, height * .30);
  return { title, duration, aspect, bars, barLeft, barRight, panelW, baseline, travel, captionAt, delta,
    presenter: { x: .195, y: .64, w: diameter / width, h: diameter / height } };
}
export const dataTextSize = (s: string, aspect: number, width: number, max: number) =>
  Math.min(max, aspect * 1080 * width / Math.max(1, [...s].reduce((n, ch) => n + (/[^\x00-\xff]/.test(ch) ? 1.08 : /[,. ]/.test(ch) ? .41 : .72), 0)));

export function appendDataExplainer(input: Project, options: DataExplainerOptions, zh = true): { project: Project; firstClipId: string } {
  const p = cloneProject(input), { width, height, fps } = p;
  const s = dataExplainerScene(options, width, height, fps, zh), c = DATA_COLORS;
  const start = snapFrame(typeof options.start === 'number' && Number.isFinite(options.start) ? Math.max(0, options.start) : Math.ceil(projectDuration(p) * fps - 1e-6) / fps, fps);
  const layer = (kind: Clip['kind'], at = 0) => {
    const clip: Clip = { id: newId(), trackID: addTrack(p, 'video').id, kind, start: start + at, duration: s.duration - at };
    p.clips.push(clip);
    return clip;
  };
  const rect = (x: number, y: number, w: number, h: number, tone: string, at = 0) => {
    const clip = layer('solid', at);
    clip.transform = { x: x - .5, y: y - .5, scale: 1, scaleX: w, scaleY: h };
    clip.color = hexToRgba(tone)!;
    return clip;
  };
  const label = (string: string, x: number, y: number, w: number, max: number, tone: string, at = 0, details: Partial<TextStyle> = {}) => {
    const clip = layer('text', at);
    clip.text = { string, x, y, size: dataTextSize(string, s.aspect, w, max), fontName: 'Microsoft YaHei', bold: true,
      color: hexToRgba(tone)!, ...details };
    return clip;
  };
  const mid = (s.barLeft + s.barRight) / 2;
  rect(.5,.5,1,1,c.bg);
  rect(.5,.24,.86,.002,c.line);
  rect(mid,.53,s.panelW,.46,c.panel);
  label(zh ? '数据讲解 / 01' : 'DATA EXPLAINER / 01',.5,.095,.75,24,c.mint);
  const title = label(s.title,.5,.167,.84,62,c.cream);
  for (const row of [.36,.45,.54]) rect(mid,row,s.panelW*.86,.002,c.line);
  for (const bar of s.bars) {
    if (!bar.height) continue;
    const clip = rect(bar.center,s.baseline - bar.height / 2,bar.width,bar.height,bar.color,bar.at);
    clip.transform!.keyframes = [
      {time:0,y:s.baseline + bar.height / 2 - .5,easing:'smooth'},
      {time:s.travel,y:s.baseline - bar.height / 2 - .5},
    ];
  }
  // The bars slide up behind this fixed shelf, so the bottoms stay anchored in both preview and native export.
  rect(mid,.765,s.panelW,.23,c.panel);
  rect(mid,s.baseline,s.panelW*.86,.003,c.muted);
  for (const bar of s.bars) {
    label(bar.label,bar.center,.705,s.panelW*.41,34,c.muted);
    label(bar.value,bar.center,s.baseline-bar.height-.033,s.panelW*.35,56,bar.color,bar.at+s.travel);
  }
  rect(.5,.905,.86,.105,c.panel);
  const a = p.assets.find(a => a.id === options.presenterAssetId && a.kind !== 'audio' && a.width > 0 && a.height > 0);
  if (a) {
    const frameCount = Math.floor(a.duration * fps + 1e-7);
    if (a.kind === 'image' || frameCount > 0) {
      const {x,y,w} = s.presenter;
      const ratio = a.width / a.height;
      const cw = Math.min(1, 1 / ratio), ch = Math.min(1, ratio);
      const track = addTrack(p,'video').id;
      const length = a.kind === 'image' ? s.duration : Math.min(s.duration, frameCount / fps);
      const clip = makeClipsForAsset(p,a,start,track,p.audioTracks[0]?.id ?? '',0,length).find(c => c.kind !== 'audio');
      if (clip) {
        delete clip.linkID;
        clip.transform = { x:x-.5, y:y-.5, scale:w*width / Math.min(width,height),
          cropLeft:(1-cw)/2,cropRight:(1-cw)/2,cropTop:(1-ch)/2,cropBottom:(1-ch)/2 };
        clip.mask = { shape:'circle',x:.5,y:.5,width:1,height:1,feather:.001,borderWidth:3,borderColor:c.cream };
        p.clips.push(clip);
        if (length + .5 / fps < s.duration) p.clips.push({ ...clip, id:newId(), start:start+length,
          duration:s.duration-length, sourceStart:Math.max(0,length-1/fps), freeze:true });
      }
    }
  }
  label(zh ? '两组之差' : 'DIFFERENCE',.28,.905,.26,32,c.muted);
  label(s.delta,.68,.905,.40,56,c.gold,s.captionAt);
  return {project:p,firstClipId:title.id};
}

