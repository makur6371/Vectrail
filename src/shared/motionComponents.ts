/**
 * Motion components modelled on the "小Lin说" style breakdown that Jack replicated with Codex.
 *
 * These are production components, not placeholders: each one renders real geometry, real
 * typography and a deterministic frame-time driven animation, so the exported overlay behaves
 * exactly like the reference footage.
 *
 *   - `bar_compare`       two-tone split screen, animated bar columns, counting-up numbers and a
 *                         delta badge (the "462 秒 vs 378 秒" comparison card)
 *   - `headline_underline` light editorial title card with a red rule that draws itself in
 */

export interface MotionBarSpec {
  label: string;
  value: number;
  display?: string;
  unit?: string;
  color?: string;
  caption?: string;
}

export interface MotionTierSpec {
  label: string;
  badge?: string;
  /** Relative size of the object, 0..1. */
  size: number;
  color?: string;
  note?: string;
}

export interface MotionComponentOptions {
  width: number;
  height: number;
  transparent: boolean;
  dark: boolean;
  accent: string;
  title?: string;
  subtitle?: string;
  tag?: string;
  runtimeJs?: string;
}

function esc(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wrap(
  bodyHtml: string,
  scriptBody: string,
  options: { width: number; height: number; bg: string; css: string; runtimeJs?: string }
): string {
  return [
    '<!doctype html>',
    '<html lang="zh-CN"><head><meta charset="utf-8" /><style>',
    '* { box-sizing: border-box; margin: 0; padding: 0; }',
    `html, body { width:${options.width}px; height:${options.height}px; overflow:hidden; background:${options.bg}; }`,
    'body { font-family:"Microsoft YaHei","PingFang SC","Segoe UI",Inter,sans-serif; -webkit-font-smoothing:antialiased; }',
    options.css,
    '</style></head><body>',
    bodyHtml,
    '<script>',
    options.runtimeJs ? `${options.runtimeJs}\n${scriptBody}` : scriptBody,
    '</script>',
    '</body></html>',
  ].join('\n');
}

const EASE = 'const ease = (p) => { const c = Math.min(1, Math.max(0, p)); return 1 - Math.pow(1 - c, 3); };';

/** Darkens a hex colour so a series colour can be used as a background tint. */
function dimHex(hex: string, factor: number): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return hex;
  const value = Number.parseInt(match[1], 16);
  const red = Math.round(((value >> 16) & 255) * factor);
  const green = Math.round(((value >> 8) & 255) * factor);
  const blue = Math.round((value & 255) * factor);
  return `rgb(${red},${green},${blue})`;
}

/**
 * "Bar compare" — the split-screen comparison card.
 *
 * The screen is cut into two tinted halves. On each side a column of segments grows upwards
 * while its number counts up, and a delta badge in the middle reports the gap between the two.
 */
