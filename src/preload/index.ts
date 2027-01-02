import type {ExternalSetupBridge} from '../shared/externalAgentOnboarding';
import type {HomeEnvironmentMessage,HomeEnvironmentResult,HomeEnvironmentProgress} from '../shared/homeEnvironmentActions';
import type {DetachedProjectView,DetachedProjectViewRequest} from '../shared/detachedProjectView';
import type { AgentSetupDiscovery } from '../shared/agentOnboarding';
import type {FullPiRuntimeBridge} from '../shared/fullPiRuntimeTypes';
import type {ComposerScopeKind,ComposerStageInput,ComposerAttachmentContext,ComposerAttachment} from '../shared/composerAttachments';
import type {WorkMemoryScope,WorkMemorySnapshot} from '../shared/workMemory';
import type {TaskActivityEvent,TaskActivityOperation} from '../shared/taskActivity';
import type {WorkbenchRequest} from '../main/magic/supervisor/permissionGate';
import type {ProfileStatus,ProfileVerificationProgress} from '../main/storage/profileActivation';
import type {BackupSelection,BackupPlanSummary,BackupProgress,BackupOperationResult,DataOverview,BackupPickerGrant,DataLocationId,RestoredHistoryEntry} from '../shared/userDataBackup';
import type {UserDataDirectoryInfo} from '../main/storage/userDataPolicy';
import type { UiPreferenceSnapshot,UiPreferenceValues } from '../shared/uiPreferences';
import type { SpecialistRequest,GroupRecord,GroupEvent } from '../main/magic/specialists/workbench';
import type { HomeSession, WorkbenchInput, WorkbenchResult, WorkbenchEvent } from '../main/magic/supervisor/workbench';
import type { AgentTask } from '../main/magic/supervisor/kernel';
import type { ProjectCreateRequest, ProjectRenameRequest, ProjectLifecycleContext, ProjectWorkspaceRef, WorkspaceArtifactIndex, ProjectCoverResult } from '../shared/projectWorkspace';
import type { ProviderDirectory, ProviderDraft, ProviderProfile, ProviderModelCatalogResult } from '../shared/providerProfiles';
import type { IosImportState } from '../shared/iosImportTypes';
import { contextBridge, ipcRenderer } from 'electron';
import type {
  ActionHistoryEntry,
  AppUpdateInfo,
  CloudAiConfig,
  EditorUiCommand,
  EditorUiState,
  ExportSettings,
  ExternalMcpActivityEvent,
  MagicProgressEvent,
  MagicRunResult,
  Project,
  ReplayRequest,
  Transcript,
} from '../shared/types';
import type {
  AgentApprovalDecision,
  AgentProviderId,
  AgentProviderStatus,
  AgentSendTurnInput,
  AgentSession,
  DirectorNativeRebindInput,
  DirectorCompactionInput,
  AgentSessionEvent,
  RecentProjectCard,
} from '../shared/agentTypes';
import type { AgentProviderMeta } from '../shared/agentRuntimes';
import type { AgentModelCatalog, AgentModelTestResult } from '../main/magic/agentConnector';
import type {
  DependencyInstallProgress,
  DependencyInstallResult,
  DependencySourceId,
  DependencySpeedResult,
  DoctorReport,
} from '../shared/dependencyTypes';
import type { DjiPluginSettings, DjiPluginStateSnapshot, DjiUsbImportTask, DjiUsbVolume, PluginSummary } from '../shared/djiTypes';
import type {
  MediaImportHealthReport,
  MediaImportLogEntry,
  MediaImportPluginSettings,
  VideoImportMedia,
  VideoImportTask,
} from '../shared/mediaImportTypes';
import type { EditorSnapshot, RecoverySnapshotInfo } from '../main/state';
import type { WhisperStatus } from '../main/engine/analyzer';
import type { ReplayCaptureResult } from '../main/engine/replayRecorder';
import type { PreviewCodeMotionResult, RenderedCodeMotionResult } from '../main/engine/codeMotion';
import type { ReferencePointerOptions, ReferenceTitleOptions } from '../shared/referenceLaunchEffects';
import type { ReferenceTutorialFullInput } from '../main/engine/referenceTutorialFull';
import type { ReferenceSound, ReferenceToolInput } from '../shared/referenceTools';
import type { ZhouReferenceOptions } from '../shared/referenceZhou';
import type { ReferenceGrid } from '../shared/referenceGrid';
import type { CodeMotionSpec } from '../shared/codeMotionTemplates';
import type { EditingTemplateRecipe } from '../shared/editingTemplates';
import type { FfmpegStatus } from '../main/engine/ffmpeg';
import type { MagicBackend } from '../main/magic/agentConnect';
import type { HighlightClipSuggestion } from '../main/plugins/highlight-clipper/service';
import type {
  RembgModel,
  RembgCutoutRequest,
  RembgCutoutResult,
  RembgProgressEvent,
  RembgRuntimeStatus,
} from '../main/plugins/rembg-matting/service';
import type {
  VoiceDubbingStatus,
  CaptionTranslationRequest,
  CaptionTranslationResult,
  VoiceoverRequest,
  VoiceoverResult,
} from '../main/plugins/voice-dubbing/service';
import type { SpeechCleanupDetectionResult } from '../main/engine/cloudSpeech';

export interface MCPStatusInfo {
  running: boolean;
  enabled: boolean;
  endpoint: string;
  bridgePath?: string;
  portFile?: string;
  stdioCommand?: string;
  stdioArgs?: string[];
  stdioEnv?: Record<string, string>;
  problem?: string;
  clients: Array<{ id: string; name: string; lastSeen: number }>;
}

export interface VectrailBridgeAPI extends FullPiRuntimeBridge, ExternalSetupBridge {
  getProfileStatus:()=>Promise<ProfileStatus>;
  activateRestoredProfile:()=>Promise<boolean>;
  rollbackDataProfile:()=>Promise<boolean>;
  cancelProfileVerification:()=>Promise<boolean>;
  onProfileVerification:(cb:(event:ProfileVerificationProgress)=>void)=>()=>void;
  getDataOverview:()=>Promise<DataOverview>;
  getDataDirectoryPolicy:()=>Promise<{root:string;directories:UserDataDirectoryInfo[];defaultUninstallPolicy:'preserve-app-data';actualUninstallVerified:boolean;cleanupRequiresIndexedReferenceCheck:true}>;
  openDataLocation:(id:DataLocationId)=>Promise<void>;
  backupPickDestination:()=>Promise<BackupPickerGrant|undefined>;
  backupPickBundle:()=>Promise<BackupPickerGrant|undefined>;
  backupPickExternal:()=>Promise<BackupPickerGrant|undefined>;
  backupPickRestored:()=>Promise<BackupPickerGrant|undefined>;
  backupPlan:(selection:BackupSelection,destinationId:string)=>Promise<BackupPlanSummary>;
  backupRun:(planId:string)=>Promise<BackupOperationResult>;
  restorePlan:(bundleId:string,destinationId:string)=>Promise<BackupPlanSummary>;
  restoreRun:(planId:string)=>Promise<BackupOperationResult>;
  backupCancelPlan:(planId:string)=>Promise<boolean>;
  backupCancel:(operationId:string)=>Promise<boolean>;
  backupOpenResult:(operationId:string)=>Promise<void>;
  backupOpenRestoredProject:(operationId:string,index:number)=>Promise<EditorSnapshot>;
  backupHistoryList:(restoredId:string)=>Promise<RestoredHistoryEntry[]>;
  backupHistoryRead:(restoredId:string,name:string)=>Promise<unknown>;
  onBackupProgress:(cb:(event:BackupProgress)=>void)=>()=>void;

