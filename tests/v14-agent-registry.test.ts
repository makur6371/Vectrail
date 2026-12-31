import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  defaultFindBin,
  probeRuntime,
  type RegistryProbeDeps,
} from '../src/main/magic/agentRegistry';
import { AgentSessionManager } from '../src/main/magic/agentSessionManager';
import { AgentConnectorPlugin } from '../src/main/plugins/agent-connector/service';
import { CliRuntimeAdapter } from '../src/main/magic/cliAdapters';
import { MCPServer } from '../src/main/mcp/server';
import { ProjectStore } from '../src/main/state';
import {
  AGENT_RUNTIMES,
  allProviderMeta,
  getRuntimeDescriptor,
  providerLabel,
} from '../src/shared/agentRuntimes';
import type { AgentProviderStatus } from '../src/shared/agentTypes';

/** Deterministic subprocess stub keyed off the executable + args. */
function stubRunner(): (bin: string, args: string[], timeoutMs: number) => Promise<{ stdout: string; stderr: string; code: number | null }> {
  return async (bin, args) => {
    const joined = `${bin} ${args.join(' ')}`;
    if (args.includes('--version')) return { stdout: '1.2.3-test\n', stderr: '', code: 0 };
    if (joined.includes('providers') || joined.includes(' list')) return { stdout: '—  0 credentials\n', stderr: '', code: 0 };
    if (args.includes('models')) return { stdout: 'opencode/alpha-free\nopencode/beta-free\n', stderr: '', code: 0 };
    return { stdout: '', stderr: '', code: 0 };
  };
}

function stubDeps(installedBins: Record<string, string>): RegistryProbeDeps {
  return {
    findBin: (name) => installedBins[name],
    runner: stubRunner(),
    now: () => 1_700_000_000_000,
    probeTimeoutMs: 500,
  };
}

async function enabledConnector(probeDeps: RegistryProbeDeps): Promise<AgentConnectorPlugin> {
  const connector = new AgentConnectorPlugin(probeDeps);
  await connector.init();
  return connector;
}

const throwingAdapter: CliRuntimeAdapter = {
  id: 'codex',
  discoverStatus: async () => {
    throw new Error('simulated app-server crash');
  },
  runTurn: async () => ({ ok: false, summary: 'noop' }),
};

const healthyAdapter: CliRuntimeAdapter = {
  id: 'claude',
  discoverStatus: async () => ({
    provider: 'claude',
    installed: true,
    loggedIn: true,
    authSummary: 'oauth_token',
    currentModel: 'claude-test',
    models: [{ id: 'claude-test', displayName: 'Claude Test', isDefault: true, source: 'discovered' }],
    discoveryStatus: 'ready',
    checkedAt: 1,
  }),
  runTurn: async () => ({ ok: true, summary: 'ok' }),
};

