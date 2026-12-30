# Vectrail（Editroom Windows 开源替代方案）

[English](README.md) | **简体中文**

Vectrail 是一款面向 Windows 10/11 x64 的免费、MIT 开源 AI 原生视频剪辑软件。它不是简单的视频生成器，也不是只依靠 AI 生成剪映草稿的脚本：有真实的可编辑多轨时间线、实时预览、内置 MCP 视频剪辑服务，可以让 Codex、Claude Code 等 Agent 直接操作剪辑工程，人仍能修改和审阅每一步。

Vectrail 受 [Editroom](https://github.com/robbietilton/Editroom) 启发独立开发，并非 Editroom 官方 Windows 移植版。适合寻找 Editroom Windows 替代方案、开源剪映/CapCut 平替、AI 自动剪辑软件、本地 MCP 视频编辑器的创作者与开发者。

[网站和演示](https://makur.top/vectrail/) · [GitHub Release](https://github.com/makur6371/Vectrail/releases/latest) · [AI 接入](README.md#ai-agent-integration) · [源码构建](README.md#development--testing)

## 下载 Windows 版

**v1.3.2（2026 年 12 月 30 日）**：268 项测试、65 个测试文件通过，Windows CI 和正式发布工作流成功。

- [Windows 安装版](https://github.com/makur6371/Vectrail/releases/download/v1.3.2/Vectrail-Setup-1.3.2.exe)
- [Windows 免安装便携版](https://github.com/makur6371/Vectrail/releases/download/v1.3.2/Vectrail-Windows-Portable-1.3.2-x64.exe)

本地需要 FFmpeg 和 FFprobe，可通过 `winget install Gyan.FFmpeg` 安装。开源代码可以自行构建，使用部分云端模型或第三方 AI 服务可能产生额外费用。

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

夸创 AI 素材生成工作流 Skill 可协助已经独立连接授权夸创 MCP 的外部 Agent 生成并导入素材；本版未验证真实生成全链路，也未内置远程生成适配器。详见 [v1.3.2 更新说明](docs/RELEASE_NOTES_v1.3.2.md)。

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

## 如何接入 Codex 和 Claude Code？

1. 打开 Vectrail，在设置里的 AI Agents & MCP Server 找到对应客户端。
2. 选择 Codex、Claude Code 或 Claude Desktop 的 Connect；按客户端提示授权连接。
3. MCP 同时支持本机 HTTP 端点 `http://127.0.0.1:47920/mcp` 和 stdio 桥接。
4. 让 Agent 导入素材、理解内容、剪辑、添加字幕或动效，检查真实时间线和预览后导出。

例如：把本地口播素材做成 30 秒的竖屏短视频，去掉不必要的停顿，使用关键词字幕和数据动效。先留一份可编辑草稿给我确认，不要直接发布。

## 常见问题

**Editroom 支持 Windows 吗？** 原版 Editroom 是 macOS 软件。Vectrail 是独立开发的 Windows 替代方案，不是原作者官方移植。

**Vectrail 可以替代剪映吗？** 它适合开源本地剪辑和 Agent 自动化，有可编辑多轨时间线及剪映草稿导出。剪映的特效素材、云同步、兼容性与 Vectrail 并不完全相同。

**不用 AI 能剪辑吗？** 可以。视频解码、调色、时间线和 FFmpeg 渲染支持本地运行；AI Agent 和云服务可选，云端模型会按照所用服务的规则和费用运行。

**怎样参与开发？** 到 [GitHub Issues](https://github.com/makur6371/Vectrail/issues) 提交可复现问题，或提交 PR。最好注明版本、系统、文件规格、预期与实际表现，不必上传私人素材。

## 开源许可

由 [Makur](https://github.com/makur6371) 开发。[MIT License](LICENSE)。依赖及第三方资源保留各自的许可。
