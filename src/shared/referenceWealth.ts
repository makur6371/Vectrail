import { addTrack, cloneProject, createSolidClip, makeClipsForAsset, newId, projectDuration, snapFrame } from './project';
import type { Clip, Project, RGBA } from './types';

const white: RGBA = { r: 1, g: 1, b: 1, a: 1 };
const ink: RGBA = { r: .08, g: .09, b: .12, a: 1 };

export type WealthReferenceMode = 'sample' | 'full';

export function appendReferenceWealth(input: Project, hostId: string, evidenceId?: string, zh = true, mode: WealthReferenceMode = 'sample') {
  const full = mode === 'full';
  const [b, c, d, e, total] = full ? [5.5,11.5,18,24.5,30] : [2.2,5.3,8.4,12,12];
  if (Math.abs(input.width / input.height - 16 / 9) > .015) throw new Error(zh ? '请在 16:9 项目使用横屏数据版。' : 'Use a 16:9 project.');
  const host = input.assets.find((a) => a.id === hostId && a.kind === 'video' && a.duration >= total);
  if (!host) throw new Error(zh ? `选择至少 ${total} 秒的讲述者素材。` : `Choose at least ${total} seconds of presenter footage.`);
  const evidence = input.assets.find((a) => a.id === evidenceId && a.kind === 'image');
  const project = cloneProject(input);
  const bg = addTrack(project, 'video');
  const evidenceTrack = addTrack(project, 'video');
  const pip = addTrack(project, 'video');
  const graphics = addTrack(project, 'video');
  const caps = addTrack(project, 'video');
  const audio = addTrack(project, 'audio');
  const at = Math.ceil(projectDuration(project) * project.fps - 1e-6) / project.fps;
  const tick = (n: number) => snapFrame(n, project.fps);
  if (full) {
    for (const [i, from, to, hex] of [[0,0,b,'#182330'],[1,b,c,'#263247'],[2,c,d,'#152534'],[3,d,e,'#171f37'],[4,e,total,'#20323b']] as const) {
      const plate = createSolidClip(project,hex,at+tick(from),tick(to)-tick(from),bg.id);
      if (i) plate.transitionIn = { kind:'dissolve',duration:.22 };
    }
  } else createSolidClip(project, '#182330', at, tick(total), bg.id);
  const narration = makeClipsForAsset(project, host, at, pip.id, audio.id, 0, tick(total)).find((c) => c.kind === 'audio');
  if (narration) { delete narration.linkID; project.clips.push(narration); }
  // The evidence and comparison beats can give dense information the whole canvas;
  // keep narration independent so trimming the PiP never cuts the voice.
  const pipShots = [[0, evidence ? b : c], [d, e]];
  const visibleCircle = .24;
  const aspect = Math.max(.6, Math.min(3, host.width / host.height || 16 / 9));
  const fittedFraction = Math.min(1, aspect / (16 / 9));
  const scaledFraction = visibleCircle / Math.min(1, 1 / aspect) / fittedFraction;
  const footage = pipShots.map(([from, to]) => {
    const clip = makeClipsForAsset(project, host, at + tick(from), pip.id, audio.id, tick(from), tick(to) - tick(from))
      .find((c) => c.kind === 'video')!;
    delete clip.linkID;
    clip.transform = { scale: scaledFraction, x: .368, y: -.11, opacity: 1, rotation: 0 };
    clip.mask = { shape: 'circle', x: .5, y: .5, width: Math.min(1, 1 / aspect), height: Math.min(1, aspect),
      feather: 0, borderColor: '#ffffff', borderWidth: 6 };
    return clip;
  });
  project.clips.push(...footage);
  if (evidence) {
    const clip = makeClipsForAsset(project, evidence, at + tick(b), evidenceTrack.id, audio.id, 0, tick(c) - tick(b))[0];
    clip.transform = { scale: .81, x: 0, y: -.07, opacity: 1, rotation: 0, cornerRadius: .025 };
    project.clips.push(clip);
  }
  const card = (trackID: string, from: number, to: number, string: string, x: number, y: number, size: number, bgColor?: RGBA,
    color = white, entrance: NonNullable<Clip['text']>['entrance'] = 'none', rotation = 0) => {
    project.clips.push({ id: newId(), trackID, kind: 'text', start: at + tick(from), duration: tick(to) - tick(from),
      text: { string, x, y, size, color, bgColor, bgPadding: 15, fontName: 'Microsoft YaHei', bold: true,
        entrance, rotation, ...(trackID === caps.id ? { strokeColor: ink, strokeWidth: 3.2 } : {}) } });
  };
  card(graphics.id, 0, b, zh ? '一笔成本怎么算？' : 'How do we price it?', .33, .40, 65, { r: .68, g: .12, b: .16, a: 1 }, white, 'pop', -5);
  card(graphics.id, b, c, zh ? (evidence ? '数据来源 · 替换为你的出处' : '证据板 · 用你自己的资料') : 'Evidence · Replace with your source',
    evidence ? .5 : .31, evidence ? .76 : .38, 38, { r: .96, g: .79, b: .17, a: 1 }, ink);
  if (full) {
    card(graphics.id, c, d, zh ? 'A 方案   6 元' : 'Option A · ¥6', .23, .41, 66, { r: .95, g: .71, b: .16, a: 1 }, ink, 'slideUp');
    card(addTrack(project,'video').id, c+.36, d, zh ? 'B 方案   4 元' : 'Option B · ¥4', .50, .41, 66, { r: .19, g: .71, b: .51, a: 1 }, ink, 'slideUp');
    card(addTrack(project,'video').id, c+.89, d, zh ? '差额   2 元' : 'Difference · ¥2', .77, .41, 66, { r: .44, g: .56, b: .93, a: 1 }, ink, 'slideUp');
  } else card(graphics.id, c, d, zh ? 'A 方案  6 元     B 方案  4 元' : 'Option A: ¥6    Option B: ¥4', .5, .40, 64,
      { r: .95, g: .71, b: .16, a: 1 }, ink, 'slideUp');
  card(graphics.id, d, e, zh ? '6 元 ÷ 10 秒 = 0.60 元/秒' : '¥6 ÷ 10s = ¥0.60/s', .33, .40, 56, { r: .19, g: .42, b: .77, a: 1 }, white, 'pop');
  for (const [from, to, cn, en] of [
    [0, b, '先明确用哪个口径', 'First choose a fair benchmark'],
    [b, c, '让观众看到数据出处', 'Show where the numbers came from'],
    [c, d, '同一单位才能比', 'Compare like for like'],
    [d, e, '再把总价换成每秒成本', 'Convert the total into cost per second'],
  ] as const) card(caps.id, from, to, zh ? cn : en, .5, .92, 48);
  if (full) {
    const progress = addTrack(project, 'video');
    [[0,b,'01'],[b,c,'02'],[c,d,'03'],[d,e,'04'],[e,total,'05']].forEach(([from,to,label])=>
      card(progress.id, Number(from),Number(to),String(label)+' / 05',.08,.08,32,{ r: .19,g: .42,b: .77,a: 1 }));
    card(graphics.id,e,total,zh ? '同口径比较，才知道省多少' : 'Compare like for like',.5,.43,63,{r:.12,g:.48,b:.42,a:1},white,'slideUp');
    card(caps.id,e,total,zh ? '把这条换成你的最终结论' : 'Replace with your final finding',.5,.92,48);
  }
  return { project, firstClipId: footage[0].id };
}

