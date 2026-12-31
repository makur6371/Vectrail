import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProjectStore } from '../src/main/state';
import { setAutoSaveEnabled } from '../src/main/settings';
import { callMCPTool, registerHighlightClipperForMcp } from '../src/main/mcp/tools';
import { HighlightClipperService } from '../src/main/plugins/highlight-clipper/service';
import { makeClipsForAsset } from '../src/shared/project';
import { AgentSessionManager } from '../src/main/magic/agentSessionManager';
import { AgentConnectorPlugin } from '../src/main/plugins/agent-connector/service';
import { MCPServer } from '../src/main/mcp/server';
import { openDesignPresets, openDesignCodeMotionSpec } from '../src/shared/openDesignPresets';
import { importVerifiedIosFiles } from '../src/main/plugins/ios-import/service';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { AdapterTurnRequest, AdapterTurnResult } from '../src/main/magic/cliAdapters';

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const solid = (store: ProjectStore, start = 0) =>
  callMCPTool('add_solid', { color: '#223344', start, duration: 1, track: 'V1' }, store, 'QA');

describe('Vectrail 2.0 draft transaction safety', () => {
  let tmp: string;
  let prevCache: string | undefined;
  let prevDisableRecovery: string | undefined;
  const stores: ProjectStore[] = [];
  const newStore = () => { const store = new ProjectStore(); stores.push(store); return store; };
  const clone = (store: ProjectStore) => { const draft = store.createDraftClone(); stores.push(draft); return draft; };

  beforeEach(() => {
    prevCache = process.env.VECTRAIL_CACHE_DIR;
    prevDisableRecovery = process.env.VECTRAIL_DISABLE_RECOVERY;
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-draft-safety-'));
    process.env.VECTRAIL_CACHE_DIR = path.join(tmp, 'cache');
    delete process.env.VECTRAIL_DISABLE_RECOVERY;
    setAutoSaveEnabled(true);
  });

  afterEach(() => {
    registerHighlightClipperForMcp(null);
    for (const store of stores.splice(0)) store.dispose();
    if (prevCache === undefined) delete process.env.VECTRAIL_CACHE_DIR;
    else process.env.VECTRAIL_CACHE_DIR = prevCache;
    if (prevDisableRecovery === undefined) delete process.env.VECTRAIL_DISABLE_RECOVERY;
    else process.env.VECTRAIL_DISABLE_RECOVERY = prevDisableRecovery;
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  });

  it('does not autosave or replace recovery before commit, and explicit commit saves correctly', async () => {
    const live = newStore();
    await solid(live);
    const file = live.saveToFile(path.join(tmp, 'project.vectrail'));
    const bytes = fs.readFileSync(file);

    // Recovery state belongs to the live project, not the clone. Leave a real
    // recovery record and verify that a nested draft cannot clear or replace it.
    live.mutate((p) => { p.exportName = 'live recovery'; });
    await wait(1300);
    const recovery = path.join(tmp, 'cache', 'Recovery', 'autosave-recovery.json');
    const draft = clone(live);
    const nested = clone(draft);
    // The live timer is allowed to save its own pending edit. Freeze only the
    // live timers after the recovery record is written; the draft clocks still run.
    live.dispose();
    const recoveryBytes = fs.readFileSync(recovery);
    await solid(nested, 2);
    nested.clearRecoverySnapshot();
    expect(nested.restoreRecoverySnapshot()).toBe(false);
    expect(nested.getRecoveryInfo()).toBeNull();
    await expect(callMCPTool('save_project', { path: file }, nested)).rejects.toThrow(/uncommitted/i);
    expect(() => nested.saveToFile(file)).toThrow(/uncommitted/i);
    expect(() => nested.openFromFile(file)).toThrow(/draft/i);
    expect(() => nested.exportPortableProject(path.join(tmp, 'portable'))).toThrow(/uncommitted/i);
    expect(fs.existsSync(path.join(tmp, 'portable'))).toBe(false);
    await wait(3200);
    expect(live.project.clips).toHaveLength(1);
    expect(nested.project.clips).toHaveLength(2);
    expect(fs.readFileSync(file)).toEqual(bytes);
    expect(fs.readFileSync(recovery)).toEqual(recoveryBytes);
    nested.dispose();
    expect(fs.readFileSync(file)).toEqual(bytes); // discard
    live.commitMagicProject(nested.project, 'explicit commit');
    live.saveToFile(); // same persistence path used by the editor
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).clips).toHaveLength(2);
    expect(live.undo()).toBe(true);
    expect(live.project.clips).toHaveLength(1);
  }, 15000);

  it('routes the real highlight plugin to the draft, not its registered live store', async () => {
    const live = newStore();
    const asset = { id: 'qa-asset', name: 'synthetic.mp4', path: path.join(tmp, 'synthetic.mp4'),
      kind: 'video' as const, duration: 12, width: 640, height: 360, fps: 30, hasAudio: false };
    live.project.assets.push(asset);
    live.project.clips.push(...makeClipsForAsset(live.project, asset, 0, live.project.videoTracks[0].id, live.project.audioTracks[0].id));
    live.transcripts[asset.id] = { duration: 12, words: Array.from({length: 12},
      (_, i) => ({ start: i * 0.6, end: i * 0.6 + 0.4, text: i === 11 ? 'ending.' : 'word' })) };
    const service = new HighlightClipperService(live);
    service.init();
    registerHighlightClipperForMcp(service);
    const draft = clone(live);
    await callMCPTool('find_highlights', { asset_id: asset.id, min_duration: 4, max_duration: 12, max_clips: 1, apply_to_timeline: true }, draft);
    expect(live.project.clips).toHaveLength(1);
    expect(live.undoStack).toHaveLength(0);
    expect(draft.project.clips).toHaveLength(2);
    expect(draft.undoStack).toHaveLength(1);
    draft.transcripts[asset.id].words[0].text = 'new';
    expect(live.transcripts[asset.id].words[0].text).toBe('word');
  });

  it('blocks file, network, global-plugin and replay side effects through direct, MCP and batch execution', async () => {
    const live = newStore();
    await solid(live);
    const draft = clone(live);
    const file = path.join(tmp, 'should-not-exist.vectrail');
    for (const name of [
      'save_project', 'export', 'export_nle_project', 'export_captions', 'download_media',
      'resolve_media_link', 'import_media_link', 'list_media_import_tasks', 'note_media',
      'generate_voiceover', 'translate_captions', 'rembg_cutout', 'replay_actions',
    ]) {
      await expect(callMCPTool(name, { path: file }, draft)).rejects.toThrow(/uncommitted editing draft/i);
    }
    await expect(callMCPTool('apply_template', { template_id: 'any', use_rembg: true }, draft)).rejects.toThrow(/uncommitted editing draft/i);
    const mcp = new MCPServer(live);
    const scope = mcp.setMagicDraft(draft);
    const response = await mcp.handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'save_project', arguments: { path: file } } }, 'mock', scope.token);
    mcp.closeMagicDraft(scope.token);
    expect(response?.result).toMatchObject({ isError: true });
    const blocks = await callMCPTool('run_mcp_batch', { steps: [{ tool: 'add_solid', args: { color: '#223344', start: 2, duration: 1, track: 'V1' } }, { tool: 'save_project', args: { path: file } }] }, draft);
    const result = JSON.parse((blocks[0] as { text: string }).text);
    expect(result.ok).toBe(false);
    expect(result.completed_steps).toBe(1);
    expect(result.results[1].error).toMatch(/uncommitted editing draft/i);
    expect(fs.existsSync(file)).toBe(false);
    expect(live.project.clips).toHaveLength(1);
    expect(draft.project.clips).toHaveLength(2);
  });

  it('keeps real resource preview/apply staging and failed iPhone import out of live recovery', async () => {
    const live = newStore();
    await solid(live);
    const file = live.saveToFile(path.join(tmp, 'resource.vectrail'));
    const original = fs.readFileSync(file);
    live.mutate(p => { p.exportName = 'keep this recovery'; });
    await wait(1300);
    live.dispose();
    const recoveryPath = path.join(tmp, 'cache', 'Recovery', 'autosave-recovery.json');
    const recovery = fs.readFileSync(recoveryPath);
    const draft = clone(live);

    // Native catalog resource (not arbitrary code) reaches its real executor.
    const applied = await callMCPTool('apply_editing_resource', {
      resource_id: 'solid', start: 2, parameters: { duration: 1, primary: '#002244' },
    }, draft);
    expect(JSON.parse((applied[0] as { text: string }).text).ok).toBe(true);
    expect(draft.project.clips).toHaveLength(2);
    expect(live.project.clips).toHaveLength(1);
    const preview = await callMCPTool('preview_editing_resource', {
      resource_id: 'solid', start: 4, parameters: { duration: 1, primary: '#334455' },
    }, draft);
    expect(preview.some(block => block.type === 'image')).toBe(true);
    expect(draft.project.clips).toHaveLength(2);

    // A real FFmpeg-generated image is probed, then the import's final project
    // assertion fails. The private staging clone must not overwrite recovery.
    const png = path.join(tmp, 'verified.png');
    await promisify(execFile)(FFMPEG_BIN, ['-v','error','-f','lavfi','-i','color=red:s=64x64','-frames:v','1','-threads','1',png], { windowsHide: true });
    await expect(importVerifiedIosFiles(live, [{
      id: 'verified', path: png, name: 'verified.png', size: fs.statSync(png).size,
    }], () => false)).rejects.toThrow(/Project changed/i);
    await wait(1400);
    expect(fs.readFileSync(recoveryPath)).toEqual(recovery);
    expect(fs.readFileSync(file)).toEqual(original);
    expect(live.project.assets).toHaveLength(0);
    expect(live.project.clips).toHaveLength(1);
  }, 25000);

  it('allows only known resource IDs and typed parameters; trusted motion presets treat markup as text', async () => {
    const live = newStore();
    const draft = clone(live);
    for (const args of [
      { resource_id: 'plugin:arbitrary-code', start: 0 },
      { resource_id: 'solid', start: 0, parameters: { html: '<script>QA_SENTINEL()</script>' } },
      { resource_id: 'solid', start: 0, parameters: { imagePath: 'user-private-file.txt' } },
      { resource_id: 'solid', start: 0, parameters: { primary: 'url(https://example.invalid)' } },
      { resource_id: 'solid', start: 0, parameters: { duration: -1 } },
      { resource_id: openDesignPresets[0].id, start: 0, html: '<script>QA_SENTINEL()</script>' },
    ]) {
      await expect(callMCPTool('apply_editing_resource', args, draft)).rejects.toThrow();
    }
    expect(draft.project.clips).toHaveLength(0);
    expect(openDesignPresets.length).toBeGreaterThan(0);
    // Every bundled OpenDesign family is a fixed source-code builder. Include
    // dangerous-looking input as text only and assert it never introduces HTML.
    const injected = '</script><script>QA_SENTINEL()</script><img src=x onerror=QA_SENTINEL()>';
    for (const preset of openDesignPresets) {
      const spec = openDesignCodeMotionSpec({ presetId:preset.id, title:injected, subtitle:injected, accentColor:'#334455', duration:1 }, 640,360,30);
      expect(spec.html, preset.id).not.toContain('</script><script>QA_SENTINEL()');
      expect(spec.html, preset.id).not.toContain('<img src=x onerror=QA_SENTINEL()>');
      expect(spec.html?.match(/<script(?:\s[^>]*)?>/gi)?.length, preset.id).toBe(1);
      expect(spec.html?.match(/<\/script>/gi)?.length, preset.id).toBe(1);
    }
  });

  it('cancels an actual manager turn after waiting longer than the autosave interval, and leaves the real project byte-identical', async () => {
    const live = newStore();
    await solid(live);
    const file = live.saveToFile(path.join(tmp, 'cancel.vectrail'));
    const original = fs.readFileSync(file);
    const mcp = new MCPServer(live);
    const connector = new AgentConnectorPlugin();
    await connector.init();
    const manager = new AgentSessionManager(live, mcp, connector);
    let didEdit!: () => void;
    const edited = new Promise<void>((resolve) => { didEdit = resolve; });
    manager.setAdapterOverride('codex', {
      id: 'codex',
      discoverStatus: async () => ({
        provider: 'codex', installed: true, loggedIn: true, models: [],
        discoveryStatus: 'ready', checkedAt: Date.now(),
      }),
      runTurn: async (req: AdapterTurnRequest) => {
        const response = await mcp.handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call',
          params: { name: 'add_solid', arguments: { color: '#00FF44', start: 2, duration: 1, track: 'V1' } } }, 'mock', fs.readFileSync(req.mcpDraftCapabilityFile!, 'utf8'));
        expect(response?.result).toMatchObject({ isError: false });
        didEdit();
        return await new Promise<AdapterTurnResult>((resolve) => {
          req.signal.addEventListener('abort', () => resolve({ ok: false, cancelled: true, summary: 'Stopped' }), { once: true });
        });
      },
    });
    const turn = manager.sendTurn({ provider: 'codex', prompt: 'mock edit, wait for cancel', selectedClipIds: [], reviewBeforeCommit: true });
    await edited;
    await wait(3200);
    expect(fs.readFileSync(file)).toEqual(original);
    expect(manager.cancelActiveRun()).toBe(true);
    const cancelled = await turn;
    expect(cancelled.items.some((item) => item.kind === 'cancelled')).toBe(true);
    expect(live.project.clips).toHaveLength(1);
    expect(fs.readFileSync(file)).toEqual(original);
    expect(live.getRecoveryInfo()).toBeNull();
    await connector.dispose();
  }, 15000);
});
