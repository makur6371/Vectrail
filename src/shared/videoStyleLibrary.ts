import { BATCH_DIRECTOR_AGENT_GUIDANCE } from './batchDirectorWorkflow';
/** Top-level video-style library protocol. This is a selector, not a fixed director persona. */
export const VIDEO_STYLE_LIBRARY_SKILL_ID = 'video-style-library';
export const VIDEO_STYLE_AGENT_GUIDANCE = 'For a new creative edit or substantive redesign (not a simple requested trim/color/position change), first read get_skill({id:"video-style-library"}), choose one or more actual video-style and director-method cards from list_skills, then use their playbooks with project media and native resources. Plan content-driven shots, not a blanket template. For contemporary talking-head, technology commentary and product demos, follow the practical-feedback section: vary presenter layouts, prioritize verified real assets, compare older and newer resources by intent, design visual continuity, and review actual frames. For Makur-style or Vibe Motion-led technology creator videos, prefer video-style-tech-vibe-motion with director-method-continuous-motion-world; motion and evidence lead, presenter appears only with a semantic purpose. For talking-head polish, also consider director-method-semantic-quality-talking-head when expression, negative cues, evidence, real B-roll, percentage data, and emotion require different shot treatments. Do not apply all seven mechanically. For code-generated UI, motion graphics, cards or explainers, read get_skill({id:"code-visual-design"}) and apply its design/real-frame QA baseline, except where the user explicitly wants a different visual style. When the user requests planning only do not mutate timeline; never treat a reference, placeholder, mock or planned AI asset as existing evidence.' + ' ' + BATCH_DIRECTOR_AGENT_GUIDANCE;
export const VIDEO_STYLE_LIBRARY_SKILL = `# 视频风格与导演方法知识库 / Video Style Library
本 Skill 是风格选择与导演方法路由器，不是一个固定总导演人设，也不是一键套壳。内容优先，先设计表达再选择实现。创作决策仍由具备内容理解能力的 Agent 做出；工具确定性执行。

## 1. 按任务路由，而非强制每次走大流程
- 用户指定镜头局部整改：保持既有风格和时间边界，不重做整片。
- 从脚本制作、口播精剪、整体包装或风格改造：先读取本 Skill，调用 list_skills({category:"video-style"}) 与 list_skills({category:"director-method"})，选择最合适的卡片后 get_skill(id) 读取细节。
- 一支片子有主视觉方向，并允许按叙事段落叠加一两种导演方法；只有确实服务于内容才切换风格。不要把所有方法都套一遍，也不能以导演姓名代替技术决策。
- 人类选择预览与 Agent 直接 MCP 执行是两个入口。Agent 不操作素材卡片 UI。
- 代码画面、UI 演示、信息卡片、讲解动画及实质性动效改造：读取 get_skill({id:"code-visual-design"}) 作为跨风格设计与审片基线，先删无效细节、再做动画，不把极简强加给明确要求的其他风格。

## 2. 建立内容地图
先从用户 brief、剧本、实际录音/转录、项目 get_project / list_media / get_transcript / analyze_media 建立清单。原始视频必须理解视觉与声音；先用 look_at_media(asset_id, times/frames) 检查源素材；时间线已有内容后用 inspect_timeline_strip/get_frame 抽样检验真实动作、表情、信息和可用剪点。没有视觉输入能力的文本模式必须明确待人工或视觉 Agent 检验。文本不是源片的替代，只提供内容约束。
标出叙述任务（钩子、背景、问题、证据、解释、对比、递进、反转、情感、收束）；按意群与真实语气而非逐字固定时长切分。区分必须让观众看到的信息、需要感觉到的情绪、可只靠说话表达的部分。

## 3. 先构思再匹配素材
为有表达任务的句段提出两种真正不同的可行画面策略（例如真实录屏与抽象动画，或保留真人与画中画）。按表达清晰、真实可信、视觉节奏、观众认知负担、可编辑性、可获取性、成本和连续性比较。无需每段都加效果：真人本身也可成为最强镜头。
素材路线不能固定死：优先盘点项目内真实 footage/文件/截图，然后评估是否需要拍摄、录屏、检索已授权资料、调用内置资源、自定义代码动画、AI 素材。证据必须真实可追溯；用抽象图解释概念时明确其为示意。禁止把未取得素材、模板样例或默认数据当真实事实。保留出处、许可及状态；外部音乐不得下载或重建受保护作品，使用已提供/授权的音乐或原创音乐。生成素材（尤其付费）必须遵守已授权预算，未获批准的计划标为待补，不提交生成。

## 4. 做成可执行的分镜表
为每个节拍保存:
- time: source range / timeline start/end，未实拍的时间只是估计；实际剪点重新对齐。
- idea: 句段、核心语义、观众的理解/情绪任务。
- intent: opinion/evidence/causality/roles/humor/comparison/process（其他意图可以文字补充）。
- style_id / director_method_ids：为何适配当前段落。
- options: 至少两个有意义的表现路径；选择理由、未选理由。
- visual: framing/layout、文字（非重复全文）、运动、读图时间、转场/声音及留白。
- asset_plan: existing / capture / licensed_search / built_in / code / ai / none；实际 asset_id、出处和许可；缺失或预算未确认只写状态和 fallback。
- resource_candidates: list_editing_resources({intent,category?,query?,style_id?,director_method_id?}) 检索真实候选，结合所选风格卡列出的具体 ID 和 get_editing_resource 的实际参数/限制；必要时用自定义代码原生渲染。不能凭名字虚构资源 ID。 
- action: 使用真实 start、target_clip_id、asset_id、参数、轨道；尚未有 IDs 的分镜不得冒充可执行命令。
- qa: 每镜可观测验收条件与局部修改范围。

## 5. 先验证代表镜头，再制作
已有完整素材和授权时，先试一组具有代表性的对比、解释、口播镜头，按真实视频时序调用 preview_editing_resource 或 get_frame/inspect_timeline_strip。真实预览和示意有区别。确定可接受再 apply_editing_resource / render_code_motion / native clip tools；批量可用 run_mcp_batch（小批事务，真实 IDs）。不要为了速度盲用 apply_template；只有完整风格配方符合表达时才用。模板库是素材仓库，不是叙事规则。
预览或生成功能失败时保留之前的工程；检查工具返回、项目快照、音画同步、文字可读、屏幕内容真实、轨道遮挡、静音/黑帧和剪点。代码画面还须检查减法、自然文案、安静状态、图像槽稳定、骨架对应和移动端可读性；有问题须局部重渲染复核。章末重新判断节奏，不要求全片每秒一切。只按用户授权范围执行，不自动发布。

## 6. 人工审片与经验复用
记录具体时间、片段 ID、问题、变更前后证据、反馈来源和适用范围。用户认可的规则才沉淀为项目/个人风格增量，保留例外与版本；一次反馈不能强行推广到所有题材。将用户风格偏好保存在项目文档或经明确授权的用户 Skill（不擅自修改全局指令）。优先修正内容表达，再调整动效。每轮确认修改区域之外不变。

## 7. 短视频实战反馈（科技口播、产品演示、教程优先）
- **科技博主连续动效方向（用户明确定向）**：选择 video-style-tech-vibe-motion 与 director-method-continuous-motion-world；动效、真实素材和图形叙事为主体，真人全屏默认参考10–20%，并非硬性；开场观点、可信度或情绪需要才出镜。字幕同步保留，避免每个意群都切回真人，避免以图形代替真实素材。
- **不是给硬切加转场，而是建立连续场景**：为多个语义节拍持久保存 scene_world_id、background_anchor、camera_track、persistent_object_ids、carry_in/carry_out；下一场景继承同一可识别元素及运动方向。用背景漂移、前后景视差、共享元素位移、形态变换、遮罩和持续导航表现内容进展。先设计一组跨句连续画面，再生成局部效果。只在有叙事理由时改变视觉世界；抽查转场首/中/尾帧，必要时回看同一背景坐标和真实内容焦点。
- 真人三种布局按表达职责切换：主画面保留表情、手势、态度；荧光描边抠像用于讲解舞台，纯色或网格背景留出动效与字幕空间；小摄像框用于真实录屏主画面，避免遮挡操作目标和字幕。抠像边缘、手指、嘴型及透明通道需实看；边缘失败降级为真实小窗，不伪装完美。
- 实证优先：谈软件实际功能时使用可核实的真实素材、本人录屏或已授权来源；真实素材作为主画面/画中画，标明出处与本人实测/官方演示的区别。没有真实素材就保留口述、注明待补录；代码动画解释抽象逻辑而非伪造实际操作、效果或数据。
- 参考片「老王同学」的可复用方法：从开场到结尾保留同一顶部章节索引，在真实语义边界推进，真人头像标记可用本人已有抠像叠加；不能用均分时间冒充真实章节。chapter 支持真实章节起点和可选本人头像，进度标识按起点移动；可与 circle、recording_focus 与 comparison 组合，保持标签、圆窗、字幕位置稳定。素材筛选用 od_vibe_review_grid 导入真实4列3行等分联系表，由剪辑者指定舍弃序号；没有真实素材只展示明确标注的示意。od_vibe_halftone_chapter 用于重要章节边界，非每句硬切。向观众展示实际过程：原片与同源精剪并排、录屏放大操作位置，而非声称一键生成。
- 跨版本资源检索：按每段语义意图查全资源库，比较旧资源和新资源，不按新增日期选。每个重要分镜比较至少两个不同表达方案，检查 get_editing_resource 的参数和素材约束，以实际 preview_editing_resource 的观感择优；记录候选 ID、选用理由和未选理由。没有适合资源时才原创或生成，不机械堆动效。
- 口播质感七式：选择 director-method-semantic-quality-talking-head。基于每个语义意群从重点字、负面局部黑白退镜、真实补镜蒙版、真实资料多层呈现、人物抠像观点、透明百分比环形图、情绪微运镜择一。需要数据就用真实数据、未知标问号；静音审片不处理音频。先读对应 MCP 参数，指定真实素材/片段 ID，保留已验收时间线与原声，不按每句硬切。
- 动效连续性：密集画面要设计出场与入场的关系（共用锚点、方向、节奏、形状或遮罩）；轻量过渡通常 0.15–0.35 秒，按语义及可读时间调节，硬切仅在有节奏或叙事理由时使用。锁定口播字幕/配音时间后只做画面层局部修订，不改变语义时间轴；检查转场前、中、后、相邻切点和最终导出黑帧。
- 每次实际渲染后按手机观看尺寸检查：人像、字幕避让；真实素材是否足够说明主张；过渡是否自然；是否滥用卡片、渐变和近期资源；观众能否立即理解这个镜头为何存在。没有视觉输入就标待视觉审片。以创作者实际反馈、近期参考作品的可观察表现修正规则，不把审美或传播结果当成模型臆测，不承诺爆款。
- **经真实审片认可的科技实证组合**：黑色细网格板（接近 #08090B，低对比细线）作为统一舞台；中上区域放一份真实、可核实的演示素材或已授权参考视频；右下角白色细描边真人圆窗，保持同源口型与表情；白色粗体标题/字幕与简洁英文字母品牌名，辅以较轻的小字来源。画面主体为内容素材，真人提供观点与反应；不要把多个抽象卡片堆在背景中。竖屏示例标题 x≈0.06、y≈0.12，证据图 x≈0.05–0.95、y≈0.25–0.52，圆窗中心 x≈0.80、y≈0.65、直径≈0.30×画宽，字幕 y≈0.79。以上是可调整的构图起点，不强制每一段复用。历史界面截图、实际操作录像和第三方参考作品应明确来源，不混称为本人实测。保留首版有效动效，在同一视觉母题上衔接、组合，不因新增实证而无理由删除已有高价值效果。
`;
