/** Durable host observations, separate from conversation history, permissions,
 * and the SupervisorKernel/WorkMemory execution ledgers. No model text, path,
 * credential, lease token, or executable tool arguments are stored here. */
export const TASK_ACTIVITY_INTAKE_KINDS=['received','project-created','assets-saved','waiting-approval','blocked','acknowledged','archived'] as const;
export type TaskActivityIntakeKind=typeof TASK_ACTIVITY_INTAKE_KINDS[number];
export const TASK_ACTIVITY_TASK_STATUSES=['queued','waiting-approval','preparing','running','review','committed-unsaved','saved','discarded','turn-completed-no-edit-proof','not-executed','no-change','failed','conflict','interrupted','cancelled','cancel-requested'] as const;
export type TaskActivityTaskStatus=typeof TASK_ACTIVITY_TASK_STATUSES[number];
export const TASK_ACTIVITY_PHASES=['preparing','planning','editing','review','delivery'] as const;
export type TaskActivityPhase=typeof TASK_ACTIVITY_PHASES[number];
export const TASK_ACTIVITY_REASONS=['approval-required','not-authorized','provider-unavailable','provider-error','project-unavailable','revision-conflict','asset-import-failed','save-unconfirmed','writer-busy','storage-unavailable','user-stopped','previous-run-ended','unknown-state','other'] as const;
export type TaskActivityReason=typeof TASK_ACTIVITY_REASONS[number];
export type TaskActivityKind=TaskActivityIntakeKind|TaskActivityTaskStatus|'progress'|'unknown';
export type TaskActivityReceipt={kind:'project-created'|'assets-saved';revision:string;artifactIds:string[]};
export interface TaskActivityIdentity {eventId:string;homeId:string;operationId:string;afterMessages?:number;}
export interface TaskActivityInput extends TaskActivityIdentity {kind:TaskActivityIntakeKind;workspaceId?:string;taskId?:string;receipt?:TaskActivityReceipt;reason?:TaskActivityReason}
export interface TaskActivityTaskInput extends TaskActivityIdentity {taskId:string;workspaceId:string}
export interface TaskActivityProgressInput extends TaskActivityTaskInput {phase:TaskActivityPhase}
/** Exact existing host status (e.g. getTaskStatuses). No model-facing API. */
export interface TaskActivityTrustedTask {taskId:string;workspaceId:string;sessionId:string;status:TaskActivityTaskStatus;updatedAt:number;partial?:boolean}
export interface TaskActivityEvent extends TaskActivityIdentity {kind:TaskActivityKind;source:'intake'|'trusted-task'|'progress'|'recovery';workspaceId?:string;taskId?:string;sessionId?:string;receipt?:TaskActivityReceipt;reason?:TaskActivityReason;phase?:TaskActivityPhase;taskUpdatedAt?:number;partial?:boolean;sequence:number;createdAt:number;afterMessages:number}
export interface TaskActivityOperation {homeId:string;operationId:string;workspaceId?:string;taskId?:string;sessionId?:string;createdAt:number;updatedAt:number;status:Exclude<TaskActivityKind,'progress'|'acknowledged'|'archived'>;phase?:TaskActivityPhase;partial?:boolean;archived:boolean;unread:boolean;events:TaskActivityEvent[]}
/** Status text deliberately describes evidence, not an imagined final outcome. */
export function taskActivityLabel(event:Pick<TaskActivityEvent,'kind'|'phase'|'partial'>,zh=true):string{
 const en:Record<TaskActivityKind,string>={'received':'Request received','project-created':'Project created','assets-saved':'Verified imported assets saved','waiting-approval':'Waiting for explicit approval',blocked:'Needs attention',acknowledged:'Seen',archived:'Archived',queued:'Queued; not started',preparing:'Preparing project',running:'Director running',progress:'Work progressing',review:'Draft ready for review; not applied','committed-unsaved':'Applied to timeline; save not confirmed',saved:'Verified edit saved; export not confirmed','turn-completed-no-edit-proof':'Turn ended; no verified edit','not-executed':'No edit executed','no-change':'No verified edit change',discarded:'Draft discarded',failed:'Task failed',conflict:'Project changed; review before proceeding',interrupted:'Interrupted; no automatic retry',cancelled:'Stopped','cancel-requested':'Stopping',unknown:'Status unavailable; no automatic retry'};
 const cn:Record<TaskActivityKind,string>={'received':'已收到任务','project-created':'项目已创建','assets-saved':'导入素材已核验保存','waiting-approval':'等待明确授权',blocked:'遇到阻塞，需要处理',acknowledged:'已读',archived:'已归档',queued:'已排队，尚未开始',preparing:'正在准备项目',running:'导演正在执行',progress:'正在推进',review:'草稿待审阅，尚未应用','committed-unsaved':'已应用到时间线，尚未确认保存',saved:'本次剪辑已核验保存，尚未确认导出','turn-completed-no-edit-proof':'导演回合结束，未确认剪辑变更','not-executed':'未执行剪辑','no-change':'未发现可核验剪辑变更',discarded:'草稿已放弃',failed:'任务失败',conflict:'项目发生变化，请先审阅',interrupted:'任务已中断，不会自动重试',cancelled:'任务已停止','cancel-requested':'正在停止',unknown:'状态未知，不会自动重试'};
 const phases:Record<TaskActivityPhase,string>={preparing:zh?'正在准备': 'Preparing',planning:zh?'正在规划':'Planning',editing:zh?'正在剪辑':'Editing',review:zh?'正在审阅':'Reviewing',delivery:zh?'正在核对交付':'Checking delivery'};
 return (event.kind==='progress'&&event.phase?phases[event.phase]:(zh?cn:en)[event.kind])+(event.partial&&['review','committed-unsaved','saved'].includes(event.kind)?(zh?'（部分结果，原任务尚未完整交付）':' (partial result; original task not yet fully delivered)'):'');
}
