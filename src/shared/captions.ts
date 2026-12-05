import { CaptionBlock, CaptionFix, CaptionStyle, CaptionWord, Clip, MediaAsset, Project, Transcript } from './types';
import { clipSourceLength, clipTimelineSpan } from './speedRamp';

const PAUSE_SEC = 0.6;
const MAX_SECONDS = 3.2;
const SENTENCE_END_RE = /[.?!。？！…]+$/;
const CLAUSE_END_RE = /[,;，、；：]+$/;
const CJK_TAIL_RE = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af，。？！、；：""''（）【】《》]$/;
const CJK_HEAD_RE = /^[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af，。？！、；：""''（）【】《》]/;

export function needsCaptionSpace(prev: string, next: string): boolean {
  if (!prev || !next) return false;
  if (prev.endsWith('\n') || next.startsWith('\n')) return false;
  if (CJK_TAIL_RE.test(prev) && CJK_HEAD_RE.test(next)) return false;
  return true;
}

export function joinCaptionWords(words: Array<{ text: string }>): string {
  let out = '';
  for (const w of words) {
    const txt = w.text;
    if (!txt) continue;
    if (out && needsCaptionSpace(out, txt)) out += ' ';
    out += txt;
  }
  return out;
}

function displayCharWeight(text: string): number {
  let w = 0;
  for (const ch of text) {
    w += /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(ch) ? 2 : 1;
  }
  return w;
}

export function isCaptionWordEmphasized(text: string, emphasisWords?: string[]): boolean {
  if (!emphasisWords?.length) return false;
  const clean = text.replace(/[\s.,!?;:'"()[\]{}，。？！、；：“”‘’（）【】《》]/g, '').toLowerCase();
  if (!clean) return false;
  return emphasisWords.some((kw) => {
    const norm = kw.trim().toLowerCase();
    return norm.length > 0 && (clean === norm || clean.includes(norm));
  });
}

function splitPhrases(run: CaptionWord[], maxWeight: number): CaptionWord[][] {
  if (run.length <= 1) return [run];
  const first = run[0];
  const last = run[run.length - 1];
  const ends: number[] = [];
  let total = 0;
  for (let i = 0; i < run.length; i++) {
    const gap = i > 0 && needsCaptionSpace(run[i - 1].text, run[i].text) ? 1 : 0;
    total += displayCharWeight(run[i].text) + gap;
    ends.push(total);
  }
  const byChars = Math.ceil(total / Math.max(8, maxWeight));
  const byTime = Math.ceil((last.end - first.start) / MAX_SECONDS);
  const n = Math.min(run.length, Math.max(1, byChars, byTime));
  if (n <= 1) return [run];

  const cuts: number[] = [];
  let from = 0;
  for (let k = 1; k < n; k++) {
    const target = (total * k) / n;
    let best: number | undefined;
    let bestScore = Infinity;
    for (let i = from; i <= run.length - (n - k) - 1; i++) {
      if (run[i].source === run[i + 1].source) continue;
      let score = Math.abs(ends[i] - target);
      if (CLAUSE_END_RE.test(run[i].text)) score -= 8;
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best === undefined) break;
    cuts.push(best);
    from = best + 1;
    if (from > run.length - 1) break;
  }

  const out: CaptionWord[][] = [];
  let start = 0;
  for (const c of [...cuts, run.length - 1]) {
    out.push(run.slice(start, c + 1));
    start = c + 1;
  }
  return out;
}

function blocksForClip(
  clip: Clip,
  asset: MediaAsset,
  transcript: Transcript,
  fixes: CaptionFix[],
  maxWeight: number
): CaptionBlock[] {
  const s0 = clip.sourceStart ?? 0;
  const s1 = s0 + clipSourceLength(clip);
  const at = (s: number) =>
    Math.min(clip.start + clip.duration, Math.max(clip.start, clip.start + clipTimelineSpan(clip, s0, s)));

  const entries: CaptionWord[] = [];
  let previous: number | undefined;
  for (const w of transcript.words) {
    const mid = (w.start + w.end) / 2;
    if (mid < s0 || mid >= s1) {
      continue;
    }
    const prev = previous;
    previous = w.start;
    const fix = fixes.find((f) => Math.abs(f.start - w.start) < 0.0005);
    const a = at(Math.max(w.start, s0));
    const b = at(Math.min(w.end, s1));
    if (fix?.merged) {
      const last = entries[entries.length - 1];
      if (prev !== undefined && last && last.covers[last.covers.length - 1] === prev) {
        last.end = Math.max(last.end, b);
        last.covers.push(w.start);
      }
      continue;
    }
    const text = fix?.text ?? w.text;
    if (!text.trim() || b <= a) continue;
    entries.push({ start: a, end: b, text, source: w.start, covers: [w.start] });
  }

  const heard: CaptionWord[] = [];
  for (const e of entries) {
    if (e.text.includes('\n')) {
      heard.push(e);
      continue;
    }
    const parts = e.text.trim().split(/\s+/).filter(Boolean);
    if (parts.length <= 1) {
      heard.push(e);
      continue;
    }
    const weights = parts.map((p) => p.length + 1);
    const total = weights.reduce((acc, v) => acc + v, 0);
    let t = e.start;
    for (let i = 0; i < parts.length; i++) {
      const d = ((e.end - e.start) * weights[i]) / total;
      heard.push({ start: t, end: t + d, text: parts[i], source: e.source, covers: e.covers });
      t += d;
    }
  }

  const runs: CaptionWord[][] = [];
  for (const w of heard) {
    const lastRun = runs[runs.length - 1];
    const lastWord = lastRun?.[lastRun.length - 1];
    if (
      lastWord &&
      !lastWord.text.includes('\n') &&
      !w.text.includes('\n') &&
      w.start - lastWord.end < PAUSE_SEC &&
      !SENTENCE_END_RE.test(lastWord.text)
    ) {
      lastRun.push(w);
    } else {
      runs.push([w]);
    }
  }

  const groups = runs.flatMap((r) => splitPhrases(r, maxWeight));
  const out: CaptionBlock[] = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (!g.length) continue;
    const first = g[0];
    const last = g[g.length - 1];
    const next = i + 1 < groups.length ? groups[i + 1][0].start : clip.start + clip.duration;
    const end = Math.min(next, clip.start + clip.duration, Math.max(last.end + 0.25, first.start + 0.6));
    out.push({
      clipID: clip.id,
      assetID: asset.id,
      start: first.start,
      end: Math.max(end, last.end),
      words: g,
    });
  }
  return out;
}

export function buildCaptionBlocks(
  project: Project,
  transcripts: Record<string, Transcript>
): CaptionBlock[] {
  const result: CaptionBlock[] = [];
  const isPortrait = project.height > project.width;
  const maxWeight = project.captions?.maxCharsPerLine
    ? Math.max(8, project.captions.maxCharsPerLine)
    : isPortrait
    ? 22
    : 38;
  const clips = project.clips
    .filter((c) => c.captioned && c.assetID)
    .sort((a, b) => a.start - b.start);
  for (const clip of clips) {
    const asset = project.assets.find((a) => a.id === clip.assetID);
    if (!asset) continue;
    const tr = transcripts[asset.id];
    if (!tr || !tr.words.length) continue;
    const fixes = project.captionFixes?.[asset.id] ?? [];
    result.push(...blocksForClip(clip, asset, tr, fixes, maxWeight));
  }
  return result.sort((a, b) => a.start - b.start);
}

export function defaultCaptionStyle(): CaptionStyle {
  return { size: 64, position: 0.78, highlight: true, hidden: false, preset: 'classic', maxCharsPerLine: 28 };
}

function formatAssTime(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const cs = Math.min(99, Math.floor((safe - Math.floor(safe)) * 100));
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escapeAssText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\{/g, '\\{').replace(/\}/g, '\\}').replace(/\r?\n/g, '\\N');
}