  readUiPreferences:()=>UiPreferenceSnapshot;
  patchUiPreferences:(patch:UiPreferenceValues)=>Promise<UiPreferenceSnapshot>;
  flushUiPreferences:(patch:UiPreferenceValues)=>UiPreferenceSnapshot;
  getSnapshot: () => Promise<EditorSnapshot>;
  onSnapshot: (cb: (snap: EditorSnapshot) => void) => () => void;
  mutateProject: (nextProject: Project, recordHistory?: boolean) => Promise<EditorSnapshot>;
  undo: () => Promise<EditorSnapshot>;
  redo: () => Promise<EditorSnapshot>;
  undoTo: (targetIndex: number) => Promise<EditorSnapshot>;
  getReplayPair: (
    fromIndex?: number,
    toIndex?: number
  ) => Promise<{ before: Project; after: Project; entries: ActionHistoryEntry[] } | null>;
  startReplayCapture: (fps?: number) => Promise<{ ok: boolean; outputPath: string }>;
  stopReplayCapture: (importResult?: boolean) => Promise<ReplayCaptureResult>;
  notifyReplayFinished: (payload: { ok: boolean; error?: string; capture?: ReplayCaptureResult }) => Promise<void>;
  pollReplayRequest: () => Promise<ReplayRequest | null>;
  onReplayRequest: (cb: (req: ReplayRequest) => void) => () => void;
  setPlayhead: (t: number) => Promise<void>;
  setPlaying: (playing: boolean) => Promise<void>;
  reportUiState: (patch: Partial<EditorUiState>) => Promise<EditorUiState>;
  getUiState: () => Promise<EditorUiState>;
  onUiCommand: (cb: (cmd: EditorUiCommand) => void) => () => void;
  importFilesDialog: () => Promise<EditorSnapshot>;
  importFolderDialog: () => Promise<EditorSnapshot>;
  importPaths: (paths: string[]) => Promise<EditorSnapshot>;
  showInExplorer: (filePath: string) => Promise<void>;
  reloadAsset: (assetID: string) => Promise<EditorSnapshot>;
  relinkAssetDialog: (assetID: string) => Promise<EditorSnapshot>;
  relinkAsset: (assetID: string, nextPath: string) => Promise<EditorSnapshot>;
  deleteAsset: (assetID: string) => Promise<EditorSnapshot>;
  getRecoveryInfo: () => Promise<RecoverySnapshotInfo | null>;
  restoreRecovery: () => Promise<EditorSnapshot>;
  discardRecovery: () => Promise<null>;
  openProjectDialog: () => Promise<EditorSnapshot>;
  openProjectDirectory: () => Promise<EditorSnapshot>;
  openProjectPath: (filePath: string) => Promise<EditorSnapshot>;
  getProjectWorkspaceContext: () => Promise<ProjectLifecycleContext>;
  listProjectWorkspaces: () => Promise<RecentProjectCard[]>;
  resolveProjectWorkspace: (key:string) => Promise<ProjectWorkspaceRef>;
  listProjectArtifacts: (id:string) => Promise<WorkspaceArtifactIndex>;
  chooseProjectParent: () => Promise<string|null>;
  createProjectWorkspace: (request:ProjectCreateRequest) => Promise<EditorSnapshot>;
  renameProjectWorkspace: (request:ProjectRenameRequest) => Promise<ProjectWorkspaceRef>;
  openProjectWorkspace: (key:string) => Promise<EditorSnapshot>;
  revealProjectWorkspace: (key:string) => Promise<void>;
  getRecentProjects: () => Promise<string[]>;
  getRecentProjectCards: () => Promise<RecentProjectCard[]>;
  getProjectCover: (filePath:string,revision:string)=>Promise<ProjectCoverResult>;
  clearRecentProjects: () => Promise<string[]>;
  saveProjectDialog: (saveAs?: boolean) => Promise<EditorSnapshot>;
  newProject: () => Promise<EditorSnapshot>;
  pickCubeFile: () => Promise<string | undefined>;
  readTextFile: (filePath: string) => Promise<string | undefined>;
  startExport: (settings: ExportSettings) => Promise<void>;
  cancelExport: (id: string) => Promise<void>;
  exportNleProject: (format: 'fcpxml' | 'jianying', name?: string) => Promise<{ canceled: boolean; path?: string }>;
  exportCaptions: (format: 'srt' | 'ass', name?: string) => Promise<{ canceled: boolean; path?: string }>;
  findHighlights: (
    assetID: string,
    options?: { minDuration?: number; maxDuration?: number; maxClips?: number; preferCloud?:boolean }
  ) => Promise<HighlightClipSuggestion[]>;
  highlightTranscribeLocal: (assetID:string)=>Promise<Transcript>;
  highlightTranscribeCloud: (assetID:string)=>Promise<Transcript>;
  highlightCancelCloud: ()=>Promise<boolean>;
  insertHighlights: (
    assetID: string,
    segments: Array<{ start: number; end: number; title?: string }>,
    options?: { fadeSec?: number; appendToEnd?: boolean; gapSec?: number }
  ) => Promise<{ insertedClips: number; timelineStart: number; timelineEnd: number }>;
  detectSpeechCuts: (options?: {
    removeSilence?: boolean;
    removeFillers?: boolean;
    removeRetakes?: boolean;
    minGapSec?: number;
  }) => Promise<SpeechCleanupDetectionResult>;
  generateVoiceover: (req: VoiceoverRequest) => Promise<VoiceoverResult>;
  voiceDubbingStatus:()=>Promise<VoiceDubbingStatus>;
  voiceDubbingCancel:()=>Promise<boolean>;
  translateCaptions: (req: CaptionTranslationRequest) => Promise<CaptionTranslationResult>;
  rembgStatus: () => Promise<RembgRuntimeStatus>;
  rembgInstall: () => Promise<RembgRuntimeStatus>;
  rembgPrepareModel: (model:RembgModel) => Promise<RembgRuntimeStatus>;
  rembgCancel: () => Promise<boolean>;
  rembgCutout: (req: RembgCutoutRequest) => Promise<RembgCutoutResult>;
  onRembgProgress: (cb: (ev: RembgProgressEvent) => void) => () => void;
  getMcpStatus: () => Promise<MCPStatusInfo>;
  setMcpEnabled: (enabled: boolean) => Promise<MCPStatusInfo>;
  runMagic: (
    prompt: string,
    backend: MagicBackend,
    selectedClipIds: string[],
    runId?: string,
    options?: { model?: string; effort?: string }
  ) => Promise<MagicRunResult>;
  cancelMagic: (runId?: string) => Promise<boolean>;
  commitMagic: (nextProject: Project, prompt?: string, tab?: string) => Promise<EditorSnapshot>;
  onMagicProgress: (cb: (ev: MagicProgressEvent) => void) => () => void;
  onMcpActivity: (cb: (ev: ExternalMcpActivityEvent) => void) => () => void;
  getMagicAnimated: () => Promise<boolean>;
  setMagicAnimated: (enabled: boolean) => Promise<boolean>;
  agentDiscoverProvider: (provider: AgentProviderId, forceRefresh?: boolean) => Promise<AgentProviderStatus>;
  agentScanSetup: () => Promise<AgentSetupDiscovery>;
  agentDiscoverAll: (forceRefresh?: boolean) => Promise<Record<AgentProviderId, AgentProviderStatus>>;
  agentGetConnectorState: () => Promise<{ enabled: boolean; pluginId: string; providers: AgentProviderMeta[] }>;
  agentGetModelCatalog: () => Promise<AgentModelCatalog>;
  agentTestModel: (provider: AgentProviderId, model?: string, effort?: string) => Promise<AgentModelTestResult>;
  agentListSessions: (projectOnly?: boolean) => Promise<AgentSession[]>;
  agentGetSession: (sessionId: string) => Promise<AgentSession | undefined>;
  agentCreateSession: (provider: AgentProviderId, model?: string, effort?: string) => Promise<AgentSession>;
  agentRebindNativeSession: (input:DirectorNativeRebindInput)=>Promise<AgentSession>;
  agentCompactHistory:(input:DirectorCompactionInput)=>Promise<AgentSession|undefined>;
  agentDeleteSession: (sessionId: string) => Promise<boolean>;
  listMediaCapabilities:()=>Promise<import('../main/media/broker').MediaCapability[]>;
  saveMediaCapability:(draft:import('../main/media/capabilitySettings').MediaCapabilityDraft)=>Promise<import('../main/media/broker').MediaCapability[]>;
  removeMediaCapability:(id:string)=>Promise<import('../main/media/broker').MediaCapability[]>;
  getPublicSearchConfig:()=>Promise<import('../main/magic/publicSearchSettings').PublicSearchStatus>;
  savePublicSearchConfig:(input:{enabled:boolean;key?:string;clear?:boolean;temporary?:boolean})=>Promise<import('../main/magic/publicSearchSettings').PublicSearchStatus>;
  composerAttachmentContext:(kind:ComposerScopeKind,model?:string)=>Promise<ComposerAttachmentContext>;
  composerStageAttachment:(kind:ComposerScopeKind,scopeKey:string,input:ComposerStageInput)=>Promise<ComposerAttachment>;
  composerPickAttachments:(kind:ComposerScopeKind,scopeKey:string,remaining:number,remainingBytes:number)=>Promise<ComposerAttachment[]>;
  composerImportAttachment:(scopeKey:string,id:string)=>Promise<{assetId:string;name:string;status:'imported-unsaved'}>;
  composerRemoveAttachment:(kind:ComposerScopeKind,scopeKey:string,id:string)=>Promise<boolean>;
  agentSendTurn: (input: AgentSendTurnInput) => Promise<AgentSession>;
  workMemoryGet:(scope:WorkMemoryScope)=>Promise<WorkMemorySnapshot>;
  workMemoryRemember:(scope:WorkMemoryScope,expectedVersion:number,goal:string)=>Promise<WorkMemorySnapshot>;
  workMemoryPause:(scope:WorkMemoryScope,taskId:string,expectedVersion:number)=>Promise<boolean>;
  workMemoryContinue:(scope:WorkMemoryScope,taskId:string,expectedVersion:number)=>Promise<AgentSession|undefined>;
  onWorkMemoryEvent:(cb:(scope:WorkMemoryScope)=>void)=>()=>void;
  workbenchCreateSession: (modelSelection:string)=>Promise<HomeSession>;
  workbenchRebindSession:(id:string,modelSelection:string,expectedVersion:number,expectedTargetRevision:number)=>Promise<HomeSession>;
  workbenchListSessions:()=>Promise<Array<{id:string;title:string;binding:HomeSession['binding'];runtime?:HomeSession['runtime'];readOnly?:boolean}>>;
  onWorkbenchEvent:(cb:(event:WorkbenchEvent)=>void)=>()=>void;
  workbenchGetSession: (id:string)=>Promise<HomeSession|undefined>;
  workbenchGetActive:()=>Promise<WorkbenchEvent|undefined>;
  workbenchOpenSavedView:(input:DetachedProjectViewRequest)=>Promise<DetachedProjectView>;
  workbenchCloseSavedView:(homeId:string,viewId:string)=>Promise<boolean>;
  taskActivitySnapshot:(homeId:string,includeArchived?:boolean)=>Promise<{operations:TaskActivityOperation[];warning:boolean}>;
  onTaskActivityEvent:(cb:(event:TaskActivityEvent)=>void)=>()=>void;
  workbenchGetDraftPreview:(taskId:string)=>Promise<Project|undefined>;
  workbenchGetTask: (id:string)=>Promise<AgentTask|undefined>;
  workbenchQueryTaskStatus:(homeId:string)=>Promise<WorkbenchResult|undefined>;
  workbenchEnvironmentMessage:(input:HomeEnvironmentMessage)=>Promise<HomeEnvironmentResult>;
  onWorkbenchEnvironmentProgress:(cb:(event:HomeEnvironmentProgress)=>void)=>()=>void;
  workbenchSend: (input:WorkbenchRequest|WorkbenchInput)=>Promise<WorkbenchResult>;
  workbenchGetLinkedProjectSession:(homeId:string,workspaceId:string)=>Promise<AgentSession|undefined>;
  workbenchReview: (taskId:string,decision:'commit'|'commit-save'|'discard')=>Promise<AgentTask>;
  workbenchStop: (sessionId:string)=>Promise<boolean>;
  specialistStart:(input:SpecialistRequest)=>Promise<GroupRecord|undefined>;
  specialistList:(workspaceId:string)=>Promise<GroupRecord[]>;
  specialistGetActive:()=>Promise<GroupRecord|undefined>;
  specialistGetPreview:(groupId:string)=>Promise<Project|undefined>;
  specialistStop:(groupId:string)=>Promise<boolean>;
  specialistReview:(groupId:string,planId:string,revision:string,decision:'commit'|'discard')=>Promise<GroupRecord>;
  onSpecialistEvent:(callback:(event:GroupEvent)=>void)=>()=>void;

