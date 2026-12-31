# Vectrail 2.0 CLI distribution

This package is a separate headless command line entry point for an existing AI agent. It does not include the Desktop Pi Agent sidecar and never opens an editing window. Its loopback HTTP service serves the same compiled preview, project state, editing tools and resource catalog as Desktop.

## Installation

- Node.js 22.19+ (Node 24 recommended), npm.
- FFmpeg and ffprobe installed, with drawtext support for text export. Run `vectrail env` and `vectrail doctor` to inspect the real runtime. The existing dependency manager supports verified FFmpeg sources; always check the platform/source status and checksum before installing.
- Electron 33.4.11 is installed by npm as a pinned dependency, solely as the hidden Chromium worker for Code Motion. The tarball contains the small compiled app/assets, not the platform-specific Electron binary; npm needs network or a previously populated cache for the one-time dependency and binary downloads.
- Linux needs the normal Electron system libraries. No model API key, Codex CLI, desktop client or source build is needed for local timeline operations.

Install the actual downloaded, SHA-256 verified tarball listed for your platform in the Release (not an npm registry package):

```sh
npm install -g ./makur-vectrail-cli-2.0.0.tgz
vectrail env --json
vectrail serve --create ./demo.vectrail --port 0 --json
```

Use the review URL from `serve` in a browser; the daemon is loopback-only and has separate view/admin tokens. If preferred, install in a dedicated folder without modifying the global npm environment:

```sh
npm install ./makur-vectrail-cli-2.0.0.tgz
npx --no-install vectrail --help
```

Multiple native platform builds may produce different archive hashes; do not substitute a different platform package unless identical bytes or explicitly tested. Linux needs a system FFmpeg build with drawtext; the legacy static mirror candidate lacks drawtext.

Run `vectrail --help` and `vectrail inspect env --json` for current syntax. Agent applications can call `vectrail import`, `apply`, `cut`, `export`, `undo`, `save`, then `stop`. Use an explicit `--runtime-dir` to isolate concurrent project services. Close other Desktop/CLI writers before backup or profile activation. Do not expose local view/admin tokens. Optional media download, ASR, and phone/device features remain dependent on their own tools, provider credentials and permissions; they are not part of the core installation smoke test.

## Building locally

In the development repository, with locked dependencies installed:

```sh
npm ci
npm run pack:cli
```

This generates a private tarball and SHA256 evidence in `qa-cache/cli-release`. It does not publish to npm, GitHub, or use a paid model. The package lock is derived from the checked-in lock and pruned to runtime dependencies using the already available npm cache. It intentionally excludes Pi sidecar, source and test logs, generated QA state, and private data. The formal release version/name and download link must be updated only as part of an authorized release.
