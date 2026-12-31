/** Durable, user/project-scoped working facts. This is not a conversation log
 * or an authorization store; full history and permission checks remain separate. */
export type WorkMemoryScope={kind:'home';homeId:string}|{kind:'project';workspaceId:string};
export interface WorkMemorySource {kind:'user-confirmed'|'verified-host';eventId:string}
export type WorkMemoryFactCategory='constraint'|'decision'|'preference'|'project-fact';
export interface WorkMemoryFact {key:string;value:string;category:WorkMemoryFactCategory;source:WorkMemorySource;updatedAt:number;supersededSources:WorkMemorySource[]}
export interface WorkMemoryGoal {value:string;source:WorkMemorySource;updatedAt:number;supersededSources:WorkMemorySource[]}
export type WorkMemoryTaskPhase='planning'|'analysis'|'editing'|'review'|'delivery';
export type WorkMemoryTaskStatus='planned'|'running'|'review'|'save-required'|'completed'|'failed'|'paused'|'interrupted'|'conflict'|'discarded';
export interface WorkMemoryArtifactRef {id:string;kind:'asset'|'clip'|'project'|'brief'|'tool-result'|'export'|'draft';sha256?:string}
export interface WorkMemoryReceipt {kind:'artifact'|'no-write'|'timeline-commit';revision:string|null;artifactRefs:WorkMemoryArtifactRef[];source:WorkMemorySource}
/** Planned limits, never approval or permission tokens. Runtime enforces actual limits separately. */
export interface WorkMemoryBudget {maxModelCalls?:number;maxToolCalls?:number}
export interface WorkMemoryHandoff {workspaceId:string;sessionId?:string;displayName?:string}
export interface WorkMemoryTask {id:string;brief:string;phase:WorkMemoryTaskPhase;status:WorkMemoryTaskStatus;attempt:number;baseRevision:string|null;origin:WorkMemorySource;source:WorkMemorySource;updatedAt:number;reason?:string;receipt?:WorkMemoryReceipt;budget?:WorkMemoryBudget;handoff?:WorkMemoryHandoff}
export interface WorkMemorySnapshot {scope:WorkMemoryScope;version:number;goal?:WorkMemoryGoal;facts:WorkMemoryFact[];tasks:WorkMemoryTask[];updatedAt:number}
export interface WorkMemoryContext {text:string;truncated:boolean;omittedFacts:number;omittedTasks:number;completeConstraints:boolean}
export interface VersionedMemoryRequest {expectedVersion:number}
export interface SetMemoryGoal extends VersionedMemoryRequest {value:string;source:WorkMemorySource}
export interface UpdateMemoryFact extends VersionedMemoryRequest {key:string;value:string;category:WorkMemoryFactCategory;source:WorkMemorySource}
export interface CreateMemoryTask extends VersionedMemoryRequest {id:string;brief:string;phase:WorkMemoryTaskPhase;baseRevision:string|null;source:WorkMemorySource;budget?:WorkMemoryBudget;handoff?:WorkMemoryHandoff}
export interface TransitionMemoryTask extends VersionedMemoryRequest {id:string;attempt:number;status:WorkMemoryTaskStatus;phase?:WorkMemoryTaskPhase;source:WorkMemorySource;reason?:string;receipt?:WorkMemoryReceipt;currentRevision:string|null;handoff?:WorkMemoryHandoff}
export interface ResumeMemoryTask extends VersionedMemoryRequest {id:string;attempt:number;currentRevision:string|null;source:WorkMemorySource}
export interface RecoverMemoryTasks extends VersionedMemoryRequest {source:WorkMemorySource}