  agentCancelRun: (sessionId?: string) => Promise<boolean>;
  agentResolveApproval: (sessionId: string, requestId: string, decision: AgentApprovalDecision) => Promise<boolean>;
  agentRestorePartial: (sessionId:string)=>Promise<{ok:boolean;message:string}>;
  agentCommitDraft: (sessionId: string) => Promise<{ ok: boolean; message: string; snapshot: EditorSnapshot }>;
  agentCommitSaveDraft: (sessionId:string)=>Promise<{ok:boolean;saved:boolean;message:string;snapshot:EditorSnapshot}>;
  agentDiscardDraft: (sessionId: string) => Promise<{ ok: boolean; message: string; snapshot: EditorSnapshot }>;
  onAgentEvent: (cb: (ev: AgentSessionEvent) => void) => () => void;
  autoEdit: () => Promise<void>;
  transcribeAsset: (assetID: string, language?: string) => Promise<Transcript>;
  getWhisperStatus: () => Promise<WhisperStatus>;
  downloadWhisperModel: (size?: 'tiny' | 'base') => Promise<string>;
  getFfmpegStatus: () => Promise<FfmpegStatus>;
  installFfmpeg: () => Promise<{ ok: boolean; message: string; status: FfmpegStatus }>;
  depsDoctor: () => Promise<DoctorReport>;
  depsProbeSpeed: () => Promise<DependencySpeedResult[]>;
  depsInstall: (sourceId: DependencySourceId) => Promise<DependencyInstallResult>;
  depsCancel: () => Promise<boolean>;
  depsUseSystem: () => Promise<DoctorReport>;
  depsImportOffline: (localPath?: string) => Promise<DependencyInstallResult | null>;
  depsImportOfflineDir: () => Promise<DependencyInstallResult | null>;
  onDepsProgress: (cb: (ev: DependencyInstallProgress) => void) => () => void;
  getShortcuts: () => Promise<Record<string, string>>;
  saveShortcuts: (map: Record<string, string>) => Promise<Record<string, string>>;
  listProviders: () => Promise<ProviderDirectory>;
  unlockProvider: (id:string) => Promise<ProviderDirectory>;
  listProviderModels: (draft:ProviderDraft,requestId:string) => Promise<ProviderModelCatalogResult>;
  cancelProviderModels: (requestId:string) => Promise<boolean>;
  saveProvider: (draft: ProviderDraft) => Promise<ProviderProfile>;
  deleteProvider: (id: string) => Promise<ProviderDirectory>;
  selectProvider: (id: string, model: string) => Promise<ProviderDirectory>;
  testProvider: (id: string, model: string) => Promise<{ ok: boolean; message: string }>;
  getCloudAiConfig: () => Promise<CloudAiConfig>;
  saveCloudAiConfig: (cfg: Partial<CloudAiConfig>) => Promise<CloudAiConfig>;
  testCloudAiConnection: (cfg: CloudAiConfig) => Promise<{ ok: boolean; message: string }>;
  getAutoSave: () => Promise<boolean>;
  setAutoSave: (enabled: boolean) => Promise<boolean>;
  checkForUpdates: () => Promise<AppUpdateInfo>;
  openExternalUrl: (url: string) => Promise<void>;
  listPlugins: () => Promise<PluginSummary[]>;
  setPluginEnabled: (pluginId: string, enabled: boolean) => Promise<PluginSummary[]>;
  openIosImport:()=>Promise<IosImportState>;
  closeIosImport:()=>Promise<IosImportState>;
  getIosImportState:()=>Promise<IosImportState>;
  onIosImportState:(cb:(state:IosImportState)=>void)=>()=>void;
  scanIosUsb:()=>Promise<IosImportState>;
  listIosMedia:(deviceId:string)=>Promise<IosImportState>;
  copyIosUsb:(deviceId:string,ids:string[])=>Promise<IosImportState>;
  cancelIosUsb:()=>Promise<IosImportState>;
  startIosWifi:(host:string)=>Promise<IosImportState>;
  approveIosWifi:(sessionId:string)=>Promise<IosImportState>;
  rejectIosWifi:(sessionId:string)=>Promise<IosImportState>;
  stopIosWifi:()=>Promise<IosImportState>;
  importIosFiles:(ids:string[])=>Promise<IosImportState>;
  startIosNekodrop: (inboxDir?: string) => Promise<IosImportState>;
  scanIosNekodrop: () => Promise<IosImportState>;
  stopIosNekodrop: () => Promise<IosImportState>;
  pickIosNekodropDir: () => Promise<IosImportState>;
  getDjiState: () => Promise<DjiPluginStateSnapshot>;
  onDjiState: (cb: (snap: DjiPluginStateSnapshot) => void) => () => void;
  refreshDjiEnv: () => Promise<DjiPluginStateSnapshot>;
  installDjiBleak: () => Promise<DjiPluginStateSnapshot>;
  scanDjiCameras: (includeSimulated?: boolean) => Promise<DjiPluginStateSnapshot>;
  connectDjiCamera: (cameraId: string) => Promise<DjiPluginStateSnapshot>;
  connectDjiDirectWifi: (port?: number, cameraIp?: string) => Promise<DjiPluginStateSnapshot>;
  refreshDjiMedia: () => Promise<DjiPluginStateSnapshot>;
  disconnectDjiCamera: () => Promise<DjiPluginStateSnapshot>;
  enqueueDjiDownloads: (mediaIds: string[]) => Promise<DjiPluginStateSnapshot>;
  cancelDjiDownload: (taskId: string) => Promise<DjiPluginStateSnapshot>;
  retryDjiDownload: (taskId: string) => Promise<DjiPluginStateSnapshot>;
  clearDjiDownloads: () => Promise<DjiPluginStateSnapshot>;
  updateDjiSettings: (patch: Partial<DjiPluginSettings>) => Promise<DjiPluginStateSnapshot>;
  pickDjiDownloadDir: () => Promise<DjiPluginStateSnapshot>;
  listDjiUsbVolumes: () => Promise<DjiUsbVolume[]>;
  importDjiUsbFiles: (fileIds: string[]) => Promise<DjiUsbImportTask[]>;
  cancelDjiUsbImport: (taskId: string) => Promise<void>;
  clearDjiUsbImports: () => Promise<void>;
  mediaImportHealth: () => Promise<MediaImportHealthReport>;
  mediaImportResolve: (input: string) => Promise<VideoImportMedia>;
  mediaImportResolved: (media: VideoImportMedia, formatId: string) => Promise<VideoImportTask[]>;
  mediaImportLinks: (input: string, formatId?: string) => Promise<VideoImportTask[]>;
  getMediaImportTasks: () => Promise<VideoImportTask[]>;
  onMediaImportTasks: (cb: (tasks: VideoImportTask[]) => void) => () => void;
  cancelMediaImportTask: (taskId: string) => Promise<VideoImportTask[]>;
  retryMediaImportTask: (taskId: string) => Promise<VideoImportTask[]>;
  clearMediaImportTasks: () => Promise<VideoImportTask[]>;
  getMediaImportSettings: () => Promise<MediaImportPluginSettings>;
  saveMediaImportSettings: (patch: Partial<MediaImportPluginSettings>) => Promise<MediaImportPluginSettings>;
  pickMediaImportCookies: () => Promise<MediaImportPluginSettings>;
  pickMediaImportDir: () => Promise<MediaImportPluginSettings>;
  getMediaImportLogs: () => Promise<MediaImportLogEntry[]>;
  clearMediaImportLogs: () => Promise<MediaImportLogEntry[]>;
  onMediaImportLogs: (cb: (logs: MediaImportLogEntry[]) => void) => () => void;
  installMediaImportDtk: () => Promise<MediaImportHealthReport>;
  updateMediaImportYtDlp: () => Promise<MediaImportHealthReport>;
  listUserTemplates: () => Promise<EditingTemplateRecipe[]>;
  saveUserTemplate: (tpl: Partial<EditingTemplateRecipe>) => Promise<EditingTemplateRecipe[]>;
  deleteUserTemplate: (id: string) => Promise<EditingTemplateRecipe[]>;
  exportUserTemplatesDialog: () => Promise<{ canceled: boolean; filePath?: string }>;
  importUserTemplatesDialog: () => Promise<{ canceled: boolean; importedCount: number; templates: EditingTemplateRecipe[] }>;
  applyReferenceTutorialFull: (options: ReferenceTutorialFullInput) => Promise<{ snapshot: EditorSnapshot; clipId: string }>;
  applyReferenceTool: (options: ReferenceToolInput) => Promise<{ snapshot: EditorSnapshot; clipId: string }>;
  previewReferenceSound: (sound: ReferenceSound) => Promise<string>;
  applyZhouReference: (options: ZhouReferenceOptions) => Promise<{ snapshot: EditorSnapshot; clipId: string }>;
  previewZhouBackdrop: (options: ZhouReferenceOptions) => Promise<string>;
  applyReferencePointer: (options: ReferencePointerOptions) => Promise<{ snapshot: EditorSnapshot; clipId: string }>;
  applyReferenceTitle: (options: ReferenceTitleOptions) => Promise<{ snapshot: EditorSnapshot; clipId: string }>;
  previewReferenceGrid: (grid: ReferenceGrid, time?: number) => Promise<string>;
  placeReferenceGrid: (grid: ReferenceGrid, duration: number, name: string, updateClipId?: string) => Promise<{ snapshot: EditorSnapshot; clipId: string }>;
  previewOpenDesignMotion: (settings: import("../shared/openDesignPresets").OpenDesignClipSettings) => Promise<PreviewCodeMotionResult>;
  openDesignPreviewDocument: (settings: import("../shared/openDesignPresets").OpenDesignClipSettings) => Promise<{html:string;width:number;height:number;duration:number}>;
  applyEditingResource: (args: Record<string, unknown>, zh:boolean) => Promise<{snapshot:EditorSnapshot;clipId?:string}>;
  renderOpenDesignMotion: (settings: import("../shared/openDesignPresets").OpenDesignClipSettings, options?: { start?: number; replaceClipId?: string }) => Promise<{snapshot: EditorSnapshot; clipId: string}>;
  previewCodeMotion: (spec: CodeMotionSpec) => Promise<PreviewCodeMotionResult>;
  renderCodeMotion: (
    spec: CodeMotionSpec,
    options?: { start?: number; trackIndex?: number }
  ) => Promise<{ snapshot: EditorSnapshot; rendered: RenderedCodeMotionResult; assetId: string; clipId: string }>;
  minimizeWindow: () => void;
  maximizeWindow: () => void;
  closeWindow: () => void;
}

