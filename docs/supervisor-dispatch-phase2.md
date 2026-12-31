# 总 Agent / 项目会话第2层：独立可测试候选
基于第一层 403 行原型，未接生产入口、不改当前35文件验收树、不访问用户电脑/API。
## 已实现
- persistence.ts：可信 app-owned 目录，schema allowlist，8MiB/500 sessions/2000 tasks 边界，独立 home session refs，临时文件 wx/0600、fsync、同目录 rename、目录同步（系统支持时），拒绝 symlink、损坏/非法 envelope；无需读真实账号。恢复后 unfinished→interrupted，旧 approval/lease 不恢复，不自动重发额度；项目缺失的历史 refs 仍可阅但不可派发。索引保存任务文字，属于本机私有数据，不向云/其它项目同步。
- dispatchBridge.ts：按既有 AgentSessionManager.getSession/sendTurn/onEvent/cancelActiveRun/commitDraft/discardDraft 的结构接口注入；不创建新会话、永远 reviewBeforeCommit:true、autoApprove:false。真实 workspace service 返回 canonicalProjectPath/revision；实际切换+保存快照锁必须由主进程 UI/store owner 注入，既有 provider/account/model/budget 的一次用户发起授权由独立 DispatchAuthorizationPort 检查，任务文本审批不等于任意模型允许付费。用户人工操作依旧走原守卫。取消必须等 manager 返回，预览持有 lock 直到用户明确提交/丢弃；不冒充导出完成。进度事件只公开 task/phase，不转发账号、工具或长原文；摘要指引用户回到原会话。
- sessionArchive.ts：新会话每个独立原子 JSON page，按 workspaceId+sessionId 的 SHA256 绑定 historyRef；保留实际 Manager session snapshot 可重建的原始 items/绑定、拒绝结构化凭据字段。16MiB/page，超限失败保留旧页。真实用户文本可能敏感，因此只在本机私有目录存；不读取历史真实账号或原 sessions.json，不自动迁移。
## 验收证据
真实严格 TypeScript tsc 通过；focused vitest 20/20（第一层11，下一层9）。模拟真实 Manager 方法调用运行：原 session ID+workspaceId 与恢复历史一致；持久化原子失败不覆盖；全局首页 historyRef；两项目排队；dirty/错项目/旧 revision 拒绝；账户模型 grant 拒绝请求；预览明确审阅；取消等停止；缺失历史保持可阅但不运行；48个独立合成历史页跨重启全部可读（无旧40条上限）；假密钥字段拒绝，跨项目/缺失页不混用。
## 生产接线仍待做
1. 不能把旧 manager 40 条真实正文当作已修复。现有 archive 未接真实 manager export/import，bridge 对缺失 session 明确拒绝，不能凭借 historyRef 创建空会话伪装恢复。下一步新会话先写 page 和 index；可信 manager 读取同 ID 的真实完整 snapshot，恢复时按已有 interrupted/approval 清理政策，不重放或新建 context。旧 sessions.json 只读审计、经批准备份/一次迁移其他可读旧会话，不删除、不自动补写已丢的8条。实际历史强上限应改为可分页索引而非静默截断；过大单页需分段事务，用户历史不会默默丢失。
2. ProjectWorkspaceService 真实 resolveProject 已独立具备，注入共享 main project-switch guard（agentManager.hasWorkspaceLock、dirty、active replay/export/legacy run），所有手工 UI open/new/save 与 supervisor lease 共用锁。review commit 与保存/自动保存是不同任务；实际 autosave/revision 更新需在真实集成中设计成事务，当前原型只验证已保存版本和模拟 guard，不能宣称跨平台原子编辑完成。
3. 首页自然语言要接独立全局会话，不造 Untitled；先确定需求/线稿/项目创建，brief/稿件/分镜/素材授权/任务/生成产物写 project workspace manifest，外部引用保留、删除迁移先批。随后才调同一项目会话及模型授权桥；跨项目素材引用不复制私有历史。旧工程不迁移；真实导出、用户UI和平台验证尚未完成。
4. 磁盘 checkpoint corruption 明确阻塞、保留原文件；生产 UI 提供恢复/人工重建索引，不能静默覆盖。网页/实际模型集成、真实文件系统项目切换、跨进程锁/意外断电和Windows/macOS原子保存仍须独立验收。
