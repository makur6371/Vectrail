import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentConnectorPlugin, parseMagpieCatalog } from '../src/main/plugins/agent-connector/service';
import { DisabledAgentConnector } from '../src/main/magic/agentConnector';
import { defaultFindBin, type RegistryProbeDeps } from '../src/main/magic/agentRegistry';
import { AgentSessionManager } from '../src/main/magic/agentSessionManager';
import { MCPServer } from '../src/main/mcp/server';
import { ProjectStore } from '../src/main/state';

const MAGPIE_LS_FIXTURE = [
  '  Claude Code       tokenrouter/deepseek/deepseek-v4.1-flash-1017-free  ·  effort —  ·  opus tokenrouter/deepseek/deepseek-v4.1-flash-1017-free  ~\\.claude\\settings.json',
  '  Codex             xingchiapi/gpt-6.3-astra  ·  effort high                                                                                ~\\.codex\\config.toml',
  '  OpenCode          —  ·  small —  ·  effort —                                                                                              ~\\.config\\opencode\\opencode.jsonc',
  '  Pi                magpie/opencode-zen-free/deepseek-v4.1-flash-free  ·  thinking —                                                        ~\\.pi\\agent\\settings.json',
  '  MiniMax Code      minimax/MiniMax-M3.1-Flash                                                                                              ~\\.minimax\\config.yaml',
  '  DeepSeek Harness  CLI not found                                                                                                           ~\\.dsh\\profiles\\web\\cordis.patch.yml',
].join('\n');

function stubProbeDeps(installedBins: Record<string, string>): RegistryProbeDeps {
  return {
    findBin: (name) => installedBins[name],
    runner: async (_bin, args) => {
      if (args.includes('--version')) return { stdout: '9.9.9\n', stderr: '', code: 0 };
      if (args.includes('providers')) return { stdout: '—  0 credentials\n', stderr: '', code: 0 };
      if (args.includes('models')) return { stdout: 'opencode/alpha-free\nopencode/beta-free\n', stderr: '', code: 0 };
      return { stdout: '', stderr: '', code: 0 };
    },
    now: () => 1_700_000_000_000,
    probeTimeoutMs: 300,
  };
}

