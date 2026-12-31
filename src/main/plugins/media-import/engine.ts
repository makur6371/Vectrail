import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  MediaImportCapabilities,
  MediaImportEngineId,
  VideoImportLinkRoute,
  VideoImportMedia,
  VideoImportEngineStatus,
  VideoImportPlatform,
} from '../../../shared/mediaImportTypes';
import { FFPROBE_BIN } from '../../engine/ffmpeg';
import { getDurableDataDir } from '../../engine/ffmpeg';
import { detectPythonAndBleak } from '../dji-wireless-import/wifiManager';

const execFileAsync = promisify(execFile);

const PLATFORM_HOSTS: Array<[VideoImportPlatform, RegExp]> = [
  ['douyin', /(?:^|\.)douyin\.com$|(?:^|\.)iesdouyin\.com$/i],
  ['xiaohongshu', /(?:^|\.)xiaohongshu\.com$|(?:^|\.)xhslink\.com$/i],
  ['kuaishou', /(?:^|\.)kuaishou\.com$|(?:^|\.)chenzhongtech\.com$|(?:^|\.)kwai\.com$/i],
  ['bilibili', /(?:^|\.)bilibili\.com$|(?:^|\.)b23\.tv$|(?:^|\.)bili2233\.cn$/i],
  ['youtube', /(?:^|\.)youtube\.com$|(?:^|\.)youtu\.be$/i],
  ['tiktok', /(?:^|\.)tiktok\.com$/i],
  ['instagram', /(?:^|\.)instagram\.com$/i],
  ['twitter', /(?:^|\.)twitter\.com$|(?:^|\.)x\.com$|(?:^|\.)t\.co$/i],
  ['weibo', /(?:^|\.)weibo\.com$|(?:^|\.)weibo\.cn$/i],
  ['wechat_channels', /(?:^|\.)weixin\.qq\.com$/i],
  ['facebook', /(?:^|\.)facebook\.com$|(?:^|\.)fb\.watch$/i],
  ['vimeo', /(?:^|\.)vimeo\.com$/i],
];

const SHORT_LINK_HOSTS = /(?:^|\.)(b23\.tv|bili2233\.cn|xhslink\.com|v\.kuaishou\.com|chenzhongtech\.com|t\.co|fb\.watch)$/i;

export function extractUrls(input: string): string[] {
  const matches = input.match(/https?:\/\/[^\s"'<>）】\]]+/gi) ?? [];
  return [...new Set(matches.map((url) => url.replace(/[),.]+$/, '')))];
}

export function detectPlatform(url: string): VideoImportPlatform {
  try {
    const host = new URL(url).hostname.toLowerCase();
    for (const [platform, pattern] of PLATFORM_HOSTS) {
      if (pattern.test(host)) return platform;
    }
  } catch {
    // Invalid URL falls through.
  }
  return 'generic';
}

export async function expandShortUrl(url: string): Promise<string> {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (!SHORT_LINK_HOSTS.test(host)) return url;
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(12000),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
    });
    await response.body?.cancel().catch(() => undefined);
    return response.url || url;
  } catch {
    return url;
  }
}

export function writableYtDlpBinaryPath(): string {
  const dir = getDurableDataDir('Plugins/media-import/bin');
  return path.join(dir, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
}

export async function getEngineStatus(binary?: string): Promise<VideoImportEngineStatus & { binary: string }> {
  const resolved = binary ?? 'yt-dlp';
  const candidates: string[] = [];
  if (!binary) {
    const userUpdated = writableYtDlpBinaryPath();
    if (fs.existsSync(userUpdated)) candidates.push(userUpdated);
  }
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'yt-dlp.exe'));
  candidates.push(path.resolve(process.cwd(), 'resources', 'ffmpeg', 'yt-dlp.exe'));
  if (binary || process.platform !== 'win32') candidates.push(resolved);
  for (const candidate of candidates) {
    try {
      const { stdout } = await execFileAsync(candidate, ['--version'], {
        windowsHide: true,
        timeout: 6000,
        maxBuffer: 1024 * 1024,
      });
      return { id: 'yt-dlp', available: true, version: stdout.trim(), binary: candidate };
    } catch {
      // Try the next candidate.
    }
  }
  return {
    id: 'yt-dlp',
    available: false,
    binary: resolved,
    error: 'yt-dlp was not found on PATH or in resources/ffmpeg.',
  };
}

