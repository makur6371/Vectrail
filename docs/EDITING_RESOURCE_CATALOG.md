# Shared editing resource catalogue: human UI and MCP

The shared source is src/shared/editingResourceCatalog.ts. The older renderer/components/resourceCatalog.ts is a compatibility re-export. Existing resource identifiers remain stable: 58 native editing resources (including proof board and seven editable talking-head layouts) and 66 code-motion presets (including six alpha opening overlays and four paired caption effects), 124 total across seven categories. Visual intent is an independent cross-category filter (opinion, evidence, causality, roles, humor, comparison, process); human and MCP queries share the same mappings. See [editorial reference workflow](REFERENCE_GUANGJUN_VIBE_MOTION.md). The same defaults are exposed by createResourceValues(p). Search uses case-insensitive space-separated AND tokens across bilingual title, tags, ID and use case.

## Agent workflow

1. Call list_editing_resources / get_editing_resource to inspect the resource identifier, supported parameters, preview fidelity, requires and actual route. Never click or simulate the GUI.
2. Inspect the real project and timeline with MCP before applying. If a resource requires clip or asset IDs, pass real IDs from current project. No invented media, disk paths, or guessed selected clip. For transition ensure preceding visual clip is on same unlocked track and adjacent; for entrance keyframes ensure target is an unlocked video/image without existing keyframes.
3. For known resources with a valid parameter schema, apply directly; preview is optional, never a mandatory artificial step. Preview is read-only. Actual rendered or synthesized preview is separate from illustrative UI preview. Do not redescribe an illustration as actual FFmpeg output. Ask for confirmation if the result requires user review; no auto publishing.
4. Call apply_editing_resource with resource_id and parameters (camel-case keys as specified by get). Explicit start is required for new timeline material; target_clip_id for clip effects; style does not require start. For replacement omit start or match the existing saved clip. Track assertion must match the fixed native placement policy, not your arbitrary guess. Human UI applies through its new IPC bridge to the same native executor as MCP. An apply can mutate the project only via native engine route. The host clamps duration / size to legal engine/frame/asset boundaries. Explicit unsupported parameters and unavailable sources cannot be silently promised.
5. Always inspect the returned ok, project_changed, affected_clips, track/position and error; re-read the real project snapshot. When actual appearance/timing or visual QA matters, inspect a real rendered frame (or multiple frames / actual export for motion), not just metadata. Preview must not mutate project. Apply should be undoable. Re-render of saved OpenDesign generator parameters replaces only an eligible clip; it is not arbitrary HTML import, and does not make every shape a separately editable timeline item.

## Shared metadata

- previewFidelity: rendered (native frames or real OpenDesign sampled render), audio (synthesized audio), illustrative (effects demonstrated but not full production render).
- route: app engine/module path discriminator, not executable shell or UI selector.
- mcpTool: actual native shared resource entry point. mcpReady refers to presence of that matching native capability, not permission to modify or install.
- applyMode: asset / project-style / clip-effect / timeline-content.
- parameters: per-resource allowed field, type, required/optional, default, bounds and meaning. Some engine-dependent boundaries further constrain requests (clip duration, source length, supported image format, track locks).
- Legacy field note: jack_flow secondAssetId is a text third item label, while comparison secondAssetId really is a project asset reference. Do not interchange these.
- Caption presets configure style; ordinary presets can be saved before generating captions. Keyword outlines alone require existing enabled word-timed captions plus keywords. Preview of actual captions requires visible captions at the sampled time.
- Data values default to 36/62 (data_explainer) and 64/88 (jack_split_bars) in demo UI; these are sample values only. For actual reporting supply verified facts; never label example defaults as real data.
- Pika unit defaults to camera (the alternate is lighting). Comparison omitted media produces illustrative placeholders. Theme selection without explicit primary should use the selected palette accent; a same-preset replaceClipId retains the old time start.
- OpenDesign image assets accepted by only explicit presets and must be a valid local PNG/JPEG/WebP ≤ 2 MiB. Other presets do not advertise arbitrary asset input.

## Video style & director decision library

For creative edits use [Video Style Library](VIDEO_STYLE_LIBRARY.md) before selecting resources. The optional style_id and director_method_id on list_editing_resources rank conditional candidates alongside the existing intent filter; they never bypass category/query/readiness, mutate timelines, or approve paid generation.

## 2026-12-25: original reference-inspired scenes

13 new registered resources share the same editable title, subtitle, accent, theme, duration, preview, application and saved-clip re-render contract. The previous 85 remain intact. Vibe Motion reference audit: [63-shot crosswalk](VIBE_MOTION_SHOT_CROSSWALK.md) (22 existing foundations, 18 composite approximations, 3 newly covered, 12 newly approximated, 8 explicit gaps; these are coverage judgments, not imported template counts). The 13 net additions are:

- Vibe Motion: AI prompt composer, curved yellow-keyword scan, chapter ruler, spotlight focus, depth cascade steps, relation topology, parallel time comparison, semantic reorder, document excerpt + interpretation.
- MotionGit/阿杜: [spatial data city, decision balance, card assembly and semantic portal](ADU_ORIGINAL_MOTION_PRESETS.md).

The two user-selected visual examples now have real IDs: `od_vibe_prompt_composer` for the "给 GPT 一个任务" beat (explicitly illustrative), and `od_vibe_fisheye_keywords` for the question/keyword emphasis beat. The agent can find these by visual intent or specific text search; they are not proof of actual model calls. Every new scene is originally implemented, no upstream media, proprietary assets, or external music. Diagrams and measurements use supplied, verified values where applicable. Empty/invalid numeric inputs are visibly examples. Saved generator parameters are editable; the rendered clip is a rasterized video, not independently editable shape tracks.

## Before/after proof board

Added proof_board (see [reference analysis](REFERENCE_REFRACTED_NEGATIVE_FORM.md)). Shared title, duration, paper color and three optional project visual asset IDs. Native editable media, text and solid clips; no external media, cloned audio or fabricated timeline. Media starts at source zero, requires aligned sources, missing panes labeled, short video tails marked. UI previews the composition with muted media; MCP preview uses actual timeline rendering.

- Reference-derived original effects: [Laowang AI edit](REFERENCE_LAOWANG_AI_EDITING.md). The review grid accepts an optional user-provided 4×3 contact sheet; subtitle contains rejected indices, not a claim of automatic analysis. The halftone chapter card is for meaningful chapter boundaries.

## 2026-12-28: kinetic caption overlays

Four transparent original accent-caption overlays were added, discoverable with the keyword 字幕 (under code motion / graphic, not the global project subtitle style). See [reference and selection rules](REFERENCE_JIANRU_CAPTION_PRESETS.md).
