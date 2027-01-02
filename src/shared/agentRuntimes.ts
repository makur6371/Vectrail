import type {
  AgentProviderId,
  AgentRuntimeId,
  AgentRuntimeProtocol,
} from './agentTypes';

export type AgentProbeModelParser = 'lines-slash' | 'lines' | 'pi-table';
export type AgentProbeAuthParser = 'opencode-credentials' | 'exit-code' | 'pi-auth-check';

/** Declarative, data-only description of how to probe a runtime for presence,
 *  auth, and models. Only documented, side-effect-free commands belong here. */
export interface AgentRuntimeProbeSpec {
  versionArgs?: string[];
  authArgs?: string[];
  authParser?: AgentProbeAuthParser;
  modelsArgs?: string[];
  modelParser?: AgentProbeModelParser;
  /** Default provider prefix for `provider/model` style ids (opencode). */
  modelProviderPrefix?: string;
  /**
   * Probe the auth status of a specific provider instead of the runtime as a
   * whole. Pi's `auth check` refuses to run without a provider, and the
   * provider is also the one that carries the free-tier models.
   */
  authProvider?: string;
}

/** An install location for a runtime: an env base plus a relative path. */
export interface AgentInstallDir {
  /** Environment variable holding the base directory (e.g. LOCALAPPDATA). */
  env?: string;
  /** Path relative to the base directory. */
  rel?: string;
  /** Absolute fallback when the env var is not set. */
  abs?: string;
  /** Home-relative path, e.g. `~/.pi/agent/bin`. `~` expands to the home dir. */
  home?: string;
}

export interface AgentRuntimeDescriptor {
  id: AgentRuntimeId;
  label: string;
  vendor: string;
  color: string;
  protocol: AgentRuntimeProtocol;
  /** Executable names to look for on PATH, in priority order. */
  binNames: string[];
  docsUrl: string;
  /** Human-facing model vendor(s) this runtime routes to (runtime ≠ model provider). */
  modelProvider: string;
  /**
   * `native` = Vectrail ships a real multi-turn editing adapter.
   * `discovery` = Vectrail can honestly report install/auth/model status only.
   */
  turnSupport: 'native' | 'discovery';
  installHint: string;
  probe: AgentRuntimeProbeSpec;
  /**
   * Directories where this agent is officially installed on Windows. They are
   * searched BEFORE the generic PATH so a user's real install wins over a
   * same-named binary that happens to sit earlier on PATH.
   */
  officialDirs?: AgentInstallDir[];
  /**
   * Path fragments that identify the genuine install of this runtime. Used to
   * catch same-name collisions (a different `pi` on PATH is not the Pi coding
   * agent) instead of silently reporting the wrong program as installed.
   */
  installPathHints?: string[];
  /** Pattern the binary's `--version` output must match to be the real runtime. */
  versionMatch?: RegExp;
}

/**
 * The canonical runtime table. Every supported local agent CLI appears here
 * exactly once. Adding a runtime is data-only; the generic probe engine reads it.
 */
