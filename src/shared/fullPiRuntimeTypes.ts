/** Bounded, sanitized npm process diagnostics; never raw subprocess logs or paths. */
export type FullPiNpmDiagnostic={
 stage:'cache-add'|'ci';state:'running'|'completed'|'cancelled'|'idle-timeout'|'deadline'|'spawn-failed'|'exit-failed';elapsedMs:number;progressEvents:number;batch?:number;batches?:number;exitCode?:number;signal?:'SIGTERM'|'SIGKILL'|'other';errorCode?:string;
};
/** First bounded inventory failure only. Expected path names come from the
 * app-pinned manifest; unexpected names are represented only by SHA256. Never
 * include file contents, absolute local paths, subprocess output or secrets. */
export type FullPiInventoryDiagnostic={
 code:'invalid-target'|'invalid-inventory'|'missing-required'|'root-invalid'|'link'|'unexpected-file'|'not-regular'|'count-limit'|'size-mismatch'|'byte-limit'|'hash-mismatch'|'missing-file'|'lock-mismatch'|'read-error';
 stage?:'before-self-test'|'after-self-test';pathIdentity?:string;expectedPath?:string;expectedBytes?:number;actualBytes?:number;expectedSha256?:string;actualSha256?:string;actualType?:'file'|'directory'|'link'|'other';
};
export type FullPiInstallPhase='idle'|'awaiting-approval'|'downloading-npm'|'bootstrapping-npm'|'downloading-sdk'|'offline-install'|'verifying'|'self-test'|'ready'|'activating'|'active'|'cancelling'|'cancelled'|'failed';
export interface FullPiRuntimeStatus{
  selected:'minimal'|'full-sdk'|'unknown';platform:string;arch:string;sdkVersion:string;phase:FullPiInstallPhase;busy:boolean;
  platformVerified:boolean;downloadAllowed:boolean;activationAllowed:boolean;reason:string;message:string;
  /** Most recent actual turn integrity verification failed; repair remains available. */
  runtimeIntegrityFailed?:boolean;
  downloadBytes:number;installedBytes:number;minimumFreeBytes:number;done:number;total:number;
  npmDiagnostic?:FullPiNpmDiagnostic;inventoryDiagnostic?:FullPiInventoryDiagnostic;candidateAvailable:boolean;operation?:'download'|'offline'|'activate';activeVersion?:string;previousVersion?:string;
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
