# Vectrail 总 Agent + 项目会话原型

当前仅独立候选，未上线、未连接模型/UI。真实源码：mcp/tools.ts 有92个定义，统一 callMCPTool+draftSafety+pluginToolGate；nativeAgent.ts 当前内置白名单55项，Pi worker按轮启动/释放；AgentSessionManager绑定一个ProjectStore、一个activeRun/pendingDraft，现有sessionProjectKey由路径保存重绑，sessions.json仅保留40条，MCPServer仅1私有draft capability；CLI executor复用现有Store/MCP/DependencyManager。因此不复制harness、不多开manager或永久驻留Agent。

## 路径和会话
首页全局自然语言输入→全局持久session（无projectKey，不虚构Untitled）→创作方案/线稿→调用ProjectWorkspaceService新建/选择工程→结构化task/session/workspace/revision/授权素材引用→同一项目会话按需执行→草稿预览/提交→总Agent收到摘要、成果引用及阻塞。资源释放≠丢失会话；保存真正会话historyRef、稳定workspaceId及断点。正常剪辑不逐次批准；每次明确委派模型账户/预算确认，不后台自动推理。默认全局1 lease，排队，取消直到worker停止确认才释放锁；UI可一起用，dirty/run/版本变更拒绝静默覆盖。恢复后中断任务不自动重发额度，用户明确恢复原会话。

底座合同（已与负责人核对）：ProjectWorkspaceRef {workspaceId,canonicalProjectPath,rootPath,displayName,revision:string,managed:boolean,folders?}。revision是已保存工程JSON哈希；list/resolve(**不切UI**)/create/rename/resolveProjectPath，显式open守dirty/run。新工程Input/Assets/Output/Scripts分类；旧工程不自动迁移；离屏工作需独立store与安全恢复缓存，不靠切换当前store。运行桥还须检查未保存项目快照版本。

## 产物Manifest合同（待实现，无自动真实操作）
ArtifactManifestEntry { artifactId,workspaceId,role:input|asset|script|code|generated|preview|export|temporary,origin:user-import|agent-generated|plugin-output|manual|external-reference,location:managed-relative-path|authorized-external-reference,sourceRefs[],producerSessionId?,taskId?,state:draft|ready|failed|missing|archived,bytes?,createdAt,updatedAt,retention:user-pinned|project-output|regenerable-cache|manual-cleanup,isUserDeliverable:boolean }。稿件/代码/生成产物/导出分工，缓存与最终成果明确区分；外部原件默认引用不迁移；人工UI与Agent共享清单；用户见来源、大小、保留策略、可回收空间，清除/移动/覆盖原件或跨项目共享须确认目标、范围及影响，防路径越界、symlink穿越。现有project.assets与全局模板不等同跨项目素材/产物库。

## 尚缺能力
系统现有服务但未接总Agent：PluginManager list/setEnabled，DependencyManager doctor/probe/install/useSystem/importOffline，ProviderProfiles list/save/delete/select；项目底座独立负责CRUD。缺：跨项目manifest、全局会话真实持久化、真实任务执行桥、工具角色注册、审批/事件UI、项目隔离。现内置55之外37项：只读预览/status(10): preview_editing_resource,look_at_media,get_frame,preview_code_motion,inspect_timeline_strip,get_action_history,export_status,list_media_import_tasks,rembg_status,get_ui_state；逐项验副作用(13): render_code_motion,compose_opinion_cutout,compose_tech_split,clean_speech_cuts,auto_edit,find_highlights,apply_template,history,batch_undo,set_viewer_guides,playback,ui_action,run_mcp_batch（禁止宽权限批调用）；导入/转录/注释(3): import_media,transcribe_media,note_media；独立授权/网络/收费/持久化(11): download_media,resolve_media_link,import_media_link,save_project,export,export_nle_project,export_captions,generate_voiceover,translate_captions,rembg_cutout,replay_actions。以实际清单37条为准，不默认开放全部。

## 证据与顺序
3个TS模块：capabilities（角色风险台账）、kernel（单lease队列、session/historyRef、workspace/revision、审批绑定和摘要、restore中断安全）、systemBroker（无工程首页全局审批）。严格tsc通过、vitest 11/11（无真实模型/文件/网络/操作）。仅纯策略内核，existing-service表示底层已有、不代表已接Agent，未来只向模型暴露真正验证的工具。审批绑定角色/操作/任务/修订与标准化payload摘要，一次消费、过期失效。安装、网络、删除、密钥、费用、发布单独审批。

优先顺序：真实项目CRUD与manifest→首页会话真实运行桥与工具注册/持久化→现有项目Agent按lease复用→插件/依赖/素材管理→逐项释放剩余剪辑能力→真实端到端、三平台与性能验证。验收：空首页一句需求→创建有名工程→脚本登记→真实项目会话执行→草稿预览提交→导出成果→总站显示摘要→重启回同一会话；第二项目排队、手工修改冲突、停止不抢锁、未知工具拒绝、未授权敏感动作绝不运行。