export function buildBarCompareScene(
  options: MotionComponentOptions,
  bars: MotionBarSpec[],
  deltaLabel?: string
): string {
  const { width, height, transparent, accent } = options;
  const items = bars.length >= 2 ? bars.slice(0, 2) : bars;
  // Vertical frames need their own scale: sizing off the width alone leaves everything tiny in a
  // 9:16 canvas.
  const sf =
    height > width ? Math.min(width / 620, height / 1100) : Math.min(width / 900, height / 620);

  const leftColor = items[0]?.color ?? '#1B2A6B';
  const rightColor = items[1]?.color ?? '#0E4A38';
  // The split screen is the whole point of the component, so the two halves keep their own hue
  // even in dark mode — just heavily darkened so the bars stay readable on top of them.
  const bg = transparent
    ? 'transparent'
    : `linear-gradient(100deg, ${dimHex(leftColor, 0.3)} 0%, ${dimHex(leftColor, 0.3)} 48%, ${dimHex(
        rightColor,
        0.3
      )} 52%, ${dimHex(rightColor, 0.3)} 100%)`;

  const segmentCount = 9;
  const columnHtml = (bar: MotionBarSpec, index: number) => {
    const segments = Array.from({ length: segmentCount }, (_, i) => {
      const c = bar.color ?? (index === 0 ? accent : '#7BE0B8');
      return `<div class="bc-seg" data-col="${index}" data-s="${i}" style="background:${c}"></div>`;
    }).join('');
    const unit = bar.unit ? `<span class="bc-unit">${esc(bar.unit)}</span>` : '';
    return `<div class="bc-col" data-col="${index}">
      <div class="bc-num"><span class="bc-v" data-col="${index}">0</span>${unit}</div>
      <div class="bc-stack">${segments}</div>
      <div class="bc-label">${esc(bar.label)}</div>
      ${bar.caption ? `<div class="bc-caption">${esc(bar.caption)}</div>` : ''}
    </div>`;
  };

  const columns = items.map(columnHtml);
  const delta = deltaLabel
    ? `<div class="bc-mid"><div class="bc-dash"></div><div class="bc-delta" id="bcDelta">${esc(deltaLabel)}</div></div>`
    : '<div class="bc-mid"><div class="bc-dash"></div></div>';
  // The delta badge belongs *between* the two columns.
  const columnsHtml = columns.length >= 2 ? `${columns[0]}${delta}${columns[1]}` : `${columns[0]}${delta}`;

  const tagHtml = options.tag ? `<div class="bc-tag" id="bcTag">${esc(options.tag)}</div>` : '';
  const titleHtml = options.title ? `<div class="bc-title" id="bcTitle">${esc(options.title)}</div>` : '';
  const subHtml = options.subtitle ? `<div class="bc-sub" id="bcSub">${esc(options.subtitle)}</div>` : '';

  const body = `<div class="bc">
    <div class="bc-head">${tagHtml}${titleHtml}${subHtml}</div>
    <div class="bc-cols">${columnsHtml}</div>
  </div>`;

  const fg = '#FFFFFF';
  const muted = 'rgba(255,255,255,0.72)';

  const css = [
    `.bc { width:100%; height:100%; padding:${Math.round(34 * sf)}px ${Math.round(40 * sf)}px; display:flex; flex-direction:column; justify-content:center; gap:${Math.round(26 * sf)}px; color:${fg}; }`,
    '.bc-head { text-align:center; opacity:0; }',
    `.bc-tag { display:inline-block; padding:${Math.round(5 * sf)}px ${Math.round(14 * sf)}px; border-radius:999px; background:rgba(255,255,255,0.14); border:1px solid rgba(255,255,255,0.26); font-size:${Math.max(
      11,
      Math.round(17 * sf)
    )}px; font-weight:700; letter-spacing:0.06em; }`,
    `.bc-title { margin-top:${Math.round(12 * sf)}px; font-size:${Math.max(20, Math.round(40 * sf))}px; font-weight:800; letter-spacing:-0.01em; }`,
    `.bc-sub { margin-top:${Math.round(6 * sf)}px; font-size:${Math.max(12, Math.round(19 * sf))}px; color:${muted}; }`,
    '.bc-cols { display:flex; align-items:flex-end; justify-content:center; gap:0; }',
    `.bc-col { flex:1 1 0; min-width:0; display:flex; flex-direction:column; align-items:center; gap:${Math.round(10 * sf)}px; }`,
    `.bc-num { font-size:${Math.max(30, Math.round(66 * sf))}px; font-weight:900; letter-spacing:-0.03em; line-height:1; display:flex; align-items:baseline; gap:${Math.round(
      4 * sf
    )}px; }`,
    `.bc-unit { font-size:${Math.max(13, Math.round(22 * sf))}px; font-weight:700; opacity:0.8; }`,
    `.bc-stack { width:${Math.round(86 * sf)}px; height:${Math.round(340 * sf)}px; display:flex; flex-direction:column-reverse; justify-content:flex-start; gap:${Math.round(
      3 * sf
    )}px; }`,
    `.bc-seg { flex:1 1 0; border-radius:${Math.round(3 * sf)}px; transform:scaleY(0); transform-origin:bottom; }`,
    `.bc-label { font-size:${Math.max(15, Math.round(26 * sf))}px; font-weight:800; }`,
    `.bc-caption { font-size:${Math.max(10, Math.round(15 * sf))}px; font-weight:600; color:${muted}; letter-spacing:0.04em; }`,
    `.bc-mid { flex:0 0 ${Math.round(150 * sf)}px; align-self:flex-start; display:flex; flex-direction:column; align-items:center; gap:${Math.round(
      10 * sf
    )}px; padding-top:${Math.round(40 * sf)}px; }`,
    `.bc-dash { width:100%; height:2px; background:repeating-linear-gradient(90deg, rgba(255,255,255,0.75) 0 ${Math.round(
      9 * sf
    )}px, transparent ${Math.round(9 * sf)}px ${Math.round(18 * sf)}px); }`,
    `.bc-delta { padding:${Math.round(7 * sf)}px ${Math.round(16 * sf)}px; border-radius:${Math.round(
      8 * sf
    )}px; background:${accent}; color:#0B1020; font-size:${Math.max(12, Math.round(20 * sf))}px; font-weight:800; white-space:nowrap; opacity:0; transform:scale(0.8); }`,
  ].join('\n');

  const values = items.map((b) => b.value);
  const displays = items.map((b) => b.display ?? String(b.value));
  const script = [
    EASE,
    `const values = ${JSON.stringify(values)};`,
    `const displays = ${JSON.stringify(displays)};`,
    'const segs = [...document.querySelectorAll(".bc-seg")];',
    'const valueEls = [...document.querySelectorAll(".bc-v")];',
    'window.__vectrailSeek = (t, frame, fps, total, duration) => {',
    '  const head = document.getElementById("bcTitle") || document.getElementById("bcTag");',
    '  const hp = ease(t / 0.32);',
    '  const headBox = document.querySelector(".bc-head");',
    '  if (headBox) headBox.style.opacity = hp;',
    '  if (head) head.style.transform = "translateY(" + ((1 - hp) * 12).toFixed(2) + "px)";',
    '  const sub = document.getElementById("bcSub");',
    '  if (sub) { const sp = ease((t - 0.12) / 0.32); sub.style.opacity = sp; }',
    '  for (let c = 0; c < 2; c++) {',
    '    const start = 0.22 + c * 0.22;',
    '    const p = ease((t - start) / 0.95);',
    '    const target = values[c] || 0;',
    '    const shown = Math.round(target * p);',
    '    const el = valueEls[c];',
    '    if (el) el.textContent = displays[c].replace(/[0-9]+/, String(shown));',
    '    segs.filter(s => s.dataset.col === String(c)).forEach((seg) => {',
    '      const idx = Number(seg.dataset.s);',
    '      const segStart = start + idx * 0.045;',
    '      const sp = ease((t - segStart) / 0.34);',
    '      seg.style.transform = "scaleY(" + sp.toFixed(3) + ")";',
    '      seg.style.opacity = (0.55 + 0.45 * ((idx + 1) / 9)) * sp;',
    '    });',
    '  }',
    '  const delta = document.getElementById("bcDelta");',
    '  if (delta) { const dp = ease((t - 1.05) / 0.38); delta.style.opacity = dp; delta.style.transform = "scale(" + (0.8 + 0.2 * dp).toFixed(3) + ")"; }',
    '};',
  ].join('\n');

  return wrap(body, script, { width, height, bg, css });
}

