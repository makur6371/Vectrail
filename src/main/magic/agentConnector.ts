import type { AgentProviderId, AgentProviderStatus, AgentRuntimeId, ExternalAgentBinding } from '../../shared/agentTypes';
import type { AgentProviderMeta } from '../../shared/agentRuntimes';
import type { AdapterTurnRequest, AdapterTurnResult, CliRuntimeAdapter } from './cliAdapters';
import type {ExternalOwnedInstall} from './externalAgentBinding';

/** One discovered model entry, sourced either from the Magpie gateway catalog or
 *  from a runtime's own `models` command. Never carries credentials. */
export interface AgentModelCatalogEntry {
  runtimeId?: AgentRuntimeId;
  agent: string;
  modelId: string;
  provider: string;
  free: boolean;
  source: 'magpie' | 'discovery';
}

export interface AgentModelCatalog {
  generatedAt: number;
  source: 'magpie' | 'discovery' | 'none';
  entries: AgentModelCatalogEntry[];
  error?: string;
}

export interface AgentModelTestResult {
  ok: boolean;
  /** 'availability' = probed install/login/models/selection only;
   *  'live' = actually executed a tiny inference on a free-tier model. */
  mode: 'availability' | 'live';
  provider: AgentProviderId;
  model?: string;
  effort?: string;
  detail: string;
  models?: Array<{ id: string; displayName: string }>;
  availability?: string;
}

/**
 * The ONLY surface the core (AgentSessionManager) depends on for external agent
 * runtimes. Implemented by the official "Agent Connector" plugin. When the plugin
 * is absent/disabled, `DisabledAgentConnector` answers every call honestly and
 * performs no probing or process spawning.
 */
export interface AgentConnector {
  readonly pluginId: string;
  isEnabled(): boolean;
  /** Runtime providers exposed in the UI; empty when disabled. */
  runtimeMeta(): AgentProviderMeta[];
  discover(provider: AgentProviderId, force?: boolean): Promise<AgentProviderStatus>;
  /** Runtime-status map (codex/claude/pi/...); empty when disabled. */
  discoverAll(force?: boolean): Promise<Record<string, AgentProviderStatus>>;
  getAdapter(provider: AgentProviderId): CliRuntimeAdapter | undefined;
  setAdapterOverride(provider: 'codex' | 'claude' | 'pi', adapter: CliRuntimeAdapter): void;
  /** Main-only registry contract. Never accept binding authority from renderer. */
  registerExternalOwnedInstalls?(installs:readonly ExternalOwnedInstall[]):void;
  bindRuntime?(provider:AgentProviderId,model:string,configGeneration:number,options?:{verificationOnly:boolean}):Promise<ExternalAgentBinding>;
  verifyExternalModel?(binding:ExternalAgentBinding,signal:AbortSignal,explicitApproval:boolean):Promise<{ok:boolean;detail:string}>;
  externalLoginTarget?(provider:AgentRuntimeId,candidateId:string):Promise<{executable:string;args:string[];env:NodeJS.ProcessEnv;cwd:string}|undefined>;
  validateBinding?(binding:ExternalAgentBinding):Promise<boolean>;
  runBoundTurn?(binding:ExternalAgentBinding,req:AdapterTurnRequest):Promise<AdapterTurnResult>;
  catalog(): Promise<AgentModelCatalog>;
  testModel(provider: AgentProviderId, model?: string, effort?: string): Promise<AgentModelTestResult>;
}

export function disabledProviderStatus(provider: AgentProviderId, reason: string): AgentProviderStatus {
  return {
    provider,
    installed: false,
    loggedIn: false,
    models: [],
    discoveryStatus: 'error',
    discoveryError: reason,
    checkedAt: Date.now(),
    availability: 'missing',
    modelSource: 'none',
    authKnown: false,
    turnSupported: false,
  };
}

/** Core fallback when the Agent Connector plugin is not installed/enabled. */
export class DisabledAgentConnector implements AgentConnector {
  readonly pluginId = 'agent-connector';
  constructor(
    private readonly reason = 'Agent Connector plugin is disabled. Enable it in Plugin Center to discover and use external agents (Codex, Claude, OpenCode, …).'
  ) {}
  isEnabled(): boolean {
    return false;
  }
  runtimeMeta(): AgentProviderMeta[] {
    return [];
  }
  async discover(provider: AgentProviderId): Promise<AgentProviderStatus> {
    return disabledProviderStatus(provider, this.reason);
  }
  async discoverAll(): Promise<Record<string, AgentProviderStatus>> {
    return {};
  }
  getAdapter(_provider?: AgentProviderId): CliRuntimeAdapter | undefined {
    return undefined;
  }
  setAdapterOverride(): void {
    // no-op while disabled
  }
  async catalog(): Promise<AgentModelCatalog> {
    return { generatedAt: Date.now(), source: 'none', entries: [], error: this.reason };
  }
  async testModel(provider: AgentProviderId): Promise<AgentModelTestResult> {
    return { ok: false, mode: 'availability', provider, detail: this.reason };
  }
}