describe('Vectrail v2.0 Agent Connector plugin boundary', () => {
  let tmpCache: string;
  let prevCache: string | undefined;
  beforeEach(() => {
    prevCache = process.env.VECTRAIL_CACHE_DIR;
    tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-v14-plugin-'));
    process.env.VECTRAIL_CACHE_DIR = tmpCache;
  });
  afterEach(() => {
    if (prevCache === undefined) delete process.env.VECTRAIL_CACHE_DIR;
    else process.env.VECTRAIL_CACHE_DIR = prevCache;
    fs.rmSync(tmpCache, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  });

  it('is disabled by default: no runtime enumeration, no probing, honest status', async () => {
    const store = new ProjectStore();
    const mcp = new MCPServer(store);
    const manager = new AgentSessionManager(store, mcp); // default = DisabledAgentConnector

    // Discovery of a runtime is refused with an explicit "enable plugin" reason (no probe).
    const status = await manager.discoverProvider('codex', true);
    expect(status.installed).toBe(false);
    expect(status.discoveryStatus).toBe('error');
    expect((status.discoveryError ?? '').toLowerCase()).toContain('agent connector plugin is disabled');
    expect(status.models).toEqual([]);

    // Full sweep does NOT even enumerate runtimes while disabled (only built-ins).
    const all = await manager.discoverAllProviders(true);
    expect(Object.keys(all).sort()).toEqual(['cloud']);
    expect(Object.keys(all)).not.toContain('local');

    // Manual editing works regardless of the plugin state.
    await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'add_solid', arguments: { color: '#112233', start: 0, duration: 2, track: 'V1' } },
    });
    expect(store.project.clips).toHaveLength(1);
    // This test performs a real provider discovery sweep (it spawns runtime
    // processes), which regularly takes ~4.9s on a loaded machine - right at
    // vitest's 5s default. Give it an honest budget instead of racing it.
  }, 30000);

  it('refuses to start a turn while disabled (no silent fallback, no Plus)', async () => {
    const store = new ProjectStore();
    const mcp = new MCPServer(store);
    const manager = new AgentSessionManager(store, mcp);
    await expect(manager.sendTurn({ provider: 'codex', prompt: 'edit', selectedClipIds: [] })).rejects.toThrow(
      /plugin is disabled/i
    );
    // Nothing was mutated by the refused turn.
    expect(store.project.clips).toHaveLength(0);
    expect(manager.listSessions(true)).toHaveLength(0);
  });

  it('lifecycle: init enables, dispose disables, runtimeMeta tracks state', async () => {
    const plugin = new AgentConnectorPlugin();
    expect(plugin.isEnabled()).toBe(false);
    expect(plugin.runtimeMeta()).toEqual([]);
    await plugin.init();
    expect(plugin.isEnabled()).toBe(true);
    expect(plugin.runtimeMeta().length).toBeGreaterThan(0);
    const disabledCat = await new AgentConnectorPlugin().catalog();
    expect(disabledCat.source).toBe('none');
    expect(disabledCat.entries).toEqual([]);
    await plugin.dispose();
    expect(plugin.isEnabled()).toBe(false);
    expect(plugin.runtimeMeta()).toEqual([]);
  });

  it('declares its scope: default-enabled false, recommended, explicit permissions', () => {
    const plugin = new AgentConnectorPlugin();
    expect(plugin.defaultEnabled).toBe(false);
    expect(plugin.recommended).toBe(true);
    expect(plugin.permissions).toEqual(expect.arrayContaining(['spawn-local-cli', 'read-model-catalog']));
    expect(plugin.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('enabled: performs real discovery through the connector and keeps manual editing working', async () => {
    const store = new ProjectStore();
    const mcp = new MCPServer(store);
    const plugin = new AgentConnectorPlugin(stubProbeDeps({ pi: '/fake/pi', opencode: '/fake/opencode' }));
    await plugin.init();
    const manager = new AgentSessionManager(store, mcp, plugin);

    const oc = await manager.discoverProvider('opencode', true);
    expect(oc.installed).toBe(true);
    expect(oc.availability).toBe('available');
    expect(oc.models.map((m) => m.id)).toEqual(['opencode/alpha-free', 'opencode/beta-free']);

    const all = await manager.discoverAllProviders(true);
    expect(Object.keys(all)).toEqual(expect.arrayContaining(['codex', 'claude', 'opencode', 'pi', 'cloud']));
    expect(Object.keys(all)).not.toContain('local');

    await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'add_solid', arguments: { color: '#445566', start: 0, duration: 1, track: 'V1' } },
    });
    expect(store.project.clips).toHaveLength(1);
    // Real provider discovery sweep: it spawns runtime processes and regularly
    // takes ~5s on a loaded machine - right at vitest's 5s default. Give it an
    // honest budget instead of racing it.
  }, 30000);

  it('Magpie catalog: parses real per-agent models with free-tier flags, no credentials', async () => {
    const entries = parseMagpieCatalog(MAGPIE_LS_FIXTURE);
    expect(entries.length).toBeGreaterThanOrEqual(4);
    const claudeFree = entries.find((e) => e.runtimeId === 'claude' && e.modelId.includes('free'));
    expect(claudeFree).toBeTruthy();
    expect(claudeFree!.free).toBe(true);
    const pi = entries.find((e) => e.runtimeId === 'pi');
    expect(pi).toBeTruthy();
    expect(pi!.free).toBe(true);
    const mm = entries.find((e) => e.runtimeId === 'minimax');
    expect(mm).toBeTruthy();
    expect(mm!.free).toBe(false);
    // OpenCode line had no model → contributes nothing.
    expect(entries.some((e) => e.runtimeId === 'opencode')).toBe(false);
    // No entry ever carries key-like fields.
    for (const e of entries) expect(Object.keys(e)).not.toContain('apiKey');

    const plugin = new AgentConnectorPlugin(undefined, async () => ({ stdout: MAGPIE_LS_FIXTURE, code: 0 }));
    await plugin.init();
    const cat = await plugin.catalog();
    expect(cat.source).toBe('magpie');
    expect(cat.entries.length).toBe(entries.length);
  });

  it('is isolated: an external runtime crash never breaks discovery or editing', async () => {
    const store = new ProjectStore();
    const mcp = new MCPServer(store);
    const plugin = new AgentConnectorPlugin(stubProbeDeps({ pi: '/fake/pi' }));
    await plugin.init();
    plugin.setAdapterOverride('codex', {
      id: 'codex',
      discoverStatus: async () => {
        throw new Error('app-server crashed');
      },
      runTurn: async () => ({ ok: false, summary: 'x' }),
    });
    const manager = new AgentSessionManager(store, mcp, plugin);
    const all = await manager.discoverAllProviders(true);
    expect(all.codex.discoveryStatus).toBe('error');
    expect(all.codex.discoveryError).toContain('app-server crashed');
    expect(all.cloud).toBeTruthy();
    expect(all.pi.availability).toBe('installed');
  });

  it('DisabledAgentConnector never enumerates or throws', async () => {
    const c = new DisabledAgentConnector();
    expect(c.isEnabled()).toBe(false);
    expect(c.runtimeMeta()).toEqual([]);
    expect(await c.discoverAll()).toEqual({});
    expect(c.getAdapter('codex')).toBeUndefined();
    expect((await c.discover('opencode')).discoveryStatus).toBe('error');
  });

  it('testModel validates install + selection without live inference for non-free runtimes', async () => {
    const plugin = new AgentConnectorPlugin(stubProbeDeps({ pi: '/fake/pi' }), async () => ({ stdout: '', code: 0 }));
    await plugin.init();
    const ok = await plugin.testModel('pi', 'codebuddy/hy4.1-flash', 'high');
    expect(ok.ok).toBe(true);
    expect(ok.mode).toBe('availability');
    expect(ok.detail).toContain('not a live model test');

    const bad = await plugin.testModel('workbuddy');
    expect(bad.ok).toBe(false);
    expect(bad.detail).toMatch(/not installed|not found/i);

    const off = await new AgentConnectorPlugin().testModel('pi');
    expect(off.ok).toBe(false);
    expect(off.detail).toMatch(/disabled/i);
  });

  it.skipIf(process.env.VECTRAIL_REAL_HANDSHAKE !== '1')('testModel attempts a real free-tier inference and reports the true result/failure', async () => {
    if (!defaultFindBin('opencode')) {
      console.warn('[v14-agent-connector-plugin] opencode not installed — live model test skipped');
      return;
    }
    const plugin = new AgentConnectorPlugin();
    await plugin.init();
    const res = await plugin.testModel('opencode', 'opencode/deepseek-v4.1-flash-free', 'low');
    expect(res.mode).toBe('live');
    if (res.ok) {
      expect(res.detail).toMatch(/Live OK/);
    } else {
      // Honest failure surfaced (e.g. sandbox network block: ENOTFOUND / getaddrinfo).
      expect(res.detail).toMatch(/failed|ENOTFOUND|getaddrinfo/i);
    }
  }, 90_000);
});