function formatAssLineContent(
  words: CaptionWord[],
  activeIdx: number,
  style: CaptionStyle,
  fontSize: number
): string {
  const preset = style.preset ?? 'classic';
  const baseColor = '&H00FFFFFF';
  const activeColor =
    preset === 'viralPill' ? '&H002BE8FF' : preset === 'neonGlow' ? '&H00FFD54F' : '&H001C4AFF';
  const emphColor = '&H002BE8FF';
  const secondaryFs = Math.max(14, Math.round(fontSize * 0.74));

  let out = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (i > 0 && needsCaptionSpace(words[i - 1].text, w.text)) out += ' ';
    const rawLines = w.text.split(/\r?\n/);
    if (rawLines.length > 1) {
      const primary = escapeAssText(rawLines[0]);
      const secondary = rawLines.slice(1).map(escapeAssText).join('\\N');
      const isEmph = isCaptionWordEmphasized(rawLines[0], style.emphasisWords);
      const primaryPart =
        i === activeIdx || isEmph ? `{\\1c${i === activeIdx ? activeColor : emphColor}}${primary}{\\1c${baseColor}}` : primary;
      out += `${primaryPart}\\N{\\fs${secondaryFs}\\1c&H00E4E4E4&}${secondary}{\\fs${fontSize}\\1c${baseColor}}`;
      continue;
    }
    const escaped = escapeAssText(w.text);
    const isActive = i === activeIdx;
    const isEmph = isCaptionWordEmphasized(w.text, style.emphasisWords);
    if (isActive || isEmph) {
      const col = isActive ? activeColor : emphColor;
      const pop = preset === 'classic' ? '' : '\\fscx108\\fscy108';
      out += `{\\1c${col}${pop}}${escaped}{\\1c${baseColor}\\fscx100\\fscy100}`;
    } else {
      out += escaped;
    }
  }
  return out;
}