describe('Vectrail v2.0 Agent Runtime Registry', () => {
  it('exposes a unique, well-formed runtime table plus built-ins', () => {
    const ids = AGENT_RUNTIMES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of AGENT_RUNTIMES) {
      expect(r.binNames.length).toBeGreaterThan(0);
      expect(r.installHint.length).toBeGreaterThan(0);
      expect(r.docsUrl.startsWith('http')).toBe(true);
      expect(r.modelProvider.length).toBeGreaterThan(0);
    }
    // All priority runtimes from the handoff are present.
    for (const expected of ['codex', 'claude', 'pi', 'workbuddy', 'minimax', 'cortex', 'antigravity', 'opencode']) {
      expect(getRuntimeDescriptor(expected)).toBeTruthy();
    }
    const meta = allProviderMeta();
    expect(meta.map((m) => m.id)).toEqual(
      expect.arrayContaining(['codex', 'claude', 'pi', 'workbuddy', 'minimax', 'cortex', 'antigravity', 'opencode', 'cloud'])
    );
    expect(meta.map((m) => m.id)).not.toContain('local');
    // Native turn adapters exist for Codex/Claude/OpenCode/Pi; the remaining
    // runtimes are honestly discovery-only.
    expect(getRuntimeDescriptor('codex')!.turnSupport).toBe('native');
    expect(getRuntimeDescriptor('claude')!.turnSupport).toBe('native');
    expect(getRuntimeDescriptor('pi')!.turnSupport).toBe('native');
    for (const id of ['workbuddy', 'minimax', 'cortex', 'antigravity']) {
      expect(getRuntimeDescriptor(id)!.turnSupport).toBe('discovery');
    }
    expect(getRuntimeDescriptor('opencode')!.turnSupport).toBe('native');
    expect(providerLabel('opencode')).toBe('OpenCode');
    expect(providerLabel('cloud')).toBe('Cloud AI');
  });

  it('reports a missing runtime honestly (install hint, availability, no fake models)', async () => {
    const desc = getRuntimeDescriptor('workbuddy')!;
    const status = await probeRuntime(desc, { findBin: () => undefined, now: () => 5 });
    expect(status.installed).toBe(false);
    expect(status.availability).toBe('missing');
    expect(status.discoveryStatus).toBe('error');
    expect(status.models).toEqual([]);
    expect(status.modelSource).toBe('none');
    expect(status.discoveryError).toContain('not found');
    expect(status.discoveryError).toContain(desc.installHint);
    expect(status.turnSupported).toBe(false);
    expect(status.runtimeId).toBe('workbuddy');
  });

  it('parses a real opencode-style handshake into available status with runtime/model-provider separation', async () => {
    const desc = getRuntimeDescriptor('opencode')!;
    const status = await probeRuntime(desc, stubDeps({ opencode: '/fake/opencode' }));
    expect(status.installed).toBe(true);
    expect(status.availability).toBe('available');
    expect(status.modelSource).toBe('discovered');
    expect(status.models.map((m) => m.id)).toEqual(['opencode/alpha-free', 'opencode/beta-free']);
    // runtime is opencode (ACP) while models may come from many providers — separated fields.
    expect(status.runtimeId).toBe('opencode');
    expect(status.protocol).toBe('acp');
    expect(status.modelProvider).toContain('multi-provider');
    expect(status.authKnown).toBe(true);
    expect(status.loggedIn).toBe(false);
    expect(status.authSummary).toContain('No credentials');
    expect(status.version).toBe('1.2.3-test');
  });

  it('distinguishes "installed but unverified" from "available" for runtimes without a model probe', async () => {
    const desc = getRuntimeDescriptor('workbuddy')!;
    const status = await probeRuntime(desc, stubDeps({ codebuddy: '/fake/codebuddy' }));
    expect(status.installed).toBe(true);
    expect(status.availability).toBe('installed');
    expect(status.modelSource).toBe('none');
    expect(status.models).toEqual([]);
    expect(status.authKnown).toBe(false);
    expect(status.authSummary).toContain('not probed');
  });

  it('never throws when the runner or PATH lookup explodes (fault isolation)', async () => {
    const desc = getRuntimeDescriptor('opencode')!;
    const viaThrowingRunner = await probeRuntime(desc, {
      findBin: () => '/fake/opencode',
      runner: async () => {
        throw new Error('spawn EACCES');
      },
      now: () => 1,
      probeTimeoutMs: 100,
    });
    expect(viaThrowingRunner.installed).toBe(true);
    expect(viaThrowingRunner.discoveryStatus).toBe('ready');
    // models couldn't be probed -> honest error, still installed (not faked available)
    expect(viaThrowingRunner.availability).toBe('installed');

    const viaThrowingFind = await probeRuntime(desc, {
      findBin: () => {
        throw new Error('PATH corrupted');
      },
    });
    expect(viaThrowingFind.installed).toBe(false);
    expect(viaThrowingFind.availability).toBe('missing');
  });

  describe('session manager discovery sweep', () => {
    let tmpCache: string;
    let prevCache: string | undefined;

    beforeEach(() => {
      prevCache = process.env.VECTRAIL_CACHE_DIR;
      tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-v14-registry-'));
      process.env.VECTRAIL_CACHE_DIR = tmpCache;
    });

    afterEach(() => {
      if (prevCache === undefined) delete process.env.VECTRAIL_CACHE_DIR;
      else process.env.VECTRAIL_CACHE_DIR = prevCache;
      fs.rmSync(tmpCache, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    });

    it('discovers every provider, isolates a crashing runtime, and keeps honest statuses', async () => {
      const store = new ProjectStore();
      const mcp = new MCPServer(store);
      const manager = new AgentSessionManager(
        store,
        mcp,
        await enabledConnector(stubDeps({ pi: '/fake/pi', opencode: '/fake/opencode', codebuddy: '/fake/codebuddy' }))
      );
      manager.setAdapterOverride('codex', throwingAdapter);
      manager.setAdapterOverride('claude', healthyAdapter);

      const all = (await manager.discoverAllProviders(true)) as Record<string, AgentProviderStatus>;

      expect(all.local).toBeUndefined();
      // Every advertised provider is present, no matter what one runtime does.
      for (const meta of allProviderMeta()) {
        expect(all[meta.id]).toBeTruthy();
      }
      // The crashing runtime is isolated into an error status rather than rejecting the sweep.
      expect(all.codex.discoveryStatus).toBe('error');
      expect(all.codex.discoveryError).toContain('simulated app-server crash');
      // Healthy native adapter is annotated with runtime/model-provider separation.
      expect(all.claude.availability).toBe('available');
      expect(all.claude.runtimeId).toBe('claude');
      expect(all.claude.turnSupported).toBe(true);
      // Registry-probed installed runtime.
      expect(all.opencode.availability).toBe('available');
      expect(all.opencode.models).toHaveLength(2);
      expect(all.opencode.runtimeId).toBe('opencode');
      // Registry-probed installed-but-unverified runtime.
      expect(all.workbuddy.availability).toBe('installed');
      // Missing runtime stays honest.
      expect(all.minimax.availability).toBe('missing');
    });

    it('refuses to fake a turn for discovery-only runtimes', async () => {
      const store = new ProjectStore();
      const mcp = new MCPServer(store);
      const manager = new AgentSessionManager(store, mcp, await enabledConnector(stubDeps({ codebuddy: '/fake/codebuddy' })));
      await expect(
        manager.sendTurn({ provider: 'workbuddy', prompt: 'trim the clip', selectedClipIds: [] })
      ).rejects.toThrow(/discovery only/);
      // No session should have been mutated by the rejected turn.
      expect(manager.listSessions(true)).toHaveLength(0);
    });
  });

  // Opt-in: spawns a real external CLI, so it is skipped in the normal suite to
  // keep runs deterministic. Enable with VECTRAIL_REAL_HANDSHAKE=1.
  it.skipIf(process.env.VECTRAIL_REAL_HANDSHAKE !== '1')('real-handshakes an installed third-party CLI (opencode) without any paid model call', async () => {
    const desc = getRuntimeDescriptor('opencode')!;
    if (!defaultFindBin('opencode')) {
      // Environment lacks opencode; record as skipped rather than a false pass.
      console.warn('[v14-agent-registry] opencode not installed — real handshake skipped');
      return;
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-opencode-probe-'));
    for (const d of ['data', 'state', 'cache', 'config']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
    const prev = {
      data: process.env.XDG_DATA_HOME,
      state: process.env.XDG_STATE_HOME,
      cache: process.env.XDG_CACHE_HOME,
      config: process.env.XDG_CONFIG_HOME,
    };
    process.env.XDG_DATA_HOME = path.join(tmp, 'data');
    process.env.XDG_STATE_HOME = path.join(tmp, 'state');
    process.env.XDG_CACHE_HOME = path.join(tmp, 'cache');
    process.env.XDG_CONFIG_HOME = path.join(tmp, 'config');
    try {
      const status = await probeRuntime(desc, { probeTimeoutMs: 20000 });
      expect(status.installed).toBe(true);
      expect(status.runtimeId).toBe('opencode');
      expect(status.protocol).toBe('acp');
      expect(status.version).toBeTruthy();
      if (status.models.length > 0) {
        // Live CLI listed real (free-tier) models — genuine handshake + discovery.
        expect(status.modelSource).toBe('discovered');
        expect(status.availability).toBe('available');
      } else {
        // If the sandbox blocks the probe, we must stay honest instead of faking availability.
        expect(status.discoveryError).toBeTruthy();
        expect(status.availability).toBe('installed');
      }
    } finally {
      const restore = (k: keyof typeof prev, env: string) => {
        if (prev[k] === undefined) delete process.env[env];
        else process.env[env] = prev[k] as string;
      };
      restore('data', 'XDG_DATA_HOME');
      restore('state', 'XDG_STATE_HOME');
      restore('cache', 'XDG_CACHE_HOME');
      restore('config', 'XDG_CONFIG_HOME');
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    }
  }, 90_000);
});