export async function updateYtDlpBinary(): Promise<VideoImportEngineStatus & { binary: string }> {
  const assetName = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  const sumsRes = await fetch('https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS', {
    signal: AbortSignal.timeout(30000),
    headers: { 'User-Agent': 'Vectrail/1.3.0' },
  });
  if (!sumsRes.ok) throw new Error(`Failed to fetch yt-dlp SHA2-256SUMS: HTTP ${sumsRes.status}`);
  const sumsText = await sumsRes.text();
  const expectedHash = sumsText
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .find((parts) => parts.length >= 2 && parts[1].replace(/^\*/, '') === assetName)?.[0]
    ?.toLowerCase();
  if (!expectedHash) throw new Error(`Checksum for ${assetName} was not found in SHA2-256SUMS.`);

  const binRes = await fetch(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${assetName}`, {
    signal: AbortSignal.timeout(120000),
    headers: { 'User-Agent': 'Vectrail/1.3.0' },
  });
  if (!binRes.ok) throw new Error(`Failed to download ${assetName}: HTTP ${binRes.status}`);
  const bytes = Buffer.from(await binRes.arrayBuffer());
  const actualHash = crypto.createHash('sha256').update(bytes).digest('hex').toLowerCase();
  if (actualHash !== expectedHash) {
    throw new Error(`SHA-256 mismatch for ${assetName}: expected ${expectedHash}, got ${actualHash}`);
  }

  const target = writableYtDlpBinaryPath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.tmp`;
  fs.writeFileSync(temp, bytes, { mode: 0o755 });
  fs.renameSync(temp, target);
  return getEngineStatus(target);
}

function resolveDtkScript(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'plugins', 'media-import', 'dtk_resolve.py'),
    path.resolve(__dirname, '../../../../plugins/media-import/dtk_resolve.py'),
    process.resourcesPath ? path.join(process.resourcesPath, 'plugins', 'media-import', 'dtk_resolve.py') : null,
  ].filter((candidate): candidate is string => Boolean(candidate));
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

function resolveDtkRoot(): string | null {
  const script = resolveDtkScript();
  return script ? path.dirname(script) : null;
}

const DTK_PYTHON_DEPS = ['httpx', 'pydantic', 'pydantic-settings', 'structlog'];

function dtkVenvPythonPath(): string {
  const target = path.join(getDurableDataDir('Plugins/media-import'), 'dtk-venv');
  return process.platform === 'win32'
    ? path.join(target, 'Scripts', 'python.exe')
    : path.join(target, 'bin', 'python');
}

async function hasDtkPythonModules(pythonExec: string): Promise<boolean> {
  const probe = await execFileAsync(
    pythonExec,
    ['-c', 'import httpx, pydantic, pydantic_settings, structlog'],
    { windowsHide: true, timeout: 20000 }
  ).catch(() => null);
  return Boolean(probe);
}