/**
 * Generates an ASS subtitle document matching Vectrail's preview caption presets
 * (`classic`, `viralPill`, `neonGlow`) including active-word highlighting,
 * keyword emphasis, bilingual two-line formatting, and smart CJK spacing.
 */
export function buildAssCaptionsDocument(
  project: Project,
  transcripts: Record<string, Transcript>,
  size: { width: number; height: number },
  singleFrameAt?: number
): string {
  const style = project.captions ?? defaultCaptionStyle();
  const preset = style.preset ?? 'classic';
  const playW = Math.max(2, Math.round(size.width));
  const playH = Math.max(2, Math.round(size.height));
  const fontSize = Math.max(18, Math.round((style.size / 1080) * playH * 1.15));
  const marginV = Math.max(16, Math.round((1 - style.position) * playH - fontSize * 0.5));

  // ASS colors use &HAABBGGRR&
  const baseColor = '&H00FFFFFF';
  const activeColor =
    preset === 'viralPill' ? '&H002BE8FF' : preset === 'neonGlow' ? '&H00FFD54F' : '&H001C4AFF';
  const outlineColor = preset === 'neonGlow' ? '&H00381010' : '&H00000000';
  const backColor = preset === 'viralPill' ? '&H38000000' : '&H80000000';
  const borderStyle = preset === 'viralPill' ? 3 : 1;
  const outlinePx =
    preset === 'viralPill' ? Math.max(4, Math.round(fontSize * 0.16)) : Math.max(2, Math.round(fontSize * 0.08));
  const shadowPx = preset === 'neonGlow' ? 2 : 0;

  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${playW}`,
    `PlayResY: ${playH}`,
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,Microsoft YaHei,${fontSize},${baseColor},${activeColor},${outlineColor},${backColor},-1,0,0,0,100,100,0,0,${borderStyle},${outlinePx},${shadowPx},2,32,32,${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const blocks = buildCaptionBlocks(project, transcripts);
  const events: string[] = [];

  for (const blk of blocks) {
    if (!blk.words.length) continue;
    if (singleFrameAt !== undefined) {
      if (singleFrameAt < blk.start || singleFrameAt > blk.end) continue;
      const activeIdx = style.highlight
        ? blk.words.findIndex((w) => singleFrameAt >= w.start && singleFrameAt <= w.end)
        : -1;
      const content = formatAssLineContent(blk.words, activeIdx, style, fontSize);
      events.push(`Dialogue: 0,0:00:00.00,0:00:00.50,Default,,0,0,0,,${content}`);
      continue;
    }
    if (!style.highlight || blk.words.length === 1) {
      const onlyIdx = style.highlight && blk.words.length === 1 ? 0 : -1;
      const line = formatAssLineContent(blk.words, onlyIdx, style, fontSize);
      events.push(`Dialogue: 0,${formatAssTime(blk.start)},${formatAssTime(blk.end)},Default,,0,0,0,,${line}`);
      continue;
    }

    let cursor = blk.start;
    for (let wi = 0; wi < blk.words.length; wi++) {
      const w = blk.words[wi];
      if (w.start > cursor + 0.01) {
        const plain = formatAssLineContent(blk.words, -1, style, fontSize);
        events.push(`Dialogue: 0,${formatAssTime(cursor)},${formatAssTime(w.start)},Default,,0,0,0,,${plain}`);
      }
      const spanEnd =
        wi + 1 < blk.words.length ? Math.min(blk.end, Math.max(w.end, blk.words[wi + 1].start)) : blk.end;
      if (spanEnd > Math.max(cursor, w.start) + 0.005) {
        const formatted = formatAssLineContent(blk.words, wi, style, fontSize);
        events.push(
          `Dialogue: 0,${formatAssTime(Math.max(cursor, w.start))},${formatAssTime(spanEnd)},Default,,0,0,0,,${formatted}`
        );
      }
      cursor = Math.max(cursor, spanEnd);
    }
  }

  return [...header, ...events, ''].join('\n');
}

function formatSrtTime(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const ms = Math.min(999, Math.floor((safe - Math.floor(safe)) * 1000));
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function buildSrtCaptionsDocument(
  project: Project,
  transcripts: Record<string, Transcript>
): string {
  const blocks = buildCaptionBlocks(project, transcripts);
  return blocks
    .map((blk, i) => {
      const text = joinCaptionWords(blk.words).trim();
      return `${i + 1}\n${formatSrtTime(blk.start)} --> ${formatSrtTime(blk.end)}\n${text}\n`;
    })
    .join('\n');
}
