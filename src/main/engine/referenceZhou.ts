import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { getDurableDataDir } from './ffmpeg';
import { encodeRgbaPng } from './boardGenerator';
import { addTrack, makeClipsForAsset, newId, snapFrame } from '../../shared/project';
import { normalizeZhouReference, zhouChapterLabels, zhouRecordingPan, type ZhouReferenceOptions } from '../../shared/referenceZhou';
import type { ProjectStore } from '../state';
import type { Clip, MediaAsset, Project, RGBA } from '../../shared/types';

type Rgb = [number, number, number];
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const mix = (a: Rgb, b: Rgb, q: number): Rgb => a.map((v, i) => Math.round(v * (1 - q) + b[i] * q)) as Rgb;
const rgba = (hex: string, a = 1): RGBA => {
  const [r, g, b] = rgb(hex);
  return { r: r / 255, g: g / 255, b: b / 255, a };
};
const inBox = (x: number, y: number, l: number, t: number, w: number, h: number) => x >= l && x <= l + w && y >= t && y <= t + h;
const inOval = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) =>
  ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;

function raster(width: number, height: number, draw: (u: number, v: number) => [number, number, number, number?]) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0, k = 0; y < height; y++) {
    for (let x = 0; x < width; x++, k += 4) {
      const p = draw((x + .5) / width, (y + .5) / height);
      data[k] = p[0]; data[k+1] = p[1]; data[k+2] = p[2]; data[k+3] = p[3] ?? 255;
    }
  }
  return encodeRgbaPng(width, height, data);
}

export function renderZhouBackdrop(width: number, height: number, opts: ZhouReferenceOptions): Buffer {
  const a = rgb(opts.a);
  const b = rgb(opts.b);
  const aspect = width / height;
  return raster(width, height, (u, v) => {
    if (opts.kind === 'checker') {
      const nx = Math.floor(u * 28 * opts.scale);
      const ny = Math.floor(v * 28 * opts.scale / aspect);
      return (nx + ny) % 2 ? b : a;
    }
    if (opts.kind === 'dark_repeat') {
      const px = u * 11 * opts.scale;
      const py = v * 11 * opts.scale / aspect;
      const lx = ((px + Math.floor(py) * .5) % 1 + 1) % 1;
      const ly = py % 1;
      // Original side-facing kitten silhouette, not the source's image or mascot.
      const body = inOval(lx, ly, .51, .61, .24, .147);
      const head = inOval(lx, ly, .66, .45, .13, .13);
      const ears = (lx >= .55 && lx <= .76 && ly > .26 && ly < .44 &&
        (ly - .24 > Math.abs(lx - .595) * 1.9 || ly - .25 > Math.abs(lx - .73) * 1.95));
      const tailArc = Math.abs(Math.hypot((lx - .25) * 1.03, (ly - .53) * 1.3) - .12) < .022 && lx < .33;
      return mix(a, b, Math.min(.92, (body || head || ears || tailArc ? .80 : 0) +
        Math.max(0, 1 - Math.hypot(u - .42, v - .46) * 1.7) * .12));
    }
    if (opts.kind === 'comic_radial') {
      const x = (u - .5) * aspect;
      const y = v - .5;
      const r = Math.hypot(x, y);
      const angle = Math.atan2(y, x);
      const bands = 46 * opts.scale;
      const f = (angle + Math.PI) * bands / (2 * Math.PI);
      const k = Math.floor(f);
      const frac = Math.abs(f % 1 - .5);
      const hash = Math.sin(k * 12.9898) * 43758.5453;
      const seed = hash - Math.floor(hash);
      const onset = .23 + .27 * seed;
      const edge = .024 + .13 * clamp((r - onset) * 2.9) * (.5 + seed);
      const ink = r > onset && frac < edge;
      const glow = clamp(1 - r * 1.5);
      return ink ? b : mix(a, [255, 251, 240], glow * .22);
    }
    // Original illustrated warm study. Replace with your own room still for photographic likeness.
    let out = mix(a, b, clamp(.67 - u * .18 - v * .44 + .19 * Math.exp(-((u - .3) ** 2) * 13)));
    if (inBox(u,v,.104,.15,.22,.37)) out = mix(out,[172,209,221],.67);
    if (inBox(u,v,.116,.17,.196,.333)) out = mix(out,[187,215,223],.75);
    if (inBox(u,v,.207,.17,.008,.333) || inBox(u,v,.116,.315,.196,.012)) out = [123,148,147];
    if (inBox(u,v,.02,.50,.30,.025) || inBox(u,v,.04,.66,.31,.032)) out = [93,63,55];
    if (inBox(u,v,.05,.527,.27,.132)) {
      const k = Math.floor((u-.05)*55) + (v < .6 ? 0 : 1);
      const colors: Rgb[] = [[148,109,84],[187,147,112],[93,96,102],[154,160,139],[195,173,132]];
      if (v > .535 + .020 * (k % 4) && u * 55 % 1 < .84) out = colors[k % colors.length];
    }
    if (inBox(u,v,.204,.46,.162,.145)) out = [28,35,40];
    if (inBox(u,v,.212,.469,.145,.121)) out = mix([64,99,114],[111,152,157],clamp((.62-v)*6));
    if (inBox(u,v,.275,.606,.022,.053)) out = [56,59,59];
    if (v >= .776) out = mix([117,76,58],[143,101,73],clamp(.55 + .10 * Math.sin(v * 82) - .23 * u));
    if (inBox(u,v,.733,.663,.084,.111)) out = [159,108,82];
    if (inOval(u,v,.772,.662,.043,.015)) out = [99,73,58];
    for (const [x,y,rx,ry] of [[.728,.57,.028,.055],[.78,.52,.02,.082],[.822,.57,.026,.068],[.746,.51,.019,.073]]) {
      if (inOval(u,v,x,y,rx,ry)) out = mix(out,[56,89,72],.83);
    }
    if (inBox(u,v,.854,.737,.042,.050) || inOval(u,v,.883,.738,.03,.010)) out = [210,191,160];
    return mix(out,[33,28,31],.21*clamp(Math.hypot((u-.46)*1.14,(v-.50)*.89)));
  });
}

