# Vectrail v1.3.2

## Editing resources / 剪辑资源库
- 124 presets in seven categories (66 code-motion presets, 58 native presets, and 14 selectable motion themes). Browse, play, pause, replay, compare and apply via the shared resource executor.
- Thirteen additional original motion presets inspired by Vibe Motion and MotionGit: editable prompt composer, curved keyword scan, chapter ruler, spotlight, cascade steps, topology, parallel time comparison, semantic reorder, document excerpt, spatial data city, decision balance, card assembly, semantic portal.
- Native proof board: three source-bound editable panes for original, edited result and actual timeline capture; no duplicate audio.
- Ten original editorial motion presets: chapter grain, triptych, cover wall, type frame, torn reveal, metric wall, case grid, folder index, accordion, and review pins.
- Six original transparent opening overlays, seven editable talking-head layouts, and four new transparent kinetic caption overlays. An optional independent native SFX track can accent a semantic beat without modifying narration.
- Seven visual intents in the UI and MCP resource search: opinion, evidence, causality, roles, humor, comparison and process. Review pins are a visual preset, not a new review-management system.
- 92 registered MCP tools; agents can query the same editing-resource catalog directly instead of simulating clicks.

## Export quality / 导出质量
- Adopt the validated media-duration fix inspired by [Kounenn's PR #1](https://github.com/makur6371/Vectrail/pull/1): prefer the picture stream length (including Matroska duration tags) over a longer container/audio tail to prevent cut-boundary black frames on newly imported media.
- Always use a file-backed FFmpeg filter graph; choose compatible FFmpeg syntax by version. Added a QA helper for file properties and black intervals, used in regression tests (not a public MCP tool).
- Retest old project clips if their stored durations predate this fix; linked audio still shares video duration. The unverified Gemini CLI integration is not included.

## iPhone/iPad original import (Beta) / 原片导入（Beta）
- Read-only USB and explicitly approved LocalSend wireless import, original bytes retained; no automatic LAN receiver or firewall changes. See [guide](IOS_IMPORT_GUIDE.md).
- Synthetic USB transport, localhost TLS exchange, verified import and upgrade-data fixtures covered. Physical device interoperability and actual in-place installation upgrade remain unverified. HEIC/HEIF/DNG can be retained, but do not have direct editor import in this Beta.

## Upgrade / 升级
- Stable NSIS identity, preserve app data by default; version and lock checks plus SHA-256 metadata for setup and portable assets. See [upgrade guide](UPGRADE_GUIDE.md). Back up projects, linked source files and your Vectrail settings before upgrading.
- Download the Windows installer or portable executable from GitHub Releases once the version is published. No automatic updater is included.
