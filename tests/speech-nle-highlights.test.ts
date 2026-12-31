import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEmptyProject, makeClipsForAsset } from '../src/shared/project';
import {
  applyTimelineCutRanges,
  auditProjectCuts,
  detectFillerCandidates,
  detectRetakeCandidates,
  detectSilenceCandidates,
  fixAllMissingAudioFades,
  mapTranscriptToTimeline,
} from '../src/shared/transcriptEdit';
import { buildFcpxml, exportJianyingDraft } from '../src/main/engine/nleExport';
import { HighlightClipperService } from '../src/main/plugins/highlight-clipper/service';
import { VoiceDubbingService } from '../src/main/plugins/voice-dubbing/service';
import { ProjectStore } from '../src/main/state';
import { MCPServer } from '../src/main/mcp/server';
import { buildCaptionBlocks } from '../src/shared/captions';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { transcribeMediaAsset } from '../src/main/engine/analyzer';
import { detectSpeechCutsCloudFirst } from '../src/main/engine/cloudSpeech';
import { getCloudAiConfig, saveCloudAiConfig } from '../src/main/settings';
import { MediaAsset, Transcript } from '../src/shared/types';

const execFileAsync = promisify(execFile);

describe('Speech editing, NLE export, Highlight Clipper & MCP QA tools', () => {
  let tmpDir: string;
  let sampleVideo: string;
  let sampleTtsMp3: string;
  const prevCacheDir = process.env.VECTRAIL_CACHE_DIR;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-snh-'));
    process.env.VECTRAIL_CACHE_DIR = path.join(tmpDir, 'cache');
    sampleVideo = path.join(tmpDir, 'talk.mp4');
    sampleTtsMp3 = path.join(tmpDir, 'tts.mp3');
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=4',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
        sampleVideo,
      ],
      { windowsHide: true }
    );
    await execFileAsync(
      FFMPEG_BIN,
      ['-y', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100:duration=1.5', '-c:a', 'libmp3lame', sampleTtsMp3],
      { windowsHide: true }
    );
  }, 30000);

  afterAll(async () => {
    if (prevCacheDir === undefined) delete process.env.VECTRAIL_CACHE_DIR;
    else process.env.VECTRAIL_CACHE_DIR = prevCacheDir;
    await new Promise((r) => setTimeout(r, 350));
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Windows FFmpeg scrub/thumb workers may briefly hold temp file handles at teardown.
    }
  });

  it('detects silence, fillers, retakes and ripple-deletes with 30ms fades while preserving A2 BGM', () => {
    const p = createEmptyProject(1920, 1080, 30);
    p.audioTracks.push({ id: 'A2', kind: 'audio' });
    const talkAsset: MediaAsset = {
      id: 'asset-talk',
      name: 'talk.mp4',
      path: 'C:\\videos\\talk.mp4',
      kind: 'video',
      duration: 12,
      width: 1920,
      height: 1080,
      fps: 30,
      hasAudio: true,
    };
    const bgmAsset: MediaAsset = {
      id: 'asset-bgm',
      name: 'bgm.wav',
      path: 'C:\\videos\\bgm.wav',
      kind: 'audio',
      duration: 12,
      width: 0,
      height: 0,
      fps: 0,
      hasAudio: true,
    };
    p.assets.push(talkAsset, bgmAsset);
    p.clips.push(...makeClipsForAsset(p, talkAsset, 0, 'V1', 'A1'));
    p.clips.push({
      id: 'bgm-1',
      trackID: 'A2',
      assetID: bgmAsset.id,
      kind: 'audio',
      start: 0,
      duration: 12,
      sourceStart: 0,
    });

    const transcripts: Record<string, Transcript> = {
      [talkAsset.id]: {
        duration: 12,
        words: [
          { start: 0.2, end: 0.5, text: 'uh' },
          { start: 0.6, end: 0.9, text: 'we' },
          { start: 0.92, end: 1.2, text: 'fixed' },
          { start: 1.8, end: 2.1, text: 'we' },
          { start: 2.12, end: 2.45, text: 'fixed' },
          { start: 2.5, end: 2.9, text: 'this' },
          // 1.1s pause between 2.9 and 4.0
          { start: 4.0, end: 4.4, text: '嗯' },
          { start: 4.5, end: 4.9, text: 'today' },
        ],
      },
    };

    const { tokens } = mapTranscriptToTimeline(p, transcripts);
    // Linked V1+A1 clips should deduplicate to 8 tokens, not 16
    expect(tokens.length).toBe(8);

    const silences = detectSilenceCandidates(p, transcripts, { minGapSec: 0.55, padSec: 0.08 });
    expect(silences.some((s) => s.start >= 2.9 && s.end <= 4.0)).toBe(true);

    const fillers = detectFillerCandidates(tokens);
    expect(fillers.map((f) => f.label)).toEqual(['uh', '嗯']);

    const retakes = detectRetakeCandidates(tokens);
    expect(retakes.length).toBe(1);
    expect(retakes[0].label).toContain('we fixed');

    const result = applyTimelineCutRanges(p, [...fillers, ...retakes, ...silences], {
      fadeSec: 0.03,
      scope: 'spoken_linked',
    });
    expect(result.cutsApplied).toBeGreaterThanOrEqual(2);
    expect(result.fadesApplied).toBeGreaterThanOrEqual(2);

    // Unlinked BGM on A2 remains intact as a single 12s clip
    const a2Clips = p.clips.filter((c) => c.trackID === 'A2');
    expect(a2Clips.length).toBe(1);
    expect(a2Clips[0].duration).toBe(12);

    // Verify cut audit and fade fixer
    const a1Clips = p.clips.filter((c) => c.trackID === 'A1').sort((a, b) => a.start - b.start);
    expect(a1Clips.length).toBeGreaterThan(1);
    a1Clips[0].fadeOut = 0;
    const preAudit = auditProjectCuts(p, transcripts);
    expect(preAudit.missingFadeCount).toBeGreaterThan(0);
    const fixed = fixAllMissingAudioFades(p, 0.03);
    expect(fixed).toBeGreaterThan(0);
    const postAudit = auditProjectCuts(p, transcripts);
    expect(postAudit.missingFadeCount).toBe(0);
  });

  it('exports valid FCPXML and Jianying draft JSON', () => {
    const p = createEmptyProject(1920, 1080, 30);
    const asset: MediaAsset = {
      id: 'a-nle',
      name: 'Hook & Intro.mp4',
      path: 'C:\\media\\Hook & Intro.mp4',
      kind: 'video',
      duration: 10,
      width: 1920,
      height: 1080,
      fps: 30,
      hasAudio: true,
    };
    p.assets.push(asset);
    p.clips.push(...makeClipsForAsset(p, asset, 0, 'V1', 'A1', 1, 5));
    p.clips.push({
      id: 'txt-1',
      trackID: 'V2',
      kind: 'text',
      start: 0.5,
      duration: 2,
      text: {
        string: 'Key Point & Hook',
        fontName: 'Microsoft YaHei',
        bold: true,
        size: 72,
        color: { r: 1, g: 1, b: 1, a: 1 },
        x: 0.5,
        y: 0.8,
      },
    });

    const xml = buildFcpxml(p, 'Demo <Launch>');
    expect(xml).toContain('<fcpxml version="1.9">');
    expect(xml).toContain('Hook &amp; Intro.mp4');
    expect(xml).toContain('<asset-clip');
    expect(xml).toContain('<title');

    const jyDir = path.join(tmpDir, 'jy-draft');
    const out = exportJianyingDraft(p, 'Demo Draft', jyDir);
    expect(fs.existsSync(path.join(jyDir, 'draft_content.json'))).toBe(true);
    expect(fs.existsSync(path.join(jyDir, 'draft_meta_info.json'))).toBe(true);
    const content = JSON.parse(fs.readFileSync(path.join(jyDir, 'draft_content.json'), 'utf8'));
    expect(content.fps).toBe(30);
    expect(content.materials.videos.length).toBe(1);
    expect(content.materials.texts.length).toBe(1);
    expect(out.clipCount).toBe(3);
  });

  it('runs HighlightClipperService and new MCP tools (inspect_timeline_strip, clean_speech_cuts, audit_cuts, export_nle_project, find_highlights)', async () => {
    const store = new ProjectStore();
    const mcp = new MCPServer(store);
    await store.importFiles([sampleVideo]);
    const asset = store.project.assets[0];

    store.transcripts[asset.id] = {
      duration: asset.duration,
      words: [
        { start: 0.1, end: 0.4, text: 'uh' },
        { start: 0.45, end: 0.9, text: '为什么' },
        { start: 0.92, end: 1.4, text: '大家' },
        { start: 1.42, end: 1.9, text: '都爱用' },
        { start: 1.92, end: 2.3, text: '这个?' },
        // pause 2.3 .. 3.0
        { start: 3.0, end: 3.4, text: '核心' },
        { start: 3.45, end: 3.9, text: '秘诀!' },
      ],
    };

    const clipper = new HighlightClipperService(store);
    clipper.init();
    const highlights = clipper.extractHighlights(asset.id, { minDuration: 1.5, maxDuration: 4, maxClips: 3 });
    expect(highlights.length).toBeGreaterThanOrEqual(1);
    expect(highlights[0].hookScore).toBeGreaterThan(50);

    // Use MCP find_highlights with apply_to_timeline
    const hlRes = await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'find_highlights',
        arguments: { asset_id: asset.id, min_duration: 1.5, max_duration: 4, apply_to_timeline: true },
      },
    });
    const hlJson = JSON.parse(((hlRes?.result as { content: Array<{ text: string }> }).content[0]).text);
    expect(hlJson.inserted.insertedClips).toBeGreaterThan(0);

    // Clean speech cuts via MCP
    const cleanRes = await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'clean_speech_cuts', arguments: { min_gap_sec: 0.5 } },
    });
    const cleanJson = JSON.parse(((cleanRes?.result as { content: Array<{ text: string }> }).content[0]).text);
    expect(cleanJson.applied).toBe(true);
    expect(cleanJson.filler_count).toBeGreaterThanOrEqual(1);

    // Audit cuts via MCP
    const auditRes = await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'audit_cuts', arguments: { auto_fix_fades: true } },
    });
    const auditJson = JSON.parse(((auditRes?.result as { content: Array<{ text: string }> }).content[0]).text);
    expect(auditJson.missingFadeCount).toBe(0);

    // Inspect timeline strip composite JPEG via MCP
    const stripRes = await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: { name: 'inspect_timeline_strip', arguments: { start: 0, end: 3, steps: 3 } },
    });
    const stripBlocks = (stripRes?.result as { content: Array<{ type: string; data?: string; text?: string }> }).content;
    expect(stripBlocks[0].type).toBe('image');
    expect((stripBlocks[0].data ?? '').length).toBeGreaterThan(500);

    // Export FCPXML via MCP
    const fcpxmlPath = path.join(tmpDir, 'out.fcpxml');
    const nleRes = await mcp.handleRpc({
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: { name: 'export_nle_project', arguments: { format: 'fcpxml', output_path: fcpxmlPath } },
    });
    const nleJson = JSON.parse(((nleRes?.result as { content: Array<{ text: string }> }).content[0]).text);
    expect(nleJson.file).toBe(fcpxmlPath);
    expect(fs.existsSync(fcpxmlPath)).toBe(true);
  }, 30000);

  it('prefers Cloud ASR, Cloud speech cleanup, and Cloud highlight extraction when Cloud API Key is configured', async () => {
    const prevCfg = getCloudAiConfig();
    const requests: string[] = [];
    const server = http.createServer((req, res) => {
      const url = req.url ?? '/';
      requests.push(url);
      const chunks: Buffer[] = [];
      req.on('data', (d) => chunks.push(d));
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if (url.endsWith('/audio/transcriptions')) {
          res.end(
            JSON.stringify({
              text: 'um welcome to vectrail cloud workflow',
              words: [
                { word: 'um', start: 0.1, end: 0.35 },
                { word: 'welcome', start: 0.4, end: 0.85 },
                { word: 'to', start: 0.88, end: 1.05 },
                { word: 'vectrail', start: 1.08, end: 1.65 },
                { word: 'cloud', start: 1.7, end: 2.1 },
                { word: 'workflow', start: 2.15, end: 2.75 },
              ],
            })
          );
          return;
        }
        if (url.endsWith('/audio/speech')) {
          res.setHeader('Content-Type', 'audio/mpeg');
          res.end(fs.readFileSync(sampleTtsMp3));
          return;
        }
        const bodyStr = Buffer.concat(chunks).toString('utf8');
        if (bodyStr.includes('translate video caption lines')) {
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      items: [{ idx: 0, translation: '欢迎来到云端剪辑工作流' }],
                    }),
                  },
                },
              ],
            })
          );
          return;
        }
        if (bodyStr.includes('viral short-video producer')) {
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      highlights: [
                        {
                          title: 'Cloud Hook Highlight',
                          start: 0.35,
                          end: 2.8,
                          hookScore: 93,
                          reason: '云端语义命中核心开场',
                          socialCaption: 'Cloud AI 精选高光 #Vectrail',
                        },
                      ],
                    }),
                  },
                },
              ],
            })
          );
          return;
        }
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    cuts: [{ kind: 'filler', startIdx: 0, endIdx: 0, reason: 'hesitation filler' }],
                  }),
                },
              },
            ],
          })
        );
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      saveCloudAiConfig({
        baseUrl: `http://127.0.0.1:${port}/v1`,
        apiKey: 'sk-test-cloud-first',
        model: 'gpt-4o-mini',
        asrProvider: 'openai',
        asrModel: 'whisper-1',
      });

      const store = new ProjectStore();
      await store.importFiles([sampleVideo]);
      const asset = store.project.assets[0];
      store.project.clips.push(...makeClipsForAsset(store.project, asset, 0, 'V1', 'A1'));

      const tr = await transcribeMediaAsset(asset, 'auto');
      store.transcripts[asset.id] = tr;
      expect(tr.words.length).toBe(6);
      expect(requests).toContain('/v1/audio/transcriptions');

      const cleaned = await detectSpeechCutsCloudFirst(store.project, store.transcripts, { preferCloud: true });
      expect(cleaned.mode).toBe('cloud');
      expect(cleaned.fillerCount).toBe(1);

      const clipper = new HighlightClipperService(store);clipper.init();
      const hl = await clipper.extractHighlightsCloudFirst(asset.id, { minDuration: 1, maxDuration: 4, maxClips: 2, preferCloud:true });
      expect(hl.length).toBe(1);
      expect(hl[0].source).toBe('cloud');
      expect(hl[0].title).toBe('Cloud Hook Highlight');
      expect(requests.filter((r) => r === '/v1/chat/completions').length).toBe(2);

      // Verify Cloud TTS voiceover & bilingual caption translation
      const dubSvc = new VoiceDubbingService(store,async()=>true);
      dubSvc.init();
      const vo = await dubSvc.generateVoiceover({
        text: 'Hello cloud voiceover world',
        voice: 'nova',
        start: 0,
      });
      expect(vo.provider).toBe('openai');
      expect(fs.existsSync(vo.filePath)).toBe(true);
      expect(store.transcripts[vo.assetID]?.words.length).toBe(4);

      const trRes = await dubSvc.translateProjectCaptions({
        targetLanguage: '简体中文',
        bilingual: true,
        alsoGenerateDubbing: false,
      });
      expect(trRes.blocksTranslated).toBeGreaterThanOrEqual(1);
      const blocks = buildCaptionBlocks(store.project, store.transcripts);
      expect(blocks.some((b) => b.words.map((w) => w.text).join(' ').includes('欢迎来到云端剪辑工作流'))).toBe(true);
      expect(requests).toContain('/v1/audio/speech');
    } finally {
      saveCloudAiConfig(prevCfg);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 30000);
});
