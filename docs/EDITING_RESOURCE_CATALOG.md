# Shared editing resource catalogue: human UI and MCP

The shared source is src/shared/editingResourceCatalog.ts. The older renderer/components/resourceCatalog.ts is a compatibility re-export. Resource identifiers are unchanged: 50 existing editing resources and 25 OpenDesign code motion presets, seven categories. The same defaults are exposed by createResourceValues(p). Search uses case-insensitive space-separated AND tokens across bilingual title, tags, ID and use case.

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
