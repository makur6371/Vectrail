<div align="center">

![Vectrail](docs/banner.png)

# Vectrail (Editroom for Windows Alternative)

**Open-source AI video editor for Windows | Editroom-inspired | MCP, Codex & Claude Code.**
Fast timeline, real-time WebGL grading, FFmpeg export, local transcription, agent automation, and camera import — in one open-source editor.

[![Release](https://img.shields.io/github/v/release/makur6371/Vectrail?color=FF4A1C&label=Release)](https://github.com/makur6371/Vectrail/releases)
[![Platform](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D6)](#download)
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

Vectrail is a free, MIT-licensed, locally running AI-native video editor for Windows 10/11 x64. It is an independent Editroom-inspired Windows alternative, not the official Editroom macOS application. It is also an option for creators looking for an open-source alternative to CapCut / Jianying or a video editing MCP server with a real, editable timeline.

**[Latest release](https://github.com/makur6371/Vectrail/releases/latest): [v1.3.2](https://github.com/makur6371/Vectrail/releases/tag/v1.3.2) (December 30, 2026).** It includes 92 registered editing tools exposed via MCP, 124 editing resource presets in seven categories (66 code motion presets), and a production build verified by 268 tests across 65 test files on Windows. The project edits existing footage, not just generated video; users can review and change the AI's edits manually.

## Why Vectrail

Vectrail is a native Windows video studio (MIT open source) built around **4 core pillars**:

1. **AI Agent Editing (92 Tools)**: Connect **Codex**, **Claude Code**, **Claude Desktop**, or any MCP agent directly to `127.0.0.1:47920/mcp` — inspect frames visually, automate cuts & grading, undo ranges (`batch_undo`), and record 30fps **Action Replay** videos.
2. **Vertical, Production-Ready Auto-Editing**: Whisper speech transcription, filler/retake/silence cleanup, `audit_cuts` safety checks (detect clipped words, audio fades, caption safe zones), multi-cam switching, plus **Jianying/CapCut draft & `.fcpxml` export**.
3. **Code Motion Engine (Remotion-Style Video in Timeline)**: Deterministically render HTML, CSS, SVG, Canvas, and **Three.js** graphics synced to audio BPM into alpha-transparent WebM or MP4 overlays (templates including `bilibili_captions`, `bento_card`, `code_walkthrough`, `lyric_mv`, and `custom_html` up to 360s).
4. **Rich Extension Marketplace**: Expandable plugin ecosystem with **DJI wireless/USB ingest**, **universal social link importer** (Douyin, TikTok, Bilibili, Xiaohongshu, YouTube), **16/32 editing skills**, **highlight clipper**, **cloud dubbing**, iPhone/iPad original import (Beta), and a planned digital-human pipeline.

| Area | What you get |
| --- | --- |
| **Timeline** | Multi-track video/audio, ripple delete, speed ramps, reverse, freeze frames, ducking, linked clips, snapping, markers, and editable shortcuts. |
| **Color & Preview** | Real-time WebGL2 compositing, Mediabunny + WebCodecs multi-slot preview decoding, 11 built-in looks, `.cube` LUT import/bake, and frame-accurate scrubbing. |
| **Media** | Hover-scrub thumbnails, source `I/O` ranges, proxy/remux support for difficult formats, Whisper transcription, and automatic scene tags. |
| **Code Motion** | Offscreen Chromium alpha `.webm` / composited rendering with BPM beat sync (`bilibili_captions`, `bento_card`, `before_after_grade`, `lyric_mv`). |
| **Export** | Hardware H.264/HEVC with software fallback, Lanczos + CAS upscaling, loudness normalization, caption burn-in, and social aspect presets. |
| **AI & Automation** | Magic AI bar, OpenAI-compatible Cloud AI, Codex/Claude connectors, and a local 92-tool MCP server (`http://127.0.0.1:47920/mcp` + stdio bridge). |
| **Action Replay** | Scrolling action log with range batch undo, multi-cursor high-density replay of recorded edits, and 30fps MP4 capture into `Videos/Vectrail/Replays`. |
| **Camera Import** | DJI wireless discovery, live diagnostics, resumable original-file transfer, USB mass-storage ingest, checksum verification, and auto project import. |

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

The Makur AI materials skill supports an external agent that already has the authorized Makur MCP connected. End-to-end generation and a built-in remote adapter are not verified or included in this release. See [v1.3.2 release notes](docs/RELEASE_NOTES_v1.3.2.md).

For version upgrades, see the [Windows upgrade guide](docs/UPGRADE_GUIDE.md).

## Download

Download the latest Windows build from the [Release page](https://github.com/makur6371/Vectrail/releases/latest):

| Asset | Use |
| --- | --- |
| `Vectrail.Setup.*.exe` | Recommended NSIS installer for Windows 10/11. |
| `Vectrail-Windows-Portable-*-x64.exe` | Portable single-file executable. |
| `vectrail-teaser-*.mp4` | Product teaser. |

### Prerequisites

- Windows 10/11 x64.
- FFmpeg and FFprobe available on `PATH`, for example:

```powershell
winget install Gyan.FFmpeg
```

For source builds, install Node.js 20 or newer.

## AI Agent Integration

1. Launch Vectrail and open **Settings**.
2. Optional, for the built-in cloud AI mode: in the Magic popover configure an **OpenAI-compatible Cloud AI** endpoint: `Base URL`, `API Key`, and `Model`.
3. Under **AI Agents & MCP Server**, click **Connect** for **Codex**, **Claude Code**, or **Claude Desktop**.
4. Vectrail registers its local stdio bridge automatically. The HTTP MCP endpoint is `127.0.0.1:47920/mcp`.

Portable builds copy the bridge to `%APPDATA%\Vectrail\Runtime\vectrail-mcp-bridge.js`, so agent configuration remains stable between launches.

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

**Does Editroom have a Windows version?** The original [Editroom](https://github.com/robbietilton/Editroom) is a macOS project. Vectrail is an independently developed, Editroom-inspired Windows alternative with its own features, releases, and project format.

**Can Codex or Claude Code edit my video?** Yes. Vectrail exposes a local Model Context Protocol (MCP) server, so compatible agents can inspect footage, add or trim clips, edit captions, add motion assets, review frames, and export. All supported edits remain in the editor's workspace for manual refinement.

**Can I edit locally without an AI subscription?** Manual timeline editing and FFmpeg rendering are local. AI models are optional; configured cloud AI, cloud dubbing or external agent subscriptions may have their own charges, and connected providers may receive the data needed for requested operations.

**Can I automatically edit talking-head videos and tutorials?** Vectrail includes speech cleanup, Whisper transcription and timed subtitles, reusable caption styles, screen-recording focus effects, picture-in-picture layouts, editable data-animation components, and procedural sound effects. It also supports NLE and Jianying/CapCut draft export; verify target editor compatibility before relying on it.

**Where are the Windows downloads?** Use the official [GitHub release](https://github.com/makur6371/Vectrail/releases/latest). The installer and portable executable are both available. Source code is MIT licensed; third-party dependencies retain their own licenses.

## Attribution & License

Built by [Makur](https://github.com/makur6371).  
Inspired by [robbietilton/Editroom](https://github.com/robbietilton/Editroom) for macOS.

Released under the [MIT License](LICENSE). DJI and Osmo are trademarks of their respective owners; this project is independent and not affiliated with or endorsed by DJI.