/**
 * "Headline underline" — the editorial title card.
 *
 * A light paper background, a small source tag, a heavy two-line headline and a red rule that
 * draws itself underneath, with two tilted reference cards floating in the corners.
 */
export function buildHeadlineUnderlineScene(
  options: MotionComponentOptions,
  cards: Array<{ text: string; index?: string }> = []
): string {
  const { width, height, transparent, dark, accent } = options;
  const sf =
    height > width ? Math.min(width / 640, height / 1150) : Math.min(width / 820, height / 640);
  const title = options.title ?? '把想法变成作品';
  const sub = options.subtitle ?? '';
  const tag = options.tag ?? '';

  // The headline breaks on a full-width space so the card can be typeset over two lines.
  const titleParts = title.split(/\s{2,}|\n/).filter(Boolean);
  const linesHtml = titleParts
    .map((part, i) => `<div class="hu-line" data-line="${i}">${esc(part)}</div>`)
    .join('');

  const cardHtml = cards
    .slice(0, 2)
    .map(
      (c, i) =>
        `<div class="hu-card hu-card-${i === 0 ? 'l' : 'r'}"><span class="hu-idx">${esc(
          c.index ?? `0${i + 1}`
        )}</span><span class="hu-ctext">${esc(c.text)}</span></div>`
    )
    .join('');

  const body = `<div class="hu">
    ${tag ? `<div class="hu-tag" id="huTag">${esc(tag)}</div>` : ''}
    <div class="hu-title" id="huTitle">${linesHtml}</div>
    <div class="hu-rule" id="huRule"></div>
    ${sub ? `<div class="hu-sub" id="huSub">${esc(sub)}</div>` : ''}
    ${cardHtml}
  </div>`;

  const bg = transparent
    ? 'transparent'
    : dark
      ? 'linear-gradient(165deg,#1C2542 0%,#0C1120 100%)'
      : 'linear-gradient(160deg,#F7F8FA 0%,#EDEFF3 100%)';
  const fg = dark ? '#F8FAFC' : '#16205C';
  const muted = dark ? 'rgba(226,232,240,0.66)' : 'rgba(22,32,92,0.56)';

  const css = [
    `.hu { width:100%; height:100%; padding:${Math.round(40 * sf)}px ${Math.round(48 * sf)}px; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:${Math.round(
      16 * sf
    )}px; color:${fg}; position:relative; overflow:hidden; }`,
    `.hu-tag { opacity:0; font-size:${Math.max(11, Math.round(18 * sf))}px; font-weight:700; color:${muted}; letter-spacing:0.04em; }`,
    `.hu-title { text-align:center; }`,
    `.hu-line { font-size:${Math.max(24, Math.round(62 * sf))}px; font-weight:900; letter-spacing:-0.02em; line-height:1.22; opacity:0; transform:translateY(16px); }`,
    `.hu-rule { width:${Math.round(190 * sf)}px; height:${Math.max(3, Math.round(5 * sf))}px; border-radius:999px; background:${accent}; transform:scaleX(0); transform-origin:left center; }`,
    `.hu-sub { font-size:${Math.max(12, Math.round(20 * sf))}px; font-weight:600; color:${muted}; opacity:0; text-align:center; }`,
    `.hu-card { position:absolute; display:flex; align-items:center; gap:${Math.round(
      8 * sf
    )}px; padding:${Math.round(13 * sf)}px ${Math.round(20 * sf)}px; border-radius:${Math.round(
      10 * sf
    )}px; background:rgba(255,255,255,0.9); box-shadow:0 ${Math.round(14 * sf)}px ${Math.round(
 30 * sf
    )}px rgba(20,26,54,0.16); opacity:0; }`,
    `.hu-card-l { left:${Math.round(52 * sf)}px; bottom:${Math.round(330 * sf)}px; transform:rotate(-7deg); }`,
    `.hu-card-r { right:${Math.round(52 * sf)}px; bottom:${Math.round(430 * sf)}px; transform:rotate(6deg); }`,
    `.hu-idx { font-size:${Math.max(12, Math.round(18 * sf))}px; font-weight:800; color:${accent}; }`,
    `.hu-ctext { font-size:${Math.max(14, Math.round(24 * sf))}px; font-weight:700; color:#16205C; }`,
  ].join('\n');

  const script = [
    EASE,
    'const lines = [...document.querySelectorAll(".hu-line")];',
    'const cards = [...document.querySelectorAll(".hu-card")];',
    'window.__vectrailSeek = (t) => {',
    '  const tag = document.getElementById("huTag");',
    '  if (tag) { const p = ease(t / 0.3); tag.style.opacity = p; tag.style.transform = "translateY(" + ((1 - p) * 8).toFixed(2) + "px)"; }',
    '  lines.forEach((el, i) => {',
    '    const p = ease((t - 0.14 - i * 0.12) / 0.42);',
    '    el.style.opacity = p;',
    '    el.style.transform = "translateY(" + ((1 - p) * 16).toFixed(2) + "px)";',
    '  });',
    '  const rule = document.getElementById("huRule");',
    '  if (rule) { const p = ease((t - 0.52) / 0.5); rule.style.transform = "scaleX(" + p.toFixed(3) + ")"; }',
    '  const sub = document.getElementById("huSub");',
    '  if (sub) { const p = ease((t - 0.72) / 0.4); sub.style.opacity = p; }',
    '  cards.forEach((el, i) => {',
    '    const p = ease((t - 0.9 - i * 0.12) / 0.45);',
    '    el.style.opacity = p;',
    '    const base = i === 0 ? -7 : 6;',
    '    el.style.transform = "rotate(" + (base + (1 - p) * 8).toFixed(2) + "deg) scale(" + (0.88 + 0.12 * p).toFixed(3) + ")";',
    '  });',
    '};',
  ].join('\n');

  return wrap(body, script, { width, height, bg, css });
}
