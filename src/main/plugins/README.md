# Built-in plugin implementations / 内置插件实现

Six runtime plugins (including the iPhone import Beta in development source) are registered by the Electron main process in [index.ts](../index.ts).

| Directory | Plugin ID |
| --- | --- |
| [dji-wireless-import/](dji-wireless-import/) | dji-wireless-import |
| [media-import/](media-import/) | media-link-import |
| [highlight-clipper/](highlight-clipper/) | highlight-clipper |
| [voice-dubbing/](voice-dubbing/) | voice-clone-dubbing |
| [rembg-matting/](rembg-matting/) | rembg-matting |
| [ios-import/](ios-import/) | apple-ios-import |

- [types.ts](types.ts): plugin contract / 插件接口。
- [manager.ts](manager.ts): registration, enable/disable, health and failure isolation / 注册、启停、健康状态与故障隔离。
- [index.ts](../index.ts): service registration and application IPC wiring / 实例注册和应用通信。
- [pluginMarketplace.ts](../../shared/pluginMarketplace.ts): marketplace metadata and card actions / 市场卡片状态及入口。
- [Plugin Marketplace UI](../../renderer/components/PluginMarketplaceModal.tsx): 插件市场界面。
- [Root plugins/](../../../plugins/): packaged Python helpers / 独立 Python 辅助程序。

## Adding a plugin / 如何添加插件

1. Implement the service in a named subdirectory using the [plugin contract](types.ts).
2. Register the runtime plugin and its entry points; provide safe enable/disable and health reporting.
3. Add marketplace metadata with the correct runtime ID and status (roadmap for unimplemented functionality).
4. Put extra helper programs under [root plugins/](../../../plugins/) only when required; include applicable license and dependency setup.
5. Add tests for behavior, failure handling and packaging or optional dependencies.

See the [complete plugin inventory / 完整插件导航](../../../plugins/README.md). Templates, resource presets and MCP operations are separate from runtime plugins.
