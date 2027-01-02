import type {ComposerTurnAttachments} from './composerAttachments';
import type { NativeProviderBinding } from './providerProfiles';
import type { AgentCursorState, MagicStage, Project } from './types';

/** A local CLI/runtime that can drive an editing agent loop. Kept separate from
 *  the model provider that actually answers requests. */
export type AgentRuntimeId =
  | 'codex'
  | 'claude'
  | 'pi'
  | 'workbuddy'
  | 'qwen'
  | 'minimax'
  | 'cortex'
  | 'antigravity'
  | 'opencode';

/** Concrete runtimes plus the native Agent; local is a retired history ID only. */
export type AgentProviderId = AgentRuntimeId | 'cloud' | 'local';

/** How Vectrail talks to a runtime process. */
export type AgentRuntimeProtocol =
  | 'codex-app-server'
  | 'claude-stream-json'
  | 'acp'
  | 'pi-json'
  | 'print-json'
  | 'print-text'
  | 'builtin';

/** Honest availability ladder: missing binary < installed-but-unverified < usable. */
export type AgentAvailability = 'available' | 'installed' | 'missing';

export type WorkspaceMode = 'home' | 'edit' | 'agent';

export interface AgentModelOption {
  id: string;
  displayName: string;
  group?: string;
  /** Exact configured native account revision for safe explicit rebinding. */
  providerRevision?: number;
  description?: string;
  isDefault?: boolean;
  supportedEfforts?: string[];
  defaultEffort?: string;
  source: 'discovered' | 'cli-config' | 'manual';
}

/** Runtime facts are independent: account/model/MCP metadata does not prove a model response or an edit. */
export interface ExternalAgentReadiness {
  stage: 'missing' | 'discovered' | 'version-unsupported' | 'auth-unknown' | 'auth-required' | 'model-known' | 'mcp-verified' | 'editing-verified';
  versionVerified?: boolean;
  authVerified?: boolean;
  modelCatalogVerified?: boolean;
  mcpVerified?: boolean;
  modelExecutionVerified?: boolean;
  editingVerified?: boolean;
}
/** Main-only: keep in private state, never accept renderer-supplied bindings or serialize in a session DTO. */
export interface ExternalAgentBinding {
  runtimeId: AgentRuntimeId;
  version: string;
  executableIdentity: string;
  binaryPath: string;
  resolvedLaunchTarget: {binaryPath: string; argsPrefix: string[]};
  providerModel: string;
  configGeneration: number;
  candidateId: string;
  bindingId: string;
  recipientFingerprint: string;
  resumeVerified: boolean;
  verificationOnly?: boolean;
}

export interface AgentProviderStatus {
  provider: AgentProviderId;
  installed: boolean;
  /**
   * The resolved executable actually starts and identifies itself as this
   * runtime. False means the binary exists but is not usable (a WindowsApps
   * alias stub, or a different program that shares the command name).
   */
  invocable?: boolean;
  /** The runtime has usable provider/auth configuration for this session. */
  configured?: boolean;
  /**
   * Advisory warning that the resolved binary may be a different program that
   * shares the command name (e.g. another `pi` on PATH). Surfaced so the UI
   * can be honest without hiding a runtime that genuinely works.
   */
  identityWarning?: string;
  binaryPath?: string;
  version?: string;
  loggedIn: boolean;
  authSummary?: string;
  currentModel?: string;
  currentEffort?: string;
  models: AgentModelOption[];
  discoveryStatus: 'ready' | 'error';
  discoveryError?: string;
  checkedAt: number;
  // --- v2.0 additive fields (backward compatible for older persisted statuses) ---
  runtimeId?: AgentRuntimeId;
  /** The model vendor this runtime routes to, clarifying runtime vs model provider. */
  modelProvider?: string;
  availability?: AgentAvailability;
  modelSource?: AgentModelOption['source'] | 'none';
  /** Whether sign-in status was actually probed (vs. simply unknown). */
  authKnown?: boolean;
  protocol?: AgentRuntimeProtocol;
  /** True only when Vectrail ships a real multi-turn editing adapter for this runtime. */
  turnSupported?: boolean;
  readiness?: ExternalAgentReadiness;
  verificationSupported?:boolean;
  /** Exact models with current-process successful scoped proof, never whole-catalog readiness. */
  verifiedModelIds?:string[];
  candidateId?: string;
  executableIdentity?: string;
  installHint?: string;
  docsUrl?: string;
}

