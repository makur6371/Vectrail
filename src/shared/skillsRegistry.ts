import { CODE_VISUAL_DESIGN_SKILL_ID, CODE_VISUAL_DESIGN_SKILL } from './codeVisualDesign';
import { MAKUR_MATERIALS_SKILL_ID, MAKUR_MATERIALS_SKILL } from './makurMaterials';
import { VIDEO_STYLE_LIBRARY_SKILL_ID, VIDEO_STYLE_LIBRARY_SKILL } from './videoStyleLibrary';
import { VIDEO_STYLE_CARDS, renderVideoStyleCardMarkdown } from './videoStyleCards';
import { VIDEO_DIRECTOR_METHODS, formatVideoDirectorMethod } from './videoDirectorMethods';
import { BATCH_DIRECTOR_SKILL_ID, BATCH_DIRECTOR_SKILL } from './batchDirectorWorkflow';

export interface VerticalSkillEntry {
  id: string;
  title: string;
  category: 'motion' | 'captions' | 'promo' | 'talking-head' | 'workflow' | 'video-style' | 'director-method';
  summary: string;
  tags: string[];
  content: string;
}

export const BUILTIN_VERTICAL_SKILLS: VerticalSkillEntry[] = [
  { id: BATCH_DIRECTOR_SKILL_ID, title: '批量剪辑总控与分阶段审片 / Batch Director Workflow', category: 'workflow', summary: 'Coordinate content, assets, sound, rough cut, motion and review in resumable project-specific stages.', tags: ['batch','workflow','director','剪辑总控','批量剪辑','阶段审片','续跑'], content: BATCH_DIRECTOR_SKILL },
  { id: VIDEO_STYLE_LIBRARY_SKILL_ID, title: '视频风格与导演方法知识库 / Video Style Library', category: 'workflow',
    summary: 'Content-led style selection, alternative treatments, shot planning, resource retrieval and accountable editing QA.',
    tags: ['视频风格','导演','分镜','storyboard','editorial','semantic','素材'], content: VIDEO_STYLE_LIBRARY_SKILL },
  { id: CODE_VISUAL_DESIGN_SKILL_ID, title: '代码画面设计与审片规范 / Code Visual Design', category: 'motion', summary: 'Content-first visual reduction, plain copy, quiet UI interaction, stable media layout and real-frame QA.', tags: ['设计','减法','代码画面','UI','动效','视觉验收','motion','layout'], content: CODE_VISUAL_DESIGN_SKILL },
  ...VIDEO_STYLE_CARDS.map((card): VerticalSkillEntry => ({
    id: 'video-style-' + card.id, title: card.titleZh + ' / ' + card.titleEn, category: 'video-style',
    summary: card.summary, tags: [...card.tags], content: renderVideoStyleCardMarkdown(card),
  })),
  ...VIDEO_DIRECTOR_METHODS.map((method): VerticalSkillEntry => ({
    id: 'director-method-' + method.id, title: method.titleZh + ' / ' + method.titleEn, category: 'director-method',
    summary: method.summaryZh, tags: [...method.intents], content: formatVideoDirectorMethod(method),
  })),
  { id: MAKUR_MATERIALS_SKILL_ID, title: 'Makur AI Generated Editing Materials', category: 'motion', summary: 'Use the authorized Makur MCP for image, image edit, GIF derivatives, transparent assets and video, then import locally into Vectrail.', tags: ['makur', 'image', 'video', 'gif', 'alpha', 'first-last-frame', 'MCP'], content: MAKUR_MATERIALS_SKILL },
  {
    id: 'editing-resource-mcp',
    title: 'Direct resource editing via MCP / 剪辑资源直接调用',
    category: 'motion',
    summary: 'Discover and apply the shared editing-resource catalog directly from MCP without operating the human preview UI.',
    tags: ['resource-library','mcp','agent-editing','captions','backgrounds','transitions','motion','资源库','自动剪辑'],
    content: [
      '# Agent-first resource editing / AI 原生剪辑',
      'The desktop resource library is a human browsing and live-preview interface, not an Agent workflow requirement. Use MCP directly; do not automate clicks on resource cards.',
      '1. Discover resources with list_editing_resources({category?, query?, mcp_ready?}), searching in Chinese or English. Use get_editing_resource({resource_id}) to check the exact parameter keys, defaults, prerequisites, supported route and fidelity. Do not infer that a human-visible card is applicable if the returned metadata says it is unsupported.',
      '2. Inspect the actual project/timeline/media and choose IDs, start time or target clip. Use apply_editing_resource({resource_id, parameters?, start?, target_clip_id?, track?}). Supply explicit start time for placement and an explicit target clip for clip-relative effects. Use only parameter keys declared for this resource; imported assets are referenced by project ID.',
      '3. For unfamiliar styles or risky placement, preview_editing_resource({resource_id, parameters?, start?, target_clip_id?, track?, preview_time?}) is optional and read-only; it must not be used as a required UI step. Inspect the returned preview fidelity and result. For known settings, apply directly.',
      '4. Verify the structured response and actual timeline/clip IDs. Inspect real frame output and audio where necessary, audit timing and overlaps, and use undo or adjust parameters if needed. Never claim success when the response reports failure or missing prerequisites.',
      '5. Built-in resources share their implementation with the human library. Do not mistake a demonstration card or low-resolution preview for final export. If no existing resource fits, use the restricted declarative Code Motion or the specialized editing tools and validate the result.',
      'Human preview is for choice and visual comparison; MCP is for intent, precise parameterized editing, and automated result verification. Respect the project boundary and user approval for any paid generation or publishing.',
    ].join('\n'),
  },
  {id:'open-design-code-motion',title:'OpenDesign-inspired deterministic code motion',category:'motion',
   summary:'Create editable resource presets or restricted declarative timeline motion; preview when useful, verify rendered results.',
   tags:['opendesign','hyperframes','code-motion','motion-graphics'],content:[
    '# OpenDesign-inspired motion workflow',
    'Read get_skill({id:"code-visual-design"}) before designing or materially revising a code-generated visual; apply its design and frame-review rules with the selected style.',
    'Use preview_code_motion with open_design_preset for a built-in ID, plus title, subtitle, accent_color, duration, theme_id. For promo, light leak or warm grain presets, optional image_asset_id must reference an already imported project image (local PNG/JPEG/WebP, max 2 MiB). For unfamiliar settings, inspect real keyframes before rendering; for known presets, render_code_motion directly with the same parameter contract and verify the resulting clip. The preset creates a rendered clip with editable generator parameters, on a new video track.',
    'For a custom declarative composition, use open_design_motion: {id,width,height,duration,background?,clips:[{id,start,duration,trackIndex,zIndex,kind:"text"|"rect"|"ellipse"|"line"|"arrow"|"progress"|"image",x,y,width,height,color,background?,radius?,fontSize?,fontWeight?,text?,frames?:[{at,x,y,scale,rotate,opacity,ease?}]}]}. Inspect a preview for custom compositions before rendering. Text, rectangles, ellipses, lines, arrows, progress indicators and validated embedded images are supported, no arbitrary external scripts, network media, or GSAP runtime compatibility.',
    'Design with one focal point, consistent typography and spacing, staged transitions, safe-area margins for portrait and landscape, legible contrast; avoid overwhelming motion, inspect early/middle/late frames and replay reproducibility.',
    'Custom composition output is raster footage, not individually editable native layers. Keep the source JSON if future re-rendering is needed. Use built-in presets when you need persistent editable generator controls.',
   ].join("\n")},
  {
    id: 'real-3d-motion',
    title: 'Real 3D Motion Scenes (Three.js)',
    category: 'motion',
    summary:
      'Builds true WebGL 3D scenes inside Code Motion: injected THREE global, deterministic time-driven stage, canvas text textures, and the 3D preset catalog.',
    tags: ['threejs', 'webgl', '3d', 'holo_3d', 'depth_cards_3d', 'macro_3d'],
    content: [
      '# 真三维动效场景（Three.js）',
      '',
      '## 1. 免费获得的能力',
      '- 每个 Code Motion 窗口都已预加载 `THREE` 全局（r187）与 `window.__vectrailThree`。',
      '- `window.__vectrailThree.createStage({ width, height, dark, background, cameraPosition, fov })` 返回',
      '  `{ THREE, renderer, scene, camera, canvas, add(obj), render(t), dispose() }`。',
      '- `window.__vectrailThreeBeat` 提供 `pulse(t)` / `energy(t)` / `phase(t)` / `bpm`，用于音乐驱动动效。',
      '',
      '## 2. 铁律',
      '- 场景靠 seek 渲染：`window.__vectrailSeek = (t) => { ...; stage.render(t); }`。',
      '  **绝对不要**用 `requestAnimationFrame`、`performance.now()`、`Date.now()` 或 CSS keyframes 驱动动画状态 ——',
      '  时间 t 对应的画面必须永远一致。',
      '- 文字要贴到三维体上必须用 canvas 纹理（`CanvasTexture`），不能用 DOM 覆盖：DOM 文字无法投影到网格。',
      '  在 2D canvas 上绘制字符串，设 `colorSpace = SRGBColorSpace`，再当作贴图使用。',
      '- 真几何 + 真灯光（`DirectionalLight` 主光 + `PointLight` 轮廓光 + `HemisphereLight` 补光）才是高级感的来源；',
      '  CSS `perspective` 仿不出这个质感。',
      '- 除非目标分辨率需要，否则 `renderer.setPixelRatio(1)`。',
      '',
      '## 3. 内置三维模板',
      '- `holo_3d` —— 多面体核心 + 线框壳 + 环面纽结 + 粒子云，随鼓点脉动。',
      '- `depth_cards_3d` —— 卡片递进退后，焦点卡片前推并吃到主光。',
      '- `macro_3d` —— 一排真三维牌，焦点行清晰，其余沉入暗部。',
      '',
      '## 4. 流程',
      '1. `preview_code_motion(template="holo_3d", times=[...])` 检查几何、灯光与文案。',
      '2. 调整 `title` / `subtitle` / `highlightTag` / `lines` 后再预览。',
      '3. `render_code_motion(..., place=true)` 铺到时间线。',
      '4. 自定义场景写 `html_path` 文件直接用 `THREE` —— **不要**用 ES module import：',
      '   场景页面以 `file://` 加载，module import 会被 CORS 拦截。',
    ].join('\n'),
  },
  {
    id: 'code-motion-ae',
    title: 'Code Motion & AE Effects Playbook',
    category: 'motion',
    summary:
      'Deterministic HTML/Canvas/SVG motion rules, nonlinear spring/bezier recipes, Before/After grade split, callout focus pins, and transparent WebM compositing.',
    tags: ['ae', 'code-motion', 'html_path', 'spring', 'particles', 'transparent'],
    content: `# Vectrail Code Motion & AE Effects Skill

## 1. Golden Rules (Never Violate)
- Read get_skill({id:"code-visual-design"}) for the cross-style design and visual QA baseline; distinguish real interactive UI from an illustrative video composition.
- Use built-in primitives first (\`before_after_grade\`, \`callout_focus\`, \`bento_card\`, \`code_walkthrough\`, \`flowchart_steps\`, \`pill_wall\`, \`bilibili_captions\`) via \`render_code_motion\` when they match 80%+ of the need.
- When authoring \`template: "custom_html"\` + \`html_path\`:
  - Drive EVERY frame inside \`window.__vectrailSeek = (t, frame, fps, total, duration) => { ... }\`.
  - NEVER use \`requestAnimationFrame\`, \`setInterval\`, \`setTimeout\`, CSS \`@keyframes\`, or CSS \`transition\`.
  - For \`V2\`/\`V3\`+\` transparent overlays (\`transparent: true\`), explicitly set \`html, body { background: transparent !important; }\`.
  - Pass \`audio_asset_id\` and \`bpm\` into \`render_code_motion\` and read \`window.__vectrailAudio.beatPulse(t)\` and \`energyAt(t)\` so glows, scales, and bars lock onto beats.
  - Always call \`preview_code_motion\` first and inspect the 4-frame contact sheet with vision before placing/exporting.

## 2. Nonlinear Easing Recipes (window.__vectrailMotion)
- \`easeOutExpo(u)\`: snappy Apple-Keynote card arrival.
- \`spring(t - delay, { stiffness: 220, damping: 18 })\`: organic elastic pop for pills, badges, callouts.
- Camera push / micro-impact: damped sine \`Math.exp(-u * 9) * Math.sin(u * 42) * amp\` triggered cleanly on act cuts.

## 3. Safe Framing & Coordinate Alignment
- Keep primary text inside safe box \`x: 8%..92%\`, \`y: 10%..84%\`.
- To point an AE callout or reticle at a speaker/UI element, call \`look_at_media\` or \`get_frame\` first and feed normalized \`target_x\`, \`target_y\` into \`callout_focus\`.
`,
  },
  {
    id: 'bilibili-flower-captions',
    title: 'Bilibili Dynamic Flower Captions',
    category: 'captions',
    summary:
      'Generates high-contrast transparent dynamic word-by-word flower captions with emphasized amber/vermilion punches and safe bottom framing.',
    tags: ['captions', 'bilibili', 'subtitles', 'flower-text', 'karaoke'],
    content: `# Bilibili Dynamic Flower Captions Skill

## Workflow
1. Transcribe clip via \`transcribe_media\` (or inspect \`get_transcript\`).
2. Build phrase cues with concise 6-14 char chunks and pick 1-2 \`emphasis_words\` per phrase (verbs, numbers, key product terms).
3. Render via \`render_code_motion\` with:
   - \`template: "bilibili_captions"\`, \`transparent: true\`, \`track: "V4"\`
   - \`lyrics\`: array of \`{ start, end, text, words? }\` aligned to clip timeline times
   - \`emphasis_words\`: highlighted words rendered with spring scale pop + warm vermilion/amber pill glow
   - Keep bottom margin >= 10% height so UI/lower-thirds stay unobstructed.
`,
  },
  {
    id: 'bilibili-tech-promo',
    title: 'Bilibili Tech Creator Promo & UI Showcase',
    category: 'promo',
    summary:
      'End-to-end pacing blueprint combining real before/after edits, Vectrail Action Replay multi-cursor proof, split code HUD, and -14 LUFS sound design.',
    tags: ['promo', 'tech-creator', 'replay', 'split-screen', 'sound-design'],
    content: `# Bilibili Tech Creator Promo Blueprint

## 5-Beat Story Arc (~35-45s)
1. **Hook (0-4s)**: Show raw unedited/flawed footage or editing bottleneck + sharp question.
2. **Live Swarm Proof (4-15s)**: Trigger \`replay_actions\` with \`record: true\` (or screen-record real edit batch) showing multi-role cursors, scrolling action log, glowing timeline scanline, and aligned parameter pills.
3. **Before / After Transformation (15-24s)**: Place raw vs graded/zoomed clip with \`before_after_grade\` wipe + \`callout_focus\` highlighting real AI cut/grade deltas.
4. **High-Energy B-Roll & Code Climax (24-33s)**: Beat-synced PiP cards + \`bento_card\` metrics + \`bilibili_captions\`.
5. **Crisp Brand Endcap (33-38s)**: Converge on final downbeat cleanly; run \`audit_cuts\` (must report \`issueCount: 0\`) + verify exported frames via \`get_frame\` and \`ffprobe\`.
`,
  },
  {
    id: 'talking-head-polish',
    title: 'Talking-Head AI Cut, Zoom Punch & B-Roll',
    category: 'talking-head',
    summary:
      'Coarse-to-fine speech polish: silence/filler cleanup, face-safe 1.0x->1.22x jump-cut scale alternation, J-cut audio leads, and PiP inserts.',
    tags: ['talking-head', 'silence', 'speech', 'zoom', 'broll', 'j-cut'],
    content: `# Talking-Head Polish Skill

## Exact MCP Sequence
1. \`transcribe_media\` -> \`detect_silence\` / \`clean_speech_cuts\` (remove dead air > 0.35s while keeping 0.04s edge fades).
2. Alternate shot punch scale across consecutive speech cuts (\`1.0\` -> \`1.18\` -> \`1.0\` -> \`1.24\`) via \`set_zoom\` or \`set_transform\` to mask jump cuts naturally.
3. Check \`look_at_media\` before setting \`center_x\`/\`center_y\` so eyes stay near upper-third \`y ~ 0.36\`.
4. Insert B-Roll via \`place_broll\` or \`place_pip\` on \`V2\` whenever speaker names a visual topic, adding a subtle \`0.25s\` \`j_cut\` audio lead.
5. Apply uniform LUT (\`set_grade\`, e.g., \`Teal and orange\` or \`Golden hour\`) across primary shots and normalize loudness toward \`-14 LUFS\`.
`,
  },
  {
    id: 'oral-7-rules-playbook',
    title: '7 Golden Rules of Talking-Head Editing',
    category: 'talking-head',
    summary:
      'Agent playbook implementing the 7 talking-head mnemonics: emphasis zoom-in, negative pull-back, shape masks, foreground cutouts for opinions, keyframe motion + guides, B-roll illustrations, and creative warp.',
    tags: ['talking-head', 'oral-7-rules', 'mask', 'keying', 'warp', 'keyframes', 'guides'],
    content: `# 口播剪辑七句万能口诀 · Agent 实战总纲

## Rule-to-MCP Execution Map
1. **说重点就放大，负面词就缩小 (Emphasis Zoom-In / Negative Pull-Back)**:
   - Ensure transcript exists (\`transcribe_media\`), clean dead air (\`clean_speech_cuts\`).
   - Call \`apply_speech_rhythm(clip_id, emphasis_scale=1.18, negative_scale=0.90, creative_warp=true)\` to auto-generate smooth keyframes around key takeaways and negative warnings.
2. **想突出用蒙版 (Spotlight & Subject Isolation Mask)**:
   - Call \`set_mask(clip_id, shape="circle" | "rect" | "linear", x=0.5, y=0.45, width=0.58, height=0.72, feather=0.06)\` to spotlight a product, face, or half-screen comparison.
   - For a spotlight dim effect, duplicate or keep base dim clip on \`V1\` and masked bright highlight clip on \`V2\`.
3. **观点多用抠像 (Text-Behind-Speaker Foreground Cutout)**:
   - When speaker lists multiple viewpoints, call \`compose_opinion_cutout(speaker_clip_id, points=[...], matte_mode="chroma" | "luma_dark" | "luma_light" | "mask_circle")\` so animated points render on \`V2\` **behind** the keyed speaker on \`V3\`, or combine \`set_chroma_key\` / \`set_luma_key\` manually.
4. **要移动关键帧 + 辅助线 (Keyframe Motion & Composition Guides)**:
   - Enable framing alignment via \`set_viewer_guides(mode="all" | "thirds" | "safeZone")\`.
   - Animate smooth trajectories via \`set_transform(clip_id, keyframes=[{time, scale, x, y, rotation, skewX, skewY, opacity, easing:"smooth"}])\`.
5. **讲事实加插图 (Illustrate Facts & Evidence)**:
   - Whenever speaker cites data, tools, or examples, insert \`place_broll\` on \`V2\` (preserving \`A1\` voice) or render \`bento_card\` / \`flowchart_steps\` via \`render_code_motion\`.
6. **要创意就变形 (Creative Skew, Squash & Stretch)**:
   - Add kinetic energy on hook/punchlines using \`set_transform(clip_id, warp="tiltLeft" | "tiltRight" | "squash" | "stretch")\` or animate \`skewX / skewY / scaleX / scaleY\` inside keyframes.
7. **Visual QA**: Always inspect critical beats with \`get_frame\` and \`audit_cuts\` before export.
`,
  },
  {
    id: 'oral-5-part-packaging',
    title: '5-Part Talking-Head Packaging & Subtitle Styling',
    category: 'talking-head',
    summary:
      'Classifies spoken sentences into 5 packaging modes (person/object, emphasis word, golden quote, event, transition) and applies editorialMix/varietyYellow/layeredSerif captions + talk_pack_frame overlays.',
    tags: ['talking-head', 'subtitles', 'editorialMix', 'varietyYellow', 'layeredSerif', 'packaging'],
    content: `# 口播文案五分法与高审美字幕包装

## Workflow
1. Transcribe spoken footage (\`transcribe_media\`) and run \`plan_talking_head_packaging(clip_id, apply_emphasis=true)\`.
2. Route each classified clause type:
   - **人或物 (person_object)**: overlay product photo, \`callout_focus\`, or \`talk_pack_frame\`.
   - **重点词 (emphasis_word)**: highlight with \`editorialMix\` or \`varietyYellow\` captions + \`data_progress_ring\` / \`bento_card\`.
   - **金句 (golden_quote)**: center punchy statement with \`morph_cards\` or \`macro_3d\`.
   - **事件 (event)**: cutaway with \`place_broll\` or \`reality_callout\`.
   - **过渡句 (transition)**: keep clean breathing room or transition (\`whipPan\`, \`flashWhite\`, \`circleIris\`).
3. Apply \`Coaxial cinema\` look for clean commercial lighting contrast when footage looks flat.
`,
  },
  {
    id: 'vibe-motion-dual-layer',
    title: 'Dual-Layer Vibe Motion & 6 Advanced Styles',
    category: 'motion',
    summary:
      'Separates Structure Layer (components, UI material, physics) from Narrative Layer (visual events per spoken line) and exposes 6 signature styles + data chart motion cards.',
    tags: ['motion', 'cyber_holo', 'morph_cards', 'macro_3d', 'google_aura', 'reality_callout', 'data_progress_ring'],
    content: `# 双层结构 Vibe Motion 与 6 种高级动效风格

## Dual-Layer Method
1. **Structure Layer**: pick visual grammar (\`cyber_holo\`, \`morph_cards\`, \`macro_3d\`, \`google_aura\`, \`reality_callout\`, \`data_progress_ring\`, \`heatmap_grid\`, \`talk_pack_frame\`).
2. **Narrative Layer**: map each spoken clause to concrete physical events (focus line shift, container morph, orange spotlight glide, beat-synced ring fill).
3. Always run \`preview_code_motion\` first to verify typography and contrast before \`render_code_motion\`.
4. For beat-driven motion reels, illuminate ~7 highlight cards per 10 shots with \`flashWhite\` / \`whipPan\` / \`circleIris\` transitions.
`,
  },
  {
    id: 'contact-sheet-beat-spotting',
    title: 'Contact-Sheet Auto Edit & Hit-Point Scoring',
    category: 'motion',
    summary:
      'Uses numbered contact sheets (look_at_media) + music Spotting Sections / Hit Points (detect_beats) to align impact cuts, creative transitions, and BGM ducking.',
    tags: ['contact-sheet', 'beats', 'whipPan', 'flashWhite', 'circleIris', 'spotting'],
    content: `# 关键帧画布驱动剪辑与视转音踩点规划

## Execution Steps
1. Call \`look_at_media(asset_id, frames=8)\` on raw B-roll/camera clips to inspect framing before cutting.
2. Call \`analyze_media(music_asset_id)\` to extract BPM and exact beat timestamps (Hit Points).
3. Cut B-roll and motion cards onto beat timestamps; use \`whipPan\`, \`flashWhite\`, \`circleIris\`, or \`zoomOut\` on major Hit Points.
4. Duck BGM under speech and run \`audit_cuts(auto_fix=true)\` + \`get_frame\` before final export.
`,
  },
  {
    id: 'talking-head-4stage-master',
    title: 'Talking-Head 4-Stage Packaging & Explainer Boards',
    category: 'talking-head',
    summary:
      'Implements the 0->1->2->3 practical workflow: story/cuts & speech cleanup (1), textured explainer boards + white-bordered cutouts/PiPs + rich animated titles (2), finishing FX + procedural SFX cues (3).',
    tags: ['explainer-board', '4stage', 'border', 'vignette', 'sfx', 'typewriter'],
    content: `# 口播干货 0-1-2-3 四步实战精剪流

## Stage 0 & 1: Structure, Rough Cut & Speech Cleanup
1. \`set_sequence\` (e.g. 1080x1920), \`import_media\` + \`place_clip\`, \`transcribe_media\`, \`clean_speech_cuts\` (remove breath gaps), \`set_speed\` where pacing drags, and \`set_captions(preset='editorialMix' | 'varietyYellow')\`.

## Stage 2: Explainer Board, White-Bordered Cutouts & Rich Titles
1. Call \`add_explainer_board(style='xuan_paper' | 'blackboard' | 'grid_dark' | 'linen_warm', start, duration, track='V1')\` to build an authentic textured canvas when explaining points or diagrams.
2. Place speaker or B-roll on V2 and call \`set_mask(shape='circle' | 'rect', border_width=6, border_color='#FFFFFF')\` or \`set_transform(corner_radius=0.14, border_width=6, border_color='#FFFFFF')\` for crisp sticker/PiP borders + keyframe ease motion.
   - If the speaker/subject has a busy non-green-screen background, prefer \`rembg_cutout(clip_id, model='u2net_human_seg', border_width=6, backdrop_style='xuan_paper', behind_text='...')\` for true irregular silhouette cutout + sticker outline.
3. Add styled titles with \`add_title(entrance='slideLeft' | 'slideRight' | 'flipX' | 'typewriter' | 'glitch')\` and \`stroke_width\` / \`bg_color\`.

## Stage 3: Visual FX & Procedural Sound Design
1. Call \`set_clip_effects(clip_id, vignette=0.45, grain=0.25, blur=0.2, scanlines=0)\` on backdrops or full segments to unify texture and focus.
2. Place cues on A2 with \`add_sfx(kind='whoosh' | 'flashback' | 'ding' | 'pop' | 'click' | 'typing' | 'impact' | 'radio', start)\` synced to transitions and title entrances.
3. Always inspect with \`get_frame\` and \`audit_cuts\` before exporting.
`,
  },
  {
    id: 'ai-matting-sticker-cutout',
    title: 'Zero-Green-Screen AI Portrait Matting (rembg)',
    category: 'talking-head',
    summary:
      'Uses danielgatis/rembg (u2net_human_seg / birefnet-portrait / bria-rmbg) to remove busy backgrounds without a green screen, add irregular white sticker contours, and place headlines behind the speaker.',
    tags: ['rembg', 'matting', 'cutout', 'sticker-border', 'text-behind-speaker'],
    content: `# 无绿幕 AI 智能人像抠像与白边贴纸 (rembg)

## When to Use
- Normal indoor/outdoor talking-head footage without a green/black screen -> use \`rembg_cutout\` instead of \`set_chroma_key\` / \`set_luma_key\`.
- Product photos or B-roll stickers -> run \`rembg_cutout(asset_id, model='bria-rmbg' | 'isnet-general-use', border_width=6)\`.

## Standard Composition
1. Call \`rembg_status\` to verify local runtime readiness.
2. Call \`rembg_cutout(clip_id, model='u2net_human_seg', border_width=6, border_color='#FFFFFF', backdrop_style='xuan_paper', behind_text='核心观点')\` to keep original A1 voice intact while layering V1 explainer board, V2 behind-text, and V3 transparent cutout speaker.
3. Inspect with \`get_frame\` before exporting.
`,
  },
  {
    id: 'agent-fast-batch-playbook',
    title: 'High-Speed Batch Editing & UI Synchronization',
    category: 'promo',
    summary:
      'Best practices to execute full multi-track edits in 1-3 MCP round-trips via run_mcp_batch, apply_template, inspect_timeline_strip, and ui_action.',
    tags: ['speed', 'batch', 'templates', 'ui_action', 'strip', 'qa'],
    content: `# 高速高质 Agent 剪辑工作流

## 1. Read Once
- Call \`get_ui_state\` (returns sequence, playhead, selected clips, UI state, AND timeline_clips summary) + \`list_media\` once.

## 2. Replicate Full Styles Deterministically
- Call \`list_templates\` / \`get_template(id)\` to inspect exact multi-track recipes & missing media slots.
- Call \`apply_template(template_id)\` to materialize multi-track layouts, procedural explainer boards, captions, SFX on A2, and QA in one fast step.

## 3. Combine Custom Multi-Step Sequences in 1 Round-Trip
- Use \`run_mcp_batch({ steps: [...] })\` up to 32 steps instead of 10-20 serial MCP calls.
- Chain outputs via \`"$prev.clip_id"\` or \`"$steps.0.id"\` inside step arguments.

## 4. Visual QA & UI Sync
- Call \`inspect_timeline_strip\` (up to 8 composite timestamps + waveform/words in 1 image) or \`get_frame\`, and \`audit_cuts(auto_fix=true)\`.
- Use \`ui_action(action="select_and_focus", clip_id=...)\` or \`Ctrl+Shift+P\` Command Palette when coordinating GUI demos.
`,
  },
];

export function listBuiltinSkills(): Array<Omit<VerticalSkillEntry, 'content'>> {
  return BUILTIN_VERTICAL_SKILLS.map(({ content: _content, ...rest }) => rest);
}

export function findBuiltinSkill(id: string): VerticalSkillEntry | undefined {
  const key = id.trim().toLowerCase();
  return BUILTIN_VERTICAL_SKILLS.find((s) => s.id.toLowerCase() === key);
}
