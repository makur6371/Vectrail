export type CodeMotionTemplateId =
  | 'flowchart_steps'
  | 'code_walkthrough'
  | 'pill_wall'
  | 'bento_card'
  | 'lyric_mv'
  | 'before_after_grade'
  | 'callout_focus'
  | 'bilibili_captions'
  | 'cyber_holo'
  | 'holo_3d'
  | 'morph_cards'
  | 'macro_3d'
  | 'depth_cards_3d'
  | 'google_aura'
  | 'reality_callout'
  | 'data_progress_ring'
  | 'heatmap_grid'
  | 'talk_pack_frame'
  | 'anime_scene'
  | 'trend_curve'
  | 'bar_compare'
  | 'headline_underline'
  | 'launch_3d'
  | 'custom_html';

export {
  buildThreeDepthCardsScene,
  buildThreeHoloScene,
  buildThreeLaunchScene,
  buildThreeMacroScene,
} from './threeMotionScenes';
import {
  buildThreeDepthCardsScene,
  buildThreeHoloScene,
  buildThreeLaunchScene,
  buildThreeMacroScene,
} from './threeMotionScenes';
import {
  buildBarCompareScene,
  buildHeadlineUnderlineScene,
  type MotionBarSpec,
  type MotionTierSpec,
} from './motionComponents';

export interface FlowchartStepSpec {
  label: string;
  cueTime?: number;
}

export interface CodeLineSpec {
  text: string;
  highlight?: boolean;
  cueTime?: number;
}

export interface PillWallItemSpec {
  text: string;
  angle?: number;
  x?: number;
  y?: number;
  delay?: number;
}

export interface BentoMetricSpec {
  label: string;
  value: string;
  accent?: string;
}

export interface CodeMotionLyricWord {
  start: number;
  end: number;
  text: string;
}

export interface CodeMotionLyricLine {
  start: number;
  end: number;
  text: string;
  words?: CodeMotionLyricWord[];
}

export interface CodeMotionAudioContext {
  bpm?: number;
  duration?: number;
  beats?: number[];
  energy?: number[];
}

export interface CodeMotionSpec {
  template: CodeMotionTemplateId;
  width?: number;
  height?: number;
  duration?: number;
  fps?: number;
  transparent?: boolean;
  dark?: boolean;
  accentColor?: string;
  title?: string;
  subtitle?: string;
  highlightTag?: string;
  steps?: FlowchartStepSpec[];
  filename?: string;
  language?: string;
  lines?: CodeLineSpec[];
  terminalOutput?: string[];
  items?: PillWallItemSpec[];
  badge?: string;
  metrics?: BentoMetricSpec[];
  lyrics?: CodeMotionLyricLine[];
  audioContext?: CodeMotionAudioContext;
  lyricsContext?: { words?: CodeMotionLyricWord[]; lines?: CodeMotionLyricLine[] };
  targetX?: number;
  targetY?: number;
  beforeLabel?: string;
  afterLabel?: string;
  emphasisWords?: string[];
  imageUrl?: string;
  imagePath?: string;
  /** Bar-compare component: two series rendered as animated columns with counting-up numbers. */
  bars?: MotionBarSpec[];
  /** Delta badge rendered between the two bars of `bar_compare`. */
  deltaLabel?: string;
  /** Launch-3D component: the rocket tiers rendered above the Earth horizon. */
  tiers?: MotionTierSpec[];
  /** Launch-3D component: altitude markers along the left edge. */
  altitudes?: string[];
  html?: string;
  htmlPath?: string;
}

/**
 * Generates the deterministic offline animation, beat-sync audio, and word/line lyric runtime helpers
 * exposed on `window.__vectrailMotion`, `window.__vectrailAudio`, and `window.__vectrailLyrics`.
 */
export function buildVectrailRuntimeBootstrapJs(spec: Pick<CodeMotionSpec, 'audioContext' | 'lyricsContext' | 'lyrics'>): string {
  const audioData = {
    bpm: spec.audioContext?.bpm ?? 120,
    duration: spec.audioContext?.duration ?? 0,
    beats: spec.audioContext?.beats ?? [],
    energy: spec.audioContext?.energy ?? [],
  };
  const linesInput = spec.lyrics?.length ? spec.lyrics : spec.lyricsContext?.lines ?? [];
  const wordsInput = spec.lyricsContext?.words ?? [];
  return [
    '(function(){',
    '  if (!window.__vectrailMotion) {',
    '    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));',
    '    const lerp = (a, b, t) => a + (b - a) * t;',
    '    const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);',
    '    const easeInOutCubic = (t) => { const c = clamp(t, 0, 1); return c < 0.5 ? 4*c*c*c : 1 - Math.pow(-2*c + 2, 3) / 2; };',
    '    const easeOutExpo = (t) => { const c = clamp(t, 0, 1); return c >= 1 ? 1 : 1 - Math.pow(2, -10 * c); };',
    '    const mapRange = (v, inMin, inMax, outMin, outMax, extrapolate) => {',
    '      if (Math.abs(inMax - inMin) < 1e-6) return outMax;',
    '      let p = (v - inMin) / (inMax - inMin);',
    '      if (extrapolate !== "extend") p = clamp(p, 0, 1);',
    '      return lerp(outMin, outMax, p);',
    '    };',
    '    const spring = (frame, fps, cfg) => {',
    '      const f = Math.max(0, frame || 0);',
    '      const r = Math.max(1, fps || 24);',
    '      const t = f / r;',
    '      const damping = (cfg && cfg.damping) ?? 12;',
    '      const stiffness = (cfg && cfg.stiffness) ?? 120;',
    '      const w = Math.sqrt(stiffness);',
    '      const zeta = damping / (2 * w);',
    '      if (zeta >= 1) return clamp(1 - Math.exp(-w * t) * (1 + w * t), 0, 1);',
    '      const wd = w * Math.sqrt(1 - zeta * zeta);',
    '      return 1 - Math.exp(-zeta * w * t) * (Math.cos(wd * t) + (zeta / Math.sqrt(1 - zeta * zeta)) * Math.sin(wd * t));',
    '    };',
    '    const seededRandom = (seed) => { const x = Math.sin((seed || 1) * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };',
    '    window.__vectrailMotion = { clamp, lerp, easeOutCubic, easeInOutCubic, easeOutExpo, mapRange, interpolate: mapRange, spring, seededRandom };',
    '  }',
    `  const _aud = ${JSON.stringify(audioData)};`,
    '  window.__vectrailAudio = {',
    '    bpm: _aud.bpm,',
    '    duration: _aud.duration,',
    '    beats: _aud.beats,',
    '    energy: _aud.energy,',
    '    beatPulse(t, decaySec) {',
    '      const dec = Math.max(0.05, decaySec || 0.24);',
    '      if (!_aud.beats.length) { const per = 60 / Math.max(40, _aud.bpm); const ph = (t % per + per) % per; return Math.exp(-ph / (dec * 0.45)); }',
    '      let best = -1;',
    '      for (let i = 0; i < _aud.beats.length; i++) { if (_aud.beats[i] <= t) best = _aud.beats[i]; else break; }',
    '      if (best < 0) return 0;',
    '      const dt = t - best;',
    '      return dt > dec ? 0 : Math.exp(-dt / (dec * 0.42));',
    '    },',
    '    beatProgress(t) {',
    '      if (_aud.beats.length < 2) { const per = 60 / Math.max(40, _aud.bpm); return ((t % per) + per) % per / per; }',
    '      for (let i = 0; i < _aud.beats.length - 1; i++) {',
    '        if (t >= _aud.beats[i] && t < _aud.beats[i + 1]) return (t - _aud.beats[i]) / Math.max(1e-4, _aud.beats[i + 1] - _aud.beats[i]);',
    '      }',
    '      return 0;',
    '    },',
    '    energyAt(t) {',
    '      if (!_aud.energy.length || _aud.duration <= 0) return 0.5;',
    '      const idx = Math.min(_aud.energy.length - 1, Math.max(0, Math.floor((t / _aud.duration) * _aud.energy.length)));',
    '      return _aud.energy[idx] ?? 0.5;',
    '    }',
    '  };',
    `  const _lines = ${JSON.stringify(linesInput)};`,
    `  const _words = ${JSON.stringify(wordsInput)};`,
    '  window.__vectrailLyrics = {',
    '    lines: _lines,',
    '    words: _words,',
    '    activeLine(t) { return _lines.find(l => t >= l.start && t <= l.end) || null; },',
    '    activeWord(t) { return _words.find(w => t >= w.start && t <= w.end) || null; },',
    '    lineProgress(t) { const l = this.activeLine(t); if (!l) return 0; return Math.min(1, Math.max(0, (t - l.start) / Math.max(0.05, l.end - l.start))); }',
    '  };',
    '  if (!window.__vectrailWrappedSeekFn || window.__vectrailSeek !== window.__vectrailWrappedSeekFn) {',
    '    const prevSeek = window.__vectrailSeek;',
    '    window.__vectrailWrappedSeekFn = function(t, frame, fps, total, duration) {',
    '      if (typeof document !== "undefined" && document.getAnimations) {',
    '        for (const a of document.getAnimations()) { try { a.pause(); a.currentTime = t * 1000; } catch {} }',
    '      }',
    '      const fn = window.__vectrailUserSeek || (prevSeek !== window.__vectrailWrappedSeekFn ? prevSeek : null);',
    '      if (typeof fn === "function") fn(t, frame, fps, total, duration);',
    '    };',
    '    window.__vectrailSeek = window.__vectrailWrappedSeekFn;',
    '  }',
    '})();',
  ].join('\n');
}

function escHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wrapDocument(
  bodyHtml: string,
  scriptBody: string,
  options: { width: number; height: number; transparent: boolean; bgStyle?: string; extraCss?: string }
): string {
  const bg = options.transparent ? 'transparent' : options.bgStyle ?? '#F6F7FB';
  return [
    '<!doctype html>',
    '<html><head><meta charset="utf-8" /><style>',
    '* { box-sizing: border-box; }',
    `html, body { margin: 0; padding: 0; width: ${options.width}px; height: ${options.height}px; overflow: hidden; background: ${bg}; font-family: "Microsoft YaHei", "PingFang SC", "Segoe UI", Inter, sans-serif; -webkit-font-smoothing: antialiased; }`,
    options.extraCss ?? '',
    '</style></head><body>',
    bodyHtml,
    '<script>',
    scriptBody,
    '</script></body></html>',
  ].join('\n');
}

