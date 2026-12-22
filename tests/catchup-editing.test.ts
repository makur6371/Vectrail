import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUILT_IN_LOOKS, bakeGradeLUT } from '../src/shared/colorGrade';
import {
  buildAssCaptionsDocument,
  buildCaptionBlocks,
  buildSrtCaptionsDocument,
  joinCaptionWords,
} from '../src/shared/captions';
import { buildCodeMotionHtml } from '../src/shared/codeMotionTemplates';
import { EDITING_SKILLS_32, EDITING_TEMPLATES } from '../src/shared/editingTemplates';
import { planLocalMagic } from '../src/shared/localMagic';
import { classifySpeechScript } from '../src/shared/speechRhythm';
import { createEmptyProject, makeClipsForAsset, splitClipsAt } from '../src/shared/project';
import {
  computePipLayoutTransform,
  normalizeCrop,
  removeTransformKeyframe,
  transformAt,
  upsertTransformKeyframe,
} from '../src/shared/zoomMove';
import { auditProjectCuts } from '../src/shared/transcriptEdit';
import { FFMPEG_BIN, FFPROBE_BIN } from '../src/main/engine/ffmpeg';
import { exportJianyingDraft } from '../src/main/engine/nleExport';
import { getMcpStdioTarget } from '../src/main/magic/agentConnect';
import { buildMcpSetupPrompt } from '../src/shared/mcpPrompt';
import { ProjectStore } from '../src/main/state';
import { MCPServer } from '../src/main/mcp/server';

const execFileAsync = promisify(execFile);

