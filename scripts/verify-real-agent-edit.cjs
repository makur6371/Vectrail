#!/usr/bin/env node
/**
 * REAL model-driven multi-turn editing acceptance (no Electron UI, isolated data).
 *
 * Uses the product's AgentSessionManager + real Vectrail MCPServer + the real
 * OpenCode CLI adapter with a confirmed FREE-tier OpenCode model. It never touches
 * the user's projects, credentials or global config (isolated XDG + temp cache).
 *
 * Flow: seed a trial project -> real model turn 1 (add_solid) -> real model turn 2
 *       on the same session (add_title) -> undo -> write revision evidence log.
 *
 * Usage: npm run build:main && node scripts/verify-real-agent-edit.cjs
 * Override model with VT_REAL_MODEL (default: opencode/deepseek-v4.1-flash-free).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-real-agent-'));
process.env.VECTRAIL_CACHE_DIR = cacheDir;

const { ProjectStore } = require('../dist-electron/main/state.js');
const { MCPServer } = require('../dist-electron/main/mcp/server.js');
const { AgentConnectorPlugin } = require('../dist-electron/main/plugins/agent-connector/service.js');
const { AgentSessionManager } = require('../dist-electron/main/magic/agentSessionManager.js');

const model = process.env.VT_REAL_MODEL || 'opencode/deepseek-v4.1-flash-free';
const log = { startedAt: new Date().toISOString(), provider: 'opencode', model, cacheDir, turns: [] };
const hash = (p) => crypto.createHash('sha1').update(JSON.stringify(p)).digest('hex').slice(0, 12);
const brief = (s) =>
  s.items
    .filter((i) => i.kind === 'assistant')
    .map((i) => i.text)
    .join('\n')
    .slice(0, 700);
const toolsOf = (s) =>
  s.items.filter((i) => i.kind === 'tool').map((i) => ({ name: i.toolName, status: i.status }));
const errsOf = (s) => s.items.filter((i) => i.kind === 'error').map((i) => i.message);

async function main() {
  const store = new ProjectStore();
  const mcp = new MCPServer(store);
  mcp.start(0);
  for (let i = 0; i < 100 && !mcp.listeningPort; i++) await new Promise((r) => setTimeout(r, 50));
  log.mcpPort = mcp.listeningPort;

  // Isolated mode: a private OpenCode profile so this acceptance never reads
  // or writes the user's real OpenCode state. `autoApprove` is an explicit
  // per-turn opt-in (the product default is off).
  const plugin = new AgentConnectorPlugin(undefined, undefined, { opencodeMode: 'isolated' });
  await plugin.init();
  const manager = new AgentSessionManager(store, mcp, plugin);

  // Seed a minimal trial project so the model edits an existing timeline.
  await mcp.handleRpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'add_solid', arguments: { color: '#101820', start: 0, duration: 2, track: 'V1' } },
  });
  log.revision = { initial: hash(store.project), clips: store.project.clips.length };
  console.log('SEED', JSON.stringify(log.revision));

  const p1 =
    'Use the vectrail MCP tools: call add_solid once to add a solid color clip (#1A2B3C) on track V1 at 0s for 4s. Then reply with one short sentence.';
  const s1 = await manager.sendTurn({ provider: 'opencode', prompt: p1, selectedClipIds: [], model, autoApprove: true });
  log.turns.push({
    turn: 1,
    sessionId: s1.id,
    externalSessionId: s1.externalSessionId,
    status: s1.status,
    draft: s1.draft,
    clips: store.project.clips.length,
    revision: hash(store.project),
    assistant: brief(s1),
    tools: toolsOf(s1),
    errors: errsOf(s1),
  });
  console.log('TURN1', JSON.stringify(log.turns[0]).slice(0, 1000));

  const p2 =
    'Use the vectrail MCP tools: call add_title once to add a text title "Episode 01" on track V2 at 0.5s for 2.5s. Then reply with one short sentence.';
  const s2 = await manager.sendTurn({ sessionId: s1.id, provider: 'opencode', prompt: p2, selectedClipIds: [], model, autoApprove: true });
  log.turns.push({
    turn: 2,
    sessionId: s2.id,
    sameSession: s2.id === s1.id,
    externalSessionId: s2.externalSessionId,
    reusedExternalSession: Boolean(s1.externalSessionId && s2.externalSessionId === s1.externalSessionId),
    status: s2.status,
    draft: s2.draft,
    clips: store.project.clips.length,
    revision: hash(store.project),
    assistant: brief(s2),
    tools: toolsOf(s2),
    errors: errsOf(s2),
  });
  console.log('TURN2', JSON.stringify(log.turns[1]).slice(0, 1000));

  const beforeUndo = { clips: store.project.clips.length, canUndo: store.snapshot().canUndo, revision: hash(store.project) };
  let undoOk = false;
  try {
    undoOk = Boolean(store.undo());
  } catch (e) {
    log.undoError = String(e);
  }
  log.undo = {
    ok: undoOk,
    before: beforeUndo,
    after: { clips: store.project.clips.length, revision: hash(store.project) },
  };
  console.log('UNDO', JSON.stringify(log.undo));

  log.finishedAt = new Date().toISOString();
  const logPath = path.join(process.cwd(), 'verify-real-agent-edit.log.json');
  fs.writeFileSync(logPath, JSON.stringify(log, null, 2));
  console.log('LOG', logPath);
  try {
    mcp.stop();
  } catch {
    // ignore
  }

  // Edits may replace/merge clips, so judge by the real project revision hash.
  const t1Edited = log.turns[0].revision !== log.revision.initial;
  const t2Edited = log.turns[1].revision !== log.turns[0].revision;
  const ok = t1Edited && t2Edited && log.undo.ok;
  console.log('RESULT', ok ? 'PASS' : 'INCOMPLETE', JSON.stringify({ t1Edited, t2Edited, undo: log.undo.ok }));
  process.exit(ok ? 0 : 2);
}

main().catch((e) => {
  console.error('FATAL', e);
  try {
    fs.writeFileSync('verify-real-agent-edit.log.json', JSON.stringify({ ...log, fatal: String(e) }, null, 2));
  } catch {
    // ignore
  }
  process.exit(1);
});
