import type { Project } from './types';
import { projectDuration } from './project';

export type EditingSkillCategory =
  | 'ingest'
  | 'audio'
  | 'pacing'
  | 'visual'
  | 'polish'
  | 'delivery';

export type EditingSkillTier = 'core16' | 'pro32';

export interface EditingSkillSpec {
  id: string;
  index: number;
  tier: EditingSkillTier;
  category: EditingSkillCategory;
  name: string;
  nameZh: string;
  summary: string;
  summaryZh: string;
  vectrailSupport: 'native' | 'mcp' | 'planned';
}

export interface EditingTemplateRecipe {
  id: string;
  name: string;
  nameZh: string;
  category: 'vlog' | 'talking_head' | 'short_form' | 'review' | 'podcast' | 'cinematic' | 'custom';
  aspect: '16:9' | '9:16' | '1:1' | '4:5';
  targetSeconds: number;
  badge: string;
  badgeZh: string;
  description: string;
  descriptionZh: string;
  skillIds: string[];
  prompt: string;
  promptZh: string;
  isCustom?: boolean;
  createdAt?: number;
}

export interface EditingTemplateCategoryMeta {
  id: 'all' | EditingTemplateRecipe['category'];
  label: string;
  labelZh: string;
}

export const EDITING_TEMPLATE_CATEGORIES: EditingTemplateCategoryMeta[] = [
  { id: 'all', label: 'All', labelZh: '全部' },
  { id: 'talking_head', label: 'Talking Head', labelZh: '口播' },
  { id: 'vlog', label: 'Vlog', labelZh: '旅拍' },
  { id: 'short_form', label: 'Short Form', labelZh: '快剪' },
  { id: 'review', label: 'Review', labelZh: '评测' },
  { id: 'podcast', label: 'Podcast', labelZh: '播客' },
  { id: 'cinematic', label: 'Story', labelZh: '叙事' },
  { id: 'custom', label: 'Mine', labelZh: '我的' },
];

