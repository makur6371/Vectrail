import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { MCPServer } from '../src/main/mcp/server';
import { ProjectStore } from '../src/main/state';
import {
  buildTemplateFromProject,
  compileTemplateExecutionPrompt,
  EDITING_TEMPLATES,
  findEditingTemplate,
} from '../src/shared/editingTemplates';
import { planLocalMagic } from '../src/shared/localMagic';

const execFileAsync = promisify(execFile);

describe('Non-Watered-Down Template Blueprints & Fast Batch MCP', () => {
  let tmpDir: string;
  let talkVideo: string;
  let brollImg: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-tpl-test-'));
    talkVideo = path.join(tmpDir, 'speaker.mp4');
    brollImg = path.join(tmpDir, 'broll.png');
    await execFileAsync(FFMPEG_BIN, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=#2563EB:s=640x360:d=3.6:r=24',
      '-f',
      'lavfi',
      '-i',
      'sine=f=330:d=3.6',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      talkVideo,
    ]);
    await execFileAsync(FFMPEG_BIN, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=#F59E0B:s=640x360:d=1',
      '-frames:v',
      '1',
      brollImg,
    ]);
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('ensures every built-in template defines a full blueprint and compiles rich execution instructions', () => {
    expect(EDITING_TEMPLATES.length).toBeGreaterThanOrEqual(11);
    for (const tpl of EDITING_TEMPLATES) {
      expect(tpl.blueprint, `Missing blueprint on template ${tpl.id}`).toBeDefined();
      const bp = tpl.blueprint!;
      expect(bp.stylePhilosophy.length).toBeGreaterThan(20);
      expect(bp.stylePhilosophyZh.length).toBeGreaterThan(15);
      expect(bp.tracks.length).toBeGreaterThanOrEqual(2);
      expect(bp.requiredAssets.length).toBeGreaterThanOrEqual(1);
      expect(bp.steps.length).toBeGreaterThanOrEqual(3);
      expect(bp.qaChecklist.length).toBeGreaterThanOrEqual(2);
      const compiled = compileTemplateExecutionPrompt(tpl, 'zh');
      expect(compiled).toContain(`[TEMPLATE:${tpl.id}]`);
      expect(findEditingTemplate(compiled)?.id).toBe(tpl.id);
    }
  });

  it('executes explainer-board-4stage and oral-seven-mnemonics with full multi-track structure in localMagic', async () => {
    const store = new ProjectStore();
    const imported = await store.importFiles([talkVideo, brollImg]);
    const speakerAsset = imported[0];
    store.transcripts[speakerAsset.id] = {
      duration: 3.6,
      words: [
        { start: 0.2, end: 0.8, text: '核心秘诀' },
        { start: 0.8, end: 1.5, text: '一定要记住' },
        { start: 1.9, end: 2.5, text: '千万别踩坑' },
        { start: 2.6, end: 3.4, text: '直接看效果' },
      ],
    };

    const boardTpl = findEditingTemplate('explainer-board-4stage')!;
    const boardRes = planLocalMagic(compileTemplateExecutionPrompt(boardTpl, 'zh'), {
      project: store.project,
      pointers: { playhead: 0, selected: [] },
      clipAnalyses: {},
      musicAnalyses: {},
      transcripts: store.transcripts,
      waveforms: {},
    });
    expect(boardRes.changed).toBe(true);
    const bpProj = boardRes.nextProject!;
    expect(bpProj.width).toBe(1080);
    expect(bpProj.height).toBe(1920);
    expect(bpProj.videoTracks.length).toBeGreaterThanOrEqual(3);
    expect(bpProj.clips.some((c) => c.mask?.shape === 'circle' && (c.mask.borderWidth ?? 0) >= 6)).toBe(true);
    expect(bpProj.clips.some((c) => c.kind === 'text' && c.text?.entrance === 'typewriter')).toBe(true);
    expect(bpProj.clips.some((c) => (c.effects?.vignette ?? 0) > 0.2)).toBe(true);
    expect(bpProj.captions?.preset).toBe('editorialMix');

    const rulesTpl = findEditingTemplate('oral-seven-mnemonics')!;
    const rulesRes = planLocalMagic(compileTemplateExecutionPrompt(rulesTpl, 'en'), {
      project: store.project,
      pointers: { playhead: 0, selected: [] },
      clipAnalyses: {},
      musicAnalyses: {},
      transcripts: store.transcripts,
      waveforms: {},
    });
    expect(rulesRes.changed).toBe(true);
    const rpProj = rulesRes.nextProject!;
    expect(rpProj.viewerGuides).toBe('safeZone');
    expect(rpProj.clips.some((c) => (c.transform?.keyframes?.length ?? 0) >= 4)).toBe(true);
    expect(rpProj.captions?.preset).toBe('viralPill');

    const captured = buildTemplateFromProject(bpProj, { name: 'Captured 4Stage' });
    expect(captured.blueprint).toBeDefined();
    expect(captured.skillIds.length).toBeGreaterThanOrEqual(4);
  });

  it('supports run_mcp_batch ($prev chaining), list/get/apply_template, and composite get_frame for masks', async () => {
    const store = new ProjectStore();
    const mcp = new MCPServer(store);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const res = await mcp.handleRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      const payload = res?.result as {
        isError?: boolean;
        content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
      };
      if (payload.isError) throw new Error(payload.content[0]?.text ?? 'MCP tool error');
      return payload.content;
    };

    const templates = JSON.parse((await call('list_templates'))[0].text ?? '[]') as Array<{
      id: string;
      has_blueprint: boolean;
    }>;
    expect(templates.length).toBeGreaterThanOrEqual(11);
    expect(templates.every((t) => t.has_blueprint)).toBe(true);

    await call('import_media', { paths: [talkVideo] });
    const tplDetail = JSON.parse((await call('get_template', { id: 'explainer-board-4stage', locale: 'zh' }))[0].text ?? '{}') as {
      required_check: Array<{ kind: string; satisfied: boolean }>;
      compiled_prompt: string;
    };
    expect(tplDetail.required_check.find((r) => r.kind === 'video')?.satisfied).toBe(true);
    expect(tplDetail.compiled_prompt).toContain('[TEMPLATE:explainer-board-4stage]');

    // Apply full template via MCP (materializes real PNG explainer board + procedural SFX WAVs + QA)
    const applied = JSON.parse(
      (await call('apply_template', { template_id: 'explainer-board-4stage', render_motion: false }))[0].text ?? '{}'
    ) as {
      ok: boolean;
      audit_issues: number;
      tracks: { video: number; audio: number };
    };
    expect(applied.ok).toBe(true);
    expect(applied.audit_issues).toBe(0);
    expect(applied.tracks.video).toBeGreaterThanOrEqual(3);
    expect(applied.tracks.audio).toBeGreaterThanOrEqual(2);
    expect(store.project.assets.some((a) => a.name.includes('board-xuan_paper'))).toBe(true);
    expect(store.project.assets.some((a) => a.name.includes('sfx-'))).toBe(true);

    // Undo restores cleanly in 1 atomic step
    expect(store.undo()).toBe(true);
    expect(store.project.clips).toHaveLength(0);

    // Fast multi-step execution in ONE round-trip via run_mcp_batch with $prev chaining
    const batchRes = JSON.parse(
      (
        await call('run_mcp_batch', {
          steps: [
            { tool: 'add_explainer_board', args: { style: 'blackboard', start: 0, duration: 3, track: 'V1' } },
            { tool: 'set_clip_effects', args: { clip_id: '$prev.id', vignette: 0.4, grain: 0.2 } },
            { tool: 'add_title', args: { text: 'Batch Title', start: 0.2, duration: 2.0, track: 'V2', entrance: 'slideLeft' } },
            { tool: 'add_sfx', args: { kind: 'whoosh', start: 0.2, track: 'A2' } },
          ],
        })
      )[0].text ?? '{}'
    ) as {
      ok: boolean;
      completed_steps: number;
      results: Array<{ ok: boolean; tool: string }>;
    };
    expect(batchRes.ok).toBe(true);
    expect(batchRes.completed_steps).toBe(4);
    const boardClip = store.project.clips.find((c) => c.kind === 'image');
    expect(boardClip?.effects?.vignette).toBeCloseTo(0.4, 2);
    expect(store.project.clips.some((c) => c.kind === 'text' && c.text?.string === 'Batch Title')).toBe(true);
    expect(store.project.clips.some((c) => c.kind === 'audio')).toBe(true);

    // Verify get_frame renders composite for single masked/effected clip cleanly
    store.mutate((d) => {
      d.clips = boardClip ? [{ ...boardClip, mask: { shape: 'circle', x: 0.5, y: 0.5, width: 0.6, height: 0.6, feather: 0.02, borderWidth: 6, borderColor: '#FFFFFF' } }] : [];
    });
    const frameOut = await call('get_frame', { time: 0.5 });
    expect(frameOut[0]?.type).toBe('image');
    expect(frameOut[1]?.text).toContain('Composited frame');

    // Smoke-verify every single built-in template executes via apply_template cleanly with 0 audit issues
    for (const tpl of EDITING_TEMPLATES) {
      store.mutate((d) => {
        d.clips = [];
      });
      const res = JSON.parse(
        (await call('apply_template', { template_id: tpl.id, render_motion: false }))[0].text ?? '{}'
      ) as { ok: boolean; template_id: string; audit_issues: number; clip_count: number };
      expect(res.ok, `Template ${tpl.id} failed`).toBe(true);
      expect(res.template_id).toBe(tpl.id);
      expect(res.clip_count).toBeGreaterThanOrEqual(1);
      expect(res.audit_issues).toBe(0);
    }
  }, 45000);
});
