import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentProviderId, AgentProviderStatus, AgentRuntimeId } from '../../../shared/agentTypes';
import {
  AGENT_RUNTIMES,
  getRuntimeDescriptor,
  isRuntimeId,
  runtimeProviderMeta,
  type AgentProviderMeta,
} from '../../../shared/agentRuntimes';
import type { AgentConnector, AgentModelCatalog, AgentModelCatalogEntry, AgentModelTestResult } from '../../magic/agentConnector';
import { disabledProviderStatus } from '../../magic/agentConnector';
import {
  defaultFindBin,
  failedProviderStatus,
  probeRuntime,
  resolveWindowsShim,
  type RegistryProbeDeps,
} from '../../magic/agentRegistry';
import { ClaudeCliAdapter, CodexAppServerAdapter, type CliRuntimeAdapter } from '../../magic/cliAdapters';
import { OpencodeCliAdapter } from '../../magic/opencodeAdapter';
import { PiCliAdapter } from '../../magic/piAdapter';
import type { VectrailPlugin } from '../types';

export interface MagpieRunnerResult {
  stdout: string;
  code: number | null;
  error?: string;
}
export type MagpieRunner = (bin: string, args: string[], timeoutMs: number) => Promise<MagpieRunnerResult>;

const defaultMagpieRunner: MagpieRunner = (bin, args, timeoutMs) =>
  new Promise((resolve) => {
    let settled = false;
    const done = (r: MagpieRunnerResult) => {
      if (settled) return;
      settled = true;
      resolve(r);
    };
    try {
      const child = execFile(
        bin,
        args,
        { cwd: os.tmpdir(), windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
        (err, stdout, stderr) => {
          const code =
            err && typeof (err as NodeJS.ErrnoException).code === 'number'
              ? ((err as unknown as { code: number }).code as number)
              : err
              ? 1
              : 0;
          done({ stdout: stdout ?? '', code, error: code === 0 ? undefined : (stderr || '').slice(0, 200) });
        }
      );
      child.on('error', (e) => done({ stdout: '', code: null, error: e.message }));
    } catch (e) {
      done({ stdout: '', code: null, error: e instanceof Error ? e.message : String(e) });
    }
  });

function mapAgentLabelToRuntime(label: string): AgentRuntimeId | undefined {
  const l = label.toLowerCase();
  if (l.includes('claude')) return 'claude';
  if (l.includes('codex')) return 'codex';
  if (l.includes('opencode')) return 'opencode';
  if (l.includes('antigravity')) return 'antigravity';
  if (l.includes('minimax')) return 'minimax';
  if (l.includes('cortex')) return 'cortex';
  if (l.includes('codebuddy') || l.includes('workbuddy')) return 'workbuddy';
  if (/(^|\s)pi(\s|$)/.test(l)) return 'pi';
  return undefined;
}

/** Parse `magpie ls` text into a flat, credential-free model catalog. */
export function parseMagpieCatalog(text: string): AgentModelCatalogEntry[] {
  const entries: AgentModelCatalogEntry[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /CLI not found|not detected/i.test(line)) continue;
    const tokens = [...line.matchAll(/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+)/g)].map((m) => m[1]);
    if (!tokens.length) continue;
    const firstIdx = line.indexOf(tokens[0]);
    const agent = (firstIdx > 0 ? line.slice(0, firstIdx) : 'Unknown').trim();
    const runtimeId = mapAgentLabelToRuntime(agent);
    for (const modelId of tokens) {
      const key = `${agent}|${modelId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        runtimeId,
        agent,
        modelId,
        provider: modelId.split('/')[0],
        free: /-free\b|\/free\b|-zen-free|free$/i.test(modelId),
        source: 'magpie',
      });
    }
  }
  return entries;
}

/**
 * Official technical plugin: external agent runtime discovery + model/Provider
 * catalog + run bridging. Disabled by default; enable from Plugin Center. It
 * never reads/copies credentials, never edits global config, and never triggers
 * Plus inference — it only runs documented local CLI probes and reads Magpie's
 * own model catalog.
 */
export class AgentConnectorPlugin implements VectrailPlugin, AgentConnector {
  readonly id = 'agent-connector';
  readonly pluginId = 'agent-connector';
  readonly name = 'Agent Connector & Model Access';
  readonly nameZh = 'Agent 连接器与模型接入';
  readonly version = '2.0.0';
  readonly description =
    'Official technical plugin. Discovers local agent runtimes (Codex, Claude, OpenCode, Pi, Antigravity, …), lists real model catalogs including the Magpie gateway, and bridges runs into Vectrail. No credentials are read or copied; no Plus inference is started.';
  readonly descriptionZh =
    '官方技术插件。发现本机 Agent 运行时（Codex、Claude、OpenCode、Pi、Antigravity 等），列出真实模型目录（含 Magpie 网关），并桥接在 Vectrail 内运行。不读取或复制任何凭据，不启动 Plus 推理。';
  readonly defaultEnabled = false;
  readonly recommended = true;
  readonly permissions = ['spawn-local-cli', 'read-model-catalog'];

  private active = false;
  private readonly opencodeMode: 'production' | 'isolated';
  private readonly adapters: Record<'codex' | 'claude' | 'opencode' | 'pi', CliRuntimeAdapter> = {
    codex: new CodexAppServerAdapter(),
    claude: new ClaudeCliAdapter(),
    opencode: new OpencodeCliAdapter({ mode: 'production' }),
    pi: new PiCliAdapter({ mode: 'production' }),
  };

  constructor(
    private readonly probeDeps?: RegistryProbeDeps,
    private readonly magpieRunner: MagpieRunner = defaultMagpieRunner,
    options: { opencodeMode?: 'production' | 'isolated' } = {}
  ) {
    this.opencodeMode = options.opencodeMode ?? 'production';
    this.adapters.opencode = new OpencodeCliAdapter({ mode: this.opencodeMode });
  }

  async init(): Promise<void> {
    this.active = true;
  }
  async dispose(): Promise<void> {
    this.active = false;
  }
  async onEnabledChange(enabled: boolean): Promise<void> {
    this.active = enabled;
  }
  getHealth(): { healthy: boolean; error?: string } {
    return { healthy: true };
  }

  isEnabled(): boolean {
    return this.active;
  }

  runtimeMeta(): AgentProviderMeta[] {
    return this.active ? runtimeProviderMeta() : [];
  }

  setAdapterOverride(provider: 'codex' | 'claude' | 'pi', adapter: CliRuntimeAdapter): void {
    this.adapters[provider] = adapter;
  }

  getAdapter(provider: AgentProviderId): CliRuntimeAdapter | undefined {
    if (!this.active) return undefined;
    if (
      provider === 'codex' ||
      provider === 'claude' ||
      provider === 'opencode' ||
      provider === 'pi'
    ) {
      return this.adapters[provider];
    }
    return undefined;
  }

  async discover(provider: AgentProviderId, force = false): Promise<AgentProviderStatus> {
    void force;
    if (!this.active) return disabledProviderStatus(provider, 'Agent Connector plugin is disabled. Enable it in Plugin Center.');
    try {
      if (provider === 'codex' || provider === 'claude') {
        return this.annotate(await this.adapters[provider].discoverStatus());
      }
      if (isRuntimeId(provider)) {
        return await probeRuntime(getRuntimeDescriptor(provider)!, this.probeDeps);
      }
      return failedProviderStatus(provider, new Error(`Unknown runtime "${provider}".`));
    } catch (err) {
      return failedProviderStatus(provider, err);
    }
  }

  async discoverAll(force = false): Promise<Record<string, AgentProviderStatus>> {
    if (!this.active) return {};
    const ids = AGENT_RUNTIMES.map((r) => r.id);
    const settled = await Promise.allSettled(ids.map((id) => this.discover(id, force)));
    const out: Record<string, AgentProviderStatus> = {};
    ids.forEach((id, i) => {
      const r = settled[i];
      out[id] = r.status === 'fulfilled' ? r.value : failedProviderStatus(id, r.reason);
    });
    return out;
  }

  async catalog(): Promise<AgentModelCatalog> {
    if (!this.active) {
      return { generatedAt: Date.now(), source: 'none', entries: [], error: 'Agent Connector plugin is disabled.' };
    }
    const res = await this.magpieRunner('magpie', ['ls'], 8000);
    if (!res.stdout.trim()) {
      return { generatedAt: Date.now(), source: 'none', entries: [], error: res.error || 'Magpie catalog unavailable.' };
    }
    const entries = parseMagpieCatalog(res.stdout);
    return { generatedAt: Date.now(), source: 'magpie', entries };
  }

  /**
   * Model-execution validation, explicitly user-triggered.
   * - Always re-probes install/login/models and validates the chosen model + effort.
   * - Attempts a real one-shot inference ONLY for a confirmed free-tier model on a
   *   headless-capable runtime (OpenCode). It never runs Codex/Claude/Plus inference.
   * Returns the real result/failure text (e.g. network errors) instead of faking success.
   */
  async testModel(provider: AgentProviderId, model?: string, effort?: string): Promise<AgentModelTestResult> {
    if (!this.active) {
      return { ok: false, mode: 'availability', provider, detail: 'Agent Connector plugin is disabled. Enable it in Plugin Center.' };
    }
    if (!isRuntimeId(provider)) {
      return { ok: false, mode: 'availability', provider, detail: 'Only local CLI runtimes can be validated here.' };
    }
    const status = await this.discover(provider);
    if (!status.installed) {
      return { ok: false, mode: 'availability', provider, model, effort, detail: status.discoveryError || 'Runtime not installed.', availability: status.availability };
    }
    const selected = (model && model.trim()) || status.currentModel || '';
    const known = status.models.map((m) => m.id);
    const legalCustom =
      !selected ||
      known.includes(selected) ||
      /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+$/.test(selected) ||
      /^(sonnet|opus|haiku|default)$/i.test(selected) ||
      known.length === 0;
    const base: AgentModelTestResult = {
      provider,
      model: selected || undefined,
      effort,
      models: status.models.map((m) => ({ id: m.id, displayName: m.displayName })),
      availability: status.availability,
      mode: 'availability',
      ok: false,
      detail: '',
    };
    const meta = status.models.find((m) => m.id === selected);
    const effortNote =
      effort && meta?.supportedEfforts?.length && !meta.supportedEfforts.includes(effort)
        ? ` (effort "${effort}" not in ${meta.supportedEfforts.join('/')})`
        : '';
    if (!legalCustom) {
      return { ...base, ok: false, detail: `Model "${selected}" is not in the built-in list and is not a valid provider/model id.` };
    }
    let free = /-free\b|\/free\b|free$/i.test(selected);
    if (!free && selected) {
      try {
        const cat = await this.catalog();
        free = cat.entries.some((e) => e.modelId === selected && e.free);
      } catch {
        // ignore catalog errors for availability check
      }
    }
    if (provider === 'opencode' && free && selected) {
      const live = await this.runOpencodeLiveTest(selected);
      return { ...base, ok: live.ok, mode: 'live', detail: live.detail };
    }
    return {
      ...base,
      ok: true,
      mode: 'availability',
      detail: `Availability OK · ${status.version ? 'v' + status.version : 'installed'} · model ${selected || '(CLI default)'}${effortNote}. Live inference skipped (not a free-tier headless runtime; avoids paid/Subscription quota).`,
    };
  }

  private async runOpencodeLiveTest(modelId: string): Promise<{ ok: boolean; detail: string }> {
    const bin = defaultFindBin('opencode');
    if (!bin) return { ok: false, detail: 'opencode CLI not found.' };
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-oc-test-'));
    for (const d of ['data', 'state', 'cache', 'config']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
    const target = resolveWindowsShim(bin);
    const env = {
      ...process.env,
      XDG_DATA_HOME: path.join(tmp, 'data'),
      XDG_STATE_HOME: path.join(tmp, 'state'),
      XDG_CACHE_HOME: path.join(tmp, 'cache'),
      XDG_CONFIG_HOME: path.join(tmp, 'config'),
    };
    try {
      const res = await new Promise<{ stdout: string; stderr: string; code: number | null }>((resolve) => {
        try {
          const child = execFile(
            target.bin,
            [...target.prefixArgs, 'run', 'Reply with the single token OK', '-m', modelId, '--format', 'json'],
            { cwd: tmp, windowsHide: true, timeout: 45000, maxBuffer: 4 * 1024 * 1024, env, shell: target.shell },
            (err, stdout, stderr) => {
              const code =
                err && typeof (err as NodeJS.ErrnoException).code === 'number'
                  ? ((err as unknown as { code: number }).code as number)
                  : err
                  ? 1
                  : 0;
              resolve({ stdout: stdout ?? '', stderr: stderr ?? '', code });
            }
          );
          child.on('error', (e) => resolve({ stdout: '', stderr: e.message, code: null }));
        } catch (e) {
          resolve({ stdout: '', stderr: e instanceof Error ? e.message : String(e), code: null });
        }
      });
      const combined = `${res.stdout}\n${res.stderr}`;
      const errMatch =
        combined.match(/"error"\s*:\s*\{[\s\S]*?"message"\s*:\s*"([^"]+)"/) ||
        combined.match(/getaddrinfo[^\n"\\]*/) ||
        combined.match(/ENOTFOUND[^\s"\\]*/);
      const textMatch = combined.match(/"type"\s*:\s*"text"[\s\S]*?"text"\s*:\s*"([^"]+)"/);
      if (res.code === 0 && textMatch && !errMatch) {
        return { ok: true, detail: `Live OK · response: "${textMatch[1].slice(0, 80)}"` };
      }
      const errText = errMatch
        ? errMatch[1] || errMatch[0]
        : (res.stderr || res.stdout || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      return { ok: false, detail: `Live inference failed: ${errText || 'exit ' + res.code}` };
    } finally {
      try {
        fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6 });
      } catch {
        // ignore temp cleanup
      }
    }
  }

  private annotate(status: AgentProviderStatus): AgentProviderStatus {
    const desc = getRuntimeDescriptor(status.provider as string);
    if (!desc) return status;
    const available = status.installed && (status.loggedIn || status.models.some((m) => m.id));
    return {
      ...status,
      runtimeId: desc.id,
      protocol: status.protocol ?? desc.protocol,
      modelProvider: status.modelProvider ?? desc.modelProvider,
      modelSource: status.modelSource ?? (status.models.length ? 'discovered' : 'none'),
      availability: status.availability ?? (!status.installed ? 'missing' : available ? 'available' : 'installed'),
      authKnown: status.authKnown ?? status.installed,
      turnSupported: status.turnSupported ?? desc.turnSupport === 'native',
      installHint: status.installHint ?? desc.installHint,
      docsUrl: status.docsUrl ?? desc.docsUrl,
    };
  }
}
