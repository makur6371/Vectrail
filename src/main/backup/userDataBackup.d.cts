import type {BackupCategory,BackupSelection,BackupPlanSummary,BackupProgress,BackupOperationResult} from '../../shared/userDataBackup';
export const CATEGORIES:BackupCategory[];
export interface BackupHost {
 dataRoot:string; appVersion?:string;
 resolveProject:(workspaceId:string)=>Promise<{workspaceId:string;canonicalProjectPath:string;managed:boolean;displayName:string}>|{workspaceId:string;canonicalProjectPath:string;managed:boolean;displayName:string};
 readPreferences?:()=>Promise<Record<string,string>>|Record<string,string>;
 registeredPlugins?:()=>Promise<Array<{id:string;version:string;enabled?:boolean}>>|Array<{id:string;version:string;enabled?:boolean}>;
 isIdle?:()=>boolean;
 /** Mandatory exclusive lease spanning the operation. Must gate editor writes,
  * CLI/MCP changes, other agents, imports/exports and settings mutations. */
 acquire:()=>Promise<()=>void|Promise<void>>|(()=>void|Promise<void>);
 progress?:(event:BackupProgress)=>void;
}
export class UserDataBackupService {
 constructor(host:BackupHost);
 planBackup(options:{selection:BackupSelection;destinationParent:string;approvedExternal?:string[]}):Promise<BackupPlanSummary>;
 runBackup(planId:string,operationId?:string):Promise<BackupOperationResult>;
 planRestore(options:{bundle:string;destinationParent:string}):Promise<BackupPlanSummary>;
 runRestore(planId:string,operationId?:string):Promise<BackupOperationResult>;
 cancelPlan(planId:string):boolean;
 cancel(operationId:string):boolean;
}
export function inspectDataOverview(options:{dataRoot:string;defaultProjectRoot:string;electronPreferencesRoot:string;signal?:AbortSignal;recoveryAvailable?:()=>boolean|Promise<boolean>}):Promise<import('../../shared/userDataBackup').DataOverview>;
export function listRestoredHistory(restoredRoot:string):Promise<Array<{name:string;bytes:number}>>;
export function readRestoredHistory(restoredRoot:string,name:string):Promise<unknown>;

export function verifyRestoredProfileIntegrity(readyRoot:string,options?:{signal?:AbortSignal;progress?:(value:{bytesDone:number;bytesTotal:number;filesDone:number;filesTotal:number})=>void}):Promise<{bytes:number;files:number;receiptSha256:string}>;
