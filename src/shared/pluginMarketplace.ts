export type PluginMarketplaceCategory =
  | 'all'
  | 'device_import'
  | 'editing_templates'
  | 'ai_avatar'
  | 'audio_voice'
  | 'workflow';

export type PluginMarketplaceStatus = 'installed' | 'built_in' | 'managed_runtime' | 'coming_soon';

export type MarketplaceActionType =
  | 'open_agent_connector'
  | 'open_full_pi_runtime'
  | 'open_dji'
  | 'open_ios'
  | 'open_media'
  | 'open_templates'
  | 'open_highlights'
  | 'open_dubbing'
  | 'open_rembg'
  | 'roadmap';

export interface MarketplaceCategoryTab {
  id: PluginMarketplaceCategory;
  label: string;
  labelZh: string;
}

export interface MarketplacePluginEntry {
  id: string;
  runtimePluginId?: string;
  category: Exclude<PluginMarketplaceCategory, 'all'>;
  status: PluginMarketplaceStatus;
  version: string;
  author: string;
  name: string;
  nameZh: string;
  tagline: string;
  taglineZh: string;
  description: string;
  descriptionZh: string;
  capabilities: string[];
  capabilitiesZh: string[];
  tags: string[];
  actionType: MarketplaceActionType;
}

export const MARKETPLACE_CATEGORIES: MarketplaceCategoryTab[] = [
  { id: 'all', label: 'All', labelZh: '全部' },
  { id: 'device_import', label: 'Device Import', labelZh: '设备导入' },
  { id: 'editing_templates', label: 'Templates', labelZh: '剪辑模板' },
  { id: 'ai_avatar', label: 'Digital Human', labelZh: '数字人口播' },
  { id: 'audio_voice', label: 'Voice & Audio', labelZh: '配音音频' },
  { id: 'workflow', label: 'Automation', labelZh: '自动化流' },
];

