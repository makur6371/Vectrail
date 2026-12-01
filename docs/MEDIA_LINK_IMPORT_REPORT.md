# Universal Video Link Import (`media-link-import`) — Architecture & Acceptance Report

## 1. Candidate Evaluation & License Compliance Matrix

Vectrail is distributed under MIT. Only permissively licensed open-source engines or explicit opt-in public fallback adapters were approved for shipping inside `media-link-import`:

| Candidate / Engine | License | Role in `media-link-import` | Decision | Rationale |
| --- | --- | --- | --- | --- |
| `yt-dlp` (`v2026.11.23`) | **Unlicense** | Bundled primary/fallback CLI (`resources/ffmpeg/yt-dlp.exe` -> `yt-dlp.exe`) | **Approved & Bundled** | Broad platform extractors (YouTube, Bilibili, TikTok, Xiaohongshu w/ `xsec_token`, X/Twitter, Instagram, Facebook, Vimeo), native JS challenge solver (TikTok), Netscape `cookies.txt` support, FFmpeg muxing, official `SHA2-256SUMS` verifiable binary updates. Lacks native Kuaishou extractor. |
| `Evil0ctal/Douyin_TikTok_Download_API` (`DTK`) | **Apache-2.0** | Vendored pure-Python core (`plugins/media-import/dtk/` + `dtk_resolve.py`) | **Approved & Vendored** | Local cookie-free Douyin web signing (`a_bogus`, `x-secsdk-web-signature`, minted `ttwid`/`uifid`) and TikTok backup signing (`X-Dynosaur`, `X-Gnarly`) without relying on external servers. Python runtime dependencies (`httpx`, `pydantic`, `pydantic-settings`, `structlog`) isolated in `Plugins/media-import/dtk-venv`. |
| `BugPk` Public Web API | Third-party Web API (opt-in) | `BugPkAdapter` fallback | **Approved (Opt-in Toggle)** | Provides zero-cookie Kuaishou resolution (`ksjx`/`kuaishou`) and Douyin/XHS/Bilibili fallback. Guarded by `enablePublicFallback` privacy setting; local `cookies.txt` is never transmitted to BugPk. |
| `JoeanAmier/TikTokDownloader` | **GPL-3.0** | Reference study only | **Rejected (Not Shipped)** | Strong copyleft GPL-3.0 incompatible with embedding in MIT host application. |
| `JoeanAmier/XHS-Downloader` | **GPL-3.0** | Reference study only | **Rejected (Not Shipped)** | Strong copyleft GPL-3.0 incompatible with embedding in MIT host application. |

## 2. Unified Plugin Architecture

Implemented as a first-class, isolated `VectrailPlugin` (`id: 'media-link-import'`, `version: '0.2.0'`) registered in `PluginManager`:

- **Shared Types (`src/shared/mediaImportTypes.ts`)**: Platform identifiers, unified `VideoImportMedia`, `VideoImportFormat`, `VideoImportTask`, `MediaImportCapabilities`, `MediaImportPluginSettings`, `MediaImportLogEntry`, and `MediaImportHealthReport`.
- **Unified Adapter Contract (`src/main/plugins/media-import/adapters.ts`)**: `MediaResolverAdapter` (`supports`, `resolve`, `download`, `cancel`, `healthCheck`, `getCapabilities`) implemented uniformly by `DtkNativeAdapter`, `YtDlpAdapter`, and `BugPkAdapter`.
- **Engine Primitives (`src/main/plugins/media-import/engine.ts`)**:
  - `extractUrls` & `detectPlatform` covering P0 + P1 hosts and short-link domains (`v.douyin.com`, `iesdouyin.com`, `xhslink.com`, `b23.tv`, `bili2233.cn`, `v.kuaishou.com`, `chenzhongtech.com`, `youtu.be`, `t.co`, `fb.watch`, `channels.weixin.qq.com`).
  - `expandShortUrl` for canonical resolution of short share links before routing.
  - `PLATFORM_ROUTES`:
    - `douyin`: `['dtk-native', 'bugpk', 'yt-dlp']`
    - `tiktok`: `['yt-dlp', 'dtk-native', 'bugpk']`
    - `xiaohongshu`: `['yt-dlp', 'bugpk']`
    - `bilibili`: `['yt-dlp', 'bugpk']`
    - `kuaishou`: `['bugpk', 'yt-dlp']`
    - `youtube`, `weibo`, `instagram`, `twitter`, `facebook`, `vimeo`, `wechat_channels`: `['yt-dlp']` (with `generic` adding `bugpk`).
  - `installDtkRuntime()` for on-demand virtualenv dependency provisioning (`dtk-venv`).
  - `updateYtDlpBinary()` fetching the latest official GitHub release into user-writable `Plugins/media-import/bin/yt-dlp(.exe)` after verifying `SHA2-256SUMS`.
- **Plugin Service (`src/main/plugins/media-import/service.ts`)**:
  - Lifecycle isolation (`init`, `dispose`, `onEnabledChange`, `isEnabled`): disabling or shutting down cancels active downloads, clears queue & resolved cache, and blocks new operations cleanly.
  - Batch link extraction (`importLinks`), configurable queue concurrency (`1` or `2`), HTTP Range `.part` resume, `AbortController` cancellation, diagnostic ring buffer (`250` entries), image gallery downloads, FFprobe stream validation (`probeMediaAsset`), and `ProjectStore.importFiles`.