async function ensureDtkDependencies(pythonPath: string, installIfMissing = true): Promise<string> {
  const venvPython = dtkVenvPythonPath();
  if (fs.existsSync(venvPython) && (await hasDtkPythonModules(venvPython))) {
    return venvPython;
  }
  if (await hasDtkPythonModules(pythonPath)) {
    return pythonPath;
  }
  if (!installIfMissing) {
    throw new Error('DTK Python runtime dependencies (httpx, pydantic, pydantic-settings, structlog) are missing.');
  }
  const target = path.join(getDurableDataDir('Plugins/media-import'), 'dtk-venv');
  if (!fs.existsSync(venvPython)) {
    await execFileAsync(pythonPath, ['-m', 'venv', target], { windowsHide: true, timeout: 120000 });
  }
  await execFileAsync(venvPython, ['-m', 'pip', 'install', '--quiet', '--upgrade', 'pip'], {
    windowsHide: true,
    timeout: 180000,
  });
  await execFileAsync(venvPython, ['-m', 'pip', 'install', '--quiet', ...DTK_PYTHON_DEPS], {
    windowsHide: true,
    timeout: 300000,
  });
  return venvPython;
}

export async function installDtkRuntime(): Promise<VideoImportLinkRoute> {
  const python = await detectPythonAndBleak();
  const pythonPath = python.pythonPath ?? resolvePython();
  if (!pythonPath) {
    throw new Error('Python 3.12+ is required before installing DTK dependencies.');
  }
  await ensureDtkDependencies(pythonPath, true);
  return getDtkRouteStatus();
}

export async function getDtkRouteStatus(installIfMissing = false): Promise<VideoImportLinkRoute> {
  const script = resolveDtkScript();
  const python = await detectPythonAndBleak();
  if (!script) {
    return {
      id: 'dtk-native',
      label: 'DTK native',
      labelZh: 'DTK 本地线路',
      available: false,
      error: 'dtk_resolve.py not found',
      capabilities: ENGINE_CAPABILITIES['dtk-native'],
    };
  }
  if (!python.pythonPath || !python.pythonAvailable) {
    return {
      id: 'dtk-native',
      label: 'DTK native',
      labelZh: 'DTK 本地线路',
      available: false,
      error: 'Python 3.12+ not found',
      capabilities: ENGINE_CAPABILITIES['dtk-native'],
    };
  }
  try {
    const runtime = await ensureDtkDependencies(python.pythonPath, installIfMissing);
    const { stdout } = await execFileAsync(runtime, [script, '--check'], {
      windowsHide: true,
      timeout: 10000,
      maxBuffer: 1024 * 1024,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONPATH: [resolveDtkRoot(), process.env.PYTHONPATH].filter(Boolean).join(';'),
      },
    });
    const status = JSON.parse(stdout.trim().split(/\r?\n/).at(-1) ?? '{}') as { ok?: boolean; version?: string; error?: string };
    if (!status.ok) throw new Error(status.error ?? 'DTK route unavailable');
    return {
      id: 'dtk-native',
      label: 'DTK native',
      labelZh: 'DTK 本地线路',
      available: true,
      version: status.version,
      capabilities: ENGINE_CAPABILITIES['dtk-native'],
    };
  } catch (err) {
    return {
      id: 'dtk-native',
      label: 'DTK native',
      labelZh: 'DTK 本地线路',
      available: false,
      error: err instanceof Error ? err.message : String(err),
      capabilities: ENGINE_CAPABILITIES['dtk-native'],
    };
  }
}

function resolvePython(): string | null {
  const candidates = [process.env.PYTHON, 'python', 'py'];
  for (const candidate of candidates) {
    if (candidate) return candidate;
  }
  return null;
}

