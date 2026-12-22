export interface VoiceActingDirection {
  speaker?: string;
  scene?: string;
  listener?: string;
  context?: string;
  vocalChange?: string;
}

export interface SpokenClause {
  index: number;
  text: string;
  charCount: number;
  estMinSec: number;
  estMaxSec: number;
  estTargetSec: number;
}

export interface SpeechPaceSummary {
  totalChars: number;
  clauseCount: number;
  minSeconds: number;
  maxSeconds: number;
  targetSeconds: number;
  clauses: SpokenClause[];
}

const STIFF_CONNECTOR_RE = /^(?:综上所述|总而言之|换句话说|除此之外|由此可见|简而言之|不仅如此)[，,：:\s]*/;

function countSpokenChars(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const words = text
    .replace(/[\u4e00-\u9fff\p{P}\s]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  return cjk + words * 2;
}

function splitByChunk(text: string, maxChars: number): string[] {
  const out: string[] = [];
  let buf = '';
  let count = 0;
  for (const ch of text) {
    buf += ch;
    if (/[\u4e00-\u9fff]/.test(ch)) count += 1;
    else if (/[A-Za-z0-9]/.test(ch)) count += 0.5;
    if (count >= maxChars) {
      out.push(buf.trim());
      buf = '';
      count = 0;
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

function splitLongClause(clause: string, maxChars: number): string[] {
  const trimmed = clause.trim();
  if (!trimmed) return [];
  if (countSpokenChars(trimmed) <= maxChars) return [trimmed];

  const subParts = trimmed
    .split(/(?<=[，,、：:])\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (subParts.length > 1) {
    const merged: string[] = [];
    for (const part of subParts) {
      const prev = merged[merged.length - 1];
      if (prev && countSpokenChars(prev) + countSpokenChars(part) <= maxChars) {
        merged[merged.length - 1] = `${prev}${part}`;
      } else if (countSpokenChars(part) > maxChars) {
        merged.push(...splitByChunk(part, maxChars));
      } else {
        merged.push(part);
      }
    }
    return merged;
  }

  return splitByChunk(trimmed, maxChars);
}

/**
 * Splits narration prose into <=20-char short spoken phrases, stripping stiff essay connectors
 * so TTS breaths and stresses land naturally.
 */
export function splitSpokenClauses(rawText: string, maxChars = 20): SpokenClause[] {
  const normalized = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim().replace(STIFF_CONNECTOR_RE, ''))
    .filter(Boolean);

  const rawSentences: string[] = [];
  for (const line of normalized) {
    const parts = line
      .split(/(?<=[。！？；.!?])\s*/)
      .map((p) => p.trim().replace(STIFF_CONNECTOR_RE, ''))
      .filter(Boolean);
    rawSentences.push(...parts);
  }

  const flatClauses: string[] = [];
  for (const sentence of rawSentences) {
    flatClauses.push(...splitLongClause(sentence, Math.max(8, maxChars)));
  }

  return flatClauses.map((text, index) => {
    const charCount = Math.max(1, countSpokenChars(text));
    return {
      index: index + 1,
      text,
      charCount,
      estMinSec: Number((charCount / 5).toFixed(2)),
      estMaxSec: Number((charCount / 3).toFixed(2)),
      estTargetSec: Number((charCount / 4).toFixed(2)),
    };
  });
}

/**
 * Summarizes character count and expected narration duration at 3-5 spoken chars per second.
 */
export function summarizeSpeechPace(rawText: string, maxChars = 20): SpeechPaceSummary {
  const clauses = splitSpokenClauses(rawText, maxChars);
  const totalChars = clauses.reduce((sum, c) => sum + c.charCount, 0);
  const minSeconds = Number((totalChars / 5).toFixed(1));
  const maxSeconds = Number((totalChars / 3).toFixed(1));
  const targetSeconds = Number((totalChars / 4).toFixed(1));
  return {
    totalChars,
    clauseCount: clauses.length,
    minSeconds,
    maxSeconds,
    targetSeconds,
    clauses,
  };
}

/**
 * Formats the 5-element line-by-line acting prompt ("谁 / 在哪 / 对谁说 / 刚发生了什么 / 声音怎么变")
 * with quoted dialogue and strict no-adlib instruction.
 */
export function buildActingDirectionPrompt(rawText: string, dir: VoiceActingDirection): string {
  const clauses = splitSpokenClauses(rawText, 20);
  const quotedLines = (clauses.length ? clauses.map((c) => `“${c.text}”`) : [`“${rawText.trim()}”`]).join('\n');
  const who = dir.speaker?.trim() || '成年主讲人';
  const where = dir.scene?.trim() || '安静的录音室近麦位';
  const toWhom = dir.listener?.trim() || '屏幕前的观众';
  const whatHappened = dir.context?.trim() || '刚切入一个核心反转结论，准备把重点拆透';
  const howSound = dir.vocalChange?.trim() || '语速稳在每秒3到5字，关键词重读咬清，句末气口自然收住';

  return [
    `${who}，在${where}，对${toWhom}说话。${whatHappened}。`,
    `声音要求：${howSound}。`,
    '台词：',
    quotedLines,
    '按原台词说，不加字。',
  ].join('\n');
}