function renderChapterBoard(n: number, index: number, accent: string, inactive: string, overview: boolean) {
  const a = rgb(accent), b = rgb(inactive);
  return raster(920, overview ? 120 : 28, (u, v) => {
    const band = Math.min(n - 1, Math.floor(u * n));
    const local = u * n - band;
    if (overview) {
      if (v > .53 && v < .57) return [...mix(a,[248,225,239],.28),220];
      if (local > .16 && local < .84 && v > .15 && v < .85) {
        return [...(band === index ? a : mix(a,[252,234,244],.54)),248];
      }
      return [0,0,0,0];
    }
    if (local < .032 || local > .968 || v < .13 || v > .87) return [0,0,0,0];
    return [...(band === index ? a : band < index ? mix(a,[255,237,245],.66) : b),245];
  });
}

function pngCache(name: string, params: unknown, draw: () => Buffer) {
  const key = createHash('sha256').update(JSON.stringify(params)).digest('hex').slice(0,16);
  const file = path.join(getDurableDataDir('Boards'), 'zhou-' + name + '-v1-' + key + '.png');
  if (!fs.existsSync(file)) fs.writeFileSync(file, draw());
  return file;
}
const zhNames: Record<string,string> = {
  warm_room:'暖房间（原创插画）', checker:'灰棋盘', dark_repeat:'暗底重复猫纹', comic_radial:'漫画放射背景',
};

function addText(p: Project, trackId: string, start: number, dur: number, string: string,
  x: number, y: number, size: number, color: RGBA, bgColor?: RGBA): Clip {
  const c: Clip = { id: newId(), trackID: trackId, start, duration: dur, kind:'text',
    text: { string, x, y, size, color, bgColor, bgPadding: 11, fontName: 'Microsoft YaHei', bold: true, entrance:'none' } };
  p.clips.push(c);
  return c;
}

function image(p: Project, src: MediaAsset, track: string, start: number, duration: number, offset = 0) {
  const c = makeClipsForAsset(p, src, start, track, (p.audioTracks[0] ?? addTrack(p,'audio')).id, offset, duration)
    .find((layer) => layer.kind !== 'audio');
  if (!c) throw new Error('Could not place the visual layer.');
  delete c.linkID;
  p.clips.push(c);
  return c;
}

export function previewZhouBackdrop(width: number, height: number, input: Partial<ZhouReferenceOptions>) {
  return renderZhouBackdrop(width,height,normalizeZhouReference(input));
}