/** Wraps LLM-written HTML so CSS animations and optional custom `__vectrailSeek` stay locked to frame time `t`. */
export function wrapCustomCodeMotionHtml(
  html: string,
  options: { width: number; height: number; transparent: boolean; runtimeJs?: string }
): string {
  const bridge = `<script>\n${options.runtimeJs ?? buildVectrailRuntimeBootstrapJs({})}\n</script>`;
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${bridge}</body>`);
  }
  return wrapDocument(html, '', options).replace('</body>', `${bridge}</body>`);
}

export function buildCodeMotionHtml(spec: CodeMotionSpec): string {
  const width = Math.max(160, Math.round(spec.width ?? 1280));
  const height = Math.max(160, Math.round(spec.height ?? 720));
  const transparent = spec.transparent ?? spec.template === 'pill_wall';
  const dark = spec.dark ?? spec.template === 'code_walkthrough';
  const accent = spec.accentColor || '#FF4A1C';
  const runtimeJs = buildVectrailRuntimeBootstrapJs(spec);
  const wrapWithRuntime = (
    b: string,
    s: string,
    opts: { width: number; height: number; transparent: boolean; bgStyle?: string; extraCss?: string }
  ) => wrapDocument(b, `${runtimeJs}\n${s}`, opts);

  if (spec.template === 'custom_html') {
    return wrapCustomCodeMotionHtml(spec.html ?? '<div style="color:#fff">Empty Motion Scene</div>', {
      width,
      height,
      transparent,
      runtimeJs,
    });
  }

  // ---- real 3D scenes (Three.js runtime, injected by the renderer) ----
  if (spec.template === 'holo_3d' || spec.template === 'depth_cards_3d') {
    const lines = (
      spec.lines?.length ? spec.lines.map((l) => l.text) : (spec.steps ?? []).map((s) => s.label)
    ).slice(0, 6);
    const threeOptions = {
      width,
      height,
      transparent,
      accent,
      dark,
      lines,
      tag: spec.highlightTag,
      title: spec.title,
      subtitle: spec.subtitle,
    };
    if (spec.template === 'depth_cards_3d') return buildThreeDepthCardsScene(threeOptions);
    if (spec.template === 'holo_3d') return buildThreeHoloScene(threeOptions);
    return buildThreeMacroScene(threeOptions);
  }

  // `macro_3d` now renders real 3D geometry instead of a CSS perspective fake.
  if (spec.template === 'macro_3d') {
    const lines = (
      spec.lines?.length ? spec.lines.map((l) => l.text) : (spec.steps ?? []).map((s) => s.label)
    ).slice(0, 5);
    return buildThreeMacroScene({
      width,
      height,
      transparent,
      accent,
      dark: dark ?? false,
      lines,
      tag: spec.highlightTag,
      title: spec.title,
      subtitle: spec.subtitle,
    });
  }

  // ---- motion components modelled on the "小Lin说" breakdown ----
  if (spec.template === 'bar_compare') {
    return buildBarCompareScene(
      {
        width,
        height,
        transparent,
        dark,
        accent,
        title: spec.title,
        subtitle: spec.subtitle,
        tag: spec.highlightTag,
        runtimeJs,
      },
      spec.bars ?? [],
      spec.deltaLabel
    );
  }

  if (spec.template === 'headline_underline') {
    return buildHeadlineUnderlineScene(
      {
        width,
        height,
        transparent,
        dark,
        accent,
        title: spec.title,
        subtitle: spec.subtitle,
        tag: spec.highlightTag,
        runtimeJs,
      },
      (spec.items ?? []).map((it) => ({ text: it.text }))
    );
  }

  if (spec.template === 'launch_3d') {
    return buildThreeLaunchScene({
      width,
      height,
      transparent,
      dark,
      accent,
      lines: (spec.tiers ?? []).map((t) => t.label),
      tag: spec.highlightTag,
      title: spec.title,
      subtitle: spec.subtitle,
      hudPosition: 'top',
      tiers: spec.tiers ?? [],
      altitudes: spec.altitudes ?? ['80 km', '100 km', '400 km'],
    });
  }

  if (spec.template === 'flowchart_steps') {
    const steps = (spec.steps?.length
      ? spec.steps
      : [
          { label: '拆解核心任务' },
          { label: '提供高质量样本' },
          { label: '自动化执行并验收' },
        ]
    ).slice(0, 8);
    const title = spec.title || '工作流拆解';
    const subtitle = spec.subtitle || '';
    const tag = spec.highlightTag || '';
    const fg = dark ? '#F4F4F6' : '#16181D';
    const muted = dark ? '#A1A1AA' : '#525866';
    const cardBg = dark ? 'rgba(24,26,34,0.92)' : '#FFFFFF';
    const border = dark ? 'rgba(255,255,255,0.12)' : '#D6DCE8';
    const palette = ['#8B5CF6', '#EC4899', '#F59E0B', '#10B981', '#3B82F6', '#06B6D4', accent, '#6366F1'];

    const rowsHtml = steps
      .map((st, idx) => {
        const num = String(idx + 1).padStart(2, '0');
        const c = palette[idx % palette.length];
        return `<div class="stepRow" id="step-${idx}" style="--c:${c}"><div class="stepNum"><span class="dot"></span>${num}</div><div class="stepBox">${escHtml(st.label)}</div></div>`;
      })
      .join('');
    const badgeHtml = tag
      ? `<div class="badgeCard" id="badge"><div class="folder"></div><div class="tagText">${escHtml(tag)}</div></div>`
      : '';
    const body = `<div class="stage"><div class="header" id="hdr"><div class="title">${escHtml(title)}</div>${
      subtitle ? `<div class="sub">${escHtml(subtitle)}</div>` : ''
    }</div><div class="body">${badgeHtml}<div class="rail"><div class="railLine" id="railLine"></div>${rowsHtml}</div></div></div>`;

    const sf = Math.min(width / 820, height / 640);
    const gridBg = transparent
      ? ''
      : `background-image: radial-gradient(${dark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)'} 1px, transparent 1px); background-size: 22px 22px;`;
    const css = [
      `.stage { width:100%; height:100%; padding:${Math.round(28 * sf)}px ${Math.round(34 * sf)}px; display:flex; flex-direction:column; justify-content:center; gap:${Math.round(20 * sf)}px; color:${fg}; ${gridBg} }`,
      '.header { opacity:0; transform:translateY(14px); }',
      `.title { font-size:${Math.max(24, Math.round(44 * sf))}px; font-weight:800; letter-spacing:-0.02em; line-height:1.15; }`,
      `.sub { margin-top:6px; font-size:${Math.max(14, Math.round(20 * sf))}px; color:${muted}; }`,
      `.body { display:flex; align-items:center; gap:${Math.round(22 * sf)}px; min-width:0; }`,
      `.badgeCard { width:${Math.round(148 * sf)}px; flex-shrink:0; display:${width < 420 ? 'none' : 'flex'}; flex-direction:column; align-items:center; gap:10px; opacity:0; transform:scale(0.86); }`,
      `.folder { width:${Math.round(112 * sf)}px; height:${Math.round(84 * sf)}px; border-radius:14px; background:linear-gradient(155deg,#60A5FA 0%,#3B82F6 100%); box-shadow:0 14px 30px rgba(59,130,246,0.28); position:relative; }`,
      '.folder::before { content:""; position:absolute; top:-10px; left:0; width:44%; height:14px; background:#60A5FA; border-radius:8px 8px 0 0; }',
      `.tagText { font-size:${Math.max(15, Math.round(22 * sf))}px; font-weight:700; }`,
      `.rail { position:relative; flex:1; min-width:0; display:flex; flex-direction:column; gap:${Math.max(8, Math.round(12 * sf))}px; padding:4px 8px 4px 6px; }`,
      `.railLine { position:absolute; left:${Math.round(18 * sf)}px; top:18px; width:2px; height:0px; background:${border}; z-index:0; }`,
      `.stepRow { display:flex; align-items:center; gap:${Math.round(12 * sf)}px; position:relative; z-index:1; opacity:0; transform:translateX(18px); min-width:0; }`,
      `.stepNum { display:flex; align-items:center; gap:6px; flex-shrink:0; font-family:Consolas,monospace; font-weight:700; font-size:${Math.max(13, Math.round(18 * sf))}px; color:${muted}; background:transparent; padding:2px 4px 2px 0; }`,
      `.dot { width:11px; height:11px; border-radius:999px; border:2.5px solid var(--c); background:${cardBg}; display:inline-block; }`,
      `.stepBox { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; padding:${Math.max(7, Math.round(10 * sf))}px ${Math.round(16 * sf)}px; border-radius:12px; border:1.8px solid ${border}; background:${cardBg}; font-size:${Math.max(14, Math.round(21 * sf))}px; font-weight:600; box-shadow:0 4px 14px rgba(15,23,42,0.05); }`,
      '.stepRow.active .dot { background:var(--c); transform:scale(1.25); }',
      '.stepRow.active .stepNum { color:var(--c); }',
      '.stepRow.active .stepBox { border-color:var(--c); box-shadow:0 8px 24px rgba(255,74,28,0.14); transform:translateX(2px); }',
    ].join('\n');

    const cues = steps.map((s) => s.cueTime ?? -1);
    const script = [
      `const cues = ${JSON.stringify(cues)};`,
      'const ease = (p) => { const c = Math.min(1, Math.max(0, p)); return 1 - Math.pow(1 - c, 3); };',
      'window.__vectrailSeek = (t, frame, fps, total, duration) => {',
      '  const hdr = document.getElementById("hdr");',
      '  const hp = ease(t / 0.28);',
      '  hdr.style.opacity = hp;',
      '  hdr.style.transform = "translateY(" + ((1 - hp) * 14).toFixed(2) + "px)";',
      '  const badge = document.getElementById("badge");',
      '  if (badge) { const bp = ease((t - 0.08) / 0.3); badge.style.opacity = bp; badge.style.transform = "scale(" + (0.86 + 0.14 * bp).toFixed(3) + ")"; }',
      `  const count = ${steps.length};`,
      '  const stepDur = Math.max(0.25, (duration - 0.35) / Math.max(1, count));',
      '  let activeIdx = -1;',
      '  for (let i = 0; i < count; i++) {',
      '    const cue = cues[i] >= 0 ? cues[i] : 0.25 + i * stepDur;',
      '    if (t >= cue) activeIdx = i;',
      '    const el = document.getElementById("step-" + i);',
      '    const appearAt = Math.min(cue, 0.12 + i * 0.09);',
      '    const ep = ease((t - appearAt) / 0.26);',
      '    el.style.opacity = ep;',
      '    el.style.transform = "translateX(" + ((1 - ep) * 18).toFixed(2) + "px)";',
      '    el.classList.toggle("active", i === activeIdx);',
      '  }',
      '  const rail = document.querySelector(".rail");',
      '  const railLine = document.getElementById("railLine");',
      '  if (rail && railLine) { const lp = ease((t - 0.1) / Math.max(0.3, duration * 0.45)); railLine.style.height = Math.max(0, (rail.clientHeight - 36) * lp) + "px"; }',
      '};',
    ].join('\n');
    return wrapWithRuntime(body, script, {
      width,
      height,
      transparent,
      bgStyle: dark ? '#0F111A' : '#F6F7FB',
      extraCss: css,
    });
  }

  if (spec.template === 'code_walkthrough') {
    const lines = (spec.lines?.length
      ? spec.lines
      : [
          { text: 'const agent = createEditorAgent({ model: "claude" });' },
          { text: 'await agent.cleanSilence({ minGapSec: 0.45 });', highlight: true },
          { text: 'await agent.renderCodeMotion({ template: "flowchart_steps" });' },
          { text: 'return agent.exportMp4({ loudness: -14 });' },
        ]
    ).slice(0, 14);
    const termLines = (spec.terminalOutput ?? []).slice(0, 4);
    const filename = spec.filename || 'workflow.ts';
    const title = spec.title || '';
    const sf = Math.min(width / 920, height / 580);
    const linesHtml = lines
      .map((ln, idx) => `<div class="line" id="ln-${idx}"><span class="num">${idx + 1}</span><span class="src" data-raw="${escHtml(ln.text)}"></span></div>`)
      .join('');
    const termHtml = termLines.length
      ? `<div class="term" id="term">${termLines.map((tl, idx) => `<div class="tline" id="tln-${idx}">$ ${escHtml(tl)}</div>`).join('')}</div>`
      : '';
    const body = `<div class="wrap">${title ? `<div class="heading">${escHtml(title)}</div>` : ''}<div class="editor"><div class="topbar"><div class="dots"><span class="r"></span><span class="y"></span><span class="g"></span></div><div class="tab">${escHtml(filename)}</div></div><div class="code" id="code">${linesHtml}</div>${termHtml}</div></div>`;

    const css = [
      `.wrap { width:100%; height:100%; padding:${Math.round(28 * sf)}px; display:flex; flex-direction:column; gap:14px; justify-content:center; }`,
      `.heading { color:#F8FAFC; font-size:${Math.max(18, Math.round(30 * sf))}px; font-weight:800; letter-spacing:-0.02em; }`,
      '.editor { background:rgba(15,18,29,0.96); border:1px solid rgba(255,255,255,0.12); border-radius:16px; overflow:hidden; box-shadow:0 24px 60px rgba(0,0,0,0.45); }',
      '.topbar { display:flex; align-items:center; gap:14px; padding:12px 16px; background:rgba(255,255,255,0.04); border-bottom:1px solid rgba(255,255,255,0.08); }',
      '.dots { display:flex; gap:7px; } .dots span { width:11px; height:11px; border-radius:999px; display:block; } .dots .r { background:#FF5F56; } .dots .y { background:#FFBD2E; } .dots .g { background:#27C93F; }',
      `.tab { font-family:Consolas,monospace; font-size:${Math.max(12, Math.round(14 * sf))}px; color:#CBD5E1; }`,
      `.code { padding:16px 0; font-family:Consolas,"Cascadia Code",monospace; font-size:${Math.max(13, Math.round(20 * sf))}px; line-height:1.65; }`,
      '.line { display:flex; align-items:center; padding:2px 20px; color:#E2E8F0; opacity:0.48; border-left:3px solid transparent; }',
      `.line.focus { opacity:1; background:rgba(255,74,28,0.14); border-left-color:${accent}; }`,
      '.line.shown { opacity:0.85; } .num { width:34px; color:#64748B; font-size:0.82em; }',
      '.kw { color:#C084FC; font-weight:600; } .str { color:#86EFAC; } .fn { color:#60A5FA; }',
      `.term { padding:12px 20px; background:#070A12; border-top:1px solid rgba(255,255,255,0.08); font-family:Consolas,monospace; font-size:${Math.max(12, Math.round(16 * sf))}px; color:#38BDF8; }`,
      '.tline { opacity:0; }',
    ].join('\n');

    const cues = lines.map((l) => l.cueTime ?? -1);
    const highlights = lines.map((l) => Boolean(l.highlight));
    const script = [
      `const cues = ${JSON.stringify(cues)};`,
      `const hlFlags = ${JSON.stringify(highlights)};`,
      'const colorize = (s) => s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/(".*?"|\'.*?\'|`.*?`)/g,\'<span class="str">$1</span>\').replace(/\\b(const|let|await|async|return|function|import|from|export|if|else)\\b/g,\'<span class="kw">$1</span>\').replace(/\\b([a-zA-Z_][a-zA-Z0-9_]*)\\(/g,\'<span class="fn">$1</span>(\');',
      'const lineEls = [...document.querySelectorAll(".line")];',
      'const rawTexts = lineEls.map(el => el.querySelector(".src").getAttribute("data-raw") || "");',
      'const termEls = [...document.querySelectorAll(".tline")];',
      'window.__vectrailSeek = (t, frame, fps, total, duration) => {',
      '  const count = lineEls.length;',
      '  const span = Math.max(0.2, (duration * (termEls.length ? 0.72 : 0.88)) / Math.max(1, count));',
      '  let focusIdx = -1;',
      '  for (let i = 0; i < count; i++) {',
      '    const start = cues[i] >= 0 ? cues[i] : 0.08 + i * span;',
      '    const typeDur = Math.min(0.42, span * 0.85);',
      '    const frac = Math.min(1, Math.max(0, (t - start) / Math.max(0.05, typeDur)));',
      '    const chars = Math.round(rawTexts[i].length * frac);',
      '    lineEls[i].querySelector(".src").innerHTML = colorize(rawTexts[i].slice(0, chars));',
      '    lineEls[i].classList.toggle("shown", frac > 0);',
      '    if (t >= start && (hlFlags[i] || frac < 1 || i === count - 1)) focusIdx = i;',
      '  }',
      '  lineEls.forEach((el, i) => el.classList.toggle("focus", i === focusIdx));',
      '  const termStart = duration * 0.72;',
      '  termEls.forEach((el, i) => { el.style.opacity = t >= termStart + i * 0.22 ? 1 : 0; });',
      '};',
    ].join('\n');
    return wrapWithRuntime(body, script, {
      width,
      height,
      transparent,
      bgStyle: 'linear-gradient(135deg, #090D16 0%, #111827 100%)',
      extraCss: css,
    });
  }

  if (spec.template === 'pill_wall') {
    const fallbackPills: PillWallItemSpec[] = [
      { text: '脚本策划.Skill', angle: -11, x: 0.16, y: 0.18, delay: 0.05 },
      { text: '图片生成.Skill', angle: 9, x: 0.82, y: 0.16, delay: 0.14 },
      { text: '代码审查.Skill', angle: -8, x: 0.14, y: 0.46, delay: 0.24 },
      { text: '短视频剪辑.Skill', angle: 12, x: 0.84, y: 0.44, delay: 0.34 },
      { text: 'PPT排版.Skill', angle: -10, x: 0.18, y: 0.74, delay: 0.44 },
      { text: '文案润色.Skill', angle: 8, x: 0.80, y: 0.72, delay: 0.54 },
    ];
    const rawItems = spec.items?.length ? spec.items : fallbackPills;
    const pills = rawItems.slice(0, 14).map((it, idx) => {
      const isLeft = idx % 2 === 0;
      const row = Math.floor(idx / 2);
      const rows = Math.max(1, Math.ceil(rawItems.length / 2));
      return {
        text: it.text,
        angle: it.angle ?? (isLeft ? -10 + (row % 2) * 4 : 10 - (row % 2) * 4),
        x: it.x ?? (isLeft ? 0.17 : 0.83),
        y: it.y ?? (0.18 + (row / Math.max(1, rows - 1 || 1)) * 0.58),
        delay: it.delay ?? idx * 0.08,
      };
    });
    const fontPx = Math.max(18, Math.round(height * 0.048));
    const body = pills
      .map(
        (p, idx) =>
          `<div class="pill" id="pill-${idx}" style="left:${(p.x * 100).toFixed(1)}%;top:${(p.y * 100).toFixed(1)}%;--ang:${p.angle}deg">${escHtml(p.text)}</div>`
      )
      .join('');
    const css = `.pill { position:absolute; transform:translate(-50%,-50%) rotate(var(--ang)) scale(0.6); opacity:0; padding:8px 18px; border-radius:10px; background:#FFFFFF; color:#111318; border:3px solid #111318; box-shadow:0 8px 20px rgba(0,0,0,0.35); font-size:${fontPx}px; font-weight:900; white-space:nowrap; }`;
    const delays = pills.map((p) => p.delay);
    const script = [
      `const delays = ${JSON.stringify(delays)};`,
      'window.__vectrailSeek = (t) => {',
      '  delays.forEach((d, idx) => {',
      '    const el = document.getElementById("pill-" + idx);',
      '    const p = Math.min(1, Math.max(0, (t - d) / 0.24));',
      '    const s = p < 0.7 ? 0.6 + 0.52 * (p / 0.7) : 1.12 - 0.12 * ((p - 0.7) / 0.3);',
      '    el.style.opacity = Math.min(1, p * 2.5);',
      '    el.style.transform = "translate(-50%,-50%) rotate(var(--ang)) scale(" + s.toFixed(3) + ")";',
      '  });',
      '};',
    ].join('\n');
    return wrapWithRuntime(body, script, {
      width,
      height,
      transparent,
      bgStyle: '#1E112A',
      extraCss: css,
    });
  }

  // bento_card
  if (spec.template === 'lyric_mv') {
    const title = spec.title || '';
    const subtitle = spec.subtitle || '';
    const sf = Math.min(width / 1280, height / 720);
    const body = `<canvas id="mvCanvas" width="${width}" height="${height}" style="position:absolute;inset:0;width:100%;height:100%"></canvas><div class="hud">${title ? `<div class="mvTitle">${escHtml(title)}</div>` : ''}${subtitle ? `<div class="mvSub">${escHtml(subtitle)}</div>` : ''}</div><div class="lyricStage"><div class="lyricLine" id="lyricLine"></div></div>`;
    const css = [
      `.hud { position:absolute; top:${Math.round(38 * sf)}px; left:${Math.round(48 * sf)}px; color:rgba(255,255,255,0.85); pointer-events:none; }`,
      `.mvTitle { font-size:${Math.max(18, Math.round(28 * sf))}px; font-weight:800; letter-spacing:0.04em; }`,
      `.mvSub { margin-top:4px; font-size:${Math.max(13, Math.round(16 * sf))}px; opacity:0.65; }`,
      `.lyricStage { position:absolute; left:8%; right:8%; bottom:${Math.round(height * 0.12)}px; text-align:center; pointer-events:none; }`,
      `.lyricLine { display:inline-block; font-size:${Math.max(24, Math.round(46 * sf))}px; font-weight:800; line-height:1.35; color:#FFFFFF; text-shadow:0 4px 24px rgba(0,0,0,0.65); }`,
      `.lyricLine .on { color:${accent}; }`,
      `.lyricLine .dim { color:rgba(255,255,255,0.48); }`,
    ].join('\n');
    const script = [
      runtimeJs,
      'const cv = document.getElementById("mvCanvas");',
      'const ctx = cv.getContext("2d");',
      'const lyricEl = document.getElementById("lyricLine");',
      'window.__vectrailUserSeek = (t, frame, fps, total, duration) => {',
      '  const aud = window.__vectrailAudio;',
      '  const mot = window.__vectrailMotion;',
      '  const lyr = window.__vectrailLyrics;',
      '  const pulse = aud.beatPulse(t, 0.25);',
      '  const energy = aud.energyAt(t);',
      `  const W = ${width}, H = ${height};`,
      '  ctx.clearRect(0, 0, W, H);',
      `  if (!${Boolean(transparent)}) {`,
      '    const bg = ctx.createLinearGradient(0, 0, W, H);',
      '    bg.addColorStop(0, "#090B14"); bg.addColorStop(0.55, "#151129"); bg.addColorStop(1, "#0B1628");',
      '    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);',
      '    const glowR = Math.min(W, H) * (0.28 + 0.14 * pulse + 0.12 * energy);',
      '    const rad = ctx.createRadialGradient(W * 0.5, H * 0.45, 10, W * 0.5, H * 0.45, glowR);',
      `    rad.addColorStop(0, "${accent}55"); rad.addColorStop(0.5, "#6366F133"); rad.addColorStop(1, "transparent");`,
      '    ctx.fillStyle = rad; ctx.fillRect(0, 0, W, H);',
      '  }',
      '  // Beat-synced orbital rings & particles',
      '  ctx.save(); ctx.translate(W * 0.5, H * 0.44);',
      '  const baseR = Math.min(W, H) * (0.16 + 0.045 * pulse);',
      `  ctx.strokeStyle = "${accent}"; ctx.globalAlpha = 0.45 + 0.45 * pulse; ctx.lineWidth = 2.5 + 3 * pulse;`,
      '  ctx.beginPath(); ctx.arc(0, 0, baseR, 0, Math.PI * 2); ctx.stroke();',
      '  ctx.strokeStyle = "#60A5FA"; ctx.globalAlpha = 0.28 + 0.35 * energy; ctx.lineWidth = 1.5;',
      '  ctx.beginPath(); ctx.arc(0, 0, baseR * 1.42 + 12 * Math.sin(t * 2), 0, Math.PI * 2); ctx.stroke();',
      '  for (let i = 0; i < 36; i++) {',
      '    const ang = (i / 36) * Math.PI * 2 + t * 0.35;',
      '    const dist = baseR * (1.1 + 0.7 * mot.seededRandom(i + 1) + 0.22 * pulse);',
      '    const px = Math.cos(ang) * dist; const py = Math.sin(ang) * dist;',
      '    ctx.fillStyle = i % 3 === 0 ? "#FDE047" : "#93C5FD";',
      '    ctx.globalAlpha = 0.35 + 0.5 * mot.seededRandom(i + 41);',
      '    ctx.beginPath(); ctx.arc(px, py, 2 + 3.5 * pulse * mot.seededRandom(i + 9), 0, Math.PI * 2); ctx.fill();',
      '  }',
      '  ctx.restore();',
      '  // Progressive karaoke lyric display',
      '  const line = lyr.activeLine(t);',
      '  if (line && line.words && line.words.length) {',
      '    lyricEl.innerHTML = line.words.map(w => `<span class="${t >= w.start ? "on" : "dim"}">${w.text.replace(/</g,"&lt;")}</span>`).join(line.words.some(w => /[a-zA-Z]/.test(w.text)) ? " " : "");',
      '  } else if (line) {',
      '    const pr = lyr.lineProgress(t);',
      '    const cut = Math.ceil(line.text.length * pr);',
      '    lyricEl.innerHTML = `<span class="on">${line.text.slice(0, cut).replace(/</g,"&lt;")}</span><span class="dim">${line.text.slice(cut).replace(/</g,"&lt;")}</span>`;',
      '  } else {',
      '    lyricEl.innerHTML = "";',
      '  }',
      '};',
    ].join('\n');
    return wrapWithRuntime(body, script, {
      width,
      height,
      transparent,
      bgStyle: '#090B14',
      extraCss: css,
    });
  }

  // bento_card body
  const metrics = (spec.metrics?.length
    ? spec.metrics
    : [
        { label: '剪辑效率', value: '10x', accent },
        { label: 'MCP 工具', value: '64+', accent: '#3B82F6' },
        { label: '字幕一致率', value: '100%', accent: '#10B981' },
      ]
  ).slice(0, 6);
  const title = spec.title || '关键指标';
  const badge = spec.badge || 'AI Benchmark';
  const fg = dark ? '#F8FAFC' : '#111827';
  const bgCard = dark ? 'rgba(255,255,255,0.06)' : '#FFFFFF';
  const border = dark ? 'rgba(255,255,255,0.14)' : '#E2E8F0';
  const sf = Math.min(width / 820, height / 520);

  if (spec.template === 'before_after_grade') {
    const beforeLbl = spec.beforeLabel || 'BEFORE · RAW';
    const afterLbl = spec.afterLabel || 'AFTER · VECTRAIL LUT';
    const badgeTxt = spec.badge || 'WEBGL2 GRADE';
    const body = [
      '<div class="ba-root">',
      '  <div class="ba-tint" id="baTint"></div>',
      '  <div class="ba-line" id="baLine"><div class="ba-knob" id="baKnob">&#8596;</div></div>',
      `  <div class="ba-pill ba-left" id="baLeft">${escHtml(beforeLbl)}</div>`,
      `  <div class="ba-pill ba-right" id="baRight"><span class="dot"></span>${escHtml(afterLbl)}</div>`,
      `  <div class="ba-badge" id="baBadge">${escHtml(badgeTxt)}</div>`,
      '</div>',
    ].join('\n');
    const css = [
      '.ba-root { position:relative; width:100%; height:100%; overflow:hidden; pointer-events:none; }',
      `.ba-tint { position:absolute; inset:0; background:linear-gradient(120deg, rgba(255,107,53,0.12), rgba(20,184,166,0.10)); mix-blend-mode:screen; opacity:0; }`,
      '.ba-line { position:absolute; top:0; bottom:0; width:3px; left:50%; background:linear-gradient(180deg, transparent, #FFFFFF 12%, #FFFFFF 88%, transparent); box-shadow:0 0 24px rgba(255,74,28,0.85), 0 0 8px #FFF; transform:translateX(-50%); }',
      `.ba-knob { position:absolute; top:50%; left:50%; transform:translate(-50%,-50%); width:${Math.round(48 * sf)}px; height:${Math.round(48 * sf)}px; border-radius:999px; background:#0F1117; border:2.5px solid ${accent}; color:#FFF; font-size:${Math.round(20 * sf)}px; font-weight:800; display:flex; align-items:center; justify-content:center; box-shadow:0 8px 28px rgba(0,0,0,0.45); }`,
      `.ba-pill { position:absolute; bottom:${Math.round(34 * sf)}px; padding:${Math.round(8 * sf)}px ${Math.round(16 * sf)}px; border-radius:999px; font-size:${Math.max(13, Math.round(15 * sf))}px; font-weight:800; letter-spacing:0.06em; backdrop-filter:blur(10px); }`,
      `.ba-left { left:${Math.round(32 * sf)}px; background:rgba(15,17,23,0.72); color:#CBD5E1; border:1px solid rgba(255,255,255,0.18); }`,
      `.ba-right { right:${Math.round(32 * sf)}px; background:rgba(15,17,23,0.84); color:#FFFFFF; border:1.5px solid ${accent}; display:flex; align-items:center; gap:8px; box-shadow:0 8px 24px rgba(255,74,28,0.28); }`,
      `.ba-right .dot { width:8px; height:8px; border-radius:999px; background:${accent}; display:inline-block; }`,
      `.ba-badge { position:absolute; top:${Math.round(26 * sf)}px; left:50%; transform:translateX(-50%); padding:5px 14px; border-radius:999px; background:rgba(15,17,23,0.78); border:1px solid rgba(255,255,255,0.16); color:#F8FAFC; font-size:${Math.max(11, Math.round(12 * sf))}px; font-weight:800; letter-spacing:0.12em; }`,
    ].join('\n');
    const script = [
      'const mot = window.__vectrailMotion;',
      'const line = document.getElementById("baLine");',
      'const tint = document.getElementById("baTint");',
      'const leftP = document.getElementById("baLeft");',
      'const rightP = document.getElementById("baRight");',
      'const badge = document.getElementById("baBadge");',
      'window.__vectrailSeek = (t, _f, _fps, _tot, dur) => {',
      '  const d = Math.max(0.5, dur || 3);',
      '  const u = mot.clamp(t / d, 0, 1);',
      '  const sweep = u < 0.16 ? 0.5 : u < 0.72 ? 0.5 + 0.34 * Math.sin(((u - 0.16) / 0.56) * Math.PI * 1.5) : mot.lerp(0.5 - 0.34, 0.12, mot.easeInOutCubic((u - 0.72) / 0.28));',
      '  const pct = (sweep * 100).toFixed(2) + "%";',
      '  line.style.left = pct;',
      '  tint.style.clipPath = `inset(0 0 0 ${pct})`;',
      '  tint.style.opacity = String(mot.easeOutCubic(t / 0.35) * 0.85);',
      '  const pIn = mot.easeOutCubic(t / 0.28);',
      '  leftP.style.opacity = String(pIn * (sweep > 0.16 ? 1 : 0.35));',
      '  rightP.style.opacity = String(pIn);',
      '  badge.style.opacity = String(pIn);',
      '};',
    ].join('\n');
    return wrapWithRuntime(body, script, {
      width,
      height,
      transparent: spec.transparent ?? true,
      bgStyle: '#090B12',
      extraCss: css,
    });
  }

  if (spec.template === 'callout_focus') {
    const tx = Math.max(0.08, Math.min(0.92, spec.targetX ?? 0.5));
    const ty = Math.max(0.08, Math.min(0.92, spec.targetY ?? 0.5));
    const label = spec.title || 'AI Focus';
    const sub = spec.subtitle || '';
    const body = '<canvas id="cfCanvas"></canvas>';
    const css = '#cfCanvas { position:absolute; inset:0; width:100%; height:100%; }';
    const script = [
      'const cv = document.getElementById("cfCanvas"); const ctx = cv.getContext("2d");',
      `const W = ${width}; const H = ${height}; cv.width = W; cv.height = H;`,
      `const tx = ${tx} * W; const ty = ${ty} * H;`,
      `const label = ${JSON.stringify(label)}; const sub = ${JSON.stringify(sub)}; const ac = ${JSON.stringify(accent)};`,
      'const mot = window.__vectrailMotion;',
      'window.__vectrailSeek = (t, _f, _fps, _tot, dur) => {',
      '  ctx.clearRect(0, 0, W, H);',
      '  const d = Math.max(0.6, dur || 3);',
      '  const enter = mot.easeOutExpo(t / 0.32);',
      '  const exit = t > d - 0.25 ? mot.clamp((d - t) / 0.25, 0, 1) : 1;',
      '  const alpha = enter * exit;',
      '  ctx.save(); ctx.globalAlpha = alpha;',
      '  const baseR = Math.min(W, H) * 0.052 * (1 + 0.08 * Math.sin(t * 7));',
      '  // Outer corner reticle',
      '  const box = baseR * 1.45; const arm = box * 0.42;',
      '  ctx.strokeStyle = ac; ctx.lineWidth = 3.5; ctx.lineCap = "round";',
      '  [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(([sx,sy]) => {',
      '    const cx = tx + sx * box; const cy = ty + sy * box;',
      '    ctx.beginPath(); ctx.moveTo(cx - sx * arm, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy - sy * arm); ctx.stroke();',
      '  });',
      '  ctx.beginPath(); ctx.arc(tx, ty, baseR * 0.65, 0, Math.PI * 2); ctx.strokeStyle = "rgba(255,255,255,0.85)"; ctx.lineWidth = 2; ctx.stroke();',
      '  // Leader elbow toward safe side',
      '  const dirX = tx > W * 0.6 ? -1 : 1; const dirY = ty < H * 0.3 ? 1 : -1;',
      '  const elbowX = tx + dirX * W * 0.065 * enter; const elbowY = ty + dirY * H * 0.085 * enter;',
      '  const endX = elbowX + dirX * W * 0.06 * enter;',
      '  ctx.beginPath(); ctx.moveTo(tx + dirX * box * 0.8, ty + dirY * box * 0.4); ctx.lineTo(elbowX, elbowY); ctx.lineTo(endX, elbowY);',
      '  ctx.strokeStyle = "#FFFFFF"; ctx.lineWidth = 2.5; ctx.stroke();',
      '  // Callout pill',
      '  ctx.font = "800 " + Math.round(H * 0.024) + "px Inter, Microsoft YaHei, sans-serif";',
      '  const tw = ctx.measureText(label).width;',
      '  const pw = Math.max(180, tw + 44); const ph = sub ? Math.round(H * 0.072) : Math.round(H * 0.048);',
      '  const px = dirX > 0 ? endX : endX - pw; const py = elbowY - ph * 0.5;',
      '  ctx.fillStyle = "rgba(13,15,22,0.90)"; ctx.beginPath(); ctx.roundRect(px, py, pw, ph, 12); ctx.fill();',
      '  ctx.strokeStyle = ac; ctx.lineWidth = 2; ctx.stroke();',
      '  ctx.fillStyle = "#FFFFFF"; ctx.textBaseline = "middle";',
      '  ctx.fillText(label, px + 18, py + (sub ? ph * 0.38 : ph * 0.5));',
      '  if (sub) {',
      '    ctx.font = "500 " + Math.round(H * 0.016) + "px Inter, Microsoft YaHei, sans-serif";',
      '    ctx.fillStyle = "#94A3B8";',
      '    ctx.fillText(sub, px + 18, py + ph * 0.74);',
      '  }',
      '  ctx.restore();',
      '};',
    ].join('\n');
    return wrapWithRuntime(body, script, {
      width,
      height,
      transparent: spec.transparent ?? true,
      bgStyle: '#090B12',
      extraCss: css,
    });
  }

  if (spec.template === 'bilibili_captions') {
    const emphasisSet = (spec.emphasisWords ?? []).map((w) => w.trim().toLowerCase()).filter(Boolean);
    const bcSf = Math.min(width / 1080, height / 1080);
    const padBottom = width > height ? '5.5%' : '8.5%';
    const lines = spec.lyrics?.length
      ? spec.lyrics
      : spec.lyricsContext?.lines?.length
      ? spec.lyricsContext.lines
      : [{ start: 0.1, end: Math.max(1.8, (spec.duration ?? 3) - 0.1), text: spec.title || 'AI 一键高亮字幕演示' }];
    const subLabel = spec.subtitle || '';
    const body = `<div class="bc-stage">${subLabel ? `<div class="bc-tag">${escHtml(subLabel)}</div>` : ''}<div class="bc-line" id="bcLine"></div></div>`;
    const css = [
      `.bc-stage { position:relative; width:100%; height:100%; display:flex; flex-direction:column; align-items:center; justify-content:flex-end; padding-bottom:${padBottom}; pointer-events:none; }`,
      `.bc-tag { margin-bottom:12px; padding:4px 14px; border-radius:999px; background:rgba(15,17,23,0.82); border:1px solid ${accent}; color:#FDE68A; font-size:${Math.max(13, Math.round(18 * bcSf))}px; font-weight:800; letter-spacing:0.08em; }`,
      `.bc-line { max-width:86%; text-align:center; display:flex; flex-wrap:wrap; justify-content:center; align-items:baseline; gap:6px 12px; padding:10px 22px; border-radius:16px; background:rgba(9,11,18,0.48); backdrop-filter:blur(6px); font-size:${Math.max(28, Math.round(50 * bcSf))}px; font-weight:900; line-height:1.25; }`,
      '.bc-w { display:inline-block; color:#FFFFFF; -webkit-text-stroke:2px #0B0D14; paint-order:stroke fill; text-shadow:0 4px 16px rgba(0,0,0,0.75); transition:none; }',
      `.bc-w.emph { color:${accent}; text-shadow:0 0 22px ${accent}99, 0 4px 16px rgba(0,0,0,0.85); }`,
      '.bc-w.dim { opacity:0.35; }',
    ].join('\n');
    const script = [
      'const mot = window.__vectrailMotion;',
      `const lines = ${JSON.stringify(lines)};`,
      `const emph = ${JSON.stringify(emphasisSet)};`,
      'const lineEl = document.getElementById("bcLine");',
      'const isEmph = (txt) => { const c = (txt || "").replace(/[\\s.,!?;:\'"()\\[\\]{}，。？！、；：“”‘’（）【】《》]/g, "").toLowerCase(); return c && emph.some(k => c === k || c.includes(k)); };',
      'const esc = (s) => String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");',
      'window.__vectrailSeek = (t, _f, fps) => {',
      '  const active = lines.find(l => t >= l.start && t <= l.end);',
      '  if (!active) { lineEl.style.opacity = "0"; lineEl.innerHTML = ""; return; }',
      '  const age = Math.max(0, t - active.start);',
      '  const pop = mot.spring(Math.max(0.6, age * (fps || 30)), fps || 30, { stiffness: 260, damping: 18 });',
      '  const fadeOut = active.end - t < 0.14 ? mot.clamp((active.end - t) / 0.14, 0, 1) : 1;',
      '  lineEl.style.opacity = String(mot.clamp(pop * fadeOut, 0, 1));',
      '  lineEl.style.transform = `translateY(${((1 - pop) * 14).toFixed(1)}px) scale(${(0.92 + 0.08 * pop).toFixed(3)})`;',
      '  const tokens = active.words && active.words.length ? active.words : active.text.split(/(\\s+)/).filter(s => s.trim().length > 0).map((w, idx, arr) => {',
      '    const step = (active.end - active.start) / Math.max(1, arr.length);',
      '    return { text: w, start: active.start + idx * step, end: active.start + (idx + 1) * step };',
      '  });',
      '  lineEl.innerHTML = tokens.map(w => {',
      '    const activeW = t >= w.start;',
      '    const wp = activeW ? mot.spring(Math.max(0, (t - w.start) * (fps || 30)), fps || 30, { stiffness: 320, damping: 17 }) : 0;',
      '    const em = isEmph(w.text);',
      '    const sc = activeW ? (em ? 1 + 0.14 * Math.sin(Math.min(1, wp) * Math.PI * 0.5) : 1 + 0.04 * (1 - Math.abs(wp - 0.5) * 2)) : 0.96;',
      '    return `<span class="bc-w ${activeW ? (em ? "emph" : "on") : "dim"}" style="transform:scale(${sc.toFixed(3)})">${esc(w.text)}</span>`;',
      '  }).join("");',
      '};',
    ].join('\n');
    return wrapWithRuntime(body, script, {
      width,
      height,
      transparent: spec.transparent ?? true,
      bgStyle: '#090B12',
      extraCss: css,
    });
  }
  if (spec.template === 'cyber_holo') {
    const cyAccent = spec.accentColor || '#22D3EE';
    const head = spec.title || 'CYBER HOLOGRAM';
    const sub = spec.subtitle || 'SYSTEM ONLINE · AI WORKFLOW';
    const tag = spec.highlightTag || 'NODE // 01';
    const tokens = ['0xA9', '60FPS', 'SYNC', '48KHZ', 'MCP', 'LUT3D', '0xFF', 'BEAT', 'KEY', '1080P'];
    const particlesHtml = tokens
      .map(
        (tok, idx) =>
          `<div class="ch-p" data-idx="${idx}" style="left:${8 + ((idx * 19) % 84)}%">${escHtml(tok)}</div>`
      )
      .join('');
    const body = `<div class="ch-stage"><div class="ch-scan"></div>${particlesHtml}<div class="ch-frame" id="chFrame"><svg class="ch-svg" viewBox="0 0 600 220" preserveAspectRatio="none"><polygon points="28,2 598,2 598,192 572,218 2,218 2,28" fill="rgba(6,16,28,0.82)" stroke="${cyAccent}" stroke-width="2.5" stroke-linejoin="miter"/></svg><div class="ch-inner"><div class="ch-tag">${escHtml(tag)}</div><div class="ch-title" id="chTitle">${escHtml(head)}</div><div class="ch-sub">${escHtml(sub)}</div></div></div></div>`;
    const css = [
      '.ch-stage { position:relative; width:100%; height:100%; display:flex; align-items:center; justify-content:center; overflow:hidden; }',
      `.ch-scan { position:absolute; inset:0; background:repeating-linear-gradient(to bottom, rgba(34,211,238,0.06) 0px, rgba(34,211,238,0.06) 1px, transparent 1px, transparent 5px); pointer-events:none; }`,
      `.ch-p { position:absolute; font-family:Consolas,monospace; font-size:${Math.max(11, Math.round(14 * sf))}px; color:${cyAccent}; opacity:0.32; pointer-events:none; }`,
      `.ch-frame { position:relative; padding:${Math.round(38 * sf)}px ${Math.round(58 * sf)}px; max-width:84%; text-align:center; filter:drop-shadow(0 0 18px ${cyAccent}55); }`,
      '.ch-svg { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; }',
      '.ch-inner { position:relative; z-index:1; }',
      `.ch-tag { font-family:Consolas,monospace; font-size:${Math.max(11, Math.round(14 * sf))}px; letter-spacing:0.18em; color:${cyAccent}; margin-bottom:10px; }`,
      `.ch-title { font-size:${Math.max(28, Math.round(54 * sf))}px; font-weight:900; color:#F8FAFC; text-shadow:0 0 20px ${cyAccent}AA; letter-spacing:0.04em; }`,
      `.ch-sub { margin-top:10px; font-size:${Math.max(13, Math.round(18 * sf))}px; color:#A5F3FC; opacity:0.85; font-weight:600; }`,
    ].join('\n');
    const script = [
      'const mot = window.__vectrailMotion;',
      'const frame = document.getElementById("chFrame");',
      'const titleEl = document.getElementById("chTitle");',
      'const parts = Array.from(document.querySelectorAll(".ch-p"));',
      'window.__vectrailSeek = (t) => {',
      '  const enter = mot.easeOutCubic(t / 0.35);',
      '  const glitchPhase = t % 2.0;',
      '  const isGlitch = glitchPhase > 1.88 && glitchPhase < 1.98;',
      '  const gx = isGlitch ? (Math.sin(t * 140) * 6) : 0;',
      '  frame.style.opacity = String(isGlitch ? 0.84 : enter);',
      '  frame.style.transform = `translateX(${gx.toFixed(1)}px) scale(${(0.92 + 0.08 * enter).toFixed(3)})`;',
      '  titleEl.style.textShadow = isGlitch ? "-3px 0 #F43F5E, 3px 0 #22D3EE" : "";',
      '  parts.forEach((p, idx) => {',
      '    const prog = ((t * (0.14 + (idx % 3) * 0.04) + idx * 0.13) % 1);',
      '    p.style.top = `${(95 - prog * 95).toFixed(1)}%`;',
      '    p.style.opacity = String((Math.sin(prog * Math.PI) * 0.45).toFixed(2));',
      '  });',
      '};',
    ].join('\n');
    return wrapWithRuntime(body, script, {
      width,
      height,
      transparent,
      bgStyle: '#050912',
      extraCss: css,
    });
  }
  if (spec.template === 'morph_cards') {
    const phrases = (
      spec.lines?.length ? spec.lines.map((l) => l.text) : (spec.steps ?? []).map((s) => s.label)
    ).slice(0, 3);
    while (phrases.length < 3) phrases.push(`要点 ${phrases.length + 1}`);
    const segSec = Number(Math.max(0.95, Math.min(2.0, (spec.duration ?? 4.5) / 3)).toFixed(3));
    const body = `<div class="mc-stage"><div class="mc-box" id="mcBox"><div class="mc-track" id="mcTrack">${phrases
      .map((txt) => `<div class="mc-item">${escHtml(txt)}</div>`)
      .join('')}</div></div></div>`;
    const css = [
      '.mc-stage { width:100%; height:100%; display:flex; align-items:center; justify-content:center; }',
      '.mc-box { display:flex; align-items:center; justify-content:center; overflow:hidden; box-shadow:0 24px 60px rgba(0,0,0,0.45); }',
      '.mc-track { width:100%; height:100%; position:relative; }',
      `.mc-item { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; text-align:center; padding:0 ${Math.round(30 * sf)}px; font-size:${Math.max(20, Math.round(34 * sf))}px; font-weight:800; line-height:1.25; }`,
    ].join('\n');
    const script = [
      'const mot = window.__vectrailMotion;',
      'const box = document.getElementById("mcBox");',
      'const items = Array.from(document.querySelectorAll(".mc-item"));',
      'const states = [',
      `  { w: ${Math.round(width * 0.54)}, h: ${Math.round(height * 0.36)}, r: 22, bg: [243,244,246], fg: [17,24,39] },`,
      `  { w: ${Math.round(width * 0.72)}, h: ${Math.round(height * 0.14)}, r: 999, bg: [31,41,55], fg: [248,250,252] },`,
      `  { w: ${Math.round(width * 0.62)}, h: ${Math.round(height * 0.24)}, r: 44, bg: [249,115,22], fg: [255,255,255] },`,
      '];',
      'const lerpColor = (a, b, p) => `rgb(${Math.round(mot.lerp(a[0],b[0],p))},${Math.round(mot.lerp(a[1],b[1],p))},${Math.round(mot.lerp(a[2],b[2],p))})`;',
      'window.__vectrailSeek = (t) => {',
      `  const seg = ${segSec}; const morph = Math.min(0.4, seg * 0.34);`,
      '  const rawIdx = Math.min(2, Math.floor(t / seg));',
      '  const local = t - rawIdx * seg;',
      '  let idx = rawIdx; let nextIdx = rawIdx; let p = 0;',
      '  if (rawIdx > 0 && local < morph) { idx = rawIdx - 1; nextIdx = rawIdx; p = mot.easeInOutCubic(local / morph); }',
      '  const a = states[idx]; const b = states[nextIdx];',
      '  box.style.width = `${mot.lerp(a.w, b.w, p).toFixed(1)}px`;',
      '  box.style.height = `${mot.lerp(a.h, b.h, p).toFixed(1)}px`;',
      '  box.style.borderRadius = `${mot.lerp(a.r, b.r, p).toFixed(1)}px`;',
      '  box.style.background = lerpColor(a.bg, b.bg, p);',
      '  box.style.color = lerpColor(a.fg, b.fg, p);',
      '  items.forEach((el, i) => {',
      '    if (idx === nextIdx) { el.style.transform = i === idx ? "translateY(0%)" : "translateY(120%)"; el.style.opacity = i === idx ? "1" : "0"; }',
      '    else if (i === idx) { el.style.transform = `translateY(${(-p * 105).toFixed(1)}%)`; el.style.opacity = "1"; }',
      '    else if (i === nextIdx) { el.style.transform = `translateY(${((1 - p) * 105).toFixed(1)}%)`; el.style.opacity = "1"; }',
      '    else { el.style.opacity = "0"; }',
      '  });',
      '};',
    ].join('\n');
    return wrapWithRuntime(body, script, {
      width,
      height,
      transparent,
      bgStyle: '#14161A',
      extraCss: css,
    });
  }
  if (spec.template === 'google_aura') {
    const points = (
      spec.lines?.length ? spec.lines.map((l) => l.text) : (spec.steps ?? []).map((s) => s.label)
    ).slice(0, 5);
    const body = `<div class="ga-stage"><div class="ga-blob b1" id="gaB1"></div><div class="ga-blob b2" id="gaB2"></div><div class="ga-blob b3" id="gaB3"></div><div class="ga-wrap">${points
      .map((pt, idx) => `<div class="ga-pt" data-idx="${idx}">${escHtml(pt)}</div>`)
      .join('')}</div></div>`;
    const css = [
      '.ga-stage { position:relative; width:100%; height:100%; display:flex; align-items:center; justify-content:center; overflow:hidden; }',
      '.ga-blob { position:absolute; width:46%; height:46%; border-radius:999px; filter:blur(70px); opacity:0.24; pointer-events:none; }',
      '.b1 { background:#60A5FA; } .b2 { background:#FB923C; } .b3 { background:#C084FC; }',
      '.ga-wrap { position:relative; width:82%; height:40%; display:flex; align-items:center; justify-content:center; }',
      `.ga-pt { position:absolute; width:100%; text-align:center; font-size:${Math.max(28, Math.round(52 * sf))}px; font-weight:900; color:#111827; letter-spacing:-0.02em; }`,
    ].join('\n');
    const script = [
      'const mot = window.__vectrailMotion;',
      'const b1 = document.getElementById("gaB1"); const b2 = document.getElementById("gaB2"); const b3 = document.getElementById("gaB3");',
      'const pts = Array.from(document.querySelectorAll(".ga-pt"));',
      'const n = Math.max(1, pts.length);',
      'window.__vectrailSeek = (t) => {',
      '  b1.style.transform = `translate(${(Math.sin(t * 0.8) * 140).toFixed(1)}px, ${(Math.cos(t * 0.6) * 90).toFixed(1)}px)`;',
      '  b2.style.transform = `translate(${(Math.cos(t * 0.7) * 160).toFixed(1)}px, ${(Math.sin(t * 0.9) * 110).toFixed(1)}px)`;',
      '  b3.style.transform = `translate(${(Math.sin(t * 0.5 + 2) * 120).toFixed(1)}px, ${(Math.cos(t * 0.7 + 1) * 100).toFixed(1)}px)`;',
      '  const hold = 1.4; const whip = 0.3;',
      '  const cur = Math.min(n - 1, Math.floor(t / hold));',
      '  const local = t - cur * hold;',
      '  pts.forEach((el, idx) => {',
      '    if (idx === cur) {',
      '      const p = cur > 0 ? mot.easeOutCubic(local / whip) : mot.easeOutCubic(t / 0.25);',
      '      const dx = (1 - p) * 260;',
      '      el.style.opacity = String(mot.clamp(p * 1.4, 0, 1));',
      '      el.style.transform = `translateX(${dx.toFixed(1)}px) scaleX(${(1 + (1 - p) * 0.14).toFixed(3)})`;',
      '    } else if (idx === cur - 1 && local < whip) {',
      '      const p = mot.easeOutCubic(local / whip);',
      '      el.style.opacity = String(mot.clamp(1 - p * 1.3, 0, 1));',
      '      el.style.transform = `translateX(${(-p * 260).toFixed(1)}px) scaleX(${(1 + p * 0.14).toFixed(3)})`;',
      '    } else { el.style.opacity = "0"; }',
      '  });',
      '};',
    ].join('\n');
    return wrapWithRuntime(body, script, {
      width,
      height,
      transparent,
      bgStyle: '#FFFFFF',
      extraCss: css,
    });
  }
  if (spec.template === 'reality_callout') {
    const zones = (spec.lines?.length ? spec.lines.map((l) => l.text) : ['核心数据面板 · 实时监控', '一键应用智能参数']).slice(0, 3);
    const capTitle = spec.title || 'AI 接现实 · 局部聚焦标注';
    const imgSrc = spec.imageUrl || '';
    const innerContent = imgSrc
      ? `<img class="rc-img" src="${escHtml(imgSrc)}" alt="screenshot" />`
      : `<div class="rc-mock"><div class="rc-bar"><span></span><span></span><span></span><em>${escHtml(spec.subtitle || 'Vectrail Studio')}</em></div><div class="rc-grid"><div class="rc-card c0">AI 语音转写<br/><b>99.2%</b></div><div class="rc-card c1">自动切分气口<br/><b>-18 处</b></div><div class="rc-card c2">响度均衡<br/><b>-14 LUFS</b></div></div></div>`;
    const body = `<div class="rc-stage"><div class="rc-win" id="rcWin">${innerContent}<div class="rc-hl" id="rcHl"></div></div><div class="rc-cap" id="rcCap">${escHtml(capTitle)}</div></div>`;
    const css = [
      '.rc-stage { width:100%; height:100%; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:24px; }',
      `.rc-win { position:relative; width:76%; height:58%; border-radius:20px; background:#1F2430; border:1px solid rgba(255,255,255,0.18); box-shadow:0 30px 70px rgba(0,0,0,0.55); overflow:hidden; }`,
      '.rc-img { width:100%; height:100%; object-fit:cover; display:block; }',
      '.rc-mock { width:100%; height:100%; padding:18px 22px; display:flex; flex-direction:column; gap:18px; color:#E5E7EB; }',
      '.rc-bar { display:flex; align-items:center; gap:8px; font-size:13px; color:#94A3B8; } .rc-bar span { width:10px; height:10px; border-radius:999px; background:#475569; } .rc-bar em { margin-left:8px; font-style:normal; }',
      '.rc-grid { flex:1; display:grid; grid-template-columns:repeat(3,1fr); gap:14px; }',
      '.rc-card { border-radius:14px; background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.08); padding:18px; display:flex; flex-direction:column; justify-content:center; gap:8px; font-size:16px; } .rc-card b { font-size:26px; color:#FFFFFF; }',
      `.rc-hl { position:absolute; border:3.5px solid #FF6B1A; border-radius:14px; background:transparent; box-shadow:0 0 0 9999px rgba(0,0,0,0.72), 0 0 28px rgba(255,107,26,0.55); pointer-events:none; }`,
      `.rc-cap { font-size:${Math.max(20, Math.round(34 * sf))}px; font-weight:800; color:#F8FAFC; }`,
    ].join('\n');
    const rcSeg = Number(Math.max(0.9, Math.min(1.6, (spec.duration ?? 4.8) / Math.max(1, zones.length))).toFixed(3));
    const script = [
      'const mot = window.__vectrailMotion;',
      `const zones = ${JSON.stringify(zones)};`,
      'const hl = document.getElementById("rcHl"); const cap = document.getElementById("rcCap"); const win = document.getElementById("rcWin");',
      `const customX = ${typeof spec.targetX === 'number' ? spec.targetX : 'null'}; const customY = ${typeof spec.targetY === 'number' ? spec.targetY : 'null'};`,
      'const targets = customX !== null && customY !== null ? [{ l: Math.max(2, customX * 100 - 15), t: Math.max(5, customY * 100 - 18), w: 30, h: 36 }, { l: 35.2, t: 22, w: 29.5, h: 68 }, { l: 67.2, t: 22, w: 29.5, h: 68 }] : [{ l: 3.2, t: 22, w: 29.5, h: 68 }, { l: 35.2, t: 22, w: 29.5, h: 68 }, { l: 67.2, t: 22, w: 29.5, h: 68 }];',
      'window.__vectrailSeek = (t) => {',
      `  const seg = ${rcSeg}; const idx = Math.min(targets.length - 1, Math.floor(t / seg));`,
      '  const prevIdx = Math.max(0, idx - 1); const local = t - idx * seg;',
      '  const p = idx > 0 ? mot.easeInOutCubic(local / 0.35) : 1;',
      '  const a = targets[prevIdx]; const b = targets[idx];',
      '  hl.style.left = `${mot.lerp(a.l, b.l, p).toFixed(2)}%`;',
      '  hl.style.top = `${mot.lerp(a.t, b.t, p).toFixed(2)}%`;',
      '  hl.style.width = `${mot.lerp(a.w, b.w, p).toFixed(2)}%`;',
      '  hl.style.height = `${mot.lerp(a.h, b.h, p).toFixed(2)}%`;',
      '  win.style.transform = `scale(${(1.0 + 0.02 * Math.sin(p * Math.PI)).toFixed(3)})`;',
      '  cap.textContent = zones[idx % zones.length] || cap.textContent;',
      '};',
    ].join('\n');
    return wrapWithRuntime(body, script, {
      width,
      height,
      transparent,
      bgStyle: '#16181D',
      extraCss: css,
    });
  }
  if (spec.template === 'data_progress_ring') {
    const firstMetric = metrics[0] ?? { label: '完播率提升', value: '82%' };
    const numMatch = firstMetric.value.match(/(\d+(?:\.\d+)?)/);
    const targetPct = Math.min(100, Math.max(5, numMatch ? Number(numMatch[1]) : 82));
    const unitSuffix = firstMetric.value.replace(/^[\d.\s]+/, '') || '%';
    const beforeTxt = spec.beforeLabel || 'BEFORE 50%';
    const deltaTxt = spec.badge || '+32% 涨的是这块';
    const r = 110;
    const circ = Number((2 * Math.PI * r).toFixed(2));
    const body = `<div class="dr-stage"><div class="dr-card" id="drCard"><div class="dr-head"><span class="dr-chip">${escHtml(spec.subtitle || 'PROGRESS · BEAT SYNC')}</span><div class="dr-ttl">${escHtml(title)}</div></div><div class="dr-mid"><div class="dr-ring-wrap"><svg viewBox="0 0 260 260" width="${Math.round(240 * sf)}" height="${Math.round(240 * sf)}"><circle cx="130" cy="130" r="${r}" stroke="rgba(255,255,255,0.12)" stroke-width="22" fill="none"/><circle id="drArc" cx="130" cy="130" r="${r}" stroke="${accent}" stroke-width="22" stroke-linecap="round" fill="none" stroke-dasharray="${circ}" stroke-dashoffset="${circ}" transform="rotate(-90 130 130)"/></svg><div class="dr-val" id="drVal">0${escHtml(unitSuffix)}</div></div><div class="dr-pill" id="drPill">${escHtml(deltaTxt)}</div></div><div class="dr-foot"><span>${escHtml(beforeTxt)}</span><span>${escHtml(firstMetric.label)} · ${escHtml(firstMetric.value)}</span></div></div></div>`;
    const css = [
      '.dr-stage { width:100%; height:100%; display:flex; align-items:center; justify-content:center; padding:24px; }',
      `.dr-card { width:84%; max-width:760px; padding:${Math.round(28 * sf)}px ${Math.round(34 * sf)}px; border-radius:24px; background:rgba(12,17,30,0.9); border:1.5px solid rgba(255,255,255,0.12); color:#F8FAFC; display:flex; flex-direction:column; gap:18px; box-shadow:0 24px 60px rgba(0,0,0,0.45); }`,
      `.dr-chip { font-size:${Math.max(11, Math.round(13 * sf))}px; color:${accent}; font-weight:800; letter-spacing:0.12em; }`,
      `.dr-ttl { font-size:${Math.max(20, Math.round(32 * sf))}px; font-weight:800; margin-top:4px; }`,
      '.dr-mid { display:flex; align-items:center; justify-content:center; gap:30px; flex-wrap:wrap; }',
      '.dr-ring-wrap { position:relative; display:flex; align-items:center; justify-content:center; }',
      `.dr-val { position:absolute; font-size:${Math.max(28, Math.round(52 * sf))}px; font-weight:900; font-family:Consolas,sans-serif; color:#FFFFFF; }`,
      `.dr-pill { padding:8px 18px; border-radius:999px; background:rgba(244,63,94,0.2); border:1px solid #F43F5E; color:#FDA4AF; font-size:${Math.max(13, Math.round(17 * sf))}px; font-weight:800; }`,
      `.dr-foot { display:flex; justify-content:space-between; font-size:${Math.max(12, Math.round(15 * sf))}px; color:#94A3B8; border-top:1px solid rgba(255,255,255,0.08); padding-top:12px; }`,
    ].join('\n');
    const script = [
      'const mot = window.__vectrailMotion; const aud = window.__vectrailAudio;',
      `const target = ${targetPct}; const circ = ${circ}; const suf = ${JSON.stringify(unitSuffix)};`,
      'const arc = document.getElementById("drArc"); const val = document.getElementById("drVal"); const card = document.getElementById("drCard"); const pill = document.getElementById("drPill");',
      'window.__vectrailSeek = (t) => {',
      '  const p = mot.easeOutCubic(t / 1.1); const cur = target * p;',
      '  arc.setAttribute("stroke-dashoffset", (circ * (1 - cur / 100)).toFixed(2));',
      '  val.textContent = `${Math.round(cur)}${suf}`;',
      '  const pulse = aud ? aud.beatPulse(t, 0.25) : 0;',
      '  card.style.transform = `scale(${(0.96 + 0.04 * mot.easeOutCubic(t / 0.3) + pulse * 0.025).toFixed(3)})`;',
      '  pill.style.opacity = String(mot.easeOutCubic((t - 0.5) / 0.3));',
      '};',
    ].join('\n');
    return wrapWithRuntime(body, script, {
      width,
      height,
      transparent,
      bgStyle: '#0A0F1D',
      extraCss: css,
    });
  }
  if (spec.template === 'heatmap_grid') {
    const cols = 16;
    const rows = 5;
    const cells = Array.from({ length: cols * rows }, (_, i) => `<div class="hm-cell" data-i="${i}"></div>`).join('');
    const body = `<div class="hm-stage"><div class="hm-card"><div class="hm-top"><div><div class="hm-sub">${escHtml(spec.subtitle || 'CONSISTENCY · HEATMAP')}</div><div class="hm-ttl">${escHtml(title)}</div></div><div class="hm-badge">${escHtml(spec.badge || '365 DAYS')}</div></div><div class="hm-grid">${cells}</div><div class="hm-foot">${escHtml(spec.steps?.[0]?.label || '持续输出 · 节奏稳步拉满')}</div></div></div>`;
    const css = [
      '.hm-stage { width:100%; height:100%; display:flex; align-items:center; justify-content:center; padding:24px; }',
      `.hm-card { width:88%; max-width:860px; padding:${Math.round(26 * sf)}px; border-radius:22px; background:rgba(12,17,30,0.92); border:1.5px solid rgba(255,255,255,0.12); color:#F8FAFC; display:flex; flex-direction:column; gap:18px; }`,
      '.hm-top { display:flex; justify-content:space-between; align-items:center; gap:12px; }',
      `.hm-sub { font-size:${Math.max(11, Math.round(13 * sf))}px; color:${accent}; font-weight:800; letter-spacing:0.1em; }`,
      `.hm-ttl { font-size:${Math.max(20, Math.round(30 * sf))}px; font-weight:800; margin-top:4px; }`,
      `.hm-badge { padding:6px 14px; border-radius:999px; background:${accent}; color:#FFFFFF; font-size:${Math.max(12, Math.round(15 * sf))}px; font-weight:800; }`,
      `.hm-grid { display:grid; grid-template-columns:repeat(${cols}, 1fr); gap:6px; }`,
      '.hm-cell { aspect-ratio:1; border-radius:5px; background:rgba(255,255,255,0.08); }',
      `.hm-foot { font-size:${Math.max(12, Math.round(16 * sf))}px; color:#94A3B8; font-weight:600; }`,
    ].join('\n');
    const script = [
      'const mot = window.__vectrailMotion; const aud = window.__vectrailAudio;',
      `const accent = ${JSON.stringify(accent)};`,
      'const cells = Array.from(document.querySelectorAll(".hm-cell"));',
      'window.__vectrailSeek = (t) => {',
      '  const pulse = aud ? aud.beatPulse(t, 0.25) : 0;',
      '  cells.forEach((c, i) => {',
      '    const col = i % 16; const p = mot.clamp((t - col * 0.08) / 0.25, 0, 1);',
      '    const lv = ((i * 7 + 3) % 5) / 4;',
      '    const op = p * (0.22 + 0.72 * lv + pulse * 0.12);',
      '    c.style.background = accent;',
      '    c.style.opacity = String(mot.clamp(op, 0.08, 1).toFixed(2));',
      '    c.style.transform = `scale(${(0.85 + 0.15 * p).toFixed(3)})`;',
      '  });',
      '};',
    ].join('\n');
    return wrapWithRuntime(body, script, {
      width,
      height,
      transparent,
      bgStyle: '#0A0F1D',
      extraCss: css,
    });
  }
  if (spec.template === 'talk_pack_frame') {
    const tags = ((spec.steps?.length ? spec.steps.map((s) => s.label) : null) ?? ['3 episodes / week', '高能口播干货']).slice(0, 2);
    const isWide = width > height * 1.15;
    const cutMaskSvg = transparent
      ? ''
      : `<svg class="tp-waves" viewBox="0 0 800 1000" preserveAspectRatio="none"><path d="M0,180 Q240,120 480,210 T800,170" fill="none" stroke="rgba(167,139,250,0.22)" stroke-width="2"/><path d="M0,340 Q280,270 520,360 T800,310" fill="none" stroke="rgba(167,139,250,0.18)" stroke-width="2"/><path d="M0,780 Q260,710 540,800 T800,740" fill="none" stroke="rgba(167,139,250,0.2)" stroke-width="2"/></svg>`;
    const holeMatte = transparent
      ? 'box-shadow:0 0 0 9999px rgba(17,9,36,0.92), inset 0 0 28px rgba(139,92,246,0.28); background:transparent;'
      : 'box-shadow:inset 0 0 28px rgba(139,92,246,0.25); background:rgba(15,23,42,0.24);';
    const body = isWide
      ? `<div class="tp-stage">${cutMaskSvg}<div class="tp-panel tp-wide" id="tpPanel"><div class="tp-window tp-window-wide"></div><div class="tp-side"><div class="tp-dot" id="tpDot"></div><div class="tp-head" id="tpHead"><div class="tp-title">${escHtml(spec.title || '高级感')}</div><div class="tp-sub">${escHtml(spec.subtitle || 'Premium Talking Head')}</div></div><div class="tp-tags">${tags
          .map((tg) => `<span class="tp-tag">${escHtml(tg)}</span>`)
          .join('')}</div></div></div></div>`
      : `<div class="tp-stage">${cutMaskSvg}<div class="tp-panel" id="tpPanel"><div class="tp-dot" id="tpDot"></div><div class="tp-head" id="tpHead"><div class="tp-title">${escHtml(spec.title || '高级感')}</div><div class="tp-sub">${escHtml(spec.subtitle || 'Premium Talking Head')}</div></div><div class="tp-window"></div><div class="tp-tags">${tags
      .map((tg) => `<span class="tp-tag">${escHtml(tg)}</span>`)
      .join('')}</div></div></div>`;
    const css = [
      '.tp-stage { position:relative; width:100%; height:100%; display:flex; align-items:center; justify-content:center; overflow:hidden; }',
      '.tp-waves { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; }',
      `.tp-panel { position:relative; width:84%; height:82%; border-radius:28px; overflow:hidden; ${transparent ? 'background:transparent;' : 'background:linear-gradient(180deg, rgba(88,28,135,0.46) 0%, rgba(15,23,42,0.72) 100%);'} border:1.5px solid rgba(196,181,253,0.42); box-shadow:0 30px 70px rgba(0,0,0,0.45); padding:${Math.round(24 * sf)}px; display:flex; flex-direction:column; align-items:center; justify-content:space-between; }`,
      '.tp-panel.tp-wide { flex-direction:row; gap:24px; align-items:stretch; }',
      '.tp-side { position:relative; z-index:2; flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:14px; }',
      `.tp-dot { position:relative; z-index:2; height:6px; border-radius:999px; background:${accent}; box-shadow:0 0 18px ${accent}; }`,
      '.tp-head { position:relative; z-index:2; text-align:center; }',
      `.tp-title { font-family:"Microsoft YaHei",sans-serif; font-size:${Math.max(30, Math.round(56 * sf))}px; font-weight:900; color:#F8FAFC; letter-spacing:0.08em; }`,
      `.tp-sub { font-size:${Math.max(13, Math.round(18 * sf))}px; font-style:italic; color:#DDD6FE; margin-top:4px; }`,
      `.tp-window { position:relative; z-index:1; width:74%; flex:1; margin:14px 0; border-radius:24px; border:2px solid rgba(221,214,254,0.45); ${holeMatte} }`,
      `.tp-window-wide { flex:none; width:46%; margin:0; height:100%; }`,
      '.tp-tags { position:relative; z-index:2; display:flex; gap:10px; flex-wrap:wrap; justify-content:center; }',
      `.tp-tag { padding:6px 14px; border-radius:999px; background:rgba(15,23,42,0.88); border:1px solid rgba(196,181,253,0.45); color:#F3E8FF; font-size:${Math.max(11, Math.round(14 * sf))}px; font-weight:700; }`,
    ].join('\n');
    const script = [
      'const mot = window.__vectrailMotion;',
      'const dot = document.getElementById("tpDot"); const panel = document.getElementById("tpPanel"); const head = document.getElementById("tpHead");',
      'window.__vectrailSeek = (t) => {',
      '  const p = mot.easeOutCubic(t / 0.45);',
      '  panel.style.opacity = String(p); panel.style.transform = `scale(${(0.94 + 0.06 * p).toFixed(3)})`;',
      '  dot.style.width = `${mot.lerp(10, 120, mot.easeOutCubic(t / 0.5)).toFixed(1)}px`;',
      '  const hp = mot.easeOutCubic((t - 0.15) / 0.4);',
      '  head.style.opacity = String(hp); head.style.transform = `translateY(${((1 - hp) * 14).toFixed(1)}px)`;',
      '};',
    ].join('\n');
    return wrapWithRuntime(body, script, {
      width,
      height,
      transparent,
      bgStyle: '#110924',
      extraCss: css,
    });
  }
  if (spec.template === 'anime_scene') {
    const imgSrc = spec.imageUrl || '';
    const bokehCount = 14;
    const orbs = Array.from({ length: bokehCount }, (_, i) => {
      const sz = 10 + (i % 4) * 8;
      const left = 6 + ((i * 17) % 88);
      return `<div class="an-orb" data-i="${i}" style="width:${sz}px;height:${sz}px;left:${left}%"></div>`;
    }).join('');
    const bgLayer = imgSrc
      ? `<img class="an-bg" id="anBg" src="${escHtml(imgSrc)}" alt="anime-bg" />`
      : `<div class="an-bg an-sky" id="anBg"></div>`;
    const body = `<div class="an-stage">${bgLayer}${orbs}<div class="an-grad"></div><div class="an-title" id="anTitle">${escHtml(spec.title || '那一刻，所有努力都有了回响')}</div></div>`;
    const css = [
      '.an-stage { position:relative; width:100%; height:100%; overflow:hidden; display:flex; align-items:flex-end; justify-content:center; }',
      '.an-bg { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; transform-origin:center center; }',
      '.an-sky { background:linear-gradient(180deg, #1E3A8A 0%, #7C3AED 45%, #FB923C 82%, #FDE68A 100%); }',
      '.an-orb { position:absolute; border-radius:999px; background:radial-gradient(circle, rgba(254,240,138,0.85) 0%, rgba(251,146,60,0.08) 70%, transparent 100%); filter:blur(1px); pointer-events:none; }',
      '.an-grad { position:absolute; inset:0; background:linear-gradient(180deg, transparent 52%, rgba(9,11,18,0.62) 100%); pointer-events:none; }',
      `.an-title { position:relative; z-index:2; margin-bottom:14%; padding:0 8%; text-align:center; font-size:${Math.max(26, Math.round(46 * sf))}px; font-weight:800; color:#FFFFFF; -webkit-text-stroke:1.5px rgba(15,23,42,0.85); paint-order:stroke fill; text-shadow:0 4px 18px rgba(0,0,0,0.65); }`,
    ].join('\n');
    const durSec = Math.max(1, spec.duration ?? 6);
    const script = [
      'const mot = window.__vectrailMotion;',
      'const bg = document.getElementById("anBg"); const titleEl = document.getElementById("anTitle");',
      'const orbs = Array.from(document.querySelectorAll(".an-orb"));',
      `const dur = ${durSec};`,
      'window.__vectrailSeek = (t) => {',
      '  const zoom = 1 + 0.05 * mot.clamp(t / dur, 0, 1);',
      '  bg.style.transform = `scale(${zoom.toFixed(4)})`;',
      '  const tp = mot.easeOutCubic(t / 0.6);',
      '  titleEl.style.opacity = String(tp); titleEl.style.transform = `translateY(${((1 - tp) * 14).toFixed(1)}px)`;',
      '  orbs.forEach((o, i) => {',
      '    const prog = ((t * (0.08 + (i % 3) * 0.025) + i * 0.17) % 1);',
      '    o.style.top = `${(92 - prog * 88).toFixed(1)}%`;',
      '    o.style.opacity = String((Math.sin(prog * Math.PI) * 0.72).toFixed(2));',
      '  });',
      '};',
    ].join('\n');
    return wrapWithRuntime(body, script, {
      width,
      height,
      transparent: spec.transparent ?? false,
      bgStyle: '#1E293B',
      extraCss: css,
    });
  }
  if (spec.template === 'trend_curve') {
    const firstMetric = metrics[0] ?? { label: '核心增长', value: '5,004' };
    const cyAccent = spec.accentColor || '#22D3EE';
    const body = `<div class="tc-stage"><div class="tc-card" id="tcCard"><div class="tc-head"><span class="tc-chip">${escHtml(spec.subtitle || 'TREND · 96-CARD')}</span><div class="tc-ttl">${escHtml(title)}</div></div><div class="tc-chart"><svg viewBox="0 0 640 240" width="100%" height="100%"><line x1="20" y1="60" x2="620" y2="60" stroke="rgba(255,255,255,0.08)" stroke-dasharray="4 6"/><line x1="20" y1="130" x2="620" y2="130" stroke="rgba(255,255,255,0.08)" stroke-dasharray="4 6"/><line x1="20" y1="200" x2="620" y2="200" stroke="rgba(255,255,255,0.14)"/><path id="tcLine" d="M 30 195 C 140 190, 220 155, 310 138 C 400 120, 470 72, 560 36" fill="none" stroke="${cyAccent}" stroke-width="5" stroke-linecap="round" stroke-dasharray="650" stroke-dashoffset="650"/><circle id="tcDot" cx="30" cy="195" r="9" fill="#FFFFFF" stroke="${cyAccent}" stroke-width="4"/></svg><div class="tc-val" id="tcVal">${escHtml(firstMetric.value)}</div></div><div class="tc-foot">${escHtml(firstMetric.label)}</div></div></div>`;
    const css = [
      '.tc-stage { width:100%; height:100%; display:flex; align-items:center; justify-content:center; padding:24px; }',
      `.tc-card { width:86%; max-width:820px; padding:${Math.round(24 * sf)}px ${Math.round(30 * sf)}px; border-radius:22px; background:rgba(12,17,30,0.92); border:1.5px solid rgba(255,255,255,0.12); color:#F8FAFC; display:flex; flex-direction:column; gap:12px; }`,
      `.tc-chip { font-size:${Math.max(11, Math.round(13 * sf))}px; color:${cyAccent}; font-weight:800; letter-spacing:0.12em; }`,
      `.tc-ttl { font-size:${Math.max(20, Math.round(30 * sf))}px; font-weight:800; margin-top:4px; }`,
      '.tc-chart { position:relative; width:100%; height:220px; }',
      `.tc-val { position:absolute; right:16%; top:8%; padding:6px 14px; border-radius:999px; background:rgba(15,23,42,0.86); border:1.5px solid ${cyAccent}; font-size:${Math.max(20, Math.round(30 * sf))}px; font-weight:900; font-family:Consolas,sans-serif; color:#FFFFFF; }`,
      `.tc-foot { font-size:${Math.max(12, Math.round(15 * sf))}px; color:#94A3B8; font-weight:600; }`,
    ].join('\n');
    const script = [
      'const mot = window.__vectrailMotion; const aud = window.__vectrailAudio;',
      'const line = document.getElementById("tcLine"); const dot = document.getElementById("tcDot"); const val = document.getElementById("tcVal"); const card = document.getElementById("tcCard");',
      'const len = line.getTotalLength ? line.getTotalLength() : 650;',
      'line.setAttribute("stroke-dasharray", String(len.toFixed(1)));',
      'window.__vectrailSeek = (t) => {',
      '  const p = mot.easeOutCubic(t / 1.35);',
      '  line.setAttribute("stroke-dashoffset", (len * (1 - p)).toFixed(2));',
      '  if (line.getPointAtLength) { const pt = line.getPointAtLength(len * p); dot.setAttribute("cx", pt.x.toFixed(1)); dot.setAttribute("cy", pt.y.toFixed(1)); }',
      '  val.style.opacity = String(mot.easeOutCubic((t - 0.65) / 0.35));',
      '  const pulse = aud ? aud.beatPulse(t, 0.25) : 0;',
      '  card.style.transform = `scale(${(1 + pulse * 0.02).toFixed(3)})`;',
      '};',
    ].join('\n');
    return wrapWithRuntime(body, script, {
      width,
      height,
      transparent,
      bgStyle: '#0A0F1D',
      extraCss: css,
    });
  }
  const cardsHtml = metrics
    .map(
      (m, idx) =>
        `<div class="card" id="card-${idx}" style="--ac:${m.accent || accent}"><div class="val">${escHtml(m.value)}</div><div class="lbl">${escHtml(m.label)}</div></div>`
    )
    .join('');
  const body = `<div class="wrap"><div class="top" id="top"><span class="chip">${escHtml(badge)}</span><div class="ttl">${escHtml(title)}</div></div><div class="grid">${cardsHtml}</div></div>`;
  const css = [
    `.wrap { width:100%; height:100%; padding:${Math.round(32 * sf)}px; display:flex; flex-direction:column; justify-content:center; gap:22px; color:${fg}; }`,
    '.top { opacity:0; transform:translateY(12px); }',
    `.chip { display:inline-block; padding:4px 12px; border-radius:999px; background:${accent}; color:#FFF; font-size:${Math.max(12, Math.round(15 * sf))}px; font-weight:700; margin-bottom:8px; }`,
    `.ttl { font-size:${Math.max(22, Math.round(40 * sf))}px; font-weight:800; }`,
    `.grid { display:grid; grid-template-columns:repeat(${Math.min(3, Math.max(1, metrics.length))},1fr); gap:16px; }`,
    `.card { padding:${Math.round(22 * sf)}px; border-radius:18px; background:${bgCard}; border:1.5px solid ${border}; box-shadow:0 12px 30px rgba(0,0,0,0.08); opacity:0; transform:translateY(18px) scale(0.94); }`,
    `.val { font-size:${Math.max(26, Math.round(48 * sf))}px; font-weight:900; color:var(--ac); font-family:Consolas,sans-serif; }`,
    `.lbl { margin-top:6px; font-size:${Math.max(13, Math.round(18 * sf))}px; opacity:0.78; font-weight:600; }`,
  ].join('\n');
  const script = [
    'const ease = (p) => 1 - Math.pow(1 - Math.min(1, Math.max(0, p)), 3);',
    'window.__vectrailSeek = (t) => {',
    '  const top = document.getElementById("top");',
    '  const tp = ease(t / 0.25); top.style.opacity = tp; top.style.transform = "translateY(" + ((1 - tp) * 12).toFixed(1) + "px)";',
    '  document.querySelectorAll(".card").forEach((c, idx) => {',
    '    const p = ease((t - (0.1 + idx * 0.1)) / 0.28);',
    '    c.style.opacity = p; c.style.transform = "translateY(" + ((1 - p) * 18).toFixed(1) + "px) scale(" + (0.94 + 0.06 * p).toFixed(3) + ")";',
    '  });',
    '};',
  ].join('\n');
  return wrapWithRuntime(body, script, {
    width,
    height,
    transparent,
    bgStyle: dark ? '#0B0F19' : '#F4F6FB',
    extraCss: css,
  });
}

