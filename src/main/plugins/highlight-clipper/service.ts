import type { ProjectStore } from '../../state';
import type { VectrailPlugin } from '../types';
import { clipEnd, makeClipsForAsset, newId, snapFrame } from '../../../shared/project';
import { findBestMoments } from '../../../shared/autoPlanner';
import type { Transcript, TranscriptWord } from '../../../shared/types';
import { callCloudJsonCompletion } from '../../engine/cloudSpeech';
import { getCloudAiConfig } from '../../settings';

export interface HighlightClipSuggestion {
  id: string;
  assetID: string;
  assetName: string;
  title: string;
  start: number;
  end: number;
  duration: number;
  hookScore: number;
  reason: string;
  transcriptSnippet: string;
  socialCaption: string;
  source?: 'cloud' | 'local';
}

const HOOK_PATTERNS = [
  /\?|？|!|！/,
  /\b(why|how|secret|mistake|never|always|first|best|stop|wait|actually|truth|top\s+\d+)\b/i,
  /(为什么|怎么|核心|关键|秘密|真相|千万别|一定要|最重要|第一|其实|说白了|避坑)/,
  /\d+[%倍个条步分钟小时万]/,
];

function groupWordsIntoSentences(words: TranscriptWord[]): Array<{ start: number; end: number; text: string; words: TranscriptWord[] }> {
  if (!words.length) return [];
  const sentences: Array<{ start: number; end: number; text: string; words: TranscriptWord[] }> = [];
  let bucket: TranscriptWord[] = [words[0]];

  for (let i = 1; i < words.length; i++) {
    const prev = words[i - 1];
    const cur = words[i];
    const gap = cur.start - prev.end;
    const endsSentence = /[。！？.!?]$/.test(prev.text.trim());
    if (gap >= 0.48 || endsSentence || bucket.length >= 26) {
      sentences.push({
        start: bucket[0].start,
        end: bucket[bucket.length - 1].end,
        text: bucket.map((w) => w.text).join(' ').trim(),
        words: bucket,
      });
      bucket = [cur];
    } else {
      bucket.push(cur);
    }
  }
  if (bucket.length) {
    sentences.push({
      start: bucket[0].start,
      end: bucket[bucket.length - 1].end,
      text: bucket.map((w) => w.text).join(' ').trim(),
      words: bucket,
    });
  }
  return sentences;
}

function scoreSegment(text: string, words: TranscriptWord[], start: number, end: number): { score: number; reason: string } {
  const dur = Math.max(0.5, end - start);
  const wps = words.length / dur;
  let score = 52;
  const reasons: string[] = [];

  // Ideal conversational density (1.8 .. 4.2 tokens/sec)
  if (wps >= 1.6 && wps <= 4.5) {
    score += 14;
    reasons.push('节奏紧凑');
  } else if (wps < 1.0) {
    score -= 10;
  }

  // Hook strength in opening 40%
  const opening = text.slice(0, Math.max(24, Math.floor(text.length * 0.4)));
  let hookHits = 0;
  for (const pat of HOOK_PATTERNS) {
    if (pat.test(opening)) hookHits++;
  }
  if (hookHits > 0) {
    score += Math.min(22, hookHits * 9);
    reasons.push('强开场 Hook');
  }

  // Ideal short-clip duration (15..45s)
  if (dur >= 14 && dur <= 45) {
    score += 10;
    reasons.push('适配竖屏时长');
  } else if (dur >= 8 && dur < 14) {
    score += 4;
  }

  return {
    score: Math.max(10, Math.min(99, Math.round(score))),
    reason: reasons.length ? reasons.join(' · ') : '语义完整高密段落',
  };
}

export class HighlightClipperService implements VectrailPlugin {
  readonly id = 'highlight-clipper';
  readonly name = 'Long-Video Highlight Clipper';
  readonly nameZh = '长视频高光拆条';
  readonly version = '0.1.0';
  readonly description = 'Extracts high-retention short clip segments, hooks, and social captions from long transcripts.';
  readonly descriptionZh = '基于长视频转录文本自动挖掘高留存高光片段，生成黄金 Hook 与发布文案并一键入轨。';
  readonly defaultEnabled = true;

  private active = false;
  private cloudJob?:AbortController;

  constructor(private readonly store: ProjectStore) {}

  init(): void {
    this.active = true;
  }

  dispose(): void {
    this.cancelCloud();
    this.active = false;
  }

  cancelCloud():boolean { if(!this.cloudJob)return false; this.cloudJob.abort();return true; }

  getHealth(): { healthy: boolean; error?: string; state?:'busy' } {
    return this.cloudJob ? {healthy:true,state:'busy'} : { healthy: true };
  }

  async transcribeCloud(assetId:string):Promise<Transcript>{
    if(!this.active)throw new Error('Highlight Clipper plugin is disabled.');
    if(this.cloudJob)throw new Error('A cloud highlight request is already running.');
    const controller=new AbortController();this.cloudJob=controller;
    try{return await this.store.transcribeAsset(assetId,'auto',{cloudOnly:true,cancellation:controller.signal});}
    catch(err){if(controller.signal.aborted)throw new Error('Cloud transcription cancelled.');throw err;}
    finally{if(this.cloudJob===controller)this.cloudJob=undefined;}
  }

