import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentSessionManager } from '../src/main/magic/agentSessionManager';
import { AdapterTurnRequest, AdapterTurnResult, CliRuntimeAdapter } from '../src/main/magic/cliAdapters';
import { MCPServer } from '../src/main/mcp/server';
import { ProjectStore } from '../src/main/state';
import type { AgentProviderStatus, AgentSessionEvent } from '../src/shared/agentTypes';
import { AgentConnectorPlugin } from '../src/main/plugins/agent-connector/service';

async function createEnabledAgentManager(store: ProjectStore, mcp: MCPServer): Promise<AgentSessionManager> {
  const connector = new AgentConnectorPlugin();
  await connector.init();
  return new AgentSessionManager(store, mcp, connector);
}

function createMockAdapter(
  id: 'codex' | 'claude',
  handlers: {
    discover?: () => Promise<AgentProviderStatus>;
    runTurn: (req: AdapterTurnRequest) => Promise<AdapterTurnResult>;
  }
): CliRuntimeAdapter {
  return {
    id,
    discoverStatus:
      handlers.discover ??
      (async () => ({
        provider: id,
        installed: true,
        loggedIn: true,
        authSummary: id === 'codex' ? 'ChatGPT · Plus' : 'oauth_token',
        currentModel: id === 'codex' ? 'gpt-5-codex' : 'claude-sonnet-4-6',
        models: [
          {
            id: id === 'codex' ? 'gpt-5-codex' : 'claude-sonnet-4-6',
            displayName: id === 'codex' ? 'GPT-5 Codex' : 'Claude Sonnet 4.6',
            isDefault: true,
            supportedEfforts: ['low', 'medium', 'high'],
            source: 'discovered',
          },
        ],
        discoveryStatus: 'ready',
        checkedAt: Date.now(),
      })),
    runTurn: handlers.runTurn,
  };
}

