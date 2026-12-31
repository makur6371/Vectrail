# Specialist group — independent second-stage backend candidate

## Entry and authority
Optional editor IPC: specialistStart({workspaceId,revision,model,roles,clipIds,assetIds,visualBrief,maxParallel,maxTasks,previousGroupId?}). Model is an existing provider option, not a secret. Caller must explicitly choose roles; maxTasks equals their count (1–4), maxParallel 1–2. Current clean managed saved workspace only, exact disk revision and live snapshot hash. Main visible native dialog obtains approval for selected model/provider, roles, selected clips/assets and bounded requests. It is not a cash budget guarantee (at most 12 API requests per worker, 4096 output tokens/request). No automatic fallback/retry. Existing AgentSessionManager idle and shared workbench lease are required. No models may invoke this IPC themselves.

History: one local atomic group record per UUID, role/session/attempt IDs, structured proposal, status, plan, saved revision; no API key, raw project facts or grants. Review and in-flight states are marked interrupted on restart; old approval and draft are never replayed. To explicitly retry, select same workspace and new current revision, link previousGroupId and select roles anew; native approval required. Role identity remains workspace+role across groups; attempt ID is new. History is available, but no full raw worker chat replay; incomplete tasks are not silently resumed. Old group results are archival only, not auto merged into a new project revision.

IPC/preload:
- specialistList(workspaceId), specialistGetActive(), specialistGetPreview(groupId)
- specialistStop(groupId): only the matching active operation; review stop discards draft.
- specialistReview(groupId,planId,revision,'commit'|'discard'): native confirmation for commit, exact active plan/revision, actual director single write and save; duplicate or wrong group/plan rejects. Save failure returns save-required, not saved. Draft lost on restart rather than silently commit.
- onSpecialistEvent(callback) -> unsubscribe.
  - group: record and current verified phase/status
  - attempt: individual role sessionId/attemptId/status/progress, no timeline cursor
  - timeline: groupId + DirectorEvent role/sessionId/taskId, planId/workspaceId, stage/scope/receipt. Only draft-applied with actual receipt can drive draft cursor; committed with actual receipt drives live cursor. Receipt contains actual clip and track IDs/start/end/kind, not planned coordinates. All other states must not produce fake cursor activity.

## Test evidence / boundaries
Focused six tests with actual bundled Pi worker, localhost synthetic SSE and real workspace, ProjectStore, AgentSessionManager locking seam. Two parallel requests overlap (barrier proves peak 2), role-specific narrow data; declined approval sends zero requests; stale/cross-project/duplicate review refuses, actual timed text +2dB audio applied only after review and saved to disk, durable history read after restart sends zero requests. Stop cancels two in-flight workers without third request. Interrupted checkpoint reads as interrupted and never commits or dispatches. Additional existing first-stage tests cover unsupported role data, invalid artifact, visual-plan overlap, permission scopes, stale live revision and fresh retry identity.

This patch includes actual IPC handlers and preload transport, not a rendered group UI or native Electron dialog end-to-end GUI test. Manual review before release and project-switch stress tests remain important. Motion remains a proposal-only plan until evidence and parameters are validated; no fake keyframe application. Subtitle mapping produces ordinary timed text overlays, not full ASR subtitles. Audio uses actual cached peak/envelope, not LUFS. Source assets for B-roll must be explicitly allowed. No actual vendor API calls; no automatic generation or external retrieval. Ordinary single project Agent path is unchanged. Existing frozen 2.0 release not modified.