describe('Catch-up Foundational & Vertical Capabilities', () => {
  let tmpDir: string;
  let clipA: string;
  let clipB: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-catchup-'));
    process.env.VECTRAIL_CACHE_DIR = path.join(tmpDir, 'cache');
    clipA = path.join(tmpDir, 'clipA.mp4');
    clipB = path.join(tmpDir, 'clipB.mp4');

    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=640x360:rate=30:duration=2.5',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000:duration=2.5',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        clipA,
      ],
      { windowsHide: true }
    );
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'smptebars=size=640x360:rate=30:duration=2.5',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=523:sample_rate=48000:duration=2.5',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        clipB,
      ],
      { windowsHide: true }
    );
  }, 30000);

  afterAll(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Windows background warmup processes may briefly hold cache handles at teardown
    }
  });

  it('interpolates transform keyframes (scale, x, y, rotation, opacity) and shifts across clip splits', () => {
    let kfs = upsertTransformKeyframe(undefined, {
      time: 0,
      scale: 1,
      x: -0.2,
      y: 0,
      rotation: 0,
      opacity: 0.2,
      easing: 'linear',
    });
    kfs = upsertTransformKeyframe(kfs, {
      time: 2,
      scale: 2,
      x: 0.2,
      y: 0.1,
      rotation: 90,
      opacity: 1,
      easing: 'linear',
    });
    const mid = transformAt({ scale: 1, x: 0, y: 0, keyframes: kfs }, 1);
    expect(mid.scale).toBeCloseTo(1.5, 3);
    expect(mid.x).toBeCloseTo(0, 3);
    expect(mid.rotation).toBeCloseTo(45, 2);
    expect(mid.opacity).toBeCloseTo(0.6, 3);

    const proj = createEmptyProject();
    const asset = {
      id: 'v1',
      path: 'a.mp4',
      name: 'a.mp4',
      kind: 'video' as const,
      duration: 6,
      width: 1920,
      height: 1080,
      fps: 30,
      hasAudio: false,
    };
    proj.assets.push(asset);
    const [clip] = makeClipsForAsset(proj, asset, 0, proj.videoTracks[0].id, proj.audioTracks[0].id, 0, 4);
    clip.transform = { scale: 1, x: 0, y: 0, keyframes: kfs };
    proj.clips.push(clip);

    const [rightId] = splitClipsAt(proj, [clip.id], 1);
    const right = proj.clips.find((c) => c.id === rightId)!;
    expect(right.transform?.keyframes?.length).toBe(1);
    expect(right.transform?.keyframes?.[0].time).toBeCloseTo(1, 3);

    expect(removeTransformKeyframe(kfs, 0)?.length).toBe(1);
  });

  it('includes DJI D-Log M and HLG Rec.709 LUTs natively and builds ASS word-highlighted captions', () => {
    expect(BUILT_IN_LOOKS.some((l) => l.name === 'DJI D-Log M')).toBe(true);
    expect(BUILT_IN_LOOKS.some((l) => l.name === 'HLG to Rec.709')).toBe(true);
    const dlogLut = bakeGradeLUT({ look: 'DJI D-Log M', lookIntensity: 1 });
    expect(dlogLut?.length).toBe(32 * 32 * 32 * 4);

    const djiSkill = EDITING_SKILLS_32.find((s) => s.id === 'dji-log-normalize');
    expect(djiSkill?.vectrailSupport).toBe('native');

    const proj = createEmptyProject(1080, 1920, 30);
    const asset = {
      id: 'talk',
      path: 'talk.mp4',
      name: 'talk.mp4',
      kind: 'video' as const,
      duration: 4,
      width: 1080,
      height: 1920,
      fps: 30,
      hasAudio: true,
    };
    proj.assets.push(asset);
    const [vClip] = makeClipsForAsset(proj, asset, 0, proj.videoTracks[0].id, proj.audioTracks[0].id, 0, 4);
    vClip.captioned = true;
    proj.clips.push(vClip);
    proj.captions = { size: 72, position: 0.75, highlight: true, preset: 'viralPill' };
    const ass = buildAssCaptionsDocument(
      proj,
      {
        talk: {
          duration: 4,
          words: [
            { start: 0.1, end: 0.5, text: '你好' },
            { start: 0.55, end: 1.1, text: '世界' },
          ],
        },
      },
      { width: 1080, height: 1920 }
    );
    expect(ass).toContain('[V4+ Styles]');
    expect(ass).toContain('Dialogue:');
    expect(ass).toContain('\\fscx108');
  });

  it('assembles multi-clip beat-synced highlight cut even when a 3s clip is already on the timeline', () => {
    const proj = createEmptyProject(480, 864, 24);
    const a1 = {
      id: 'long12',
      path: '0.mp4',
      name: '0.mp4',
      kind: 'video' as const,
      duration: 12,
      width: 768,
      height: 1344,
      fps: 24,
      hasAudio: true,
    };
    const a2 = {
      id: 'short3',
      path: 'short.mp4',
      name: 'short.mp4',
      kind: 'video' as const,
      duration: 3.04,
      width: 480,
      height: 864,
      fps: 24,
      hasAudio: true,
    };
    proj.assets.push(a1, a2);
    const [existingV] = makeClipsForAsset(proj, a2, 0, proj.videoTracks[0].id, proj.audioTracks[0].id, 0, 3.04);
    proj.clips.push(existingV);

    const mkSamples = (dur: number) =>
      Array.from({ length: Math.max(2, Math.floor(dur * 2)) }, (_, i) => ({
        time: i * 0.5 + 0.1,
        luma: 0.45,
        sharpness: 120,
        motion: 0.15,
        color: 0.5,
        faces: 1,
      }));

    const res = planLocalMagic('Make a beat-synced highlight cut.', {
      project: proj,
      pointers: { playhead: 0, selected: [] },
      clipAnalyses: {
        long12: { duration: 12, samples: mkSamples(12) },
        short3: { duration: 3.04, samples: mkSamples(3.04) },
      },
      musicAnalyses: {},
      transcripts: {},
      waveforms: {},
    });
    expect(res.changed).toBe(true);
    const vClips = res.nextProject?.clips.filter((c) => c.kind === 'video') ?? [];
    expect(vClips.length).toBeGreaterThanOrEqual(3);
    expect(new Set(vClips.map((c) => c.assetID)).size).toBe(2);
  });

  it('exports keyframes, rotation, opacity, slideLeft transition, ASS captions, D-Log M LUT, and studio audio enhance via FFmpeg', async () => {
    const store = new ProjectStore();
    const mcp = new MCPServer(store);

    const imp = await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'import_media', arguments: { paths: [clipA, clipB] } },
    });
    const { imported } = JSON.parse(((imp?.result as { content: Array<{ text: string }> }).content[0]).text) as {
      imported: Array<{ id: string }>;
    };
    const [idA, idB] = imported.map((x) => x.id);

    await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'add_clip', arguments: { asset_id: idA, start: 0, duration: 2 } },
    });
    await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'add_clip', arguments: { asset_id: idB, start: 2, duration: 2 } },
    });

    const vClips = store.project.clips.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start);
    const aClips = store.project.clips.filter((c) => c.kind === 'audio').sort((a, b) => a.start - b.start);

    // Transcript + viralPill ASS captions
    store.transcripts[idA] = {
      duration: 2.5,
      words: [
        { start: 0.1, end: 0.6, text: '测试' },
        { start: 0.7, end: 1.4, text: '爆款字幕' },
      ],
    };
    await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'set_captions', arguments: { clip_ids: [vClips[0].id], preset: 'viralPill', highlight: true } },
    });

    // Keyframes + rotation + opacity + D-Log M + slideLeft transition + Studio audio enhance
    await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'set_transform',
        arguments: {
          clip_id: vClips[0].id,
          keyframes: [
            { time: 0, scale: 0.9, x: -0.05, y: 0, rotation: -8, opacity: 0.8, easing: 'smooth' },
            { time: 1.5, scale: 1.15, x: 0.05, y: 0, rotation: 8, opacity: 1.0, easing: 'smooth' },
          ],
        },
      },
    });
    await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'set_grade', arguments: { clip_id: vClips[0].id, look: 'DJI D-Log M' } },
    });
    await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'set_transition', arguments: { clip_id: vClips[1].id, kind: 'slideLeft', duration: 0.4 } },
    });
    await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'set_audio', arguments: { clip_id: aClips[0].id, enhance: 'studio' } },
    });

    await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 40,
      method: 'tools/call',
      params: {
        name: 'set_captions',
        arguments: { clip_ids: [vClips[0].id], max_chars: 18, emphasis_words: ['爆款'] },
      },
    });

    const frameRes = await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 41,
      method: 'tools/call',
      params: { name: 'get_frame', arguments: { time: 0.9 } },
    });
    const frameImg = (frameRes?.result as { content: Array<{ type: string; data?: string }> }).content[0];
    expect(frameImg.type).toBe('image');
    expect((frameImg.data ?? '').length).toBeGreaterThan(2000);

    const srtPath = path.join(tmpDir, 'out.srt');
    const srtRes = await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 42,
      method: 'tools/call',
      params: { name: 'export_captions', arguments: { format: 'srt', output_path: srtPath } },
    });
    expect((srtRes?.result as { isError: boolean }).isError).toBe(false);
    const srtText = fs.readFileSync(srtPath, 'utf8');
    expect(srtText).toContain('测试爆款字幕');

    const assPath = path.join(tmpDir, 'out.ass');
    const assRes = await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 43,
      method: 'tools/call',
      params: { name: 'export_captions', arguments: { format: 'ass', output_path: assPath } },
    });
    expect((assRes?.result as { isError: boolean }).isError).toBe(false);
    expect(fs.readFileSync(assPath, 'utf8')).toContain('\\1c&H002BE8FF');

    const jy = exportJianyingDraft(store.project, 'Catchup Draft', path.join(tmpDir, 'jy-draft'), store.transcripts);
    const draftJson = JSON.parse(fs.readFileSync(jy.files[0], 'utf8')) as {
      tracks: Array<{ id: string; segments: Array<{ clip?: { alpha: number; rotation: number } }> }>;
    };
    expect(draftJson.tracks[0].segments[0].clip?.alpha).toBeDefined();
    expect(draftJson.tracks.some((t) => t.id === 'captions-track' && t.segments.length > 0)).toBe(true);

    const expRes = await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'export', arguments: { name: 'catchup-final', height: 360, quality: 'web', wait: true } },
    });
    const expInfo = JSON.parse(((expRes?.result as { content: Array<{ text: string }> }).content[0]).text) as {
      status: string;
      file: string;
      error?: string;
    };
    expect(expInfo.error).toBeUndefined();
    expect(expInfo.status).toBe('done');
    expect(fs.existsSync(expInfo.file)).toBe(true);

    const { stdout } = await execFileAsync(
      FFPROBE_BIN,
      ['-v', 'quiet', '-print_format', 'json', '-show_format', expInfo.file],
      { windowsHide: true }
    );
    const fmt = (JSON.parse(stdout) as { format: { duration: string } }).format;
    expect(Number(fmt.duration)).toBeGreaterThan(2.5);
  }, 60000);

  it('handles Chinese punctuation splitting, smart CJK spacing, emphasis words, and bilingual two-line SRT/ASS', () => {
    const proj = createEmptyProject(1080, 1920, 30);
    const asset = {
      id: 'cjk',
      path: 'cjk.mp4',
      name: 'cjk.mp4',
      kind: 'video' as const,
      duration: 6,
      width: 1080,
      height: 1920,
      fps: 30,
      hasAudio: true,
    };
    proj.assets.push(asset);
    const [vClip] = makeClipsForAsset(proj, asset, 0, proj.videoTracks[0].id, proj.audioTracks[0].id, 0, 6);
    vClip.captioned = true;
    proj.clips.push(vClip);
    proj.captions = {
      size: 64,
      position: 0.78,
      highlight: true,
      preset: 'viralPill',
      maxCharsPerLine: 18,
      emphasisWords: ['核心'],
    };

    const transcripts = {
      cjk: {
        duration: 6,
        words: [
          { start: 0.1, end: 0.4, text: '这' },
          { start: 0.42, end: 0.8, text: '是' },
          { start: 0.82, end: 1.2, text: '核心。' },
          { start: 1.25, end: 1.6, text: '第二句' },
          { start: 1.62, end: 2.0, text: '来了' },
        ],
      },
    };

    const blocks = buildCaptionBlocks(proj, transcripts);
    expect(blocks.length).toBe(2);
    expect(joinCaptionWords(blocks[0].words)).toBe('这是核心。');
    expect(joinCaptionWords(blocks[1].words)).toBe('第二句来了');

    proj.captionFixes = {
      cjk: [
        { start: 0.1, text: '这是核心\nThis is the core', merged: false },
        { start: 0.42, merged: true },
        { start: 0.82, merged: true },
      ],
    };
    const biBlocks = buildCaptionBlocks(proj, transcripts);
    expect(joinCaptionWords(biBlocks[0].words)).toContain('\n');
    const ass = buildAssCaptionsDocument(proj, transcripts, { width: 1080, height: 1920 });
    expect(ass).toContain('\\N{\\fs');
    const srt = buildSrtCaptionsDocument(proj, transcripts);
    expect(srt).toContain('00:00:00,');
    expect(srt).toContain('This is the core');
  });

  it('computes safe-zone PiP, split-screen, and expanded audit_cuts checks + fixes', () => {
    expect(EDITING_SKILLS_32.some((s) => s.vectrailSupport === 'planned')).toBe(false);

    const splitL = computePipLayoutTransform('split_left', 1920, 1080, 1920, 1080);
    expect(splitL.scale).toBe(1);
    expect(splitL.x).toBe(-0.25);
    expect(splitL.cropLeft).toBeGreaterThan(0.2);
    expect(splitL.cropRight).toBeGreaterThan(0.2);

    const corner = computePipLayoutTransform('corner_br', 1080, 1920, 1920, 1080);
    expect(corner.cornerRadius).toBeGreaterThan(0.1);
    // Corner PiP in 9:16 keeps bottom clear of captions / Reels chrome (y < 0.25)
    expect(corner.y).toBeLessThan(0.25);

    const clamped = normalizeCrop({ cropLeft: 0.7, cropRight: 0.7, cropTop: -0.2, cropBottom: 0.2 });
    expect(clamped.left + clamped.right).toBeLessThanOrEqual(0.9001);
    expect(clamped.top).toBe(0);

    const p = createEmptyProject();
    p.width = 1080;
    p.height = 1920;
    p.fps = 30;
    const logAsset = {
      id: 'dlog1',
      path: 'DJI_001_D-Log_M.mp4',
      name: 'DJI_001_D-Log_M.mp4',
      kind: 'video' as const,
      duration: 4,
      width: 1920,
      height: 1080,
      fps: 30,
      hasAudio: true,
    };
    p.assets.push(logAsset);
    const clips = makeClipsForAsset(p, logAsset, 0, p.videoTracks[0].id, p.audioTracks[0].id, 0, 3);
    clips[1].gainDB = 8;
    p.clips.push(...clips);
    p.captions = { size: 58, position: 0.88, highlight: true };

    const report = auditProjectCuts(p, {});
    expect(report.safeZoneCount).toBe(1);
    expect(report.logGradeCount).toBe(1);
    expect(report.clippingRiskCount).toBe(1);
  });

  it('runs Wave 3 AI editing MCP primitives (B-Roll, PiP, J-Cut, ChromaKey, Stabilize, Acoustic Silence, MultiCam) & FFmpeg export', async () => {
    // Create green-screen overlay clip and a clip with real audio silence for acoustic detection
    const greenClip = path.join(tmpDir, 'green_pip.mp4');
    const silentSpeechClip = path.join(tmpDir, 'speech_with_gap.mp4');
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=0x00ff00:s=640x360:r=30:duration=2.0',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=660:sample_rate=48000:duration=2.0',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        greenClip,
      ],
      { windowsHide: true }
    );
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=0x1e3a8a:s=640x360:r=30:duration=2.6',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000:duration=0.8',
        '-f',
        'lavfi',
        '-i',
        'anullsrc=r=48000:cl=stereo:d=1.0',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=520:sample_rate=48000:duration=0.8',
        '-filter_complex',
        '[1:a][2:a][3:a]concat=n=3:v=0:a=1[a]',
        '-map',
        '0:v',
        '-map',
        '[a]',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        silentSpeechClip,
      ],
      { windowsHide: true }
    );

    const store = new ProjectStore();
    const server = new MCPServer(store);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const res = await server.handleRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      const payload = res?.result as { isError?: boolean; content: Array<{ type: string; text?: string; data?: string }> };
      if (payload.isError) throw new Error(payload.content[0]?.text ?? 'MCP tool error');
      return payload.content;
    };
    const callJson = async <T = Record<string, unknown>>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
      const blocks = await call(name, args);
      return JSON.parse(blocks.find((b) => b.type === 'text')?.text ?? '{}') as T;
    };

    await call('import_media', { paths: [clipA, clipB, greenClip, silentSpeechClip] });
    const lib = await callJson<Array<{ id: string; name: string }>>('list_media');
    const mainA = lib.find((a) => a.name.includes('clipA'))!;
    const brollB = lib.find((a) => a.name.includes('clipB'))!;
    const green = lib.find((a) => a.name.includes('green_pip'))!;
    const gapSpeech = lib.find((a) => a.name.includes('speech_with_gap'))!;

    // 1. Acoustic silence detection without transcript
    const sil = await callJson<{ silence_count: number; loudness: { integratedLufs?: number } }>('detect_silence', {
      asset_id: gapSpeech.id,
      noise_db: -30,
      min_duration: 0.4,
    });
    expect(sil.silence_count).toBeGreaterThanOrEqual(1);
    expect(sil.loudness.integratedLufs).toBeDefined();

    // Place gapSpeech on V1/A1, clean_speech_cuts should auto-fallback to acoustic mode
    await call('add_clip', { asset_id: gapSpeech.id, start: 0 });
    const cleaned = await callJson<{ applied: boolean; mode: string; cutsApplied: number }>('clean_speech_cuts', {
      min_gap_sec: 0.4,
    });
    expect(cleaned.applied).toBe(true);
    expect(cleaned.mode).toBe('acoustic');
    expect(cleaned.cutsApplied).toBeGreaterThanOrEqual(1);

    // 2. Replace with clean main sequence + B-Roll + PiP + ChromaKey + Stabilize + J-Cut
    const proj0 = await callJson<{ clips: Array<{ id: string }> }>('get_project');
    if (proj0.clips.length) {
      await call('delete_clips', { clip_ids: proj0.clips.map((c) => c.id) });
    }
    await call('add_clip', { asset_id: mainA.id, start: 0, duration: 2.0 });
    const addedBRes = await callJson<{ added: Array<{ id: string; kind: string }> }>('add_clip', {
      asset_id: brollB.id,
      start: 2.0,
      source_start: 0.5,
      duration: 1.5,
    });
    const addedB = addedBRes.added.find((c) => c.kind === 'video')!;

    // J-Cut on second V1 clip detaches & leads audio cleanly
    const jcutRes = await callJson<{ start: number; fade_in: number }>('j_cut', {
      clip_id: addedB.id,
      mode: 'j_cut',
      offset_sec: 0.3,
      fade_sec: 0.08,
    });
    expect(jcutRes.start).toBeLessThan(2.0);
    expect(jcutRes.fade_in).toBeGreaterThanOrEqual(0.08);

    // Semantic B-Roll cutaway on V2 with muted audio & frame fill
    const brollRes = await callJson<{ track: string; duration: number; transform: { cropLeft?: number } }>('place_broll', {
      asset_id: brollB.id,
      start: 0.4,
      duration: 0.8,
      mute_audio: true,
    });
    expect(brollRes.track).toBe('V2');
    expect(brollRes.duration).toBeCloseTo(0.8, 1);

    // Rounded PiP overlay with green-screen chroma key + stabilize on V1
    const pipRes = await callJson<{
      id: string;
      transform: { cornerRadius?: number; scale: number };
      chroma_key: { color: string };
    }>('place_pip', {
      asset_id: green.id,
      start: 1.3,
      duration: 0.9,
      layout: 'corner_br',
      corner_radius: 0.16,
      chroma_key_color: '#00FF00',
      chroma_key_similarity: 0.2,
    });
    expect(pipRes.transform.cornerRadius).toBeCloseTo(0.16, 2);
    expect(pipRes.chroma_key.color).toBe('#00FF00');

    const proj1 = await callJson<{ clips: Array<{ id: string; track: string; kind: string }> }>('get_project');
    const v1Clip = proj1.clips.find((c) => c.track === 'V1' && c.kind === 'video')!;
    await call('set_stabilize', { clip_id: v1Clip.id, mode: 'light' });

    // Audit + auto_fix portrait caption safe zone
    await call('set_sequence', { width: 720, height: 1280, fps: 30 });
    await call('set_captions', { size: 54, position: 0.9, highlight: false });
    const fixedAudit = await callJson<{ safeZoneCount: number; fixes_applied?: { safeZoneAdjusted: boolean } }>('audit_cuts', {
      auto_fix: true,
    });
    expect(fixedAudit.fixes_applied?.safeZoneAdjusted).toBe(true);
    expect(fixedAudit.safeZoneCount).toBe(0);

    // Reset back to 640x360 landscape for fast frame + export check
    await call('set_sequence', { width: 640, height: 360, fps: 30 });

    // Multi-cam switch check on a dedicated track check
    const mcRes = await callJson<{ cuts_made: number }>('multicam_switch', {
      primary_track: 'V1',
      secondary_track: 'V2',
      segment_sec: 0.7,
    });
    expect(typeof mcRes.cuts_made).toBe('number');

    // Verify get_frame and real FFmpeg export succeed with crop + cornerRadius + chromaKey + stabilize active
    const frame = await call('get_frame', { time: 1.5 });
    expect(frame.some((b) => b.type === 'image' && Boolean(b.data))).toBe(true);

    const expRes = await callJson<{ status: string; error?: string; file: string }>('export', {
      name: 'wave3-ai-foundation',
      quality: 'web',
      loudness: -14,
      wait: true,
    });
    expect(expRes.error).toBeUndefined();
    expect(expRes.status).toBe('done');
    expect(fs.existsSync(expRes.file)).toBe(true);
    expect(fs.statSync(expRes.file).size).toBeGreaterThan(2000);
  }, 90000);

  it('builds Tech-Creator Code Motion templates and renders transparent WebM + compose_tech_split + tilted titles via Electron & FFmpeg', async () => {
    const flowHtml = buildCodeMotionHtml({
      template: 'flowchart_steps',
      title: '0基础做自己的Skill',
      highlightTag: '去AI味',
      steps: [{ label: '挑对任务', cueTime: 0.2 }, { label: '给AI样本', cueTime: 0.6 }],
    });
    expect(flowHtml).toContain('0基础做自己的Skill');
    expect(flowHtml).toContain('window.__vectrailSeek');

    const codeHtml = buildCodeMotionHtml({
      template: 'code_walkthrough',
      filename: 'agent.ts',
      lines: [{ text: 'await agent.edit();', highlight: true }],
      terminalOutput: ['Exported MP4'],
    });
    expect(codeHtml).toContain('agent.ts');

    const bentoHtml = buildCodeMotionHtml({
      template: 'bento_card',
      title: 'AI Benchmark',
      metrics: [{ label: 'Efficiency', value: '10x' }],
    });
    expect(bentoHtml).toContain('10x');

    const customHtml = buildCodeMotionHtml({
      template: 'custom_html',
      transparent: true,
      html: '<style>@keyframes s{from{opacity:0}to{opacity:1}}</style><div style="animation:s 1s">Hi</div>',
    });
    expect(customHtml).toContain('document.getAnimations');

    const store = new ProjectStore();
    const server = new MCPServer(store);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const res = await server.handleRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      const payload = res?.result as { isError?: boolean; content: Array<{ type: string; text?: string; data?: string }> };
      if (payload.isError) throw new Error(payload.content[0]?.text ?? 'MCP tool error');
      return payload.content;
    };
    const callJson = async <T = Record<string, unknown>>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
      const blocks = await call(name, args);
      return JSON.parse(blocks.find((b) => b.type === 'text')?.text ?? '{}') as T;
    };

    await call('import_media', { paths: [clipA] });
    const lib = await callJson<Array<{ id: string; name: string }>>('list_media');
    const mainA = lib.find((a) => a.name.includes('clipA'))!;
    const added = await callJson<{ added: Array<{ id: string; kind: string }> }>('add_clip', {
      asset_id: mainA.id,
      start: 0,
      duration: 1.5,
    });
    const speakerClip = added.added.find((c) => c.kind === 'video')!;

    // 1. One-call Screenshot-2 tech split-screen (backdrop V1 + rounded left speaker V2 + flowchart steps WebM V3)
    const splitRes = await callJson<{
      backdrop_clip_id: string;
      speaker_clip: { track: string; transform: { cornerRadius?: number; x: number } };
      motion_clip: { track: string; asset_id: string };
      rendered: { filePath: string; transparent: boolean };
    }>('compose_tech_split', {
      speaker_clip_id: speakerClip.id,
      template: 'flowchart_steps',
      title: '0基础做自己的Skill',
      highlight_tag: '去AI味',
      fps: 12,
      steps: [
        { label: '挑对任务', cue_time: 0.1 },
        { label: '给AI样本', cue_time: 0.5 },
        { label: '对比测试', cue_time: 1.0 },
      ],
    });
    expect(splitRes.speaker_clip.track).toBe('V2');
    expect(splitRes.speaker_clip.transform.x).toBeLessThan(0);
    expect(splitRes.speaker_clip.transform.cornerRadius).toBeCloseTo(0.06, 2);
    expect(splitRes.motion_clip.track).toBe('V3');
    expect(splitRes.rendered.transparent).toBe(true);
    expect(splitRes.rendered.filePath.endsWith('.webm')).toBe(true);
    expect(fs.existsSync(splitRes.rendered.filePath)).toBe(true);

    // 2. Render transparent pill wall (Screenshot 1 style) at small fast res + add tilted animated title
    const pillRes = await callJson<{ rendered: { filePath: string; transparent: boolean } }>('render_code_motion', {
      template: 'pill_wall',
      start: 0,
      duration: 1.0,
      width: 640,
      height: 360,
      fps: 12,
      track: 'V4',
      items: [{ text: '做PPT.Skill', angle: -12 }, { text: '代码审查.Skill', angle: 10 }],
    });
    expect(pillRes.rendered.transparent).toBe(true);
    expect(fs.existsSync(pillRes.rendered.filePath)).toBe(true);

    const titleRes = await callJson<{ text: { rotation?: number; entrance?: string } }>('add_title', {
      text: 'Agent.Skill',
      start: 0.1,
      duration: 1.2,
      track: 'V5',
      x: 0.25,
      y: 0.22,
      size: 60,
      rotation: -14,
      bg_color: '#FFFFFF',
      color: '#111111',
      entrance: 'pop',
    });
    expect(titleRes.text.rotation).toBe(-14);
    expect(titleRes.text.entrance).toBe('pop');

    const frame = await call('get_frame', { time: 0.8 });
    expect(frame.some((b) => b.type === 'image' && Boolean(b.data))).toBe(true);

    const expRes = await callJson<{ status: string; error?: string; file: string }>('export', {
      name: 'tech-creator-code-motion',
      quality: 'web',
      wait: true,
    });
    expect(expRes.error).toBeUndefined();
    expect(expRes.status).toBe('done');
    expect(fs.existsSync(expRes.file)).toBe(true);
    expect(fs.statSync(expRes.file).size).toBeGreaterThan(2000);
  }, 90000);

  it('supports Wave 4 MV pipeline: preview_code_motion, lyric_mv, multi-file html_path runtime, and universal Copy Prompt MCP setup', async () => {
    const stdioTarget = getMcpStdioTarget();
    expect(stdioTarget.bridgePath).toContain('vectrail-mcp-bridge.js');
    expect(stdioTarget.portFile).toContain('mcp-port.json');
    expect(stdioTarget.stdioArgs[0]).toBe(stdioTarget.bridgePath);

    const setupPrompt = buildMcpSetupPrompt({
      endpoint: 'http://127.0.0.1:47920/mcp',
      ...stdioTarget,
    });
    expect(setupPrompt).toContain('http://127.0.0.1:47920/mcp');
    expect(setupPrompt).toContain('vectrail-mcp-bridge.js');
    expect(setupPrompt).toContain('preview_code_motion');
    expect(setupPrompt).toContain('html_path');

    const lyricHtml = buildCodeMotionHtml({
      template: 'lyric_mv',
      title: 'Sunset MV',
      audioContext: { bpm: 120, beats: [0.5, 1.0], energy: [0.4, 0.9] },
      lyrics: [{ start: 0, end: 1.5, text: 'Run with the beat' }],
    });
    expect(lyricHtml).toContain('window.__vectrailAudio');
    expect(lyricHtml).toContain('window.__vectrailLyrics');
    expect(lyricHtml).toContain('window.__vectrailMotion');

    const sceneDir = path.join(tmpDir, 'mv-scene');
    fs.mkdirSync(sceneDir, { recursive: true });
    fs.writeFileSync(path.join(sceneDir, 'theme.css'), 'body{margin:0;background:#101322;color:#fff;font-family:sans-serif}', 'utf8');
    const htmlPath = path.join(sceneDir, 'index.html');
    fs.writeFileSync(
      htmlPath,
      [
        '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="./theme.css"></head><body>',
        '<div id="hud" style="padding:24px;font-size:28px;font-weight:700"></div>',
        '<script>',
        'const initBpm = window.__vectrailAudio ? window.__vectrailAudio.bpm : 0;',
        'window.__vectrailSeek = (t, frame, fps) => {',
        '  const pulse = window.__vectrailAudio.beatPulse(t, 0.25);',
        '  const springVal = window.__vectrailMotion.spring(frame, fps);',
        '  const line = window.__vectrailLyrics.activeLine(t);',
        '  document.getElementById("hud").textContent = `bpm=${initBpm}|p=${pulse.toFixed(2)}|s=${springVal.toFixed(2)}|l=${line ? line.text : ""}`;',
        '};',
        '</script></body></html>',
      ].join('\n'),
      'utf8'
    );

    const store = new ProjectStore();
    const server = new MCPServer(store);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const res = await server.handleRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      const payload = res?.result as { isError?: boolean; content: Array<{ type: string; text?: string; data?: string; mimeType?: string }> };
      if (payload.isError) throw new Error(payload.content[0]?.text ?? 'MCP tool error');
      return payload.content;
    };

    await call('import_media', { paths: [clipA] });
    const lib = JSON.parse((await call('list_media'))[0].text ?? '[]') as Array<{ id: string }>;
    const assetId = lib[0].id;
    store.transcripts[assetId] = {
      duration: 1.5,
      words: [
        { start: 0.0, end: 0.5, text: 'Code' },
        { start: 0.5, end: 1.1, text: 'Motion' },
      ],
    };

    const prevBlocks = await call('preview_code_motion', {
      html_path: htmlPath,
      transcript_asset_id: assetId,
      bpm: 128,
      duration: 1.0,
      width: 480,
      height: 270,
      times: [0.1, 0.5, 0.9],
    });
    const imgBlock = prevBlocks.find((b) => b.type === 'image');
    expect(imgBlock?.mimeType).toBe('image/jpeg');
    expect((imgBlock?.data ?? '').length).toBeGreaterThan(500);
    const meta = JSON.parse(prevBlocks.find((b) => b.type === 'text')?.text ?? '{}') as { times: number[] };
    expect(meta.times).toEqual([0.1, 0.5, 0.9]);

    const mvBlocks = await call('render_code_motion', {
      template: 'lyric_mv',
      title: 'Wave4 MV',
      transcript_asset_id: assetId,
      bpm: 128,
      duration: 0.8,
      width: 480,
      height: 270,
      fps: 12,
    });
    const mvRes = JSON.parse(mvBlocks[0].text ?? '{}') as { rendered: { filePath: string; duration: number } };
    expect(fs.existsSync(mvRes.rendered.filePath)).toBe(true);
    expect(mvRes.rendered.duration).toBeCloseTo(0.8, 2);

    const customFileBlocks = await call('render_code_motion', {
      html_path: htmlPath,
      transcript_asset_id: assetId,
      bpm: 128,
      duration: 0.7,
      width: 480,
      height: 270,
      fps: 12,
      place: false,
    });
    const fileRes = JSON.parse(customFileBlocks[0].text ?? '{}') as { rendered: { filePath: string } };
    expect(fs.existsSync(fileRes.rendered.filePath)).toBe(true);
  }, 90000);

  it('supports oral 7-rules Agent tools: apply_speech_rhythm, set_mask, set_luma_key, compose_opinion_cutout, creative skew/stretch warp, guides, and FFmpeg export', async () => {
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

    const skillInfo = JSON.parse((await call('get_skill', { id: 'oral-7-rules-playbook' }))[0].text ?? '{}') as {
      id: string;
      content: string;
    };
    expect(skillInfo.id).toBe('oral-7-rules-playbook');
    expect(skillInfo.content).toContain('apply_speech_rhythm');
    expect(skillInfo.content).toContain('compose_opinion_cutout');

    const guideRes = JSON.parse((await call('set_viewer_guides', { mode: 'safeZone' }))[0].text ?? '{}') as {
      viewer_guides: string;
    };
    expect(guideRes.viewer_guides).toBe('safeZone');

    const imp = JSON.parse((await call('import_media', { paths: [clipA, clipB] }))[0].text ?? '{}') as {
      imported: Array<{ id: string }>;
    };
    const [idA, idB] = imp.imported.map((x) => x.id);
    await call('add_clip', { asset_id: idA, start: 0, duration: 2.2 });
    await call('add_clip', { asset_id: idB, start: 2.2, duration: 1.5 });
    const vClips = store.project.clips.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start);

    store.transcripts[idA] = {
      duration: 2.5,
      words: [
        { start: 0.15, end: 0.55, text: '说重点' },
        { start: 0.65, end: 1.0, text: '直接放大' },
        { start: 1.2, end: 1.7, text: '千万不要踩坑' },
      ],
    };

    const rhythm = JSON.parse(
      (await call('apply_speech_rhythm', { clip_id: vClips[0].id, creative_warp: true }))[0].text ?? '{}'
    ) as {
      hits_count: number;
      emphasis_count: number;
      negative_count: number;
    };
    expect(rhythm.hits_count).toBe(2);
    expect(rhythm.emphasis_count).toBe(1);
    expect(rhythm.negative_count).toBe(1);
    const updatedV0 = store.project.clips.find((c) => c.id === vClips[0].id);
    expect((updatedV0?.transform?.keyframes?.length ?? 0) >= 4).toBe(true);
    expect(transformAt(updatedV0?.transform, 0.2).scale).toBeGreaterThan(1.1);
    expect(transformAt(updatedV0?.transform, 1.25).scale).toBeLessThan(0.95);

    await call('set_mask', {
      clip_id: vClips[1].id,
      shape: 'circle',
      x: 0.5,
      y: 0.5,
      width: 0.65,
      height: 0.7,
      feather: 0.06,
    });
    await call('set_transform', { clip_id: vClips[1].id, warp: 'tiltLeft' });
    expect(store.project.clips.find((c) => c.id === vClips[1].id)?.mask?.shape).toBe('circle');
    expect(store.project.clips.find((c) => c.id === vClips[1].id)?.transform?.skewX).toBe(-10);

    const cutout = JSON.parse(
      (
        await call('compose_opinion_cutout', {
          speaker_clip_id: vClips[0].id,
          matte_mode: 'luma_dark',
          points: ['观点1 重点放大', '观点2 负面缩小', '观点3 观点抠像'],
          title: '口播三大核心',
        })
      )[0].text ?? '{}'
    ) as {
      backdrop_clip_id: string;
      motion_clip: { track: string };
      speaker_clip: { track: string; luma_key?: { threshold: number } };
    };
    expect(cutout.motion_clip.track).toBe('V2');
    expect(cutout.speaker_clip.track).toBe('V3');
    expect(cutout.speaker_clip.luma_key?.threshold).toBeCloseTo(0.08, 2);

    const frame = await call('get_frame', { time: 0.8 });
    expect((frame[0].data ?? '').length).toBeGreaterThan(2000);

    const expRes = JSON.parse(
      (await call('export', { name: 'oral-7-rules-final', height: 360, quality: 'web', wait: true }))[0].text ?? '{}'
    ) as { status: string; file: string; error?: string };
    expect(expRes.error).toBeUndefined();
    expect(expRes.status).toBe('done');
    expect(fs.existsSync(expRes.file)).toBe(true);
    expect(fs.statSync(expRes.file).size).toBeGreaterThan(2000);
  }, 90000);

  it('supports Douyin-inspired subtitles, 8 Code Motion styles, creative transitions, Coaxial cinema look, and 5-part packaging planner', async () => {
    expect(BUILT_IN_LOOKS.some((l) => l.name === 'Coaxial cinema')).toBe(true);
    expect(EDITING_TEMPLATES.some((t) => t.id === 'premium-oral-packaging')).toBe(true);
    expect(EDITING_TEMPLATES.some((t) => t.id === 'vibe-motion-showcase')).toBe(true);

    const newTemplates = [
      'cyber_holo',
      'morph_cards',
      'macro_3d',
      'google_aura',
      'reality_callout',
      'data_progress_ring',
      'heatmap_grid',
      'talk_pack_frame',
      'anime_scene',
      'trend_curve',
    ] as const;
    const templateMarkers: Record<(typeof newTemplates)[number], string> = {
      cyber_holo: 'ch-svg',
      morph_cards: 'mc-stage',
      macro_3d: 'vt3-canvas',
      google_aura: 'ga-stage',
      reality_callout: 'rc-hl',
      data_progress_ring: 'dr-stage',
      heatmap_grid: 'hm-stage',
      talk_pack_frame: 'tp-stage',
      anime_scene: 'an-stage',
      trend_curve: 'tc-stage',
    };
    for (const tpl of newTemplates) {
      const html = buildCodeMotionHtml({
        template: tpl,
        title: `Test ${tpl}`,
        subtitle: 'Sub',
        lines: [{ text: 'Line 1' }, { text: 'Line 2' }, { text: 'Line 3' }],
        metrics: [{ label: 'Rate', value: '82%' }],
        steps: [{ label: 'Step A' }, { label: 'Step B' }],
        audioContext: { bpm: 120, beats: [0.5, 1.0] },
      });
      expect(html).toContain('window.__vectrailSeek');
      expect(html).toContain(templateMarkers[tpl]);
    }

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

    const skillIds = (
      JSON.parse((await call('list_skills'))[0].text ?? '{}') as { skills: Array<{ id: string }> }
    ).skills.map((s) => s.id);
    expect(skillIds).toContain('oral-5-part-packaging');
    expect(skillIds).toContain('vibe-motion-dual-layer');
    expect(skillIds).toContain('contact-sheet-beat-spotting');

    const imp = JSON.parse((await call('import_media', { paths: [clipA, clipB] }))[0].text ?? '{}') as {
      imported: Array<{ id: string }>;
    };
    const [idA, idB] = imp.imported.map((x) => x.id);
    await call('add_clip', { asset_id: idA, start: 0, duration: 1.4 });
    await call('add_clip', { asset_id: idB, start: 1.4, duration: 1.4 });
    await call('add_clip', { asset_id: idA, start: 2.8, duration: 1.2 });
    await call('add_clip', { asset_id: idB, start: 4.0, duration: 1.2 });

    const vClips = store.project.clips
      .filter((c) => c.kind === 'video')
      .sort((a, b) => a.start - b.start);
    expect(vClips.length).toBe(4);

    store.transcripts[idA] = {
      duration: 2.5,
      words: [
        { start: 0.05, end: 0.25, text: '记住' },
        { start: 0.26, end: 0.48, text: '本质。' },
        { start: 0.55, end: 0.78, text: '昨天' },
        { start: 0.8, end: 1.05, text: '实测' },
        { start: 1.06, end: 1.32, text: '82%' },
      ],
    };
    const directPlan = classifySpeechScript(vClips[0], store.transcripts[idA]);
    expect(directPlan.counts.golden_quote).toBeGreaterThanOrEqual(1);
    expect(directPlan.emphasisWords).toContain('82%');

    const pkg = JSON.parse(
      (
        await call('plan_talking_head_packaging', {
          clip_id: vClips[0].id,
          apply_emphasis: true,
          apply_packaging: true,
          preset: 'editorialMix',
        })
      )[0].text ?? '{}'
    ) as {
      counts: Record<string, number>;
      emphasis_words: string[];
      captions: { preset: string };
      placed_motion_clip_id?: string;
    };
    expect(pkg.captions.preset).toBe('editorialMix');
    expect(pkg.emphasis_words).toContain('82%');
    expect(pkg.placed_motion_clip_id).toBeTruthy();

    const sheetBlocks = await call('look_at_media', { asset_id: idA, frames: 3 });
    expect(sheetBlocks.some((b) => b.type === 'image' && (b.data ?? '').length > 500)).toBe(true);

    const sampleImg = path.join(tmpDir, 'sample-ui.png');
    fs.writeFileSync(
      sampleImg,
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
      )
    );
    const imgPreview = await call('preview_code_motion', {
      template: 'reality_callout',
      image_path: sampleImg,
      title: '真实截图高亮',
      duration: 2.0,
      width: 480,
      height: 270,
      times: [0.3, 1.2],
    });
    expect(imgPreview.some((b) => b.type === 'image' && (b.data ?? '').length > 500)).toBe(true);

    for (const preset of ['editorialMix', 'varietyYellow', 'layeredSerif'] as const) {
      await call('set_captions', { preset, highlight: true, emphasis_words: ['本质', '82%'] });
      const ass = buildAssCaptionsDocument(store.project, store.transcripts, { width: 1280, height: 720 });
      expect(ass).toContain('[Events]');
      if (preset === 'layeredSerif') expect(ass).toContain('Style: Echo');
    }

    const localEditorial = planLocalMagic('开启高级字幕并加白闪转场', {
      project: store.project,
      pointers: { selected: [vClips[1].id], playhead: 0 },
      clipAnalyses: {},
      musicAnalyses: {},
      transcripts: store.transcripts,
      waveforms: {},
    });
    expect(localEditorial.changed).toBe(true);
    expect(localEditorial.nextProject?.captions?.preset).toBe('editorialMix');

    await call('set_grade', { clip_id: vClips[0].id, look: 'Coaxial cinema' });
    await call('set_transition', { clip_id: vClips[1].id, kind: 'circleIris', duration: 0.4 });
    await call('set_transition', { clip_id: vClips[2].id, kind: 'whipPan', duration: 0.35 });
    await call('set_transition', { clip_id: vClips[3].id, kind: 'flashWhite', duration: 0.35 });

    const previewRes = await call('preview_code_motion', {
      template: 'data_progress_ring',
      title: '完播率提升',
      metrics: [{ label: '完播率', value: '82%' }],
      duration: 2.0,
      width: 480,
      height: 270,
      times: [0.2, 1.0],
    });
    expect(previewRes.some((b) => b.type === 'image' && (b.data ?? '').length > 500)).toBe(true);

    const expRes = JSON.parse(
      (await call('export', { name: 'douyin-pack-final', height: 360, quality: 'web', wait: true }))[0].text ?? '{}'
    ) as { status: string; file: string; error?: string };
    expect(expRes.error).toBeUndefined();
    expect(expRes.status).toBe('done');
    expect(fs.existsSync(expRes.file)).toBe(true);
    expect(fs.statSync(expRes.file).size).toBeGreaterThan(2000);
  }, 90000);

  it('supports 4-stage workflow: explainer boards, mask/corner borders, visual FX, rich text entrances, and procedural SFX', async () => {
    const store = new ProjectStore();
    store.mutate((draft) => {
      draft.exportDir = tmpDir;
    });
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

    const skillIds = (
      JSON.parse((await call('list_skills'))[0].text ?? '{}') as { skills: Array<{ id: string }> }
    ).skills.map((s) => s.id);
    expect(skillIds).toContain('talking-head-4stage-master');
    const tpl = EDITING_TEMPLATES.find((t) => t.id === 'explainer-board-4stage');
    expect(tpl).toBeDefined();
    expect(tpl!.skillIds.length).toBeGreaterThanOrEqual(8);

    const boardRes = JSON.parse(
      (await call('add_explainer_board', {
        style: 'xuan_paper',
        start: 0,
        duration: 2.4,
        track: 'V1',
        width: 640,
        height: 360,
      }))[0].text ?? '{}'
    ) as { id: string; track: string; asset_id: string };
    expect(boardRes.track).toBe('V1');
    const boardAsset = store.project.assets.find((a) => a.id === boardRes.asset_id);
    expect(boardAsset?.width).toBe(640);
    expect(boardAsset?.height).toBe(360);

    const boardBlack = JSON.parse(
      (await call('add_explainer_board', {
        style: 'blackboard',
        start: 2.4,
        duration: 1.2,
        track: 'V1',
        width: 640,
        height: 360,
      }))[0].text ?? '{}'
    ) as { id: string; asset_id: string };
    expect(boardBlack.id).toBeTruthy();

    const fxOnBoard = JSON.parse(
      (await call('set_clip_effects', {
        clip_id: boardRes.id,
        vignette: 0.45,
        grain: 0.25,
        blur: 0.15,
        scanlines: 0.2,
      }))[0].text ?? '{}'
    ) as Array<{ effects?: { vignette?: number; grain?: number; blur?: number; scanlines?: number } }>;
    expect(fxOnBoard[0].effects?.vignette).toBeCloseTo(0.45, 2);
    expect(fxOnBoard[0].effects?.scanlines).toBeCloseTo(0.2, 2);

    await call('set_clip_effects', { clip_id: boardBlack.id, vignette: 0.5 });
    const clearedFx = JSON.parse(
      (await call('set_clip_effects', { clip_id: boardBlack.id, reset: true }))[0].text ?? '{}'
    ) as Array<{ effects?: unknown }>;
    expect(clearedFx[0].effects).toBeUndefined();

    const imp = JSON.parse((await call('import_media', { paths: [clipA] }))[0].text ?? '{}') as {
      imported: Array<{ id: string }>;
    };
    await call('add_track', { kind: 'video' });
    const vClipRes = JSON.parse(
      (await call('add_clip', {
        asset_id: imp.imported[0].id,
        track: 'V2',
        start: 0.2,
        duration: 2.0,
      }))[0].text ?? '{}'
    ) as { added: Array<{ id: string; kind: string }> };
    const vClipId = vClipRes.added.find((c) => c.kind === 'video')!.id;
    await call('set_transform', {
      clip_id: vClipId,
      scale: 0.52,
      x: -0.22,
      y: 0,
      corner_radius: 0.14,
      border_width: 6,
      border_color: '#FFE529',
    });
    const masked = JSON.parse(
      (await call('set_mask', {
        clip_id: vClipId,
        shape: 'circle',
        width: 0.72,
        height: 0.72,
        feather: 0.02,
        border_width: 8,
        border_color: '#FFFFFF',
      }))[0].text ?? '{}'
    ) as Array<{ mask?: { borderWidth?: number; borderColor?: string } }>;
    expect(masked[0].mask?.borderWidth).toBe(8);
    expect(masked[0].mask?.borderColor).toBe('#FFFFFF');

    const tType = JSON.parse(
      (await call('add_title', {
        text: '实操四步法',
        start: 0.1,
        duration: 2.0,
        track: 'V3',
        x: 0.68,
        y: 0.38,
        size: 72,
        entrance: 'typewriter',
      }))[0].text ?? '{}'
    ) as { id: string; text?: { entrance?: string } };
    expect(tType.text?.entrance).toBe('typewriter');

    const tSlide = JSON.parse(
      (await call('add_title', {
        text: '细节质感拉满',
        start: 1.5,
        duration: 1.5,
        track: 'V3',
        x: 0.68,
        y: 0.56,
        size: 64,
        entrance: 'slideLeft',
      }))[0].text ?? '{}'
    ) as { id: string; text?: { entrance?: string } };
    expect(tSlide.text?.entrance).toBe('slideLeft');

    const tFlip = JSON.parse(
      (await call('set_title_style', { clip_id: tSlide.id, entrance: 'glitch' }))[0].text ?? '{}'
    ) as { text?: { entrance?: string } };
    expect(tFlip.text?.entrance).toBe('glitch');

    const sfxWhoosh = JSON.parse(
      (await call('add_sfx', { kind: 'whoosh', start: 0.2, track: 'A2', gain_db: -6 }))[0].text ?? '{}'
    ) as { id: string; track: string; asset_id: string };
    expect(sfxWhoosh.track).toBe('A2');
    const sfxDing = JSON.parse(
      (await call('add_sfx', { kind: 'ding', start: 1.5, track: 'A2', gain_db: -8 }))[0].text ?? '{}'
    ) as { id: string; track: string };
    expect(sfxDing.track).toBe('A2');

    const f1 = await call('get_frame', { time: 0.35 });
    expect((f1[0].data ?? '').length).toBeGreaterThan(2000);

    const expRes = JSON.parse(
      (await call('export', { name: 'four-stage-workflow-e2e', height: 360, quality: 'web', wait: true }))[0].text ?? '{}'
    ) as { status: string; file: string; error?: string };
    expect(expRes.error).toBeUndefined();
    expect(expRes.status).toBe('done');
    expect(fs.existsSync(expRes.file)).toBe(true);
    expect(fs.statSync(expRes.file).size).toBeGreaterThan(2000);

    const probe = await execFileAsync(FFPROBE_BIN, [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type',
      '-of',
      'json',
      expRes.file,
    ]);
    const streams = JSON.parse(probe.stdout) as { streams: Array<{ codec_type: string }> };
    expect(streams.streams.some((s) => s.codec_type === 'video')).toBe(true);
    expect(streams.streams.some((s) => s.codec_type === 'audio')).toBe(true);
  }, 90000);
});