export async function applyZhouReference(store: ProjectStore, input: Partial<ZhouReferenceOptions>) {
  const o = normalizeZhouReference(input);
  const at = store.playhead;
  const p = store.project;
  const ids = zhouChapterLabels(o.labels);
  let assets: MediaAsset[] = [];
  const chosen = o.assetId ? p.assets.find((asset) => asset.id === o.assetId && asset.kind !== 'audio') : undefined;
  if (o.kind === 'recording_focus' && !chosen) throw new Error('请选择一个已导入的录屏素材。');
  if (o.kind === 'chapter') {
    if (ids.length < 2) throw new Error('至少填写两章，用「｜」分开。');
    const files = [-1, ...ids.map((_,i) => i)].map((i) => pngCache('chapter',[ids.length,i,o.a,o.b],() =>
      renderChapterBoard(ids.length,Math.max(i,0),o.a,o.b,i === -1)));
    assets = await store.importFiles(files);
    if (assets.length !== files.length) throw new Error('章节预览图层缺失。');
  } else if (o.kind !== 'recording_focus' && !chosen) {
    const size = Math.min(1,1920/Math.max(p.width,p.height));
    const width = Math.max(2,Math.round(p.width*size)), height = Math.max(2,Math.round(p.height*size));
    const file = pngCache('backdrop',[o.kind,width,height,o.scale,o.a,o.b],() => renderZhouBackdrop(width,height,o));
    assets = await store.importFiles([file]);
    if (!assets[0]) throw new Error('背景未能导入。');
  }
  let clipId = '';
  store.mutate((draft) => {
    if (chosen && !draft.assets.some((asset) => asset.id === chosen.id)) throw new Error('所选素材已不在项目里。');
    const frame = (t: number) => snapFrame(t,draft.fps);
    const start = frame(at);
    if (o.kind === 'chapter') {
      const track = addTrack(draft,'video');
      const textTrack = addTrack(draft,'video');
      const numbers = ids.map(() => addTrack(draft,'video'));
      const intro = frame(Math.min(1.1,o.duration*.19));
      const overview = image(draft,assets[0],track.id,start,intro);
      const overviewFit = Math.min(draft.width,draft.height * 920 / 120);
      overview.transform = { x:0,y:-.03, scale:draft.width*.85/overviewFit,opacity:1,rotation:0 };
      clipId = overview.id;
      for (let i=0;i<ids.length;i++) addText(draft,numbers[i].id,start,intro,String(i+1).padStart(2,'0'),.075 + .85*(i+.5)/ids.length,.48,42,rgba('#382338'));
      for (let i=0;i<ids.length;i++) {
        const t0 = frame(intro+(o.duration-intro)*i/ids.length);
        const t1 = frame(intro+(o.duration-intro)*(i+1)/ids.length);
        const c = image(draft,assets[i+1],track.id,start+t0,t1-t0);
        const fit = Math.min(draft.width,draft.height * 920 / 28);
        c.transform = { x:0,y:-.455,scale:draft.width*.91/fit,opacity:1,rotation:0 };
        addText(draft,textTrack.id,start+t0,t1-t0,String(i+1).padStart(2,'0') + '  ' + ids[i],
          Math.min(.42,.103+ids[i].length*.009),.10,29,rgba('#fff5fb'),rgba(o.a,.63));
      }
    } else if (o.kind === 'recording_focus') {
      const src = chosen!;
      const duration = frame(Math.min(o.duration,src.kind === 'video' ? src.duration - o.sourceOffset : o.duration));
      if (duration < .3) throw new Error('所选录屏的素材起点太晚，没有足够画面。');
      const offset = Math.min(frame(o.startOffset),duration - .25);
      const stage = addTrack(draft,'video');
      const labels = addTrack(draft,'video');
      if (offset > .03) {
        const source = image(draft,src,stage.id,start,offset,o.sourceOffset);
        source.transform = { x:0,y:.01,scale:.83,opacity:1,rotation:0,cornerRadius: .015,borderWidth:3,borderColor:o.a };
      }
      const t0 = start+offset;
      // Viewport capture with gradual set of small constant-scale edits avoids export magnification instability.
      const zoom = Math.min(1.32,o.scale);
      const pan = zhouRecordingPan(o.focusX,o.focusY,zoom);
      const focusLength = duration-offset;
      const lead = Math.min(focusLength*.35,.30);
      let advanced = 0;
      const count = lead>.125 ? 3 : 1;
      for (let i=0;i<count;i++) {
        const end = i===count-1 ? focusLength : frame(lead*(i+1)/count);
        const sub = image(draft,src,stage.id,t0+advanced,end-advanced,o.sourceOffset+offset+advanced);
        const q = (i+1)/count;
        const k = q*q*(3-2*q);
        sub.transform = { x:pan.x*k*.42,y:.01+pan.y*k*.42,scale:.83* (1+(zoom-1)*k*.38),opacity:1,rotation:0,
          cornerRadius:.014,borderWidth:3,borderColor:o.a };
        clipId = sub.id;
        advanced = end;
      }
      addText(draft,labels.id,t0,focusLength,(o.labels.split(/[|｜]/)[0]||'本步操作').trim().slice(0,14),.50,.84,33,rgba('#fff7fc'),rgba(o.a,.80));
    } else {
      const source = chosen ?? assets[0];
      if (!source) throw new Error('找不到背景素材。');
      const duration = frame(Math.min(o.duration,source.kind === 'video' ? source.duration-o.sourceOffset : o.duration));
      if (duration < .25) throw new Error('素材剩余时长不足。');
      const bg = addTrack(draft,'video');
      draft.videoTracks.pop();
      draft.videoTracks.unshift(bg);
      if (!chosen) {
        const a = draft.assets.find((asset) => asset.id === source.id);
        if (a) a.name = zhNames[o.kind] ?? '背景';
      }
      clipId = image(draft,source,bg.id,start,duration,o.sourceOffset).id;
    }
  },true);
  return { snapshot:store.snapshot(),clipId };
}