  isActive(): boolean {
    return this.active;
  }

  extractHighlights(
    assetID: string,
    options: { minDuration?: number; maxDuration?: number; maxClips?: number } = {}
  ): HighlightClipSuggestion[] {
    const asset = this.store.project.assets.find((a) => a.id === assetID);
    if (!asset) throw new Error(`Unknown asset_id: ${assetID}`);

    const minDur = Math.max(4, options.minDuration ?? 12);
    const maxDur = Math.max(minDur + 4, Math.min(90, options.maxDuration ?? 42));
    const maxClips = Math.max(1, Math.min(12, options.maxClips ?? 5));
    const tr: Transcript | undefined = this.store.transcripts[assetID];

    if (!tr?.words.length) {
      const analysis = this.store.clipAnalyses[assetID];
      if (!analysis) return [];
      const moments = findBestMoments(analysis, Math.min(maxDur, 20), maxClips);
      return moments.map((m, idx) => ({
        id: newId(),
        assetID: asset.id,
        assetName: asset.name,
        title: `${asset.name} 高光 #${idx + 1}`,
        start: Math.max(0, m.start),
        end: Math.min(asset.duration, m.end),
        duration: Math.max(0.5, Math.min(asset.duration, m.end) - Math.max(0, m.start)),
        hookScore: Math.round(Math.min(95, Math.max(55, m.score * 100))),
        reason: '画面动作与清晰度峰值片段',
        transcriptSnippet: '',
        socialCaption: `${asset.name} 精彩片段 #短视频 #高光时刻`,
        source: 'local',
      }));
    }

    const sentences = groupWordsIntoSentences(tr.words);
    if (!sentences.length) return [];

    const candidates: HighlightClipSuggestion[] = [];
    for (let i = 0; i < sentences.length; i++) {
      let j = i;
      let words: TranscriptWord[] = [...sentences[i].words];
      while (j + 1 < sentences.length && sentences[j + 1].end - sentences[i].start <= maxDur) {
        j++;
        words = words.concat(sentences[j].words);
        if (sentences[j].end - sentences[i].start >= minDur && j > i) {
          // Allow natural pause boundary stop if we already reached good length
          if (sentences[j].end - sentences[i].start >= (minDur + maxDur) * 0.55) break;
        }
      }

      const start = Math.max(0, sentences[i].start - 0.08);
      const end = Math.min(asset.duration, sentences[j].end + 0.12);
      const dur = end - start;
      if (dur < Math.min(4, asset.duration * 0.4)) continue;

      const text = words.map((w) => w.text).join(' ').trim();
      const { score, reason } = scoreSegment(text, words, start, end);
      const cleanTitle = text.replace(/[。！？.!?]+/g, ' ').trim().slice(0, 28) || `${asset.name} #${candidates.length + 1}`;
      candidates.push({
        id: newId(),
        assetID: asset.id,
        assetName: asset.name,
        title: cleanTitle,
        start: Math.round(start * 1000) / 1000,
        end: Math.round(end * 1000) / 1000,
        duration: Math.round(dur * 1000) / 1000,
        hookScore: score,
        reason,
        transcriptSnippet: text.slice(0, 140),
        socialCaption: `「${cleanTitle}」\n\n${text.slice(0, 80)}...\n#干货分享 #精选切片`,
        source: 'local',
      });
    }

    // Greedily pick non-overlapping highest-scoring highlights
    candidates.sort((a, b) => b.hookScore - a.hookScore || b.duration - a.duration);
    const picked: HighlightClipSuggestion[] = [];
    for (const cand of candidates) {
      const overlaps = picked.some(
        (p) => Math.min(cand.end, p.end) - Math.max(cand.start, p.start) > Math.min(cand.duration, p.duration) * 0.35
      );
      if (!overlaps) picked.push(cand);
      if (picked.length >= maxClips) break;
    }
    return picked.sort((a, b) => a.start - b.start);
  }

