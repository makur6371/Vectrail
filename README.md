<div align="center">

![Vectrail](docs/banner.png)

# Vectrail · AI-native video editing workspace

**An open-source AI-native video editing workspace. Desktop + CLI.**
Start from your creative intent, review actual edits, and keep direct control over your timeline.

[![Release](https://img.shields.io/github/v/release/makur6371/Vectrail?color=FF4A1C&label=Release)](https://github.com/makur6371/Vectrail/releases)

[![License](https://img.shields.io/badge/License-MIT-30D158)](LICENSE)

[Website & Demo](https://makur.top/vectrail/) · [Download](#download) · [Features](#features) · [AI & MCP](#ai-agent-integration) · [Build](#development--testing)

[简体中文 README](README.zh-CN.md) | [English](README.md)

</div>

<p align="center">
  <a href="https://makur.top/vectrail/">
    <img src="docs/vectrail-preview.webp" alt="Vectrail Promo V3 & Real Action Replay Preview" width="840" />
  </a>
  <br />
  <sub><strong>Inline animated preview (auto-plays on GitHub)</strong> · <a href="https://makur.top/vectrail/">Watch full 1080p Promo V3 with audio &amp; interactive web demo ↗</a></sub>
</p>

---

## What is Vectrail?

Vectrail 2.0 is an independent MIT-licensed AI-native video editing workspace, inspired by [Editroom](https://github.com/robbietilton/Editroom), not an official Editroom distribution. It edits real project timelines and footage, rather than only generating video from a prompt.

- **Desktop:** home workspace for creative planning and project management; project workspace for actual edits, reviewable drafts, and opt-in specialist collaboration. Preview and chat sit side by side, with professional timeline editing available on demand.
- **CLI:** an independent headless interface for existing agents, using the same editing engine and a local browser review service. See [CLI distribution](docs/CLI-DISTRIBUTION.md).
- **Long-running creative work:** persist explicit creative goals, task state and receipts across sessions. Pause or resume the same task with an explicit approval; completed work is not automatically repeated. This is bounded user-directed follow-through, not unattended model scheduling or automatic general-purpose memory.
- **Models and plugins:** configure compatible cloud providers (OpenAI Chat Completions, Responses, Anthropic Messages, native Gemini) or connect supported local agents as detected. External services may charge independently; credentials and permissions are not assumed.
- **Data safety:** projects and media remain locally managed. Settings include backup planning, integrity verification, restoration to a new location, explicit profile activation and rollback. Backups exclude API keys; restored history is read-only and extensions require review.

Open the [Release page](https://github.com/makur6371/Vectrail/releases) for published files and current tested platform boundaries. See [v1.3.2 historical release notes](docs/RELEASE_NOTES_v1.3.2.md) for earlier Windows and resource-library milestones. The video above is an earlier product demonstration, not evidence of the complete 2.0 workflow.

## Why Vectrail?

**Describe the work. Review the draft. Decide what to commit.** Traditional timeline control, real-time preview, subtitles, resources and FFmpeg export are still available. MCP remains a supported integration interface rather than a requirement to use Desktop.

## Features

- **Real-time WebGL2 preview** with multi-track compositing, transitions, fades, captions, zoom/pan curves, exposure, contrast, saturation, temperature, tint, and lift-gamma-gain wheels.
- **Professional non-linear timeline** with continuous filmstrip tiling, `V/A` tracks, split (`S`), shuttle (`J`/`K`/`L`), ripple delete (`Shift+Delete`), piecewise speed ramps, reverse playback, track ducking, and undo/redo.
- **Universal media support** through `vectrail-media://` byte-range streaming plus background FFmpeg proxies for `.mkv`, `.mxf`, `.avi`, and incompatible `.mov` profiles.
- **Local Whisper transcription** and automatic scene tags such as `bright`, `night`, `action`, `people`, `vivid`, and `sharp`.
- **Magic AI bar** with `@` mention autocomplete, live execution steps, one-click undo, Cloud AI configuration, and agent session logs.
- **Core 16 / Pro 32 editing skills** and composable workflow templates.
- **Universal video link importer** — paste a share link and get the media: three
  resolver lines (a vendored local DTK signing core for Douyin and TikTok, the
  public BugPk API, and yt-dlp), an inline preview player, one-click quality
  selection, resumable direct downloads, FFprobe verification, and automatic
  library import.
- **DJI import plugin** for BLE/Wi-Fi camera discovery, live connection health, resumable downloads, USB mass-storage ingest, SHA-256 verification, simulated-camera testing, and automatic library import.
- **Extension marketplace** for managing ready and planned integrations, including iPhone import, digital human, voice cloning, and watch folders.
- **FFmpeg export engine** with hardware probing, audio-only WAV, aspect presets, `.cube` LUT baking, and caption burn-in.

### Plugins and extension marketplace

Vectrail includes **6 registered runtime plugins** (including iPhone/iPad original import (Beta)), **1 built-in editing template engine**, and **2 roadmap cards** in the marketplace.

| Runtime plugin | Source |
| --- | --- |
| DJI wireless / USB media import | [DJI plugin](src/main/plugins/dji-wireless-import/) |
| Universal video link import | [Media import](src/main/plugins/media-import/) |
| Long-video highlight clipper | [Highlight clipper](src/main/plugins/highlight-clipper/) |
| AI voiceover and multilingual dubbing | [Voice dubbing](src/main/plugins/voice-dubbing/) |
| AI subject cutout (rembg) | [Subject cutout](src/main/plugins/rembg-matting/) |
| iPhone/iPad original import (Beta) | [USB and LocalSend receiver](docs/IOS_IMPORT_GUIDE.md) |

[Full plugin inventory and architecture](plugins/README.md) · [Plugin developer guide](src/main/plugins/README.md). The top-level plugins folder contains only packaged Python helpers, not every plugin implementation.


### Editing resource library

Open **Editing Resources** beside the media library to browse sound effects, backgrounds, captions, transitions, picture-in-picture layouts, keyframe effects, and motion components. Previewing a resource does not edit the timeline; apply only after choosing the target. Code Motion includes Three.js scenes and editable data-explainer templates. Some cards provide illustrative previews rather than full rendered results. These resources are included in the v1.3.2 release.

**Released in v1.3.2:** 124 presets, including 66 code motion presets, 14 visual themes, and 92 MCP tools. A visual-intent filter helps humans and agents choose assets according to the purpose of each shot. The resource library supports live playback for OpenDesign code motion, with pause, replay, and same-category switching. Agents use `list_editing_resources`, `get_editing_resource`, `apply_editing_resource`, and optional `preview_editing_resource` directly; the human Apply button and MCP use the same native resource executor. [Shared resource catalog and workflow](docs/EDITING_RESOURCE_CATALOG.md).

Earlier v1.3.2 material-generation integration was external and not end-to-end verified. Do not treat it as a built-in 2.0 video-generation service.

For version upgrades, see the [Windows upgrade guide](docs/UPGRADE_GUIDE.md).

## Download

Use the [GitHub Releases](https://github.com/makur6371/Vectrail/releases) page for published assets, exact SHA-256 and the tested architecture/installation matrix. A listed target in build configuration does not imply verified availability. Only use a published file for your actual OS and architecture.

- Desktop builds and an independently packaged CLI tarball are separate distributions.
- Verify SHA-256 before launching, and consult the release-specific signing/notarization and OS restrictions. Do not disable system security.
- The Linux x64 AppImage extraction path has been tested; ordinary FUSE launching and physical GPU behavior are separate checks.
- [Upgrade and data backup guide](docs/UPGRADE_GUIDE.md)

### Prerequisites

FFmpeg and ffprobe (including drawtext for text export) are required. Use the dependency manager to detect a system installation, choose a verified source, or import a local archive. Windows Gyan 9.1 and matching GitHub builds are preferred; legacy China mirror lacks the built-in Whisper filter. Linux system builds with drawtext are preferred, as the Linux static mirror candidate lacks it.

The CLI needs Node.js 22.19+ (Node 24 recommended), npm, FFmpeg/ffprobe and OS runtime libraries. Install from the actual released tarball, not an assumed npm registry package. See [CLI instructions](docs/CLI-DISTRIBUTION.md).

## AI Agent Integration

Use the built-in agent through the Desktop workspace and configure a compatible provider/model in Settings. Supported locally installed agents may be discovered and connected through the Agent settings. Available capabilities depend on the installed runtime, provider and permissions. The built-in model route currently uses text; local inspection/transcription tools and external Agent capabilities are separate from native audio/video input. CLI can operate without the Desktop Pi sidecar; existing agents can also connect through the local MCP interface. Review drafts before commit; use explicit scoped permissions for operations that require external access or writes.

Existing MCP integrations use the local stdio bridge or HTTP endpoint; check the active port at runtime and reconnect older clients after upgrade. Never expose the local service or its tokens publicly.

## Development & Testing

```powershell
npm install
npm run typecheck
npm test
npm start
```

Package Windows binaries:

```powershell
npm run dist:win
```

If GitHub is unavailable and you want to reuse the local Electron runtime:

```powershell
npm run dist:win:offline
```

Outputs land in `release/`:

```text
release/
├── Vectrail Setup <version>.exe
├── Vectrail-Windows-Portable-<version>-x64.exe
└── win-unpacked/Vectrail.exe
```

## Architecture

```text
src/
├── main/       Electron process, media protocol, FFmpeg pipeline, plugins, MCP.
├── renderer/   React UI, WebGL2 compositor, timeline, inspector, and modals.
└── shared/     Cross-process project model, LUT engine, caption layout, templates.
tests/          Unit and integration tests with Vitest.
```

- **Main process**: media protocol handler, FFmpeg analyzer/exporter/proxy pipeline, DJI plugin transport, Cloud AI connector, and MCP HTTP + stdio server.
- **Renderer**: React + Tailwind workspace, WebGL2 color compositor, Web Audio mixer, timeline, library, inspector, and AI panels.
- **Shared**: deterministic project model, `.cube` parsing/baking, caption layout, beat planning, themes, and shortcut definitions.

## Live QA

With Vectrail running and fixtures in `%TEMP%\vectrail-live-test`:

```powershell
npm run qa:live
```

The script imports fixtures, builds a beat-synced cut, applies grading, seeks the playhead, inspects a rendered frame, and saves the project.

## Documentation

- [DJI plugin architecture & compatibility](docs/DJI_PLUGIN_REPORT.md)
- [Universal media link importer architecture](docs/MEDIA_LINK_IMPORT_REPORT.md)
- [Editing skills and templates](docs/VIDEO_EDITING_SKILLS_AND_TEMPLATES.md)
- [Project notes and roadmap](docs/TODO.md)

## FAQ

**Does Editroom have a Windows version?** The original [Editroom](https://github.com/robbietilton/Editroom) is a macOS project. Vectrail is independently developed and Editroom-inspired, with its own features, releases and project format.

**Can Codex or Claude Code edit my video?** Yes. Vectrail exposes a local Model Context Protocol (MCP) server, so compatible agents can inspect footage, add or trim clips, edit captions, add motion assets, review frames, and export. All supported edits remain in the editor's workspace for manual refinement.

**Can I edit locally without an AI subscription?** Manual timeline editing and FFmpeg rendering are local. AI models are optional; configured cloud AI, cloud dubbing or external agent subscriptions may have their own charges, and connected providers may receive the data needed for requested operations.

**Can I automatically edit talking-head videos and tutorials?** Vectrail includes speech cleanup, Whisper transcription and timed subtitles, reusable caption styles, screen-recording focus effects, picture-in-picture layouts, editable data-animation components, and procedural sound effects. It also supports NLE and Jianying/CapCut draft export; verify target editor compatibility before relying on it.

**Where are the downloads?** Use the official [GitHub release](https://github.com/makur6371/Vectrail/releases/latest). The release-specific download table lists verified packages and limitations. Source code is MIT licensed; third-party dependencies retain their own licenses.

## Attribution & License

Built by [Makur](https://github.com/makur6371).  
Inspired by [robbietilton/Editroom](https://github.com/robbietilton/Editroom) for macOS.

Released under the [MIT License](LICENSE). DJI and Osmo are trademarks of their respective owners; this project is independent and not affiliated with or endorsed by DJI.