export const PLUGIN_MARKETPLACE_CATALOG: MarketplacePluginEntry[] = [
  {
    id: 'full-pi-runtime',
    category: 'workflow',
    status: 'managed_runtime',
    version: '1.12.0',
    author: 'Vectrail Official',
    name: 'Official Agent Engine Extension · Full Pi SDK',
    nameZh: '官方 Agent 引擎扩展 · 完整版 Pi',
    tagline: 'Optional, separately installed runtime for Vectrail’s built-in Agent',
    taglineZh: '内置 Agent 的可选独立完整版引擎',
    description: 'The full built-in Agent is installed on demand from the pinned official SDK or a verified offline package; validate, activate, repair or restore a retained version. No lightweight fallback. Platform and license gates apply.',
    descriptionZh: '完整内置 Agent 按需安装，可从固定官方源下载或离线安装、验证、启用、修复和恢复保留版本。不会自动使用轻量引擎；实际可用性受平台及许可门禁限制。',
    capabilities: ['No permanent external CLI process', 'Pinned SDK version and local install validation', 'Preserve projects and sessions on engine switch'],
    capabilitiesZh: ['不需要常驻外部 CLI 进程', '固定 SDK 版本和本地安装验证', '引擎切换保留项目与会话'],
    tags: ['Pi', 'SDK', 'Agent', '运行时'],
    actionType: 'open_full_pi_runtime',
  },
  {
    id: 'agent-connector',
    runtimePluginId: 'agent-connector',
    category: 'workflow',
    status: 'built_in',
    version: '2.0.0',
    author: 'Vectrail Official',
    name: 'Agent Connector & Model Access',
    nameZh: 'Agent 连接器与模型接入',
    tagline: 'Discover local agents & real models, then edit with them',
    taglineZh: '发现本机 Agent 与真实模型，并直接在 Vectrail 内剪辑',
    description:
      'Official technical plugin. Detects local agent runtimes (Codex, Claude, OpenCode, Pi, Antigravity, MiniMax, …), lists real model catalogs including the Magpie gateway, and bridges multi-turn runs into Vectrail. Disabled by default; enable to connect. No credentials are read or copied and no Plus inference is started.',
    descriptionZh:
      '官方技术插件。检测本机 Agent 运行时（Codex、Claude、OpenCode、Pi、Antigravity、MiniMax 等），列出真实模型目录（含 Magpie 网关），并把多轮运行桥接进 Vectrail。默认停用，启用后连接。不读取或复制任何凭据，不启动 Plus 推理。',
    capabilities: [
      'Runtime auto-discovery with honest installed / available / missing status',
      'Real model catalog (per-agent, free-tier flagged) via Magpie read-only',
      'Multi-turn editing bridge with approval / undo / save & project safety',
    ],
    capabilitiesZh: [
      '运行时自动发现，如实区分已安装 / 可用 / 缺失',
      '经 Magpie 只读获取真实模型目录（按 Agent、标注免费额度）',
      '多轮剪辑桥接，含审批 / 撤销 / 保存与工程安全',
    ],
    tags: ['Codex', 'Claude', 'OpenCode', 'Magpie'],
    actionType: 'open_agent_connector',
  },
  {
    id: 'media-link-import',
    runtimePluginId: 'media-link-import',
    category: 'workflow',
    status: 'installed',
    version: '0.2.0',
    author: 'Vectrail Official',
    name: 'Universal Video Link Import',
    nameZh: '万能视频链接解析导入',
    tagline: 'Paste links, resolve, download, verify & import',
    taglineZh: '粘贴链接即可解析、下载、校验并导入素材库',
    description:
      'Multi-platform link resolver powered by the local yt-dlp engine. Extracts links from share text, previews formats, downloads selected quality, verifies with FFprobe, and imports directly into Vectrail.',
    descriptionZh:
      '基于本地 yt-dlp 引擎的多平台链接解析器，支持从分享文本中提取链接、画质预览、下载所选清晰度、FFprobe 校验并自动导入工程。',
    capabilities: [
      'Three resolvers: local DTK signing, public BugPk API, and yt-dlp',
      'Douyin, TikTok, XHS, Bilibili, YouTube, Kuaishou and more',
      'Preview player, one-click quality pick, cancel, retry, FFprobe verify',
    ],
    capabilitiesZh: [
      '三条解析线路：本地 DTK 签名、公共 BugPk 接口、yt-dlp',
      '覆盖抖音、TikTok、小红书、B站、YouTube、快手等',
      '预览播放、一键选清晰度、取消重试、FFprobe 校验入库',
    ],
    tags: ['yt-dlp', '抖音', '小红书', 'B站', 'YouTube'],
    actionType: 'open_media',
  },
  {
    id: 'dji-wireless-import',
    runtimePluginId: 'dji-wireless-import',
    category: 'device_import',
    status: 'installed',
    version: '1.1.0',
    author: 'Vectrail Official',
    name: 'DJI Wireless Import',
    nameZh: 'DJI 无线素材导入',
    tagline: 'BLE wake + direct camera Wi-Fi offload & auto-import',
    taglineZh: '蓝牙配对唤醒 + 相机 Wi-Fi 高速原片直传与自动入库',
    description:
      'Supports Osmo Pocket 3 / 4 / 4 Pro, Osmo Action 4-6, Osmo Nano and Xtra Edge Pro with resumable HTTP Range transfers, SHA-256 checksums, and direct 192.168.2.1 Wi-Fi mode.',
    descriptionZh:
      '支持 Osmo Pocket 3 / 4 / 4 Pro、Action 4-6、Nano 与 Xtra Edge Pro；支持 HTTP 断点续传、SHA-256 校验及 192.168.2.1 免蓝牙直连模式。',
    capabilities: [
      'BLE wake & pairing + direct Wi-Fi fallback',
      'HTTP Range resume & SHA-256 integrity verification',
      'Simulated mock camera for offline testing',
    ],
    capabilitiesZh: [
      '蓝牙唤醒配对 + 已连热点免蓝牙直连兜底',
      '大文件断点续传与 SHA-256 完整性校验',
      '内置模拟相机，无实机也能测试入库链路',
    ],
    tags: ['BLE', 'Wi-Fi', 'Osmo', 'SHA-256'],
    actionType: 'open_dji',
  },
  {
    id: 'highlight-clipper',
    runtimePluginId: 'highlight-clipper',
    category: 'workflow',
    status: 'installed',
    version: '0.1.0',
    author: 'Vectrail Official',
    name: 'Long-Video Highlight Clipper',
    nameZh: '长视频高光拆条',
    tagline: 'Extract viral hooks, highlights & captions from podcasts or courses',
    taglineZh: '自动提取播客/访谈/网课高光片段、Hook 评分与发布文案',
    description:
      'Analyzes transcribed long-form videos (local or imported via link), ranks high-retention hook segments, generates ready-to-post captions, and appends selected cuts to V1/A1.',
    descriptionZh:
      '针对本地或链接导入的长视频转录内容自动识别黄金前 3 秒 Hook 与高密度段落，生成发布文案并一键附带 30ms 淡入淡出插入时间线。',
    capabilities: [
      'Hook strength & speech-density segment scoring',
      'Ready-to-copy social captions per highlight',
      'One-click multi-segment timeline assembly',
    ],
    capabilitiesZh: [
      '支持 Hook 强度与口播密度智能打分排序',
      '为每条切片生成可直接复制的社媒发布文案',
      '勾选高光片段一键写入 V1/A1 并支持导出剪映/FCPXML',
    ],
    tags: ['播客切片', '高光提取', 'Hook', 'MCP'],
    actionType: 'open_highlights',
  },
  {
    id: 'editing-templates-engine',
    category: 'editing_templates',
    status: 'built_in',
    version: '1.1.0',
    author: 'Vectrail Official',
    name: '16/32 Editing Skills & Templates',
    nameZh: '16/32 剪辑技能与模板引擎',
    tagline: 'Composable 32-skill editing recipes inside Magic Studio',
    taglineZh: '内置 16 核心 / 32 全量剪辑技能、8 套成片模板与 8 套代码动效模板',
    description:
      'Combines probe, dead-air trim, beat sync, J/L-cut, B-roll coverage, zoom punch-ins, and pre-delivery QA checks into one-click Magic Studio recipes.',
    descriptionZh:
      '将探针、气口裁剪、BPM 踩点、J/L-Cut、B-Roll 覆盖、跳切轻推与成片自检组合为一键配方，支持直接装配进 Magic 工作台。',
    capabilities: [
      '16 Core + 16 Pro composable editing skills',
      '8 vertical presets & 8 renderable Code Motion scenes',
      'Works with Local, Cloud AI, Codex & Claude backends',
    ],
    capabilitiesZh: [
      '16 核心 + 16 进阶模块化剪辑技能自由拼接',
      '覆盖口播七句口诀、旅拍、9:16 快剪、科技分屏等 8 套成片配方与 8 套透明动效',
      '兼容本地规则与云端/Codex/Claude 智能执行',
    ],
    tags: ['16/32 Skills', 'Vlog', '口播', '9:16'],
    actionType: 'open_templates',
  },
  {
    id:'apple-ios-import',runtimePluginId:'apple-ios-import',category:'device_import',status:'installed',
    version:'0.1.0 Beta',author:'Vectrail Official',name:'iPhone / iPad Direct Import (Beta)',nameZh:'iPhone / iPad 原片导入（Beta）',
    tagline:'Windows trusted USB, LocalSend LAN, or external NekoDrop folder',taglineZh:'Windows USB、LocalSend 局域网或外部 NekoDrop 接收目录',
    description:'Explicitly select original photos and videos over USB, or receive files using the separate LocalSend iOS app. Verified copies are staged; import into the current media library only when confirmed. Device compatibility requires testing.',
    descriptionZh:'USB 手动选择照片与原片，或通过 iPhone/iPad 上另行安装的 LocalSend 同一局域网发送。接收后校验文件长度，再由用户明确确认入库。NekoDrop 需独立安装；仅监听专用接收目录。真实设备与网卡兼容性待验证。',
    capabilities:['USB supports Windows only, requires unlock and trust','LocalSend receiver off by default; explicitly approve each request','No automatic iCloud sync or deletion; original files retained'],
    capabilitiesZh:['USB 当前仅 Windows，需解锁并信任电脑','局域网接收默认关闭，每次传输手动批准','不自动同步 iCloud，不删除手机文件，保留原件'],
    tags:['iPhone','iPad','USB','LocalSend','Beta'],
    actionType:'open_ios',
  },
  {
    id: 'digital-human-avatar',
    category: 'ai_avatar',
    status: 'coming_soon',
    version: 'Roadmap',
    author: 'Vectrail Ecosystem',
    name: 'Digital Human Talking-Head Studio',
    nameZh: '数字人口播与画中画工作流',
    tagline: 'Script-to-avatar presenter clips with auto B-Roll & captions',
    taglineZh: '输入文稿或音频自动生成数字人口播画面，并联动 B-Roll 混剪',
    description:
      'Generate consistent talking-head presenter segments on transparent or virtual studio backgrounds, then automatically interleave B-roll and dynamic highlight subtitles.',
    descriptionZh:
      '支持本地/云端数字人形象驱动、绿幕与透明背景口播合成，生成后直接落轨并与 B-Roll 画面、高亮字幕联动排版。',
    capabilities: [
      'Lip-synced talking-head track generation',
      'Auto picture-in-picture & corner presenter layout',
      'Synced word-level caption styling',
    ],
    capabilitiesZh: [
      '文本/语音驱动口型同步的数字人口播片段生成',
      '一键切换全屏口播与角标画中画版式',
      '自动对齐逐词高亮字幕与章节大字卡',
    ],
    tags: ['数字人', '口播', 'Avatar', 'PiP'],
    actionType: 'roadmap',
  },
  {
    id: 'voice-clone-dubbing',
    runtimePluginId: 'voice-clone-dubbing',
    category: 'audio_voice',
    status: 'installed',
    version: '0.1.0',
    author: 'Vectrail Official',
    name: 'AI Voiceover & Multi-Language Dubbing',
    nameZh: 'AI 云端配音与多语种译制',
    tagline: 'Synthesize narrator speech, translate scripts, and auto-duck BGM',
    taglineZh: '全云端 TTS 旁白合成、双语字幕翻译与自动避让配音音轨',
    description:
      'Cloud-first TTS voiceover synthesis (OpenAI / ElevenLabs), LLM multi-language bilingual caption translation, and auto-ducked dubbing tracks.',
    descriptionZh:
      '免下载本地大模型：调用云端 TTS 合成旁白配音、LLM 一键生成多语种双语字幕并自动为背景音乐设置闪避。',
    capabilities: [
      'Cloud TTS narration (OpenAI / ElevenLabs) with auto caption words',
      'Multi-language bilingual caption translation via Cloud LLM',
      'Automatic BGM audio ducking under generated voiceovers',
    ],
    capabilitiesZh: [
      '云端 TTS 旁白生成并自动生成时间轴字幕词',
      '基于云端大模型的双语对照字幕翻译与外语配音轨合成',
      '入轨自动为已有背景音乐设置闪避避让 (Ducking)',
    ],
    tags: ['TTS', '双语字幕', '多语种', 'Cloud'],
    actionType: 'open_dubbing',
  },
  {
    id: 'rembg-matting',
    runtimePluginId: 'rembg-matting',
    category: 'workflow',
    status: 'installed',
    version: '1.0.0',
    author: 'Vectrail · rembg',
    name: 'AI Portrait & Subject Cutout (rembg)',
    nameZh: 'AI 智能人像抠图去背 (rembg)',
    tagline: 'Zero-green-screen subject matting, white sticker borders & text-behind-speaker',
    taglineZh: '无需绿幕一键抠人像去背，支持不规则白色贴纸描边与人像前置字效',
    description:
      'Integrates open-source danielgatis/rembg (u2net_human_seg, birefnet-portrait, bria-rmbg, isnet-general-use) to output transparent PNGs or VP9 alpha WebM clips with optional anti-aliased sticker contour outlines.',
    descriptionZh:
      '内置开源 rembg 引擎（支持 u2net_human_seg、birefnet-portrait、bria-rmbg 等），普通室内背景无需绿幕即可精准抠出人物与主体，导出透明通道视频/PNG 并支持不规则白色贴纸轮廓描边。',
    capabilities: [
      '7 local ONNX models: u2net_human_seg, birefnet-portrait, bria-rmbg, etc.',
      'Irregular subject white-border sticker contour + soft outer shadow',
      'One-click Explainer Board backdrop + Text-Behind-Speaker layering',
    ],
    capabilitiesZh: [
      '内置 u2net_human_seg / birefnet-portrait / bria-rmbg 等 7 种本地模型',
      '支持沿人物真实轮廓生成抗锯齿白边贴纸描边与投影',
      '一键联动宣纸/黑板讲解背景与文字穿插人后遮挡排版',
    ],
    tags: ['rembg', '智能抠像', '白边贴纸', 'AI去背'],
    actionType: 'open_rembg',
  },
  {
    id: 'podcast-batch-pipeline',
    category: 'workflow',
    status: 'coming_soon',
    version: 'Roadmap',
    author: 'Vectrail Ecosystem',
    name: 'Watch-Folder Batch Rough-Cut',
    nameZh: '监听文件夹批量粗剪流水线',
    tagline: 'Auto-ingest new footage, trim silences & export 16:9 + 9:16',
    taglineZh: '自动监听导入新素材，一键完成去气口、套模板与横竖双端派生',
    description:
      'Drop raw shoots into a watched folder to automatically run ASR transcription, dead-air removal, template assembly, and multi-aspect exports.',
    descriptionZh:
      '将拍摄素材拖入监听目录后自动触发转写、废片剔除、模板套剪与 16:9 / 9:16 多端并行导出。',
    capabilities: [
      'Folder watcher with preset template binding',
      'Batch 16:9 & 9:16 smart reframe export',
      'Pre-export black-frame & audio clipping QA gate',
    ],
    capabilitiesZh: [
      '监听目录自动绑定指定 16/32 剪辑模板',
      '一次生成横屏与竖屏安全区双版本成片',
      '导出前自动拦截黑场、轨道空隙与音频削波',
    ],
    tags: ['Batch', 'Watch Folder', '16:9 + 9:16'],
    actionType: 'roadmap',
  },
];

export function filterMarketplacePlugins(
  catalog: MarketplacePluginEntry[],
  category: PluginMarketplaceCategory,
  query: string
): MarketplacePluginEntry[] {
  const q = query.trim().toLowerCase();
  return catalog.filter((item) => {
    if (category !== 'all' && item.category !== category) return false;
    if (!q) return true;
    const haystack = [
      item.id,
      item.name,
      item.nameZh,
      item.tagline,
      item.taglineZh,
      item.description,
      item.descriptionZh,
      ...item.tags,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}
