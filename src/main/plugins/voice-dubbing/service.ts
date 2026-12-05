import fs from 'node:fs';
import path from 'node:path';
import type { ProjectStore } from '../../state';
import type { VectrailPlugin } from '../types';
import { getCacheDir } from '../../engine/ffmpeg';
import { getCloudAiConfig, resolveCloudAsrConfig } from '../../settings';
import { callCloudJsonCompletion } from '../../engine/cloudSpeech';
import { addTrack, makeClipsForAsset, newId, snapFrame } from '../../../shared/project';
import { buildCaptionBlocks, defaultCaptionStyle } from '../../../shared/captions';
import type { CaptionFix, TranscriptWord } from '../../../shared/types';

export interface VoiceoverRequest {
  text: string;
  provider?: 'openai' | 'elevenlabs';
  voice?: string;
  model?: string;
  speed?: number;
  start?: number;
  trackName?: string;
  duckMusic?: boolean;
}

export interface VoiceoverResult {
  assetID: string;
  clipID: string;
  trackID: string;
  filePath: string;
  duration: number;
  provider: 'openai' | 'elevenlabs';
}

export interface CaptionTranslationRequest {
  targetLanguage: string;
  bilingual?: boolean;
  alsoGenerateDubbing?: boolean;
  voice?: string;
}

export interface CaptionTranslationResult {
  blocksTranslated: number;
  targetLanguage: string;
  bilingual: boolean;
  translatedText: string;
  dubbing?: VoiceoverResult;
}

function estimateWordsFromText(text: string, duration: number): TranscriptWord[] {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const totalDur = Math.max(0.4, duration);
  const weights = parts.map((p) => p.length + 1);
  const sum = weights.reduce((a, b) => a + b, 0);
  let t = 0;
  return parts.map((p, idx) => {
    const d = (totalDur * weights[idx]) / sum;
    const w: TranscriptWord = {
      start: Math.round(t * 1000) / 1000,
      end: Math.round((t + d) * 1000) / 1000,
      text: p,
    };
    t += d;
    return w;
  });
}

export class VoiceDubbingService implements VectrailPlugin {
  readonly id = 'voice-clone-dubbing';
  readonly name = 'AI Voiceover & Multi-Language Dubbing';
  readonly nameZh = 'AI 云端配音与多语种译制';
  readonly version = '0.1.0';
  readonly description = 'Cloud-first TTS voiceover synthesis, multi-language caption translation, and auto-ducked dubbing.';
  readonly descriptionZh = '基于云端 TTS 与大模型，一键生成旁白配音、多语种双语字幕翻译与自动避让配音音轨。';
  readonly defaultEnabled = true;

  private active = false;

  constructor(private readonly store: ProjectStore) {}

  init(): void {
    this.active = true;
  }

  dispose(): void {
    this.active = false;
  }

  getHealth(): { healthy: boolean; error?: string } {
    const cfg = getCloudAiConfig();
    const asr = resolveCloudAsrConfig(cfg);
    if (!asr.apiKey && !cfg.apiKey.trim()) {
      return { healthy: true, error: 'Configure Cloud AI API Key in Settings to synthesize voiceovers.' };
    }
    return { healthy: true };
  }

  isActive(): boolean {
    return this.active;
  }

