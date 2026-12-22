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

export interface ReferenceKeywordCue { text: string; start: number; end: number }

const cleanReferenceKeyword = (text: string) =>
  text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().replace(/\s+/g, ' ');
const LATIN_WORD_EDGE = /[\p{Script=Latin}\p{N}]/u;

/** Locate editable phrases against the caption timeline, not by distributing time over characters. */
export function buildReferenceKeywordCues(words: CaptionWord[], keywords: string[] = []): ReferenceKeywordCue[] {
  const terms = [...new Map(keywords.map((label) => [cleanReferenceKeyword(label), label.trim()] as const))].filter(([term]) => term);
  if (!terms.length) return [];
  let line = '';
  const offsets: CaptionWord[] = [];
  for (const word of words) {
    const token = cleanReferenceKeyword(word.text.split(/\r?\n/, 1)[0]);
    if (!token) continue;
    if (needsCaptionSpace(line, token)) { line += ' '; offsets.push(word); }
    line += token;
    for (let i = 0; i < token.length; i++) offsets.push(word);
  }
  const candidates: ReferenceKeywordCue[] = [];
  for (const [term, label] of terms) {
    let from = 0;
    for (;;) {
      const at = line.indexOf(term, from);
      if (at < 0) break;
      const after = at + term.length;
      from = at + 1;
      if (LATIN_WORD_EDGE.test(term[0]) && LATIN_WORD_EDGE.test(line[at - 1] ?? '')) continue;
      if (LATIN_WORD_EDGE.test(term[term.length - 1]) && LATIN_WORD_EDGE.test(line[after] ?? '')) continue;
      const start = offsets[at].start;
      const end = offsets[after - 1].end;
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) candidates.push({ text: label, start, end });
    }
  }
  candidates.sort((a, b) => a.start - b.start || b.end - a.end || b.text.length - a.text.length);
  const selected: ReferenceKeywordCue[] = [];
  for (const cue of candidates) {
    if (!selected.length || selected[selected.length - 1].end <= cue.start) selected.push(cue);
  }
  return selected;
}
export function referenceKeywordGeometry(style: CaptionStyle, width: number, height: number, text: string) {
  const length = Array.from(text).reduce((n, ch) => n + (/[\u0000-\u007f]/.test(ch) ? .65 : 1.1), 0);
  const font = Math.round(Math.max(10, Math.min(style.size * height / 1080 * 1.65, width * .82 / Math.max(1, length))));
  return { x: Math.round(width / 2), y: Math.round(Math.max(font * .7, style.position * height - font * .91)), font };
}
export const REFERENCE_KEYWORD_STROKE = '#ffe52a';
export const REFERENCE_KEYWORD_FILL = '#17130a';
export function referenceKeywordPopProgress(cue: ReferenceKeywordCue, time: number): number {
  return Math.min(1, Math.max(0, (time - cue.start) / Math.min(.14, (cue.end - cue.start) / 2)));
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

/** Real word intervals are start-inclusive and end-exclusive in preview and export. */
export function activeCaptionWordIndex(words: readonly CaptionWord[], time: number): number {
  return words.findIndex(({ start, end }) => time >= start && time < end);
}

function formatAssTime(sec: number): string {
  // Round before splitting to avoid floating-point artefacts and carry cleanly across minutes.
  const cs = Math.round(Math.max(0, sec) * 100);
  const h = Math.floor(cs / 360000);
  const m = Math.floor(cs / 6000) % 60;
  const s = Math.floor(cs / 100) % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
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
  const baseColor = preset === 'editorialMix' ? '&H00EAECEF' : '&H00FFFFFF';
  const activeColor =
    preset === 'viralPill' || preset === 'varietyYellow'
      ? '&H0029E5FF'
      : preset === 'neonGlow'
      ? '&H00FFD54F'
      : preset === 'editorialMix'
      ? '&H00356BFF'
      : preset === 'layeredSerif'
      ? '&H004FD5FF'
      : '&H001C4AFF';
  const emphColor = '&H002BE8FF';
  const secondaryFs = Math.max(14, Math.round(fontSize * 0.74));
  const focusFs = preset === 'editorialMix' ? Math.round(fontSize * 1.2) : fontSize;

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
      const pop =
        preset === 'classic'
          ? ''
          : preset === 'editorialMix'
          ? `\\fs${focusFs}\\b1`
          : preset === 'varietyYellow'
          ? '\\fscx110\\fscy110'
          : '\\fscx108\\fscy108';
      const resetTag = preset === 'editorialMix' ? `\\fs${fontSize}\\b0` : '\\fscx100\\fscy100';
      out += `{\\1c${col}${pop}}${escaped}{\\1c${baseColor}${resetTag}}`;
    } else {
      out += escaped;
    }
  }
  return out;
}

