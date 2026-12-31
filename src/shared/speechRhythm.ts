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

export type SpeechClauseCategory =
  | 'golden_quote'
  | 'emphasis_word'
  | 'person_object'
  | 'event'
  | 'transition';

export interface SpeechClauseSegment {
  index: number;
  category: SpeechClauseCategory;
  text: string;
  start: number;
  end: number;
  recommendedPackaging: string;
  suggestedTemplate?: string;
  keywords: string[];
}

export interface SpeechFivePartPlan {
  segments: SpeechClauseSegment[];
  emphasisWords: string[];
  counts: Record<SpeechClauseCategory, number>;
}

const QUOTE_CUES = [
  '本质',
  '秘诀',
  '记住',
  '真相',
  '关键在于',
  '底层逻辑',
  '千万别',
  '千万不要',
  '为什么',
  '其实',
  '一定要',
  'secret',
  'remember',
  'truth',
  'never',
];

const EVENT_CUES = [
  '昨天',
  '刚才',
  '打开',
  '点击',
  '导入',
  '导出',
  '生成',
  '测试',
  '实测',
  '对比',
  '发现',
  '运行',
  '剪辑',
  '拍摄',
  'click',
  'export',
  'test',
  'open',
  'run',
];

const PERSON_OBJECT_CUES = [
  '博主',
  '新手',
  '用户',
  '客户',
  '大疆',
  '相机',
  '抖音',
  '剪映',
  '字幕',
  '模板',
  '插件',
  '模型',
  '软件',
  '工具',
  'ai',
  'mcp',
  'camera',
  'plugin',
  'template',
];

const TRANSITION_CUES = ['接下来', '然后', '不过', '但是', '所以', '因此', '那么', '下面', '总之', 'next', 'then', 'so'];

/**
 * Classifies spoken transcript clauses into the 5 talking-head packaging categories
 * ("人或物 / 重点词 / 金句 / 事件 / 过渡句") and extracts caption emphasis keywords.
 */
export function classifySpeechScript(
  clip: Clip,
  transcript: Transcript | undefined
): SpeechFivePartPlan {
  const counts: Record<SpeechClauseCategory, number> = {
    golden_quote: 0,
    emphasis_word: 0,
    person_object: 0,
    event: 0,
    transition: 0,
  };
  if (!transcript?.words?.length) {
    return { segments: [], emphasisWords: [], counts };
  }

  const speed = Math.max(0.05, clip.speed ?? 1);
  const s0 = clip.sourceStart ?? 0;
  const s1 = s0 + clipSourceLength(clip);
  const words = transcript.words.filter((w) => w.end > s0 && w.start < s1 && w.text.trim().length > 0);
  if (!words.length) {
    return { segments: [], emphasisWords: [], counts };
  }

  const groups: typeof words[] = [];
  let cur: typeof words = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = cur[cur.length - 1];
    const gap = prev ? (w.start - prev.end) / speed : 0;
    const prevStops = prev ? /[。？！?!\n]$/.test(prev.text.trim()) : false;
    if (cur.length && (gap > 0.45 || prevStops || cur.length >= 14)) {
      groups.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) groups.push(cur);

  const emphasisSet = new Set<string>();
  const segments: SpeechClauseSegment[] = groups.map((grp, idx) => {
    const text = grp.map((w) => w.text.trim()).join('');
    const lower = text.toLowerCase();
    const start = Number((clip.start + Math.max(0, grp[0].start - s0) / speed).toFixed(3));
    const end = Number(
      Math.min(clip.start + clip.duration, clip.start + Math.max(0, grp[grp.length - 1].end - s0) / speed).toFixed(3)
    );

    const matchedEmph = grp
      .map((w) => w.text.trim())
      .filter((tok) => {
        const tl = tok.toLowerCase();
        return (
          /\d/.test(tl) ||
          DEFAULT_EMPHASIS_CUES.some((c) => tl.includes(c)) ||
          DEFAULT_NEGATIVE_CUES.some((c) => tl.includes(c))
        );
      });
    for (const kw of matchedEmph) emphasisSet.add(kw.replace(/[，。？！,.?!]/g, ''));

    let category: SpeechClauseCategory = 'transition';
    let recommendedPackaging = '保留口播呼吸感，保持画面干净简洁';
    let suggestedTemplate: string | undefined;

    if (QUOTE_CUES.some((c) => lower.includes(c))) {
      category = 'golden_quote';
      recommendedPackaging = '居中大字金句卡或三态变形强调，搭配轻微缩放冲击';
      suggestedTemplate = 'morph_cards';
    } else if (matchedEmph.length > 0 || /\d+%|\d+倍|\d+秒/.test(lower)) {
      category = 'emphasis_word';
      recommendedPackaging = '字幕改色加大字号 + 语义放大；经真实数据核验后另选图表';
      suggestedTemplate = 'talk_pack_frame';
    } else if (EVENT_CUES.some((c) => lower.includes(c))) {
      category = 'event';
      recommendedPackaging = '切入实拍 B-Roll 或 AI 接现实局部高亮截图';
      suggestedTemplate = 'reality_callout';
    } else if (PERSON_OBJECT_CUES.some((c) => lower.includes(c))) {
      category = 'person_object';
      recommendedPackaging = '叠加贴纸/准星标注或产品分层包装卡';
      suggestedTemplate = 'callout_focus';
    } else if (TRANSITION_CUES.some((c) => lower.includes(c))) {
      category = 'transition';
      recommendedPackaging = '保留原声呼吸感或加轻柔转场衔接';
    }

    counts[category] += 1;
    return {
      index: idx,
      category,
      text,
      start,
      end,
      recommendedPackaging,
      ...(suggestedTemplate ? { suggestedTemplate } : {}),
      keywords: matchedEmph.slice(0, 4),
    };
  });

  return {
    segments,
    emphasisWords: Array.from(emphasisSet).filter(Boolean).slice(0, 24),
    counts,
  };
}