export const AGENT_RUNTIMES: AgentRuntimeDescriptor[] = [
  {
    id: 'codex',
    label: 'Codex',
    vendor: 'OpenAI',
    color: '#10A37F',
    protocol: 'codex-app-server',
    binNames: ['codex'],
    docsUrl: 'https://github.com/openai/codex',
    modelProvider: 'OpenAI',
    turnSupport: 'native',
    installHint: 'npm i -g @openai/codex',
    probe: { versionArgs: ['--version'] },
    officialDirs: [
      { env: 'LOCALAPPDATA', rel: 'Programs/codex' },
      { env: 'LOCALAPPDATA', rel: 'Programs/codex-cli' },
    ],
    installPathHints: ['@openai', 'codex'],
    versionMatch: /codex/i,
  },
  {
    id: 'claude',
    label: 'Claude Code',
    vendor: 'Anthropic',
    color: '#D97757',
    protocol: 'claude-stream-json',
    binNames: ['claude'],
    docsUrl: 'https://docs.anthropic.com/en/docs/claude-code',
    modelProvider: 'Anthropic',
    turnSupport: 'native',
    installHint: 'npm i -g @anthropic-ai/claude-code',
    probe: { versionArgs: ['--version'], authArgs: ['auth', 'status', '--json'], authParser: 'exit-code' },
    officialDirs: [
      { env: 'LOCALAPPDATA', rel: 'Programs/Claude' },
      { env: 'LOCALAPPDATA', rel: 'AnthropicClaude' },
      { env: 'LOCALAPPDATA', rel: 'Programs/claude-code' },
    ],
    installPathHints: ['@anthropic-ai', 'claude-code', 'claude'],
    versionMatch: /claude/i,
  },
  {
    id: 'pi',
    label: 'Pi',
    vendor: 'Earendil Works',
    color: '#7C9CBF',
    protocol: 'pi-json',
    binNames: ['pi', 'pi-acp'],
    docsUrl: 'https://github.com/earendil-works/pi-coding-agent',
    modelProvider: 'Pi (bring-your-own provider)',
    turnSupport: 'native',
    installHint: 'npm i -g @earendil-works/pi-coding-agent',
    probe: {
      versionArgs: ['--version'],
      modelsArgs: ['--list-models'],
      modelParser: 'pi-table',
      authArgs: ['auth', 'check', '--provider', 'magpie', '--json', '--no-refresh'],
      authParser: 'pi-auth-check',
    },
    // Pi's managed install lives in ~/.pi/agent and is NOT on PATH.
    officialDirs: [{ home: '.pi/agent/bin' }, { home: '.pi/agent' }],
    // The genuine Pi coding agent is the npm package `@earendil-works/pi-coding-agent`.
    // A bare `pi` on PATH from somewhere else is a name collision, not this agent.
    installPathHints: ['pi-coding-agent', '@earendil-works', 'earendil', '.pi'],
  },
  {
    id: 'workbuddy',
    label: 'CodeBuddy Code',
    vendor: 'Tencent CodeBuddy',
    color: '#2F7DF6',
    protocol: 'acp',
    binNames: ['codebuddy', 'cbc'],
    docsUrl: 'https://www.codebuddy.cn/docs/cli/installation',
    modelProvider: 'CodeBuddy',
    turnSupport: 'native',
    installHint: 'Install CodeBuddy Code from the official CLI guide; native installer is Beta.',
    probe: { versionArgs: ['--version'] },
    officialDirs: [{ env: 'LOCALAPPDATA', rel: 'Programs/codebuddy' }],
    installPathHints: ['codebuddy'],
    versionMatch: /codebuddy|\bcbc\b/i,
  },
  {
    id: 'qwen',
    label: 'Qwen Code',
    vendor: 'Alibaba Qwen',
    color: '#615CED',
    protocol: 'acp',
    binNames: ['qwen'],
    docsUrl: 'https://qwenlm.github.io/qwen-code-docs/',
    modelProvider: 'Qwen Code',
    turnSupport: 'native',
    installHint: 'Install the verified official Qwen Code release.',
    probe: { versionArgs: ['--version'] },
    officialDirs: [{env:'LOCALAPPDATA',rel:'Programs/Qwen Code'},{home:'.qwen/bin'}],
    installPathHints: ['qwen-code','qwen'],
  },
  {
    id: 'minimax',
    label: 'MiniMax Code',
    vendor: 'MiniMax',
    color: '#E45C5C',
    protocol: 'acp',
    binNames: ['mcode'],
    docsUrl: 'https://www.minimax.io/',
    modelProvider: 'MiniMax',
    turnSupport: 'discovery',
    installHint: 'npm i -g @minimax-ai/code',
    probe: { versionArgs: ['--version'] },
    officialDirs: [{ env: 'LOCALAPPDATA', rel: 'Programs/minimax' }],
    installPathHints: ['minimax', 'mcode'],
    versionMatch: /minimax|mcode/i,
  },
  {
    id: 'cortex',
    label: 'Cortex',
    vendor: 'Cortex',
    color: '#8E7CC3',
    protocol: 'print-text',
    binNames: ['cortex'],
    docsUrl: 'https://cortex.atlascrew.dev/',
    modelProvider: 'Cortex (Ollama / Gemini / Anthropic)',
    turnSupport: 'discovery',
    installHint: 'npm i -g @pushpraj_10/cortex',
    probe: { versionArgs: ['--version'] },
    officialDirs: [{ env: 'LOCALAPPDATA', rel: 'Programs/cortex' }],
    installPathHints: ['cortex'],
    versionMatch: /cortex/i,
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    vendor: 'Google',
    color: '#34A853',
    protocol: 'print-json',
    binNames: ['agy', 'antigravity'],
    docsUrl: 'https://antigravity.google/',
    modelProvider: 'Google Gemini',
    turnSupport: 'discovery',
    installHint: 'Install Google Antigravity CLI (agy)',
    probe: { versionArgs: ['--version'] },
    officialDirs: [
      { env: 'LOCALAPPDATA', rel: 'agy/bin' },
      { env: 'LOCALAPPDATA', rel: 'Programs/antigravity' },
      { home: 'AppData/Local/agy/bin' },
    ],
    installPathHints: ['antigravity', 'agy/bin', 'agy\\bin'],
    versionMatch: /antigravity|\bagy\b|^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/i,
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    vendor: 'SST',
    color: '#F97316',
    protocol: 'acp',
    binNames: ['opencode'],
    docsUrl: 'https://opencode.ai/docs/',
    modelProvider: 'OpenCode (multi-provider)',
    turnSupport: 'native',
    installHint: 'npm i -g opencode-ai',
    probe: {
      versionArgs: ['--version'],
      authArgs: ['providers', 'list'],
      authParser: 'opencode-credentials',
      modelsArgs: ['models'],
      modelParser: 'lines-slash',
      modelProviderPrefix: 'opencode',
    },
    officialDirs: [
      { env: 'LOCALAPPDATA', rel: 'Programs/opencode' },
      { env: 'LOCALAPPDATA', rel: 'opencode' },
    ],
    installPathHints: ['opencode'],
    versionMatch: /opencode/i,
  },
];

