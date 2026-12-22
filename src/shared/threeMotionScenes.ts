/**
 * Real 3D Code Motion scenes powered by Three.js.
 *
 * The renderer injects a `THREE` global plus `window.__vectrailThree` helpers into every Code Motion
 * window, so these scenes run real WebGL geometry, lighting and materials instead of CSS fakes.
 *
 * Every scene is a pure function of playback time `t` — no wall-clock reads, no `requestAnimationFrame`
 * loops — because Code Motion renders frame-accurately by seeking to an explicit time.
 */


export interface ThreeSceneOptions {
  width: number;
  height: number;
  transparent: boolean;
  accent: string;
  dark: boolean;
  lines: string[];
  tag?: string;
  title?: string;
  subtitle?: string;
  /** Where the caption block sits. Defaults to the bottom. */
  hudPosition?: 'top' | 'bottom';
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function hudMarkup(options: ThreeSceneOptions): string {
  const tag = options.tag ? `<div class="vt3-tag">${esc(options.tag)}</div>` : '';
  const title = options.title ? `<div class="vt3-title">${esc(options.title)}</div>` : '';
  const sub = options.subtitle ? `<div class="vt3-sub">${esc(options.subtitle)}</div>` : '';
  const position = options.hudPosition === 'top' ? 'vt3-hud vt3-hud-top' : 'vt3-hud';
  return `<div class="${position}">${tag}${title}${sub}</div>`;
}

function hudCss(options: ThreeSceneOptions): string {
  const accent = options.accent;
  const k = options.height / 1080;
  return [
    '.vt3-hud { position:absolute; left:0; right:0; bottom:8%; z-index:3; text-align:center; pointer-events:none; }',
    '.vt3-hud-top { bottom:auto; top:6%; }',
    `.vt3-tag { display:inline-block; padding:8px 20px; border-radius:999px; background:rgba(6,10,20,0.72); border:1px solid ${accent}66; color:${accent}; font-size:${Math.max(11, Math.round(15 * k))}px; font-weight:800; letter-spacing:0.2em; font-family:Consolas,monospace; }`,
    `.vt3-title { margin-top:${Math.round(18 * k)}px; font-size:${Math.max(26, Math.round(58 * k))}px; font-weight:900; letter-spacing:-0.02em; color:#F8FAFC; text-shadow:0 10px 40px rgba(0,0,0,0.6); }`,
    `.vt3-sub { margin-top:${Math.round(10 * k)}px; font-size:${Math.max(13, Math.round(21 * k))}px; font-weight:600; color:#94A3B8; }`,
  ].join('\n');
}

function wrap(options: ThreeSceneOptions, body: string, script: string, extraCss: string): string {
  const bg = options.transparent ? 'transparent' : options.dark ? '#05070F' : '#F4F2EE';
  const fg = options.dark ? '#F8FAFC' : '#18181B';
  return [
    '<!doctype html>',
    '<html lang="zh-CN"><head><meta charset="utf-8" />',
    '<style>',
    '* { box-sizing: border-box; margin: 0; padding: 0; }',
    `html, body { width:100%; height:100%; overflow:hidden; background:${bg}; }`,
    `body { color:${fg}; font-family:"Segoe UI","Microsoft YaHei",Inter,sans-serif; }`,
    '#vt3-canvas { position:absolute; inset:0; width:100%; height:100%; display:block; }',
    hudCss(options),
    extraCss,
    '</style></head><body>',
    '<canvas id="vt3-canvas"></canvas>',
    body,
    '<script>',
    script,
    '</script>',
    '</body></html>',
  ].join('\n');
}

/**
 * "Macro 3D" — a real 3D plinth where the focused line stands proud of the wall.
 *
 * The previous CSS version tilted a flat plane and faked the depth. This one builds actual extruded
 * geometry, lights it with a key/fill/rim rig and dollies the camera so the focused row genuinely
 * catches the light while the rest fall into shadow.
 */

const THREE_TEXT_TEXTURE_HELPER_JS = [
  'function vt3MakeTextTexture(T, text, opts) {',
  '  const o = opts || {};',
  '  const scale = o.scale || 1;',
  '  const fontPx = Math.max(28, Math.round((o.fontPx || 56) * scale));',
  '  const pad = Math.round(28 * scale);',
  '  const probe = document.createElement("canvas");',
  '  const pctx = probe.getContext("2d");',
  '  const font = "900 " + fontPx + "px Segoe UI,Microsoft YaHei,Inter,sans-serif";',
  '  pctx.font = font;',
  '  const w = Math.max(120, Math.ceil(pctx.measureText(text || " ").width)) + pad * 2;',
  '  const h = Math.round(fontPx * 1.45);',
  '  const canvas = document.createElement("canvas");',
  '  canvas.width = w; canvas.height = h;',
  '  const ctx = canvas.getContext("2d");',
  '  ctx.clearRect(0, 0, w, h);',
  '  ctx.font = font;',
  '  ctx.textBaseline = "middle";',
  '  ctx.textAlign = "left";',
  '  ctx.fillStyle = o.color || "#F8FAFC";',
  '  ctx.fillText(text || " ", pad, h / 2);',
  '  const tex = new T.CanvasTexture(canvas);',
  '  tex.colorSpace = T.SRGBColorSpace;',
  '  tex.anisotropy = 4;',
  '  tex.needsUpdate = true;',
  '  return { texture: tex, aspect: w / h, width: w, height: h };',
  '}',
].join('\n');

export function buildThreeMacroScene(options: ThreeSceneOptions): string {
  const lines = options.lines.slice(0, 5);
  const body = hudMarkup(options);
  const script = [
    '(function(){',
    '  ' + THREE_TEXT_TEXTURE_HELPER_JS,
    '  const T = window.THREE;',
    '  if (!T) { document.body.innerHTML = "<div style=\\"color:#f87171;padding:40px;font:700 28px monospace\\">Three.js runtime unavailable</div>"; return; }',
    '  const W = window.innerWidth, H = window.innerHeight;',
    '  const stage = window.__vectrailThree.createStage({',
    '    canvas: document.getElementById("vt3-canvas"),',
    `    width: W, height: H, alpha: ${options.transparent ? 'true' : 'false'},`,
    `    background: ${options.transparent ? 'undefined' : JSON.stringify(options.dark ? 0x05070f : 0xf4f2ee)},`,
    `    cameraPosition: [0, 0.4, 9], fov: 42, exposure: ${options.dark ? 1.05 : 0.95}`,
    '  });',
    '  const scene = stage.scene, cam = stage.camera;',
    `  const isDark = ${JSON.stringify(options.dark)};`,
    `  const inkCol = isDark ? 0xf8fafc : 0x18181b;`,
    `  const dimCol = isDark ? 0x475569 : 0x94a3b8;`,
    '  scene.add(new T.HemisphereLight(isDark ? 0x93b4ff : 0xffffff, isDark ? 0x0b1020 : 0xd8d4cc, isDark ? 1.1 : 1.5));',
    '  const key = new T.DirectionalLight(0xffffff, isDark ? 3.0 : 2.4); key.position.set(-3, 6, 7); scene.add(key);',
    `  const rim = new T.PointLight(${JSON.stringify(options.accent)}, isDark ? 90 : 30, 26); rim.position.set(4, -1.5, 4); scene.add(rim);`,
    `  const rows = ${JSON.stringify(lines)};`,
    '  const n = Math.max(1, rows.length);',
    '  const plates = [];',
    '  const rowH = 1.28;',
    '  const plateHFor = (label) => Math.max(0.34, Math.min(0.92, 4.6 / Math.max(1, label.aspect)));',
    '  const plateW = 4.6;',
    '  for (let i = 0; i < n; i++) {',
    '    const label = vt3MakeTextTexture(T, rows[i] || "", { scale: H / 1080, fontPx: 52, color: isDark ? "#F8FAFC" : "#18181B" });',
    '    const group = new T.Group();',
    '    const plate = new T.Mesh(new T.PlaneGeometry(plateW, plateHFor(label)), new T.MeshBasicMaterial({ map: label.texture, transparent: true, side: T.DoubleSide, depthWrite: false }));',
    '    group.add(plate);',
    '    const back = new T.Mesh(new T.PlaneGeometry(plateW, plateHFor(label)), new T.MeshStandardMaterial({ color: isDark ? 0x0f172a : 0xe7e3da, roughness: 0.85, transparent: true, opacity: 0.92 }));',
    '    back.position.z = -0.02;',
    '    group.add(back);',
    '    group.userData.row = i;',
    '    group.userData.base = (n - 1) * 0.5 - i;',
    '    group.userData.plate = plate;',
    '    group.userData.back = back;',
    '    scene.add(group);',
    '    plates.push(group);',
    '  }',
    '  const wall = new T.Mesh(new T.PlaneGeometry(40, 24), new T.MeshStandardMaterial({ color: isDark ? 0x0b1020 : 0xe9e5dc, roughness: 0.9 }));',
    '  wall.position.set(0, 0, -2.4); scene.add(wall);',
    '  const floor = new T.Mesh(new T.PlaneGeometry(40, 24), new T.MeshStandardMaterial({ color: isDark ? 0x080b14 : 0xded9cf, roughness: 0.95 }));',
    '  floor.rotation.x = -Math.PI / 2; floor.position.set(0, -3.4, 0); scene.add(floor);',
    `  const dot = new T.Mesh(new T.SphereGeometry(0.16, 24, 24), new T.MeshBasicMaterial({ color: ${JSON.stringify(options.accent)} }));`,
    '  scene.add(dot);',
    '  window.__vectrailSeek = (t) => {',
    '    const step = 1.5;',
    '    const raw = Math.min(n - 1, t / step);',
    '    const ease = window.__vectrailMotion ? window.__vectrailMotion.easeInOutCubic : (x) => x;',
    '    const focus = Math.floor(raw) + ease(Math.min(1, Math.max(0, (raw - Math.floor(raw) - 0.72) / 0.28)));',
    '    const pulse = window.__vectrailThreeBeat ? window.__vectrailThreeBeat.pulse(t, 0.22) : 0;',
    '    plates.forEach((m) => {',
    '      const i = m.userData.row;',
    '      const base = m.userData.base;',
    '      const dist = Math.abs(i - focus);',
    '      const z = -dist * 0.85 + (dist < 0.45 ? 0.55 : 0) + pulse * 0.06;',
    '      const y = (base + focus) * -rowH;',
    '      const scale = (1 - Math.min(0.35, dist * 0.16)) * (1 + pulse * 0.05);',
    '      m.position.set(0, y, z);',
    '      m.scale.set(scale, scale, 1);',
    '      const op = dist < 0.5 ? 1 : Math.max(0.18, 0.62 - dist * 0.18);',
    '      m.userData.plate.material.opacity = op;',
    '      m.userData.plate.material.color.setScalar(dist < 0.5 ? 1 : 0.42);',
    '      m.userData.back.material.opacity = op * 0.85;',
    '      m.userData.back.material.color.set(dist < 0.5 ? (isDark ? 0x1e293b : 0xf4f2ee) : (isDark ? 0x111827 : 0xe7e3da));',
    '    });',
    '    dot.position.set(0, (0 - focus) * -rowH + 1.6, 1.4 + pulse * 0.3);',
    '    cam.position.set(0, 0.35 + Math.sin(t * 0.5) * 0.12, 9 - Math.min(t, 4) * 0.35);',
    '    cam.lookAt(0, (0 - focus) * -rowH * 0.18, 0);',
    '    stage.render(t);',
    '  };',
    '})();',
  ].join('\n');
  return wrap(options, body, script, '');
}

/**
 * "Cyber hologram" — a real 3D wireframe shell orbiting a faceted core, with a scan plane and
 * floating data motes. Replaces the CSS-only version, which could not fake depth or specular highlights.
 */
export function buildThreeHoloScene(options: ThreeSceneOptions): string {
  const body = hudMarkup(options);
  const script = [
    '(function(){',
    '  ' + THREE_TEXT_TEXTURE_HELPER_JS,
    '  const T = window.THREE;',
    '  if (!T) { document.body.innerHTML = "<div style=\\"color:#f87171;padding:40px;font:700 28px monospace\\">Three.js runtime unavailable</div>"; return; }',
    '  const W = window.innerWidth, H = window.innerHeight;',
    '  const stage = window.__vectrailThree.createStage({',
    '    canvas: document.getElementById("vt3-canvas"),',
    `    width: W, height: H, alpha: ${options.transparent ? 'true' : 'false'},`,
    `    background: ${options.transparent ? 'undefined' : '0x050912'},`,
    '    cameraPosition: [0, 0, 8], fov: 46, exposure: 1.15',
    '  });',
    '  const scene = stage.scene, cam = stage.camera;',
    `  const accent = ${JSON.stringify(options.accent)};`,
    '  scene.add(new T.AmbientLight(0x88aaff, 0.75));',
    '  const key = new T.DirectionalLight(accent, 2.4); key.position.set(4, 5, 6); scene.add(key);',
    '  const rim = new T.PointLight(0x38bdf8, 80, 26); rim.position.set(-5, -2, 3); scene.add(rim);',
    '  const core = new T.Mesh(new T.IcosahedronGeometry(1.5, 2), new T.MeshStandardMaterial({ color: accent, roughness: 0.22, metalness: 0.4, flatShading: true }));',
    '  scene.add(core);',
    '  const shell = new T.Mesh(new T.IcosahedronGeometry(2.2, 1), new T.MeshBasicMaterial({ color: 0x38bdf8, wireframe: true, transparent: true, opacity: 0.42 }));',
    '  scene.add(shell);',
    '  const inner = new T.Mesh(new T.TorusKnotGeometry(1.95, 0.05, 180, 24), new T.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.5 }));',
    '  scene.add(inner);',
    '  const N = 620;',
    '  const pos = new Float32Array(N * 3);',
    '  for (let i = 0; i < N; i++) {',
    '    const r = 2.6 + Math.random() * 4.4;',
    '    const th = Math.random() * Math.PI * 2;',
    '    const ph = Math.acos(2 * Math.random() - 1);',
    '    pos[i*3] = r * Math.sin(ph) * Math.cos(th);',
    '    pos[i*3+1] = r * Math.cos(ph) * 0.7;',
    '    pos[i*3+2] = r * Math.sin(ph) * Math.sin(th);',
    '  }',
    '  const g = new T.BufferGeometry();',
    '  g.setAttribute("position", new T.BufferAttribute(pos, 3));',
    '  const cloud = new T.Points(g, new T.PointsMaterial({ color: 0xbfdbfe, size: 0.055, transparent: true, opacity: 0.75 }));',
    '  scene.add(cloud);',
    '  const scan = new T.Mesh(new T.RingGeometry(0.3, 2.6, 64), new T.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.16, side: T.DoubleSide }));',
    '  scan.rotation.x = -Math.PI / 2; scene.add(scan);',
    '  window.__vectrailSeek = (t) => {',
    '    const beat = window.__vectrailThreeBeat;',
    '    const pulse = beat ? beat.pulse(t, 0.2) : 0;',
    '    const glitch = (t % 2) > 1.9;',
    '    core.rotation.x = t * 0.75; core.rotation.y = t * 1.15;',
    '    core.scale.setScalar(1 + pulse * 0.2);',
    '    shell.rotation.x = -t * 0.45; shell.rotation.z = t * 0.6;',
    '    shell.material.opacity = 0.26 + pulse * 0.45;',
    '    inner.rotation.x = t * 0.3; inner.rotation.y = -t * 0.5;',
    '    cloud.rotation.y = t * 0.09;',
    '    scan.position.y = ((t * 1.6) % 5) - 2.5;',
    '    scan.material.opacity = 0.08 + pulse * 0.22;',
    '    cam.position.z = 8 - Math.min(t, 3) * 0.45 + (glitch ? 0.12 : 0);',
    '    cam.position.x = glitch ? Math.sin(t * 120) * 0.08 : 0;',
    '    cam.lookAt(0, 0, 0);',
    '    stage.render(t);',
    '  };',
    '})();',
  ].join('\n');
  return wrap(options, body, script, '');
}

/**
 * "Depth cards" — layered 3D cards receding into depth with a real perspective camera.
 *
 * Each point becomes a physical card; the focused one pushes forward and catches the key light while
 * the others recede into shadow.
 */
export function buildThreeDepthCardsScene(options: ThreeSceneOptions): string {
  const body = hudMarkup(options);
  const script = [
    '(function(){',
    '  ' + THREE_TEXT_TEXTURE_HELPER_JS,
    '  const T = window.THREE;',
    '  if (!T) { document.body.innerHTML = "<div style=\\"color:#f87171;padding:40px;font:700 28px monospace\\">Three.js runtime unavailable</div>"; return; }',
    '  const W = window.innerWidth, H = window.innerHeight;',
    '  const stage = window.__vectrailThree.createStage({',
    '    canvas: document.getElementById("vt3-canvas"),',
    `    width: W, height: H, alpha: ${options.transparent ? 'true' : 'false'},`,
    `    background: ${options.transparent ? 'undefined' : '0x07090f'},`,
    '    cameraPosition: [0, 0, 9], fov: 40, exposure: 1.1',
    '  });',
    '  const scene = stage.scene, cam = stage.camera;',
    `  const accent = ${JSON.stringify(options.accent)};`,
    '  scene.add(new T.HemisphereLight(0xbfdbfe, 0x111827, 1.0));',
    '  const key = new T.DirectionalLight(0xffffff, 2.6); key.position.set(-2, 5, 7); scene.add(key);',
    `  const rim = new T.PointLight(accent, 70, 24); rim.position.set(4, -1, 3); scene.add(rim);`,
    `  const items = ${JSON.stringify(options.lines.slice(0, 6))};`,
    '  const n = Math.max(1, items.length);',
    '  const cards = [];',
    '  const labelH = 0.72;',
    '  for (let i = 0; i < n; i++) {',
    '    const label = vt3MakeTextTexture(T, items[i] || "", { scale: H / 1080, fontPx: 56, color: "#F8FAFC" });',
    '    const mat = new T.MeshBasicMaterial({ map: label.texture, transparent: true, side: T.DoubleSide, depthWrite: false });',
    '    const card = new T.Mesh(new T.PlaneGeometry(labelH * label.aspect, labelH), mat);',
    `    const edge = new T.Mesh(new T.PlaneGeometry(labelH * label.aspect, 0.035), new T.MeshBasicMaterial({ color: accent }));`,
    '    edge.position.set(0, -labelH * 0.5, 0.01);',
    '    card.add(edge);',
    '    card.userData.row = i;',
    '    scene.add(card);',
    '    cards.push(card);',
    '  }',
    '  window.__vectrailSeek = (t) => {',
    '    const pulse = window.__vectrailThreeBeat ? window.__vectrailThreeBeat.pulse(t, 0.22) : 0;',
    '    cards.forEach((c) => {',
    '      const i = c.userData.row;',
    '      const depth = (i - (n - 1) * 0.5) * 1.15;',
    '      const focus = Math.abs(i - Math.floor(t / 1.4));',
    '      c.position.set(0, depth * 0.32, -depth + (focus < 0.5 ? 1.2 : 0));',
    '      const sc = (focus < 0.5 ? 1.12 : 0.86) * (1 + pulse * 0.03);',
    '      c.scale.set(sc, sc, 1);',
    '      c.rotation.x = -0.16;',
    '      c.material.color.set(focus < 0.5 ? 0x334155 : 0x131c2c);',
    '    });',
    '    cam.position.z = 9 - Math.min(t, 3.5) * 0.4;',
    '    cam.lookAt(0, 0, 0);',
    '    stage.render(t);',
    '  };',
    '})();',
  ].join('\n');
  return wrap(options, body, script, '');
}

/**
 * "Launch" — a real 3D rocket tier comparison above a curved Earth horizon.
 *
 * Modelled on the space-launch breakdown frame: a big sphere forms the planet's curvature at the
 * bottom, three rockets of different sizes stand on it with lit exhausts, and altitude markers
 * run up the left edge. Everything is real geometry under a perspective camera, animated purely
 * as a function of playback time.
 */
export interface ThreeLaunchTier {
  label: string;
  badge?: string;
  size: number;
  color?: string;
}

export interface ThreeLaunchOptions extends ThreeSceneOptions {
  tiers?: ThreeLaunchTier[];
  altitudes?: string[];
}

export function buildThreeLaunchScene(options: ThreeLaunchOptions): string {
  const tiers = (options.tiers ?? []).slice(0, 3);
  const altitudes = (options.altitudes ?? ['80 km', '100 km', '400 km']).slice(0, 4);
  const body = hudMarkup(options);
  const script = [
    '(function(){',
    '  ' + THREE_TEXT_TEXTURE_HELPER_JS,
    '  const T = window.THREE;',
    '  if (!T) { document.body.innerHTML = "<div style=\\"color:#f87171;padding:40px;font:700 28px monospace\\">Three.js runtime unavailable</div>"; return; }',
    '  const W = window.innerWidth, H = window.innerHeight;',
    '  const aspect = W / H;',
    '  const fovRad = 42 * Math.PI / 180;',
    // The composition is authored in world units and framed to the canvas, so the same scene
    // reads correctly in 16:9 and in 9:16.
    '  const targetH = 9.6, targetW = 8.2;',
    '  const camDist = Math.max(targetH / (2 * Math.tan(fovRad / 2)), targetW / (2 * Math.tan(fovRad / 2) * aspect));',
    '  const stage = window.__vectrailThree.createStage({',
    '    canvas: document.getElementById("vt3-canvas"),',
    `    width: W, height: H, alpha: ${options.transparent ? 'true' : 'false'},`,
    `    background: ${options.transparent ? 'undefined' : '0x060d1f'},`,
    '    cameraPosition: [0, 3.4, camDist], fov: 42, exposure: 1.05',
    '  });',
    '  const scene = stage.scene, cam = stage.camera;',
    `  const accent = ${JSON.stringify(options.accent)};`,
    `  const tiers = ${JSON.stringify(tiers)};`,
    `  const altitudes = ${JSON.stringify(altitudes)};`,
    '  scene.add(new T.HemisphereLight(0x9ec5ff, 0x0a1630, 1.1));',
    '  const sun = new T.DirectionalLight(0xffffff, 2.6); sun.position.set(-4, 6, 8); scene.add(sun);',
    `  const rim = new T.PointLight(accent, 90, 30); rim.position.set(5, 1, 4); scene.add(rim);`,
    // Planet: the horizon is the top of a sphere whose radius sets how curved it reads.
    '  const EARTH_R = 6.5;',
    '  const earth = new T.Mesh(new T.SphereGeometry(EARTH_R, 96, 64), new T.MeshStandardMaterial({ color: 0x1c56b8, roughness: 0.85, metalness: 0.05 }));',
    '  earth.position.y = -EARTH_R;',
    '  scene.add(earth);',
    '  const cloud = new T.Mesh(new T.SphereGeometry(EARTH_R * 1.018, 96, 64), new T.MeshBasicMaterial({ color: 0x6fc3ff, transparent: true, opacity: 0.5, side: T.BackSide }));',
    '  cloud.position.y = -EARTH_R;',
    '  scene.add(cloud);',
    // Star field above the horizon.
    '  const SN = 420;',
    '  const spos = new Float32Array(SN * 3);',
    '  for (let i = 0; i < SN; i++) {',
    '    spos[i*3] = (Math.random() - 0.5) * 26;',
    '    spos[i*3+1] = Math.random() * 12 - 1.5;',
    '    spos[i*3+2] = (Math.random() - 0.5) * 18 - 6;',
    '  }',
    '  const sg = new T.BufferGeometry();',
    '  sg.setAttribute("position", new T.BufferAttribute(spos, 3));',
    '  const stars = new T.Points(sg, new T.PointsMaterial({ color: 0xdbeafe, size: 0.07, transparent: true, opacity: 0.85 }));',
    '  scene.add(stars);',
    // Altitude markers up the left edge.
    '  const altMarks = [];',
    '  for (let i = 0; i < altitudes.length; i++) {',
    '    const y = 0.9 + i * 1.7;',
    '    const line = new T.Mesh(new T.PlaneGeometry(2.2, 0.025), new T.MeshBasicMaterial({ color: 0x9ec5ff, transparent: true, opacity: 0.55 }));',
    '    line.position.set(-3.5, y, 1.6);',
    '    scene.add(line);',
    '    const tex = vt3MakeTextTexture(T, altitudes[i], { scale: H / 1080, fontPx: 44, color: "#cfe3ff" });',
    '    const tag = new T.Mesh(new T.PlaneGeometry(0.34 * tex.aspect, 0.34), new T.MeshBasicMaterial({ map: tex.texture, transparent: true, depthWrite: false }));',
    '    tag.position.set(-2.1, y, 1.6);',
    '    scene.add(tag);',
    '    altMarks.push({ line, tag });',
    '  }',
    // Rocket tiers.
    '  const rockets = [];',
    '  for (let i = 0; i < tiers.length; i++) {',
    '    const tier = tiers[i];',
    '    const s = Math.max(0.55, Math.min(1.6, tier.size || 1));',
    '    const group = new T.Group();',
    '    const bodyColor = tier.color || 0xf3f6fb;',
    '    const body = new T.Mesh(new T.CylinderGeometry(0.22 * s, 0.26 * s, 1.5 * s, 28), new T.MeshStandardMaterial({ color: bodyColor, roughness: 0.35, metalness: 0.25 }));',
    '    group.add(body);',
    '    const nose = new T.Mesh(new T.ConeGeometry(0.22 * s, 0.55 * s, 28), new T.MeshStandardMaterial({ color: accent, roughness: 0.3, metalness: 0.3 }));',
    '    nose.position.y = 1.02 * s;',
    '    group.add(nose);',
    '    const band = new T.Mesh(new T.CylinderGeometry(0.235 * s, 0.235 * s, 0.16 * s, 28), new T.MeshStandardMaterial({ color: accent, roughness: 0.4 }));',
    '    band.position.y = 0.36 * s;',
    '    group.add(band);',
    '    for (let f = 0; f < 3; f++) {',
    '      const fin = new T.Mesh(new T.BoxGeometry(0.05 * s, 0.42 * s, 0.3 * s), new T.MeshStandardMaterial({ color: accent, roughness: 0.45 }));',
    '      const ang = (f / 3) * Math.PI * 2;',
    '      fin.position.set(Math.sin(ang) * 0.24 * s, -0.6 * s, Math.cos(ang) * 0.24 * s);',
    '      fin.rotation.y = ang;',
    '      group.add(fin);',
    '    }',
    '    const flame = new T.Mesh(new T.ConeGeometry(0.16 * s, 0.85 * s, 20), new T.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.9 }));',
    '    flame.position.y = -1.15 * s;',
    '    flame.rotation.x = Math.PI;',
    '    group.add(flame);',
    '    const labelTex = vt3MakeTextTexture(T, tier.label || "", { scale: H / 1080, fontPx: 52, color: "#ffffff" });',
    '    const label = new T.Mesh(new T.PlaneGeometry(0.52 * labelTex.aspect, 0.52), new T.MeshBasicMaterial({ map: labelTex.texture, transparent: true, depthWrite: false }));',
    '    label.position.y = 1.85 * s;',
    '    group.add(label);',
    '    if (tier.badge) {',
    '      const badgeTex = vt3MakeTextTexture(T, tier.badge, { scale: H / 1080, fontPx: 40, color: "#ffd76a" });',
    '      const badge = new T.Mesh(new T.PlaneGeometry(0.4 * badgeTex.aspect, 0.4), new T.MeshBasicMaterial({ map: badgeTex.texture, transparent: true, depthWrite: false }));',
    '      badge.position.y = 2.4 * s;',
    '      group.add(badge);',
    '    }',
    '    group.userData = { flame, index: i, baseY: 0 };',
    '    scene.add(group);',
    '    rockets.push(group);',
    '  }',
    // The tiers climb along a diagonal, each one standing on the planet's curve.
    '  const surfaceY = (x) => -EARTH_R + Math.sqrt(Math.max(0.01, EARTH_R * EARTH_R - x * x));',
    '  rockets.forEach((r, i) => {',
    '    const x = (i - (tiers.length - 1) * 0.5) * 2.25;',
    '    const s = Math.max(0.55, Math.min(1.6, (tiers[i] && tiers[i].size) || 1));',
    // The group origin sits at the rocket's mid-body, so it has to be lifted half the body
    // height above the surface for the rocket to stand *on* the planet.
    '    const y = surfaceY(x) + 0.75 * s + 0.05 + i * 0.85;',
    '    r.position.x = x;',
    '    r.position.y = y;',
    '    r.userData.baseY = y;',
    '    r.position.z = -i * 0.55;',
    '  });',
    '  window.__vectrailSeek = (t) => {',
    '    const beat = window.__vectrailThreeBeat ? window.__vectrailThreeBeat.pulse(t, 0.2) : 0;',
    '    rockets.forEach((r, i) => {',
    '      const lift = Math.min(t, 6) * (0.05 + i * 0.03);',
    '      r.position.y = r.userData.baseY + lift + Math.sin(t * 1.4 + i) * 0.02;',
    '      const f = r.userData.flame;',
    '      f.scale.y = 0.8 + beat * 0.35 + Math.sin(t * 22 + i) * 0.06;',
    '      f.material.opacity = 0.72 + beat * 0.2;',
    '    });',
    '    altMarks.forEach((m, i) => {',
    '      const p = Math.min(1, Math.max(0, (t - 0.15 - i * 0.12) / 0.5));',
    '      m.line.material.opacity = 0.55 * p;',
    '      m.tag.material.opacity = p;',
    '    });',
    '    stars.rotation.y = t * 0.02;',
    '    cam.position.y = 3.4 + Math.min(t, 6) * 0.07;',
    '    cam.position.z = camDist - Math.min(t, 6) * 0.22;',
    '    cam.lookAt(0, 2.6 + Math.min(t, 6) * 0.07, 0);',
    '    stage.render(t);',
    '  };',
    '})();',
  ].join('\n');
  return wrap(options, body, script, '');
}
