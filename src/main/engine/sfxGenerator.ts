import fs from 'node:fs';
import path from 'node:path';
import { getDurableDataDir } from './ffmpeg';

export type SfxKind =
  | 'whoosh'
  | 'flashback'
  | 'ding'
  | 'pop'
  | 'click'
  | 'typing'
  | 'impact'
  | 'radio';

export const VALID_SFX_KINDS: SfxKind[] = [
  'whoosh',
  'flashback',
  'ding',
  'pop',
  'click',
  'typing',
  'impact',
  'radio',
];

function encodeStereoWav(sampleRate: number, left: Float32Array, right: Float32Array): Buffer {
  const numSamples = left.length;
  const dataBytes = numSamples * 4;
  const buf = Buffer.allocUnsafe(44 + dataBytes);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < numSamples; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    buf.writeInt16LE(Math.round(l * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(r * 32767), 46 + i * 4);
  }
  return buf;
}

function pseudoNoise(i: number): number {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

/**
 * Synthesizes and caches clean broadcast-ready 48kHz stereo WAV sound effects for talking-head beats.
 */
export function ensureSfxWav(kind: SfxKind): string {
  const dir = getDurableDataDir('SFX');
  const outPath = path.join(dir, `sfx-${kind}-v1.wav`);
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 256) {
    return outPath;
  }

  const sr = 48000;
  const durations: Record<SfxKind, number> = {
    whoosh: 0.48,
    flashback: 0.95,
    ding: 0.72,
    pop: 0.16,
    click: 0.08,
    typing: 0.76,
    impact: 0.65,
    radio: 0.42,
  };
  const dur = durations[kind];
  const n = Math.max(1200, Math.round(sr * dur));
  const left = new Float32Array(n);
  const right = new Float32Array(n);

  if (kind === 'whoosh') {
    let lpL = 0;
    let lpR = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const p = t / dur;
      const env = Math.sin(Math.PI * p) ** 1.35;
      const cutoff = 0.04 + 0.36 * Math.sin(Math.PI * p);
      lpL += cutoff * (pseudoNoise(i) - lpL);
      lpR += cutoff * (pseudoNoise(i + 17) - lpR);
      const panL = Math.cos(p * Math.PI * 0.5);
      const panR = Math.sin(p * Math.PI * 0.5);
      left[i] = lpL * env * (0.55 + 0.45 * panL) * 0.72;
      right[i] = lpR * env * (0.55 + 0.45 * panR) * 0.72;
    }
  } else if (kind === 'flashback') {
    const freqs = [523.25, 659.25, 783.99, 1046.5];
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const p = t / dur;
      const swell = p < 0.45 ? (p / 0.45) ** 2 : Math.exp(-(p - 0.45) * 4.5);
      let chord = 0;
      for (let k = 0; k < freqs.length; k++) {
        chord += Math.sin(2 * Math.PI * freqs[k] * t * (1 + 0.002 * Math.sin(t * 7 + k))) * 0.14;
      }
      lp += 0.08 * (pseudoNoise(i) - lp);
      const val = (chord + lp * 0.25) * swell * 0.65;
      left[i] = val;
      right[i] = val * 0.96;
    }
  } else if (kind === 'ding') {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const attack = Math.min(1, t / 0.006);
      const env = attack * Math.exp(-t * 6.2);
      const s =
        Math.sin(2 * Math.PI * 1567.98 * t) * 0.5 +
        Math.sin(2 * Math.PI * 3135.96 * t) * 0.24 * Math.exp(-t * 4) +
        Math.sin(2 * Math.PI * 2349.32 * t) * 0.14;
      left[i] = s * env * 0.58;
      right[i] = s * env * 0.58;
    }
  } else if (kind === 'pop') {
    let phase = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const p = t / dur;
      const freq = 240 + 460 * (1 - Math.exp(-p * 7));
      phase += (2 * Math.PI * freq) / sr;
      const env = Math.min(1, t / 0.004) * Math.exp(-t * 28);
      const val = Math.sin(phase) * env * 0.72;
      left[i] = val;
      right[i] = val;
    }
  } else if (kind === 'click') {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const env = Math.exp(-t * 140);
      const body = Math.sin(2 * Math.PI * 1450 * t) * 0.45 + pseudoNoise(i) * 0.55;
      const val = body * env * 0.75;
      left[i] = val;
      right[i] = val;
    }
  } else if (kind === 'typing') {
    const tapTimes = [0.02, 0.13, 0.24, 0.37, 0.5, 0.62];
    for (let idx = 0; idx < tapTimes.length; idx++) {
      const startSample = Math.round(tapTimes[idx] * sr);
      const tapLen = Math.round(0.045 * sr);
      const pitch = 1100 + (idx % 3) * 260;
      for (let j = 0; j < tapLen && startSample + j < n; j++) {
        const lt = j / sr;
        const env = Math.exp(-lt * 130);
        const val = (Math.sin(2 * Math.PI * pitch * lt) * 0.4 + pseudoNoise(startSample + j) * 0.6) * env * 0.65;
        left[startSample + j] += val * (idx % 2 === 0 ? 1 : 0.88);
        right[startSample + j] += val * (idx % 2 === 0 ? 0.88 : 1);
      }
    }
  } else if (kind === 'impact') {
    let phase = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const freq = 44 + 115 * Math.exp(-t * 22);
      phase += (2 * Math.PI * freq) / sr;
      const sub = Math.sin(phase) * Math.exp(-t * 5.2) * 0.85;
      const snap = pseudoNoise(i) * Math.exp(-t * 48) * 0.35;
      const val = Math.tanh((sub + snap) * 1.3) * 0.75;
      left[i] = val;
      right[i] = val;
    }
  } else {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const inPip1 = t >= 0.01 && t <= 0.13;
      const inPip2 = t >= 0.2 && t <= 0.35;
      if (inPip1 || inPip2) {
        const localT = inPip1 ? t - 0.01 : t - 0.2;
        const env = Math.min(1, localT / 0.008) * Math.min(1, (inPip1 ? 0.12 - localT : 0.15 - localT) / 0.01);
        const tone = Math.sin(2 * Math.PI * 1050 * t) * 0.55 + pseudoNoise(i) * 0.06;
        left[i] = tone * env * 0.55;
        right[i] = tone * env * 0.55;
      }
    }
  }

  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(outPath, encodeStereoWav(sr, left, right));
  return outPath;
}
