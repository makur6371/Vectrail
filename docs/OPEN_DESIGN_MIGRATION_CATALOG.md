# OpenDesign → Vectrail：代码动效迁移目录与视觉设计规范

核查日期：2026-12-22。上游固定参考版本 [7f5c0c0d96313388847a0a3aa66a87b7fb6b020d](https://github.com/nexu-io/open-design/tree/7f5c0c0d96313388847a0a3aa66a87b7fb6b020d)。本轮只学习与原创实现，不下载、执行或复制外部第三方视频、图像、字体、品牌标识，也不直接运行上游 HTML/JS。

## 1. 更值得迁移的设计思路，而不只是模板数量

OpenDesign 的 [Design Systems](https://github.com/nexu-io/open-design/blob/7f5c0c0d96313388847a0a3aa66a87b7fb6b020d/design-systems/README.md) 有 151 个包。其 manifest 负责发现和出处，DESIGN.md 描述设计规则，tokens.css 提供语义样式。Vectrail 采用小而清晰的原创语义 token，而不是把真实品牌的色彩、Logo 或商业字体直接带入软件。其 [OpenMotion](https://github.com/nexu-io/open-design/blob/7f5c0c0d96313388847a0a3aa66a87b7fb6b020d/docs/motion-templates/README.md) 强调参考片选择、品牌及文字替换、设计迭代和导出；参考视频并非可自由再分发的素材。

模块 src/shared/openDesignMotionThemes.ts 提供 8 套原创主题，可被其他代码动效 import，或在可编辑场景中注入 CSS 变量。每个主题包含中英标题/说明、背景、表面、文字、辅助文字、2 个强调色、边线、正文/标题/等宽字体栈、圆角、间距、标题重量和 easing。不存在导入任何商业字体的请求。

| 主题 ID | 适合视频 | 上游设计思想参考（非复制） |
|---|---|---|
| neutral | 通用讲解 | default, minimal |
| paper-editorial | 观点、读书、知识讲解 | warm-editorial, paper, editorial |
| signal-grid | 数据、发布会清单 | dashboard, brutalism, mono |
| telemetry | Agent/模型/工程日志和数据 | mission-control, hud, trading-terminal |
| modular-mint | 步骤、工作流、教程 | bento, friendly |
| studio-violet | 产品 UI 演示、功能介绍 | glassmorphism, refined |
| night-cinema | 序章、人物介绍、摘要 | dramatic, storytelling |
| high-energy | 竖屏短视频钩子、高亮重点 | bold, energetic |

主题应用建议：始终以 --od-background 等语义变量驱动布局；如果模板仅暴露 accentColor/dark 两个参数，则只把两项转交 builder，**不能声称整套风格已生效**。标题字号应按短边自适应，竖屏留字幕安全区，单画面优先一条视觉主线，大字号保持可读，禁止晃动背景上的细小字幕、频闪和无意义粒子堆积。正文与 muted 对比度已通过单元测试（背景≥4.5:1），但成片仍须实际检查遮罩、叠加和曝光变化。

## 2. OpenDesign 代码动效模板：优先候选（不是全部已移植）

[上游目录](https://github.com/nexu-io/open-design/tree/7f5c0c0d96313388847a0a3aa66a87b7fb6b020d/plugins/_official/video-templates) 既包括 HyperFrames/Remotion 代码模板，也包括生成模型提示词。以下 ID 已确认在树中存在。仅下表标注源码出典、许可准确值的项目已读其 template.json；任何代码复用都仍要核对真实文件许可证和 NOTICE、素材来源、依赖许可证（仅 metadata 不足以保证内容可再分发）。

| 分类 | 实际模板 ID | 借鉴方向 | 许可/边界 |
|---|---|---|---|
| 数据 | frame-data-rollup | 用真实数值驱动柱长与数字滚动，保留数值单位和对比对象 | metadata Apache-2.0，[nexu-io/html-video](https://github.com/nexu-io/html-video)，Remotion 源，不等于 HTML 直接适配 |
| 数据 | frame-data-chart-nyt | 先图例后走势，标签随所讲观点聚焦 | metadata Apache-2.0，nexu-io，无需真实媒体品牌名 |
| 数据 | frame-nyt-graph, frame-pentagram-stat | 折线对比、事实卡/大数字，原创标签节奏 | ID 已核；文件许可未逐项核，不搬运 |
| 解释 | frame-decision-tree | 从根节点逐层展开一条高亮路径 | metadata Apache-2.0，[HyperFrames](https://github.com/heygen-com/hyperframes/tree/main/registry/examples/decision-tree) |
| 排版 | frame-swiss-grid | 稳定网格和模块次序，宽竖屏重排 | metadata Apache-2.0，[HyperFrames](https://github.com/heygen-com/hyperframes/tree/main/registry/examples/swiss-grid) |
| 排版 | frame-kinetic-type | 关键词按时间强调，而不是整句抖动 | metadata Apache-2.0，[HyperFrames](https://github.com/heygen-com/hyperframes/tree/main/registry/examples/kinetic-type) |
| 排版 | frame-vignelli | 大字与信息格线、节奏由内容决定 | metadata Apache-2.0，[HyperFrames](https://github.com/heygen-com/hyperframes/tree/main/registry/examples/vignelli) |
| 设计风格 | frame-build-minimal | 简单几何组装、克制留白 | metadata Apache-2.0，链接至 [huashu-design](https://github.com/alchaincyf/huashu-design) |
| 设计风格 | frame-warm-grain | 可控静态颗粒与暖色纸感 | metadata Apache-2.0，[HyperFrames](https://github.com/heygen-com/hyperframes/tree/main/registry/examples/warm-grain) |
| 海报 | frame-bold-poster, frame-bold-signal, frame-creative-voltage, frame-electric-studio, frame-play-mode | 钩子标题、色块分镜、节拍触发的单一强调 | ID 已核；文件许可未逐项核，不搬运 |
| 产品 | frame-product-promo-30s | 问题→演示→证据→CTA 可替换时间段 | metadata MIT，[nateherkai student kit](https://github.com/nateherkai/hyperframes-student-kit/tree/main/video-projects/linear-promo-30s)，第三方品牌资产不迁移 |
| 产品 | frame-product-promo, frame-logo-outro | 功能短文案与自带标记的片尾 | ID 已核；文件许可未逐项核，不搬运 |
| 背景/光效 | frame-liquid-bg-hero | 流体背景叠加可读前景卡，限制动效幅度 | metadata Apache-2.0，nexu-io |
| 背景/光效 | frame-light-leak-cinema, frame-takram-organic | 可参数化光场与有机形体 | ID 已核；文件许可未逐项核，不搬运 |
| 文字特效 | frame-glitch-title, vfx-text-cursor | 非频闪标题扰动；文字光标随时间确定性出现 | metadata Apache-2.0，nexu-io |

本轮主题模块只实现上述原创视觉 token，并不表示上表全部模板可直接使用。兄弟模块负责原创具体场景；本目录不授予任何复制权。

## 3. 生成式视频 Prompt 与代码视频不是同类

例如上游 beat-synced-outfit-transformation-dance 的 template.json 明确 surface=video、model=seedance-2.0，reference 出自 YouMind-OpenLab/awesome-seedance-2-prompts（metadata CC-BY-4.0，作者 Kashberg）；这是生成条件与参考资产，不是可确定性渲染的 HTML。另存在 character-intro-motion-graphics-sequence、cinematic-route-navigation-guide、animation-transfer-and-camera-tracking-prompt、3d-animated-boy-building-lego 等同目录 ID，不能仅因名称包含 motion 就认定为代码动效。其余模型模板需逐项读 engine、surface、model 与 source/license。

未来可把生成型 Prompt 作为提示词工作流条目（保留作者和许可），生成所得视频只是可编辑 timeline 的素材。不得把生成型 Prompt 标注为可直接预览、逐帧编辑的代码动效；本轮不调用付费模型，不搬参考图和片。

## 4. 真实 skill 目录建议

[上游 skills](https://github.com/nexu-io/open-design/tree/7f5c0c0d96313388847a0a3aa66a87b7fb6b020d/skills) 存在以下文件夹（仅核目录存在，内容和独立许可未逐项复核）：

- 镜头与节奏：motion-design、motion-lab、animate、emilkowalski-motion、review-animations、ui-animation、gsap-core、gsap-timeline、gsap-performance；优先归纳曲线、节拍、镜头停留和运动复查
- 数字与讲解：d3-visualization、data-report、hand-drawn-diagrams、frame-data-chart-nyt、frame-flowchart-sticky；输入结构应是事实数据、时间轴与文案，而不是伪造数值
- 代码载体：video-hyperframes、remotion、threejs、shader-dev、mockup-device-3d；须按 Vectrail runtime 约束实现，不执行外部未知代码、不联网
- 高级视觉：editorial-burgundy-principles-template、field-notes-editorial-template、digits-fintech-swiss-template、swiss-creative-mode-template、8-bit-orbit-video-template、theme-factory、design-md、design-review、color-expert
- 现有 Vectrail Agent 的专项 skill 可参考以上组织方式：先定意图和语言→分镜数据/schema→主题选择→layout→绝对时间 seek→真实预览→用户明确套用→验证导出。

## 5. 来源与实施许可

OpenDesign 主仓 Apache-2.0，但 [README 的 License 段](https://github.com/nexu-io/open-design#license) 明确 bundled skill/template 自有 LICENSE 保留原许可；例如 html-ppt、guizang-ppt 和 web-clone 属 MIT。Apache/MIT 代码复用一般须保留适用许可及 notice，不意味着第三方品牌图标、商业字体、用户给的原视频可再发布。CC-BY-4.0 附带署名要求，不能把贴有许可的提示词当作出演者肖像或媒体的许可。

[Motion templates sources](https://github.com/nexu-io/open-design/blob/7f5c0c0d96313388847a0a3aa66a87b7fb6b020d/docs/motion-template-sources.md) 明示五个官方 HTML 样例源于社交平台：Motion Designer Showreel、One-Shape UI Motion、Product Promo、Bring Ideas to Life、The Future Is Already Here。推荐学习其节奏与展示手法；不下载、打包原始短视频及受限素材。

## 6. 建议下一轮

1. 先针对已实现场景做一键实际渲染预览；改变文案、强调色、比例、时长仍可重渲染。
2. 用 scene preset + theme tokens 组合，不将 8 个主题机械乘以所有场景冒充新增模板数。保持原生 editable、资源卡不修改时间线，明确 apply 后才添加。
3. 穿插模板按视频具体叙事匹配：口播钩子、数据、工作流、产品展示、片尾。用户应能够替换图像或视频，而不是只改文字。
4. 上游若引入新的资产或源码，补来源 commit、路径、作者、license、NOTICE、第三方资源情况，再决定是否可以合规嵌入。
5. 扩展实测：16:9/9:16、中文长文案、极端数值、帧 seek 重复性、无网络、透明叠加以及 MP4/WebM 真正导出；只通过色彩和结构单测不能认定成片质量达标。

## 7. 第二轮：四个真实例片的镜头语言及许可核验

以下四个目录均读取固定版本的 open-design.json 与 SKILL.md（并核对目录内资产列表），metadata 均声明 Apache-2.0；这不自动证明引用原片、品牌素材和音轨可独立再分发。没有执行样例 HTML、未带入任何上游图像、字体、原声或 gsap.min.js。以下建议是独立制作的布局与时间节奏，而非复刻品牌视觉/画面。

| 例片与来源 | 上游可核结构与替换入口 | Vectrail 原创迁移方向 |
|---|---|---|
| [DistilBook Explainer](https://github.com/nexu-io/open-design/tree/7f5c0c0d96313388847a0a3aa66a87b7fb6b020d/plugins/_official/examples/motion-distilbook-explainer)，上游 credit [@ajith_io](https://x.com/ajith_io/status/2103469807375208546) | 11 段：0–2s 问题，随后简介/上传/脚本修改/绘制/效率/风格/格式/语言/品牌/CTA；输入 brand、tagline、domain、price。示例带有书、工厂等图像、soundtrack、Inter/Patrick Hand OFL 文档 | 教育模板可将输入→理解→产出画成 3 个清晰镜头；用 1 个原生 SVG 路径按绝对时间逐段画入，边讲边突出，避免堆卡；对长文拆镜并留 2s 读时。产品模板可采用真实使用场景对比，但效率等数值必须用户提供 |
| [TixFox Ticket Promo](https://github.com/nexu-io/open-design/tree/7f5c0c0d96313388847a0a3aa66a87b7fb6b020d/plugins/_official/examples/motion-tixfox-ticket-promo)，上游 credit [@achxvi](https://x.com/achxvi/status/2108212570096038173) | 九段：hook/problem/meet/pricing/make/checkout/paid/scan/close；可配置 brand/domain/fee/eventName 与 logo、coin、microphone、qr、tickets。示例为本地画布动效 + 自有资产，Roboto 字体目录带 OFL 文件 | 原创产品视频用 1 个主体卡、1 个价格字段、动作前/后明确分离，跟随焦点的独立强调条；票据卡采用抽象矩形（不生成假可扫 QR，不仿原 logo），成交价格不默认填真实商家数字。大约 15s：问题 0–3、价值 3–6、流程 6–12、CTA 12–15 |
| [Semantic Color Stripes](https://github.com/nexu-io/open-design/tree/7f5c0c0d96313388847a0a3aa66a87b7fb6b020d/plugins/_official/examples/motion-semantic-color-stripes)，上游 credit [Matt DesLauriers](https://x.com/mattdesl/status/2100899669802963060) | 单一 terms 语义输入，逐词显示打字与对应色块、横条在每一主题中变化；示例包含 NotoSansMono OFL、motion-data.js（不搬其调色映射） | 用用户的词、自己的主题 token 自动映射不同色条（不称真实颜色模型推断）；画面固定主标题位置，色块沿同一轴从左到右出现，上一短语结束持有后一短语开始，再按明确离散索引切换。竖屏将色条堆为纵向 3–5 块，最后文本标注与色块一一匹配 |
| [Windows Studio Launch](https://github.com/nexu-io/open-design/tree/7f5c0c0d96313388847a0a3aa66a87b7fb6b020d/plugins/_official/examples/motion-windows-studio-launch)，上游 credit [@HyperFrames_](https://x.com/HyperFrames_/status/2114773205651275793) | 12 段 boot/desktop/launch/bluescreen/asks/document/dance/setup/errors/feedback/modern/close，以怀旧桌面和发布反馈叙述；已有 setup、system、count、PR、feedback、fixTitle/fixNote 等真实字段；文件含截图、品牌符号、soundtrack、云图、字体 OFL | 产品功能发布片用原创通用窗口几何：问题提示→社区需求→两个真实新增功能→用户确认反馈→已经验证的版本/下载说明；一个焦点窗口逐层进入，不模仿 Windows Logo 或蓝屏原文，不虚构社区统计。教学组可用同一视觉语法表现软件步骤与 UI 交互，图形只做示意。避免每帧都重新布局，稳定窗口锚点。|

许可边界：四个 open-design.json 在固定版本均为 Apache-2.0，并保留外部创作者 credit；这仅证明 plugin 声明许可，不是外部电影/商标/字体再分发授权。Inter、Patrick Hand、Roboto、NotoSansMono、Pixelify 的目录里有 OFL 文件；未逐个验证字体文件匹配许可版本、故本轮仅使用本地系统字体栈。上游音轨有 references/sound.json；不因存于主仓而宣称商业可用。

## 8. 第二轮：12 主题、多字段 palette 与可读性接口

新增四款：
- white-editorial：白页刊物；明显新闻分栏、深蓝与绛红证据标注，低圆角
- film-stock：暖色胶片；棕黑底、暖橙、青绿，长镜头与大标题
- ice-interface：冰白科技；浅蓝背景与白色面板，高可读 UI，限制单焦点
- acid-stage：电光舞台；深色石墨、酸青与蓝紫色冲击，几何擦入取代频闪

这四套与原八套均由 Vectrail 原创的色板、字体和布局建议构成，不复制任何指定品牌。

两个模板组统一可选 themeTokens 字段：
- OpenDesignMotionThemeFields = Pick<OpenDesignMotionTokens, background | surface | text | muted | accentSecondary | border>（代码为带引号的 TypeScript 字面量 union）
- resolveOpenDesignMotionThemeFields(themeId) 返回上述六个独立字段。
- builder 通过 background、surface、text、muted、border、accentSecondary 各担任场景内部角色，额外用 accentColor 表示用户强调色。不得把主题 id 仅变成 dark 布尔量、或硬编码深色主体后仅 changedAccent。
- openDesignColorContrast(a,b) 对合法六位十六进制纯色求 WCAG 对比度。纯色徽章可调用 openDesignReadableForeground(solid)，从黑白挑更高对比度的前景；不能为照片、复杂叠加或透明渐变提供同样保证。
- 测试确认十二款 theme 的正文和辅助文字对 background/surface 均 ≥4.5:1、默认 accent 对 background ≥4.5:1、accent badge 前景 ≥4.5:1。同时验证白页刊物、冰白科技、暖色胶片六字段全部不同，主题不仅仅换强调色。这是 token 测试，非模板实际画面测试；全场景主题支持必须由对应模板真实渲染确认。
