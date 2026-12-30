# Vectrail Windows 升级指南 / Windows upgrade guide

## 用户：升级不必先卸载

安装版（`Vectrail-Setup-<version>.exe`）：先保存并关闭现有 Vectrail（连同正在执行的 AI/MCP 剪辑任务），然后从 [官方 GitHub Releases](https://github.com/makur6371/Vectrail/releases) 下载新版本安装包，直接运行。保持旧版的安装范围（当前用户 / 所有用户）及路径，即可正常覆盖升级。不必先卸载旧版。安装结束后启动新版，并在设置中查看版本、打开原工程确认素材和特效可用。

便携版（`Vectrail-Windows-Portable-<version>-x64.exe`）：关闭旧版后下载新版 EXE 直接运行，不需要安装或卸载。不要同时打开旧安装版、便携版和新安装版（默认会共享用户数据及 MCP 运行时端口记录）。便携包由 NSIS 临时解压运行，退出后清理临时应用目录；**不能将便携版视为所有设置、素材均随 EXE 移动的真正独立数据环境**。

升级前建议：

- 保存 `.vectrail` 工程，并复制一份。该项目是 JSON 描述文件，不是内置全部视频的素材包；原媒体、生成的动效音频/视频、配音等引用素材也要一起保留。搬迁工程与素材时保持相对位置。
- 备份 `%APPDATA%\Vectrail`，特别是 Config、Templates、Skills、Plugins，以及当前工程引用的生成素材。不要把项目或自定义文件放在安装程序目录或便携版临时目录。若使用 `VECTRAIL_CACHE_DIR`（旧名称 `EDITROOM_CACHE_DIR`）环境变量，则备份该自定义路径。缓存目录写入失败可能回退到系统临时文件夹，不适合作为长期项目素材保存位置。
- 此备份可能包含 API Key 等私人凭据，请本地保存，不要公开上传或分享。
- 升级后若连接 AI 工具仍停留在旧版菜单，请重启外部 MCP 客户端或重新连接，并查看 `get_project` / `tools/list`（协议能力查询）是否反映新版。不要同时运行两个版本，以免 MCP 动态端口指向另一实例。
- 若必须退回旧版，保留新旧工程副本；新版新资源和字段不保证被旧版理解，**不要用旧版打开并覆盖唯一的新工程**。

## 为什么一般能保留资料（源码和构建配置核对）

| 项目 | 当前实现和边界 |
|---|---|
| 安装身份 | v1.3.0、v1.3.1 及当前源码均为 `appId: com.makur.vectrail`、`productName: Vectrail`；electron-builder 25.x 默认以 appId 派生稳定 NSIS GUID。不要改 appId、安装范围、数据根目录或 productName 来做版本营销。 |
| NSIS 覆盖安装 | 本地 `node_modules/app-builder-lib/templates/nsis/include/installUtil.nsh` 的 `uninstallOldVersion` 查询注册表旧版路径，静默调用旧卸载程序，传入 `/KEEP_APP_DATA` 和默认 `--updated`，再安装新程序；`uninstaller.nsh` 仅在明确 `--delete-app-data` 或相应构建选项条件满足时清除数据。旧版配置默认没有开启 `deleteAppDataOnUninstall`。新版显式保持 false 更清晰。 |
| 主设置/插件开关 | `src/main/settings.ts` 使用 `getCacheDir('Config')/settings.json`（AI模型、最近工程、插件开关/配置、自动保存等）；快捷键为 `Config/shortcuts.json`。默认根 `%APPDATA%\Vectrail`；不由应用版本命名。 |
| 渲染器设置 | 主题、语言、布局、部分 Magic 设置保存在 Electron 渲染器 localStorage（见 `src/renderer/App.tsx`、`i18n.tsx`、`components/Modals.tsx`）。应用身份及渲染器来源应保持稳定；迁移不同安装位置或 dev/portable profile 时，不能保证所有 localStorage 自动继承。源码未显式覆盖 Electron 默认 userData，也未实现 localStorage 迁移。 |
| 用户资源 | `Templates/user-templates.json`、`Skills`、`Plugins`、`Models`、`Boards`、`CodeMotion`、`Voiceovers`、`SFX` 等默认在 `%APPDATA%\Vectrail`。安装包内自带 plugins、三维运行库等是应用资源，会随升级替换；切勿直接修改安装目录内的插件作为私人资源。 |
| 工程 | `src/main/state.ts` 的 `saveToFile` 写入用户指定路径，记录素材绝对/相对路径；`openFromFile` 在原路径失效时尝试相对路径并调用 `sanitizeProject`。丢失源素材、删除缓存生成的媒体可能使工程缺素材。当前不是完整的素材归档/跨版本反向迁移机制。 |
| MCP | `src/main/mcp/server.ts` 每次启动刷新 `Runtime/vectrail-mcp-bridge.js`，写实际端口与 PID 至 `Runtime/mcp-port.json`；默认 `127.0.0.1:47920/mcp`，占用则使用动态端口。使用稳定 bridge 文件路径的外部配置，通常无需重配；不过已运行的 client 进程要重新连接，硬编码端口或指向旧安装路径的配置可能需修复。 |
| 更新检查 | 设置页的“检查更新”由 `checkForAppUpdates` 查询 GitHub 最新正式 release 并比较数字版本号，再提供发布页链接。**不是自动下载安装**，当前依赖和主进程没有 electron-updater/autoUpdater。发布 `latest.yml`、blockmap 本身不代表自动更新已实现。 |

## 发布维护 checklist

- 稳定身份：`appId`、`productName`、安装范围默认值和 `%APPDATA%\Vectrail` 路径不要随意变更。NSIS 明确 `deleteAppDataOnUninstall: false`。
- 每次正式发布用新 SemVer（不要重用现有 tag）。`package.json`、`package-lock.json` 的顶层和根 package 版本、Git tag `v<version>` 一致。避免当前同版本代码更新但用户检查不到更新的情形。
- `npm ci`、`npm run typecheck`、`npm test`、Windows NSIS/portable 打包。GitHub tag 触发 `.github/workflows/release.yml`；`workflow_dispatch` 非 tag 构建只用于检查、不生成正式 release。上传 installer、portable、blockmap、latest.yml 和 SHA-256 校验值后再对外宣布；说明用户可在 PowerShell 使用 `Get-FileHash -Algorithm SHA256 <下载的文件>` 核对。
- 产品目前可用手动检查与下载；后续如引入 electron-updater，应补代码签名和严格更新元数据校验、发布渠道、下载失败重试、回滚及重启前保存工程/等待 AI 剪辑结束。不要在未签名或未验证跨版本升级情况下把自动更新作为既有能力宣传。
- 跨版本安装验收需在**独立 Windows 测试 VM / 测试账户**中进行，先装 v1.3.1、建立示例工程和外部素材、修改主题/标签/快捷键、安装测试插件依赖或设置开关，记录 runtime bridge；再关闭旧版直接运行新版 Setup，核对只有一个安装记录、版本提升、设置/资源/原工程有效、MCP 返回新增工具和正常应用效果；另外验证便携版替换与回滚（以副本工程测试）。

本指南基于仓库源码、已打 tag 的配置、本地 electron-builder NSIS 模板和当前 release workflow 的静态核对。**没有在真实用户电脑执行安装、卸载、替换或改动用户配置；真机跨版本安装与设置继承验收仍待独立测试。**
