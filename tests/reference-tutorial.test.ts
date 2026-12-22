import { describe, expect, it } from 'vitest';
import { appendReferenceTutorial } from '../src/shared/referenceTutorial';
import { createEmptyProject, createSolidClip } from '../src/shared/project';
import type { MediaAsset } from '../src/shared/types';

const video = (id: string, duration: number, hasAudio = true): MediaAsset => ({
  id, name: id, path: id + '.mp4', kind: 'video', duration, hasAudio, width: 1920, height: 1080, fps: 30,
});

describe('reference tutorial workflow', () => {
  it('appends three separately editable video and caption beats while preserving continuous audio', () => {
    const p = createEmptyProject();
    createSolidClip(p, '#123456', 0, 5);
    p.assets.push(video('host', 15), video('screen', 6));
    const result = appendReferenceTutorial(p, 'host', 'screen');
    expect(p.clips).toHaveLength(1);
    expect(result.project.clips.find((c) => c.id === p.clips[0].id)).toEqual(p.clips[0]);
    const clips = result.project.clips.filter((c) => c.kind === 'video');
    expect(clips.map((c) => c.assetID)).toEqual(['host', 'screen', 'host']);
    expect(clips.map((c) => c.start.toFixed(1))).toEqual(['5.0', '8.2', '12.8']);
    expect(clips[1].transform?.scale).toBe(1.1);
    expect(result.project.clips.filter((c) => c.kind === 'text').map((c) => c.text?.bgColor?.a)).toEqual([.73, .73, .73]);
    const voice = result.project.clips.filter((c) => c.kind === 'audio');
    expect(voice).toHaveLength(1);
    expect(voice[0]).toMatchObject({ assetID: 'host', start: 5, duration: 11 });
  });

  it('requires two compatible assets and a 16:9 project', () => {
    const p = createEmptyProject(1080, 1920);
    expect(() => appendReferenceTutorial(p, 'host', 'screen')).toThrow(/16:9/);
    const q = createEmptyProject();
    q.assets.push(video('host', 12), video('screen', 2));
    expect(() => appendReferenceTutorial(q, 'host', 'screen')).toThrow(/4.6/);
  });
});