export interface AgentProviderMeta {
  id: AgentProviderId;
  label: string;
  color: string;
  kind: 'runtime' | 'builtin';
  turnSupport: 'native' | 'discovery' | 'builtin';
}

export const BUILTIN_PROVIDER_META: AgentProviderMeta[] = [
  { id: 'cloud', label: 'Cloud AI', color: '#FF6B35', kind: 'builtin', turnSupport: 'builtin' },
];

export function getRuntimeDescriptor(id: string | undefined): AgentRuntimeDescriptor | undefined {
  if (!id) return undefined;
  return AGENT_RUNTIMES.find((r) => r.id === id);
}

export function runtimeProviderMeta(): AgentProviderMeta[] {
  return AGENT_RUNTIMES.map((r) => ({
    id: r.id,
    label: r.label,
    color: r.color,
    kind: 'runtime' as const,
    turnSupport: r.turnSupport,
  }));
}

/** Ordered provider list for the UI selector: real runtimes first, built-ins last. */
export function allProviderMeta(): AgentProviderMeta[] {
  return [...runtimeProviderMeta(), ...BUILTIN_PROVIDER_META];
}

export function isRuntimeId(id: string): id is AgentRuntimeId {
  return AGENT_RUNTIMES.some((r) => r.id === id);
}

export const RETIRED_LOCAL_AGENT_MESSAGE = 'Local Rule Planner was retired. Existing history is read-only; choose an Agent and explicitly start a new session. No API request was sent.';

export function providerLabel(id: AgentProviderId | string): string {
  if (id === 'local') return 'Local (retired)';
  return allProviderMeta().find((p) => p.id === id)?.label ?? String(id);
}