export type CodeMotionPresetFieldKind =
  | 'steps'
  | 'lines'
  | 'metrics'
  | 'items'
  | 'before_after'
  | 'callout'
  | 'lyrics'
  | 'bars'
  | 'tiers';

export interface CodeMotionPresetMeta {
  id: Exclude<CodeMotionTemplateId, 'custom_html'>;
  name: string;
  nameZh: string;
  badge: string;
  badgeZh: string;
  description: string;
  descriptionZh: string;
  fieldKind: CodeMotionPresetFieldKind;
  defaultSpec: CodeMotionSpec;
}

export const CODE_MOTION_PRESETS: CodeMotionPresetMeta[] = [
  {
    id: 'flowchart_steps',
    name: 'Workflow Flowchart',
    nameZh: '步骤流程图',
    badge: 'Diagram · 16:9',
    badgeZh: '流程卡片 · 透明可叠',
    description: 'Animated step-by-step cards with active beam highlight.',
    descriptionZh: '逐步骤点亮的流程图卡片，适合方法论拆解与科技博主分屏右侧动画。',
    fieldKind: 'steps',
    defaultSpec: {
      template: 'flowchart_steps',
      title: 'AI 自动剪辑流水线',
      subtitle: 'Vectrail MCP Workflow',
      highlightTag: '3 STEPS',
      duration: 4.5,
      fps: 24,
      transparent: true,
      dark: true,
      accentColor: '#FF4A1C',
      steps: [
        { label: '导入素材并自动转写语音' },
        { label: '一键清理气口停顿与废片' },
        { label: '渲染透明动效与高亮字幕' },
      ],
    },
  },
  {
    id: 'code_walkthrough',
    name: 'Code Walkthrough',
    nameZh: '代码高亮演示',
    badge: 'IDE · Dark',
    badgeZh: '代码敲击 · IDE 卡片',
    description: 'macOS-style editor card with line-by-line focus and terminal output.',
    descriptionZh: '编辑器风格的代码逐行高亮与终端输出卡片，适合技术教程与功能演示。',
    fieldKind: 'lines',
    defaultSpec: {
      template: 'code_walkthrough',
      title: 'MCP 一键编排时间线',
      filename: 'auto_edit.ts',
      duration: 4.5,
      fps: 24,
      transparent: true,
      dark: true,
      accentColor: '#FF4A1C',
      lines: [
        { text: 'await mcp.call("clean_speech_cuts", { max_pause: 0.35 });' },
        { text: 'await mcp.call("compose_tech_split", { speaker_clip_id });', highlight: true },
        { text: 'await mcp.call("set_captions", { preset: "viralPill" });' },
        { text: 'await mcp.call("export", { quality: "high", codec: "h264" });' },
      ],
      terminalOutput: ['✓ 0 black gaps · Ready for 4K H.264 export'],
    },
  },
  {
    id: 'bento_card',
    name: 'Bento Metrics',
    nameZh: 'Bento 数据指标卡',
    badge: 'KPI · Grid',
    badgeZh: '数据卡片 · 弹入动效',
    description: 'Spring-animated metric cards for specs, benchmarks, and results.',
    descriptionZh: '弹性浮现的多格 KPI/对比数据卡，适合评测参数、性能跑分和成果收尾。',
    fieldKind: 'metrics',
    defaultSpec: {
      template: 'bento_card',
      badge: 'BENCHMARK',
      title: '全流程效率提升',
      duration: 4.0,
      fps: 24,
      transparent: true,
      dark: true,
      accentColor: '#FF4A1C',
      metrics: [
        { label: '粗剪耗时', value: '-78%', accent: '#FF4A1C' },
        { label: 'MCP 工具链', value: '66+', accent: '#38BDF8' },
        { label: '实时预览', value: '60fps', accent: '#30D158' },
      ],
    },
  },
  {
    id: 'pill_wall',
    name: 'Kinetic Pill Wall',
    nameZh: '斜飞关键词弹幕墙',
    badge: 'Overlay · Alpha',
    badgeZh: '透明弹幕 · 氛围铺垫',
    description: 'Transparent angled spring badges popping across the screen.',
    descriptionZh: '带弹性旋转与透底效果的关键词胶囊墙，叠加在 V2 增强 Hook 视觉冲击力。',
    fieldKind: 'items',
    defaultSpec: {
      template: 'pill_wall',
      duration: 3.5,
      fps: 24,
      transparent: true,
      dark: true,
      accentColor: '#FF4A1C',
      items: [
        { text: '零帧卡顿', angle: -7 },
        { text: '1-Click MCP', angle: 5 },
        { text: 'WebCodecs 硬解', angle: -4 },
        { text: '透明 WebM 动效', angle: 6 },
        { text: '自动去气口', angle: -5 },
      ],
    },
  },
  {
    id: 'before_after_grade',
    name: 'Before / After Wipe',
    nameZh: '前后效果对比条',
    badge: 'Compare · Alpha',
    badgeZh: '双态对比 · 扫描线',
    description: 'Animated split divider showing Original vs Graded / Edited state.',
    descriptionZh: '带左右扫描线和标签的对比提示层，直观展示 Log 还原调色或粗剪前后差异。',
    fieldKind: 'before_after',
    defaultSpec: {
      template: 'before_after_grade',
      title: 'DJI D-Log M 色彩还原',
      beforeLabel: '原片 Log',
      afterLabel: '成片调色',
      duration: 4.0,
      fps: 24,
      transparent: true,
      dark: true,
      accentColor: '#FF4A1C',
    },
  },
  {
    id: 'callout_focus',
    name: 'Target Callout Pin',
    nameZh: '焦点准星标注',
    badge: 'HUD · Pin',
    badgeZh: '局部圈点 · 引导标注',
    description: 'Animated focus reticle + pointer line highlighting UI or product details.',
    descriptionZh: '高精度脉冲准星与引线标注卡，精准指向界面按钮或商品特写卖点。',
    fieldKind: 'callout',
    defaultSpec: {
      template: 'callout_focus',
      title: 'AI 自动避让与响度均衡',
      subtitle: '-14 LUFS Studio Sound',
      targetX: 0.56,
      targetY: 0.44,
      duration: 3.8,
      fps: 24,
      transparent: true,
      dark: true,
      accentColor: '#FF4A1C',
    },
  },
  {
    id: 'lyric_mv',
    name: 'Beat-Synced Lyric MV',
    nameZh: '节拍歌词 MV 舞台',
    badge: 'Audio · Sync',
    badgeZh: '音乐踩点 · 逐词舞台',
    description: 'Rhythmic kinetic typography locked to BPM beats and audio energy.',
    descriptionZh: '跟随音乐 BPM 脉冲律动的大字歌词舞台，适合片头氛围与 MV 切片。',
    fieldKind: 'lyrics',
    defaultSpec: {
      template: 'lyric_mv',
      title: 'Midnight Frame',
      subtitle: '124 BPM',
      duration: 4.5,
      fps: 24,
      transparent: false,
      dark: true,
      accentColor: '#FF4A1C',
      audioContext: { bpm: 124 },
      lyrics: [
        { start: 0.2, end: 2.2, text: '每一帧都在节拍上落位' },
        { start: 2.3, end: 4.3, text: 'Cut sharp, render clean' },
      ],
    },
  },
  {
    id: 'bilibili_captions',
    name: 'Bilibili Flower Captions',
    nameZh: 'B站高能动态花字',
    badge: 'Word Pop · Alpha',
    badgeZh: '逐词弹跳 · 透明叠加',
    description: 'Transparent lower-third animated captions with highlighted power words.',
    descriptionZh: '透明底逐词弹跳花字层，关键词自动放大高亮，适合叠在 V3/V4 顶层。',
    fieldKind: 'lyrics',
    defaultSpec: {
      template: 'bilibili_captions',
      duration: 4.2,
      fps: 24,
      transparent: true,
      dark: true,
      accentColor: '#FF4A1C',
      emphasisWords: ['爆款', '60fps', '一键'],
      lyrics: [
        { start: 0.2, end: 2.1, text: '三步一键做出 60fps 爆款剪辑' },
        { start: 2.2, end: 4.0, text: '零卡顿实时合成即刻导出' },
      ],
    },
  },
  {
    id: 'holo_3d',
    name: 'Holo 3D Core',
    nameZh: '真三维全息核心',
    badge: '3D · WebGL',
    badgeZh: '真三维 · 粒子壳层',
    description: 'Real Three.js scene: faceted core, wireframe shell, torus knot and particle cloud.',
    descriptionZh: '真 Three.js 渲染：多面体核心 + 线框壳层 + 环面纽结 + 粒子云，随鼓点脉动。',
    fieldKind: 'callout',
    defaultSpec: {
      template: 'holo_3d',
      title: 'AI 赋能工作流',
      subtitle: 'REAL THREE.JS · WEBGL CORE',
      highlightTag: 'SYS // 2027',
      duration: 4.0,
      fps: 24,
      transparent: false,
      dark: true,
      accentColor: '#22D3EE',
    },
  },
  {
    id: 'depth_cards_3d',
    name: 'Depth Cards 3D',
    nameZh: '真三维递进卡片',
    badge: '3D · Perspective',
    badgeZh: '真三维 · 透视推进',
    description: 'Real Three.js perspective cards receding into depth, focused card catching the key light.',
    descriptionZh: '真 Three.js 透视卡片逐层后退，焦点卡片前推并被主光照亮。',
    fieldKind: 'lines',
    defaultSpec: {
      template: 'depth_cards_3d',
      duration: 4.2,
      fps: 24,
      transparent: false,
      dark: true,
      accentColor: '#38BDF8',
      lines: [
        { text: '探针：看清每段素材' },
        { text: '结构：拆出叙事层' },
        { text: '生成：一次渲染成型' },
        { text: '质检：导出即可交付' },
      ],
    },
  },
  {
    id: 'cyber_holo',
    name: 'Cyber Hologram',
    nameZh: '赛博全息切角框',
    badge: 'Sci-Fi · Glitch',
    badgeZh: '赛博风格 · 故障扫描',
    description: '45° chamfered glowing cyan HUD frame with scanlines and periodic glitch flicker.',
    descriptionZh: '源自 6 种高级动效风格：深色底 45° 切角发光青色线框 + 扫描线 + 每 2 秒故障闪烁。',
    fieldKind: 'callout',
    defaultSpec: {
      template: 'cyber_holo',
      title: 'AI 赋能工作流',
      subtitle: 'CYBER HOLOGRAM · 45° CHAMFER',
      highlightTag: 'SYS // 2027',
      duration: 4.0,
      fps: 24,
      transparent: true,
      dark: true,
      accentColor: '#22D3EE',
    },
  },
  {
    id: 'morph_cards',
    name: 'One-Take Morph Cards',
    nameZh: '一镜到底三态变形',
    badge: 'Morph · 3-State',
    badgeZh: '容器变形 · 无淡入切换',
    description: 'Single center container morphing from light square -> dark pill -> warm orange bubble.',
    descriptionZh: '源自 6 种高级动效风格：同一容器在浅白方卡、深色胶囊、暖橙气泡间连续变形，文字上下滑切。',
    fieldKind: 'lines',
    defaultSpec: {
      template: 'morph_cards',
      duration: 5.7,
      fps: 24,
      transparent: false,
      dark: true,
      accentColor: '#F97316',
      lines: [
        { text: '先抓核心卖点' },
        { text: '再用结构化动画拆解' },
        { text: '一镜到底直接出片' },
      ],
    },
  },
  {
    id: 'macro_3d',
    name: '3D Macro Depth Focus',
    nameZh: '3D 微距景深聚焦',
    badge: '3D · DoF',
    badgeZh: '微距景深 · 逐行对焦',
    description: 'Tilted warm-paper 3D typography plane shifting sharp focus line by line.',
    descriptionZh: '源自 6 种高级动效风格：暖白纸感底 + 倾斜 3D 平面 + 仅当前行清晰、其余虚化推移。',
    fieldKind: 'lines',
    defaultSpec: {
      template: 'macro_3d',
      duration: 4.8,
      fps: 24,
      transparent: false,
      dark: false,
      accentColor: '#18181B',
      lines: [
        { text: '先分清结构层与叙事层' },
        { text: '再把每句台词映射为事件' },
        { text: '只突出当前这一个焦点' },
        { text: '一轮生成即可直接复用' },
      ],
    },
  },
  {
    id: 'google_aura',
    name: 'Google Aura Whip Text',
    nameZh: '谷歌柔光横向甩字',
    badge: 'Clean · Aura',
    badgeZh: '白底柔光 · 0.3s 甩切',
    description: 'Clean white backdrop with drifting soft multi-color aura blobs and 0.3s whip-slide points.',
    descriptionZh: '源自 6 种高级动效风格：纯白底彩色柔光团漂浮 + 高对比大字 0.3s 带拖影横向甩入甩出。',
    fieldKind: 'lines',
    defaultSpec: {
      template: 'google_aura',
      duration: 4.5,
      fps: 24,
      transparent: false,
      dark: false,
      accentColor: '#2563EB',
      lines: [
        { text: '观点鲜明，开场直接定调' },
        { text: '节奏紧贴鼓点 0.3 秒甩切' },
        { text: '纯净留白把注意力还给正文' },
      ],
    },
  },
  {
    id: 'reality_callout',
    name: 'Reality Screenshot Focus',
    nameZh: 'AI 接现实高亮框',
    badge: 'UI · Spotlight',
    badgeZh: '悬浮截图 · 局部高亮',
    description: 'Floating UI card with 70% outer dim and gliding orange spotlight highlight box.',
    descriptionZh: '源自 6 种高级动效风格：悬浮圆角窗 + 其余区域压暗 70% + 橙色高亮框平滑移动切换焦点。',
    fieldKind: 'lines',
    defaultSpec: {
      template: 'reality_callout',
      title: '重点参数高亮说明',
      subtitle: 'Vectrail AI Inspector',
      duration: 4.8,
      fps: 24,
      transparent: false,
      dark: true,
      accentColor: '#FF6B1A',
      lines: [
        { text: '第一步：Whisper 逐词识别精准到毫秒' },
        { text: '第二步：一键裁剪气口与废片停顿' },
        { text: '第三步：自动对齐 -14 LUFS 广播响度' },
      ],
    },
  },
  {
    id: 'data_progress_ring',
    name: 'Beat Progress Ring',
    nameZh: '圆环进度 · 鼓点律动',
    badge: '96-Card · 3-12',
    badgeZh: '数字图表 · 鼓点脉冲',
    description: 'Beat-synced glowing circular progress gauge with rolling KPI counter.',
    descriptionZh: '源自 96 张动效卡（3-12 圆环进度 + 3-01 数字滚动）：数字滚涨 + 圆环进度跟随音乐鼓点脉冲。',
    fieldKind: 'metrics',
    defaultSpec: {
      template: 'data_progress_ring',
      title: '完播率与核心转化',
      subtitle: 'PROGRESS 3-12 · BEAT SYNC',
      beforeLabel: 'BEFORE 50%',
      badge: '+32% 涨的是这块',
      duration: 4.0,
      fps: 24,
      transparent: true,
      dark: true,
      accentColor: '#22D3EE',
      metrics: [{ label: '完播率', value: '82%', accent: '#22D3EE' }],
    },
  },
  {
    id: 'heatmap_grid',
    name: 'Heatmap Matrix Card',
    nameZh: '热力格子 · 趋势卡',
    badge: '96-Card · 3-18',
    badgeZh: '持续累积 · 热力矩阵',
    description: 'Contribution heatmap grid lighting up sequentially on BPM beats.',
    descriptionZh: '源自 96 张动效卡（3-18 热力格子）：按列点亮的打卡热力矩阵，直观呈现长期积累与增长趋势。',
    fieldKind: 'steps',
    defaultSpec: {
      template: 'heatmap_grid',
      title: '一年 365 天高频产出',
      subtitle: 'HEATMAP 3-18 · 节奏点亮',
      badge: '365 / 365',
      duration: 4.0,
      fps: 24,
      transparent: true,
      dark: true,
      accentColor: '#38BDF8',
      steps: [{ label: '这段时间最拼 · 持续稳步交付' }],
    },
  },
  {
    id: 'talk_pack_frame',
    name: 'Premium Talking-Head Pack',
    nameZh: '高级感口播分层包装',
    badge: '9:16 · Overlay',
    badgeZh: '口播包装 · 衬底框体',
    description: 'Topographic waves + gradient portrait frame + editorial serif title + twin tags.',
    descriptionZh: '源自「高级感口播包装系列」：波纹暗底 + 渐变圆角框 + 衬线大标题与双胶囊标签（支持透明叠层）。',
    fieldKind: 'steps',
    defaultSpec: {
      template: 'talk_pack_frame',
      title: '高级感',
      subtitle: 'Premium Talking Head',
      duration: 4.5,
      fps: 24,
      transparent: true,
      dark: true,
      accentColor: '#A78BFA',
      steps: [{ label: '3 episodes / week' }, { label: '口播视觉升级' }],
    },
  },
  {
    id: 'anime_scene',
    name: 'Anime Atmospheric Frame',
    nameZh: '日系动漫柔光推镜',
    badge: '6-Style · Bokeh',
    badgeZh: '暖色光斑 · 5% 缓推',
    description: 'Slow 5% push-in on custom scene image with floating warm bokeh orbs and lower-third title.',
    descriptionZh: '源自 6 种高级动效风格：支持选本地场景图，6 秒缓推 5% + 飘浮暖色柔光斑 + 下三分之一描边白字。',
    fieldKind: 'callout',
    defaultSpec: {
      template: 'anime_scene',
      title: '那一刻，所有努力都有了回响',
      duration: 6.0,
      fps: 24,
      transparent: false,
      dark: true,
      accentColor: '#FDE68A',
    },
  },
  {
    id: 'trend_curve',
    name: 'Rocket Trend Curve',
    nameZh: '趋势折线 · 96卡数据',
    badge: '96-Card · Chart',
    badgeZh: '曲线拉升 · 节拍共振',
    description: 'Animated ascending curve with glowing endpoint dot and beat-reactive peak readout.',
    descriptionZh: '源自 96 张动效卡：霓虹趋势折线逐帧绘制拉升，到位弹出峰值数据卡并随音乐鼓点微脉冲。',
    fieldKind: 'metrics',
    defaultSpec: {
      template: 'trend_curve',
      title: '互动与完播率持续拉升',
      subtitle: 'TREND CURVE · BEAT SYNC',
      duration: 4.0,
      fps: 24,
      transparent: true,
      dark: true,
      accentColor: '#22D3EE',
      metrics: [{ label: '近 30 天新增曝光', value: '5,004' }],
    },
  },
  {
    id: 'bar_compare',
    name: 'Split Bar Compare',
    nameZh: '双色柱状对比卡',
    badge: 'A/B · Animated Bars',
    badgeZh: '双色分屏 · 数字滚动',
    description:
      'Two-tone split screen with growing bar columns, counting-up numbers and a delta badge between them.',
    descriptionZh:
      '复刻小Lin说柱状对比：屏幕左右双色分割，两侧柱状条依次生长、数字滚动计数，中间虚线连接并弹出差值徽章。',
    fieldKind: 'bars',
    defaultSpec: {
      template: 'bar_compare',
      title: '两套方案的实际差距',
      subtitle: '还是不同数据之间的对比',
      highlightTag: 'A/B 对比',
      duration: 4.2,
      fps: 24,
      transparent: false,
      dark: true,
      accentColor: '#FFB020',
      bars: [
        { label: '商业航天', value: 462, unit: '秒', caption: 'Space Travel', color: '#3C4BC7' },
        { label: '免死', value: 378, unit: '秒', caption: 'Daily Free', color: '#1F7A5C' },
      ],
      deltaLabel: '相差 84 秒',
    },
  },
  {
    id: 'headline_underline',
    name: 'Editorial Headline',
    nameZh: '浅底标题卡 · 红线',
    badge: 'Title · Red Rule',
    badgeZh: '浅色纸感 · 红线划入',
    description:
      'Light editorial title card: source tag, heavy two-line headline and a red rule that draws itself in.',
    descriptionZh:
      '复刻小Lin说标题卡：浅灰纸感背景、来源标签、双行粗体大标题，红色下划线自左向右划入，两侧参考卡片倾斜浮起。',
    fieldKind: 'items',
    defaultSpec: {
      template: 'headline_underline',
      title: '跟 Jack 学剪辑  用 Codex 做动画',
      subtitle: '把方法论拆成可以照着做的组件',
      highlightTag: '小Lin说《赛伟达》',
      duration: 3.6,
      fps: 24,
      transparent: false,
      dark: false,
      accentColor: '#E23B2E',
      items: [{ text: '数据' }, { text: '关系' }],
    },
  },
  {
    id: 'launch_3d',
    name: 'Orbital Launch 3D',
    nameZh: '轨道发射三维对比',
    badge: 'Three.js · Planet',
    badgeZh: '真三维 · 地球弧面',
    description:
      'Real 3D rockets of different tiers above a curved Earth horizon, with altitude markers and lit exhausts.',
    descriptionZh:
      '复刻小Lin说太空发射段：真三维地球弧面打底，多枚不同体量的火箭并列升空、尾焰随鼓点跳动，左侧标注 80/100/400 km 高度线。',
    fieldKind: 'tiers',
    defaultSpec: {
      template: 'launch_3d',
      title: '三种方案就能放在一起比',
      subtitle: '从温控舱到 Axiom Space',
      highlightTag: '小Lin说《赛伟达》 00:05–05:40',
      duration: 5.0,
      fps: 24,
      transparent: false,
      dark: true,
      accentColor: '#FF6B35',
      tiers: [
        { label: '基础版', badge: '温控舱', size: 0.6, color: '#E7ECF5' },
        { label: 'Pro 版', badge: '星包能源', size: 0.9, color: '#F3F6FB' },
        { label: 'Pro Max 版', badge: 'Axiom Space', size: 1.25, color: '#FFFFFF' },
      ],
      altitudes: ['80 km', '100 km', '400 km'],
    },
  },
];

