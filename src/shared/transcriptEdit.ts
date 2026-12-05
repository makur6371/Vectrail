import { Clip, Project, Transcript } from './types';
import {
  clampClipFades,
  clipEnd,
  isTrackLocked,
  linkedIds,
  rippleDeleteRange,
  snapFrame,
} from './project';
import { clipSourceLength, clipTimelineSpan } from './speedRamp';

export interface TimelineTranscriptToken {
  id: string;
  clipID: string;
  trackID: string;
  assetID: string;
  wordIndex: number;
  text: string;
  normalized: string;
  start: number;
  end: number;
  sourceStart: number;
  sourceEnd: number;
}

export type CutCandidateKind = 'silence' | 'filler' | 'retake';

export interface CutCandidate {
  id: string;
  kind: CutCandidateKind;
  start: number;
  end: number;
  duration: number;
  label: string;
  tokenIds: string[];
}

export interface CutRange {
  start: number;
  end: number;
}

export interface CutAuditIssue {
  kind:
    | 'word_clipped'
    | 'missing_audio_fade'
    | 'tiny_sliver'
    | 'short_black_gap'
    | 'caption_safe_zone'
    | 'unrestored_log_clip'
    | 'audio_clipping_risk';
  severity: 'warn' | 'info';
  time: number;
  clipID?: string;
  trackID?: string;
  message: string;
}

export interface CutAuditReport {
  issueCount: number;
  wordClippedCount: number;
  missingFadeCount: number;
  tinySliverCount: number;
  shortGapCount: number;
  safeZoneCount: number;
  logGradeCount: number;
  clippingRiskCount: number;
  issues: CutAuditIssue[];
}

const ENGLISH_FILLERS = new Set([
  'uh',
  'um',
  'umm',
  'uhh',
  'uhm',
  'er',
  'err',
  'ah',
  'eh',
  'hmm',
  'hm',
  'mhm',
]);

const CHINESE_STRICT_FILLERS = new Set(['嗯', '呃', '额', '唔', '诶']);
const CHINESE_PAUSE_FILLERS = new Set(['啊', '那个', '就是说', '怎么说呢', '然后呢', '对吧']);