export async function resolveDtkMedia(input: string): Promise<VideoImportMedia> {
  const script = resolveDtkScript();
  if (!script) throw new Error('DTK native sidecar is missing.');
  const dtkRoot = resolveDtkRoot();
  const python = await detectPythonAndBleak();
  const pythonPath = python.pythonPath ?? resolvePython();
  if (!pythonPath) throw new Error('Python 3.12+ is required for the DTK native route.');
  const runtime = await ensureDtkDependencies(pythonPath);
  const { stdout } = await execFileAsync(runtime, [script, '--resolve', input], {
    windowsHide: true,
    timeout: 45000,
    maxBuffer: 16 * 1024 * 1024,
    env: {
      ...process.env,
      PYTHONIOENCODING: 'utf-8',
      PYTHONPATH: [dtkRoot, process.env.PYTHONPATH].filter(Boolean).join(';'),
    },
  });
  const lines = stdout.trim().split(/\r?\n/);
  const jsonLine = [...lines].reverse().find((line) => line.startsWith('{'));
  if (!jsonLine) throw new Error(lines.filter(Boolean).at(-1) ?? 'DTK route returned no data.');
  const parsed = JSON.parse(jsonLine) as
    | ({ ok: true } & {
        id: string;
        title: string;
        author: string;
        durationMs: number;
        thumbnail?: string | null;
        formats: Array<{
          id: string;
          label: string;
          url: string;
          height: number;
          width: number;
          size_bytes: number | null;
          watermark: boolean;
        }>;
      })
    | { ok: false; error: string };
  if (!parsed.ok) throw new Error(parsed.error);
  const platform = (parsed as { platform?: string }).platform === 'tiktok' ? 'tiktok' : 'douyin';
  return {
    engine: 'dtk-native',
    platform,
    sourceUrl: input,
    id: parsed.id,
    title: parsed.title,
    description: '',
    author: parsed.author,
    authorId: parsed.id,
    duration: Math.round((parsed.durationMs ?? 0) / 1000),
    thumbnailUrl: parsed.thumbnail ?? undefined,
    formats: parsed.formats
      .filter((format) => !format.watermark)
      .map((format) => ({
        id: format.id,
        label: format.label,
        url: format.url,
        extension: 'mp4',
        height: format.height,
        fps: 0,
        filesize: format.size_bytes,
        filesizeApprox: format.size_bytes,
        hasVideo: true,
        hasAudio: true,
      })),
    subtitles: [],
    gallery: [],
  };
}

const BUGPK_ENDPOINTS: Array<[VideoImportPlatform, string]> = [
  ['douyin', 'douyin'],
  ['kuaishou', 'ksjx'],
  ['bilibili', 'bilibili'],
  ['xiaohongshu', 'xhsjx'],
  ['generic', 'short_videos'],
];

export const ENGINE_CAPABILITIES: Record<MediaImportEngineId, MediaImportCapabilities> = {
  'dtk-native': {
    id: 'dtk-native',
    label: 'DTK native',
    labelZh: 'DTK 本地签名线路',
    license: 'Apache-2.0 (vendored subset)',
    platforms: ['douyin', 'tiktok'],
    supportsBatch: true,
    supportsCookies: false,
    supportsQualitySelection: true,
    supportsGallery: false,
    supportsProgress: true,
    supportsCancel: true,
  },
  'yt-dlp': {
    id: 'yt-dlp',
    label: 'yt-dlp',
    labelZh: 'yt-dlp 本地引擎',
    license: 'Unlicense',
    platforms: [
      'youtube',
      'bilibili',
      'xiaohongshu',
      'douyin',
      'tiktok',
      'instagram',
      'twitter',
      'weibo',
      'facebook',
      'vimeo',
      'generic',
    ],
    supportsBatch: true,
    supportsCookies: true,
    supportsQualitySelection: true,
    supportsGallery: true,
    supportsProgress: true,
    supportsCancel: true,
  },
  bugpk: {
    id: 'bugpk',
    label: 'BugPk public fallback',
    labelZh: 'BugPk 公共兜底线路',
    license: 'Public Web API (Opt-in)',
    platforms: ['kuaishou', 'douyin', 'xiaohongshu', 'bilibili', 'tiktok', 'weibo', 'generic'],
    supportsBatch: true,
    supportsCookies: false,
    supportsQualitySelection: true,
    supportsGallery: true,
    supportsProgress: true,
    supportsCancel: true,
    isPublicFallback: true,
  },
};

