import { clipSourceLength } from './speedRamp';
import type { Clip, Transcript, TransformKeyframe } from './types';

const DEFAULT_EMPHASIS_CUES = [
  '重点',
  '核心',
  '关键',
  '记住',
  '一定要',
  '必须',
  '秘诀',
  '本质',
  '底层逻辑',
  '最实用',
  '第一',
  '第二',
  '第三',
  '注意',
  '绝对',
  'important',
  'key',
  'core',
  'secret',
  'must',
  'remember',
  'critical',
  'focus',
];

const DEFAULT_NEGATIVE_CUES = [
  '千万不要',
  '千万别',
  '别再',
  '踩坑',
  '避坑',
  '误区',
  '错误',
  '问题',
  '失败',
  '翻车',
  '平淡',
  '陷阱',
  '亏损',
  '浪费',
  '不要',
  '不行',
  'never',
  'avoid',
  'mistake',
  'wrong',
  'problem',
  'fail',
  'warning',
  'stop',
  'boring',
];

export interface SpeechRhythmHit {
  kind: 'emphasis' | 'negative';
  word: string;
  clipTime: number;
  duration: number;
  targetScale: number;
}

export interface SpeechRhythmPlan {
  keyframes: TransformKeyframe[];
  hits: SpeechRhythmHit[];
}

export interface SpeechRhythmOptions {
  emphasisWords?: string[];
  negativeWords?: string[];
  emphasisScale?: number;
  negativeScale?: number;
  creativeWarp?: boolean;
  minGapSeconds?: number;
}

/**
 * Generates semantic talk-rhythm keyframes following "zoom in on emphasis, pull back on negative cues".
 */
export function planSpeechRhythmKeyframes(
  clip: Clip,
  transcript: Transcript | undefined,
  options: SpeechRhythmOptions = {}
): SpeechRhythmPlan {
  if (!transcript?.words?.length) {
    return { keyframes: [], hits: [] };
  }

  const emphasisList = (options.emphasisWords?.length ? options.emphasisWords : DEFAULT_EMPHASIS_CUES)
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean);
  const negativeList = (options.negativeWords?.length ? options.negativeWords : DEFAULT_NEGATIVE_CUES)
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean);

  const emphasisScale = Math.min(1.6, Math.max(1.05, options.emphasisScale ?? 1.18));
  const negativeScale = Math.min(0.96, Math.max(0.7, options.negativeScale ?? 0.9));
  const minGap = Math.max(0.4, options.minGapSeconds ?? 0.75);
  const speed = Math.max(0.05, clip.speed ?? 1);
  const s0 = clip.sourceStart ?? 0;
  const s1 = s0 + clipSourceLength(clip);
  const baseScale = clip.transform?.scale ?? 1;
  const baseX = clip.transform?.x ?? 0;
  const baseY = clip.transform?.y ?? 0;

  const rawHits: SpeechRhythmHit[] = [];
  for (const w of transcript.words) {
    if (w.end <= s0 || w.start >= s1) continue;
    const token = w.text.trim().toLowerCase();
    if (!token) continue;

    const isNeg = negativeList.some((cue) => token.includes(cue));
    const isEmph = !isNeg && emphasisList.some((cue) => token.includes(cue));
    if (!isNeg && !isEmph) continue;

    const localStart = Math.max(0.08, Math.min(clip.duration - 0.3, (w.start - s0) / speed));
    const localDur = Math.min(1.2, Math.max(0.45, (w.end - w.start) / speed + 0.35));
    const last = rawHits[rawHits.length - 1];
    if (last && localStart - last.clipTime < minGap) continue;

    rawHits.push({
      kind: isEmph ? 'emphasis' : 'negative',
      word: w.text,
      clipTime: Number(localStart.toFixed(3)),
      duration: Number(localDur.toFixed(3)),
      targetScale: Number((baseScale * (isEmph ? emphasisScale : negativeScale)).toFixed(4)),
    });
  }

  if (!rawHits.length) {
    return { keyframes: [], hits: [] };
  }

  const keyframes: TransformKeyframe[] = [];
  const pushKf = (kf: TransformKeyframe) => {
    const t = Math.max(0, Math.min(clip.duration, Number(kf.time.toFixed(3))));
    const prev = keyframes[keyframes.length - 1];
    if (prev && Math.abs(prev.time - t) <= 0.05) {
      keyframes[keyframes.length - 1] = { ...prev, ...kf, time: prev.time };
    } else {
      keyframes.push({ ...kf, time: t });
    }
  };

  pushKf({ time: 0, scale: baseScale, scaleX: 1, scaleY: 1, skewX: 0, skewY: 0, x: baseX, y: baseY, easing: 'smooth' });

  for (const hit of rawHits) {
    const lead = Math.max(0, hit.clipTime - 0.14);
    const peak = Math.min(clip.duration, hit.clipTime + 0.04);
    const settle = Math.min(clip.duration, hit.clipTime + hit.duration + 0.16);
    pushKf({ time: lead, scale: baseScale, scaleX: 1, scaleY: 1, skewX: 0, skewY: 0, easing: 'smooth' });
    pushKf({
      time: peak,
      scale: hit.targetScale,
      scaleX: options.creativeWarp ? (hit.kind === 'emphasis' ? 1.04 : 0.94) : 1,
      scaleY: options.creativeWarp ? (hit.kind === 'emphasis' ? 0.97 : 1.05) : 1,
      skewY: options.creativeWarp && hit.kind === 'negative' ? -2.5 : 0,
      easing: 'smooth',
    });
    pushKf({ time: settle, scale: baseScale, scaleX: 1, scaleY: 1, skewX: 0, skewY: 0, easing: 'smooth' });
  }

  pushKf({ time: clip.duration, scale: baseScale, scaleX: 1, scaleY: 1, skewX: 0, skewY: 0, easing: 'smooth' });
  return { keyframes, hits: rawHits };
}
