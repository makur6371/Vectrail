import type { CaptionPreset, Project, TransitionKind } from './types';
import { clipName, projectDuration } from './project';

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

export interface TemplateTrackRole {
  track: string;
  role: string;
  roleZh: string;
}

export interface TemplateStepSpec {
  phase: string;
  phaseZh: string;
  tool: string;
  params: string;
  detail: string;
  detailZh: string;
}

export interface TemplateRequiredAsset {
  slot: string;
  slotZh: string;
  kind: 'video' | 'audio' | 'image';
  optional?: boolean;
}

export interface TemplateBlueprint {
  stylePhilosophy: string;
  stylePhilosophyZh: string;
  look: string;
  captionPreset?: CaptionPreset | 'off';
  transition?: TransitionKind;
  boardStyle?: string;
  sfxCues?: string[];
  speechCleanup?: boolean;
  rhythmKeyframes?: boolean;
  tracks: TemplateTrackRole[];
  requiredAssets: TemplateRequiredAsset[];
  steps: TemplateStepSpec[];
  qaChecklist: string[];
  qaChecklistZh: string[];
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
  blueprint?: TemplateBlueprint;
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
    blueprint: {
      stylePhilosophy: 'Score camera motion & faces first, prune shaky opening tails, lock cuts to bar downbeats, glue scene shifts with short dissolves/slides, and duck BGM cleanly.',
      stylePhilosophyZh: '先做画面稳定与人脸评分剔除起步抖动，再按音乐重拍踩点切换，景别交替+克制滑入叠化与暖色胶片统一影调。',
      look: 'Warm film',
      transition: 'slideLeft',
      sfxCues: ['whoosh'],
      tracks: [
        { track: 'V1', role: 'Scored scenic & people B-roll cut to BPM beats', roleZh: '按高光评分与 BPM 重拍对齐的主画面' },
        { track: 'V2', role: 'Opening kinetic travel title card (slideUp)', roleZh: '开篇旅拍标题卡（上滑入场）' },
        { track: 'A1', role: 'Ambient camera audio (-16 dB) or natural sound', roleZh: '环境同期声（自动压低保留质感）' },
        { track: 'A2', role: 'Music track aligned to barPhase + whoosh on major act shift', roleZh: '踩点音乐主轨 + 段落转场音效' },
      ],
      requiredAssets: [
        { slot: '2+ scenic / action video clips', slotZh: '2 个以上风景/人物视频素材', kind: 'video' },
        { slot: 'Background music track (>= 8s)', slotZh: '背景音乐（>= 8 秒）', kind: 'audio', optional: true },
      ],
      steps: [
        { phase: '1. Score & Deduplicate', phaseZh: '1. 探针评分与去重', tool: 'analyze_media + look_at_media', params: 'frames=8', detail: 'Inspect shots and drop blurry/shaky starts.', detailZh: '抽帧查看画质与人脸，剔除起步抖动和重复废片。' },
        { phase: '2. Beat-Synced Cut', phaseZh: '2. 节拍混剪落轨', tool: 'auto_edit', params: 'target_seconds=35, look="Warm film", pace="normal"', detail: 'Align clip cuts to detected music beats & diversify shots.', detailZh: '按音乐节拍生成 35 秒 16:9 混剪，平衡全景与特写比例。' },
        { phase: '3. Motion & Look', phaseZh: '3. 影调、推拉与开篇字卡', tool: 'set_grade + set_zoom + add_title', params: 'look="Warm film", zoom="in", entrance="slideUp"', detail: 'Apply Warm film, subtle push-in on opener, clean opening title.', detailZh: '统一暖色胶片影调，首镜头轻推并与 V2 开篇字卡对齐。' },
        { phase: '4. Audio & QA', phaseZh: '4. 配乐避让与黑场巡检', tool: 'add_sfx + audit_cuts + get_frame', params: 'sfx="whoosh", auto_fix=true', detail: 'Layer whoosh on major act transition and run black-gap audit.', detailZh: '主转场点加 whoosh 音效并执行黑场与淡入淡出巡检。' },
      ],
      qaChecklist: ['Zero black gaps or un-faded audio cuts', 'First 2.5s features highest-aesthetic shot + opening title', 'Warm film look intensity uniform across V1'],
      qaChecklistZh: ['无黑场空隙或生硬音频断切', '前 2.5 秒为高审美开篇镜头+标题', '全片暖色胶片色调一致性完好'],
    },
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
    blueprint: {
      stylePhilosophy: 'Eliminate every breath gap >0.35s, mask jump cuts using alternating 1.0x/1.15x scales + V2 B-roll cutaways, level speech to -14 LUFS, and burn high-contrast pill captions.',
      stylePhilosophyZh: '剪掉 >0.35s 气口与口误，跳切处用 1.0x/1.15x 景别切换与 V2 B-Roll 遮瑕，人声统一 -14 LUFS 并匹配高亮胶囊字幕。',
      look: 'Film print',
      captionPreset: 'viralPill',
      transition: 'dissolve',
      sfxCues: ['pop', 'whoosh'],
      speechCleanup: true,
      tracks: [
        { track: 'V1', role: 'Jump-cut tightened speaker with alternating punch zooms', roleZh: '去气口口播主轨（跳切交替轻推景别）' },
        { track: 'V2', role: 'B-roll cutaways & hook title card above jump cuts', roleZh: 'V2 B-Roll 穿插画面与开篇钩子标题' },
        { track: 'A1', role: 'Speech track normalized + clean crossfades', roleZh: '主讲人声轨（音量均衡 + 防爆音淡化）' },
        { track: 'A2', role: 'Subtle pop/whoosh SFX on emphasis & B-roll entries', roleZh: 'A2 强调气泡音与 B-Roll 切入音效' },
      ],
      requiredAssets: [
        { slot: 'Primary talking-head video', slotZh: '主讲人口播视频', kind: 'video' },
        { slot: 'B-roll / product / screenshot inserts', slotZh: 'B-Roll 辅助画面/图片', kind: 'video', optional: true },
      ],
      steps: [
        { phase: '1. Format & ASR', phaseZh: '1. 竖屏规格与逐词转写', tool: 'set_sequence + transcribe_media', params: '1080x1920, 30fps', detail: 'Set 9:16 canvas and extract word-level transcript.', detailZh: '设为 1080x1920 竖屏并完成逐词时间轴转写。' },
        { phase: '2. Tighten & Punch-In', phaseZh: '2. 去气口与跳切遮瑕', tool: 'clean_speech_cuts + set_transform', params: 'scale=1.15 alternating', detail: 'Trim breath pauses and alternate 1.0x/1.15x framing on consecutive cuts.', detailZh: '自动裁剪气口停顿并在相邻跳切交替设置 1.15x 轻推景别。' },
        { phase: '3. V2 B-Roll & Captions', phaseZh: '3. 穿插 B-Roll 与高亮字幕', tool: 'place_clip + set_captions + set_grade', params: 'track="V2", preset="viralPill", look="Film print"', detail: 'Cover key claims with B-roll on V2 and enable highlighted captions.', detailZh: '在 V2 铺入 B-Roll 遮盖跳切，开启高亮胶囊字幕并套用胶片冲印。' },
        { phase: '4. Audio & Safe QA', phaseZh: '4. 响度均衡、音效与安全区核验', tool: 'level_audio + add_sfx + set_viewer_guides + audit_cuts', params: 'target=-14 LUFS, guides="safeZone"', detail: 'Normalize dialogue, add pop cues, verify bottom caption clears TikTok/Douyin UI.', detailZh: '均衡人声、点缀 pop 音效、核对底部字幕安全区并完成 QA。' },
      ],
      qaChecklist: ['No pause >0.4s in speech', 'Dialogue audible cleanly without clipping', 'Captions sit above bottom 15% safe zone'],
      qaChecklistZh: ['口播无明显卡顿气口', '相邻跳切有景别或 B-Roll 遮瑕', '字幕位于底部 15% 安全区之上'],
    },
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
    blueprint: {
      stylePhilosophy: 'Win the first 2 seconds: lead with the peak-motion/aesthetic shot pushed to 1.25x zoom + top hook title + impact hit, then cut every 1.0-1.6s on downbeats with punchy whipPan/flashWhite transitions.',
      stylePhilosophyZh: '前 2 秒必胜：最高光画面放首帧并叠加 1.25x 推镜与醒目开篇标题+重低音冲击，随后每 1.0-1.6 秒按鼓点快切并配白闪/摇镜转场。',
      look: 'Teal and orange',
      captionPreset: 'varietyYellow',
      transition: 'whipPan',
      sfxCues: ['impact', 'whoosh'],
      tracks: [
        { track: 'V1', role: 'Rapid beat-locked 9:16 shots (~1.2s avg) + Teal & orange', roleZh: '1.0-1.6s 高频踩点主镜头（青橙电影感）' },
        { track: 'V2', role: 'Top-third bold hook title (pop entrance, y=0.22)', roleZh: '顶部 1/3 强钩子大字标题（pop 弹入）' },
        { track: 'A1', role: 'Peak beat music / punchy camera sound', roleZh: '主bgm节奏轨/现场声' },
        { track: 'A2', role: 'Impact hit at 0.0s + whooshes on whipPan cuts', roleZh: '0.0s 重击开场音效 + 切镜嗖嗖声' },
      ],
      requiredAssets: [
        { slot: '3+ energetic video/photo clips', slotZh: '3 个以上高动态视频或图片素材', kind: 'video' },
        { slot: 'Upbeat music track', slotZh: '高燃节拍配乐', kind: 'audio', optional: true },
      ],
      steps: [
        { phase: '1. Peak Opener', phaseZh: '1. 9:16 画幅与首帧强钩子', tool: 'set_sequence + auto_edit', params: '1080x1920, pace="fast", target_seconds=20', detail: 'Reframe 9:16 and front-load highest-scoring peak shot in first 2s.', detailZh: '锁定 9:16 竖屏并把最高评分动态画面放到前 2 秒。' },
        { phase: '2. High-Contrast Look & FX', phaseZh: '2. 青橙影调与创意转场', tool: 'set_grade + set_transition + set_zoom', params: 'look="Teal and orange", transition="whipPan"/"flashWhite"', detail: 'Apply Teal and orange LUT + punch zoom + whipPan/flashWhite switches.', detailZh: '统一青橙电影感滤镜、首尾轻推并用摇镜/白闪转场提速。' },
        { phase: '3. Hook Card & Impact SFX', phaseZh: '3. 顶部大字钩子与冲击音效', tool: 'add_title + add_sfx + set_captions', params: 'entrance="pop", y=0.22, sfx="impact"+"whoosh"', detail: 'Place hook title in upper safe area synced to impact hit SFX.', detailZh: '在画面上方安全区放置弹入钩子标题，0 秒同步触发重击音效。' },
      ],
      qaChecklist: ['0-2s contains immediate motion/visual payoff + hook title', '9:16 crop centers main subjects without clipped heads', 'Cuts hit clean beats without flash frames'],
      qaChecklistZh: ['前 2 秒必须有强视觉冲击与钩子标题', '竖屏裁切主体居中不裁头', '转场节奏干净无黑帧'],
    },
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
    blueprint: {
      stylePhilosophy: 'Four-beat review arc: [0-4s Hero Shot] -> [4-16s First Impression] -> [16-34s Close-Up Specs & Freeze Callout] -> [34-45s Verdict]. Alternate speaker + detail on V2 with crisp click/ding cues.',
      stylePhilosophyZh: '严格按四拍评测结构：悬念开箱展示 -> 第一观感口播 -> 细节特写/V2画中画标注 -> 总结结论。配清脆点击/叮声确认卖点。',
      look: 'Film print',
      captionPreset: 'classic',
      transition: 'dissolve',
      sfxCues: ['click', 'ding'],
      speechCleanup: true,
      tracks: [
        { track: 'V1', role: '4-act primary sequence (hero + speaker + detail)', roleZh: '四拍评测主线（产品开箱/主讲/特写）' },
        { track: 'V2', role: 'Detail close-ups PiP, chapter titles (slideRight), bento spec card', roleZh: '细节特写/章节滑入标题/参数卡' },
        { track: 'A1', role: 'Leveled narration (-14 LUFS) + crisp unboxing foley', roleZh: '均衡解说人声与开箱拾音' },
        { track: 'A2', role: 'UI click / ding accents when specs or chapters appear', roleZh: '章节/卖点出现时的 click / ding 音效' },
      ],
      requiredAssets: [
        { slot: 'Hero product shot + unboxing/speaker footage', slotZh: '产品全景/开箱与细节特写素材', kind: 'video' },
        { slot: 'Additional detail photos/clips', slotZh: '补充特写镜头或参数图', kind: 'video', optional: true },
      ],
      steps: [
        { phase: '1. Trim & Order 4 Acts', phaseZh: '1. 收紧前奏与四拍结构编排', tool: 'clean_speech_cuts + auto_edit', params: 'target_seconds=45, pace="normal"', detail: 'Drop slow camera pickups and organize into Hero -> Look -> Detail -> Verdict.', detailZh: '剪掉拖沓起手动作，按四拍评测结构顺序排列镜头。' },
        { phase: '2. Detail Cutaways & Specs', phaseZh: '2. 特写画中画与章节标题', tool: 'place_clip + add_title + render_code_motion', params: 'track="V2", entrance="slideRight"', detail: 'Overlay close-ups on V2 and label key specs with slideRight titles.', detailZh: '在 V2 叠放细节特写并配合右侧滑入卖点标注字卡。' },
        { phase: '3. Color, Audio & SFX', phaseZh: '3. 影调统一与声音确认感', tool: 'set_grade + level_audio + add_sfx + set_captions', params: 'look="Film print", sfx="click"+"ding"', detail: 'Apply Film print color, level voice, place click/ding cues.', detailZh: '统一胶片冲印影调、均衡解说电平并加入确认音效。' },
      ],
      qaChecklist: ['First shot shows hero product clearly', 'Narration leveled consistently across acts', 'Specs titles clear bottom captions'],
      qaChecklistZh: ['开篇 3 秒内展示主角产品', '全片人声响度一致', '标注标题与底部字幕不重叠'],
    },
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
    blueprint: {
      stylePhilosophy: 'Keep dialogue authenticity intact: extract the highest-insight 35-55s spoken block, tighten only dead pauses >0.45s, use subtle breathing slow-zooms (1.06x) and high-taste editorial serif captions.',
      stylePhilosophyZh: '保留对谈呼吸真实感：锁定观点最密集的 35-55 秒核心片段，仅剪除 >0.45s 冷场空白，配优雅慢推微动与高质感杂志风混排字幕。',
      look: 'Film print',
      captionPreset: 'editorialMix',
      transition: 'dissolve',
      speechCleanup: true,
      tracks: [
        { track: 'V1', role: '9:16 reframed speaker with subtle slow punch-in', roleZh: '9:16 访谈主讲镜头（带缓推呼吸感）' },
        { track: 'V2', role: 'Minimalist topic header pill at top (fade)', roleZh: '顶部极简主题标签标题（淡入）' },
        { track: 'A1', role: 'Clean dialogue normalized to -14 LUFS', roleZh: '高保真对谈人声（-14 LUFS）' },
      ],
      requiredAssets: [
        { slot: 'Podcast / interview spoken clip', slotZh: '播客/访谈口播视频', kind: 'video' },
      ],
      steps: [
        { phase: '1. Mine Golden Segment', phaseZh: '1. ASR 转写与金句区间定位', tool: 'transcribe_media + get_transcript', params: 'word-level timestamps', detail: 'Find densest insight span from transcript.', detailZh: '基于逐词文稿提取完整核心论点区间。' },
        { phase: '2. Vertical Reframe & Tighten', phaseZh: '2. 9:16 构图与适度去停顿', tool: 'set_sequence + clean_speech_cuts + set_zoom', params: '1080x1920, zoom="inOut"', detail: 'Center speaker head with safe top room and remove dead air.', detailZh: '调整竖屏人像居中留白，裁去冷场停顿并加入柔和缓推。' },
        { phase: '3. Editorial Captions & Audio', phaseZh: '3. 混排杂志字幕与声场润色', tool: 'set_captions + set_grade + level_audio', params: 'preset="editorialMix", look="Film print"', detail: 'Apply editorialMix captions and Film print grade.', detailZh: '开启混排对比字幕、套用胶片冲印影调并均衡人声。' },
      ],
      qaChecklist: ['Starts cleanly on a full opening sentence', 'Headroom preserved below top topic pill', 'Dialogue clear without robotic over-cutting'],
      qaChecklistZh: ['以完整金句开篇不截断字首', '人物头顶保留安全留白', '人声自然连贯无机械卡顿感'],
    },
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
    blueprint: {
      stylePhilosophy: 'Anti-TikTok restraint: preserve 3.5-6.5s breathing shot durations, avoid jittery punch cuts, use gentle dissolves + subtle vignette/film grain, and taper music out gracefully.',
      stylePhilosophyZh: '克制系电影叙事：保留 3.5-6.5 秒长镜头呼吸感，禁用夸张弹跳特效，仅在时空转换加柔和叠化并辅以轻微暗角与胶片颗粒。',
      look: 'Film print',
      transition: 'dissolve',
      tracks: [
        { track: 'V1', role: 'Slow-paced scenic/story shots (4-6s) + Film print + subtle vignette/grain', roleZh: '4-6 秒呼吸感叙事主镜头 + 胶片影调与轻微颗粒暗角' },
        { track: 'V2', role: 'Poetic centered title card (fade entrance, opacity 0.9)', roleZh: '克制居中叙事片名（柔和淡入淡出）' },
        { track: 'A1', role: 'Warm atmospheric soundtrack with long 2.5s tail fadeOut', roleZh: '情绪配乐与 2.5 秒自然长淡出收尾' },
      ],
      requiredAssets: [
        { slot: 'Scenic or narrative video clips', slotZh: '风景或叙事视频素材', kind: 'video' },
        { slot: 'Ambient / piano / acoustic track', slotZh: '舒缓氛围或器乐配乐', kind: 'audio', optional: true },
      ],
      steps: [
        { phase: '1. Paced Assembly', phaseZh: '1. 舒缓节奏与长镜头精选', tool: 'auto_edit', params: 'pace="calm", target_seconds=45', detail: 'Select highest-aesthetic 3.5-6.5s moments in visual flow order.', detailZh: '保留长镜头呼吸空间并按景别舒适过渡排序。' },
        { phase: '2. Film Texture', phaseZh: '2. 胶片质感、叠化与暗角颗粒', tool: 'set_grade + set_transition + set_clip_effects', params: 'look="Film print", dissolve=0.65s, vignette=0.25, grain=0.14', detail: 'Apply Film print look, 0.65s dissolves, and soft film texture.', detailZh: '应用胶片冲印、0.65 秒柔和叠化及轻微胶片暗角颗粒。' },
        { phase: '3. Minimal Title & Fade', phaseZh: '3. 极简片名与音乐长淡出', tool: 'add_title + edit_clip + audit_cuts', params: 'entrance="fade", fadeOut>=2.0s', detail: 'Add subtle faded title and smooth audio tail fade-out.', detailZh: '添加淡入片名并确保片尾音画同步优雅落幕。' },
      ],
      qaChecklist: ['No abrupt <1.5s flash cuts', 'Music fades gently over >=1.8s at end', 'Grain/vignette remains subtle and organic'],
      qaChecklistZh: ['无破坏氛围的碎片快切', '片尾音乐具备 >=1.8 秒舒缓淡出', '暗角与颗粒克制自然不脏画面'],
    },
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
    blueprint: {
      stylePhilosophy: 'Split clarity for tutorials & AI demos: dark technical canvas on V1, cropped rounded speaker frame docked left (x=-0.27, scale=0.43, r=14%) on V2, animated workflow/code Code Motion card filling the right 60% on V3, plus keyboard/whoosh SFX.',
      stylePhilosophyZh: '科技/AI教程经典三轨结构：V1 深色工作室网格底图，V2 左侧圆角边框讲者浮窗（x=-0.27, scale=0.43），V3 右侧 60% 区域动态步骤流程图/代码演示，配打字机与翻页音效。',
      look: 'Coaxial cinema',
      captionPreset: 'viralPill',
      boardStyle: 'grid_dark',
      sfxCues: ['typing', 'whoosh', 'click'],
      speechCleanup: true,
      tracks: [
        { track: 'V1', role: 'Dark grid studio backdrop (add_explainer_board grid_dark)', roleZh: 'V1 深色工程网格讲解板（grid_dark）' },
        { track: 'V2', role: 'Left rounded portrait speaker card (scale=0.43, x=-0.27, borderWidth=4)', roleZh: 'V2 左侧圆角描边人像口播浮窗' },
        { track: 'V3', role: 'Right animated flowchart_steps / code_walkthrough (Code Motion)', roleZh: 'V3 右侧交互式流程图/代码演示动画' },
        { track: 'A1', role: 'Tightened speaker voiceover', roleZh: '去气口清晰主讲音频' },
        { track: 'A2', role: 'Typing & whoosh cues when steps/code reveal', roleZh: 'A2 步骤揭示时的打字声与切换音效' },
      ],
      requiredAssets: [
        { slot: '16:9 talking-head or screen-recording speaker video', slotZh: '横屏口播/演示视频', kind: 'video' },
      ],
      steps: [
        { phase: '1. Clean Speech', phaseZh: '1. 横屏设置与口播去气口', tool: 'set_sequence + transcribe_media + clean_speech_cuts', params: '1920x1080, 30fps', detail: 'Clean speech pauses and prepare transcript for step cues.', detailZh: '锁定 16:9 横屏画布，转写并自动剪掉口播气口停顿。' },
        { phase: '2. Backdrop + Left Card', phaseZh: '2. 深色网格底板与左侧圆角人像', tool: 'add_explainer_board + set_transform', params: 'style="grid_dark", x=-0.27, scale=0.43, corner_radius=0.14, border_width=4', detail: 'Lay grid_dark board on V1 and dock speaker card on V2 left.', detailZh: 'V1 铺设深色网格底图，人像置入 V2 左侧并加圆角细边框。' },
        { phase: '3. Right Code Motion', phaseZh: '3. 右侧代码/流程图动画落轨', tool: 'compose_tech_split / render_code_motion', params: 'template="flowchart_steps", dark=true', detail: 'Place synchronized Code Motion walkthrough on V3 right panel.', detailZh: '右侧生成同步步骤流程图或代码高亮演示卡片并置入 V3。' },
        { phase: '4. Captions, SFX & QA', phaseZh: '4. 胶囊高亮字幕、音效与成帧核验', tool: 'set_captions + add_sfx + get_frame', params: 'preset="viralPill", sfx="typing"+"whoosh"', detail: 'Enable viralPill captions, sync typing/whoosh SFX, inspect rendered frame.', detailZh: '开启高亮胶囊字幕、同步打字与滑页音效并抽帧验证遮挡。' },
      ],
      qaChecklist: ['Speaker card & right Code Motion never collide', 'Bottom captions remain legible over dark studio floor', 'get_frame confirms clean border & readable steps'],
      qaChecklistZh: ['左侧人像与右侧流程图无重叠裁切', '底部胶囊字幕高对比清晰', 'get_frame 验证边框与文字清晰可读'],
    },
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
    blueprint: {
      stylePhilosophy: 'Strict execution of the 7 Talking-Head Rules: (1) Cut pauses fast, (2) Zoom IN on emphasis words (1.18x) & pull OUT on negative/warning words (0.90x) with creative squash/tilt pops, (3) Circle/rect mask with crisp white border to spotlight focus, (4) Cutout opinion Text-Behind-Speaker, (5) B-Roll/Bento cards on factual claims, (6) Pop captions + SFX, (7) Safe-zone guide check.',
      stylePhilosophyZh: '严格执行「口播七句口诀」：重点放大（1.18x）、负面缩小（0.90x）+ 创意微变形、白边圆形蒙版突出、观点句叠放数据卡/B-Roll、全篇安全区辅助线护航。',
      look: 'Film print',
      captionPreset: 'viralPill',
      sfxCues: ['pop', 'whoosh', 'ding'],
      speechCleanup: true,
      rhythmKeyframes: true,
      tracks: [
        { track: 'V1', role: 'Cleaned speaker with apply_speech_rhythm + creative_warp keyframes', roleZh: '口播主轨（带重点放大/负面缩小语义关键帧）' },
        { track: 'V2', role: 'Masked focus inset / B-roll facts / bento_card metric overlays', roleZh: 'V2 事实 B-Roll、白边聚焦画中画或 Bento 数据卡' },
        { track: 'V3', role: 'Animated hook/point keyword callout titles (pop / slideLeft)', roleZh: 'V3 核心关键词花字标注' },
        { track: 'A1', role: 'Normalized speaker track (-14 LUFS)', roleZh: '均衡人声主轨' },
        { track: 'A2', role: 'Whoosh & pop SFX locked to zoom/warp semantic hits', roleZh: 'A2 踩中语义推拉关键帧的气泡与转场音效' },
      ],
      requiredAssets: [
        { slot: 'Talking-head video (transcribed or ready for ASR)', slotZh: '口播视频素材（支持自动转写提取重点词）', kind: 'video' },
        { slot: 'Optional B-roll for factual cutaways', slotZh: '辅助事实 B-Roll 素材', kind: 'video', optional: true },
      ],
      steps: [
        { phase: '1. Guides & Speech Clean', phaseZh: '1. 开启安全区与清理气口', tool: 'set_viewer_guides + transcribe_media + clean_speech_cuts', params: 'mode="safeZone"', detail: 'Show platform safe zone and trim spoken gaps.', detailZh: '激活 9:16 平台安全区辅助线并去除多余气口停顿。' },
        { phase: '2. Semantic Keyframe Rhythm', phaseZh: '2. 语义重点推拉与创意微变形', tool: 'apply_speech_rhythm', params: 'emphasis_scale=1.18, negative_scale=0.90, creative_warp=true', detail: 'Auto-place semantic zoom/tilt keyframes directly onto spoken cues.', detailZh: '根据转写词语义自动打入「重点放大 1.18x / 负面缩小 0.90x / 创意弹性微变形」关键帧。' },
        { phase: '3. Focus Mask & V2 Facts', phaseZh: '3. 蒙版突出、B-Roll 与音效点缀', tool: 'set_mask + place_clip + add_sfx + set_captions', params: 'border_width=6, captions="viralPill", sfx="pop"+"whoosh"', detail: 'Apply white-bordered focus inset or B-roll on V2 + SFX + captions.', detailZh: '在V2叠加白边蒙版或事实 B-Roll，开启胶囊高亮字幕并加点睛音效。' },
      ],
      qaChecklist: ['Semantic keyframes align visibly on waveform/transcript peaks', 'Safe-zone edges keep faces and captions clear of platform HUD', 'Audio SFX peaks never overpower spoken voice'],
      qaChecklistZh: ['关键帧缩放脉冲准确踩中重音词', '人物与字幕均处于平台安全区内', '点睛音效混音克制不盖人声'],
    },
  },
  {
    id: 'premium-oral-packaging',
    name: 'Premium Talking-Head Packaging',
    nameZh: '高级感口播分层包装 · 五分法',
    category: 'talking_head',
    aspect: '9:16',
    targetSeconds: 45,
    badge: '5-Part · Editorial',
    badgeZh: '五分法 · 高级字幕',
    description: 'Classifies speech via plan_talking_head_packaging, wraps speaker in talk_pack_frame, applies editorialMix captions + Coaxial cinema grade, and adds data_progress_ring / reality_callout.',
    descriptionZh: '按「口播文案五分法」自动拆解人/物/重点/金句/事件，叠加高级感口播框与混排对比字幕，配合同轴电影影调与数据圆环卡出片。',
    skillIds: [
      'asr-transcribe',
      'silence-trim',
      'punch-zoom',
      'broll-overlay-cutaway',
      'kinetic-title-card',
      'styled-captions',
      'unified-grade',
      'safe-zone-guard',
      'delivery-qa',
    ],
    prompt: 'Follow oral-5-part-packaging: run plan_talking_head_packaging with apply_emphasis=true, set captions to editorialMix, apply Coaxial cinema look, overlay talk_pack_frame on V2, and add data_progress_ring or reality_callout on key claims.',
    promptZh: '按 oral-5-part-packaging 精剪：先运行 plan_talking_head_packaging 提取五分法结构与重点词，开启 editorialMix 混排对比字幕并套用 Coaxial cinema 电影光影，叠加 talk_pack_frame 口播框与圆环/高亮卡片。',
    blueprint: {
      stylePhilosophy: 'High-ticket editorial packaging: classify speech into 5 roles (Golden Quote / Emphasis / Person-Object / Event / Transition), dress the frame in Coaxial cinema color + sleek talk_pack_frame border, editorialMix bilingual/contrast captions, and floating data cards.',
      stylePhilosophyZh: '高质感知识号五分法包装：自动拆分金句/重点词/人或物/事件/转折，搭配 Coaxial cinema 同轴电影光影、高级感口播框与宋体/无衬线混排对比字幕。',
      look: 'Coaxial cinema',
      captionPreset: 'editorialMix',
      sfxCues: ['ding', 'pop'],
      speechCleanup: true,
      tracks: [
        { track: 'V1', role: 'Speaker with Coaxial cinema LUT + subtle push on golden quotes', roleZh: 'V1 同轴电影感人像主轨（金句处自动推近）' },
        { track: 'V2', role: 'Sleek talk_pack_frame / corner-bordered cutout inset', roleZh: 'V2 高级感口播框 / 圆角质感边框' },
        { track: 'V3', role: 'Golden quote headline (slideUp + stroke) & data_progress_ring card', roleZh: 'V3 金句高光标题与数据进度圆环卡' },
        { track: 'A1', role: 'Studio-polished speech (-14 LUFS)', roleZh: '演播室级人声增强' },
        { track: 'A2', role: 'Subtle ding/pop cues on Golden Quote & Emphasis hits', roleZh: 'A2 金句与强调词处的微响提示音' },
      ],
      requiredAssets: [
        { slot: 'Talking-head video', slotZh: '口播主视频', kind: 'video' },
      ],
      steps: [
        { phase: '1. 5-Part Clause Plan', phaseZh: '1. 文案五分法拆解与重点提词', tool: 'plan_talking_head_packaging', params: 'apply_emphasis=true, preset="editorialMix"', detail: 'Classify spoken sentences and populate emphasisWords.', detailZh: '解析口播文本结构并自动写入字幕高亮词表。' },
        { phase: '2. Cinema Look & Frame', phaseZh: '2. 同轴光影与口播高级感外框', tool: 'set_grade + render_code_motion', params: 'look="Coaxial cinema", template="talk_pack_frame", track="V2"', detail: 'Apply Coaxial cinema look and frame speaker inside talk_pack_frame.', detailZh: '套用 Coaxial cinema 滤镜并在 V2 叠加高级感口播装饰框。' },
        { phase: '3. Quote & Data Packaging', phaseZh: '3. 混排字幕、数据卡与提示音', tool: 'set_captions + add_title + add_sfx + get_frame', params: 'preset="editorialMix", sfx="ding"+"pop"', detail: 'Place golden quote card + subtle SFX and visually verify.', detailZh: '点亮混排对比字幕、置入数据/金句卡并配轻柔提示音，抽帧验片。' },
      ],
      qaChecklist: ['Coaxial cinema shadow/highlight roll-off stays natural on skin', 'editorialMix highlights extracted emphasis words accurately', 'talk_pack_frame margins align cleanly with frame aspect'],
      qaChecklistZh: ['肤色在 Coaxial cinema 影调下自然不偏色', '混排字幕准确高亮五分法重点词', '口播框不遮挡眼部与底部字幕'],
    },
  },
  {
    id: 'vibe-motion-showcase',
    name: 'Vibe Motion 6-Style Reel',
    nameZh: '6 种高级动效 · 踩点混剪',
    category: 'short_form',
    aspect: '16:9',
    targetSeconds: 30,
    badge: '6 Styles · Beat Sync',
    badgeZh: '高级动效 · 创意转场',
    description: 'Combines cyber_holo, morph_cards, macro_3d, google_aura, reality_callout, and heatmap_grid synced to music beats with whipPan, flashWhite, and circleIris transitions.',
    descriptionZh: '将赛博全息、一镜到底变形、3D微距、谷歌柔光、AI接现实与热力格子按鼓点串剪，搭配快速摇镜、白闪和圆形虹膜创意转场。',
    skillIds: [
      'asr-transcribe',
      'highlight-quote-mine',
      'beat-align',
      'speed-ramp-accent',
      'kinetic-title-card',
      'unified-grade',
      'transition-rhythm',
      'sfx-riser-whoosh',
      'styled-captions',
      'delivery-qa',
    ],
    prompt: 'Follow vibe-motion-dual-layer and contact-sheet-beat-spotting: inspect beats on music, render morph_cards / macro_3d / google_aura / data_progress_ring clips aligned to beats, join with whipPan / flashWhite / circleIris transitions, and verify via get_frame.',
    promptZh: '按 vibe-motion-dual-layer 与踩点策略：分析音乐鼓点后依次生成 morph_cards / macro_3d / google_aura / data_progress_ring 动效段落，使用 whipPan / flashWhite / circleIris 创意转场衔接并用 get_frame 核验。',
    blueprint: {
      stylePhilosophy: 'Dual-layer motion rhythm: extract BPM Hit Points on music, cut high-impact camera/B-roll bursts between modular Code Motion showcases (morph_cards, macro_3d, google_aura, data_progress_ring), glued by whipPan/flashWhite/circleIris transitions & impact SFX.',
      stylePhilosophyZh: '结构层+叙事层双驱动：探测音乐重拍 Hit Points，将实拍画面与 6 大高级动效模块按鼓点卡位交替拼接，搭配摇镜/白闪/虹膜转场与重击音效。',
      look: 'Teal and orange',
      captionPreset: 'viralPill',
      transition: 'flashWhite',
      sfxCues: ['impact', 'whoosh', 'pop'],
      tracks: [
        { track: 'V1', role: 'Beat-locked footage + creative whipPan/flashWhite/circleIris switches', roleZh: 'V1 踩点实拍镜头（配摇镜/白闪/虹膜创意转场）' },
        { track: 'V2', role: 'Code Motion hero sequences (morph_cards / macro_3d / data_progress_ring)', roleZh: 'V2 高级代码动效卡（一镜变形/3D微距/数据圆环）' },
        { track: 'V3', role: 'Kinetic glitch/flipX chapter accents', roleZh: 'V3 故障/翻转冲击大字标签' },
        { track: 'A1', role: 'Beat-analyzed music track', roleZh: '节拍探测主音乐轨' },
        { track: 'A2', role: 'Impact hits & whooshes exact-locked to transition frames', roleZh: 'A2 精确对齐转场帧的撞击与嗖嗖音效' },
      ],
      requiredAssets: [
        { slot: '1+ video/image asset (or music for pure motion reel)', slotZh: '至少 1 个视频/图片或音乐素材', kind: 'video' },
        { slot: 'Beat-driven music track', slotZh: '强节奏鼓点音乐', kind: 'audio', optional: true },
      ],
      steps: [
        { phase: '1. Spotting Beats', phaseZh: '1. 音乐鼓点探测与分段踩点', tool: 'analyze_media + look_at_media', params: 'beat detection + contact sheet', detail: 'Find BPM and downbeat Hit Points before assembling clips.', detailZh: '获取精确 BPM 与重拍时间戳。' },
        { phase: '2. Motion & Transition Grid', phaseZh: '2. 高级动效渲染与创意转场串剪', tool: 'render_code_motion + set_transition', params: 'morph_cards/macro_3d/data_progress_ring, whipPan/flashWhite/circleIris', detail: 'Render motion beats cleanly and connect clips with creative transitions.', detailZh: '生成高质感 Code Motion 模块并用三类创意转场踩拍衔接。' },
        { phase: '3. Hit SFX & Strip Verify', phaseZh: '3. 转场音效同步与多帧巡检', tool: 'add_sfx + inspect_timeline_strip + audit_cuts', params: 'sfx="impact"+"whoosh"', detail: 'Place impact/whoosh on beat seams and verify multi-frame strip.', detailZh: '在转场帧精准落位冲击音效，并通过 Timeline Strip 抽检构图。' },
      ],
      qaChecklist: ['Every Code Motion segment pre-inspected cleanly', 'Creative transitions land cleanly on beat boundaries', 'Zero black frames between V1 & V2 switches'],
      qaChecklistZh: ['每个代码动效预览无裁剪/文字重叠', '转场与音效精确落在鼓点位置', 'V1/V2 切换无黑场闪帧'],
    },
  },
  {
    id: 'explainer-board-4stage',
    name: '4-Stage Explainer Board & SFX',
    nameZh: '0-1-2-3 口播讲解板 · 特效音效流',
    category: 'talking_head',
    aspect: '9:16',
    targetSeconds: 45,
    badge: '4-Stage · Board+SFX',
    badgeZh: '讲解板 · 白边 · 音效',
    description: '4-stage creator workflow: speech-gap cuts (1), textured xuan_paper/blackboard backdrop + white-bordered circle mask + animated typewriter/slideLeft titles (2), vignette/grain FX + procedural SFX cues (3).',
    descriptionZh: '实战 0-1-2-3 四步精剪：剪气口与配字幕 -> 宣纸/黑板讲解背景板 + 人物白色描边蒙版 + 打字机/滑入花字 -> 暗角颗粒氛围特效 + 嗖嗖/叮声内置音效。',
    skillIds: [
      'asr-transcribe',
      'silence-trim',
      'filler-cut',
      'pip-split-screen',
      'kinetic-title-card',
      'styled-captions',
      'sfx-riser-whoosh',
      'unified-grade',
      'delivery-qa',
    ],
    prompt: 'Follow talking-head-4stage-master: clean speech gaps, add_explainer_board(style="xuan_paper"), place speaker on V2 with set_mask(shape="circle", border_width=6, border_color="#FFFFFF"), add typewriter/slideLeft titles, apply subtle vignette/grain via set_clip_effects, layer whoosh/ding SFX via add_sfx, and inspect with get_frame.',
    promptZh: '按 talking-head-4stage-master 四步精剪：清理口播气口后，用 add_explainer_board 生成宣纸/黑板讲解底图，人像置入 V2 并套用白色描边圆形蒙版，叠加打字机/滑入花字、暗角颗粒质感与 whoosh/ding 音效并用 get_frame 核验。',
    blueprint: {
      stylePhilosophy: 'Complete 0-1-2-3 Master Workflow: (1) Cut pauses & speed up slack segments + editorial captions; (2) Lay real textured Xuan-paper/blackboard canvas on V1, mask/cutout speaker on V2 with crisp 6px white sticker outline, add typewriter & slideLeft keyword titles on V3; (3) Finish with subtle vignette/film grain FX + whoosh/ding/typing SFX cues.',
      stylePhilosophyZh: '完整落地 0-1-2-3 四步精剪流程：① 一阶段去气口配对比字幕；② 二阶段 V1 铺真纹理宣纸/黑板讲解底图，V2 人物套 6px 白色描边圆形蒙版（或 AI 无绿幕抠像字在人后），V3 叠加打字机/滑入花字；③ 三阶段叠加暗角/颗粒特效与嗖嗖/叮声内置音效。',
      look: 'Film print',
      captionPreset: 'editorialMix',
      transition: 'slideLeft',
      boardStyle: 'xuan_paper',
      sfxCues: ['whoosh', 'ding', 'typing'],
      speechCleanup: true,
      tracks: [
        { track: 'V1', role: 'Textured explainer board PNG (xuan_paper / blackboard)', roleZh: 'V1 高清程序化纹理讲解板（宣纸/黑板质感）' },
        { track: 'V2', role: 'Speaker cutout or white-bordered circle mask (6px #FFFFFF) + subtle vignette', roleZh: 'V2 主讲人（6px 纯白描边圆形蒙版 / 或 rembg 抠像白边）' },
        { track: 'V3', role: 'Typewriter / slideLeft point titles with high-contrast pill box', roleZh: 'V3 打字机与水平滑入重点花字（高对比底框）' },
        { track: 'A1', role: 'Pause-trimmed normalized speaker dialogue', roleZh: '清理气口且响度统一的口播人声' },
        { track: 'A2', role: 'Procedural whoosh, ding, and typing SFX aligned to title & board transitions', roleZh: 'A2 对齐花字与画面切换的嗖嗖/叮/打字音效' },
      ],
      requiredAssets: [
        { slot: 'Talking-head / teaching video clip', slotZh: '口播或知识讲解主视频', kind: 'video' },
        { slot: 'Optional diagram / reference photo overlay', slotZh: '可选辅助配图或演示片段', kind: 'image', optional: true },
      ],
      steps: [
        { phase: 'Stage 1 · Cuts & Captions', phaseZh: '第 1 步 · 粗剪去气口与字幕', tool: 'transcribe_media + clean_speech_cuts + set_captions', params: 'preset="editorialMix"', detail: 'Tighten pauses, normalize dialogue, and enable editorialMix captions.', detailZh: '删去停顿气口、均衡人声并开启对比混排字幕。' },
        { phase: 'Stage 2 · Board + Border Mask', phaseZh: '第 2 步 · 讲解板、白边蒙版与动画花字', tool: 'add_explainer_board + set_mask / rembg_cutout + add_title', params: 'style="xuan_paper", shape="circle", border_width=6, entrance="typewriter"/"slideLeft"', detail: 'Place textured board on V1, bordered speaker on V2, animated titles on V3.', detailZh: 'V1 铺宣纸讲解底板，V2 人像套 6px 白边圆形蒙版（无绿幕可用 rembg_cutout 实现不规则白边+字在人后），V3 加打字机/滑入花字。' },
        { phase: 'Stage 3 · Visual FX & SFX', phaseZh: '第 3 步 · 暗角颗粒与点睛音效', tool: 'set_clip_effects + add_sfx + get_frame', params: 'vignette=0.38, grain=0.18, sfx="whoosh"+"ding"+"typing"', detail: 'Add cohesive vignette/grain finish, sync SFX cues on A2, inspect frame.', detailZh: '给背景板/画面加暗角与胶片颗粒，A2 配上对应音效并抽帧验证文字与边框清晰度。' },
      ],
      qaChecklist: ['White sticker/circle border clearly frames speaker without harsh clipping', 'Dark title text remains sharp over xuan_paper without muddy shadow', 'SFX cues align within 1 frame of title/board reveals'],
      qaChecklistZh: ['白色描边完整环绕人物/圆框无断裂', '宣纸底上深色大字清晰锐利无脏阴影', '音效精确对齐花字与转场触发帧'],
    },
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
 * Finds a built-in or custom editing template by exact ID, [TEMPLATE:<id>] marker, or name match.
 */
export function findEditingTemplate(
  idOrPrompt: string,
  customTemplates: EditingTemplateRecipe[] = []
): EditingTemplateRecipe | undefined {
  const all = [...customTemplates, ...EDITING_TEMPLATES];
  const marker = extractTemplateMarkerId(idOrPrompt);
  if (marker) {
    const byMarker = all.find((t) => t.id === marker);
    if (byMarker) return byMarker;
  }
  const trimmed = idOrPrompt.trim();
  const exact = all.find((t) => t.id === trimmed);
  if (exact) return exact;
  const lower = trimmed.toLowerCase();
  return all.find(
    (t) =>
      lower === t.name.toLowerCase() ||
      lower === t.nameZh.toLowerCase() ||
      lower.includes(`[template:${t.id.toLowerCase()}]`)
  );
}

/**
 * Extracts an explicit [TEMPLATE:<id>] marker from a compiled execution prompt.
 */
export function extractTemplateMarkerId(prompt: string): string | undefined {
  const m = prompt.match(/\[TEMPLATE:([a-z0-9_-]+)\]/i);
  return m?.[1]?.trim() || undefined;
}

/**
 * Compiles a template's full non-watered-down blueprint (methodology, track layout, exact tool calls & params, QA)
 * into an actionable execution prompt usable by both Local Magic and Codex/Claude/Cloud MCP agents.
 */
export function compileTemplateExecutionPrompt(
  tpl: EditingTemplateRecipe,
  locale: 'en' | 'zh' = 'en'
): string {
  const bp = tpl.blueprint;
  if (!bp) {
    return `[TEMPLATE:${tpl.id}] ${locale === 'zh' ? tpl.promptZh : tpl.prompt}`;
  }
  const isZh = locale === 'zh';
  const trackLines = bp.tracks
    .map((tr) => `  - ${tr.track}: ${isZh ? tr.roleZh : tr.role}`)
    .join('\n');
  const stepLines = bp.steps
    .map(
      (st, i) =>
        `  ${i + 1}. [${isZh ? st.phaseZh : st.phase}] ${st.tool} (${st.params}) — ${isZh ? st.detailZh : st.detail}`
    )
    .join('\n');
  const qa = (isZh ? bp.qaChecklistZh : bp.qaChecklist).join('; ');
  if (isZh) {
    return [
      `[TEMPLATE:${tpl.id}] 执行完整模板「${tpl.nameZh}」（画幅 ${tpl.aspect} · 目标约 ${tpl.targetSeconds}s · 影调 ${bp.look}）`,
      `核心思路：${bp.stylePhilosophyZh}`,
      `核心指令：${tpl.promptZh}`,
      `多轨结构：\n${trackLines}`,
      `标准执行步骤（MCP Agent 建议优先用 run_mcp_batch 或 apply_template 一次落地）：\n${stepLines}`,
      `交付验收：${qa}`,
    ].join('\n');
  }
  return [
    `[TEMPLATE:${tpl.id}] Execute full template "${tpl.name}" (${tpl.aspect}, ~${tpl.targetSeconds}s, look: ${bp.look})`,
    `Philosophy: ${bp.stylePhilosophy}`,
    `Directive: ${tpl.prompt}`,
    `Track Architecture:\n${trackLines}`,
    `Execution Steps (MCP agents: prefer run_mcp_batch or apply_template to minimize round-trips):\n${stepLines}`,
    `QA Checklist: ${qa}`,
  ].join('\n');
}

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
  const hasMasks = videoClips.some((c) => Boolean(c.mask));
  const hasEffects = videoClips.some((c) => Boolean(c.effects));
  const hasBorders = videoClips.some((c) => (c.mask?.borderWidth ?? c.transform?.borderWidth ?? 0) > 0);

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
  if (audioClips.some((c) => /sfx-/i.test(clipName(project, c)))) skillIds.push('sfx-riser-whoosh');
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
  if (hasMasks || hasBorders) {
    zhParts.push('保持蒙版与描边边框构图');
    enParts.push('keep mask and sticker border styling');
  }
  if (hasEffects) {
    zhParts.push('保留暗角颗粒画面特效');
    enParts.push('apply clip visual effects');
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
    blueprint: {
      stylePhilosophy: `Captured from live timeline (${videoClips.length} visual clips, ${audioClips.length} audio clips).`,
      stylePhilosophyZh: `提取自当前时间轴实剪结构（${videoClips.length} 个视觉片段、${audioClips.length} 个音频片段）。`,
      look: looks[0] ?? 'Warm film',
      captionPreset: hasCaptions ? (project.captions?.preset ?? 'classic') : undefined,
      transition: transitions[0],
      tracks: [
        { track: 'V1', role: hasRoundedSplit ? 'Background / studio layer' : 'Primary visual timeline', roleZh: hasRoundedSplit ? '背景/底图轨道' : '主画面轨道' },
        ...(hasOverlayTrack || hasTitles ? [{ track: 'V2', role: 'Cutaways, PiP & titles', roleZh: '画中画、辅助画面与标题轨道' }] : []),
        ...(audioClips.length > 0 ? [{ track: 'A1', role: 'Dialogue & soundscape', roleZh: '人声与声效轨道' }] : []),
      ],
      requiredAssets: [{ slot: 'Video/image source clips', slotZh: '视频或图片基础素材', kind: 'video' }],
      steps: [
        {
          phase: '1. Canvas & Assembly',
          phaseZh: '1. 画幅与剪辑组装',
          tool: 'set_sequence + auto_edit',
          params: `${project.width}x${project.height}, target=${dur}s`,
          detail: promptEn,
          detailZh: promptZh,
        },
      ],
      qaChecklist: ['Check frames with get_frame and run audit_cuts'],
      qaChecklistZh: ['使用 get_frame 检查构图并执行 audit_cuts'],
    },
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
  const bp =
    obj.blueprint && typeof obj.blueprint === 'object'
      ? (obj.blueprint as TemplateBlueprint)
      : undefined;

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
    ...(bp ? { blueprint: bp } : {}),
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
