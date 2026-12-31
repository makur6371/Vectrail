import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { resolveElectronWorkerBinary } from './electronWorkerRuntime';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type {
  DependencyCheckItem,
  DependencyInstallProgress,
  DependencyInstallResult,
  DependencyPlatformKey,
  DependencySourceCandidate,
  DependencySourceId,
  DependencySpeedResult,
  DoctorReport,
} from '../../shared/dependencyTypes';
import { findOnPath } from '../magic/agentConnect';
import { resolveThreeBundlePath } from './threeRuntime';
import { getWhisperStatus } from './analyzer';
import {
  checkHardwareEncoders,
  FFMPEG_BIN,
  FFPROBE_BIN,
  getDurableDataDir,
  hasFfmpegFilter,
  installFfmpegWithWinget,
  refreshFfmpegBinaries,
  resolveDrawtextFontPath,
} from './ffmpeg';

const execFileAsync = promisify(execFile);

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'gyan.dev',
  'www.gyan.dev',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'cdn.npmmirror.com',
  'registry.npmmirror.com',
]);

const MAX_ARCHIVE_BYTES = 250 * 1024 * 1024;

/**
 * Fixed b6.1.1 manifest entries verified against upstream GitHub release digests
 * (verified candidate manifest).
 */
const B611_GZ_MANIFEST: Record<
  'win32-x64' | 'darwin-arm64' | 'darwin-x64' | 'linux-x64' | 'linux-arm64',
  {
    suffix: string;
    estimatedSizeLabel: string;
    ffmpegSize: number;
    ffmpegSha256: string;
    ffprobeSize: number;
    ffprobeSha256: string;
  }
> = {
  'win32-x64': {
    suffix: 'win32-x64',
    estimatedSizeLabel: '56 MB',
    ffmpegSize: 29581307,
    ffmpegSha256: '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77',
    ffprobeSize: 29521644,
    ffprobeSha256: 'f309e6223ad89d2fe54bccd420a7709b66fd27540674e92309578ed491a43c8d',
  },
  'darwin-arm64': {
    suffix: 'darwin-arm64',
    estimatedSizeLabel: '37 MB',
    ffmpegSize: 19246198,
    ffmpegSha256: '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa',
    ffprobeSize: 19207077,
    ffprobeSha256: 'd986a8ec7b030899fe66a8a288ed809a3543338705a3ce178cfb85869c5d80be',
  },
  'darwin-x64': {
    suffix: 'darwin-x64',
    estimatedSizeLabel: '48 MB',
    ffmpegSize: 25296431,
    ffmpegSha256: '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106',
    ffprobeSize: 25239438,
    ffprobeSha256: 'd4da574d6e2e197bd259b47d69cf262df9e312af24ad960444f6d806d3d4c186',
  },
  'linux-x64': {
    suffix: 'linux-x64',
    estimatedSizeLabel: '56 MB',
    ffmpegSize: 29354986,
    ffmpegSha256: 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa',
    ffprobeSize: 29276839,
    ffprobeSha256: '25d9b6ccb05e3d9de9e04e31e2506d8dd7f9f0418981965ac6df12e8d3afd067',
  },
  'linux-arm64': {
    suffix: 'linux-arm64',
    estimatedSizeLabel: '49 MB',
    ffmpegSize: 25568691,
    ffmpegSha256: '754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0',
    ffprobeSize: 25493573,
    ffprobeSha256: '2ab6aba60ee84412dff9188720703376cb4e7aaf7e0b5e43aa8249f2acae5bf8',
  },
};

export function currentPlatformKey(): DependencyPlatformKey {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  if (process.platform === 'darwin') return `darwin-${arch}`;
  if (process.platform === 'linux') return `linux-${arch}`;
  return `win32-${arch}`;
}

