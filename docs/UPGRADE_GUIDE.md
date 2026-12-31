# Vectrail 2.0 升级、备份与恢复 / Upgrade and data recovery

> 实际发布资产、平台安装及卸载验收范围，以对应 [Release](https://github.com/makur6371/Vectrail/releases) 记录为准。构建配置默认保留用户数据，不等于每个安装场景均经过验证。未通过的安装包不要用于唯一生产工程。

## 从旧版升级

1. 保存工程、关闭所有 Vectrail Desktop、CLI daemon 和外部 Agent 正在执行的剪辑任务。独立备份项目文件、关联的原始素材及生成素材。项目文件本身不包含全部媒体；不要只复制一个 .vectrail 文件。
2. 保留旧版用户资料目录的本地副本，其中可能包含旧凭据，务必保密。不要卸载后手动清理数据，也不要让新旧安装版/便携版同时编辑一个项目；便携版可能共用默认用户数据。
3. 在最终对应平台安装/升级验收通过后，从 Release 下载适配OS和架构的实际资产，核对 SHA256。Windows 安装版按原范围、原目标目录覆盖升级；便携版关闭旧实例后替换 EXE。首次启动核对版本、素材、配置、工程记录、预览、保存、导出。
4. 回退旧版前保留新版项目副本。旧版可能不能理解新字段与资源；不要让旧版覆盖唯一版本。检查更新入口提供发布页链接，不等于自动下载安装。

## 数据与存储

默认用户资料与缓存/生成资产不是同一种数据，不按目录名字盲删。默认目录：

| 系统 | 数据根 |
| --- | --- |
| Windows | %APPDATA%/Vectrail |
| macOS | ~/Library/Application Support/Vectrail |
| Linux | $XDG_DATA_HOME/Vectrail（默认 ~/.local/share/Vectrail） |

工程保存在用户选择的位置（默认 Documents/Vectrail Projects）。原始素材、生成结果、模板、配置、历史、插件/技能可能被工程引用。持久资料路径不可写时明确拒绝，不默默写入临时目录另起个人资料。不要清空 Cache/Temp 或生成目录而不核实实际工程引用。旧数据根覆盖及 QA 环境变量不是普通用户迁移方法。

在 2.0 的“设置 > 数据与存储”：
- 选择备份类别和目标目录，核对实际大小、外部引用及权限。备份操作需要用户确认；API 密钥不包含在归档中。
- 选择备份目录和独立恢复位置，核对恢复计划；完整性验证通过后写到新目录，不覆盖原资料。
- 已恢复项目可显式打开。配置需要另行选择恢复 profile，经验证、用户确认和受控重启后生效，可回滚至此前配置。恢复历史为只读归档；模型凭据重新授权，插件默认停用，技能/插件审核后启用。
- 如果任务忙、正在导出、媒体验证未完成、其他 Desktop/CLI writer 仍在运行或留下未确认的写入记录，操作可能拒绝。安全停止任务和进程，按提示处理；不要手动删除不明锁或数据来绕过保护。

不保证跨机器密文直接可读，请重新授权供应商。不要在 Issues 分享私密配置、密钥、影片或含真实媒体的备份。

## Release-specific verification

Before upgrading, save and close all Desktop, CLI and external editing sessions, and retain separate copies of projects, referenced media and original user data. Verify the published asset hash and install only within the tested OS/architecture scope. Portable and installed editions may share the same default data directory. Keep new-project copies before rolling back; older versions may not understand new features.

Settings > Data & Storage offers scoped backups, verification, restoration into a new directory, explicit activation and restart, and rollback. Credentials are excluded, histories are read-only after restore, plugins and skills require review. Backups and profile switches refuse unproved concurrent writes. Default uninstall-data preservation is a configuration policy, not a substitute for actual per-release installation, upgrade, uninstall and reinstall verification. See the specific Release safety evidence.

Maintainers: keep appId com.makur.vectrail, productName Vectrail and platform storage roots stable. Validate the actual installation lifecycle with synthetic data in isolated target-platform environments, verify SHA-256 for published files, update versioned instructions and preserve third-party notices.