// Ordered engine preference per platform. The first engine that resolves wins.
// Only engines proven on real links for that platform are listed first; the
// rest stay as fallbacks so a platform outage degrades instead of breaking.
export const PLATFORM_ROUTES: Record<VideoImportPlatform, MediaImportEngineId[]> = {
  douyin: ['dtk-native', 'bugpk', 'yt-dlp'],
  tiktok: ['yt-dlp', 'dtk-native', 'bugpk'],
  xiaohongshu: ['yt-dlp', 'bugpk'],
  bilibili: ['yt-dlp', 'bugpk'],
  kuaishou: ['bugpk', 'yt-dlp'],
  youtube: ['yt-dlp'],
  weibo: ['yt-dlp'],
  instagram: ['yt-dlp'],
  twitter: ['yt-dlp'],
  facebook: ['yt-dlp'],
  vimeo: ['yt-dlp'],
  wechat_channels: ['yt-dlp'],
  generic: ['yt-dlp', 'bugpk'],
};

function bugPkUrl(url: string, endpoint: string): string {
  return `https://api.bugpk.com/api/${endpoint}?url=${encodeURIComponent(url)}`;
}

async function requestJson(url: string, signal?:AbortSignal): Promise<unknown> {
  for (let attempt = 0; attempt < 3; attempt++) {
    signal?.throwIfAborted();
    try {
      const response = await fetch(url, {
        signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(45000)]) : AbortSignal.timeout(45000),
        headers: { Accept: 'application/json', 'User-Agent': 'Vectrail/1.3.0' },
      });
      if (!response.ok) throw new Error(`BugPk HTTP ${response.status}`);
      return (await response.json()) as unknown;
    } catch (err) {
      if (attempt === 2 || signal?.aborted) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
    }
  }
  throw new Error('BugPk request failed');
}

export async function resolveBugPkMedia(url: string, signal?:AbortSignal, readJson: (url:string,signal?:AbortSignal)=>Promise<unknown> = requestJson): Promise<VideoImportMedia> {
  const platform = detectPlatform(url);
  const endpoint =
    BUGPK_ENDPOINTS.find(([candidate]) => candidate === platform)?.[1] ??
    BUGPK_ENDPOINTS.at(-1)![1];
  const payload = (await readJson(bugPkUrl(url, endpoint),signal)) as {
    code?: number;
    msg?: string;
    data?: {
      title?: string;
      desc?: string;
      cover?: string;
      author?: string | { name?: string };
      user?: { name?: string };
      url?: string;
      duration?: number;
      quality?: string;
      width?: number;
      height?: number;
      size?: number;
      video_backup?: Array<{ url?: string; quality?: string; height?: number; width?: number; size?: number }>;
      images?: string[];
      music?: { url?: string };
      videos?: Array<{ url?: string; duration?: number }>;
      extra?: { aweme_id?: string };
    };
  };
  if (payload.code !== 200 || !payload.data) {
    throw new Error(payload.msg || `BugPk returned code ${payload.code}`);
  }
  const data = payload.data;
  const formats = [] as VideoImportMedia['formats'];
  if (data.url) {
    formats.push({
      id: 'original',
      url: data.url,
      label: data.quality ? `${data.quality} (${data.height ?? 0}p)` : 'Original',
      extension: 'mp4',
      height: data.height ?? 0,
      fps: 0,
      filesize: data.size ?? null,
      filesizeApprox: data.size ?? null,
      hasVideo: true,
      hasAudio: true,
    });
  }
  for (const [index, backup] of (data.video_backup ?? []).entries()) {
    if (!backup.url) continue;
    formats.push({
      id: `backup-${index}`,
      url: backup.url,
      label: backup.quality ?? 'Backup',
      extension: 'mp4',
      height: backup.height ?? 0,
      fps: 0,
      filesize: backup.size ?? null,
      filesizeApprox: backup.size ?? null,
      hasVideo: true,
      hasAudio: true,
    });
  }
  for (const [index, video] of (data.videos ?? []).entries()) {
    if (!video.url) continue;
    formats.push({
      id: `bilibili-${index}`,
      url: video.url,
      label: `Part ${index + 1}`,
      extension: 'mp4',
      height: data.height ?? 0,
      fps: 0,
      filesize: null,
      filesizeApprox: null,
      hasVideo: true,
      hasAudio: true,
    });
  }
  const gallery = (data.images ?? []).filter((item): item is string => typeof item === 'string' && item.startsWith('http'));
  if (formats.length === 0 && gallery.length > 0) {
    formats.push({
      id: 'gallery',
      url: gallery[0],
      label: `图文相册 (${gallery.length} 张)`,
      extension: 'jpg',
      height: 0,
      fps: 0,
      filesize: null,
      filesizeApprox: null,
      hasVideo: false,
      hasAudio: false,
    });
  }
  if (formats.length === 0) throw new Error('BugPk response contained no downloadable media.');
  const authorName =
    typeof data.author === 'string'
      ? data.author
      : data.author?.name ?? data.user?.name ?? '';
  const pathId = (() => {
    try {
      const seg = new URL(url).pathname.split('/').filter(Boolean).at(-1);
      return seg || Date.now().toString();
    } catch {
      return Date.now().toString();
    }
  })();
  return {
    engine: 'bugpk',
    platform,
    sourceUrl: url,
    id: data.extra?.aweme_id ?? pathId,
    title: data.title ?? 'Untitled media',
    description: data.desc ?? '',
    author: authorName,
    authorId: '',
    duration: Math.round(data.duration ?? (data as { videos?: Array<{ duration?: number }> }).videos?.at(0)?.duration ?? 0),
    thumbnailUrl: data.cover,
    formats,
    subtitles: [],
    gallery,
  };
}