export const EDITING_SKILLS_32: EditingSkillSpec[] = [
  {
    id: 'probe-metadata',
    index: 1,
    tier: 'core16',
    category: 'ingest',
    name: 'Media Probe & Color Space',
    nameZh: '素材探针与色彩识别',
    summary: 'Inspect fps, resolution, VFR/CFR, Log/HDR flags before planning.',
    summaryZh: '读取帧率、分辨率、可变帧率与 Log/HDR 标记。',
    vectrailSupport: 'native',
  },
  {
    id: 'scene-tag-score',
    index: 2,
    tier: 'core16',
    category: 'ingest',
    name: 'Visual Quality & Scene Scoring',
    nameZh: '画面质量与景别评分',
    summary: 'Score sharpness, exposure, motion stability, and faces per window.',
    summaryZh: '按清晰度、曝光、抖动与人脸权重筛选高光片段。',
    vectrailSupport: 'native',
  },
  {
    id: 'dedup-retakes',
    index: 3,
    tier: 'core16',
    category: 'ingest',
    name: 'Duplicate & Bad-Take Filter',
    nameZh: '重复镜头与废片剔除',
    summary: 'Drop blurry camera shakes, pocket shots, and redundant retakes.',
    summaryZh: '自动剔除误触废片、虚焦镜头与重复 NG 片段。',
    vectrailSupport: 'native',
  },
  {
    id: 'asr-transcribe',
    index: 4,
    tier: 'core16',
    category: 'audio',
    name: 'Word-Level ASR Transcript',
    nameZh: '逐词语音转写',
    summary: 'Transcribe spoken dialogue with word timestamps via Whisper.',
    summaryZh: '基于 Whisper 生成精确到词级时间戳的口播文稿。',
    vectrailSupport: 'native',
  },
  {
    id: 'silence-trim',
    index: 5,
    tier: 'core16',
    category: 'audio',
    name: 'Dead-Air & Pause Removal',
    nameZh: '气口与静音裁剪',
    summary: 'Remove long breaths, silence gaps, and dead starts/ends.',
    summaryZh: '自动裁掉长停顿、换气空白与无效起落幅。',
    vectrailSupport: 'mcp',
  },
  {
    id: 'filler-cut',
    index: 6,
    tier: 'core16',
    category: 'audio',
    name: 'Filler & Stutter Cleanup',
    nameZh: '口癖与卡顿词精剪',
    summary: 'Trim repeated phrases and filler words from speech tracks.',
    summaryZh: '识别并剪除重复口误、卡顿句与“嗯/啊”水词。',
    vectrailSupport: 'mcp',
  },
  {
    id: 'loudness-norm',
    index: 7,
    tier: 'core16',
    category: 'audio',
    name: 'Loudness Equalization (-14 LUFS)',
    nameZh: '响度均衡与防削波',
    summary: 'Match spoken dialogue levels and normalize export to -14 LUFS.',
    summaryZh: '统一多段素材音量并按平台标准做响度归一化。',
    vectrailSupport: 'native',
  },
  {
    id: 'bgm-ducking',
    index: 8,
    tier: 'core16',
    category: 'audio',
    name: 'Music Bed & Auto-Ducking',
    nameZh: '背景配乐与人声避让',
    summary: 'Place BGM under dialogue with smooth ducking and fade-out.',
    summaryZh: '自动铺底 BGM 并在人声段落做平滑音量闪避与淡出。',
    vectrailSupport: 'native',
  },
  {
    id: 'beat-align',
    index: 9,
    tier: 'core16',
    category: 'pacing',
    name: 'BPM Beat-Grid Alignment',
    nameZh: '音乐节拍踩点对齐',
    summary: 'Snap visual cut points to detected music beats and bar phase.',
    summaryZh: '将镜头切换点吸附到分析出的音乐鼓点与小节节奏。',
    vectrailSupport: 'native',
  },
  {
    id: 'hook-opener',
    index: 10,
    tier: 'core16',
    category: 'pacing',
    name: '3-Second Hook Opener',
    nameZh: '前 3 秒黄金钩子开场',
    summary: 'Front-load the highest-impact clip or hook line in the first 3 seconds.',
    summaryZh: '将最具冲击力的画面或金句前置到开篇 3 秒留存窗口。',
    vectrailSupport: 'mcp',
  },
  {
    id: 'tight-jcut',
    index: 11,
    tier: 'core16',
    category: 'pacing',
    name: 'J-Cut / L-Cut Rhythm',
    nameZh: 'J-Cut / L-Cut 声画错位',
    summary: 'Lead next clip audio 0.3–0.5s early or trail audio smoothly across cuts.',
    summaryZh: '用声画先行/延后消除硬切生硬感，提升叙事流畅度。',
    vectrailSupport: 'mcp',
  },
  {
    id: 'smart-reframe',
    index: 12,
    tier: 'core16',
    category: 'visual',
    name: 'Aspect Reframe (9:16 / 16:9)',
    nameZh: '多画幅智能重构图',
    summary: 'Adapt sequence dimensions and framing for vertical, square, or widescreen.',
    summaryZh: '在 16:9、9:16、1:1、4:5 之间切换序列并调整主体构图。',
    vectrailSupport: 'native',
  },
  {
    id: 'punch-zoom',
    index: 13,
    tier: 'core16',
    category: 'visual',
    name: 'Jump-Cut Punch-In & Ken Burns',
    nameZh: '景别推拉与跳切变焦',
    summary: 'Hide jump cuts with 1.08–1.25x scale punch-ins or subtle zoom drift.',
    summaryZh: '对口播跳切自动加轻微推近景别或静态图缓慢推拉动效。',
    vectrailSupport: 'native',
  },
  {
    id: 'unified-grade',
    index: 14,
    tier: 'core16',
    category: 'polish',
    name: 'Cohesive Color Look & Exposure',
    nameZh: '统一影调与曝光匹配',
    summary: 'Apply consistent look LUT/grade and balance brightness across shots.',
    summaryZh: '统一全片色温与胶片影调，拉平不同机位曝光差异。',
    vectrailSupport: 'native',
  },
  {
    id: 'styled-captions',
    index: 15,
    tier: 'core16',
    category: 'polish',
    name: 'Word-Highlighted Captions',
    nameZh: '动态高亮字幕生成',
    summary: 'Burn or render phrase-chunked subtitles with active word emphasis.',
    summaryZh: '按短句断行生成可读字幕并支持当前词高亮。',
    vectrailSupport: 'native',
  },
  {
    id: 'delivery-qa',
    index: 16,
    tier: 'core16',
    category: 'delivery',
    name: 'Frame & Export Verification',
    nameZh: '成片抽帧与交付自检',
    summary: 'Inspect rendered timeline frames, duration, gaps, and export settings.',
    summaryZh: '检查黑帧/空隙/安全区并通过抽帧确认画面后再导出。',
    vectrailSupport: 'mcp',
  },
  {
    id: 'dji-log-normalize',
    index: 17,
    tier: 'pro32',
    category: 'ingest',
    name: 'DJI D-Log M / HLG Recovery',
    nameZh: '大疆 D-Log M / HLG 色彩还原',
    summary: 'Detect flat Log camera clips and apply Rec.709 contrast & saturation base.',
    summaryZh: '识别大疆灰片素材并自动加载基础还原反差与饱和度。',
    vectrailSupport: 'native',
  },
  {
    id: 'shot-diversity-balance',
    index: 18,
    tier: 'pro32',
    category: 'ingest',
    name: 'Shot-Scale & Motion Diversity',
    nameZh: '景别与运镜多样性配比',
    summary: 'Alternate wide, medium, and close-up shots instead of clustering similar angles.',
    summaryZh: '错开近景/全景与推拉摇移，避免相邻镜头景别撞车。',
    vectrailSupport: 'mcp',
  },
  {
    id: 'highlight-quote-mine',
    index: 19,
    tier: 'pro32',
    category: 'audio',
    name: 'Golden Quote Extraction',
    nameZh: '高能金句切片提取',
    summary: 'Locate high-density insight sentences from long interviews or podcasts.',
    summaryZh: '从长访谈或播客转写文本中抽取观点完整的精华段落。',
    vectrailSupport: 'mcp',
  },
  {
    id: 'multicam-energy-switch',
    index: 20,
    tier: 'pro32',
    category: 'pacing',
    name: 'Multi-Cam / Multi-Angle Switch',
    nameZh: '多机位按主讲人自动切机',
    summary: 'Sync multi-angle footage by audio and switch to active speaker.',
    summaryZh: '对齐多机位音轨并按发言能量自动切换主机位画面。',
    vectrailSupport: 'mcp',
  },
  {
    id: 'broll-overlay-cutaway',
    index: 21,
    tier: 'pro32',
    category: 'pacing',
    name: 'Semantic B-Roll Cutaway',
    nameZh: '语义匹配 B-Roll 切入覆盖',
    summary: 'Place matching B-roll on V2 over talking head while keeping A1 speech.',
    summaryZh: '在口播提及对应关键词时在 V2 叠加空镜/产品画面。',
    vectrailSupport: 'mcp',
  },
  {
    id: 'speed-ramp-accent',
    index: 22,
    tier: 'pro32',
    category: 'pacing',
    name: 'Speed Ramp & Timelapse',
    nameZh: '曲线变速与延时节奏强化',
    summary: 'Accelerate travel/transition motion 2x–8x and slow key action moments.',
    summaryZh: '对转场赶路片段做 2x–8x 加速，高光动作处平滑减速。',
    vectrailSupport: 'native',
  },
  {
    id: 'story-arc-3act',
    index: 23,
    tier: 'pro32',
    category: 'pacing',
    name: '4-Beat Narrative Arc',
    nameZh: '四拍叙事弧线编排',
    summary: 'Sequence Hook -> Context -> Climax Montage -> Resolution/CTA.',
    summaryZh: '按「悬念开场 -> 背景铺垫 -> 高潮混剪 -> 结尾收束」排片。',
    vectrailSupport: 'mcp',
  },
  {
    id: 'horizon-motion-stabilize',
    index: 24,
    tier: 'pro32',
    category: 'visual',
    name: 'Horizon & Shake Stabilization',
    nameZh: '地平线与防抖稳像补偿',
    summary: 'Identify shaky segments and prefer stabilized segments or trim heads.',
    summaryZh: '过滤剧烈晃动帧段并保留运动平稳区间。',
    vectrailSupport: 'native',
  },
  {
    id: 'pip-split-screen',
    index: 25,
    tier: 'pro32',
    category: 'visual',
    name: 'PIP / Slide-Beside-Speaker',
    nameZh: '画中画与双屏对照布局',
    summary: 'Composite speaker webcam corner PIP over screen recording or slides.',
    summaryZh: '将口播人像置于画中画角落，主画面展示屏幕或产品细节。',
    vectrailSupport: 'native',
  },
  {
    id: 'freeze-callout',
    index: 26,
    tier: 'pro32',
    category: 'visual',
    name: 'Freeze-Frame & Callout Pause',
    nameZh: '定格放大与重点标注',
    summary: 'Insert 1.5–2s freeze frame on key moment with emphasis text.',
    summaryZh: '在关键动作点定格 2 秒并叠加要点说明文字。',
    vectrailSupport: 'native',
  },
  {
    id: 'kinetic-title-card',
    index: 27,
    tier: 'pro32',
    category: 'polish',
    name: 'Chapter & Kinetic Title Cards',
    nameZh: '章节大字与开篇标题卡',
    summary: 'Generate clean title cards, lower-thirds, and section markers.',
    summaryZh: '按叙事段落自动插入开篇标题、章节条与重点冲击大字。',
    vectrailSupport: 'native',
  },
  {
    id: 'transition-rhythm',
    index: 28,
    tier: 'pro32',
    category: 'polish',
    name: 'Motivated Dissolve & Dip Cuts',
    nameZh: '克制型叠化与黑场转场',
    summary: 'Use hard cuts on rhythm peaks and dissolves/dips only at scene shifts.',
    summaryZh: '节拍处用干脆硬切，仅在时空切换点使用叠化或黑场过渡。',
    vectrailSupport: 'native',
  },
  {
    id: 'sfx-riser-whoosh',
    index: 29,
    tier: 'pro32',
    category: 'polish',
    name: 'Transition SFX Layering',
    nameZh: '转场音效与氛围点缀',
    summary: 'Place subtle whoosh/hit SFX synced to title cards and scene drops.',
    summaryZh: '在标题弹出与强转场点对位叠加轻量音效（需音频素材）。',
    vectrailSupport: 'mcp',
  },
  {
    id: 'safe-zone-guard',
    index: 30,
    tier: 'pro32',
    category: 'delivery',
    name: 'Platform UI Safe-Zone Guard',
    nameZh: '抖音/Reels 安全区避让校验',
    summary: 'Keep subtitles and titles clear of bottom 20% and right-side icons.',
    summaryZh: '确保竖屏字幕与花字避开底部文案区和右侧点赞栏遮挡。',
    vectrailSupport: 'mcp',
  },
  {
    id: 'black-gap-audit',
    index: 31,
    tier: 'pro32',
    category: 'delivery',
    name: 'Black-Frame & Gap Audit',
    nameZh: '黑场断层与时间线空隙巡检',
    summary: 'Close unintended timeline gaps and verify no silent/black tail remains.',
    summaryZh: '自动扫描并闭合轨道意外空隙，防止导出黑屏或尾部静音。',
    vectrailSupport: 'native',
  },
  {
    id: 'multi-aspect-pack',
    index: 32,
    tier: 'pro32',
    category: 'delivery',
    name: 'Multi-Platform Derivative Cut',
    nameZh: '一稿多端（横屏+竖屏）派生',
    summary: 'Repurpose approved horizontal master cut into 9:16 vertical short.',
    summaryZh: '基于横屏主剪辑快速派生 9:16 竖屏版与音频播客版。',
    vectrailSupport: 'mcp',
  },
];