export interface AgentAttachment {
  kind: 'asset' | 'clip' | 'playhead' | 'range' | 'marker';
  id?: string;
  label: string;
  detail?: string;
}

export interface AgentResultRef {
  kind: 'clip' | 'asset' | 'time' | 'track';
  id?: string;
  label: string;
  time?: number;
  detail?: string;
}

export interface AgentApprovalItem {
  requestId: string;
  kind: 'command' | 'file_change' | 'user_input' | 'permission';
  scope?: 'specialist-consultation'; // main-owned, one-time approval only
  scopeDetails?: string; // bounded actual selected IDs/timings; never prompt or credentials
  title: string;
  detail?: string;
  command?: string;
  status: 'pending' | 'approved' | 'approved_session' | 'declined';
}

/** Objective local sample evidence only; never an aesthetic or delivery certification. */
export interface DirectorQualityReview {
  status: 'sampled' | 'incomplete';
  plannedScenes: number;
  reviewedScenes: number;
  sampleCount: number;
  warnings: string[];
  audioStatus: 'not-checked' | 'silent-no-audio-track' | 'local-mix-measured';
  storyboard?: string;
}

export interface AgentDraftSummary {
  qualityReview?: DirectorQualityReview;
  status: 'none' | 'previewing' | 'committed' | 'discarded';
  runId?: string;
  partial?:boolean;
  partialReason?:'time-budget'|'model-stream-incomplete'|'model-output-limit';
  /** Host-produced, local-only recoverable candidate. No paid request or commit authority. */
  partialRecovery?:{version:1;liveHash:string;draftHash:string;assetHashes:Record<string,string>;project:Project;prompt:string};
  summary: string;
  changedClips: number;
  changedAssets: number;
  durationSec?: number;
}

export type AgentSessionItem =
  | {
      id: string;
      kind: 'user';
      timestamp: number;
      text: string;
      attachments?: AgentAttachment[];
    }
  | {
      id: string;
      kind: 'progress';
      timestamp: number;
      stage: MagicStage;
      statusText: string;
      done?: boolean;
    }
  | {
      id: string;
      kind: 'assistant';
      timestamp: number;
      text: string;
      reasoning?: string;
      streaming?: boolean;
      /** Legacy Pi incorrectly concatenated user/tool/history events. Keep that
       * local record as explicit diagnostics, never as normal chat/history. */
      transcriptFormat?: 'chat' | 'legacy-pi-diagnostics';
      /** Delegated model prose is not evidence of host execution. */
      executionClaim?: 'unverified';
    }
  | {
      id: string;
      kind: 'tool';
      timestamp: number;
      toolName: string;
      argsSummary?: string;
      resultSummary?: string;
      status: 'running' | 'done' | 'error' | 'unknown';
      durationMs?: number;
      resultRefs?: AgentResultRef[];
    }
  | {
      id: string;
      kind: 'approval';
      timestamp: number;
      approval: AgentApprovalItem;
    }
  | {
      id: string;
      kind: 'draft';
      timestamp: number;
      draft: AgentDraftSummary;
    }
  | {
      id: string;
      kind: 'error';
      timestamp: number;
      message: string;
    }
  | {
      id: string;
      kind: 'cancelled';
      timestamp: number;
      message: string;
    };

/** Host-persisted recovery boundary. It is not an assistant utterance, grant,
 * or provider input. Its identity and visible text are validated on restart. */