const api: VectrailBridgeAPI = {
  externalSetupStatus:()=>ipcRenderer.invoke('vectrail:external-setup-status'),
  externalSetupScan:()=>ipcRenderer.invoke('vectrail:external-setup-scan'),
  externalSetupSelect:(id,revision)=>ipcRenderer.invoke('vectrail:external-setup-select',id,revision),
  externalSetupInstall:(runtime,revision,source)=>ipcRenderer.invoke('vectrail:external-setup-install',runtime,revision,source),
  externalSetupOpenOfficial:runtime=>ipcRenderer.invoke('vectrail:external-setup-open-official',runtime),
  externalSetupLogin:(id,revision)=>ipcRenderer.invoke('vectrail:external-setup-login',id,revision),
  externalSetupChooseModel:(id,model,revision)=>ipcRenderer.invoke('vectrail:external-setup-choose-model',id,model,revision),
  externalSetupVerify:(id,revision)=>ipcRenderer.invoke('vectrail:external-setup-verify',id,revision),
  externalSetupCancel:id=>ipcRenderer.invoke('vectrail:external-setup-cancel',id),
  externalSetupContinue:(id,revision)=>ipcRenderer.invoke('vectrail:external-setup-continue',id,revision),
  getProfileStatus:()=>ipcRenderer.invoke('vectrail:profile-status'),
  activateRestoredProfile:()=>ipcRenderer.invoke('vectrail:profile-activate'),
  rollbackDataProfile:()=>ipcRenderer.invoke('vectrail:profile-rollback'),
  cancelProfileVerification:()=>ipcRenderer.invoke('vectrail:profile-cancel-verification'),
  onProfileVerification:cb=>{const listener=(_e:Electron.IpcRendererEvent,progress:ProfileVerificationProgress)=>cb(progress);ipcRenderer.on('vectrail:profile-verification-progress',listener);return()=>ipcRenderer.removeListener('vectrail:profile-verification-progress',listener);},
  getDataOverview:()=>ipcRenderer.invoke('vectrail:data-overview'),
  getDataDirectoryPolicy:()=>ipcRenderer.invoke('vectrail:data-policy'),
  openDataLocation:id=>ipcRenderer.invoke('vectrail:data-open-location',id),
  backupPickDestination:()=>ipcRenderer.invoke('vectrail:backup-pick-destination'),
  backupPickBundle:()=>ipcRenderer.invoke('vectrail:backup-pick-bundle'),
  backupPickExternal:()=>ipcRenderer.invoke('vectrail:backup-pick-external'),
  backupPickRestored:()=>ipcRenderer.invoke('vectrail:backup-pick-restored'),
  backupPlan:(selection,id)=>ipcRenderer.invoke('vectrail:backup-plan',selection,id),
  backupRun:id=>ipcRenderer.invoke('vectrail:backup-run',id),
  restorePlan:(bundle,destination)=>ipcRenderer.invoke('vectrail:restore-plan',bundle,destination),
  restoreRun:id=>ipcRenderer.invoke('vectrail:restore-run',id),
  backupCancelPlan:id=>ipcRenderer.invoke('vectrail:backup-cancel-plan',id),
  backupCancel:id=>ipcRenderer.invoke('vectrail:backup-cancel',id),
  backupOpenResult:id=>ipcRenderer.invoke('vectrail:backup-open-result',id),
  backupOpenRestoredProject:(id,index)=>ipcRenderer.invoke('vectrail:backup-open-restored-project',id,index),
  backupHistoryList:id=>ipcRenderer.invoke('vectrail:backup-history-list',id),
  backupHistoryRead:(id,name)=>ipcRenderer.invoke('vectrail:backup-history-read',id,name),
  onBackupProgress:cb=>{const listener=(_e:Electron.IpcRendererEvent,progress:BackupProgress)=>cb(progress);ipcRenderer.on('vectrail:backup-progress',listener);return()=>ipcRenderer.removeListener('vectrail:backup-progress',listener);},
  readUiPreferences:()=>ipcRenderer.sendSync('vectrail:ui-preferences-read'),
  patchUiPreferences:patch=>ipcRenderer.invoke('vectrail:ui-preferences-patch',patch),
  flushUiPreferences:patch=>ipcRenderer.sendSync('vectrail:ui-preferences-flush',patch),
  getSnapshot: () => ipcRenderer.invoke('vectrail:get-snapshot'),
  onSnapshot: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, snap: EditorSnapshot) => cb(snap);
    ipcRenderer.on('vectrail:snapshot', listener);
    return () => ipcRenderer.removeListener('vectrail:snapshot', listener);
  },
  mutateProject: (nextProject, recordHistory = true) =>
    ipcRenderer.invoke('vectrail:mutate-project', nextProject, recordHistory),
  undo: () => ipcRenderer.invoke('vectrail:undo'),
  redo: () => ipcRenderer.invoke('vectrail:redo'),
  undoTo: (targetIndex) => ipcRenderer.invoke('vectrail:undo-to', targetIndex),
  getReplayPair: (fromIndex = 0, toIndex) => ipcRenderer.invoke('vectrail:get-replay-pair', fromIndex, toIndex),
  startReplayCapture: (fps = 30) => ipcRenderer.invoke('vectrail:start-replay-capture', fps),
  stopReplayCapture: (importResult = false) => ipcRenderer.invoke('vectrail:stop-replay-capture', importResult),
  notifyReplayFinished: (payload) => ipcRenderer.invoke('vectrail:replay-finished', payload),
  pollReplayRequest: () => ipcRenderer.invoke('vectrail:poll-replay'),
  onReplayRequest: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, req: ReplayRequest) => cb(req);
    ipcRenderer.on('vectrail:replay-request', listener);
    return () => ipcRenderer.removeListener('vectrail:replay-request', listener);
  },
  setPlayhead: (t) => ipcRenderer.invoke('vectrail:set-playhead', t),
  setPlaying: (playing) => ipcRenderer.invoke('vectrail:set-playing', playing),
  reportUiState: (patch) => ipcRenderer.invoke('vectrail:report-ui-state', patch),
  getUiState: () => ipcRenderer.invoke('vectrail:get-ui-state'),
  onUiCommand: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, cmd: EditorUiCommand) => cb(cmd);
    ipcRenderer.on('vectrail:ui-command', listener);
    return () => ipcRenderer.removeListener('vectrail:ui-command', listener);
  },
  importFilesDialog: () => ipcRenderer.invoke('vectrail:import-dialog'),
  importFolderDialog: () => ipcRenderer.invoke('vectrail:import-folder-dialog'),
  importPaths: (paths) => ipcRenderer.invoke('vectrail:import-paths', paths),
  showInExplorer: (filePath) => ipcRenderer.invoke('vectrail:show-in-explorer', filePath),
  reloadAsset: (assetID) => ipcRenderer.invoke('vectrail:reload-asset', assetID),
  relinkAssetDialog: (assetID) => ipcRenderer.invoke('vectrail:relink-asset-dialog', assetID),
  relinkAsset: (assetID, nextPath) => ipcRenderer.invoke('vectrail:relink-asset', assetID, nextPath),
  deleteAsset: (assetID) => ipcRenderer.invoke('vectrail:delete-asset', assetID),
  getRecoveryInfo: () => ipcRenderer.invoke('vectrail:get-recovery-info'),
  restoreRecovery: () => ipcRenderer.invoke('vectrail:restore-recovery'),
  discardRecovery: () => ipcRenderer.invoke('vectrail:discard-recovery'),
  openProjectDialog: () => ipcRenderer.invoke('vectrail:open-dialog'),
  openProjectDirectory: () => ipcRenderer.invoke('vectrail:open-project-directory'),
  openProjectPath: (filePath) => ipcRenderer.invoke('vectrail:open-path', filePath),
  getProjectWorkspaceContext: () => ipcRenderer.invoke('vectrail:project-workspace-context'),
  listProjectWorkspaces: () => ipcRenderer.invoke('vectrail:project-workspace-list'),
  resolveProjectWorkspace: key => ipcRenderer.invoke('vectrail:project-workspace-resolve',key),
  listProjectArtifacts: id => ipcRenderer.invoke('vectrail:project-workspace-artifacts',id),
  chooseProjectParent: () => ipcRenderer.invoke('vectrail:project-workspace-parent'),
  createProjectWorkspace: request => ipcRenderer.invoke('vectrail:project-workspace-create',request),
  renameProjectWorkspace: request => ipcRenderer.invoke('vectrail:project-workspace-rename',request),
  openProjectWorkspace: key => ipcRenderer.invoke('vectrail:project-workspace-open',key),
  revealProjectWorkspace: key => ipcRenderer.invoke('vectrail:project-workspace-reveal',key),
  getRecentProjects: () => ipcRenderer.invoke('vectrail:get-recents'),
  getRecentProjectCards: () => ipcRenderer.invoke('vectrail:get-recent-cards'),
  getProjectCover:(filePath,revision)=>ipcRenderer.invoke('vectrail:project-cover',filePath,revision),
  clearRecentProjects: () => ipcRenderer.invoke('vectrail:clear-recents'),
  saveProjectDialog: (saveAs = false) => ipcRenderer.invoke('vectrail:save-dialog', saveAs),
  newProject: () => ipcRenderer.invoke('vectrail:new-project'),
  pickCubeFile: () => ipcRenderer.invoke('vectrail:pick-cube'),
  readTextFile: (filePath) => ipcRenderer.invoke('vectrail:read-text', filePath),
  startExport: (settings) => ipcRenderer.invoke('vectrail:start-export', settings),
  cancelExport: (id) => ipcRenderer.invoke('vectrail:cancel-export', id),
  exportNleProject: (format, name) => ipcRenderer.invoke('vectrail:export-nle', format, name),
  exportCaptions: (format, name) => ipcRenderer.invoke('vectrail:export-captions', format, name),
  findHighlights: (assetID, options) => ipcRenderer.invoke('vectrail:find-highlights', assetID, options),
  highlightTranscribeLocal:assetID=>ipcRenderer.invoke('vectrail:highlight-transcribe-local',assetID),
  highlightTranscribeCloud:assetID=>ipcRenderer.invoke('vectrail:highlight-transcribe-cloud',assetID),
  highlightCancelCloud:()=>ipcRenderer.invoke('vectrail:highlight-cancel-cloud'),
  insertHighlights: (assetID, segments, options) =>
    ipcRenderer.invoke('vectrail:insert-highlights', assetID, segments, options),
  detectSpeechCuts: (options) => ipcRenderer.invoke('vectrail:detect-speech-cuts', options),
  generateVoiceover: (req) => ipcRenderer.invoke('vectrail:generate-voiceover', req),
  voiceDubbingStatus:()=>ipcRenderer.invoke('vectrail:voice-dubbing-status'),
  voiceDubbingCancel:()=>ipcRenderer.invoke('vectrail:voice-dubbing-cancel'),
  translateCaptions: (req) => ipcRenderer.invoke('vectrail:translate-captions', req),
  rembgStatus: () => ipcRenderer.invoke('vectrail:rembg-status'),
  rembgInstall: () => ipcRenderer.invoke('vectrail:rembg-install'),
  rembgPrepareModel: model => ipcRenderer.invoke('vectrail:rembg-prepare-model',model),
  rembgCancel: () => ipcRenderer.invoke('vectrail:rembg-cancel'),
  rembgCutout: (req) => ipcRenderer.invoke('vectrail:rembg-cutout', req),
  onRembgProgress: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, ev: RembgProgressEvent) => cb(ev);
    ipcRenderer.on('vectrail:rembg-progress', listener);
    return () => ipcRenderer.removeListener('vectrail:rembg-progress', listener);
  },
  getMcpStatus: () => ipcRenderer.invoke('vectrail:mcp-status'),
  setMcpEnabled: (enabled) => ipcRenderer.invoke('vectrail:mcp-enabled', enabled),
  runMagic: (prompt, backend, selectedClipIds, runId, options) =>
    ipcRenderer.invoke('vectrail:run-magic', prompt, backend, selectedClipIds, runId, options),
  cancelMagic: (runId) => ipcRenderer.invoke('vectrail:cancel-magic', runId),
  commitMagic: (nextProject, prompt, tab) => ipcRenderer.invoke('vectrail:commit-magic', nextProject, prompt, tab),
  onMagicProgress: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, ev: MagicProgressEvent) => cb(ev);
    ipcRenderer.on('vectrail:magic-progress', listener);
    return () => ipcRenderer.removeListener('vectrail:magic-progress', listener);
  },
  onMcpActivity: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, ev: ExternalMcpActivityEvent) => cb(ev);
    ipcRenderer.on('vectrail:mcp-activity', listener);
    return () => ipcRenderer.removeListener('vectrail:mcp-activity', listener);
  },
  getMagicAnimated: () => ipcRenderer.invoke('vectrail:get-magic-animated'),
  setMagicAnimated: (enabled) => ipcRenderer.invoke('vectrail:set-magic-animated', enabled),
  agentDiscoverProvider: (provider, forceRefresh = false) =>
    ipcRenderer.invoke('vectrail:agent-discover-provider', provider, forceRefresh),
  agentScanSetup: () => ipcRenderer.invoke('vectrail:agent-setup-scan'),
  agentDiscoverAll: (forceRefresh = false) =>
    ipcRenderer.invoke('vectrail:agent-discover-all', forceRefresh),
  agentGetConnectorState: () => ipcRenderer.invoke('vectrail:agent-get-connector-state'),
  agentGetModelCatalog: () => ipcRenderer.invoke('vectrail:agent-get-model-catalog'),
  agentTestModel: (provider, model, effort) => ipcRenderer.invoke('vectrail:agent-test-model', provider, model, effort),
  agentListSessions: (projectOnly = false) =>
    ipcRenderer.invoke('vectrail:agent-list-sessions', projectOnly),
  agentGetSession: (sessionId) =>
    ipcRenderer.invoke('vectrail:agent-get-session', sessionId),
  agentCreateSession: (provider, model, effort) =>
    ipcRenderer.invoke('vectrail:agent-create-session', provider, model, effort),
  agentRebindNativeSession:input=>ipcRenderer.invoke('vectrail:agent-rebind-native-session',input),
  agentCompactHistory:input=>ipcRenderer.invoke('vectrail:agent-compact-history',input),
  agentDeleteSession: (sessionId) =>
    ipcRenderer.invoke('vectrail:agent-delete-session', sessionId),
  listMediaCapabilities:()=>ipcRenderer.invoke('vectrail:media-capability-list'),
  saveMediaCapability:draft=>ipcRenderer.invoke('vectrail:media-capability-save',draft),
  removeMediaCapability:id=>ipcRenderer.invoke('vectrail:media-capability-remove',id),
  getFullPiRuntimeStatus:()=>ipcRenderer.invoke('vectrail:full-pi-runtime-status'),
  downloadFullPiRuntime:()=>ipcRenderer.invoke('vectrail:full-pi-runtime-download'),
  installFullPiRuntimeOffline:()=>ipcRenderer.invoke('vectrail:full-pi-runtime-offline'),
  activateFullPiRuntime:()=>ipcRenderer.invoke('vectrail:full-pi-runtime-activate'),
  rollbackFullPiRuntime:()=>ipcRenderer.invoke('vectrail:full-pi-runtime-rollback'),
  useMinimalPiRuntime:()=>ipcRenderer.invoke('vectrail:full-pi-runtime-minimal'),
  cancelFullPiRuntimeInstall:()=>ipcRenderer.invoke('vectrail:full-pi-runtime-cancel'),
  removeFullPiRuntimeCandidate:()=>ipcRenderer.invoke('vectrail:full-pi-runtime-remove-candidate'),
  getPublicSearchConfig:()=>ipcRenderer.invoke('vectrail:public-search-config'),
  savePublicSearchConfig:input=>ipcRenderer.invoke('vectrail:save-public-search-config',input),
  composerAttachmentContext:(kind,model)=>ipcRenderer.invoke('vectrail:composer-attachment-context',kind,model),
  composerStageAttachment:(kind,scopeKey,input)=>ipcRenderer.invoke('vectrail:composer-stage-attachment',kind,scopeKey,input),
  composerPickAttachments:(kind,scopeKey,remaining,remainingBytes)=>ipcRenderer.invoke('vectrail:composer-pick-attachments',kind,scopeKey,remaining,remainingBytes),
  composerImportAttachment:(scopeKey,id)=>ipcRenderer.invoke('vectrail:composer-import-attachment',scopeKey,id),
  composerRemoveAttachment:(kind,scopeKey,id)=>ipcRenderer.invoke('vectrail:composer-remove-attachment',kind,scopeKey,id),
  agentSendTurn: (input) =>
    ipcRenderer.invoke('vectrail:agent-send-turn', input),
  workMemoryGet:scope=>ipcRenderer.invoke('vectrail:workbench-memory-get',scope),
  workMemoryRemember:(scope,version,goal)=>ipcRenderer.invoke('vectrail:workbench-memory-remember',scope,version,goal),
  workMemoryPause:(scope,id,version)=>ipcRenderer.invoke('vectrail:workbench-memory-pause',scope,id,version),
  workMemoryContinue:(scope,id,version)=>ipcRenderer.invoke('vectrail:workbench-memory-continue',scope,id,version),
  onWorkMemoryEvent:cb=>{const listener=(_e:Electron.IpcRendererEvent,scope:WorkMemoryScope)=>cb(scope);ipcRenderer.on('vectrail:work-memory-event',listener);return()=>ipcRenderer.removeListener('vectrail:work-memory-event',listener);},
  workbenchCreateSession:model=>ipcRenderer.invoke('vectrail:workbench-create-session',model),
  workbenchRebindSession:(id,model,version,revision)=>ipcRenderer.invoke('vectrail:workbench-rebind-session',id,model,version,revision),
  workbenchListSessions:()=>ipcRenderer.invoke('vectrail:workbench-list-sessions'),
  onWorkbenchEvent:cb=>{const listener=(_e:Electron.IpcRendererEvent,event:WorkbenchEvent)=>cb(event);ipcRenderer.on('vectrail:workbench-event',listener);return()=>ipcRenderer.removeListener('vectrail:workbench-event',listener);},
  workbenchGetSession:id=>ipcRenderer.invoke('vectrail:workbench-get-session',id),
  workbenchGetActive:()=>ipcRenderer.invoke('vectrail:workbench-get-active'),
  workbenchOpenSavedView:input=>ipcRenderer.invoke('vectrail:workbench-open-saved-view',input),
  workbenchCloseSavedView:(homeId,viewId)=>ipcRenderer.invoke('vectrail:workbench-close-saved-view',homeId,viewId),
  taskActivitySnapshot:(homeId,includeArchived=false)=>ipcRenderer.invoke('vectrail:workbench-task-activity-snapshot',homeId,includeArchived),
  onTaskActivityEvent:cb=>{const listener=(_e:Electron.IpcRendererEvent,event:TaskActivityEvent)=>cb(event);ipcRenderer.on('vectrail:task-activity-event',listener);return()=>ipcRenderer.removeListener('vectrail:task-activity-event',listener);},
  workbenchGetDraftPreview:taskId=>ipcRenderer.invoke('vectrail:workbench-get-draft-preview',taskId),
  workbenchGetTask:id=>ipcRenderer.invoke('vectrail:workbench-get-task',id),
  workbenchQueryTaskStatus:id=>ipcRenderer.invoke('vectrail:workbench-query-task-status',id),
  workbenchEnvironmentMessage:input=>ipcRenderer.invoke('vectrail:workbench-environment-message',input),
  onWorkbenchEnvironmentProgress:cb=>{const listener=(_e:Electron.IpcRendererEvent,event:HomeEnvironmentProgress)=>cb(event);ipcRenderer.on('vectrail:workbench-environment-progress',listener);return()=>ipcRenderer.removeListener('vectrail:workbench-environment-progress',listener);},
  workbenchSend:input=>ipcRenderer.invoke('vectrail:workbench-send',input),
  workbenchGetLinkedProjectSession:(homeId,workspaceId)=>ipcRenderer.invoke('vectrail:workbench-get-linked-project-session',homeId,workspaceId),
  workbenchReview:(id,decision)=>ipcRenderer.invoke('vectrail:workbench-review',id,decision),
  workbenchStop:id=>ipcRenderer.invoke('vectrail:workbench-stop',id),
  specialistStart:input=>ipcRenderer.invoke('vectrail:specialist-start',input),
  specialistList:id=>ipcRenderer.invoke('vectrail:specialist-list',id),
  specialistGetActive:()=>ipcRenderer.invoke('vectrail:specialist-get-active'),
  specialistGetPreview:id=>ipcRenderer.invoke('vectrail:specialist-get-preview',id),
  specialistStop:id=>ipcRenderer.invoke('vectrail:specialist-stop',id),
  specialistReview:(id,planId,revision,decision)=>ipcRenderer.invoke('vectrail:specialist-review',id,planId,revision,decision),
  onSpecialistEvent:cb=>{const listener=(_e:Electron.IpcRendererEvent,event:GroupEvent)=>cb(event);ipcRenderer.on('vectrail:specialist-event',listener);return()=>ipcRenderer.removeListener('vectrail:specialist-event',listener);},

  agentCancelRun: (sessionId) =>
    ipcRenderer.invoke('vectrail:agent-cancel-run', sessionId),
  agentResolveApproval: (sessionId, requestId, decision) =>
    ipcRenderer.invoke('vectrail:agent-resolve-approval', sessionId, requestId, decision),
  agentRestorePartial:sessionId=>ipcRenderer.invoke('vectrail:agent-restore-partial',sessionId),
  agentCommitSaveDraft:(sessionId)=>ipcRenderer.invoke('vectrail:agent-commit-save-draft',sessionId),
  agentCommitDraft: (sessionId) =>
    ipcRenderer.invoke('vectrail:agent-commit-draft', sessionId),
  agentDiscardDraft: (sessionId) =>
    ipcRenderer.invoke('vectrail:agent-discard-draft', sessionId),
  onAgentEvent: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, ev: AgentSessionEvent) => cb(ev);
    ipcRenderer.on('vectrail:agent-event', listener);
    return () => ipcRenderer.removeListener('vectrail:agent-event', listener);
  },
  autoEdit: () => ipcRenderer.invoke('vectrail:auto-edit'),
  transcribeAsset: (assetID, language) => ipcRenderer.invoke('vectrail:transcribe-asset', assetID, language),
  getWhisperStatus: () => ipcRenderer.invoke('vectrail:whisper-status'),
  downloadWhisperModel: (size) => ipcRenderer.invoke('vectrail:download-whisper', size),
  getFfmpegStatus: () => ipcRenderer.invoke('vectrail:ffmpeg-status'),
  installFfmpeg: () => ipcRenderer.invoke('vectrail:install-ffmpeg'),
  depsDoctor: () => ipcRenderer.invoke('vectrail:deps-doctor'),
  depsProbeSpeed: () => ipcRenderer.invoke('vectrail:deps-probe-speed'),
  depsInstall: (sourceId) => ipcRenderer.invoke('vectrail:deps-install', sourceId),
  depsCancel: () => ipcRenderer.invoke('vectrail:deps-cancel'),
  depsUseSystem: () => ipcRenderer.invoke('vectrail:deps-use-system'),
  depsImportOffline: (localPath) => ipcRenderer.invoke('vectrail:deps-import-offline', localPath),
  depsImportOfflineDir: () => ipcRenderer.invoke('vectrail:deps-import-offline-dir'),
  onDepsProgress: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, ev: DependencyInstallProgress) => cb(ev);
    ipcRenderer.on('vectrail:deps-progress', listener);
    return () => ipcRenderer.removeListener('vectrail:deps-progress', listener);
  },
  getShortcuts: () => ipcRenderer.invoke('vectrail:get-shortcuts'),
  saveShortcuts: (map) => ipcRenderer.invoke('vectrail:save-shortcuts', map),
  listProviders: () => ipcRenderer.invoke('vectrail:provider-list'),
  unlockProvider: id => ipcRenderer.invoke('vectrail:provider-unlock',id),
  listProviderModels:(draft,requestId)=>ipcRenderer.invoke('vectrail:provider-models',draft,requestId),
  cancelProviderModels:requestId=>ipcRenderer.invoke('vectrail:provider-models-cancel',requestId),
  saveProvider: draft => ipcRenderer.invoke('vectrail:provider-save', draft),
  deleteProvider: id => ipcRenderer.invoke('vectrail:provider-delete', id),
  selectProvider: (id, model) => ipcRenderer.invoke('vectrail:provider-select', id, model),
  testProvider: (id, model) => ipcRenderer.invoke('vectrail:provider-test', id, model),
  getCloudAiConfig: () => ipcRenderer.invoke('vectrail:get-cloud-ai'),
  saveCloudAiConfig: (cfg) => ipcRenderer.invoke('vectrail:save-cloud-ai', cfg),
  testCloudAiConnection: (cfg) => ipcRenderer.invoke('vectrail:test-cloud-ai', cfg),
  getAutoSave: () => ipcRenderer.invoke('vectrail:get-auto-save'),
  setAutoSave: (enabled) => ipcRenderer.invoke('vectrail:set-auto-save', enabled),
  checkForUpdates: () => ipcRenderer.invoke('vectrail:check-updates'),
  openExternalUrl: (url) => ipcRenderer.invoke('vectrail:open-external', url),
  listPlugins: () => ipcRenderer.invoke('vectrail:list-plugins'),
  setPluginEnabled: (pluginId, enabled) => ipcRenderer.invoke('vectrail:set-plugin-enabled', pluginId, enabled),
  openIosImport:()=>ipcRenderer.invoke('vectrail:ios-open'),
  closeIosImport:()=>ipcRenderer.invoke('vectrail:ios-close'),
  getIosImportState:()=>ipcRenderer.invoke('vectrail:ios-state'),
  onIosImportState:(cb)=>{const listener=(_e:Electron.IpcRendererEvent,state:IosImportState)=>cb(state);ipcRenderer.on('vectrail:ios-import-state',listener);return ()=>ipcRenderer.removeListener('vectrail:ios-import-state',listener);},
  scanIosUsb:()=>ipcRenderer.invoke('vectrail:ios-scan-usb'),
  listIosMedia:(deviceId)=>ipcRenderer.invoke('vectrail:ios-list-media',deviceId),
  copyIosUsb:(deviceId,ids)=>ipcRenderer.invoke('vectrail:ios-copy',deviceId,ids),
  cancelIosUsb:()=>ipcRenderer.invoke('vectrail:ios-cancel-usb'),
  startIosWifi:(host)=>ipcRenderer.invoke('vectrail:ios-start-wifi',host),
  approveIosWifi:(sessionId)=>ipcRenderer.invoke('vectrail:ios-approve',sessionId),
  rejectIosWifi:(sessionId)=>ipcRenderer.invoke('vectrail:ios-reject',sessionId),
  stopIosWifi:()=>ipcRenderer.invoke('vectrail:ios-stop-wifi'),
  importIosFiles:(ids)=>ipcRenderer.invoke('vectrail:ios-import',ids),
  startIosNekodrop: (inboxDir) => ipcRenderer.invoke('vectrail:ios-start-nekodrop', inboxDir),
  scanIosNekodrop: () => ipcRenderer.invoke('vectrail:ios-scan-nekodrop'),
  stopIosNekodrop: () => ipcRenderer.invoke('vectrail:ios-stop-nekodrop'),
  pickIosNekodropDir: () => ipcRenderer.invoke('vectrail:ios-pick-nekodrop-dir'),
  getDjiState: () => ipcRenderer.invoke('vectrail:dji-get-state'),
  onDjiState: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, snap: DjiPluginStateSnapshot) => cb(snap);
    ipcRenderer.on('vectrail:dji-state', listener);
    return () => ipcRenderer.removeListener('vectrail:dji-state', listener);
  },
  refreshDjiEnv: () => ipcRenderer.invoke('vectrail:dji-refresh-env'),
  installDjiBleak: () => ipcRenderer.invoke('vectrail:dji-install-bleak'),
  scanDjiCameras: (includeSimulated = false) => ipcRenderer.invoke('vectrail:dji-scan', includeSimulated),
  connectDjiCamera: (cameraId) => ipcRenderer.invoke('vectrail:dji-connect', cameraId),
  connectDjiDirectWifi: (port = 9004, cameraIp = '192.168.2.1') =>
    ipcRenderer.invoke('vectrail:dji-connect-wifi', port, cameraIp),
  refreshDjiMedia: () => ipcRenderer.invoke('vectrail:dji-refresh-media'),
  disconnectDjiCamera: () => ipcRenderer.invoke('vectrail:dji-disconnect'),
  enqueueDjiDownloads: (mediaIds) => ipcRenderer.invoke('vectrail:dji-enqueue-downloads', mediaIds),
  cancelDjiDownload: (taskId) => ipcRenderer.invoke('vectrail:dji-cancel-download', taskId),
  retryDjiDownload: (taskId) => ipcRenderer.invoke('vectrail:dji-retry-download', taskId),
  clearDjiDownloads: () => ipcRenderer.invoke('vectrail:dji-clear-downloads'),
  updateDjiSettings: (patch) => ipcRenderer.invoke('vectrail:dji-update-settings', patch),
  pickDjiDownloadDir: () => ipcRenderer.invoke('vectrail:dji-pick-download-dir'),
  listDjiUsbVolumes: () => ipcRenderer.invoke('vectrail:dji-list-usb'),
  importDjiUsbFiles: (fileIds) => ipcRenderer.invoke('vectrail:dji-import-usb', fileIds),
  cancelDjiUsbImport: (taskId) => ipcRenderer.invoke('vectrail:dji-cancel-usb', taskId),
  clearDjiUsbImports: () => ipcRenderer.invoke('vectrail:dji-clear-usb'),
  mediaImportHealth: () => ipcRenderer.invoke('vectrail:media-import-health'),
  mediaImportResolve: (input) => ipcRenderer.invoke('vectrail:media-import-resolve', input),
  mediaImportResolved: (media, formatId) => ipcRenderer.invoke('vectrail:media-import-resolved', media, formatId),
  mediaImportLinks: (input, formatId) => ipcRenderer.invoke('vectrail:media-import-links', input, formatId),
  getMediaImportTasks: () => ipcRenderer.invoke('vectrail:media-import-tasks'),
  onMediaImportTasks: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, tasks: VideoImportTask[]) => cb(tasks);
    ipcRenderer.on('vectrail:media-import-tasks', listener);
    return () => ipcRenderer.removeListener('vectrail:media-import-tasks', listener);
  },
  cancelMediaImportTask: (taskId) => ipcRenderer.invoke('vectrail:media-import-cancel', taskId),
  retryMediaImportTask: (taskId) => ipcRenderer.invoke('vectrail:media-import-retry', taskId),
  clearMediaImportTasks: () => ipcRenderer.invoke('vectrail:media-import-clear'),
  getMediaImportSettings: () => ipcRenderer.invoke('vectrail:media-import-settings-get'),
  saveMediaImportSettings: (patch) => ipcRenderer.invoke('vectrail:media-import-settings-save', patch),
  pickMediaImportCookies: () => ipcRenderer.invoke('vectrail:media-import-pick-cookies'),
  pickMediaImportDir: () => ipcRenderer.invoke('vectrail:media-import-pick-dir'),
  getMediaImportLogs: () => ipcRenderer.invoke('vectrail:media-import-logs'),
  clearMediaImportLogs: () => ipcRenderer.invoke('vectrail:media-import-logs-clear'),
  onMediaImportLogs: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, logs: MediaImportLogEntry[]) => cb(logs);
    ipcRenderer.on('vectrail:media-import-logs', listener);
    return () => ipcRenderer.removeListener('vectrail:media-import-logs', listener);
  },
  installMediaImportDtk: () => ipcRenderer.invoke('vectrail:media-import-install-dtk'),
  updateMediaImportYtDlp: () => ipcRenderer.invoke('vectrail:media-import-update-ytdlp'),
  listUserTemplates: () => ipcRenderer.invoke('vectrail:list-user-templates'),
  saveUserTemplate: (tpl) => ipcRenderer.invoke('vectrail:save-user-template', tpl),
  deleteUserTemplate: (id) => ipcRenderer.invoke('vectrail:delete-user-template', id),
  exportUserTemplatesDialog: () => ipcRenderer.invoke('vectrail:export-user-templates-dialog'),
  importUserTemplatesDialog: () => ipcRenderer.invoke('vectrail:import-user-templates-dialog'),
  applyReferenceTutorialFull: (options) => ipcRenderer.invoke('vectrail:apply-reference-tutorial-full', options),
  applyReferenceTool: (options) => ipcRenderer.invoke('vectrail:apply-reference-tool', options),
  previewReferenceSound: (sound) => ipcRenderer.invoke('vectrail:preview-reference-sound', sound),
  applyZhouReference: (options) => ipcRenderer.invoke('vectrail:apply-zhou-reference', options),
  previewZhouBackdrop: (options) => ipcRenderer.invoke('vectrail:preview-zhou-backdrop', options),
  applyReferencePointer: (options) => ipcRenderer.invoke('vectrail:apply-reference-pointer', options),
  applyReferenceTitle: (options) => ipcRenderer.invoke('vectrail:apply-reference-title', options),
  previewReferenceGrid: (grid, time) => ipcRenderer.invoke('vectrail:preview-reference-grid', grid, time),
  placeReferenceGrid: (grid, duration, name, updateClipId) => ipcRenderer.invoke('vectrail:place-reference-grid', grid, duration, name, updateClipId),
  previewOpenDesignMotion: (settings) => ipcRenderer.invoke('vectrail:preview-open-design-motion', settings),
  openDesignPreviewDocument: (settings) => ipcRenderer.invoke('vectrail:open-design-preview-document', settings),
  applyEditingResource: (args, zh) => ipcRenderer.invoke('vectrail:apply-editing-resource', args, zh),
  renderOpenDesignMotion: (settings, options) => ipcRenderer.invoke('vectrail:render-open-design-motion', settings, options),
  previewCodeMotion: (spec) => ipcRenderer.invoke('vectrail:preview-code-motion', spec),
  renderCodeMotion: (spec, options) => ipcRenderer.invoke('vectrail:render-code-motion', spec, options),
  minimizeWindow: () => ipcRenderer.send('vectrail:win-minimize'),
  maximizeWindow: () => ipcRenderer.send('vectrail:win-maximize'),
  closeWindow: () => ipcRenderer.send('vectrail:win-close'),
};

contextBridge.exposeInMainWorld('vectrail', api);
