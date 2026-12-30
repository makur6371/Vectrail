import { vibeOriginalDefaults } from './vibeOriginalMotionPresets';
import { talkingHeadOpeningInputs } from './talkingHeadOpeningPresets';
/**
 * Human and Agent parameter contracts for the new original reference-inspired
 * motion scenes. Examples are illustrative, never evidence of actual outcomes.
 */
export interface OriginalMotionInput {
  title: string;
  subtitle: string;
  subtitleZh: string;
  subtitleEn: string;
  theme: string;
  duration: number;
  use: string;
}
export const ORIGINAL_MOTION_INPUTS: Record<string, OriginalMotionInput> = {
  ...talkingHeadOpeningInputs,
  od_baicai_metric_ring_overlay:{title:'指标概览',subtitle:'播放完成率:?|转化率:?|互动率:?',subtitleZh:'1–3组标签:百分比，用 | 分隔；未知写 ?，例如 完播率:58|转化率:?',subtitleEn:'1–3 label:percent pairs separated by |; ? for unknown; e.g. Completion:58|Conversion:?',theme:'night-cinema',duration:4.5,use:'Transparent data overlay below the presenter. Use only verified comparable percentages and label unknowns; no invented numbers.'},
  od_caption_cylinder_roll:{title:'发现线索',subtitle:'分析过程',subtitleZh:'上下滚动的辅助短词',subtitleEn:'Supporting short word',theme:'night-cinema',duration:2.0,use:'Use optional native whoosh at entry; keep a readable hold.'},
  od_caption_zoom_shake:{title:'意料之外',subtitle:'',subtitleZh:'可选短语',subtitleEn:'Optional short phrase',theme:'night-cinema',duration:1.8,use:'One damped accent; optional native impact at the visual hit.'},
  od_caption_drop_reveal:{title:'真正的问题',subtitle:'',subtitleZh:'可选补充短语',subtitleEn:'Optional supporting phrase',theme:'night-cinema',duration:2.1,use:'Reveal a question or answer; optional native pop at reveal.'},
  od_caption_ice_drift:{title:'知识要点',subtitle:'',subtitleZh:'可选补充短语',subtitleEn:'Optional supporting phrase',theme:'night-cinema',duration:2.2,use:'Quiet key point; optional gentle native ding; prefer silence under narration.'},
  od_caption_orbit:{title:'核心能力',subtitle:'突破',subtitleZh:'环绕的短词',subtitleEn:'Short orbiting word',theme:'night-cinema',duration:2.2,use:'A short headline over existing footage; not for regular subtitles.'},
  od_caption_layered_hit:{title:'重点',subtitle:'真正的效率',subtitleZh:'背景大字',subtitleEn:'Oversized backdrop phrase',theme:'night-cinema',duration:2.2,use:'Use at the semantic turn or conclusion, not for long paragraphs.'},
  od_caption_flip_stagger:{title:'不用手搓',subtitle:'',subtitleZh:'可选解释短句',subtitleEn:'Optional supporting phrase',theme:'night-cinema',duration:2.1,use:'Short motion headline with a readable hold.'},
  od_caption_serif_duotone:{title:'效率不是',subtitle:'妥协',subtitleZh:'强调词',subtitleEn:'Contrasting emphasis phrase',theme:'night-cinema',duration:2.8,use:'Use for restrained editorial opinion or a concise takeaway.'},
  od_vibe_prompt_composer: {
    ...vibeOriginalDefaults.od_vibe_prompt_composer,
    subtitleZh:'输入框文字（模拟，不调用 AI）',subtitleEn:'Editable prompt (simulation; no actual AI call)',
    theme:'studio-violet',duration:5,use:'Show an illustrative AI prompt; not an actual chat or evidence.'
  },
  od_vibe_fisheye_keywords: {
    ...vibeOriginalDefaults.od_vibe_fisheye_keywords,
    subtitleZh:'高亮标题下的解释文字',subtitleEn:'Supporting text beneath highlighted headline',
    theme:'acid-stage',duration:4,use:'Emphasize a single editorial question or phrase, not an actual screenshot.'
  },
  od_vibe_chapter_ruler: {
    ...vibeOriginalDefaults.od_vibe_chapter_ruler,
    subtitleZh:'2–5 个章节，用 | 分隔',subtitleEn:'2–5 chapter labels separated by |',
    theme:'white-editorial',duration:5,use:'Use as semantic chapter navigation; not actual project progress.'
  },
  od_vibe_focus_spotlight: {
    ...vibeOriginalDefaults.od_vibe_focus_spotlight,
    subtitleZh:'最多 3 个上下文短句，用 | 分隔',subtitleEn:'Up to 3 short context lines separated by |',
    theme:'telemetry',duration:4,use:'Direct attention to a single concept while preserving context; illustrative.'
  },
  od_vibe_continuous_world: {
    ...vibeOriginalDefaults.od_vibe_continuous_world,
    subtitleZh:'2–5 个连续语义短语，用 | 分隔',subtitleEn:'2–5 continuous semantic phrases separated by |',
    theme:'telemetry',duration:12,use:'One continuous camera journey through persistent nodes and background. Illustrative, not measured project state.'
  },
  od_vibe_halftone_chapter: {
    ...vibeOriginalDefaults.od_vibe_halftone_chapter,
    subtitleZh:'章节编号，例如 PART 02',subtitleEn:'Chapter number, e.g. PART 02',
    theme:'editorial-ember',duration:2.2,use:'Short chapter interruption with a moving halftone pattern, original visual.'
  },
  od_vibe_review_grid: {
    ...vibeOriginalDefaults.od_vibe_review_grid,
    subtitleZh:'排除的格子序号1–12，用 | 分隔；0表示全保留；可导入4列3行真实联系表',subtitleEn:'Rejected tile numbers 1–12 separated by |; 0 keeps all; optional real 4-by-3 contact sheet',
    theme:'paper-editorial',duration:4.5,use:'Illustrate manually chosen exclusions on an optional supplied contact sheet, never claim autonomous AI selection.'
  },
  od_vibe_cascade_steps: {
    ...vibeOriginalDefaults.od_vibe_cascade_steps,
    subtitleZh:'2–4 步骤，用 | 分隔',subtitleEn:'2–4 step labels separated by |',
    theme:'modular-mint',duration:5,use:'Reveal actual workflow steps sequentially without claiming execution.'
  },
  od_adu_spatial_data_city: {
    title:'示例：增长趋势',subtitle:'',
    subtitleZh:'2–5 组同单位非负数据，标签:数值 用 | 分隔；空白为示例',subtitleEn:'2–5 non-negative same-unit label:value pairs separated by |; empty = example',
    theme:'telemetry',duration:6,use:'Represent verified like-for-like measurements as spatial height; replace example values with real data.'
  },
  od_adu_decision_balance: {
    title:'示例：权衡方案',subtitle:'',
    subtitleZh:'两项标签:数值，用 | 分隔；默认示例',subtitleEn:'Two label:value pairs, separated by |; default example',
    theme:'paper-editorial',duration:5,use:'Show a conceptual tradeoff or a verified comparable pair, with real units in the title if numeric.'
  },
  od_adu_card_assembly: {
    title:'把素材整合到一起',subtitle:'需求|脚本|素材|成果',
    subtitleZh:'2–6 个卡片标签，用 | 分隔',subtitleEn:'2–6 card labels separated by |',
    theme:'modular-mint',duration:5,use:'Illustrate disparate inputs becoming one editable project; not an actual folder scan.'
  },
  od_adu_semantic_portal: {
    title:'从问题到方案',subtitle:'现状|目标',
    subtitleZh:'前后概念，用 | 分隔（不是实际片段转场）',subtitleEn:'Before/after terms separated by | (not a clip-boundary transition)',
    theme:'studio-violet',duration:4,use:'Full-frame conceptual transition from one meaning to another, not an effect on existing clips.'
  },
  od_vibe_relation_topology: {
    title:'关系拓扑',subtitle:'',
    subtitleZh:'2–5 条有向关系：输入>规划|规划>剪辑；空白为示例',subtitleEn:'2–5 directed edges: Input>Plan|Plan>Edit; empty = example',
    theme:'modular-mint',duration:6,use:'Explain a user-supplied directed acyclic dependency graph; never infer unverified causality.'
  },
  od_vibe_time_compression: {
    title:'时长对照',subtitle:'',
    subtitleZh:'原始秒数|新秒数|原标签|新标签；空白为示例',subtitleEn:'Original seconds|new seconds|original label|new label; empty = example',
    theme:'signal-grid',duration:5,use:'Compare two verified durations on a common scale; no unsupported speedup claims.'
  },
  od_vibe_semantic_reorder: {
    title:'重排信息层级',subtitle:'',
    subtitleZh:'素材|节奏|表达=>表达|素材|节奏；空白为示例',subtitleEn:'Assets|Rhythm|Message=>Message|Assets|Rhythm; empty = example',
    theme:'paper-editorial',duration:5,use:'Reorder the same 2–5 unique labels to illustrate a deliberate semantic reorganization.'
  },
  od_vibe_document_evidence: {
    title:'引用与解读',subtitle:'',
    subtitleZh:'来源名称|提供的原文摘录|解读说明；空白为示例',subtitleEn:'Source name|supplied quotation|interpretation; empty = example',
    theme:'paper-editorial',duration:6,use:'Separate user-supplied quotation from interpretation; always marks text as not independently verified.'
  }
};
export function originalMotionInput(id: string): OriginalMotionInput | undefined {
  return ORIGINAL_MOTION_INPUTS[id];
}