/**
 * Generates an ASS subtitle document matching Vectrail's preview caption presets
 * (`classic`, `viralPill`, `neonGlow`, `editorialMix`, `varietyYellow`, `layeredSerif`)
 * including active-word highlighting, keyword emphasis, bilingual formatting, and smart CJK spacing.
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
  const baseColor = preset === 'editorialMix' ? '&H00EAECEF' : '&H00FFFFFF';
  const activeColor =
    preset === 'viralPill' || preset === 'varietyYellow'
      ? '&H0029E5FF'
      : preset === 'neonGlow'
      ? '&H00FFD54F'
      : preset === 'editorialMix'
      ? '&H00356BFF'
      : preset === 'layeredSerif'
      ? '&H004FD5FF'
      : '&H001C4AFF';
  const outlineColor = preset === 'neonGlow' ? '&H00381010' : '&H00000000';
  const backColor = preset === 'viralPill' ? '&H38000000' : '&H80000000';
  const borderStyle = preset === 'viralPill' ? 3 : 1;
  const outlinePx =
    preset === 'viralPill' || preset === 'varietyYellow'
      ? Math.max(4, Math.round(fontSize * 0.15))
      : Math.max(2, Math.round(fontSize * 0.08));
  const shadowPx = preset === 'neonGlow' || preset === 'layeredSerif' ? 2 : 0;
  const fontName = preset === 'layeredSerif' ? 'SimSun' : 'Microsoft YaHei';
  const boldFlag = preset === 'editorialMix' ? 0 : -1;

  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${playW}`,
    `PlayResY: ${playH}`,
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${fontName},${fontSize},${baseColor},${activeColor},${outlineColor},${backColor},${boldFlag},0,0,0,100,100,0,0,${borderStyle},${outlinePx},${shadowPx},2,32,32,${marginV},1`,
    ...(preset === 'layeredSerif'
      ? [
          `Style: Echo,${fontName},${Math.round(fontSize * 1.45)},&HC8FFFFFF,&HC8FFFFFF,&HFF000000,&HFF000000,-1,0,0,0,104,104,2,0,1,0,0,2,16,16,${Math.max(8, marginV - Math.round(fontSize * 0.18))},1`,
        ]
      : []),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const blocks = buildCaptionBlocks(project, transcripts);
  const events: string[] = [];

  for (const blk of blocks) {
    if (!blk.words.length) continue;
    if (preset === 'referenceKeywordOutline') {
      const plainStyle = { ...style, highlight: false, emphasisWords: [] };
      const plain = formatAssLineContent(blk.words, -1, plainStyle, fontSize);
      if (singleFrameAt === undefined || (singleFrameAt >= blk.start && singleFrameAt < blk.end)) {
        const start = singleFrameAt === undefined ? formatAssTime(blk.start) : '0:00:00.00';
        const end = singleFrameAt === undefined ? formatAssTime(blk.end) : '0:00:00.50';
        events.push(`Dialogue: 1,${start},${end},Default,,0,0,0,,${plain}`);
      }
      if (!style.highlight) continue;
      for (const cue of buildReferenceKeywordCues(blk.words, style.emphasisWords)) {
        if (singleFrameAt !== undefined && (singleFrameAt < cue.start || singleFrameAt >= cue.end)) continue;
        const { x, y, font } = referenceKeywordGeometry(style, playW, playH, cue.text);
        const ms = Math.round(Math.min(.14, (cue.end - cue.start) / 2) * 1000);
        const scale = singleFrameAt === undefined ? 90 : Math.round(90 + 10 * referenceKeywordPopProgress(cue, singleFrameAt));
        const transform = singleFrameAt === undefined ? `\\t(0,${ms},\\fscx100\\fscy100)` : '';
        const start = singleFrameAt === undefined ? formatAssTime(cue.start) : '0:00:00.00';
        const end = singleFrameAt === undefined ? formatAssTime(cue.end) : '0:00:00.50';
        if (start === end) continue;
        events.push(`Dialogue: 2,${start},${end},Default,,0,0,0,,{\\an5\\pos(${x},${y})\\fs${font}\\1c&H0A1317&\\3c&H2AE5FF&\\bord${Math.max(1, Math.round(font * .045))}\\fscx${scale}\\fscy${scale}${transform}}${escapeAssText(cue.text)}`);
      }
      continue;
    }
    if (singleFrameAt !== undefined) {
      if (singleFrameAt < blk.start || singleFrameAt >= blk.end) continue;
      const activeIdx = style.highlight
        ? activeCaptionWordIndex(blk.words, singleFrameAt)
        : -1;
      const content = formatAssLineContent(blk.words, activeIdx, style, fontSize);
      if (preset === 'layeredSerif') {
        const plainEcho = escapeAssText(joinCaptionWords(blk.words));
        events.push(`Dialogue: 0,0:00:00.00,0:00:00.50,Echo,,0,0,0,,${plainEcho}`);
      }
      events.push(`Dialogue: 1,0:00:00.00,0:00:00.50,Default,,0,0,0,,${content}`);
      continue;
    }
    if (preset === 'layeredSerif') {
      const plainEcho = escapeAssText(joinCaptionWords(blk.words));
      events.push(`Dialogue: 0,${formatAssTime(blk.start)},${formatAssTime(blk.end)},Echo,,0,0,0,,${plainEcho}`);
    }
    const writeLine = (start: number, end: number, activeIdx: number) => {
      const from = formatAssTime(start);
      const to = formatAssTime(end);
      if (from === to) return;
      const line = formatAssLineContent(blk.words, activeIdx, style, fontSize);
      events.push(`Dialogue: 1,${from},${to},Default,,0,0,0,,${line}`);
    };
    if (!style.highlight) {
      writeLine(blk.start, blk.end, -1);
      continue;
    }

    // Keep the caption visible through pauses without freezing an active word.
    // Segment at all word boundaries, including overlapping transcript tokens.
    const boundaries = Array.from(new Set([blk.start, blk.end, ...blk.words.flatMap(({ start, end }) =>
      [start, end].filter((time) => time > blk.start && time < blk.end))])).sort((a, b) => a - b);
    for (let i = 0; i + 1 < boundaries.length; i++) {
      const start = boundaries[i];
      writeLine(start, boundaries[i + 1], activeCaptionWordIndex(blk.words, start));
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