export const DIRECTOR_RECOVERY_BOUNDARY_TEXT='上次运行未确认结束；已保留原完整引擎会话，本次明确请求使用独立新会话，不重放旧任务。';
export function directorRecoveryBoundaryEpoch(value:unknown):number|undefined{
 if(!value||typeof value!=='object')return;
 const item=value as Record<string,unknown>;
 if(typeof item.id!=='string'||!item.id.startsWith('native-recovery-'))return;
 const match=/^native-recovery-([1-9][0-9]*)-run-[0-9]+-[a-z0-9]{1,8}$/.exec(item.id),epoch=match?Number(match[1]):0;
 if(!Number.isSafeInteger(epoch)||epoch<1||item.kind!=='progress'||item.stage!=='thinking'||item.done!==true||item.statusText!==DIRECTOR_RECOVERY_BOUNDARY_TEXT||typeof item.timestamp!=='number'||!Number.isFinite(item.timestamp))throw Error('Invalid director recovery boundary.');
 return epoch;
}

/** Main-owned receipt of the latest explicitly delegated edit turn. Never inferred from prose or historical draft. */
export interface AgentExecutionReceipt {runId:string;kind:'text-only'|'tools-no-change'|'draft'|'partial-draft';toolIds:string[];mutationToolIds:string[];changed:boolean}

export interface AgentSession {
  /** Public read-only archive indicator; derived by host. */
  readOnly?: boolean;
  id: string;
  title: string;
  provider: AgentProviderId;
  externalSessionId?: string;
  nativeBinding?: NativeProviderBinding;
  /** Host-owned durable model epoch; absence is the legacy epoch zero. */
  nativeBindingVersion?: number;
  /** Host-owned recovery epoch; old interrupted raw SDK archives stay isolated. */
  nativeRecoveryEpoch?: number;
  projectKey: string;
  model?: string;
  effort?: string;
  reviewBeforeCommit?: boolean;
  status: 'idle' | 'running' | 'waiting_approval' | 'error';
  createdAt: number;
  updatedAt: number;
  activeRunId?: string;
  lastExecutionReceipt?:AgentExecutionReceipt;
  items: AgentSessionItem[];
  draft: AgentDraftSummary;
}

export interface AgentSessionEvent {
  type: 'session_updated' | 'draft_preview' | 'provider_status' | 'cursor_presence';
  cursor?: AgentCursorState;
  cursorSessionId?: string;
  cursorOperationId?: string;
  session?: AgentSession;
  draftProject?: Project;
  focusAssetId?: string;
  providerStatus?: AgentProviderStatus;
}

export interface DirectorNativeRebindInput {
  sessionId: string; modelSelection: string; expectedBindingVersion: number;
  expectedUpdatedAt: number; expectedProviderRevision: number; expectedProjectKey: string;
}

export interface DirectorCompactionInput {
  sessionId:string;expectedBindingVersion:number;expectedUpdatedAt:number;expectedProviderRevision:number;expectedProjectKey:string;
}

export interface AgentSendTurnInput {
  composerAttachments?:ComposerTurnAttachments;
  sessionId?: string;
  provider: AgentProviderId;
  prompt: string;
  selectedClipIds: string[];
  attachments?: AgentAttachment[];
  model?: string;
  effort?: string;
  reviewBeforeCommit?: boolean;
  /**
   * Explicit opt-in for the agent CLI's own auto-approve mode. Off by default
   * because it bypasses the runtime's permission prompts; the user has to
   * ask for it per turn.
   */
  autoApprove?: boolean;
}

export type AgentApprovalDecision = 'approved' | 'approved_session' | 'declined';

export interface RecentProjectCard {
  filePath: string;
  title: string;
  updatedAt: number;
  width: number;
  height: number;
  fps: number;
  duration: number;
  clipCount: number;
  assetCount: number;
  exists: boolean;
  workspaceId?: string;
  revision?: string;
  rootPath?: string;
  managed?: boolean;
  unavailableReason?: string;
}
