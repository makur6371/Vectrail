#!/usr/bin/env node
/**
 * Reproducible, zero-cost agent auto-discovery / real-handshake check.
 *
 * It runs the *product* runtime registry (dist-electron/main/magic/agentRegistry.js)
 * against every advertised runtime. Only side-effect-free probe commands are used
 * (--version, `models`, `providers list`), so it never calls a paid model.
 *
 * Usage: npm run build:main && node scripts/verify-agent-handshake.cjs
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { AgentConnectorPlugin } = require('../dist-electron/main/plugins/agent-connector/service.js');
const { AGENT_RUNTIMES } = require('../dist-electron/shared/agentRuntimes.js');

async function main() {
  // Give CLIs a writable data/state area so they don't fail on their own log dir.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-handshake-'));
  for (const d of ['data', 'state', 'cache', 'config']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
  process.env.XDG_DATA_HOME = path.join(tmp, 'data');
  process.env.XDG_STATE_HOME = path.join(tmp, 'state');
  process.env.XDG_CACHE_HOME = path.join(tmp, 'cache');
  process.env.XDG_CONFIG_HOME = path.join(tmp, 'config');

  // Disabled (default) behavior: no probing, honest refusal.
  const offPlugin = new AgentConnectorPlugin();
  const offStatus = await offPlugin.discover('opencode');
  console.log(`\n[disabled by default] opencode discovery -> status=${offStatus.discoveryStatus} error="${offStatus.discoveryError}"`);
  console.log(`[disabled by default] runtimeMeta.length=${offPlugin.runtimeMeta().length} (no enumeration)`);

  // Enabled plugin: real discovery + real Magpie catalog (read-only, no model inference).
  const plugin = new AgentConnectorPlugin();
  await plugin.init();
  const all = await plugin.discoverAll(true);
  const rows = [];
  for (const desc of AGENT_RUNTIMES) {
    const status = all[desc.id];
    rows.push({
      id: desc.id,
      label: desc.label,
      modelProvider: status.modelProvider,
      protocol: status.protocol,
      turn: status.turnSupported ? 'native' : 'discovery',
      installed: status.installed,
      version: status.version || '-',
      availability: status.availability,
      models: status.models.length,
      auth: status.authSummary || '-',
    });
  }

  console.log('\nRuntime auto-discovery (registry probe, no model inference):\n');
  console.table(rows);

  const catalog = await plugin.catalog();
  console.log(`\nReal model catalog via Magpie gateway (source=${catalog.source}, entries=${catalog.entries ? catalog.entries.length : 0}):`);
  if (catalog.error) console.log(`  (catalog note: ${catalog.error})`);
  for (const e of (catalog.entries || []).slice(0, 12)) {
    console.log(`  - [${e.runtimeId || e.agent}] ${e.modelId}${e.free ? '  (free)' : ''}`);
  }

  console.log('\nSample real model IDs discovered from OpenCode (free tier):');
  const oc = all['opencode'];
  for (const m of oc.models.slice(0, 8)) console.log(`  - ${m.id}`);
  console.log(
    `\nOpenCode: installed=${oc.installed} availability=${oc.availability} models=${oc.models.length} (runtime≠model-provider: ${oc.modelProvider})`
  );
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6 });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
