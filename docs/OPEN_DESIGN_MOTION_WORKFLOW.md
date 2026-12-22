# OpenDesign-inspired deterministic Code Motion workflow

This is a clean-room adaptation of a **timing contract**, not the HyperFrames SDK, GSAP implementation or a general HTML importer. It is intentionally limited to JSON inputs. Do not paste untrusted third-party HTML/JavaScript into Code Motion, lower sandbox restrictions, fetch templates from arbitrary URLs, or treat this module as an HTML sanitizer.

## Primary references / licensing

- [OpenDesign](https://github.com/nexu-io/open-design): Apache-2.0 repository; bundled items may carry different licenses. Catalog images may be copyrighted by original owners.
- [HyperFrames HTML schema](https://github.com/heygen-com/hyperframes/blob/main/docs/reference/html-schema.mdx), [composition contract](https://hyperframes.heygen.com/concepts/compositions), [engine](https://hyperframes.heygen.com/packages/engine), [authoring skill](https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes/SKILL.md): timed clips, composition IDs, paused time-addressable timelines, absolute frame capture. HyperFrames framework is Apache-2.0 (see [upstream repository](https://github.com/heygen-com/hyperframes)). Neither repository's implementation, template HTML, media, logo, thumbnail nor GSAP code is vendored here. This new implementation uses Vectrail's native runtime.
- [Template attribution inventory](https://github.com/nexu-io/html-video/blob/main/ATTRIBUTIONS.md): check each upstream item's license and assets before future copying. A permissive top-level repository license does not authorize every bundled asset.

## Supported subset

The module accepts a composition with ID, dimensions (160–4096 pixels), duration (0.1–360 s), background hex color/transparent, and up to 128 text / rectangle / ellipse / line / arrow / progress / image clips. Each clip declares id, start, duration, trackIndex (a lane label), zIndex (paint order), geometry in stage percentages, content and optional ordered local-time keyframes. Keyframes contain time, x/y translation in percentages of the element, scale, rotation, opacity; optional linear/cubic easing is applied on entry into the target keyframe. The first frame starts at zero. The last frame holds. A clip is visible over [start, start+duration). All dimensions, colors, durations and counts are bounded and unknown fields rejected. Text is assigned by textContent; interpolated data is JSON-escaped against script termination.

The generated full HTML provides data-composition-id, data-start/duration, data-track-index and clip elements; window.__timelines[id].seek(seconds), time([seconds]), pause([seconds]), duration(); window.__hf = { duration, seek }; and window.__vectrailSeek(seconds). All styles are recomputed from absolute seconds, including backwards seeking. No animation loops, network dependencies, imports, callbacks, remote resources or dynamic evaluation. Explicitly authorized static raster data URLs can be embedded as described below. It does **not** load existing HyperFrames HTML, GSAP syntax/plugins, media clips, nested compositions, data-composition-src, playback-speed, CSS keyframes, blocks, shaders or arbitrary asset manifests. Those require dedicated trusted adapters, not relaxation of this contract.

## Integration

```ts
import { buildOpenDesignMotionHtml, sampleOpenDesignMotionSpec } from './openDesignMotionRuntime';
const spec = sampleOpenDesignMotionSpec();
const motion = { template: 'custom_html' as const, html: buildOpenDesignMotionHtml(spec),
  width: spec.width, height: spec.height, duration: spec.duration, fps: 30, transparent: spec.background === 'transparent' };
```

Pass motion through the existing previewCodeMotionFrames / renderCodeMotionVideo entry point (or editor's existing custom_html MCP tool). No new IPC or subprocess is required. It produces a single rendered motion asset; the **composition JSON** must be retained to edit text/keyframe parameters and rerender. It does not create individually editable native timeline tracks. A future resource card should store the JSON, offer parameter controls and call existing preview/apply operations; preview must not mutate timeline.

## Agent-ready authoring flow (portable skill instructions)

1. Choose a target: horizontal / vertical, duration, transparent overlay or background, and a single visual intention. Inspect actual existing presets before inventing an alternative.
2. Storyboard in 3–5 time beats; specify real text, data labels, and visual hierarchy. Define typography, whitespace, limited color tokens, compositional safe zones; use one dominant animation at a time.
3. Build a bounded JSON scene using text and rectangle layers, start/duration, explicit zIndex and independent local timestamps. No arbitrary CSS, scripts, imported markup, CDN assets, model calls or paid third-party footage. Use bounded authorized embedded images for static raster input; native Vectrail overlays/media tracks are still required for video/audio.
4. Validate with validateOpenDesignMotionSpec, then compile buildOpenDesignMotionHtml. Store the JSON and provenance alongside the resource ID and version; do not discard editable parameters.
5. Preview the same scene at 0, 25%, 50%, 75%, and one frame before its end. Inspect text cropping and high contrast (especially vertical), alpha where intended, layer ordering, and intended clip visibility. Compare 50% before and after a backward seek; require identical deterministic state.
6. Render at a small resolution first and inspect actual output pixels/frames. Then export target resolution, 30fps or desired rate. Verify dimensions, duration, expected codec, no unexpected black frames. Present a sample and limitations to user; do not auto-publish, deploy or use paid generation.

## V2 JSON schema and static-raster contract

This is an exact field allowlist enforced by validateOpenDesignMotionSpec (not arbitrary HTML syntax). All fields below without a trailing question mark are required.

| Object | Allowed fields |
| --- | --- |
| Composition | id (identifier), width, height (integer px), duration (seconds), background? (hex or transparent), clips (array) |
| Clip | id, start, duration, trackIndex, zIndex, kind, x, y, width, height, color, background?, radius?, fontSize?, fontWeight?, text?, frames?, progress?, imageDataUrl?, imageFit? |
| Frame | at (local seconds), x, y (relative translations %), scale, rotate (degrees), opacity, ease? (linear/easeOutCubic/easeInOutCubic), progress? (only progress clip) |

Kinds: text (only kind accepting text), rect, ellipse (circle if pixel width equals pixel height), line (horizontal filled strip; rotation keyframe sets angle), arrow (horizontal fixed polygon rotated by frame.rotate), progress (left-anchored fill over background, progress range 0..1, optionally animated using frame.progress, missing frames use clip.progress), image (contains imageDataUrl and optional imageFit contain/cover; actual asset must already be authorized by caller). No raw CSS / HTML fields. Circle/line/arrow geometry is derived from validated bounds and constant CSS shapes; no SVG parsing.

Image inspection allows canonical base64 for image/png, image/jpeg, image/webp only. It checks signature and static container structure, reads intrinsic pixel dimensions, rejects animated PNG/WebP (no animated formats), malformed header/chunks, arbitrary URL/file paths and SVG. Per image ≤2 MiB compressed, each dimension ≤4096, ≤8 Mi pixels; per composition ≤8 images, ≤6 MiB compressed total and ≤24 Mi pixels. Header validation is not full image decoding or proof that the media is authorized. A separate trusted caller should take pre-authorized project-owned assets, read capped bytes and supply the base64; if source policy forbids export, never inline it. Do not feed arbitrary external URL or private files. Render failure due to corrupt payload must surface rather than silently substitute. Chromium's normal raster decode still applies. No user-file read/network access is performed by this runtime.

Use sampleOpenDesignCompositeSpec() for a four-shape timeline demo; optionally pass a verified authorized image data URL to place a background image beneath the shapes. Integration can replace the sample with an edited JSON composition while keeping that JSON as editable source for preview and export.
