# Vectrail 多专项协作下一步：真实并行后端候选

状态：独立后续研发，未集成当前2.0.0 Windows冻结候选，不触用户电脑、发布、真实账号和模型。基线为已验真实WorkBench+插件后端，仅新增全新 specialists 模块与测试。

## 管理模式和细颗粒能力
- 项目导演掌握真实 ProjectStore 的 immutable snapshot、workspaceId、保存revision及实时project hash。用户确认授权 clip ID/asset ID集合并选择运行的专项角色与同一实际provider/model绑定、预算/并发边界。各角色只得到领域投影，不分享全量Project object、路径/无关素材、其他角色聊天、原始账号信息。
- 字幕：已有本地转录的选中素材、时间戳片段（简单播放速度/裁切；复杂变速/逆放待专用映射），提案必须保留真实片段文字和时间，不重新ASR；声音：选中音轨clip、当前gain及已有waveform envelope/peak dB（不是完整LUFS）、缺证据不加工；背景/动效：已授权brief、现有选中视觉分析、真实资源候选ID，不假称候选就是素材或效果；素材：选中并授权的项目素材ID/name/类型/时长，无文件路径，不能网络搜图或下载。
- 每类明确独立role、稳定workspaceRole sessionId、独立attemptId、版本化Skill、独立只读工具+结构化提交工具。最多4项任务，初始最高2个独立read-only Pi worker并发（共享原harness，不另造Agent框架），每个worker结束释放，不永久驻留，不共享其他角色上下文，单角色facts有边界和≤12k字符护栏。当前每worker沿用既有Pi轮数/输出上限；不是精确货币费用保障，真实产品仍需用户预算计量和批准，禁止通用免费/无限承诺。
- 用户显式fresh approval才能重试失败/已取消专项，same role/sessionID，新attempt；没有自动付费重试。停止取消所有活跃worker，尚未启动的队列也取消，不启动第三个任务。
- 结构化 artifacts {workspaceId,revision,role,sessionId,attemptId,summary,operations} 严格字段/时间/真实素材/候选证据校验。导演复验artifact来源/role/revision/commit，冲突包括同音轨重复gain、字幕区域重叠、动效/素材同可视lane重叠；不自动吞掉冲突。

## 导演实际草稿/时间线事件合同
- 专项只提案，从不直接写主timeline。真实单写者导演用原callMCPTool创建独立ProjectStore草稿：字幕对应真实定时文字层（不是完整语音识别/智能原生字幕），声音对应真实set_audio gain，素材位置可调用现有add_clip；动效候选保留组合计划，必须下一步依照已有资源参数/事实证据规则真实渲染，不使用未核实默认参数和假动画。存在未落实motion计划不自动提交剩余片段。
- 真实UI后续可消费 SpecialistEvent {groupId,role,sessionId,attemptId,status,progress}。这是分工、读数据/计划、失败、取消进度，**不能显示光标在时间线上乱操作**。
- 真实DirectorEvent {planId,workspaceId,role,sessionId,taskId=attemptId,stage,scope,receipt?}。draft-applying 仅工作状态；draft-applied 仅在真实工具执行并对draft clip产生差异时返回 receipt {toolName,changes:[{clipId,trackId,start,end,kind:'created'|'updated'|'removed'}]}；draft-noop 无receipt；failed/discarded不伪造事件。scope=draft 不表示直播主轨迹已变。只有用户确认并实际commitMagicProject成功后，主工程前后clip差异核对产生 stage=committed/scope=live + actual mutation receipts；这些才可让真实时间线变化与光标回放。重复commit/错误planId/revision不执行。
- 未来UI宜像群聊显示分工/计划成果及角色标签；预览/任务表按真实事件渲染；单提交事务与手工编辑/外部Agent共用实际main锁和undo，UI不存假的多Agent活动。

## 验收
tsc -p tsconfig.main.json --noEmit 通过；Vitest 4/4。实际 bundled Pi scoped worker，localhost mock SSE，无真实模型额度。
1. 两个真实worker首个请求用服务器barrier证明重叠，同时在途请求实测2；字幕/音频分别读取领域facts与技能、无私有路径/未授权asset/其他角色上下文，获得各自不同artifact，主store不改；导演真实MCP准备隔离草稿，字幕创建、音量+2dB，明确审阅才提交，真实role/clip/track/time mutation receipts，undo恢复，重复/错误review拒绝。
2. 两真实挂起worker停止，第三role排队未发任何请求，项目不变。
3. motion/material投影来自真实授权资源索引，未授权asset拒绝，重叠visual冲突不改，旧project revision/hash拒绝提交。
4. 首次真实模型输出越权audio clip，任务失败无自动重试；重复approval拒绝；明确新批准后相同role sessionID、新attempt成功，仍无直接timeline写入。

## 待整合
当前是实际可运行内核/后端测试，不是正式群聊UI，也未接首页/项目Agent正式路由。接线前由用户一次确认角色/账号/预算范围、独立资源快照权限和真实main project lease；按阶段持久化结构化计划/角色会话/产物manifest；全量字幕分句、真实动效渲染、音频LUFS、完整素材放置和跨平台真实GUI需要专项验收。扩大并发须基于实际资源测量与持续压力测试，不能复用现有单写AgentSessionManager并发写同项目。
