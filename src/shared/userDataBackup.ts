export type BackupCategory='settings'|'preferences'|'templates'|'skills'|'projects'|'histories'|'plugins'|'outputs'|'scripts';
export interface BackupSelection {
  projects:string[];
  categories:BackupCategory[];
  includeProjectAssets?:boolean;
  /** Explicit user opt-in: remote source retained as sanitized pointer, local
   * missing placeholder in project. No fetching and no complete-offline claim. */
  allowExternalPointers?:boolean;
  /** Renderer sends selection identifiers only; native dialogs map these to
   * main-owned approvedExternal paths before calling service. */
  externalMediaIds?:string[];
}
export interface BackupIssue {severity:'blocking'|'warning';code:string;message:string}
export interface BackupPlanSummary {
  planId:string;files:number;bytes:number;restoreBytes?:number;
  destinationDisplay?:string;sourceDisplay?:string;
  byCategory:Partial<Record<BackupCategory,{files:number;bytes:number}>>;
  issues:BackupIssue[];credentials:'reauthorize';destinationFreeBytes:number;
}
export interface BackupProgress {
  operationId:string;phase:'planning'|'copying'|'verifying'|'restoring'|'completed'|'cancelled'|'failed';
  bytesDone:number;bytesTotal:number;filesDone:number;filesTotal:number;
}
export interface BackupOperationResult {
  operationId:string;status:'completed'|'cancelled';directory?:string;projectPaths?:string[];warnings?:BackupIssue[];
}
export interface DataOverview {
 dataRoot:string;defaultProjectRoot:string;electronPreferencesRoot:string;
 usage:Array<{id:string;label:string;bytes?:number;status:'known'|'unknown'|'partial';kind:'permanent'|'project'|'rebuildable';detail?:string}>;
 recoveryAvailable?:boolean;protectedDataNote?:string;
}
export interface BackupPickerGrant {id:string;count:number;displayName:string}
export type DataLocationId='data'|'projects'|'preferences';
export interface RestoredHistoryEntry {name:string;bytes:number}