export function ytDlpArguments(url: string, cookiesFilePath?: string): string[] {
  return [
    '--dump-single-json',
    '--no-warnings',
    '--no-playlist',
    '--no-check-certificates',
    '--socket-timeout',
    '20',
    '--retries',
    '3',
    ...(cookiesFilePath && fs.existsSync(cookiesFilePath) ? ['--cookies', cookiesFilePath] : []),
    url,
  ];
}

export async function resolveMedia(binary: string, url: string, cookiesFilePath?: string): Promise<VideoImportMedia> {
  const { stdout } = await execFileAsync(binary, ytDlpArguments(url, cookiesFilePath), {
    windowsHide: true,
    timeout: 45000,
    maxBuffer: 32 * 1024 * 1024,
  });
  const info = JSON.parse(stdout) as {
    id?: string;
    display_id?: string;
    title?: string;
    description?: string;
    uploader?: string;
    uploader_id?: string;
    duration?: number;
    thumbnail?: string;
    extractor_key?: string;
    formats?: Array<{
      format_id?: string;
      format_note?: string;
      ext?: string;
      height?: number;
      fps?: number;
      filesize?: number | null;
      filesize_approx?: number | null;
      vcodec?: string;
      acodec?: string;
      protocol?: string;
    }>;
    subtitles?: Record<string, Array<{ url?: string; ext?: string }>>;
    automatic_captions?: Record<string, Array<{ url?: string; ext?: string }>>;
    thumbnails?: Array<{ url?: string }>;
    gallery?: string[];
    entries?: unknown[];
  };
  if (!info.id && Array.isArray(info.entries)) {
    throw new Error('Playlist imports are not supported in this preview; paste an individual video link.');
  }
  const platform = detectPlatform(url);
  const formats = (info.formats ?? [])
    .filter((format) => format.vcodec !== 'none' || format.acodec !== 'none')
    .filter((format) => format.protocol !== 'm3u8_native')
    .map((format) => ({
      id: String(format.format_id ?? format.ext ?? 'auto'),
      label:
        format.format_note ??
        (format.height ? `${format.height}p` : format.vcodec !== 'none' ? 'Video' : 'Audio'),
      extension: format.ext ?? 'mp4',
      height: format.height ?? 0,
      fps: format.fps ?? 0,
      filesize: format.filesize ?? null,
      filesizeApprox: format.filesize_approx ?? null,
      hasVideo: format.vcodec !== 'none',
      hasAudio: format.acodec !== 'none',
    }));
  return {
    engine: info.extractor_key ?? 'yt-dlp',
    platform,
    sourceUrl: url,
    id: String(info.id ?? info.display_id ?? Date.now()),
    title: info.title ?? 'Untitled media',
    description: info.description ?? '',
    author: info.uploader ?? '',
    authorId: info.uploader_id ?? '',
    duration: info.duration ?? 0,
    thumbnailUrl: info.thumbnail ?? info.thumbnails?.at(-1)?.url,
    formats: formats.sort((a, b) => b.height - a.height || Number(b.hasAudio) - Number(a.hasAudio)),
    subtitles: [
      ...Object.entries(info.subtitles ?? {}).flatMap(([language, tracks]) =>
        tracks.filter((t) => t.url).map((t) => ({ language, url: t.url!, automatic: false }))
      ),
      ...Object.entries(info.automatic_captions ?? {}).flatMap(([language, tracks]) =>
        tracks.filter((t) => t.url).map((t) => ({ language, url: t.url!, automatic: true }))
      ),
    ],
    gallery: info.gallery ?? [],
  };
}