/**
 * Parses newline-delimited UI editor text into the structured items expected by a Code Motion preset.
 */
export function applyCodeMotionPresetLines(
  preset: CodeMotionPresetMeta,
  rawText: string,
  base: CodeMotionSpec
): CodeMotionSpec {
  const cleanLines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!cleanLines.length) return base;

  if (preset.fieldKind === 'steps') {
    return { ...base, steps: cleanLines.slice(0, 8).map((label) => ({ label })) };
  }
  if (preset.fieldKind === 'lines') {
    return {
      ...base,
      lines: cleanLines.slice(0, 12).map((text, idx) => ({ text, highlight: idx === 1 || text.startsWith('*') })),
    };
  }
  if (preset.fieldKind === 'metrics') {
    const metrics: BentoMetricSpec[] = cleanLines.slice(0, 6).map((line, i) => {
      const parts = line.split(/[:：|]/).map((s) => s.trim());
      const label = parts[0] || `指标 ${i + 1}`;
      const value = parts[1] || '100%';
      const palette = ['#FF4A1C', '#38BDF8', '#30D158', '#A78BFA', '#FBBF24', '#F472B6'];
      return { label, value, accent: palette[i % palette.length] };
    });
    return { ...base, metrics };
  }
  if (preset.fieldKind === 'items') {
    const angles = [-7, 5, -4, 6, -5, 4, -6, 3];
    return {
      ...base,
      items: cleanLines.slice(0, 10).map((text, i) => ({ text, angle: angles[i % angles.length] })),
    };
  }
  if (preset.fieldKind === 'lyrics') {
    const dur = Math.max(1.5, base.duration ?? 4.2);
    const span = (dur - 0.3) / cleanLines.length;
    const lyrics: CodeMotionLyricLine[] = cleanLines.slice(0, 10).map((text, i) => ({
      start: Number((0.15 + i * span).toFixed(2)),
      end: Number((0.15 + (i + 1) * span - 0.06).toFixed(2)),
      text,
    }));
    return { ...base, lyrics };
  }
  return base;
}

/**
 * Formats a CodeMotionSpec's primary array fields as editable newline-delimited text for the UI.
 */
export function formatCodeMotionPresetLines(preset: CodeMotionPresetMeta, spec: CodeMotionSpec): string {
  if (preset.fieldKind === 'steps') {
    return (spec.steps ?? []).map((s) => s.label).join('\n');
  }
  if (preset.fieldKind === 'lines') {
    return (spec.lines ?? []).map((l) => l.text).join('\n');
  }
  if (preset.fieldKind === 'metrics') {
    return (spec.metrics ?? []).map((m) => `${m.label}: ${m.value}`).join('\n');
  }
  if (preset.fieldKind === 'items') {
    return (spec.items ?? []).map((it) => it.text).join('\n');
  }
  if (preset.fieldKind === 'lyrics') {
    return (spec.lyrics ?? []).map((ly) => ly.text).join('\n');
  }
  return '';
}
