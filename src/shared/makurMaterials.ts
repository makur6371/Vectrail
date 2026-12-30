/** Agent-only Makur AIGC integration. No credential or network proxy is bundled. */
export const MAKUR_MATERIALS_SKILL_ID = 'makur-ai-materials';
export const MAKUR_MATERIALS_AGENT_GUIDANCE = [
  'When the edit needs original image, image editing, a transparent cutout, animated GIF, or generated video, use the makur-ai-materials skill (Vectrail get_skill) if helpful.',
  'If the external Agent already has the official makur-canvas MCP installed, discover its real tools and use it for generation, then Vectrail for import and editing.',
  'Do not invent model capabilities or prices. Get a user-approved budget and permission to upload any selected local reference before paid calls. Do not send private assets or credentials to another service.',
  'If the external MCP is missing, explain how to connect via https://aigc.makur.top/user/mcp; do not fabricate a successful generation or silently switch providers.',
].join(' ');

export const MAKUR_MATERIALS_SKILL = [
  '# 夸创 AI × Vectrail 素材生成',
  '',
  '用途：在正常剪辑任务中临时生成缺失的素材，而不是进入另一个创作工作台。Vectrail 负责项目和时间线；夸创 AI 负责生图、改图、生成视频的模型目录、权限、计费和任务。无需复制供应商接口或密钥。',
  '',
  '## 接入',
  '- 使用当前 Codex / Claude Code Agent 已授权的官方 makur-canvas MCP（https://aigc.makur.top/api/mcp）。双 MCP 分工：makur-canvas 生成；vectrail 编辑。先调用远端 list_skills 和 get_skill（makur-ai），不要硬编码模型 ID 或另建接口。',
  '- 没有远端连接时，提示用户从 https://aigc.makur.top/user/mcp 走官方一键接入；不要搜寻、读取或复制客户端保存的 Bearer token。纯本地及只支持 Vectrail 工具的 Cloud AI 模式不能直接调用远端 MCP。',
  '',
  '## 选素材与预算',
  '- 先读取当前项目，判断能否复用本地素材、已有动效或布局。缺素材才生成。只允许上传用户明确许可的指定图片/片段，生成前展示实际模型、规格、张数/秒数、预计积分或视频豆，并取得确认。不要在失败或超时后重复付费。',
  '- 通过 list_models 查询 IMAGE/VIDEO；图片 ratio+tier 必须来自 imageSizes.pairs，视频 mode、比例、分辨率和时长必须来自 videoConstraints。报价不明则停止付费步骤。',
  '- 文生图 generate_image；改图 edit_image（使用现有远端 URL，或 create_image_upload 上传已批准的本地图）。每次新请求保存 UUID，同一请求失败重试沿用 UUID。',
  '- 空间转场：取 A 镜头结束帧和 B 镜头开始帧对应的原始画面文件，保持同一比例、主体、光照及运动方向，避开字幕。上传两个获授权的参考帧；仅选择明确支持 firstLastFrame 的视频模型，使用 generate_video mode=firstLastFrame、firstFrame、lastFrame、requestId、maxBeans。不要将普通多参考冒充首尾帧。返回 runId 后 get_run，确认成功与实际费用；无回执不贸然重新提交。',
  '',
  '## 从生成到剪辑',
  '- 完成后直接保存官方返回的成品文件到用户项目关联的素材目录，检查下载成功、文件签名/类型、大小及可解码性。不可把临时 URL 作为项目永久素材或把访问凭据写入工程。保留原文件，命名不覆盖旧素材。',
  '- 透明图片：真实 Alpha 通道才叫透明；模型不支持原生透明时，用 Vectrail rembg_cutout 将已生成图转成透明 RGBA PNG，验证透明像素及边缘。白底、棋盘格不是 Alpha。',
  '- GIF：模型没有明确暴露原生 GIF 输出时，不声称支持。可由获授权的已生成视频派生静音 GIF，并保留原视频；Vectrail 当前普通 GIF 作为静态图探测，因此需要动态展示时使用 MP4/WebM（透明动画优先真实 Alpha WebM），不要把 GIF 静默当作完整动态图。',
  '- 用 vectrail import_media(paths=[已校验本地绝对路径]) 返回 asset ID，再按需要 add_clip(asset_id,start,track,source_start,duration)，不要自动覆盖其他片段。先导入素材库，明确用户想要的时间点时再放入时间线，检查比例、帧同步、Alpha、预览和导出效果。',
  '- 原素材和成品独立保留；说明实际扣费、文件位置与生成的素材用途。没有生成授权时只能做准备或方案。',
].join('\n');