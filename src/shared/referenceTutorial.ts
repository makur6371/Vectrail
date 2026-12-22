import { addTrack, cloneProject, makeClipsForAsset, newId, projectDuration, snapFrame } from './project';
import type { Clip, Project } from './types';

export const REFERENCE_TUTORIAL_DURATION = 11;
export const REFERENCE_TUTORIAL_SCREEN = 4.6;
const shots = [
  { start: 0, end: 3.2, source: 'host', text: '先把素材放进节点图' },
  { start: 3.2, end: 7.8, source: 'screen', text: '把参考素材连到视频节点' },
  { start: 7.8, end: 11, source: 'host', text: '最后检查每条线有没有接对' },
] as const;

/** Appends an 11-second editable tutorial beat without touching existing tracks. */
export function appendReferenceTutorial(input: Project, hostId: string, screenId: string, zh = true) {
  if (Math.abs(input.width / input.height - 16 / 9) > .015) {
    throw new Error(zh ? '这套参考是横屏，请在 16:9 项目里套用。' : 'This reference uses a 16:9 project.');
  }
  const host = input.assets.find((a) => a.id === hostId && a.kind === 'video' && a.duration >= REFERENCE_TUTORIAL_DURATION);
  const screen = input.assets.find((a) => a.id === screenId && a.kind === 'video' && a.duration >= REFERENCE_TUTORIAL_SCREEN);
  if (!host || !screen || hostId === screenId) {
    throw new Error(zh ? '需要两段不同的视频：至少 11 秒口播和 4.6 秒录屏。' : 'Choose separate presenter (11s minimum) and screen recording (4.6s minimum) videos.');
  }
  const project = cloneProject(input);
  const voice = addTrack(project, 'audio');
  const video = addTrack(project, 'video');
  const captions = addTrack(project, 'video');
  const start = Math.ceil(projectDuration(project) * project.fps - 1e-6) / project.fps;
  const tick = (n: number) => snapFrame(n, project.fps);
  const english = ['Put your assets on the board', 'Connect the references to the video node', 'Check each connection'];
  const added: Clip[] = [];
  for (const [i, shot] of shots.entries()) {
    const at = start + tick(shot.start);
    const dur = tick(shot.end) - tick(shot.start);
    const source = shot.source === 'host' ? host : screen;
    const media = makeClipsForAsset(project, source, at, video.id, voice.id,
      shot.source === 'host' ? tick(shot.start) : 0, dur).find((c) => c.kind === 'video');
    if (!media) throw new Error('Tutorial source did not yield a video clip.');
    delete media.linkID;
    if (shot.source === 'screen') media.transform = { scale: 1.1, x: 0, y: 0, rotation: 0, opacity: 1 };
    added.push(media, { id: newId(), trackID: captions.id, kind: 'text', start: at, duration: dur, text: {
      string: zh ? shot.text : english[i], fontName: 'Microsoft YaHei', bold: true, size: 58,
      x: .5, y: .86, color: { r: 1, g: 1, b: 1, a: 1 },
      bgColor: { r: 0, g: 0, b: 0, a: .73 }, bgPadding: 21, entrance: 'none',
    } });
  }
  const narration = makeClipsForAsset(project, host, start, video.id, voice.id, 0, tick(11))
    .find((c) => c.kind === 'audio');
  if (narration) { delete narration.linkID; added.push(narration); }
  project.clips.push(...added);
  return { project, firstClipId: added[0].id };
}

