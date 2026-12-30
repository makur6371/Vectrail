# Vibe Motion 63 镜头 × Vectrail 去重与迁移交叉表

依据：本地 Vibe Motion 调研的 shot_library.json 中 63 条实际镜头元数据；上游项目 [remotion-code-motion-explainer](https://github.com/vibe-motion/remotion-code-motion-explainer) MIT、shot-library LICENSE/SOURCES 元数据。此表仅用于工程选材，不自动获取预览影片、默认音乐、第三方品牌或案例素材。四个本任务模板为独立原创实现，不复制上游源码、案例参数、画面或媒体。参考的是用途与运动关系，不声称逐帧复制。

## 判定口径

- 已有基础：此前 85 个剪辑资源或已有代码动效/MCP 时间线可完成主要表达任务；**不是特定模板的等效源码**。
- 组合近似：可以组合现有资源或原生时间线完成主要目的，但参数、真实多素材、分层、连续性等可能尚不等效。
- 本轮新建：对应新的独立原生预设；近似表示只覆盖主要表达意图。标为其他任务的内容仍以其测试与最终集成为准。
- 保留缺口：不把相近的动画、图表、占位或模板宣传为实际功能；真实数据、音频分析、真实素材与相机连续仍待专项。
- 优先级 P0 优先解决内容到可用剪辑能力，P1 补强生产场景，P2 已有近似或专类需求；无需逐个照搬。

|上游真实 ID|迁移判定|Vectrail 资源/实现|优先级|边界与决策|
|---|---|---|---|---|---|
|talking-head-callout|组合近似|rect / paragraph / keyword|P1|真实人物与旁边重点提示分别建层；动态贴合脸部未自动化|
|data-counter|已有基础|od_edu_rollup / data_explainer / od_edu_stat|P2|数值可驱动，填真实数据；现有实现不等同其源代码|
|kinetic-statement|已有基础|od_edu_kinetic / short|P2|关键词依序显示，现有模板可胜任|
|reference-card-stack|已有基础|od_editorial_cover_wall|P2|单图输入有边界，多张真实图需独立素材叠层|
|split-comparison|已有基础|comparison / jack_split_bars|P2|真实双素材比较或同尺度数字对照|
|story-timeline|已有基础|od_edu_route / chapter|P2|节点路径和章节索引已具备|
|masked-media-reveal|组合近似|od_editorial_torn_reveal / wipe|P2|原生揭幕或相邻片段擦除；不能宣称一套媒体蒙版任意编辑|
|karaoke-caption|已有基础|keyword|P2|基于实际词级字幕；不同字缩放效果不完全等同|
|before-after-wipe|组合近似|comparison / wipe / render_code_motion:before_after_grade|P1|双画面或切点擦除；连续可拖动双实片分割线待做|
|whip-pan-transition|已有基础|whipPan|P2|实际相邻片段甩镜；方向模糊细节按实现|
|audio-pulse|保留缺口|render_code_motion: data_progress_ring（不等效）|P1|真实音频分析/随时间驱动波形需单独接入，不用虚构波形冒充实测|
|metric-recap|已有基础|od_edu_rollup / od_editorial_metric_wall|P2|优先真实数字的 rollup；仪表墙示意非数据|
|notification-stack|组合近似|od_product_journey / od_editorial_folder_index|P1|任务标签用真实实际日志；通知拟物入场尚未专属|
|lower-third|组合近似|paragraph / classic|P1|姓名身份条位置可用独立代码/基础文本，不能套项目全局字幕当姓名条|
|brand-hold-end-card|已有基础|od_product_logo_outro|P2|几何徽标与可编辑标题，非任意Logo文件支持|
|official-word-cascade|已有基础|od_edu_kinetic / od_vibe_semantic_reorder|P2|有分批与排序动效，各有约束|
|official-audiogram-card|保留缺口|circle / keyword|P1|可用真实人物小窗与词级字幕，不足真实波形同步|
|official-music-visualizer|保留缺口|无|P2|可用授权音频做分析；不引入模板里默认音乐；没有波形/频谱资源闭环|
|official-overlay-sticker|组合近似|short / keyword / pointer|P1|项目重点文字与定位；独立透明贴纸需要 alpha 真实输出测试|
|official-code-walkthrough|已有基础|od_edu_annotated_code / render_code_motion:code_walkthrough|P2|提供真实代码文本，仅展示不执行；实际开发记录另核|
|official-milestone-stream|组合近似|od_edu_rollup|P1|显示真实指标及提升；人物记录/持续滚动需要真实媒体|
|official-caption-focus|已有基础|keyword / viralPill|P2|逐词锚点、突出关键字幕已有|
|official-prompt-story|组合近似|od_edu_story_chapters / od_vibe_chapter_ruler|P1|章节与进度；实际多场景用原始媒体，非自动生成|
|official-device-showcase|组合近似|render_code_motion:launch_3d / od_product_promo|P1|产品界面模拟和原生 3D；真实可换屏设备样机待补|
|wide-aroll-clean|已有基础|classic / rect + 原始主轨|P2|保留真实人物与字幕，身份条需要基础文本|
|wide-aroll-punch-in|已有基础|keyword / 原生缩放关键帧|P2|用已有素材及变焦，非自动面部识别|
|wide-broll-full-cover|已有基础|原生视频叠加轨道|P2|实际透明/裁切覆盖、保留本人音轨|
|wide-broll-picture-in-picture|已有基础|rect / circle|P2|真实 B-roll 与真人组合，需预留安全区|
|wide-evidence-stack|组合近似|od_editorial_cover_wall / rect|P1|单图候选；真实三张独立截图需分别导入与叠层|
|wide-screen-demo|已有基础|recording_focus / pointer / rect|P2|使用实际录屏和操作标记|
|wide-data-sidebar|组合近似|data_explainer / rect|P1|需要真人分屏与数据卡独立布局|
|wide-chapter-transition|已有基础|wipe / circleIris / od_adu_semantic_portal|P2|真实相邻片段边界遮挡；新环形为语义揭幕|
|wide-company-orbit|组合近似|od_adu_card_assembly / circle|P1|本轮纸卡聚合与人物小窗，非持续同一坐标摄影机环绕|
|wide-industry-map|本轮新建近似|od_vibe_relation_topology|P0|本轮新增实际有向拓扑；非三层3D连续世界，不能把示意拓扑当权威事实|
|wide-relationship-focus|本轮新建|od_vibe_relation_topology|P0|节点聚焦与真实提供的边名，有向无环6节点以下|
|wide-source-document|本轮新建近似|od_vibe_document_evidence / recording_focus|P0|可编辑引文与说明；原始文档证据仍需要实际来源截图，未独立核验|
|wide-evidence-bridge|组合近似|recording_focus / rect / 原生切换|P1|真实多来源用时间线拼接、逐条记录来源；不是一个静态模板|
|wide-presenter-pip-evidence|已有基础|circle / rect|P2|全屏真实证据+人小窗，不能用占位卡当事实|
|wide-knowledge-world|保留缺口|od_vibe_relation_topology（近似单镜）|P0|跨镜头持久相机、任意图JSON和图节点状态不是本轮模板|
|srt-driven-video|保留缺口|风格库/分镜候选规划+MCP 时间线能力|P0|真正SRT驱动全片、素材绑定、逐句验收需真实项目验证|
|wide-elastic-key-point|组合近似|short / od_edu_kinetic|P1|单重点文字可用；保持底层真人独立的弹性图形待专项|
|wide-ruler-chapter-progress|本轮新建|od_vibe_chapter_ruler|P0|其他任务新建标尺；连续跨镜状态仍需用实际章节时钟|
|wide-evidence-ticker|保留缺口|od_editorial_case_grid (近似)|P1|实际多列素材滚动、独立抬高及字幕安全区待专项|
|wide-spotlight-reveal|本轮新建|od_vibe_focus_spotlight|P0|其他任务新建聚光；是否支持实际屏幕源需看模板参数，不等同原片|
|wide-timeline-preview-compare|本轮新建近似|od_vibe_time_compression|P0|同尺度真实提供时长的前后对比；不伪造真实时间线或成片预览|
|wide-process-pill-builder|本轮新建近似|od_vibe_cascade_steps / od_edu_build|P0|其他任务新建步骤递进；与真实输入框组合，而非等效整片工作流|
|wide-hud-chapter-title|已有基础|od_editorial_chapter_grain / od_product_signal / short|P2|章节标题、强视觉提示；HUD细节可定制|
|wide-exploded-workflow-board|本轮新建近似|od_adu_card_assembly / od_vibe_cascade_steps|P1|资料聚合和步骤递进；多实际面板要导入真实素材，不能假称同一空间相机|
|wide-tutorial-spotlight|本轮新建近似|od_vibe_focus_spotlight / recording_focus|P0|真实录屏原生聚焦；聚光动效用于解释，不代表真实原始界面|
|wide-presenter-media-cards|组合近似|od_editorial_cover_wall / circle / rect|P1|真人与卡片独立编辑；真实多素材布局手工或MCP构造|
|wide-causal-tag-map|本轮新建近似|od_vibe_relation_topology / od_edu_causal|P0|输入有向边展示关系，明示示意或真实用户提供内容|
|wide-giant-keyword-backdrop|组合近似|od_edu_kinetic / 抠像多轨合成|P1|需真实前景抠像层，二维字幕不是在人后|
|ui-ae-neon-path-system|本轮新建近似|od_vibe_relation_topology / od_edu_route|P1|实际节点连线与聚焦；非连续形变及霓虹弹性接力|
|ui-ae-neon-path-reconstruction-v8|保留缺口|od_vibe_relation_topology（局部意图）|P2|32.8秒研究视频、WebGL连续形变与特定评分不复刻|
|ui-ae-neon-message-journey|本轮新建近似|od_vibe_prompt_composer / od_adu_semantic_portal|P1|输入与语义揭幕，独立整片变形接力暂不等效|
|ui-ae-prompt-agent-flow|本轮新建近似|od_vibe_prompt_composer / od_vibe_cascade_steps / od_vibe_relation_topology|P0|输入框、过程与关系三个原生候选；真实工具结果必须录屏|
|ui-ae-card-swarm-timeline|本轮新建近似|od_adu_card_assembly / od_vibe_time_compression|P1|纸卡归整与时长对照，不能声称真的改变时间线或粒子集群|
|ui-ae-product-grid-world|组合近似|od_editorial_case_grid / od_adu_card_assembly / od_product_promo|P1|网格与UI模拟组合；粒子场及相机连续未实现|
|ui-ae-voice-persona-flow|保留缺口|od_edu_route（只表达流程）|P2|真实声纹要从授权音频分析，不能用虚构声纹当真实特征|
|ae-glass-dashboard|已有基础|od_product_promo / od_editorial_metric_wall|P2|真实产品信息映射；示意面板非实测|
|ae-organic-gradient-field|已有基础|od_product_liquid / od_product_organic|P2|流体色场与自然形体；原生不声称完全复刻|
|ae-saas-kinetic-type|本轮新建近似|od_vibe_semantic_reorder / od_edu_kinetic|P0|同一批语义词重排与运动，非复刻其品牌/动效|
|ae-website-perspective-showcase|组合近似|od_product_promo / render_code_motion:depth_cards_3d|P1|产品界面与真3D卡片；真实网站透视需授权录屏/截图或模型|

## 本任务的 4 个新原生可编辑预设

|ID|subtitle 语法|默认主题|约束|
|---|---|---|---|
|od_vibe_relation_topology|`输入>规划\|规划>素材\|规划>剪辑\|剪辑>审片`|modular-mint|2–5 条边、最多 6 个节点和 4 层，不允许自环/重边/环路；逐边聚焦，展示关系示意而非证据结论|
|od_vibe_time_compression|`102\|87\|原素材\|精简版`|signal-grid|0.1–36000秒两值，共用时长尺度；支持缩短、延长、不变；提供数值未独立核验|
|od_vibe_semantic_reorder|`素材\|节奏\|表达=>表达\|素材\|节奏`|paper-editorial|2–5 个独特词，两端相同集合且顺序变化；可见移动路径，不增删词|
|od_vibe_document_evidence|`来源名称\|提供的原文摘录\|解读说明`|paper-editorial|用户提供文字未独立核验，不生成伪文档；长内容适配有限并按需省略，真正证据需原始素材|

以上四项空值或无效输入显示“示例”标记。标题、文本、主题及动画时长可改；不支持在一个场景投递任意媒体/外部脚本。预设生成全画面栅格视频（静音），重新编辑时由持久生成器参数重渲染；不把图中形状伪称独立原生轨道。

## 建议下一阶段

先把内容意图 + 真实素材可用性 + 风格偏好送入原生资源检索，选出少量合适候选，验证实际帧及局部修改边界。再考虑跨镜持续相机、经授权实片的多列滚动证据墙、真实授权音频波形。不能把视觉复杂度、模板数量或示意画面当成效果证据。
