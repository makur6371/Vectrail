import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentSessionManager } from '../src/main/magic/agentSessionManager';
import { runMagicPrompt, cancelMagicRun } from '../src/main/magic/agentConnect';
import { ProjectStore } from '../src/main/state';
import { getCacheDir } from '../src/main/engine/ffmpeg';
import { allProviderMeta, providerLabel } from '../src/shared/agentRuntimes';
import type { AgentSession } from '../src/shared/agentTypes';

describe('Retired Local pseudo-agent boundary', () => {
  let cache: string;
  let oldCache: string | undefined;
  let store: ProjectStore;
  beforeEach(() => {
    oldCache = process.env.VECTRAIL_CACHE_DIR;
    cache = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-local-retirement-'));
    process.env.VECTRAIL_CACHE_DIR = cache;
    store = new ProjectStore();
  });
  afterEach(() => {
    store.dispose();
    if (oldCache === undefined) delete process.env.VECTRAIL_CACHE_DIR;
    else process.env.VECTRAIL_CACHE_DIR = oldCache;
    fs.rmSync(cache, { recursive: true, force: true });
  });
  it('does not advertise or create Local; both old and current IPC dispatch functions reject before project mutation', async () => {
    const manager = new AgentSessionManager(store);
    const original = JSON.stringify(store.project);
    expect(allProviderMeta().map(p => p.id)).not.toContain('local');
    expect(providerLabel('local')).toBe('Local (retired)');
    expect(await manager.discoverProvider('local')).toMatchObject({ installed: false, loggedIn: false, turnSupported: false, models: [] });
    expect(await manager.discoverAllProviders()).not.toHaveProperty('local');
    expect(() => manager.createSession('local')).toThrow(/retired/);
    await expect(manager.sendTurn({ provider: 'local', prompt: 'undo', selectedClipIds: [] })).rejects.toThrow(/retired/);
    for (const prompt of ['undo', '导出', 'zoom in']) {
      await expect(runMagicPrompt(prompt, 'local', store, [])).rejects.toThrow(/retired/);
    }
    expect(cancelMagicRun()).toBe(false);
    expect(manager.listSessions()).toEqual([]);
    expect(JSON.stringify(store.project)).toBe(original);
  });
  it('preserves historical project, transcript and draft evidence without changing account, resending or committing an old draft', async () => {
    const saved = path.join(cache, 'historical.vectrail');
    store.saveToFile(saved);
    const before = fs.readFileSync(saved, 'utf8');
    const draft = { status: 'previewing' as const, summary: 'Existing draft evidence', changedClips: 2, changedAssets: 1, runId: 'old-run' };
    const old: AgentSession = {
      id: 'legacy-local', title: 'Historical edit', provider: 'local', model: 'local-beat-planner', projectKey: store.sessionProjectKey,
      status: 'idle', createdAt: 1, updatedAt: 2,
      items: [
        { id: 'u', kind: 'user', text: 'Original user request', timestamp: 1 },
        { id: 'a', kind: 'assistant', text: 'Original rule response', timestamp: 2, streaming: false },
      ],
      draft,
    };
    const sessionPath = path.join(getCacheDir('AgentSessions'), 'sessions.json');
    fs.mkdirSync(path.dirname(sessionPath), { recursive: true });
    fs.writeFileSync(sessionPath, JSON.stringify([old]));
    const persistedBefore = fs.readFileSync(sessionPath, 'utf8');
    const manager = new AgentSessionManager(store);
    const loaded = manager.getSession(old.id)!;
    expect(loaded.provider).toBe('local');
    expect(loaded.items).toEqual(old.items);
    expect(loaded.draft).toEqual({ ...draft, status: 'discarded' });
    for (const provider of ['local', 'cloud', 'codex', 'pi'] as const) {
      await expect(manager.sendTurn({ sessionId: old.id, provider, prompt: 'Do not replay', selectedClipIds: [] })).rejects.toThrow(/retired/);
    }
    expect(manager.commitDraft(old.id).ok).toBe(false);
    expect(manager.getSession(old.id)?.items).toEqual(old.items);
    expect(fs.readFileSync(sessionPath, 'utf8')).toBe(persistedBefore);
    expect(fs.readFileSync(saved, 'utf8')).toBe(before);
  });
});
