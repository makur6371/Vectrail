export const BATCH_DIRECTOR_SKILL_ID = 'batch-director-workflow';
export const BATCH_DIRECTOR_AGENT_GUIDANCE = 'When asked to edit an entire batch or supervise multiple video jobs, first read get_skill({id:"batch-director-workflow"}); use one active project per editing session, expose intermediate review checkpoints, and resume only failed steps. Do not imply a persistent multi-project queue exists.';
export const BATCH_DIRECTOR_SKILL = `# 批量剪辑总控与分阶段审片 / Batch Director Workflow
此 Skill 是 Agent 的总控执行协议，不是一个虚假的自动出片按钮。复用人可见的 Vectrail 时间线、现有 MCP 与导演库；在同一工程内按阶段批量执行。多个工程要分别打开、核对和保存，禁止向同一个活动工程并发写入；当前 MCP 没有自动切换工程的专用工具或后台持久任务队列。

## 1. 建立任务台账
按视频或独立可审阅的章节建 job_id；列出 project_path、script/source、目标时长和比例、素材清单、输出版本、已批准的生成预算、stage、状态和具体阻塞。每项必须区分待执行、正在执行、待审片、已验收、失败和跳过。未知时长不虚填。每一项用真实 project/asset/clip IDs，不跨工程复用 ID。台账保存在项目旁的独立文本，不自动覆盖用户旧文件。

## 2. 统一分工，按依赖推进
- 内容：读 get_skill({id:"video-style-library"})，核对真实脚本、素材、get_project、list_media、look_at_media；无脚本但有同期录音时 transcribe_media/get_transcript，保留时间戳与源语音。输出语义分镜，选择风格和导演方法。
- 素材：优先已有实拍/录屏，按分镜查资源 list_editing_resources/get_editing_resource，记录素材缺口。AI 素材读 get_skill({id:"makur-ai-materials"})，付费需明确批准；未获批准保留占位与待补清单。没有素材不可假装已生成。
- 声音：区分原音、用户提供的配音、待配音与静音审片；保留时间基准和字幕。未经指定不自动添加音乐，不从参考视频获取音乐。
- 粗剪：先将源素材按语义时间轴铺入轨道，字幕对齐，再用代表镜头试验。按步骤利用 run_mcp_batch（最多32步，stop_on_error=true，仅在同一活动工程内使用），不用操控素材预览 UI。
- 包装：每个语义段按真实素材、模板、动效或镜头方案择优；用 get_editing_resource、apply_editing_resource、render_code_motion 和原生工具落实，不因为某模板最新就优先。
- 审片：用 get_frame、inspect_timeline_strip 检查关键帧、剪点和邻段；记录具体问题和时间。审片状态与真实渲染结果分开，示意不冒充成品。只改未通过的时间段，保护已验收的段落、音轨、字幕和时间线结构。
- 交付：save_project 保存到用户确认的工程路径或独立版本（检查不覆盖旧版），导出经授权的成片，export / export_status 核实产物与状态；不自动发布。仅粗剪或静音审片时不得说正式完成。

## 3. 中间态和失败续跑
每阶段写明 job_id、stage、source/target_ids、实际返回、产物、QA 证据、下一步及用户反馈。run_mcp_batch 作为小批操作，不是事务：成功步骤保留，失败响应可能包含 completed_steps、results、各步 index；重新查询实际 timeline 状态，核对已有 clip IDs 和所需资源。只重试没有执行或未验收的步骤，禁止乱跑整批产生重复片段、反复扣费或重复导出。无法证明执行结果的步骤标为待核验，不自动重试付费。切换下一任务前保存独立工程，无法核实活动工程时停在待切换状态，等用户明确打开或利用受支持的独立会话；不能继续写错工程。

## 4. 可见结果示例
“剪辑 A 和 B”：先建立两个独立 job；A 导入并粗剪、阶段审片、单镜头改动后保存 A；再核对 B 的活动工程才编辑 B。报告 A 和 B 各自在脚本、素材、音频、粗剪、包装、审片、导出的真实状态、证据路径和阻塞。不为完成数量牺牲画面质量，也不把 Demo 仪表盘上的进度当运行证据。单片几十句可按章节走同样协议。人类看工程，Agent 操作 MCP；用户可以随时在阶段边界验收与改变后续计划。
`;