export function listSourceCandidates(
  platform = currentPlatformKey(),
  hostPlatform: NodeJS.Platform = process.platform,
  hostArch: string = process.arch
): DependencySourceCandidate[] {
  const hostKey: DependencyPlatformKey =
    hostPlatform === 'darwin'
      ? hostArch === 'arm64'
        ? 'darwin-arm64'
        : 'darwin-x64'
      : hostPlatform === 'linux'
      ? hostArch === 'arm64'
        ? 'linux-arm64'
        : 'linux-x64'
      : hostArch === 'arm64'
      ? 'win32-arm64'
      : 'win32-x64';

  const candidates: DependencySourceCandidate[] = [
    {
      id: 'system',
      label: 'Existing System / PATH',
      labelZh: '本机已安装 / PATH',
      platform,
      version: 'Installed',
      format: 'system',
      files: [],
      estimatedSizeLabel: '0 MB',
      verifiedOnHost: platform === hostKey,
      notes: 'Uses existing ffmpeg & ffprobe on PATH without modifying system installs.',
      notesZh: '优先复用系统已安装的 ffmpeg 与 ffprobe，不覆盖现有环境。',
    },
    {
      id: 'offline-import',
      label: 'Offline Import (.zip / folder)',
      labelZh: '离线导入（压缩包 / 本地目录）',
      platform,
      version: 'Local',
      format: 'local',
      files: [],
      estimatedSizeLabel: 'Local file',
      verifiedOnHost: platform === hostKey,
      notes: 'Import a local ffmpeg/ffprobe archive or directory without network access.',
      notesZh: '离线选择本地 ffmpeg/ffprobe 压缩包或文件夹，校验后接入 Vectrail。',
    },
  ];

  if (platform === 'win32-x64') {
    const verifiedWin = hostKey === 'win32-x64';
    candidates.push(
      {
        id: 'gyan-official',
        label: 'Official Gyan 9.1 Essentials',
        labelZh: '官方源 Gyan 9.1（推荐）',
        platform: 'win32-x64',
        version: '9.1',
        format: 'zip',
        files: [
          {
            url: 'https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.zip',
            size: 119467219,
            sha256: 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd',
          },
        ],
        estimatedSizeLabel: '114 MB',
        verifiedOnHost: verifiedWin,
        notes: 'Verified Windows x64 9.1 build with ffmpeg + ffprobe and SHA-256 check.',
        notesZh: '已实测 Windows x64 9.1 完整工具链，含 ffmpeg + ffprobe 与 SHA-256 校验。',
      },
      {
        id: 'github-gyan',
        label: 'GitHub Release Gyan 9.1',
        labelZh: 'GitHub 镜像 Gyan 9.1',
        platform: 'win32-x64',
        version: '9.1',
        format: 'zip',
        files: [
          {
            url: 'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip',
            size: 119467219,
            sha256: 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd',
          },
        ],
        estimatedSizeLabel: '114 MB',
        verifiedOnHost: verifiedWin,
        notes: 'Official GitHub release mirror matching Gyan 9.1 SHA-256.',
        notesZh: 'GitHub 官方发布源，与 Gyan 9.1 字节与 SHA-256 一致。',
      },
      {
        id: 'npmmirror-611',
        label: 'China Mirror (npmmirror 6.1.1 Legacy)',
        labelZh: '国内镜像备用（npmmirror 6.1.1 旧版）',
        platform: 'win32-x64',
        version: '6.1.1',
        format: 'gz-pair',
        files: [
          {
            url: 'https://cdn.npmmirror.com/binaries/ffmpeg-static/b6.1.1/ffmpeg-win32-x64.gz',
            size: B611_GZ_MANIFEST['win32-x64'].ffmpegSize,
            sha256: B611_GZ_MANIFEST['win32-x64'].ffmpegSha256,
            binaryName: 'ffmpeg',
          },
          {
            url: 'https://cdn.npmmirror.com/binaries/ffmpeg-static/b6.1.1/ffprobe-win32-x64.gz',
            size: B611_GZ_MANIFEST['win32-x64'].ffprobeSize,
            sha256: B611_GZ_MANIFEST['win32-x64'].ffprobeSha256,
            binaryName: 'ffprobe',
          },
        ],
        estimatedSizeLabel: '56 MB',
        isLegacy: true,
        missingCapabilities: ['whisper filter'],
        verifiedOnHost: verifiedWin,
        notes: 'Fast China CDN fallback (FFmpeg 6.1.1). Lacks built-in whisper filter; use Whisper CLI/Cloud ASR for captions.',
        notesZh: '国内高速 CDN 备用（6.1.1 旧版），缺少内置 whisper 滤镜，字幕需搭配本地 Whisper 或云端 ASR。',
      },
      {
        id: 'package-manager',
        label: 'WinGet (Gyan.FFmpeg)',
        labelZh: 'WinGet 系统包管理器',
        platform: 'win32-x64',
        version: 'Latest',
        format: 'pkg-mgr',
        files: [],
        estimatedSizeLabel: 'Package manager',
        verifiedOnHost: verifiedWin,
        notes: 'Installs Gyan.FFmpeg via Windows WinGet.',
        notesZh: '调用 Windows WinGet 安装 Gyan.FFmpeg。',
      }
    );
  } else if (platform !== 'win32-arm64') {
    const m = B611_GZ_MANIFEST[platform];
    const verifiedHere = platform === hostKey && platform === 'linux-x64';
    // Verified on a real linux-x64 host: the ffmpeg-static b6.1.1 asset is
    // FFmpeg 7.0.2-static built WITHOUT libfreetype, so it exposes no
    // `drawtext` filter and cannot render text clips. The win32-x64 asset of
    // the same release does include drawtext (verified on Windows). Both the
    // mirror and the upstream candidate pin the same SHA-256 per platform, so
    // they ship byte-identical binaries and share the same capability gaps.
    const missingCaps =
      platform === 'linux-x64' ? ['whisper filter', 'drawtext filter'] : ['whisper filter'];
    candidates.push(
      {
        id: 'npmmirror-611',
        label: `China Mirror Candidate (${m.suffix} b6.1.1)`,
        labelZh: `国内镜像候选 (${m.suffix} 6.1.1${verifiedHere ? '' : ' · 未在本机实测'})`,
        platform,
        version: '6.1.1',
        format: 'gz-pair',
        files: [
          {
            url: `https://cdn.npmmirror.com/binaries/ffmpeg-static/b6.1.1/ffmpeg-${m.suffix}.gz`,
            size: m.ffmpegSize,
            sha256: m.ffmpegSha256,
            binaryName: 'ffmpeg',
          },
          {
            url: `https://cdn.npmmirror.com/binaries/ffmpeg-static/b6.1.1/ffprobe-${m.suffix}.gz`,
            size: m.ffprobeSize,
            sha256: m.ffprobeSha256,
            binaryName: 'ffprobe',
          },
        ],
        estimatedSizeLabel: m.estimatedSizeLabel,
        isLegacy: true,
        missingCapabilities: missingCaps,
        verifiedOnHost: verifiedHere,
        notes: verifiedHere
          ? 'Legacy 6.1.1 mirror build with SHA-256 verification. Lacks whisper filter.'
          : 'Manifest candidate with upstream SHA-256; not yet runtime-verified on this host OS.',
        notesZh: verifiedHere
          ? '6.1.1 镜像构建（含 SHA-256 校验），缺少内置 whisper 滤镜。'
          : '含上游 SHA-256 清单候选；当前宿主未在此 OS 实机验收。',
      },
      {
        id: 'github-b611',
        label: `GitHub Upstream (${m.suffix} b6.1.1)`,
        labelZh: `GitHub 官方构建 (${m.suffix} 6.1.1${verifiedHere ? '' : ' · 未在本机实测'})`,
        platform,
        version: '6.1.1',
        format: 'gz-pair',
        files: [
          {
            url: `https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-${m.suffix}.gz`,
            size: m.ffmpegSize,
            sha256: m.ffmpegSha256,
            binaryName: 'ffmpeg',
          },
          {
            url: `https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffprobe-${m.suffix}.gz`,
            size: m.ffprobeSize,
            sha256: m.ffprobeSha256,
            binaryName: 'ffprobe',
          },
        ],
        estimatedSizeLabel: m.estimatedSizeLabel,
        isLegacy: true,
        missingCapabilities: missingCaps,
        verifiedOnHost: verifiedHere,
        notes: 'Upstream GitHub b6.1.1 release matching candidate-manifest SHA-256.',
        notesZh: 'GitHub 上游 b6.1.1 发布包，匹配 candidate-manifest SHA-256。',
      },
      ...(platform === 'linux-x64'
        ? [
            {
              id: 'btbn-linux' as DependencySourceId,
              label: 'BtbN FFmpeg 9.1 (linux64, GPL)',
              labelZh: 'BtbN FFmpeg 9.1（linux64，GPL）',
              platform,
              version: '9.1',
              format: 'tar-xz' as const,
              files: [
                {
                  url: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-12-30-12-43/ffmpeg-n9.1-69-g8cae55430e-linux64-gpl-9.1.tar.xz',
                  size: 65124852,
                  sha256: 'a4709c46df2f379c5b68270acc4646996ef55677ba2562d38f3d739913cd18ff',
                  binaryName: 'ffmpeg' as const,
                },
              ],
              estimatedSizeLabel: '62 MB',
              verifiedOnHost: false,
              notes:
                'Dated, immutable BtbN GPL build. SHA-256 taken from the release checksums.sha256. Unlike the ffmpeg-static/johnvansickle builds it DOES include drawtext (libfreetype) and ass (libass), so text clips can be exported. Not yet runtime-verified on a Linux host.',
              notesZh:
                '固定日期的 BtbN GPL 构建，SHA-256 取自发布页 checksums.sha256。与 ffmpeg-static/johnvansickle 构建不同，它包含 drawtext（libfreetype）与 ass（libass），可渲染文字片段；尚未在 Linux 主机上运行验收。',
            },
          ]
        : []),
      {
        id: 'package-manager',
        label: platform.startsWith('darwin-') ? 'Homebrew (brew install ffmpeg)' : 'System Package Manager (apt/dnf)',
        labelZh: platform.startsWith('darwin-') ? 'Homebrew 包管理器' : '系统包管理器 (apt/dnf)',
        platform,
        version: 'Latest',
        format: 'pkg-mgr',
        files: [],
        estimatedSizeLabel: 'Package manager',
        verifiedOnHost: verifiedHere,
        notes: platform.startsWith('darwin-')
          ? 'Run `brew install ffmpeg` on macOS.'
          : 'Install ffmpeg via distribution package manager.',
        notesZh: platform.startsWith('darwin-')
          ? '在 macOS 使用 Homebrew 安装 FFmpeg。'
          : '通过 Linux 发行版包管理器安装 ffmpeg。',
      }
    );
  }

  return candidates;
}

function assertAllowedDownloadUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error(`Blocked non-HTTPS download URL: ${rawUrl}`);
  }
  if (!ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Host is not in the download allowlist: ${parsed.hostname}`);
  }
  return parsed;
}

async function fetchWithAllowedRedirects(
  rawUrl: string,
  signal: AbortSignal,
  method: 'GET' | 'HEAD' = 'GET',
  maxRedirects = 5
): Promise<Response> {
  let current = assertAllowedDownloadUrl(rawUrl).toString();
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await fetch(current, {
      method,
      redirect: 'manual',
      signal,
      headers: { 'User-Agent': 'Vectrail-Toolchain/2.0' },
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error(`Redirect (${res.status}) missing location header.`);
      const nextUrl = new URL(loc, current).toString();
      current = assertAllowedDownloadUrl(nextUrl).toString();
      continue;
    }
    return res;
  }
  throw new Error('Too many redirects while downloading dependency.');
}

/**
 * Minimal pure-Node ZIP binary extractor for `ffmpeg(.exe)` and `ffprobe(.exe)`.
 * Rejects path traversal (`..` / rooted entries / null bytes) and supports Stored (0) and Deflate (8).
 */
export function extractFfmpegBinariesFromZip(zipBuffer: Buffer, destBinDir: string): string[] {
  let eocdOffset = -1;
  for (let i = zipBuffer.length - 22; i >= Math.max(0, zipBuffer.length - 65558); i--) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('Invalid ZIP archive: missing central directory.');
  const entryCount = zipBuffer.readUInt16LE(eocdOffset + 10);
  let cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  fs.mkdirSync(destBinDir, { recursive: true });
  const extracted: string[] = [];
  const targetNames = new Set(
    process.platform === 'win32' ? ['ffmpeg.exe', 'ffprobe.exe'] : ['ffmpeg', 'ffprobe']
  );

  for (let idx = 0; idx < entryCount; idx++) {
    if (cdOffset + 46 > zipBuffer.length || zipBuffer.readUInt32LE(cdOffset) !== 0x02014b50) {
      throw new Error('Corrupt ZIP central directory entry.');
    }
    const method = zipBuffer.readUInt16LE(cdOffset + 10);
    const compSize = zipBuffer.readUInt32LE(cdOffset + 20);
    const nameLen = zipBuffer.readUInt16LE(cdOffset + 28);
    const extraLen = zipBuffer.readUInt16LE(cdOffset + 30);
    const commentLen = zipBuffer.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(cdOffset + 42);
    const rawName = zipBuffer.toString('utf8', cdOffset + 46, cdOffset + 46 + nameLen);
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (rawName.includes('..') || path.isAbsolute(rawName) || rawName.includes('\0')) {
      throw new Error(`Unsafe ZIP entry path rejected: ${rawName}`);
    }
    const base = path.posix.basename(rawName.replace(/\\/g, '/')).toLowerCase();
    if (!targetNames.has(base)) continue;

    if (localHeaderOffset + 30 > zipBuffer.length || zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Corrupt ZIP local header for ${rawName}`);
    }
    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > zipBuffer.length) throw new Error(`Truncated ZIP entry for ${rawName}`);
    const slice = zipBuffer.subarray(dataStart, dataEnd);
    let outBuf: Buffer;
    if (method === 0) {
      outBuf = slice;
    } else if (method === 8) {
      outBuf = zlib.inflateRawSync(slice);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${rawName}`);
    }

    const outPath = path.join(destBinDir, base);
    fs.writeFileSync(outPath, outBuf);
    if (process.platform !== 'win32') fs.chmodSync(outPath, 0o755);
    extracted.push(outPath);
  }

  if (!extracted.some((p) => path.basename(p).toLowerCase().startsWith('ffmpeg'))) {
    throw new Error('Archive did not contain an ffmpeg binary.');
  }
  return extracted;
}

/**
 * Extract ffmpeg/ffprobe from a `.tar.xz` archive.
 *
 * The Linux builds that actually ship `drawtext` (the filter Vectrail needs to
 * render text clips) are published as `.tar.xz`. Node has no built-in xz
 * decoder, so the system `tar` is used - bsdtar on Windows 10+, GNU tar on
 * Linux/macOS - and only the two expected binaries are copied out.
 */
export async function extractFfmpegBinariesFromTarXz(
  archiveBuffer: Buffer,
  destBinDir: string
): Promise<string[]> {
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-ffmpeg-tar-'));
  const archivePath = path.join(staging, 'archive.tar.xz');
  try {
    fs.writeFileSync(archivePath, archiveBuffer);
    // A Windows drive-qualified path can be parsed as a remote archive by GNU tar.
    // The filename is fixed and cwd is the freshly-created private staging directory.
    // Do not enable absolute names or other options that relax tar's extraction safety.
    await execFileAsync('tar', ['-xf', path.basename(archivePath)], {
      cwd: staging,
      windowsHide: true,
      timeout: 180000,
      maxBuffer: 1024 * 1024,
    });
    // Match the binary name regardless of the extension: a Linux archive holds
    // `ffmpeg`/`ffprobe` even when it is unpacked on Windows for inspection.
    const wanted = ['ffmpeg', 'ffprobe'];
    const found = new Map<string, string>();
    const walk = (dir: string, depth: number): void => {
      if (depth > 6) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full, depth + 1);
        } else if (entry.isFile()) {
          const base = entry.name.replace(/\.exe$/i, '').toLowerCase();
          if (wanted.includes(base) && !found.has(base)) {
            found.set(base, full);
          }
        }
      }
    };
    walk(staging, 0);
    const out: string[] = [];
    for (const name of wanted) {
      const src = found.get(name);
      if (!src) continue;
      const dest = path.join(destBinDir, process.platform === 'win32' ? `${name}.exe` : name);
      fs.copyFileSync(src, dest);
      if (process.platform !== 'win32') fs.chmodSync(dest, 0o755);
      out.push(dest);
    }
    if (!out.some((p) => path.basename(p).startsWith('ffmpeg'))) {
      throw new Error('Archive did not contain an ffmpeg binary.');
    }
    return out;
  } catch (err) {
    if (err instanceof Error && /not recognized|ENOENT|command not found/i.test(err.message)) {
      throw new Error(
        'This archive needs the system "tar" command (bsdtar on Windows 10+, GNU tar on Linux/macOS), which was not available.'
      );
    }
    throw err;
  } finally {
    try {
      fs.rmSync(staging, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  }
}

export class DependencyManager {
  private activeInstallAbort: AbortController | null = null;

  private toolchainRoot(): string {
    return path.join(getDurableDataDir('Toolchain'), 'ffmpeg');
  }

  private activePointerPath(): string {
    return path.join(this.toolchainRoot(), 'active.json');
  }

  private writeActivePointer(payload: {
    mode: 'managed' | 'custom' | 'system';
    binDir?: string;
    sourceId?: string;
    version?: string;
  }): void {
    const file = this.activePointerPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify({ ...payload, updatedAt: Date.now() }, null, 2), 'utf8');
    fs.renameSync(tmp, file);
    refreshFfmpegBinaries();
  }

  async useSystemFfmpeg(): Promise<DoctorReport> {
    this.writeActivePointer({ mode: 'system' });
    return this.runDoctor();
  }

  cancelInstall(): boolean {
    if (!this.activeInstallAbort) return false;
    this.activeInstallAbort.abort();
    return true;
  }

  async probeSourcesSpeed(): Promise<DependencySpeedResult[]> {
    const candidates = listSourceCandidates().filter((s) => s.files.length > 0);
    return Promise.all(
      candidates.map(async (c): Promise<DependencySpeedResult> => {
        const url = c.files[0].url;
        const start = Date.now();
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 5000);
        try {
          const res = await fetchWithAllowedRedirects(url, ac.signal, 'HEAD');
          return {
            sourceId: c.id,
            ok: res.ok,
            latencyMs: Date.now() - start,
            statusCode: res.status,
          };
        } catch (err) {
          return {
            sourceId: c.id,
            ok: false,
            latencyMs: Date.now() - start,
            error: err instanceof Error ? err.message : String(err),
          };
        } finally {
          clearTimeout(timer);
        }
      })
    );
  }

  async runDoctor(): Promise<DoctorReport> {
    refreshFfmpegBinaries();
    const platform = currentPlatformKey();
    const cacheDir = getDurableDataDir('Config');
    let appDataWritable = true;
    try {
      const probeFile = path.join(cacheDir, `.write-probe-${process.pid}`);
      fs.writeFileSync(probeFile, 'ok', 'utf8');
      fs.unlinkSync(probeFile);
    } catch {
      appDataWritable = false;
    }

    let freeSpaceMB: number | undefined;
    try {
      const st = fs.statfsSync(cacheDir);
      freeSpaceMB = Math.round((Number(st.bavail) * Number(st.bsize)) / (1024 * 1024));
    } catch {
      freeSpaceMB = undefined;
    }

    let ffmpegAvailable = false;
    let ffmpegVersion = '';
    let ffmpegWhisperSupported = false;
    let ffmpegDrawtextSupported = false;
    try {
      const { stdout } = await execFileAsync(FFMPEG_BIN, ['-version'], { windowsHide: true, timeout: 6000 });
      ffmpegVersion = stdout.split(/\r?\n/)[0]?.trim() || 'FFmpeg ready';
      ffmpegAvailable = true;
      try {
        const filters = await execFileAsync(FFMPEG_BIN, ['-hide_banner', '-filters'], {
          windowsHide: true,
          timeout: 6000,
        });
        ffmpegWhisperSupported = /\bwhisper\b/i.test(filters.stdout);
      } catch {
        ffmpegWhisperSupported = false;
      }
      // Probe the live binary: some builds (e.g. ffmpeg-static linux-x64) ship
      // without libfreetype and therefore cannot render text clips at all.
      ffmpegDrawtextSupported = await hasFfmpegFilter('drawtext').catch(() => false);
    } catch {
      ffmpegAvailable = false;
    }

    let ffprobeAvailable = false;
    let ffprobeVersion = '';
    try {
      const { stdout } = await execFileAsync(FFPROBE_BIN, ['-version'], { windowsHide: true, timeout: 6000 });
      ffprobeVersion = stdout.split(/\r?\n/)[0]?.trim() || 'FFprobe ready';
      ffprobeAvailable = true;
    } catch {
      ffprobeAvailable = false;
    }

    const hwPair = ffmpegAvailable ? await checkHardwareEncoders().catch(() => null) : null;
    const hwEncoders = hwPair ? [hwPair.h264, hwPair.hevc].filter(Boolean) : [];
    const whisperStatus = await getWhisperStatus();
    const whisperReady = Boolean(whisperStatus.modelPath || whisperStatus.cloudReady);
    const cjkFont = resolveDrawtextFontPath('中文标题', undefined, false);
    const latinFont = resolveDrawtextFontPath('Title', undefined, false);
    const ytdlpName = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
    const ytdlpPath =
      findOnPath('yt-dlp') ||
      [path.join(process.resourcesPath || '', ytdlpName), path.resolve(process.cwd(), 'resources', 'ffmpeg', ytdlpName)].find(
        (p) => p && fs.existsSync(p)
      );
    const pythonPath = findOnPath('python') || findOnPath('python3');
    const codexCli = findOnPath('codex');
    const claudeCli = findOnPath('claude');
    const threeRuntime = resolveThreeBundlePath();
    const electronBin = resolveElectronWorkerBinary();

    const items: DependencyCheckItem[] = [
      {
        id: 'ffmpeg',
        name: 'FFmpeg Video Engine',
        nameZh: 'FFmpeg 视频引擎',
        category: 'core',
        requiredForCoreEditing: true,
        status: ffmpegAvailable ? (ffmpegWhisperSupported ? 'ready' : 'degraded') : 'missing',
        version: ffmpegVersion || undefined,
        path: ffmpegAvailable ? FFMPEG_BIN : undefined,
        capabilities: ffmpegAvailable
          ? [
              ffmpegWhisperSupported ? 'whisper-filter' : 'h264/aac',
              ffmpegDrawtextSupported ? 'drawtext-filter' : undefined,
              ...hwEncoders,
            ].filter((c): c is string => Boolean(c))
          : [],
        missingCapabilities: ffmpegAvailable
          ? [
              !ffmpegWhisperSupported ? 'whisper filter' : undefined,
              !ffmpegDrawtextSupported ? 'drawtext filter' : undefined,
            ].filter((c): c is string => Boolean(c))
          : [],
        detail: ffmpegAvailable
          ? `${ffmpegVersion}${ffmpegWhisperSupported ? '' : ' (no built-in whisper filter)'}${
              ffmpegDrawtextSupported ? '' : ' (no drawtext filter: text clips cannot be rendered)'
            }`
          : 'FFmpeg not found',
        detailZh: ffmpegAvailable
          ? `${ffmpegVersion}${ffmpegWhisperSupported ? '' : '（缺少内置 whisper 滤镜）'}${
              ffmpegDrawtextSupported ? '' : '（缺少 drawtext 滤镜：无法渲染文字片段）'
            }`
          : '未检测到 FFmpeg',
        fixHint: 'Select a download source or import FFmpeg locally.',
        fixHintZh: '请在下方选择下载源安装或离线导入。',
      },
      {
        id: 'ffprobe',
        name: 'FFprobe Media Inspector',
        nameZh: 'FFprobe 媒体探测',
        category: 'core',
        requiredForCoreEditing: true,
        status: ffprobeAvailable ? 'ready' : 'missing',
        version: ffprobeVersion || undefined,
        path: ffprobeAvailable ? FFPROBE_BIN : undefined,
        detail: ffprobeAvailable ? ffprobeVersion : 'FFprobe not found',
        detailZh: ffprobeAvailable ? ffprobeVersion : '未检测到 FFprobe',
      },
      {
        id: 'fonts',
        name: 'Drawtext System Fonts',
        nameZh: '字幕渲染系统字体',
        category: 'media',
        requiredForCoreEditing: false,
        status: cjkFont ? 'ready' : latinFont ? 'degraded' : 'missing',
        path: cjkFont ?? latinFont,
        detail: cjkFont
          ? `CJK & Latin font ready (${path.basename(cjkFont)})`
          : latinFont
          ? `Latin font only (${path.basename(latinFont)}); install Noto CJK / PingFang / YaHei for CJK drawtext`
          : 'No drawtext fontfile detected',
        detailZh: cjkFont
          ? `中英文字体就绪 (${path.basename(cjkFont)})`
          : latinFont
          ? `仅检测到西文字体 (${path.basename(latinFont)})，中文烧录建议安装 Noto CJK`
          : '未检测到 drawtext 字体文件',
      },
      {
        id: 'whisper',
        name: 'Whisper Local ASR',
        nameZh: 'Whisper 本地语音字幕',
        category: 'ai',
        requiredForCoreEditing: false,
        status: whisperReady ? 'ready' : 'degraded',
        path: whisperStatus.modelPath,
        detail: whisperStatus.modelPath
          ? `Local Whisper model ready (${whisperStatus.modelName || 'installed'})`
          : whisperStatus.cloudReady
          ? `Cloud ASR ready (${whisperStatus.cloudModel || 'configured'})`
          : 'Whisper model not downloaded (Cloud ASR still works)',
        detailZh: whisperStatus.modelPath
          ? `本地 Whisper 模型已就绪 (${whisperStatus.modelName || 'installed'})`
          : whisperStatus.cloudReady
          ? `云端 ASR 已就绪 (${whisperStatus.cloudModel || 'configured'})`
          : '尚未下载本地 Whisper 模型（不影响基础剪辑与云端 ASR）',
      },
      {
        id: 'yt-dlp',
        name: 'yt-dlp Web Media Fetcher',
        nameZh: 'yt-dlp 网页素材拉取',
        category: 'media',
        requiredForCoreEditing: false,
        status: ytdlpPath ? 'ready' : 'missing',
        path: ytdlpPath,
        detail: ytdlpPath ? ytdlpPath : 'Optional: used by Web Link Import',
        detailZh: ytdlpPath ? ytdlpPath : '可选依赖：仅网页链接导入插件需要',
      },
      {
        id: 'python-rembg',
        name: 'Python / AI Cutout (rembg)',
        nameZh: 'Python / 人像抠像运行时',
        category: 'ai',
        requiredForCoreEditing: false,
        status: pythonPath ? 'ready' : 'missing',
        path: pythonPath,
        detail: pythonPath ? pythonPath : 'Optional: required only for local rembg matting',
        detailZh: pythonPath ? pythonPath : '可选依赖：仅本地 AI 人像抠像需要',
      },
      {
        id: 'ble-dji',
        name: 'DJI Wireless / BLE Bridge',
        nameZh: 'DJI 无线 / BLE 传输',
        category: 'hardware',
        requiredForCoreEditing: false,
        status: pythonPath ? 'ready' : 'degraded',
        path: pythonPath,
        detail: pythonPath ? `Python available for bleak BLE (${pythonPath})` : 'Optional: Python required for DJI BLE discovery',
        detailZh: pythonPath ? `Python 可用于 bleak BLE (${pythonPath})` : '可选依赖：DJI BLE 无线发现需要 Python',
      },
      {
        id: 'code-motion',
        name: 'Code Motion Runtime (Three.js + Offscreen Chromium)',
        nameZh: 'Code Motion 动效运行时',
        category: 'runtime',
        requiredForCoreEditing: false,
        status: threeRuntime && electronBin ? 'ready' : threeRuntime || electronBin ? 'degraded' : 'missing',
        path: electronBin ?? threeRuntime,
        detail:
          threeRuntime && electronBin
            ? 'three.iife.js + hidden offscreen Electron runtime ready'
            : !threeRuntime
            ? 'Run npm run build:three to generate three.iife.js (core editing unaffected)'
            : 'Hidden Electron binary missing; Code Motion render disabled (FFmpeg editing unaffected)',
        detailZh:
          threeRuntime && electronBin
            ? 'three.iife.js 与隐藏离屏 Electron 运行时已就绪'
            : !threeRuntime
            ? '缺少 three.iife.js（核心剪辑不受影响）'
            : '缺少隐藏 Electron 渲染器，仅影响 Code Motion 动效渲染',
      },
      {
        id: 'agent-clis',
        name: 'Native Agent CLIs (Codex / Claude)',
        nameZh: '原生 Agent CLI（Codex / Claude）',
        category: 'agent',
        requiredForCoreEditing: false,
        status: codexCli || claudeCli ? 'ready' : 'missing',
        detail:
          [codexCli ? 'Codex CLI detected' : null, claudeCli ? 'Claude CLI detected' : null]
            .filter(Boolean)
            .join(' · ') || 'Neither Codex nor Claude CLI found on PATH',
        detailZh:
          [codexCli ? '已检测到 Codex CLI' : null, claudeCli ? '已检测到 Claude CLI' : null]
            .filter(Boolean)
            .join(' · ') || '未检测到 Codex 或 Claude CLI',
      },
      {
        id: 'storage',
        name: 'Cache & Recovery Storage',
        nameZh: '缓存与工程恢复目录',
        category: 'core',
        requiredForCoreEditing: true,
        status: appDataWritable ? 'ready' : 'missing',
        path: cacheDir,
        detail: `${cacheDir}${freeSpaceMB !== undefined ? ` (${freeSpaceMB} MB free)` : ''}`,
        detailZh: `${cacheDir}${freeSpaceMB !== undefined ? `（可用空间 ${freeSpaceMB} MB）` : ''}`,
      },
    ];

    return {
      platform,
      nodeVersion: process.version,
      appDataWritable,
      cacheDir,
      freeSpaceMB,
      ffmpegAvailable,
      ffprobeAvailable,
      ffmpegWhisperSupported,
      ffmpegDrawtextSupported,
      hwEncoders,
      items,
      sources: listSourceCandidates(platform),
      checkedAt: Date.now(),
    };
  }

  async installFromSource(
    sourceId: DependencySourceId,
    onProgress?: (ev: DependencyInstallProgress) => void
  ): Promise<DependencyInstallResult> {
    if (sourceId === 'system') {
      const report = await this.useSystemFfmpeg();
      return {
        ok: report.ffmpegAvailable && report.ffprobeAvailable,
        sourceId,
        message: report.ffmpegAvailable ? 'Switched to system PATH FFmpeg.' : 'No system FFmpeg found on PATH.',
        report,
      };
    }

    if (sourceId === 'package-manager') {
      if (process.platform === 'win32') {
        onProgress?.({ sourceId, stage: 'downloading', percent: 25, message: 'Installing Gyan.FFmpeg via WinGet...' });
        const res = await installFfmpegWithWinget();
        const report = await this.runDoctor();
        return { ok: res.ok, sourceId, message: res.message, report };
      }
      const report = await this.runDoctor();
      return {
        ok: false,
        sourceId,
        message:
          process.platform === 'darwin'
            ? 'Run `brew install ffmpeg` in Terminal.'
            : 'Install `ffmpeg` using your system package manager.',
        report,
      };
    }

    const candidate = listSourceCandidates().find((s) => s.id === sourceId);
    if (!candidate || candidate.files.length === 0) {
      const report = await this.runDoctor();
      return { ok: false, sourceId, message: `Unsupported source for ${currentPlatformKey()}: ${sourceId}`, report };
    }

    if (this.activeInstallAbort) {
      this.activeInstallAbort.abort();
    }
    const ac = new AbortController();
    this.activeInstallAbort = ac;

    fs.mkdirSync(this.toolchainRoot(), { recursive: true });
    const stagingRoot = fs.mkdtempSync(path.join(this.toolchainRoot(), 'staging-'));
    const versionDir = path.join(this.toolchainRoot(), `v-${sourceId}-${Date.now()}`);
    const binDir = path.join(versionDir, 'bin');

    try {
      fs.mkdirSync(binDir, { recursive: true });
      const totalExpected = candidate.files.reduce((acc, f) => acc + (f.size || 0), 0);
      let receivedAll = 0;

      for (const fileSpec of candidate.files) {
        if (ac.signal.aborted) throw new Error('Installation cancelled.');
        const res = await fetchWithAllowedRedirects(fileSpec.url, ac.signal, 'GET');
        if (!res.ok || !res.body) {
          throw new Error(`HTTP ${res.status} downloading ${fileSpec.url}`);
        }
        const chunks: Buffer[] = [];
        const hasher = crypto.createHash('sha256');
        let fileBytes = 0;
        const reader = res.body.getReader();
        while (true) {
          if (ac.signal.aborted) throw new Error('Installation cancelled.');
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          const buf = Buffer.from(value);
          fileBytes += buf.byteLength;
          receivedAll += buf.byteLength;
          if (fileBytes > MAX_ARCHIVE_BYTES) {
            throw new Error(`Download exceeded maximum allowed archive size (${MAX_ARCHIVE_BYTES} bytes).`);
          }
          hasher.update(buf);
          chunks.push(buf);
          const pct = totalExpected > 0 ? Math.min(80, Math.round((receivedAll / totalExpected) * 80)) : 40;
          onProgress?.({
            sourceId,
            stage: 'downloading',
            percent: pct,
            receivedBytes: receivedAll,
            totalBytes: totalExpected,
            message: `Downloading ${path.basename(fileSpec.url)}...`,
          });
        }

        const fullBuf = Buffer.concat(chunks);
        onProgress?.({ sourceId, stage: 'verifying', percent: 84, message: 'Verifying SHA-256 checksum...' });
        if (fileSpec.size > 0 && fullBuf.byteLength !== fileSpec.size) {
          throw new Error(
            `Size mismatch for ${path.basename(fileSpec.url)}: got ${fullBuf.byteLength}, expected ${fileSpec.size}.`
          );
        }
        const digest = hasher.digest('hex').toLowerCase();
        if (!fileSpec.sha256 || digest !== fileSpec.sha256.toLowerCase()) {
          throw new Error(
            `SHA-256 mismatch for ${path.basename(fileSpec.url)}. Expected ${fileSpec.sha256 || '(missing)'}, got ${digest}.`
          );
        }

        onProgress?.({ sourceId, stage: 'extracting', percent: 90, message: 'Extracting binaries safely...' });
        if (candidate.format === 'zip') {
          extractFfmpegBinariesFromZip(fullBuf, binDir);
        } else if (candidate.format === 'gz-pair') {
          const exeSuffix = process.platform === 'win32' ? '.exe' : '';
          const binName = `${fileSpec.binaryName || 'ffmpeg'}${exeSuffix}`;
          const decompressed = zlib.gunzipSync(fullBuf);
          const outBin = path.join(binDir, binName);
          fs.writeFileSync(outBin, decompressed);
          if (process.platform !== 'win32') fs.chmodSync(outBin, 0o755);
        } else if (candidate.format === 'tar-xz') {
          await extractFfmpegBinariesFromTarXz(fullBuf, binDir);
        }
      }

      const exeSuffix = process.platform === 'win32' ? '.exe' : '';
      const ffBin = path.join(binDir, `ffmpeg${exeSuffix}`);
      const fpBin = path.join(binDir, `ffprobe${exeSuffix}`);
      if (!fs.existsSync(ffBin) || !fs.existsSync(fpBin)) {
        throw new Error('Extracted toolchain is incomplete (missing ffmpeg or ffprobe).');
      }
      await execFileAsync(ffBin, ['-version'], { windowsHide: true, timeout: 6000 });
      await execFileAsync(fpBin, ['-version'], { windowsHide: true, timeout: 6000 });

      onProgress?.({ sourceId, stage: 'activating', percent: 96, message: 'Activating Vectrail-managed FFmpeg...' });
      this.writeActivePointer({ mode: 'managed', binDir, sourceId, version: candidate.version });
      const report = await this.runDoctor();
      onProgress?.({ sourceId, stage: 'done', percent: 100, message: `FFmpeg ${candidate.version} ready.` });
      return {
        ok: true,
        sourceId,
        installedDir: binDir,
        message: `Installed FFmpeg ${candidate.version} from ${candidate.label}.`,
        report,
      };
    } catch (err) {
      fs.rmSync(versionDir, { recursive: true, force: true });
      const cancelled = ac.signal.aborted;
      const msg = err instanceof Error ? err.message : String(err);
      onProgress?.({ sourceId, stage: cancelled ? 'cancelled' : 'error', percent: 0, message: msg });
      const report = await this.runDoctor();
      return { ok: false, cancelled, sourceId, message: msg, report };
    } finally {
      fs.rmSync(stagingRoot, { recursive: true, force: true });
      if (this.activeInstallAbort === ac) this.activeInstallAbort = null;
    }
  }

  async importOfflineFfmpeg(
    localPath: string,
    onProgress?: (ev: DependencyInstallProgress) => void
  ): Promise<DependencyInstallResult> {
    const sourceId: DependencySourceId = 'offline-import';
    const resolved = path.resolve(localPath);
    if (!fs.existsSync(resolved)) {
      const report = await this.runDoctor();
      return { ok: false, sourceId, message: `Path does not exist: ${resolved}`, report };
    }
    const exeSuffix = process.platform === 'win32' ? '.exe' : '';
    const versionDir = path.join(this.toolchainRoot(), `v-offline-${Date.now()}`);
    const binDir = path.join(versionDir, 'bin');
    try {
      const stat = fs.statSync(resolved);
      if (stat.isDirectory()) {
        const directFf = path.join(resolved, `ffmpeg${exeSuffix}`);
        const directFp = path.join(resolved, `ffprobe${exeSuffix}`);
        const nestedFf = path.join(resolved, 'bin', `ffmpeg${exeSuffix}`);
        const nestedFp = path.join(resolved, 'bin', `ffprobe${exeSuffix}`);
        const chosenDir =
          fs.existsSync(directFf) && fs.existsSync(directFp)
            ? resolved
            : fs.existsSync(nestedFf) && fs.existsSync(nestedFp)
            ? path.join(resolved, 'bin')
            : undefined;
        if (!chosenDir) {
          throw new Error(`Directory must contain both ffmpeg${exeSuffix} and ffprobe${exeSuffix}.`);
        }
        await execFileAsync(path.join(chosenDir, `ffmpeg${exeSuffix}`), ['-version'], {
          windowsHide: true,
          timeout: 6000,
        });
        await execFileAsync(path.join(chosenDir, `ffprobe${exeSuffix}`), ['-version'], {
          windowsHide: true,
          timeout: 6000,
        });
        this.writeActivePointer({ mode: 'custom', binDir: chosenDir, sourceId, version: 'local' });
        const report = await this.runDoctor();
        onProgress?.({ sourceId, stage: 'done', percent: 100, message: `Using local FFmpeg at ${chosenDir}` });
        return { ok: true, sourceId, installedDir: chosenDir, message: `Imported local FFmpeg from ${chosenDir}`, report };
      }

      if (resolved.toLowerCase().endsWith('.zip')) {
        onProgress?.({ sourceId, stage: 'extracting', percent: 60, message: 'Extracting offline ZIP...' });
        const zipBuf = fs.readFileSync(resolved);
        extractFfmpegBinariesFromZip(zipBuf, binDir);
        const ffBin = path.join(binDir, `ffmpeg${exeSuffix}`);
        const fpBin = path.join(binDir, `ffprobe${exeSuffix}`);
        if (!fs.existsSync(ffBin) || !fs.existsSync(fpBin)) {
          throw new Error('ZIP archive must include both ffmpeg and ffprobe.');
        }
        await execFileAsync(ffBin, ['-version'], { windowsHide: true, timeout: 6000 });
        await execFileAsync(fpBin, ['-version'], { windowsHide: true, timeout: 6000 });
        this.writeActivePointer({ mode: 'managed', binDir, sourceId, version: 'offline-zip' });
        const report = await this.runDoctor();
        onProgress?.({ sourceId, stage: 'done', percent: 100, message: 'Offline FFmpeg ZIP activated.' });
        return {
          ok: true,
          sourceId,
          installedDir: binDir,
          message: `Imported FFmpeg from ${path.basename(resolved)}`,
          report,
        };
      }

      throw new Error('Select a folder containing ffmpeg & ffprobe, or an official FFmpeg .zip archive.');
    } catch (err) {
      fs.rmSync(versionDir, { recursive: true, force: true });
      const msg = err instanceof Error ? err.message : String(err);
      onProgress?.({ sourceId, stage: 'error', percent: 0, message: msg });
      const report = await this.runDoctor();
      return { ok: false, sourceId, message: msg, report };
    }
  }
}