describe('Vectrail v1.4 Native Agent Session Manager', () => {
  let tmpCache: string;
  let prevCacheEnv: string | undefined;

  beforeEach(() => {
    prevCacheEnv = process.env.VECTRAIL_CACHE_DIR;
    tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-v14-agent-test-'));
    process.env.VECTRAIL_CACHE_DIR = tmpCache;
  });

  afterEach(() => {
    if (prevCacheEnv === undefined) delete process.env.VECTRAIL_CACHE_DIR;
    else process.env.VECTRAIL_CACHE_DIR = prevCacheEnv;
    fs.rmSync(tmpCache, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  });

  it('keeps native chat history attached to the same project after an ordinary MCP first save', async () => {
    const store = new ProjectStore();
    const mcp = new MCPServer(store);
    const manager = new AgentSessionManager(store, mcp);
    const session = manager.createSession('cloud');
    const filename = path.join(tmpCache, 'save-session.vectrail');
    let sessionVisibleAtSnapshot = false;
    store.onChange(snap => {
      if (snap.filePath === filename) {
        sessionVisibleAtSnapshot = manager.listSessions().some(e => e.id === session.id);
      }
    });
    const reply = await mcp.handleRpc({
      jsonrpc: '2.0', id: 99, method: 'tools/call',
      params: { name: 'save_project', arguments: { path: filename } },
    }, 'qa');
    expect(reply).not.toHaveProperty('error');
    expect(manager.listSessions()[0]?.id).toBe(session.id);
    expect(manager.listSessions()[0]?.projectKey).toBe(filename);
    expect(sessionVisibleAtSnapshot).toBe(true);
    store.newProject();
    expect(manager.listSessions()).toHaveLength(0);
    store.openFromFile(filename);
    expect(manager.listSessions()[0]?.id).toBe(session.id);
    store.dispose();
  });

  it('runs two turns on the same session reusing externalSessionId and syncing timeline result refs', async () => {
    const store = new ProjectStore();
    const mcp = new MCPServer(store);
    const manager = await createEnabledAgentManager(store, mcp);
    const events: AgentSessionEvent[] = [];
    manager.onEvent((e) => events.push(e));

    const seenExternalIds: Array<string | undefined> = [];
    manager.setAdapterOverride(
      'codex',
      createMockAdapter('codex', {
        runTurn: async (req) => {
          seenExternalIds.push(req.externalSessionId);
          const extId = req.externalSessionId ?? 'thread-codex-101';
          req.callbacks.onExternalSessionId(extId);
          req.callbacks.onResolvedModel?.('gpt-5-codex');
          req.callbacks.onStage?.('thinking', 'Planning timeline edit');

          if (!req.externalSessionId) {
            // Turn 1: add a solid background clip via Vectrail MCP
            await mcp.handleRpc({
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: { name: 'add_solid', arguments: { color: '#1A2B3C', start: 0, duration: 4, track: 'V1' } },
            }, 'mock', fs.readFileSync(req.mcpDraftCapabilityFile!, 'utf8'));
            req.callbacks.onAssistantDelta('Added 4s background clip on V1.');
            return { ok: true, externalSessionId: extId, resolvedModel: 'gpt-5-codex', summary: 'Added 4s background clip on V1.' };
          }

          // Turn 2: add a title overlay on top of the existing clip
          await mcp.handleRpc({
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: 'add_title', arguments: { text: 'Episode 01', start: 0.5, duration: 2.5, track: 'V2' } },
          }, 'mock', fs.readFileSync(req.mcpDraftCapabilityFile!, 'utf8'));
          req.callbacks.onAssistantDelta('Added "Episode 01" title on V2.');
          return { ok: true, externalSessionId: extId, resolvedModel: 'gpt-5-codex', summary: 'Added "Episode 01" title on V2.' };
        },
      })
    );

    const status = await manager.discoverProvider('codex', true);
    expect(status.discoveryStatus).toBe('ready');
    expect(status.currentModel).toBe('gpt-5-codex');

    const s1 = await manager.sendTurn({
      provider: 'codex',
      prompt: 'Add a 4s dark blue solid on V1',
      selectedClipIds: [],
    });
    expect(seenExternalIds).toEqual([undefined]);
    expect(s1.externalSessionId).toBe('thread-codex-101');
    expect(store.project.clips).toHaveLength(1);
    expect(s1.draft.status).toBe('committed');

    const s2 = await manager.sendTurn({
      sessionId: s1.id,
      provider: 'codex',
      prompt: 'Overlay Episode 01 title at 0.5s',
      selectedClipIds: [],
    });
    expect(seenExternalIds).toEqual([undefined, 'thread-codex-101']);
    expect(s2.id).toBe(s1.id);
    expect(store.project.clips).toHaveLength(2);
    expect(store.project.clips.some((c) => c.kind === 'text' && c.text?.string === 'Episode 01')).toBe(true);

    const toolItems = s2.items.filter((i) => i.kind === 'tool');
    expect(toolItems).toHaveLength(2);
    expect(toolItems.some((t) => t.kind === 'tool' && t.resultRefs?.some((r) => r.kind === 'clip'))).toBe(true);
    expect(events.some((e) => e.type === 'draft_preview' && Boolean(e.draftProject))).toBe(true);

    // Reload manager from isolated disk cache and verify session & externalSessionId resume cleanly
    const reloaded = new AgentSessionManager(store, mcp);
    const persisted = reloaded.listSessions();
    expect(persisted).toHaveLength(1);
    expect(persisted[0].externalSessionId).toBe('thread-codex-101');
    expect(persisted[0].items.filter((i) => i.kind === 'user')).toHaveLength(2);
  });

  it('keeps project untouched on failure or cancellation even after partial MCP draft mutations', async () => {
    const store = new ProjectStore();
    const mcp = new MCPServer(store);
    const manager = await createEnabledAgentManager(store, mcp);

    manager.setAdapterOverride(
      'claude',
      createMockAdapter('claude', {
        runTurn: async (req) => {
          await mcp.handleRpc({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'add_solid', arguments: { color: '#222222', start: 0, duration: 2, track: 'V1' } },
          }, 'mock', fs.readFileSync(req.mcpDraftCapabilityFile!, 'utf8'));
          if (req.prompt.includes('FAIL_NOW')) {
            return { ok: false, summary: 'Simulated CLI error', error: 'Simulated CLI error: model quota reached' };
          }
          return await new Promise<AdapterTurnResult>((resolve) => {
            req.signal.addEventListener('abort', () => {
              resolve({ ok: false, cancelled: true, summary: 'Stopped.' });
            });
          });
        },
      })
    );

    const failedSession = await manager.sendTurn({
      provider: 'claude',
      prompt: 'FAIL_NOW',
      selectedClipIds: [],
    });
    expect(failedSession.status).toBe('error');
    expect(failedSession.items.some((i) => i.kind === 'error' && i.message.includes('model quota reached'))).toBe(true);
    expect(store.project.clips).toHaveLength(0);

    const turnPromise = manager.sendTurn({
      sessionId: failedSession.id,
      provider: 'claude',
      prompt: 'Wait for cancel',
      selectedClipIds: [],
    });
    await new Promise((r) => setTimeout(r, 40));
    expect(manager.cancelActiveRun(failedSession.id)).toBe(true);
    const cancelledSession = await turnPromise;
    expect(cancelledSession.status).toBe('idle');
    expect(cancelledSession.items.some((i) => i.kind === 'cancelled')).toBe(true);
    expect(store.project.clips).toHaveLength(0);
  });

  it('supports approval gate, draft review commit/discard/undo, concurrency lock, and honest discovery errors', async () => {
    const store = new ProjectStore();
    const mcp = new MCPServer(store);
    const manager = await createEnabledAgentManager(store, mcp);

    manager.setAdapterOverride(
      'codex',
      createMockAdapter('codex', {
        discover: async () => ({
          provider: 'codex',
          installed: true,
          loggedIn: false,
          models: [],
          discoveryStatus: 'error',
          discoveryError: 'Codex CLI is not signed in.',
          checkedAt: Date.now(),
        }),
        runTurn: async (req) => {
          const decision = await req.callbacks.requestApproval({
            requestId: 'apr-1',
            kind: 'command',
            title: 'Approve command execution',
            command: 'ffprobe -version',
            status: 'pending',
          });
          if (decision === 'declined') {
            return { ok: false, summary: 'User declined approval.', error: 'User declined approval.' };
          }
          await mcp.handleRpc({
            jsonrpc: '2.0',
            id: 10,
            method: 'tools/call',
            params: { name: 'add_solid', arguments: { color: '#334455', start: 0, duration: 3, track: 'V1' } },
          }, 'mock', fs.readFileSync(req.mcpDraftCapabilityFile!, 'utf8'));
          return { ok: true, externalSessionId: 'thread-apr', summary: 'Applied clip after approval.' };
        },
      })
    );

    const errStatus = await manager.discoverProvider('codex', true);
    expect(errStatus.discoveryStatus).toBe('error');
    expect(errStatus.models).toHaveLength(0);

    const pendingTurn = manager.sendTurn({
      provider: 'codex',
      prompt: 'Add clip with approval',
      selectedClipIds: [],
      reviewBeforeCommit: true,
    });
    await new Promise((r) => setTimeout(r, 30));

    // Concurrent write lock prevents a second turn from mutating the same project
    await expect(
      manager.sendTurn({
        provider: 'codex',
        prompt: 'Concurrent turn',
        selectedClipIds: [],
      })
    ).rejects.toThrow(/Another Agent run is currently editing/);

    expect(manager.resolveApproval(manager.listSessions()[0].id, 'apr-1', 'approved')).toBe(true);
    const reviewed = await pendingTurn;
    expect(reviewed.draft.status).toBe('previewing');
    expect(store.project.clips).toHaveLength(0);

    // Commit draft -> appears in real timeline and is undoable
    const commitRes = manager.commitDraft(reviewed.id);
    expect(commitRes.ok).toBe(true);
    expect(store.project.clips).toHaveLength(1);
    expect(store.undo()).toBe(true);
    expect(store.project.clips).toHaveLength(0);

    // Second draft -> test discard
    const pendingTurn2 = manager.sendTurn({
      sessionId: reviewed.id,
      provider: 'codex',
      prompt: 'Add another clip to discard',
      selectedClipIds: [],
      reviewBeforeCommit: true,
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(manager.resolveApproval(reviewed.id, 'apr-1', 'approved_session')).toBe(true);
    const reviewed2 = await pendingTurn2;
    expect(reviewed2.draft.status).toBe('previewing');
    expect(manager.discardDraft(reviewed.id).ok).toBe(true);
    expect(store.project.clips).toHaveLength(0);
  });

  it('exposes WorkspaceHome, AgentStudioPanel, and TitleBar mode switching cleanly', () => {
    const root = path.resolve(__dirname, '..');
    const titleBarSrc = fs.readFileSync(path.join(root, 'src/renderer/components/TitleBar.tsx'), 'utf8');
    expect(titleBarSrc).toContain('btn-mode-${m.id}');
    expect(titleBarSrc).toContain("id: 'home'");
    expect(titleBarSrc).toContain("id: 'edit'");
    expect(titleBarSrc).toContain("id: 'agent'");

    const agentPanelSrc = fs.readFileSync(path.join(root, 'src/renderer/components/AgentStudioPanel.tsx'), 'utf8');
    expect(agentPanelSrc).toContain('data-testid="agent-studio-panel"');
    expect(agentPanelSrc).toContain('<AgentConnectionPicker');
    expect(fs.readFileSync(path.join(root, 'src/renderer/components/AgentConnectionPicker.tsx'), 'utf8')).toContain('data-testid="agent-model-select"');
    expect(agentPanelSrc).toContain('data-testid="btn-agent-commit-draft"');

    const homeSrc = fs.readFileSync(path.join(root, 'src/renderer/components/WorkspaceHome.tsx'), 'utf8');
    expect(homeSrc).toContain('data-testid="workspace-home"');
    expect(homeSrc).toContain('data-testid="home-task-input"');
    expect(homeSrc).toContain('home-nav-plugins');

    const appSrc = fs.readFileSync(path.join(root, 'src/renderer/App.tsx'), 'utf8');
    expect(appSrc).toContain("return 'agent';");
    expect(appSrc).toContain('btn-agent-toggle-all-panels');
    expect(appSrc).toContain('btn-agent-toggle-timeline');
    expect(appSrc).toContain('toggleAllAgentEditPanels');
  });
});