  async synthesizeSpeechAudio(req: VoiceoverRequest): Promise<{ buffer: Buffer; provider: 'openai' | 'elevenlabs' }> {
    const text = req.text.trim();
    if (!text) throw new Error('Voiceover text cannot be empty.');

    const cfg = getCloudAiConfig();
    const asr = resolveCloudAsrConfig(cfg);
    const provider = req.provider ?? (asr.provider === 'elevenlabs' ? 'elevenlabs' : 'openai');

    if (provider === 'elevenlabs') {
      const apiKey = (cfg.asrProvider === 'elevenlabs' ? asr.apiKey : cfg.asrApiKey || cfg.apiKey).trim();
      if (!apiKey) throw new Error('Configure your ElevenLabs / Cloud AI API Key in Settings first.');
      const baseUrl = (cfg.asrProvider === 'elevenlabs' ? asr.baseUrl : 'https://api.elevenlabs.io').replace(/\/+$/, '');
      const voiceId = (req.voice || '21m00Tcm4TlvDq8ikWAM').trim();
      const res = await fetch(`${baseUrl}/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'xi-api-key': apiKey,
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({
          text,
          model_id: req.model || 'eleven_multilingual_v2',
        }),
        signal: AbortSignal.timeout(120000),
      });
      if (!res.ok) {
        throw new Error(`ElevenLabs TTS HTTP ${res.status}: ${await res.text()}`);
      }
      return { buffer: Buffer.from(await res.arrayBuffer()), provider: 'elevenlabs' };
    }

    const apiKey = (cfg.apiKey || asr.apiKey).trim();
    if (!apiKey) throw new Error('Configure your Cloud AI API Key in Settings first.');
    const baseUrl = cfg.baseUrl.replace(/\/+$/, '');
    const res = await fetch(`${baseUrl}/audio/speech`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: req.model || 'tts-1',
        input: text,
        voice: req.voice || 'nova',
        speed: Math.min(4, Math.max(0.25, req.speed ?? 1)),
        response_format: 'mp3',
      }),
      signal: AbortSignal.timeout(120000),
    });
    if (!res.ok) {
      throw new Error(`Cloud TTS HTTP ${res.status}: ${await res.text()}`);
    }
    return { buffer: Buffer.from(await res.arrayBuffer()), provider: 'openai' };
  }

  async generateVoiceover(req: VoiceoverRequest): Promise<VoiceoverResult> {
    const { buffer, provider } = await this.synthesizeSpeechAudio(req);
    const dir = getCacheDir('Voiceovers');
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, `vo-${newId().slice(0, 8)}.mp3`);
    fs.writeFileSync(filePath, buffer);

    const imported = await this.store.importFiles([filePath]);
    const asset = imported[0] ?? this.store.project.assets.find((a) => a.path === filePath);
    if (!asset) throw new Error('Failed to import synthesized voiceover audio.');

    const words = estimateWordsFromText(req.text, asset.duration);
    if (words.length) {
      this.store.transcripts[asset.id] = { duration: asset.duration, words };
    }

    let insertedClipId = '';
    let targetTrackId = 'A1';
    this.store.mutate((p) => {
      const requestedTrack = req.trackName?.trim();
      if (requestedTrack) {
        const found = p.audioTracks.find(
          (t, idx) => t.id === requestedTrack || `A${idx + 1}` === requestedTrack.toUpperCase()
        );
        targetTrackId = found ? found.id : addTrack(p, 'audio').id;
      } else {
        const a1HasClips = p.clips.some((c) => c.trackID === (p.audioTracks[0]?.id ?? 'A1'));
        if (a1HasClips) {
          targetTrackId = p.audioTracks[1]?.id ?? addTrack(p, 'audio').id;
        } else {
          targetTrackId = p.audioTracks[0]?.id ?? addTrack(p, 'audio').id;
        }
      }

      const startAt = req.start !== undefined ? Math.max(0, snapFrame(req.start, p.fps)) : snapFrame(this.store.playhead, p.fps);
      const created = makeClipsForAsset(p, asset, startAt, p.videoTracks[0]?.id ?? 'V1', targetTrackId);
      for (const c of created) {
        c.captioned = true;
        c.fadeIn = Math.min(0.03, c.duration * 0.2);
        c.fadeOut = Math.min(0.03, c.duration * 0.2);
        p.clips.push(c);
        insertedClipId = c.id;
      }
      if (!p.captions) {
        p.captions = defaultCaptionStyle();
      }
      if (req.duckMusic !== false) {
        for (const tr of p.audioTracks) {
          if (tr.id !== targetTrackId && p.clips.some((c) => c.trackID === tr.id && !c.linkID)) {
            tr.duckUnder = targetTrackId;
            tr.duckDB = tr.duckDB ?? -10;
          }
        }
      }
    });

    return {
      assetID: asset.id,
      clipID: insertedClipId,
      trackID: targetTrackId,
      filePath,
      duration: Math.round(asset.duration * 1000) / 1000,
      provider,
    };
  }

  async translateProjectCaptions(req: CaptionTranslationRequest): Promise<CaptionTranslationResult> {
    const targetLanguage = req.targetLanguage.trim();
    if (!targetLanguage) throw new Error('targetLanguage is required.');

    const blocks = buildCaptionBlocks(this.store.project, this.store.transcripts);
    if (!blocks.length) {
      throw new Error('No caption blocks found. Transcribe speech media and enable Captions first.');
    }

    const payload = blocks.map((b, idx) => ({
      idx,
      text: b.words.map((w) => w.text).join(' ').trim(),
    }));
    const translated = await callCloudJsonCompletion<{
      items?: Array<{ idx?: number; translation?: string }>;
    }>(
      `You translate video caption lines naturally into ${targetLanguage} keeping concise subtitle rhythm. Return strict JSON {"items":[{"idx":number,"translation":string}]}.`,
      JSON.stringify(payload)
    );

    const byIdx = new Map<number, string>();
    for (const item of translated.items ?? []) {
      if (typeof item.idx === 'number' && typeof item.translation === 'string' && item.translation.trim()) {
        byIdx.set(item.idx, item.translation.trim());
      }
    }

    const bilingual = Boolean(req.bilingual);
    const translatedLines: string[] = [];

    this.store.mutate((p) => {
      p.captions = p.captions ? { ...p.captions, hidden: false } : defaultCaptionStyle();
      p.captionFixes = { ...(p.captionFixes ?? {}) };

      for (let i = 0; i < blocks.length; i++) {
        const blk = blocks[i];
        const trText = byIdx.get(i);
        if (!trText) continue;
        translatedLines.push(trText);

        const origText = blk.words.map((w) => w.text).join(' ').trim();
        const finalText = bilingual ? `${origText}\n${trText}` : trText;
        const existing = [...(p.captionFixes[blk.assetID] ?? [])];
        const allStarts = blk.words.flatMap((w) => (w.covers?.length ? w.covers : [w.source]));
        if (!allStarts.length) continue;

        const upsertFix = (fix: CaptionFix) => {
          const idx = existing.findIndex((x) => Math.abs(x.start - fix.start) < 0.0005);
          if (idx >= 0) existing[idx] = fix;
          else existing.push(fix);
        };

        upsertFix({ start: allStarts[0], text: finalText, merged: false });
        for (let k = 1; k < allStarts.length; k++) {
          upsertFix({ start: allStarts[k], merged: true });
        }
        p.captionFixes[blk.assetID] = existing;
      }
    });

    const translatedText = translatedLines.join(' ');
    let dubbing: VoiceoverResult | undefined;
    if (req.alsoGenerateDubbing && translatedText.trim()) {
      const firstStart = blocks[0]?.start ?? 0;
      const dubTrackId = this.store.project.audioTracks[1]?.id ?? 'A2';
      dubbing = await this.generateVoiceover({
        text: translatedText,
        voice: req.voice,
        start: firstStart,
        trackName: dubTrackId,
        duckMusic: true,
      });
    }

    return {
      blocksTranslated: translatedLines.length,
      targetLanguage,
      bilingual,
      translatedText,
      ...(dubbing ? { dubbing } : {}),
    };
  }
}