export const CORE_16_SKILLS = EDITING_SKILLS_32.filter((s) => s.tier === 'core16');

export const EDITING_TEMPLATES: EditingTemplateRecipe[] = [
  {
    id: 'dji-travel-vlog',
    name: 'DJI Travel / Action Montage',
    nameZh: 'DJI 旅拍高光踩点 Vlog',
    category: 'vlog',
    aspect: '16:9',
    targetSeconds: 35,
    badge: '12 Skills · 16:9',
    badgeZh: '12 技能拼接 · 16:9',
    description: 'Best for Osmo Pocket / Action footage: drops shaky starts, scores scenic & face moments, cuts to BPM, unifies Warm film grade.',
    descriptionZh: '适合 Osmo Pocket / Action 素材：剔除起步抖动废片，按画质与人脸挑选高光，踩点混剪并统一暖色胶片影调。',
    skillIds: [
      'probe-metadata',
      'scene-tag-score',
      'dedup-retakes',
      'shot-diversity-balance',
      'beat-align',
      'hook-opener',
      'speed-ramp-accent',
      'unified-grade',
      'transition-rhythm',
      'kinetic-title-card',
      'bgm-ducking',
      'black-gap-audit',
    ],
    prompt: 'Make a 35 second 16:9 travel montage from the best scenic and people moments, drop shaky starts, cut to the beat of the music, apply Warm film look, and add clean opening title.',
    promptZh: '挑选最清晰美观的风景和人物高光片段，剔除抖动和重复镜头，按音乐节拍剪出 35 秒 16:9 旅拍混剪，统一应用「暖色胶片」调色并添加开篇标题。',
  },
  {
    id: 'oral-talking-head',
    name: 'Oral / Talking-Head Cleanup',
    nameZh: '口播精剪与节奏强化',
    category: 'talking_head',
    aspect: '9:16',
    targetSeconds: 60,
    badge: '14 Skills · 9:16',
    badgeZh: '14 技能拼接 · 9:16',
    description: 'Cuts dead air and stutters, hides jump cuts with 1.15x punch-ins, overlays B-roll on V2, balances voice levels, burns captions.',
    descriptionZh: '裁掉停顿与口误，跳切处加轻推景别遮瑕，在 V2 自动穿插 B-roll，均衡人声响度并生成高亮字幕。',
    skillIds: [
      'probe-metadata',
      'asr-transcribe',
      'silence-trim',
      'filler-cut',
      'hook-opener',
      'tight-jcut',
      'broll-overlay-cutaway',
      'punch-zoom',
      'smart-reframe',
      'loudness-norm',
      'bgm-ducking',
      'styled-captions',
      'safe-zone-guard',
      'delivery-qa',
    ],
    prompt: 'Clean up this talking-head footage into a tight 9:16 vertical video: remove pauses and slow starts, add subtle punch-in zooms, overlay B-roll cutaways, equalize audio levels, add captions, and apply Film print look.',
    promptZh: '将口播素材精剪为紧凑的 9:16 竖屏成片：裁剪卡顿停顿与拖沓开头，跳切处添加轻推放大并穿插 B-Roll，均衡人声音量，生成动态字幕并应用「胶片冲印」影调。',
  },
  {
    id: 'viral-vertical-hook',
    name: '9:16 Viral Hook Short',
    nameZh: '爆款 9:16 强钩子快剪',
    category: 'short_form',
    aspect: '9:16',
    targetSeconds: 20,
    badge: '11 Skills · 9:16',
    badgeZh: '11 技能拼接 · 9:16',
    description: 'Fast 20s Douyin/TikTok/Reels cut: strongest shot in first 2s, rapid beat cuts, Teal & Orange punchy grade, safe-zone captions.',
    descriptionZh: '针对抖音/小红书/Reels 的 20 秒强节奏模板：前 2 秒强冲击开场、快节奏踩点切换、青橙电影感调色。',
    skillIds: [
      'probe-metadata',
      'scene-tag-score',
      'hook-opener',
      'beat-align',
      'smart-reframe',
      'punch-zoom',
      'unified-grade',
      'kinetic-title-card',
      'loudness-norm',
      'safe-zone-guard',
      'black-gap-audit',
    ],
    prompt: 'Make a fast 20 second vertical 9:16 video for Reels and TikTok, front-load the strongest shot, cut tightly to the beat, and apply Teal and orange look.',
    promptZh: '制作 20 秒 9:16 竖屏强节奏短视频：首帧放最具冲击力镜头，跟随节拍高频快剪，并应用「青橙电影感」滤镜。',
  },
  {
    id: 'product-review-unboxing',
    name: 'Product Review / Unboxing',
    nameZh: '开箱评测四拍模板',
    category: 'review',
    aspect: '16:9',
    targetSeconds: 45,
    badge: '16 Skills · Core Pack',
    badgeZh: '16 技能全链路 · 16:9',
    description: 'Follows Hook -> First Look -> Detail Close-ups -> Verdict arc with freeze callouts, B-roll cutaways, and clean audio leveling.',
    descriptionZh: '按「悬念开箱 -> 外观全貌 -> 细节特写 -> 总结结论」四拍结构编排，配定格标注与人声清晰化。',
    skillIds: [
      'probe-metadata',
      'scene-tag-score',
      'dedup-retakes',
      'asr-transcribe',
      'silence-trim',
      'story-arc-3act',
      'hook-opener',
      'broll-overlay-cutaway',
      'freeze-callout',
      'tight-jcut',
      'punch-zoom',
      'unified-grade',
      'kinetic-title-card',
      'loudness-norm',
      'styled-captions',
      'delivery-qa',
    ],
    prompt: 'Assemble a 45 second product review cut: open with the hero product shot, alternate speaker and detail close-ups, tighten slow starts, equalize audio, and apply Film print look.',
    promptZh: '剪一段 45 秒开箱评测成片：用产品高光镜头开篇，交替排列讲解与特写细节镜头，收紧节奏、均衡音量并应用「胶片冲印」影调。',
  },
  {
    id: 'podcast-golden-clip',
    name: 'Podcast / Interview Highlight',
    nameZh: '播客访谈金句切片',
    category: 'podcast',
    aspect: '9:16',
    targetSeconds: 50,
    badge: '10 Skills · 9:16',
    badgeZh: '10 技能拼接 · 9:16',
    description: 'Extracts coherent insight block from speech, removes dead pauses, normalizes voice to -14 LUFS, adds readable captions.',
    descriptionZh: '从长谈话中提炼完整观点金句，去除冗长停顿并归一化人声响度，输出竖屏带字幕切片。',
    skillIds: [
      'probe-metadata',
      'asr-transcribe',
      'highlight-quote-mine',
      'silence-trim',
      'filler-cut',
      'smart-reframe',
      'punch-zoom',
      'loudness-norm',
      'styled-captions',
      'safe-zone-guard',
    ],
    prompt: 'Create a 50 second 9:16 highlight clip from the clearest spoken section, tighten pauses, normalize audio levels, and keep natural Film print color.',
    promptZh: '从口播/访谈中截取 50 秒观点清晰的 9:16 精华切片，裁剪气口停顿、均衡响度并保留自然胶片质感。',
  },
  {
    id: 'cinematic-calm-story',
    name: 'Cinematic Slow Story',
    nameZh: '电影感舒缓叙事短片',
    category: 'cinematic',
    aspect: '16:9',
    targetSeconds: 45,
    badge: '10 Skills · 16:9',
    badgeZh: '10 技能拼接 · 16:9',
    description: 'Longer breathing shots, motivated dissolves at scene shifts, Film print / Golden hour look, gentle music fade.',
    descriptionZh: '保留更长镜头呼吸感，仅在场景切换处用柔和叠化，配「胶片冲印」影调与音乐自然淡出。',
    skillIds: [
      'probe-metadata',
      'scene-tag-score',
      'shot-diversity-balance',
      'story-arc-3act',
      'tight-jcut',
      'unified-grade',
      'transition-rhythm',
      'bgm-ducking',
      'kinetic-title-card',
      'black-gap-audit',
    ],
    prompt: 'Make a calm 45 second story cut with Film print look, longer breathing shots, gentle dissolve transitions, and smooth music fade-out.',
    promptZh: '剪一段 45 秒舒缓叙事短片，镜头保留呼吸感，场景切换加柔和叠化，应用「胶片冲印」影调并做好配乐淡出。',
  },
  {
    id: 'tech-creator-explainer',
    name: 'AI Tech Creator + Code Motion Split',
    nameZh: 'AI 科技博主分屏 + 代码动画模板',
    category: 'talking_head',
    aspect: '16:9',
    targetSeconds: 45,
    badge: 'Code Motion · 16:9',
    badgeZh: '口播 + 代码动画 · 16:9',
    description: 'Bilibili/YouTube tech creator signature edit: clean speech cuts, left rounded portrait card, right animated workflow chart or code walkthrough, and tilted keyword pills.',
    descriptionZh: 'B站/YouTube 科技博主爆款剪法：口播去气口 + 左侧圆角人像浮窗 + 右侧步骤流程图/代码打字动画 + 底部胶囊高亮字幕。',
    skillIds: [
      'asr-transcribe',
      'silence-trim',
      'filler-cut',
      'pip-split-screen',
      'kinetic-title-card',
      'styled-captions',
      'loudness-norm',
      'delivery-qa',
    ],
    prompt: 'Clean dead air, set up a tech-creator split-screen using compose_tech_split with a step-by-step flowchart and rounded left speaker card, add viralPill captions, and verify with get_frame.',
    promptZh: '清理口播气口静音，调用 compose_tech_split 把人像放左侧圆角卡片、右侧生成代码/步骤流程图动画，开启底部高亮字幕并用 get_frame 核验画面。',
  },
  {
    id: 'oral-seven-mnemonics',
    name: '7-Rule Oral Rhythm Master',
    nameZh: '口播七句口诀 · 全套节奏模板',
    category: 'talking_head',
    aspect: '9:16',
    targetSeconds: 45,
    badge: '7 Rules · 9:16',
    badgeZh: '七句口诀 · Agent 全链',
    description: 'Applies all 7 talking-head mnemonics: apply_speech_rhythm (zoom emphasis / pull negative), mask focus, cutout opinions, keyframe + warp pops, B-roll illustrations, and safe-zone guides.',
    descriptionZh: '按「口播剪辑七句口诀」全套编排：重点放大/负面缩小语义关键帧、圆形蒙版突出、观点抠像字在人后、事实插B-Roll、钩子创意变形并开启安全区辅助线。',
    skillIds: [
      'asr-transcribe',
      'silence-trim',
      'filler-cut',
      'punch-zoom',
      'broll-overlay-cutaway',
      'pip-split-screen',
      'styled-captions',
      'safe-zone-guard',
      'delivery-qa',
    ],
    prompt: 'Follow oral-7-rules-playbook: turn on safeZone guides, clean speech pauses, run apply_speech_rhythm with creative_warp on the talking clip, place B-roll or bento_card on V2 for facts, apply viralPill captions, and verify with get_frame.',
    promptZh: '按 oral-7-rules-playbook 七句口诀精剪为 9:16 竖屏：开启安全区辅助线、清理气口停顿、运行 apply_speech_rhythm 重点放大负面缩小并附带微变形、在事实处穿插 B-Roll 与数据卡、开启高亮字幕并用 get_frame 核验。',
  },
];