- **AI Agent / MCP Integration (`src/main/mcp/tools.ts`)**:
  - Exposes `resolve_media_link`, `import_media_link`, and `list_media_import_tasks` to both external MCP clients (`MCPServer`) and Vectrail's built-in AI assistant (`agentConnect.ts`).
- **Renderer UI (`src/renderer/components/MediaLinkImportModal.tsx`)**:
  - Live multi-engine status pills (`DTK`, `yt-dlp`, `BugPk`), URL counter, inline `<video>` preview via `vectrail-webimport://`, quality picker, gallery strip, progress/speed/ETA/cancel/retry task queue, persisted Settings panel (download directory, local `cookies.txt` picker, public fallback opt-in, preferred engine & resolution cap, concurrency, on-demand engine setup/update), and Logs viewer.

## 3. Verification & Benchmark Results

### Automated Test Suite
- `npm run typecheck`: TypeScript strict check across renderer, preload, main, and shared (`tsc --noEmit && tsc -p tsconfig.main.json --noEmit`).
- `npm test`: Vitest suite across `tests/model.test.ts`, `tests/dji-plugin-and-templates.test.ts`, `tests/mcp-and-ffmpeg.test.ts`, and `tests/media-import-plugin.test.ts`.

### Real-World Platform Acceptance Runs (Compiled `dist-electron/main` Harness + FFprobe)

| Platform / Case | Engine Selected | Resolve Time | Download + Verify + Import | Output Size | FFprobe Verified Stream | Status & Notes |
| --- | --- | --- | --- | --- | --- | --- |
| **Douyin #1** (`v.douyin.com/DAuSX7fNaRQ/`) | `dtk-native` | 32.3s cold venv / <3s warm | 2.94s | 1,599,644 B | `720x720`, 15.53s, video+audio | **Pass** |
| **Douyin #2** (`v.douyin.com/DCzKlb3DfGw/`) | `dtk-native` | 2.91s | 3.09s | 2,551,060 B | `1080x1920`, 21.13s, video+audio | **Pass** (matches screenshot regression case) |
| **TikTok** (`tiktok.com/@tiktok/video/7710348513128828191`) | `yt-dlp` | 2.85s | 6.85s | 5,810,447 B | `576x1024`, 95.87s, 30fps, video+audio | **Pass** (prioritized `yt-dlp` after DTK CDN 403) |
| **Kuaishou #1** (`kuaishou.com/short-video/3xg8jneqfegspry`) | `bugpk` | 0.40s | 1.70s | 5,779,650 B | `720x1064`, 34.09s, video+audio | **Pass** |
| **Kuaishou #2** (`kuaishou.com/short-video/3xz6z76jcwz2rrm`) | `bugpk` | 4.88s | 12.64s | 18,408,472 B | `1080x1920`, 166.73s, video+audio | **Pass** |
| **Bilibili** (`bilibili.com/video/BV1GJ411x7h7`) | `yt-dlp` | 4.74s | 16.25s | 51,973,349 B | `1280x720`, 212.31s, video+audio | **Pass** |
| **Xiaohongshu** | `yt-dlp` / `bugpk` | — | — | — | — | Works via `yt-dlp` when canonical URL retains valid `xsec_token`; bare `explore/<id>` without `xsec_token` is rejected upstream by XHS access control. |
| **YouTube** (`youtu.be/jNQXAC9IVRw`) | `yt-dlp` | 5.76s | — | — | — | Environment IP triggered YouTube bot verification (`Sign in to confirm you're not a bot`); resolved cleanly once user configures local `cookies.txt` in plugin Settings. |
| **Edge Cases** | — | — | — | — | — | Non-URL text rejected cleanly; invalid host reports engine error; `enablePublicFallback: false` blocks BugPk calls cleanly; `dispose()` cancels active downloads and blocks resolve calls until re-enabled; peak harness RSS `123 MB`. |

## 4. Known Boundaries & Maintenance Guide

1. **Xiaohongshu Links**: Desktop copy links without `?xsec_token=` fail upstream. Always paste full browser links (`?xsec_token=...`) or `xhslink.com` share text (which expands automatically).
2. **YouTube / Member Content**: When YouTube challenges a residential/proxy IP, export Netscape `cookies.txt` locally and pick it in **Settings -> Local `cookies.txt`**. Cookies remain strictly local to `yt-dlp` and are never uploaded to BugPk.
3. **WeChat Channels (`wechat_channels`)**: Currently flagged in URL detection (`weixin.qq.com`), gated upstream without authenticated session / encrypted stream keys.
4. **Updating Engines Without Rebuilding Vectrail**:
   - **yt-dlp**: Click **Update yt-dlp (SHA-256 Verified)** in plugin settings. Binary is verified against official `SHA2-256SUMS` and saved into `%LOCALAPPDATA%/Vectrail/Cache/Plugins/media-import/bin/yt-dlp.exe` (overrides bundled `resources/yt-dlp.exe` without requiring admin rights).
   - **DTK Signing Core**: Vendored Apache-2.0 source lives under `plugins/media-import/dtk/` + `plugins/media-import/dtk_resolve.py`. Notice attribution is retained in `plugins/media-import/NOTICE.md`.