  /**
   * Default local highlight extraction. The cloud branch must be explicitly chosen; configuration alone is not consent. Errors are surfaced instead of silently falling back.
   */
  async extractHighlightsCloudFirst(
    assetID: string,
    options: { minDuration?: number; maxDuration?: number; maxClips?: number; preferCloud?: boolean } = {}
  ): Promise<HighlightClipSuggestion[]> {
    const asset = this.store.project.assets.find((a) => a.id === assetID);
    if (!asset) throw new Error(`Unknown asset_id: ${assetID}`);

    const minDur = Math.max(4, options.minDuration ?? 12);
    const maxDur = Math.max(minDur + 4, Math.min(90, options.maxDuration ?? 42));
    const maxClips = Math.max(1, Math.min(12, options.maxClips ?? 5));
    const tr: Transcript | undefined = this.store.transcripts[assetID];
    const cfg = getCloudAiConfig();

    if (options.preferCloud === true) {
      if(!cfg.apiKey.trim()) throw new Error('Configure the Cloud AI provider first, or select local analysis.');
      if(!tr?.words.length) throw new Error('Cloud semantic highlights require an existing transcript. Prepare transcription separately.');
      if(!this.active) throw new Error('Open the enabled Highlight Clipper before requesting cloud analysis.');
      if(this.cloudJob) throw new Error('A cloud highlight request is already running.');
      const controller=new AbortController();this.cloudJob=controller;
      const sentences = groupWordsIntoSentences(tr.words);
      const packed = sentences
        .slice(0, 180)
        .map((s) => `[${s.start.toFixed(1)}s-${s.end.toFixed(1)}s] ${s.text}`)
        .join('\n');
      try {
        const res = await callCloudJsonCompletion<{
          highlights?: Array<{
            title?: string;
            start?: number;
            end?: number;
            hookScore?: number;
            reason?: string;
            socialCaption?: string;
          }>;
        }>(
          'You are a viral short-video producer. Pick the strongest self-contained highlight segments from the timestamped transcript. Return strict JSON {"highlights":[{"title":string,"start":number,"end":number,"hookScore":number,"reason":string,"socialCaption":string}]}. Keep each clip duration near the requested [minDuration, maxDuration] range and never exceed asset duration.',
          `Asset: ${asset.name} (${asset.duration.toFixed(1)}s)\nTarget duration: ${minDur}s - ${maxDur}s, max_clips=${maxClips}\nTranscript:\n${packed}`, 60000, controller.signal
        );
        controller.signal.throwIfAborted();

        const valid = (res.highlights ?? [])
          .map((h, idx) => {
            const start = Math.max(0, Math.min(asset.duration - 0.5, Number(h.start ?? 0)));
            const end = Math.min(asset.duration, Math.max(start + 1, Number(h.end ?? start + minDur)));
            const snippet = tr.words
              .filter((w) => w.end >= start && w.start <= end)
              .map((w) => w.text)
              .join(' ')
              .trim()
              .slice(0, 140);
            return {
              id: newId(),
              assetID: asset.id,
              assetName: asset.name,
              title: String(h.title ?? `${asset.name} 高光 #${idx + 1}`).trim(),
              start: Math.round(start * 1000) / 1000,
              end: Math.round(end * 1000) / 1000,
              duration: Math.round((end - start) * 1000) / 1000,
              hookScore: Math.max(10, Math.min(99, Math.round(Number(h.hookScore ?? 85)))),
              reason: String(h.reason ?? '云端 AI 语义精选高光').trim(),
              transcriptSnippet: snippet,
              socialCaption: String(h.socialCaption ?? `${h.title ?? asset.name} #精选切片`).trim(),
              source: 'cloud' as const,
            };
          })
          .filter((h) => h.duration >= 1.5)
          .slice(0, maxClips);

        if (valid.length > 0) {
          return valid.sort((a, b) => a.start - b.start);
        }
        throw new Error('Cloud provider returned no valid highlight clips. Retry or choose local analysis.');
      } catch(err) {
        if(controller.signal.aborted) throw new Error('Cloud highlight request cancelled.');
        throw err;
      } finally { if(this.cloudJob===controller)this.cloudJob=undefined; }
    }

    return this.extractHighlights(assetID, options);
  }

  insertHighlightsToTimeline(
    assetID: string,
    segments: Array<{ start: number; end: number; title?: string }>,
    options: { fadeSec?: number; appendToEnd?: boolean; gapSec?: number } = {}
  ): { insertedClips: number; timelineStart: number; timelineEnd: number } {
    const asset = this.store.project.assets.find((a) => a.id === assetID);
    if (!asset) throw new Error(`Unknown asset_id: ${assetID}`);
    if (!segments.length) return { insertedClips: 0, timelineStart: 0, timelineEnd: 0 };

    const fadeSec = options.fadeSec ?? 0.03;
    const gapSec = Math.max(0, options.gapSec ?? 0);
    let insertedClips = 0;
    let timelineStart = 0;
    let cursor = 0;

    this.store.mutate((p) => {
      const v1 = p.videoTracks[0]?.id ?? 'V1';
      const a1 = p.audioTracks[0]?.id ?? 'A1';
      if (options.appendToEnd !== false) {
        cursor = p.clips.reduce((mx, c) => Math.max(mx, clipEnd(c)), 0);
      }
      timelineStart = snapFrame(cursor, p.fps);

      for (let i = 0; i < segments.length; i++) {
        const seg = segments[i];
        const srcStart = Math.max(0, seg.start);
        const dur = Math.max(0.2, Math.min(asset.duration - srcStart, seg.end - srcStart));
        const created = makeClipsForAsset(p, asset, snapFrame(cursor, p.fps), v1, a1, srcStart, dur);
        for (const c of created) {
          if (c.kind === 'video' || c.kind === 'audio') {
            c.fadeIn = Math.min(fadeSec, c.duration * 0.25);
            c.fadeOut = Math.min(fadeSec, c.duration * 0.25);
          }
          p.clips.push(c);
          insertedClips++;
        }
        cursor += dur + gapSec;
      }
    });

    return {
      insertedClips,
      timelineStart,
      timelineEnd: Math.round(cursor * 1000) / 1000,
    };
  }
}
