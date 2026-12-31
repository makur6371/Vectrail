# Vectrail · AI 原生视频剪辑工作台

[English](README.md) | **简体中文**

Vectrail 2.0 是一款 MIT 开源、本机运行的 AI 原生视频剪辑工作台。先说出创作意图，在首页规划与管理工程；进入项目后，让 Agent 协助实际剪辑。你可以审阅草稿、提出变更、确认提交，并按需展开专业多轨时间线。

- **Desktop + CLI：** 两种形态共用剪辑引擎。桌面以实时预览和自然语言交互为主；已经使用其他 Agent 的用户可调用独立 CLI，使用本机浏览器实时预览。
- **项目与协作：** 总 Agent 整理项目和任务，项目 Agent 执行剪辑，专项群聊按范围授权，待审草稿不等于已写入正式时间线。
- **长线创作：** 保存用户明确的创作目标、任务状态和执行记录；暂停后可在同一任务上经明确授权继续，完成的任务不自动重复执行。这是用户驱动的、有上限的续作，不是无人值守自动调度或通用智能记忆。
- **模型与插件：** 内置 Agent 支持兼容 OpenAI Chat Completions、Responses、Anthropic Messages 和 Gemini 原生协议的模型供应商；本机 Agent 按实际探测状态连接。第三方服务可能独立计费。内置通用模型路线目前为文本，本地素材分析/转写和外部 Agent 能力不等于已接原生音视频输入。
- **数据安全：** 工程、素材、脚本、输出分目录管理。设置可计划备份、校验完整性、恢复到新位置、受控重启切换配置并回滚。密钥不随备份恢复，历史只读、插件和技能需审核。

[网站和演示](https://makur.top/vectrail/) · [GitHub Releases](https://github.com/makur6371/Vectrail/releases) · [CLI 指南](docs/CLI-DISTRIBUTION.md) · [升级备份指南](docs/UPGRADE_GUIDE.md)

## 下载与依赖

请根据实际平台及CPU架构，在 [GitHub Releases](https://github.com/makur6371/Vectrail/releases) 下载真实发布并通过对应验收的文件；核对 SHA-256 与版本说明。构建配置中的目标不等于所有系统均已通过实测。未通过签名/公证或安装验收的系统按发布页限制说明，不关闭系统安全功能。

需要 FFmpeg 和 ffprobe（文字导出需要 drawtext）。可在应用内选择适合本平台的核验源、使用系统安装或本地离线导入。Windows Gyan 9.1 与相同 GitHub 源优先，国内 6.1.1 备用缺内置 Whisper；Linux 优先系统含 drawtext 的构建，旧镜像候选缺该滤镜。CLI 使用 Node.js 22.19+（推荐24）、npm与FFmpeg，安装实际下载的 tgz，不假定已发npm registry。

## AI 剪辑能做什么？

| 场景 | 可编辑的实际输出 |
| --- | --- |
| 口播自动剪辑 | Whisper 字幕、去气口和静音候选、文字高亮、节奏调整、可审核时间线 |
| 教程和知识讲解 | 网格/黑板背景、画中画、录屏焦点、双柱数据动画、章节卡片 |
| 产品和科技动效 | Code Motion HTML/CSS/SVG/Canvas、Three.js、透明 WebM 或 MP4 叠加 |
| 人工精剪 | 多轨、转场、变速、关键帧、蒙版、WebGL2 实时调色、3D LUT |
| 素材与成片 | DJI 导入、媒体链接导入、FFmpeg 导出、剪映/CapCut 草稿和 FCPXML |

v1.3.2 提供 92 个 MCP 剪辑工具和 124 项资源预设，分为音效、背景、字幕、转场、画中画、关键帧与特效、图文组件七类。资源库支持先预览后应用；部分预览卡为效果示意，不等于最终渲染结果。

**v1.3.2 新增能力：** 共 124 项资源（含 66 个代码动效）、14 套主题、92 个 MCP 工具，并支持七种画面目的筛选。人用资源库支持 OpenDesign 代码动效实时播放、暂停、重播、同类切换；AI 通过 MCP 直接检索、获取参数、按时间轴应用并按需验收，无需操作 UI。两条路径共用同一个实际套用执行器。[资源目录与 Agent 工作流](docs/EDITING_RESOURCE_CATALOG.md)。

旧版外部夸创 AI 工作流不等于 2.0 已内置或实测远程视频生成服务。详见 [v1.3.2 历史说明](docs/RELEASE_NOTES_v1.3.2.md)。

## 插件与扩展市场

当前插件市场有 **6 个已注册运行时插件（含 iPhone/iPad 原片导入 Beta）、1 个内置剪辑模板引擎、2 个规划中的项目**。

| 插件 | 源码 |
| --- | --- |
| DJI 无线 / USB 素材导入 | [dji-wireless-import](src/main/plugins/dji-wireless-import/) |
| 万能视频链接导入 | [media-import](src/main/plugins/media-import/) |
| 长视频高光拆条 | [highlight-clipper](src/main/plugins/highlight-clipper/) |
| AI 配音与多语种译制 | [voice-dubbing](src/main/plugins/voice-dubbing/) |
| AI 人像抠图去背 | [rembg-matting](src/main/plugins/rembg-matting/) |
| iPhone/iPad 原片导入（Beta） | [USB 与无线接收指南](docs/IOS_IMPORT_GUIDE.md) |

[完整插件导航](plugins/README.md) · [开发者目录说明](src/main/plugins/README.md)。根目录 plugins/ 只存放随安装包发布的独立 Python 辅助程序，完整插件实现位于 src/main/plugins/。剪辑资源、模板、MCP 工具按独立体系管理。


详细安装和版本升级请见 [Windows 升级指南](docs/UPGRADE_GUIDE.md)。

## 如何使用 Agent？

1. 在 Desktop 首页用自然语言描述创作目标，按需选择内置 Agent 的供应商与模型。
2. 本地已安装 Agent 可在相应设置中发现、连接，具体可用性以实际运行状态和授权为准。
3. 在项目空间查看草稿、审阅并确认提交；必要时展开专业时间线。
4. 也可使用独立 [CLI](docs/CLI-DISTRIBUTION.md)，或者通过本机 MCP 接口与既有 Agent 连接。不要将端口或访问令牌暴露到公网。

例如：把本地口播素材做成30秒竖屏短视频，先提供结构和可编辑草稿供审阅，不要直接发布。

## 常见问题

**Editroom 支持 Windows 吗？** 原版 Editroom 是 macOS 软件。Vectrail 独立开发、受 Editroom 启发，不是原作者官方移植。

**Vectrail 可以替代剪映吗？** 它适合开源本地剪辑和 Agent 自动化，有可编辑多轨时间线及剪映草稿导出。剪映的特效素材、云同步、兼容性与 Vectrail 并不完全相同。

**不用 AI 能剪辑吗？** 可以。视频解码、调色、时间线和 FFmpeg 渲染支持本地运行；AI Agent 和云服务可选，云端模型会按照所用服务的规则和费用运行。

**怎样参与开发？** 到 [GitHub Issues](https://github.com/makur6371/Vectrail/issues) 提交可复现问题，或提交 PR。最好注明版本、系统、文件规格、预期与实际表现，不必上传私人素材。

## 开源许可

由 [Makur](https://github.com/makur6371) 独立维护，灵感来自 [Editroom](https://github.com/robbietilton/Editroom)（Wonder Assembly LLC），并非官方发行版。[MIT License](LICENSE)。依赖及第三方资源保留各自的许可。
