/** Bounded, sanitized npm process diagnostics; never raw subprocess logs or paths. */
export type FullPiNpmDiagnostic={
 stage:'cache-add'|'ci';state:'running'|'completed'|'cancelled'|'idle-timeout'|'deadline'|'spawn-failed'|'exit-failed';elapsedMs:number;progressEvents:number;batch?:number;batches?:number;exitCode?:number;signal?:'SIGTERM'|'SIGKILL'|'other';errorCode?:string;
};
export type FullPiInstallPhase='idle'|'awaiting-approval'|'downloading-npm'|'bootstrapping-npm'|'downloading-sdk'|'offline-install'|'verifying'|'self-test'|'ready'|'activating'|'active'|'cancelling'|'cancelled'|'failed';
export interface FullPiRuntimeStatus{
  selected:'minimal'|'full-sdk'|'unknown';platform:string;arch:string;sdkVersion:string;phase:FullPiInstallPhase;busy:boolean;
  platformVerified:boolean;downloadAllowed:boolean;activationAllowed:boolean;reason:string;message:string;
  /** Most recent actual turn integrity verification failed; repair remains available. */
  runtimeIntegrityFailed?:boolean;
  downloadBytes:number;installedBytes:number;minimumFreeBytes:number;done:number;total:number;
  npmDiagnostic?:FullPiNpmDiagnostic;candidateAvailable:boolean;activeVersion?:string;previousVersion?:string;
  canDownload:boolean;canInstallOffline:boolean;canActivate:boolean;canRollback:boolean;canDeactivate:boolean;canCancel:boolean;canRemoveCandidate:boolean;
}
export interface FullPiRuntimeBridge {
 getFullPiRuntimeStatus:()=>Promise<FullPiRuntimeStatus>;
 downloadFullPiRuntime:()=>Promise<FullPiRuntimeStatus>;
 installFullPiRuntimeOffline:()=>Promise<FullPiRuntimeStatus>;
 activateFullPiRuntime:()=>Promise<FullPiRuntimeStatus>;
 rollbackFullPiRuntime:()=>Promise<FullPiRuntimeStatus>;
 useMinimalPiRuntime:()=>Promise<FullPiRuntimeStatus>;
 cancelFullPiRuntimeInstall:()=>Promise<FullPiRuntimeStatus>;
 removeFullPiRuntimeCandidate:()=>Promise<FullPiRuntimeStatus>;
}
