import { describe, expect, it } from 'vitest';
import { buildAssCaptionsDocument, buildReferenceKeywordCues, referenceKeywordPopProgress } from '../src/shared/captions';
import { createEmptyProject, makeClipsForAsset } from '../src/shared/project';
import type { CaptionWord } from '../src/shared/types';

const word = (text: string, start: number, end: number): CaptionWord =>
  ({ text, start, end, source: start, covers: [start] });

describe('reference yellow outline', () => {
  it('anchors a Chinese phrase split across Whisper tokens and repeated phrases individually', () => {
    const label = '\u91cd\u70b9\u8bcd';
    expect(buildReferenceKeywordCues([
      word('\u91cd\u70b9', .2, .42), word('\u8bcd', .47, .63), word('\u91cd\u70b9\u8bcd', 1.2, 1.6),
    ], [label])).toEqual([{ text: label, start: .2, end: .63 }, { text: label, start: 1.2, end: 1.6 }]);
  });

  it('keeps explicit list only, with case-insensitive Latin words and no substring false positives', () => {
    const words = [word('capital', 0, .2), word('AI!', .25, .55), word('audio', .6, .85)];
    expect(buildReferenceKeywordCues(words, [])).toEqual([]);
    expect(buildReferenceKeywordCues(words, ['AI'])).toEqual([{ text: 'AI', start: .25, end: .55 }]);
    const cue = buildReferenceKeywordCues(words, ['AI'])[0];
    expect(referenceKeywordPopProgress(cue, .25)).toBe(0);
    expect(referenceKeywordPopProgress(cue, .55)).toBe(1);
  });

  it('exports the effect only at real clip-mapped word boundaries and keeps plain captions', () => {
    const p = createEmptyProject(1080, 1920, 30);
    const asset = { id: 'talk', path: 'talk.mp4', name: 'talk.mp4', kind: 'video' as const, duration: 5,
      width: 1080, height: 1920, fps: 30, hasAudio: true };
    p.assets.push(asset);
    const [clip] = makeClipsForAsset(p, asset, 2, p.videoTracks[0].id, p.audioTracks[0].id, .5, 4);
    p.clips.push({ ...clip, captioned: true });
    p.captions = { size: 64, position: .78, highlight: true, preset: 'referenceKeywordOutline', emphasisWords: ['AI'] };
    const tr = { talk: { duration: 5, words: [word('Use', .55, .7), word('AI', .75, 1), word('today', 1.05, 1.45)] } };
    const size = { width: 1080, height: 1920 };
    const ass = buildAssCaptionsDocument(p, tr, size);
    expect(ass).toContain('Use AI today');
    expect(ass).toContain('Dialogue: 2,0:00:02.25,0:00:02.50');
    expect(ass).toContain('\\3c&H2AE5FF&');
    expect(buildAssCaptionsDocument(p, tr, size, 2.24)).not.toContain('Dialogue: 2');
    expect(buildAssCaptionsDocument(p, tr, size, 2.26)).toContain('Dialogue: 2');
    expect(buildAssCaptionsDocument(p, tr, size, 2.5)).not.toContain('Dialogue: 2');
    p.captions.highlight = false;
    expect(buildAssCaptionsDocument(p, tr, size)).not.toContain('Dialogue: 2');
  });
});