export interface DownloadHandle {
  cancel(): void;
  promise: Promise<void>;
}

export function createDownload(
  binary: string,
  url: string,
  formatId: string,
  outputTemplate: string,
  onProgress: (downloaded: number, total: number | null, speed: number) => void,
  onLog: (line: string) => void,
  cookiesFilePath?: string
): DownloadHandle {
  const formatSelector =
    formatId.includes('+') || formatId.includes('/') ? formatId : `${formatId}+bestaudio/${formatId}/best`;
  const args = [
    '--newline',
    '--no-warnings',
    '--no-playlist',
    '--no-part',
    '--concurrent-fragments',
    '4',
    '--retries',
    '5',
    ...(cookiesFilePath && fs.existsSync(cookiesFilePath) ? ['--cookies', cookiesFilePath] : []),
    '--format',
    formatSelector,
    '--merge-output-format',
    'mp4',
    '--ffmpeg-location',
    path.dirname(FFPROBE_BIN),
    '--progress-template',
    'download:VECTRAIL %(progress.downloaded_bytes)s %(progress.total_bytes_estimate)s %(progress.speed)s',
    '-o',
    outputTemplate,
    url,
  ];
  const child = spawn(binary, args, { windowsHide: true });
  let cancelled = false;
  const promise = new Promise<void>((resolve, reject) => {
    const handleData = (chunk: Buffer | string) => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      for (const line of text.split(/\r?\n|\r/)) {
        if (!line) continue;
        if (line.startsWith('VECTRAIL ')) {
          const [, downloaded, total, speed] = line.split(/\s+/);
          onProgress(Number(downloaded) || 0, Number(total) || null, Number(speed) || 0);
        } else {
          onLog(line);
        }
      }
    };
    child.stdout.on('data', handleData);
    child.stderr.on('data', handleData);
    child.on('error', reject);
    child.on('close', (code) => {
      if (cancelled) reject(new Error('Cancelled'));
      else if (code === 0) resolve();
      else reject(new Error(`yt-dlp exited with code ${code}`));
    });
  });
  return {
    cancel: () => {
      cancelled = true;
      child.kill();
    },
    promise,
  };
}

export function defaultDownloadDirectory(): string {
  const homeVideos = path.join(os.homedir(), 'Videos', 'Vectrail', 'WebImport');
  fs.mkdirSync(homeVideos, { recursive: true });
  return homeVideos;
}