const VALID_ASPECTS = new Set<EditingTemplateRecipe['aspect']>(['16:9', '9:16', '1:1', '4:5']);
const VALID_CATS = new Set<EditingTemplateRecipe['category']>([
  'vlog',
  'talking_head',
  'short_form',
  'review',
  'podcast',
  'cinematic',
  'custom',
]);
const VALID_SKILL_ID_SET = new Set(EDITING_SKILLS_32.map((s) => s.id));

/**
 * Infers aspect ratio label from pixel dimensions.
 */
export function inferTemplateAspect(width: number, height: number): EditingTemplateRecipe['aspect'] {
  const ratio = width / Math.max(1, height);
  if (ratio < 0.7) return '9:16';
  if (ratio < 0.92) return '4:5';
  if (ratio <= 1.15) return '1:1';
  return '16:9';
}

/**
 * Snapshots the active timeline's aspect, looks, captions, split/PiP layout, audio enhancement,
 * and transitions into a reusable custom template recipe.
 */
export function buildTemplateFromProject(
  project: Project,
  overrides?: {
    id?: string;
    name?: string;
    description?: string;
    prompt?: string;
  }
): EditingTemplateRecipe {
  const aspect = inferTemplateAspect(project.width, project.height);
  const dur = Math.max(5, Math.round(projectDuration(project) || 30));
  const videoClips = project.clips.filter((c) => c.kind === 'video' || c.kind === 'image');
  const audioClips = project.clips.filter((c) => c.kind === 'audio');
  const primaryTrackId = project.videoTracks[0]?.id;
  const hasOverlayTrack = videoClips.some((c) => c.trackID !== primaryTrackId);
  const hasRoundedSplit = videoClips.some(
    (c) => (c.transform?.cornerRadius ?? 0) > 0.02 || Math.abs(c.transform?.x ?? 0) > 0.12
  );
  const hasZoom = videoClips.some((c) => Boolean(c.transform?.zoom) || (c.transform?.keyframes?.length ?? 0) > 0);
  const transitions = videoClips.map((c) => c.transitionIn?.kind).filter((k): k is NonNullable<typeof k> => Boolean(k));
  const looks = [...new Set(videoClips.map((c) => c.grade?.look).filter((l): l is string => Boolean(l)))];
  const hasCaptions = Boolean(project.captions && !project.captions.hidden);
  const hasStudioAudio = audioClips.some((c) => c.audioEnhance && c.audioEnhance !== 'off');
  const hasMusicDuck = project.audioTracks.some((t) => Boolean(t.duckUnder));
  const hasTitles = project.clips.some((c) => c.kind === 'text');

  const skillIds = ['probe-metadata'];
  if (videoClips.length > 1) skillIds.push('scene-tag-score');
  if (hasRoundedSplit) skillIds.push('pip-split-screen');
  else if (hasOverlayTrack) skillIds.push('broll-overlay-cutaway');
  if (hasZoom) skillIds.push('punch-zoom');
  if (looks.length) skillIds.push('unified-grade');
  if (transitions.length) skillIds.push('transition-rhythm');
  if (hasTitles) skillIds.push('kinetic-title-card');
  if (hasStudioAudio) skillIds.push('loudness-norm');
  if (hasMusicDuck) skillIds.push('bgm-ducking');
  if (hasCaptions) skillIds.push('styled-captions');
  skillIds.push('delivery-qa');

  const zhParts: string[] = [`剪出约 ${dur} 秒 ${aspect} 成片`];
  const enParts: string[] = [`Assemble a ${dur}s ${aspect} edit`];
  if (hasRoundedSplit) {
    zhParts.push('左侧圆角人像分屏布局');
    enParts.push('rounded split-screen speaker layout');
  } else if (hasOverlayTrack) {
    zhParts.push('在 V2 穿插辅助画面');
    enParts.push('overlay B-roll cutaways on V2');
  }
  if (looks[0]) {
    zhParts.push(`应用「${looks[0]}」调色`);
    enParts.push(`apply ${looks[0]} look`);
  }
  if (transitions[0]) {
    zhParts.push(`添加 ${transitions[0]} 转场`);
    enParts.push(`add ${transitions[0]} transitions`);
  }
  if (hasZoom) {
    zhParts.push('加入推拉缩放动态');
    enParts.push('add smooth zoom motion');
  }
  if (hasCaptions) {
    zhParts.push(`开启${project.captions?.preset === 'viralPill' ? '高亮胶囊' : ''}字幕`);
    enParts.push(`enable ${project.captions?.preset ?? 'styled'} captions`);
  }
  if (hasStudioAudio || audioClips.length > 0) {
    zhParts.push('均衡人声音量');
    enParts.push('equalize audio levels');
  }

  const baseTitleEn = overrides?.name?.trim() || `Custom ${aspect} Cut`;
  const baseTitleZh = overrides?.name?.trim() || `自定义 ${aspect} 模板`;
  const promptZh = overrides?.prompt?.trim() || `${zhParts.join('，')}。`;
  const promptEn = overrides?.prompt?.trim() || `${enParts.join(', ')}.`;
  const descDefaultZh = `${aspect} · 约 ${dur}s · 包含 ${skillIds.length} 项剪辑特征${looks[0] ? `（${looks[0]}）` : ''}`;
  const descDefaultEn = `${aspect} · ~${dur}s · ${skillIds.length} editing skills${looks[0] ? ` (${looks[0]})` : ''}`;

  return {
    id: overrides?.id?.trim() || `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: baseTitleEn,
    nameZh: baseTitleZh,
    category: 'custom',
    aspect,
    targetSeconds: dur,
    badge: `Custom · ${aspect}`,
    badgeZh: `自定义 · ${aspect}`,
    description: overrides?.description?.trim() || descDefaultEn,
    descriptionZh: overrides?.description?.trim() || descDefaultZh,
    skillIds,
    prompt: promptEn,
    promptZh,
    isCustom: true,
    createdAt: Date.now(),
  };
}

/**
 * Validates and normalizes an untrusted custom template payload from disk or JSON import.
 */
export function sanitizeUserTemplate(raw: unknown): EditingTemplateRecipe | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const prompt = String(obj.prompt ?? obj.promptZh ?? '').trim();
  const promptZh = String(obj.promptZh ?? obj.prompt ?? '').trim();
  const name = String(obj.name ?? obj.nameZh ?? '').trim();
  const nameZh = String(obj.nameZh ?? obj.name ?? '').trim();
  if (!prompt || !name) return undefined;

  const aspectRaw = String(obj.aspect ?? '16:9') as EditingTemplateRecipe['aspect'];
  const aspect = VALID_ASPECTS.has(aspectRaw) ? aspectRaw : '16:9';
  const catRaw = String(obj.category ?? 'custom') as EditingTemplateRecipe['category'];
  const category = VALID_CATS.has(catRaw) ? catRaw : 'custom';
  const targetSeconds = Math.max(3, Math.min(900, Math.round(Number(obj.targetSeconds) || 30)));
  const rawSkills = Array.isArray(obj.skillIds)
    ? obj.skillIds.map((x) => String(x)).filter((id) => VALID_SKILL_ID_SET.has(id))
    : [];
  const skillIds = rawSkills.length ? [...new Set(rawSkills)] : ['probe-metadata', 'delivery-qa'];
  const id =
    typeof obj.id === 'string' && obj.id.trim()
      ? obj.id.trim().slice(0, 80)
      : `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  return {
    id,
    name: name.slice(0, 80),
    nameZh: nameZh.slice(0, 80),
    category,
    aspect,
    targetSeconds,
    badge: String(obj.badge ?? `Custom · ${aspect}`).slice(0, 40),
    badgeZh: String(obj.badgeZh ?? `自定义 · ${aspect}`).slice(0, 40),
    description: String(obj.description ?? obj.descriptionZh ?? `${aspect} custom template`).slice(0, 220),
    descriptionZh: String(obj.descriptionZh ?? obj.description ?? `${aspect} 自定义剪辑模板`).slice(0, 220),
    skillIds,
    prompt: prompt.slice(0, 2000),
    promptZh: promptZh.slice(0, 2000),
    isCustom: true,
    createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : Date.now(),
  };
}

/**
 * Parses an imported/stored JSON template array into deduplicated valid entries.
 */
export function sanitizeUserTemplateList(raw: unknown): EditingTemplateRecipe[] {
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { templates?: unknown[] }).templates)
    ? (raw as { templates: unknown[] }).templates
    : [];
  const out: EditingTemplateRecipe[] = [];
  const seen = new Set<string>();
  for (const item of arr) {
    const tpl = sanitizeUserTemplate(item);
    if (!tpl || seen.has(tpl.id)) continue;
    seen.add(tpl.id);
    out.push(tpl);
  }
  return out;
}
