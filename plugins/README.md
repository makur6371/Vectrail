# Vectrail plugins / 插件导航

**This directory contains packaged Python helpers, not the complete plugin source tree.**

根目录 plugins/ 仅存放需要随安装包发布的独立 Python 辅助程序；完整插件实现位于 [src/main/plugins/](../src/main/plugins/)。

## Registered runtime plugins / 已注册插件（6，含开发版 Beta）

| Plugin | Runtime source | Packaged helper |
| --- | --- | --- |
| DJI Wireless Import / DJI 无线素材导入 | [dji-wireless-import](../src/main/plugins/dji-wireless-import/) | [Camera sidecar](dji-wireless-import/) |
| Universal Video Link Import / 万能视频链接导入 | [media-import](../src/main/plugins/media-import/) | [DTK resolver](media-import/) |
| Long-Video Highlight Clipper / 长视频高光拆条 | [highlight-clipper](../src/main/plugins/highlight-clipper/) | — |
| AI Voiceover & Multi-Language Dubbing / AI 配音与多语种译制 | [voice-dubbing](../src/main/plugins/voice-dubbing/) | — |
| AI Portrait & Subject Cutout / AI 人像抠图去背 | [rembg-matting](../src/main/plugins/rembg-matting/) | — |
| iPhone/iPad Original Import (Beta) / iPhone 原片导入 | [ios-import](../src/main/plugins/ios-import/) | — |

Registered means an implementation and entry point exist; optional dependencies, camera hardware and cloud services may still require setup. 已注册不等于外部设备、可选依赖及第三方云服务已在每台电脑配置完成。

## Marketplace / 插件市场（9 张卡片）

- 6 registered runtime plugins / 已注册插件（上表；iPhone 为未发布的 Beta）。
- 1 built-in [editing template engine / 剪辑技能与模板引擎](../docs/VIDEO_EDITING_SKILLS_AND_TEMPLATES.md) — part of Vectrail, not a standalone plugin.
- 2 roadmap cards / 规划中的项目：数字人口播（未来与夸创 AI 结合）、监听文件夹批量粗剪。

[Marketplace catalog / 市场清单](../src/shared/pluginMarketplace.ts) · [Runtime manager / 插件管理器](../src/main/plugins/manager.ts) · [Runtime registration / 注册入口](../src/main/index.ts)

## Separate systems / 独立体系

- [Editing resource library / 剪辑资源库](../src/renderer/components/resourceCatalog.ts)：音效、背景、字幕、转场、画中画、关键帧与特效、图文组件。
- [Agent editing skills / Agent 剪辑技能](../src/shared/skillsRegistry.ts)
- [MCP tools / MCP 工具](../src/main/mcp/tools.ts)

These are not standalone plugins. 资源预设、技能和 MCP 工具不计入独立插件数量。

## Packaging / 打包

[electron-builder.yml](../electron-builder.yml) copies this directory into the packaged application's resources. TypeScript services are compiled and included in the application bundle. Therefore two helper directories here do not mean only two plugins are available.

[Plugin developer guide / 插件开发说明](../src/main/plugins/README.md)