export function normalizeSpeechToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[\s.,!?;:'"()[\]{}，。！？；：“”‘’（）【】、…—-]+/, '')
    .replace(/[\s.,!?;:'"()[\]{}，。！？；：“”‘’（）【】、…—-]+$/, '');
}

function pickPrimarySpokenClips(project: Project, transcripts: Record<string, Transcript>): Clip[] {
  const candidates = project.clips
    .filter((c) => (c.kind === 'video' || c.kind === 'audio') && Boolean(c.assetID && transcripts[c.assetID]?.words.length))
    .sort((a, b) => {
      if (Math.abs(a.start - b.start) > 1e-4) return a.start - b.start;
      if (a.kind !== b.kind) return a.kind === 'video' ? -1 : 1;
      return a.trackID.localeCompare(b.trackID);
    });

  const chosen: Clip[] = [];
  for (const clip of candidates) {
    const end = clipEnd(clip);
    const shadowed = chosen.some(
      (other) =>
        other.assetID === clip.assetID &&
        Math.min(end, clipEnd(other)) - Math.max(clip.start, other.start) > 0.05
    );
    if (!shadowed) chosen.push(clip);
  }
  return chosen;
}

/**
 * Maps word-level asset transcripts onto active timeline clips in chronological order.
 */
export function mapTranscriptToTimeline(
  project: Project,
  transcripts: Record<string, Transcript>
): { tokens: TimelineTranscriptToken[]; clips: Clip[] } {
  const clips = pickPrimarySpokenClips(project, transcripts);
  const tokens: TimelineTranscriptToken[] = [];

  for (const clip of clips) {
    if (!clip.assetID) continue;
    const tr = transcripts[clip.assetID];
    if (!tr?.words.length) continue;
    const s0 = clip.sourceStart ?? 0;
    const s1 = s0 + clipSourceLength(clip);
    const cEnd = clipEnd(clip);

    for (let i = 0; i < tr.words.length; i++) {
      const w = tr.words[i];
      const mid = (w.start + w.end) / 2;
      if (mid < s0 || mid >= s1) continue;
      const a = Math.min(cEnd, Math.max(clip.start, clip.start + clipTimelineSpan(clip, s0, Math.max(s0, w.start))));
      const b = Math.min(cEnd, Math.max(a, clip.start + clipTimelineSpan(clip, s0, Math.min(s1, w.end))));
      if (b - a <= 0.005) continue;
      const normalized = normalizeSpeechToken(w.text);
      tokens.push({
        id: `${clip.id}:${i}`,
        clipID: clip.id,
        trackID: clip.trackID,
        assetID: clip.assetID,
        wordIndex: i,
        text: w.text,
        normalized,
        start: a,
        end: b,
        sourceStart: w.start,
        sourceEnd: w.end,
      });
    }
  }

  tokens.sort((a, b) => a.start - b.start || a.end - b.end);
  return { tokens, clips };
}

/**
 * Detects dead-air pauses between spoken words and at clip heads/tails.
 */
export function detectSilenceCandidates(
  project: Project,
  transcripts: Record<string, Transcript>,
  options: { minGapSec?: number; padSec?: number; includeClipEdges?: boolean } = {}
): CutCandidate[] {
  const minGapSec = Math.max(0.25, options.minGapSec ?? 0.55);
  const padSec = Math.max(0, Math.min(0.2, options.padSec ?? 0.08));
  const includeClipEdges = options.includeClipEdges ?? true;
  const { tokens, clips } = mapTranscriptToTimeline(project, transcripts);
  if (!tokens.length) return [];

  const out: CutCandidate[] = [];
  const byClip = new Map<string, TimelineTranscriptToken[]>();
  for (const tok of tokens) {
    const arr = byClip.get(tok.clipID) ?? [];
    arr.push(tok);
    byClip.set(tok.clipID, arr);
  }

  if (includeClipEdges) {
    for (const clip of clips) {
      const list = byClip.get(clip.id);
      if (!list?.length) continue;
      const leadGap = list[0].start - clip.start;
      if (leadGap >= minGapSec) {
        const cutEnd = list[0].start - padSec;
        if (cutEnd - clip.start >= 0.15) {
          out.push({
            id: `sil-head-${clip.id}`,
            kind: 'silence',
            start: clip.start,
            end: cutEnd,
            duration: cutEnd - clip.start,
            label: `${(cutEnd - clip.start).toFixed(2)}s`,
            tokenIds: [],
          });
        }
      }
      const last = list[list.length - 1];
      const tailGap = clipEnd(clip) - last.end;
      if (tailGap >= minGapSec) {
        const cutStart = last.end + padSec;
        const cEnd = clipEnd(clip);
        if (cEnd - cutStart >= 0.15) {
          out.push({
            id: `sil-tail-${clip.id}`,
            kind: 'silence',
            start: cutStart,
            end: cEnd,
            duration: cEnd - cutStart,
            label: `${(cEnd - cutStart).toFixed(2)}s`,
            tokenIds: [],
          });
        }
      }
    }
  }

  for (let i = 0; i < tokens.length - 1; i++) {
    const prev = tokens[i];
    const next = tokens[i + 1];
    const rawGap = next.start - prev.end;
    if (rawGap < minGapSec) continue;
    const cutStart = prev.end + padSec;
    const cutEnd = next.start - padSec;
    if (cutEnd - cutStart < 0.15) continue;
    out.push({
      id: `sil-${prev.id}-${next.id}`,
      kind: 'silence',
      start: cutStart,
      end: cutEnd,
      duration: cutEnd - cutStart,
      label: `${(cutEnd - cutStart).toFixed(2)}s`,
      tokenIds: [],
    });
  }

  out.sort((a, b) => a.start - b.start);
  return out;
}

/**
 * Detects standalone filler words and hesitation utterances.
 */
export function detectFillerCandidates(
  tokens: TimelineTranscriptToken[],
  extraFillers: string[] = []
): CutCandidate[] {
  const extra = new Set(extraFillers.map(normalizeSpeechToken).filter(Boolean));
  const out: CutCandidate[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const norm = tok.normalized;
    if (!norm) continue;
    const prev = tokens[i - 1];
    const next = tokens[i + 1];
    const gapBefore = prev ? tok.start - prev.end : 1;
    const gapAfter = next ? next.start - tok.end : 1;
    const isIsolated = gapBefore >= 0.14 || gapAfter >= 0.14;

    const hit =
      ENGLISH_FILLERS.has(norm) ||
      CHINESE_STRICT_FILLERS.has(norm) ||
      extra.has(norm) ||
      (CHINESE_PAUSE_FILLERS.has(norm) && isIsolated);

    if (!hit) continue;
    const pad = 0.02;
    const start = Math.max(0, tok.start - pad);
    const end = tok.end + pad;
    out.push({
      id: `fil-${tok.id}`,
      kind: 'filler',
      start,
      end,
      duration: end - start,
      label: tok.text.trim(),
      tokenIds: [tok.id],
    });
  }

  return out;
}

/**
 * Detects immediate false-start retakes where the speaker repeats a 2..7 token phrase.
 */
export function detectRetakeCandidates(
  tokens: TimelineTranscriptToken[],
  options: { maxPhraseWords?: number; maxRestartGapSec?: number } = {}
): CutCandidate[] {
  const maxN = Math.min(8, Math.max(2, options.maxPhraseWords ?? 6));
  const maxRestartGapSec = Math.max(0.5, options.maxRestartGapSec ?? 4.0);
  const out: CutCandidate[] = [];
  const usedUntilIndex = new Set<number>();

  let i = 0;
  while (i < tokens.length - 3) {
    if (!tokens[i].normalized || usedUntilIndex.has(i)) {
      i++;
      continue;
    }

    let matched: { len: number; restartIdx: number } | undefined;
    for (let len = maxN; len >= 2; len--) {
      if (i + len >= tokens.length) continue;
      const phrase = tokens.slice(i, i + len).map((t) => t.normalized);
      if (phrase.some((p) => !p)) continue;

      for (let j = i + len; j <= Math.min(tokens.length - len, i + len + 4); j++) {
        const gap = tokens[j].start - tokens[i + len - 1].end;
        if (gap < 0 || gap > maxRestartGapSec) continue;
        let same = true;
        for (let k = 0; k < len; k++) {
          if (tokens[j + k].normalized !== phrase[k]) {
            same = false;
            break;
          }
        }
        if (same) {
          matched = { len, restartIdx: j };
          break;
        }
      }
      if (matched) break;
    }

    if (!matched) {
      i++;
      continue;
    }

    const firstTok = tokens[i];
    const restartTok = tokens[matched.restartIdx];
    const cutStart = Math.max(0, firstTok.start - 0.02);
    const cutEnd = Math.max(cutStart + 0.05, restartTok.start - 0.04);
    const sliced = tokens.slice(i, matched.restartIdx);
    for (let k = i; k < matched.restartIdx; k++) usedUntilIndex.add(k);

    out.push({
      id: `ret-${firstTok.id}`,
      kind: 'retake',
      start: cutStart,
      end: cutEnd,
      duration: cutEnd - cutStart,
      label: sliced.map((t) => t.text).join(' ').trim(),
      tokenIds: sliced.map((t) => t.id),
    });

    i = matched.restartIdx;
  }

  return out;
}

export function mergeCutRanges(ranges: CutRange[], mergeGapSec = 0.04): CutRange[] {
  const cleaned = ranges
    .filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end - r.start > 0.02)
    .map((r) => ({ start: Math.max(0, r.start), end: Math.max(0, r.end) }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (!cleaned.length) return [];

  const merged: CutRange[] = [{ ...cleaned[0] }];
  for (let i = 1; i < cleaned.length; i++) {
    const cur = cleaned[i];
    const prev = merged[merged.length - 1];
    if (cur.start <= prev.end + mergeGapSec) {
      prev.end = Math.max(prev.end, cur.end);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

function resolveTracksForCut(project: Project, a: number, b: number, scope: 'spoken_linked' | 'all'): Set<string> {
  if (scope === 'all') {
    return new Set([...project.videoTracks, ...project.audioTracks].filter((t) => !t.locked).map((t) => t.id));
  }
  const primaryAudioId = project.audioTracks[0]?.id ?? 'A1';
  const overlapping = project.clips
    .filter((c) => {
      if (!(c.start < b && clipEnd(c) > a)) return false;
      if (c.kind !== 'audio') return true;
      // Keep unlinked background music/SFX on secondary audio tracks (A2+) untouched during speech cleanup.
      return c.trackID === primaryAudioId || Boolean(c.linkID);
    })
    .map((c) => c.id);
  if (!overlapping.length) {
    return new Set(
      [...project.videoTracks.slice(0, 1), ...project.audioTracks.slice(0, 1)]
        .filter((t) => !t.locked)
        .map((t) => t.id)
    );
  }
  const group = linkedIds(project, overlapping);
  const tracks = new Set<string>();
  for (const c of project.clips) {
    if (group.has(c.id) && !isTrackLocked(project, c.trackID)) {
      tracks.add(c.trackID);
    }
  }
  return tracks;
}

function applyFadeAtCutBoundary(project: Project, cutTime: number, trackIds: Set<string>, fadeSec: number): number {
  if (fadeSec <= 0) return 0;
  const eps = 1.5 / Math.max(1, project.fps);
  let touched = 0;
  for (const c of project.clips) {
    if (!trackIds.has(c.trackID) || (c.kind !== 'audio' && c.kind !== 'video')) continue;
    if (Math.abs(clipEnd(c) - cutTime) <= eps && (c.fadeOut ?? 0) < fadeSec) {
      c.fadeOut = fadeSec;
      clampClipFades(c);
      touched++;
    }
    if (Math.abs(c.start - cutTime) <= eps && (c.fadeIn ?? 0) < fadeSec) {
      c.fadeIn = fadeSec;
      clampClipFades(c);
      touched++;
    }
  }
  return touched;
}

/**
 * Ripple-deletes timeline ranges from back to front and applies 30ms anti-pop fades at cut edges.
 */
export function applyTimelineCutRanges(
  project: Project,
  ranges: CutRange[],
  options: { fadeSec?: number; scope?: 'spoken_linked' | 'all' } = {}
): { cutsApplied: number; removedSeconds: number; fadesApplied: number } {
  const fadeSec = options.fadeSec ?? 0.03;
  const scope = options.scope ?? 'spoken_linked';
  const merged = mergeCutRanges(ranges);
  if (!merged.length) return { cutsApplied: 0, removedSeconds: 0, fadesApplied: 0 };

  let cutsApplied = 0;
  let removedSeconds = 0;
  let fadesApplied = 0;

  for (let i = merged.length - 1; i >= 0; i--) {
    const a = snapFrame(merged[i].start, project.fps);
    const b = snapFrame(merged[i].end, project.fps);
    if (b - a <= 0.02) continue;
    const trackIds = resolveTracksForCut(project, a, b, scope);
    if (!trackIds.size) continue;
    rippleDeleteRange(project, a, b, trackIds);
    fadesApplied += applyFadeAtCutBoundary(project, a, trackIds, fadeSec);
    cutsApplied++;
    removedSeconds += b - a;
  }

  return { cutsApplied, removedSeconds, fadesApplied };
}

/**
 * Ensures every touching audio-bearing cut boundary has an anti-pop fade (default 30ms).
 */
export function fixAllMissingAudioFades(project: Project, fadeSec = 0.03): number {
  let fixed = 0;
  const byTrack = new Map<string, Clip[]>();
  for (const c of project.clips) {
    if (c.kind !== 'audio' && c.kind !== 'video') continue;
    const arr = byTrack.get(c.trackID) ?? [];
    arr.push(c);
    byTrack.set(c.trackID, arr);
  }

  for (const list of byTrack.values()) {
    list.sort((a, b) => a.start - b.start);
    for (let i = 0; i < list.length - 1; i++) {
      const prev = list[i];
      const next = list[i + 1];
      if (Math.abs(clipEnd(prev) - next.start) > 0.05) continue;
      if ((prev.fadeOut ?? 0) < fadeSec * 0.5) {
        prev.fadeOut = fadeSec;
        clampClipFades(prev);
        fixed++;
      }
      if ((next.fadeIn ?? 0) < fadeSec * 0.5) {
        next.fadeIn = fadeSec;
        clampClipFades(next);
        fixed++;
      }
    }
  }
  return fixed;
}

/**
 * Audits cut boundaries for clipped words, missing anti-pop audio fades, sliver clips, and unintentional gaps.
 */
export function auditProjectCuts(
  project: Project,
  transcripts: Record<string, Transcript>
): CutAuditReport {
  const issues: CutAuditIssue[] = [];
  const { tokens } = mapTranscriptToTimeline(project, transcripts);

  // 1. Word clipping at cut boundaries
  for (const c of project.clips) {
    if (c.kind !== 'video' && c.kind !== 'audio') continue;
    const edges = [c.start, clipEnd(c)];
    for (const edge of edges) {
      const hit = tokens.find(
        (tok) => tok.clipID === c.id && edge > tok.start + 0.04 && edge < tok.end - 0.04
      );
      if (hit) {
        issues.push({
          kind: 'word_clipped',
          severity: 'warn',
          time: edge,
          clipID: c.id,
          trackID: c.trackID,
          message: `Cut at ${edge.toFixed(2)}s intersects spoken word "${hit.text.trim()}"`,
        });
      }
    }
    if (c.duration < 0.12) {
      issues.push({
        kind: 'tiny_sliver',
        severity: 'warn',
        time: c.start,
        clipID: c.id,
        trackID: c.trackID,
        message: `Very short clip (${c.duration.toFixed(2)}s) on ${c.trackID}`,
      });
    }
  }

  // 2. Touching audio cuts without fade
  const audioByTrack = new Map<string, Clip[]>();
  for (const c of project.clips) {
    if (c.kind !== 'audio' && c.kind !== 'video') continue;
    const arr = audioByTrack.get(c.trackID) ?? [];
    arr.push(c);
    audioByTrack.set(c.trackID, arr);
  }
  for (const [trackID, list] of audioByTrack.entries()) {
    list.sort((a, b) => a.start - b.start);
    for (let i = 0; i < list.length - 1; i++) {
      const prev = list[i];
      const next = list[i + 1];
      if (Math.abs(clipEnd(prev) - next.start) <= 0.05) {
        if ((prev.fadeOut ?? 0) < 0.015 || (next.fadeIn ?? 0) < 0.015) {
          issues.push({
            kind: 'missing_audio_fade',
            severity: 'info',
            time: next.start,
            clipID: next.id,
            trackID,
            message: `Cut at ${next.start.toFixed(2)}s on ${trackID} has no 30ms audio crossfade`,
          });
        }
      }
    }
  }

  // 3. Unintended short black gaps on V1
  const v1 = project.clips
    .filter((c) => c.trackID === 'V1')
    .sort((a, b) => a.start - b.start);
  for (let i = 0; i < v1.length - 1; i++) {
    const gap = v1[i + 1].start - clipEnd(v1[i]);
    if (gap > 0.035 && gap < 0.45) {
      issues.push({
        kind: 'short_black_gap',
        severity: 'warn',
        time: clipEnd(v1[i]),
        trackID: 'V1',
        message: `Unintended ${gap.toFixed(2)}s black gap on V1 at ${clipEnd(v1[i]).toFixed(2)}s`,
      });
    }
  }

  // 4. Portrait UI safe-zone checks for captions and titles
  const isPortrait = project.height > project.width;
  if (isPortrait && project.captions && !project.captions.hidden && project.captions.position > 0.8) {
    issues.push({
      kind: 'caption_safe_zone',
      severity: 'warn',
      time: 0,
      message: `Portrait captions at y=${project.captions.position.toFixed(2)} intrude into bottom 20% platform UI zone (keep <= 0.78).`,
    });
  }
  if (isPortrait) {
    for (const c of project.clips) {
      if (c.kind !== 'text' || !c.text) continue;
      if (c.text.y > 0.82 || (c.text.x > 0.84 && c.text.y > 0.45 && c.text.y < 0.85)) {
        issues.push({
          kind: 'caption_safe_zone',
          severity: 'warn',
          time: c.start,
          clipID: c.id,
          trackID: c.trackID,
          message: `Title "${c.text.string.slice(0, 18)}" at (${c.text.x.toFixed(2)}, ${c.text.y.toFixed(2)}) overlaps portrait safe-zone margins.`,
        });
      }
    }
  }

  // 5. Unrestored flat Log / HLG footage check
  for (const c of project.clips) {
    if (c.kind !== 'video' || !c.assetID) continue;
    const asset = project.assets.find((a) => a.id === c.assetID);
    if (!asset) continue;
    const tag = `${asset.name} ${asset.path}`.toLowerCase();
    if (/(d-?log|hlg|s-?log|v-?log)/.test(tag) && !c.grade?.look && (c.grade?.contrast ?? 0) === 0 && (c.grade?.saturation ?? 1) === 1) {
      issues.push({
        kind: 'unrestored_log_clip',
        severity: 'info',
        time: c.start,
        clipID: c.id,
        trackID: c.trackID,
        message: `Log/HLG footage "${asset.name}" has no Rec.709 color recovery look applied.`,
      });
    }
  }

  // 6. Audio clipping risk (> +6 dB combined gain without studio limiter)
  for (const c of project.clips) {
    if (c.kind !== 'audio' && c.kind !== 'video') continue;
    const tr = project.audioTracks.find((t) => t.id === c.trackID);
    const combined = (c.gainDB ?? 0) + (tr?.gainDB ?? 0);
    if (combined > 6 && c.audioEnhance !== 'studio') {
      issues.push({
        kind: 'audio_clipping_risk',
        severity: 'warn',
        time: c.start,
        clipID: c.id,
        trackID: c.trackID,
        message: `Combined gain +${combined.toFixed(1)} dB on ${c.trackID} risks clipping.`,
      });
    }
  }

  return {
    issueCount: issues.length,
    wordClippedCount: issues.filter((i) => i.kind === 'word_clipped').length,
    missingFadeCount: issues.filter((i) => i.kind === 'missing_audio_fade').length,
    tinySliverCount: issues.filter((i) => i.kind === 'tiny_sliver').length,
    shortGapCount: issues.filter((i) => i.kind === 'short_black_gap').length,
    safeZoneCount: issues.filter((i) => i.kind === 'caption_safe_zone').length,
    logGradeCount: issues.filter((i) => i.kind === 'unrestored_log_clip').length,
    clippingRiskCount: issues.filter((i) => i.kind === 'audio_clipping_risk').length,
    issues,
  };
}

/**
 * Auto-repairs deterministic QA issues: adds missing audio fades, closes short V1 black gaps,
 * and nudges portrait captions out of bottom platform UI chrome.
 */
export function applyAuditFixes(project: Project): {
  fadesFixed: number;
  gapsClosed: number;
  safeZoneAdjusted: boolean;
} {
  const fadesFixed = fixAllMissingAudioFades(project, 0.03);
  let gapsClosed = 0;
  const v1 = project.clips
    .filter((c) => c.trackID === 'V1')
    .sort((a, b) => a.start - b.start);
  for (let i = v1.length - 2; i >= 0; i--) {
    const end = clipEnd(v1[i]);
    const gap = v1[i + 1].start - end;
    if (gap > 0.035 && gap < 0.45) {
      rippleDeleteRange(project, end, v1[i + 1].start, new Set(['V1']));
      gapsClosed++;
    }
  }
  let safeZoneAdjusted = false;
  if (project.height > project.width && project.captions && !project.captions.hidden && project.captions.position > 0.8) {
    project.captions.position = 0.76;
    safeZoneAdjusted = true;
  }
  return { fadesFixed, gapsClosed, safeZoneAdjusted };
}
