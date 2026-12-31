import { Project, Transcript } from '../../shared/types';
import {
  CutCandidate,
  detectFillerCandidates,
  detectRetakeCandidates,
  detectSilenceCandidates,
  mapTranscriptToTimeline,
} from '../../shared/transcriptEdit';
import { getCloudAiConfig } from '../settings';

export async function callCloudJsonCompletion<T>(
  systemPrompt: string,
  userPrompt: string,
  timeoutMs = 60000,
  cancellation?: AbortSignal,
  configOverride?: ReturnType<typeof getCloudAiConfig>
): Promise<T> {
  const cfg = configOverride ?? getCloudAiConfig();
  if (!cfg.apiKey.trim()) {
    throw new Error('Cloud AI API Key is not configured.');
  }
  const baseUrl = cfg.baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: cfg.model || 'gpt-4o-mini',
      temperature: 0.15,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
    signal: cancellation ? AbortSignal.any([cancellation,AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`Cloud AI HTTP ${res.status}: ${await res.text()}`);
  }
  const payload = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const raw = payload.choices?.[0]?.message?.content?.trim() ?? '';
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned) as T;
}

export interface SpeechCleanupDetectionResult {
  mode: 'cloud' | 'local';
  candidates: CutCandidate[];
  silenceCount: number;
  fillerCount: number;
  retakeCount: number;
  note?: string;
}

/**
 * Detects dead-air silences, filler words, and false-start retakes.
 * Prefers Cloud AI semantic classification when a Cloud AI API Key is configured,
 * falling back to deterministic local rules only when unconfigured or offline.
 */
export async function detectSpeechCutsCloudFirst(
  project: Project,
  transcripts: Record<string, Transcript>,
  options: {
    removeSilence?: boolean;
    removeFillers?: boolean;
    removeRetakes?: boolean;
    minGapSec?: number;
    preferCloud?: boolean;
  } = {}
): Promise<SpeechCleanupDetectionResult> {
  const removeSilence = options.removeSilence !== false;
  const removeFillers = options.removeFillers !== false;
  const removeRetakes = options.removeRetakes !== false;
  const minGapSec = Math.max(0.25, options.minGapSec ?? 0.55);

  const { tokens } = mapTranscriptToTimeline(project, transcripts);
  const silence = removeSilence ? detectSilenceCandidates(project, transcripts, { minGapSec, padSec: 0.08 }) : [];

  const cfg = getCloudAiConfig();
  if (options.preferCloud !== false && cfg.apiKey.trim() && tokens.length > 0 && (removeFillers || removeRetakes)) {
    try {
      const packed = tokens
        .slice(0, 450)
        .map((t, idx) => `[${idx}] ${t.start.toFixed(2)}-${t.end.toFixed(2)} ${t.text}`)
        .join('\n');

      const parsed = await callCloudJsonCompletion<{
        cuts?: Array<{ kind?: 'filler' | 'retake'; startIdx?: number; endIdx?: number; reason?: string }>;
      }>(
        'You are a precision speech editor. Given indexed timeline word tokens, return strict JSON {"cuts":[{"kind":"filler"|"retake","startIdx":number,"endIdx":number,"reason":string}]}. Only mark true hesitation fillers, stutters, or false-start repeated takes where the speaker immediately restarts. Never cut meaningful content.',
        `remove_fillers=${removeFillers}, remove_retakes=${removeRetakes}\nTokens:\n${packed}`
      );

      const cloudCuts: CutCandidate[] = [];
      for (const item of parsed.cuts ?? []) {
        const kind = item.kind === 'retake' ? 'retake' : 'filler';
        if (kind === 'filler' && !removeFillers) continue;
        if (kind === 'retake' && !removeRetakes) continue;
        const sIdx = Math.max(0, Math.min(tokens.length - 1, Math.round(Number(item.startIdx ?? -1))));
        const eIdx = Math.max(sIdx, Math.min(tokens.length - 1, Math.round(Number(item.endIdx ?? sIdx))));
        if (!Number.isFinite(sIdx) || !Number.isFinite(eIdx)) continue;
        const slice = tokens.slice(sIdx, eIdx + 1);
        if (!slice.length) continue;
        const start = Math.max(0, slice[0].start - 0.02);
        const end = slice[slice.length - 1].end + 0.02;
        cloudCuts.push({
          id: `cloud-${kind}-${sIdx}-${eIdx}`,
          kind,
          start,
          end,
          duration: end - start,
          label: slice.map((x) => x.text).join(' ').trim(),
          tokenIds: slice.map((x) => x.id),
        });
      }

      const fillerCount = cloudCuts.filter((c) => c.kind === 'filler').length;
      const retakeCount = cloudCuts.filter((c) => c.kind === 'retake').length;
      return {
        mode: 'cloud',
        candidates: [...silence, ...cloudCuts].sort((a, b) => a.start - b.start),
        silenceCount: silence.length,
        fillerCount,
        retakeCount,
      };
    } catch (err) {
      const fillers = removeFillers ? detectFillerCandidates(tokens) : [];
      const retakes = removeRetakes ? detectRetakeCandidates(tokens) : [];
      return {
        mode: 'local',
        candidates: [...silence, ...fillers, ...retakes].sort((a, b) => a.start - b.start),
        silenceCount: silence.length,
        fillerCount: fillers.length,
        retakeCount: retakes.length,
        note: `Cloud fallback: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  const fillers = removeFillers ? detectFillerCandidates(tokens) : [];
  const retakes = removeRetakes ? detectRetakeCandidates(tokens) : [];
  return {
    mode: 'local',
    candidates: [...silence, ...fillers, ...retakes].sort((a, b) => a.start - b.start),
    silenceCount: silence.length,
    fillerCount: fillers.length,
    retakeCount: retakes.length,
  };
}
