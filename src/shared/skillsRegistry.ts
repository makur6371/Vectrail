export interface VerticalSkillEntry {
  id: string;
  title: string;
  category: 'motion' | 'captions' | 'promo' | 'talking-head';
  summary: string;
  tags: string[];
  content: string;
}

export const BUILTIN_VERTICAL_SKILLS: VerticalSkillEntry[] = [
  {
    id: 'code-motion-ae',
    title: 'Code Motion & AE Effects Playbook',
    category: 'motion',
    summary:
      'Deterministic HTML/Canvas/SVG motion rules, nonlinear spring/bezier recipes, Before/After grade split, callout focus pins, and transparent WebM compositing.',
    tags: ['ae', 'code-motion', 'html_path', 'spring', 'particles', 'transparent'],
    content: `# Vectrail Code Motion & AE Effects Skill

## 1. Golden Rules (Never Violate)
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
];

export function listBuiltinSkills(): Array<Omit<VerticalSkillEntry, 'content'>> {
  return BUILTIN_VERTICAL_SKILLS.map(({ content: _content, ...rest }) => rest);
}

export function findBuiltinSkill(id: string): VerticalSkillEntry | undefined {
  const key = id.trim().toLowerCase();
  return BUILTIN_VERTICAL_SKILLS.find((s) => s.id.toLowerCase() === key);
}
