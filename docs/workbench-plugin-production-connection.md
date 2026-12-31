# Workbench 首个可信插件能力：实际链接导入→项目剪辑

**独立候选，未发布。** 基线为已验真实首页/项目候选 vectrail-home-workbench(c3e6ec1+workbench staged source)，吸收9fa1d7b资源契约与四层插件patch（第一层的index/nativeAgent/tools按当前语义手工合并）。不碰公开8f、冻结home树或用户PC。

## 实际入口
- 首页对话选择真实managed项目，输入字面HTTPS参考视频链接，默认关闭的「允许导入文中链接（另行确认）」明确选中后才提交此scope。未选择项目、未传valid literal URL、未提供host、未有可信工作区时不发模型请求/不冒充导入。已选中的项目须可明确打开、无未保存修改/其他运行，不隐式创建项目后自动导入第二轮。
- 相同原生Pi harness 仅在授权home turn暴露 workspace_import_reference，公用项目Agent的draft工具列表没有此网络动作。链接白名单只来自该轮用户原始文本，不从历史/模型/网页提取额外链接。四只读plugin/dependency/preferences/import readiness工具也在home和项目安全范围中可用。
- Production import factory 绑定真实 MediaImportService/ProjectStore、ProjectWorkspaceService 与主进程 host lease。每次操作单独 native dialog：明确实际URL、接收方、字节上限、用户权属许可、保存后影响；默认取消。BugPk resolver披露确认和返回CDN下载确认是两张不同的批准，模型永远拿不到grant token。ScopedLinkImportService保持公网HTTPS、无隐式代理/私有地址/重定向、限定格式大小、真实FFprobe、原子导入和asset ID验证，不读取真实账户、cookie或外部平台登录。
- 正常完成后 host 返回真实 persisted assetIds 和新 revision，刷新授权工程版本后再交接Project Agent，后续实际剪辑草稿仍需预览确认；project instruction追加来自可信receipt的准确asset IDs。没有可信实物回执或实际下载未成功时不派发，显示未完成，若已经保存文件明确保留。取消等待 scoped handler settle，禁止迟到授权再启动网络。
- iOS生产入口目前没有可信用户选中的 staged IDs，不自动读取或猜选全部，因而不暴露手机import action；原手机用户UI流程保留，未来明确选中后边界已在四层host proof。
- 资源契约保留9fa1d7b agent discovery for_agent:true、真实 evidence/asset guard、素材候选非事实、禁自动apply。原92定义+4只读，内置项目先前55+4只读。

## 证据
tests/workbenchReferenceImportE2E.test.ts: 4/4，实际 bundled Pi worker/mock SSE，从真实首页意图、已选工作区出发，原始URL→resolver mock→实际CDN mock（两次独立 host consent）→合成MP4 实际 FFprobe/save → actual asset id + new revision→真正项目Agent同一引擎接收asset ID→标题草稿→用户review commit。模型编造URL无approval/open；第二次CDN授权拒绝时仅1次合成解析、无下载/资产/工程版本变化、0项目turn。没有访问外部网络、真实账号或模型额度。
tests/resource-agent-contract.test.ts 4/4 + tests/v20-workspace-capability-tools.test.ts 11/11，合计19/19。两端类型检查此前通过；最终综合类型检查和host/原home回归见交付汇报。

## 待验证
真实桌面IPC native consent点击/Electron UI、受控真实链接授权网络（需后续用户明确同意）、Windows/macOS全平台、iOS staged选择的原生可信交接，统一所有插件/项目操作锁与实际取消。此次已接真实后端生产factory及最小UI字段，不声称全量插件都能自主执行，不部署。
