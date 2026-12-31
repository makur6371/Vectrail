# 总 Agent 工作台第3层：真实后端最小链路

状态：独立云候选，基于已验项目工作区源码（29文件+项目工作区/替换取消 hook）。未改发布CI树、用户Windows、未公开push、未实际消耗模型额度。以下真实后端调用通过本地合成 SSE 模型验证；未完成实际 Electron Workbench UI 操作验收，不声称正式上线。

## 已接通
- 复用现有 bundled Pi Core worker，nativeAgent.ts 将原项目入口包装为内部 main-only scoped harness；原55项目工具及 draftSafety/plugin gate保持。Supervisorscope仅 workspace_list/create/write_brief/handoff，不接受任意路径、shell、下载、密钥、付费插件、直接剪辑。原工具拒绝回归实际通过。
- 首页全局会话不造 Untitled，保持真实 provider binding（无隐式 fallback）。一次用户输入授权明确允许创建1个默认根项目、写1个新brief、委派1个项目turn（同一账户/模型）。实际 workspace service 创建 project.vectrail 和目录； brief 落 Scripts 且 provenance sidecar 标记 role/source/producer session/bytes；已授权创建项目取消后保留，不隐式删文件。以后完整 artifact manifest、脚本/分镜/素材授权仍要继续接线。
- 同一个既有 AgentSessionManager + ProjectStore ，按已授权目标真实 open。项目草稿 reviewBeforeCommit=true、autoApprove=false。任务 lease/host guard 校验项目路径、保存rev、当前编辑快照、dirty/run/export/replay；用户显式 commit/discard 后释放。原 store.onProjectReplacing scope hook保留，不替换其语义。
- Home history 持久化、任务index和新工作台项目逐会话 archive：实际既有 session snapshot 被归档；若旧 manager 40条限制导致某新工作台session索引缺失，须读取同workspace、sessionId页面并 restoreWorkbenchSession，不能创建空会话伪恢复。保留用户已批准的项目会话上下文，回传真实review结果摘要给首页。
- 新主进程 IPC 只允许可见editor main frame，发送时用一次确认展示模型、项目范围、brief、后续turn和费用；新UI尚未合入该树。preload APIs workbenchCreateSession/ListSessions/GetSession/GetTask/GetActive/GetDraftPreview/Send/Review/Stop/onWorkbenchEvent。GetActive仅真实当前运行时，不重启恢复执行；GetDraftPreview仅当前精确task+session+工程revision/快照一致时返回真实草稿；review走真实manager与store snapshot事件。
- 仍需统一新旧UI/CLI/MCP操作入口的完整锁验证：本次已阻塞常见项目更改/编辑入口，原manager及revision防越权；不能承诺全量UI动作或跨项目离屏并发。Home可用只读、创建与brief/handoff是真实，非全部总Agent能力已接通。

## 已完成的实际本地验证
- tests/supervisorWorkbench.test.ts：2/2，空首页意图→真实Pi worker的mock SSE模型 tool call→实际创建 Tech Vlog→Scripts真实brief与来源文件→真实项目 Agent add_title →真实 Episode01 草稿可读、正式提交→保存→模拟旧工作台会话索引被挤出（synthetic cache）→重启工作台和manager并从相同 sessionId archive 恢复→真实第二轮 set_title_style Episode02，mock SSE 请求出现上一轮真实历史。两个scope工具隔离且原project没有全局工具。第二项实际 worker在创建项目后阻塞SSE，stop终止，项目推理0次、原当前工程未切换。
- tests/v20-native-agent.test.ts 原有5/5：真实 mock SSE多轮剪辑预览撤销、取消不提交、禁止能力、手工编辑guard、连接测试。
- 第一/二层20项 kernel/bridge/归档测试此前已验。主进程 TypeScript 编译通过（无bundle/打包）。
- 所有模型请求只发本地 127.0.0.1 合成服务；没有访问用户真实账户。实际生产IPC/GUI、并发手动操作与跨三平台须另验，永久历史全量旧会话迁移尚未做，首页会话最多以安全失败方式处理档案过大。
