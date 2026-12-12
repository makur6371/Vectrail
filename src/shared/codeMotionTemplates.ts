export type CodeMotionTemplateId =
  | 'flowchart_steps'
  | 'code_walkthrough'
  | 'pill_wall'
  | 'bento_card'
  | 'lyric_mv'
  | 'before_after_grade'
  | 'callout_focus'
  | 'bilibili_captions'
  | 'custom_html';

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
  | 'lyrics';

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
