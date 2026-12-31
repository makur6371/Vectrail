import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { MediaAsset, MediaKind } from '../../shared/types';
import { newId, standardFPS } from '../../shared/project';
import {processProfile} from '../storage/profileActivation';

const execFileAsync = promisify(execFile);

export function resolveVectrailAppDataRoot(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir()
): string {
  if (platform === 'win32') {
    const appData = env.APPDATA ?? path.join(homeDir, 'AppData', 'Roaming');
    return path.join(appData, 'Vectrail');
  }
  if (platform === 'darwin') {
    return path.join(homeDir, 'Library', 'Application Support', 'Vectrail');
  }
  const xdgData = env.XDG_DATA_HOME?.trim() || path.join(homeDir, '.local', 'share');
  return path.join(xdgData, 'Vectrail');
}

export function activeDataProfile(){return processProfile(resolveVectrailAppDataRoot(),process.env.VECTRAIL_CACHE_DIR??process.env.EDITROOM_CACHE_DIR);}

export function resolveAppDataRoot(): string {
  const override = process.env.VECTRAIL_CACHE_DIR ?? process.env.EDITROOM_CACHE_DIR;
  return processProfile(resolveVectrailAppDataRoot(),override).dataRoot;
}

function readManagedToolchainBinDir(): { mode?: string; binDir?: string } | undefined {
  try {
    const activeFile = path.join(resolveAppDataRoot(), 'Toolchain', 'ffmpeg', 'active.json');
    if (!fs.existsSync(activeFile)) return undefined;
    return JSON.parse(fs.readFileSync(activeFile, 'utf8')) as { mode?: string; binDir?: string };
  } catch {
    return undefined;
  }
}

export function findFfmpegBinary(name: 'ffmpeg' | 'ffprobe',includeManaged=true): string {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const candidates: string[] = [];
  const active = includeManaged?readManagedToolchainBinDir():undefined;
  if (active?.mode !== 'system' && active?.binDir) {
    candidates.push(path.join(active.binDir, exe));
  }
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'ffmpeg', exe));
  }
  candidates.push(path.resolve(process.cwd(), 'resources', 'ffmpeg', exe));

  const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  if (active?.mode === 'system') {
    for (const d of pathDirs) {
      const p = path.join(d, exe);
      if (fs.existsSync(p)) return p;
    }
  } else {
    for (const d of pathDirs) {
      candidates.push(path.join(d, exe));
    }
  }

  if (process.platform === 'darwin') {
    candidates.push(path.join('/opt/homebrew/bin', exe), path.join('/usr/local/bin', exe));
  } else if (process.platform === 'linux') {
    candidates.push(path.join('/usr/bin', exe), path.join('/usr/local/bin', exe));
  }

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
    const wingetBase = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    if (fs.existsSync(wingetBase)) {
      try {
        for (const pkg of fs.readdirSync(wingetBase)) {
          if (!pkg.toLowerCase().includes('ffmpeg')) continue;
          const pkgDir = path.join(wingetBase, pkg);
          for (const sub of fs.readdirSync(pkgDir)) {
            const bin = path.join(pkgDir, sub, 'bin', exe);
            if (fs.existsSync(bin)) candidates.push(bin);
          }
        }
      } catch {
        // ignore scanning errors
      }
    }
  }
  if (active?.mode === 'system') {
    const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
    for (const d of pathDirs) {
      const p = path.join(d, exe);
      if (fs.existsSync(p)) return p;
    }
  }
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return exe;
}

export let FFMPEG_BIN = findFfmpegBinary('ffmpeg',false);
export let FFPROBE_BIN = findFfmpegBinary('ffprobe',false);

export function refreshFfmpegBinaries(): { ffmpegPath: string; ffprobePath: string } {
  FFMPEG_BIN = findFfmpegBinary('ffmpeg');
  FFPROBE_BIN = findFfmpegBinary('ffprobe');
  cachedEncoders = undefined;
  filterFlagCache = undefined;
  ffmpegFilterListCache = undefined;
  return { ffmpegPath: FFMPEG_BIN, ffprobePath: FFPROBE_BIN };
}

export interface FfmpegStatus {
  available: boolean;
  ffmpegPath: string;
  ffprobePath: string;
  version?: string;
  canWinget: boolean;
}

function findWingetBin(): string | undefined {
  if (process.platform !== 'win32') return undefined;
  const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
  const candidate = path.join(localAppData, 'Microsoft', 'WindowsApps', 'winget.exe');
  if (fs.existsSync(candidate)) return candidate;
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    const p = path.join(d, 'winget.exe');
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

export async function getFfmpegStatus(): Promise<FfmpegStatus> {
  refreshFfmpegBinaries();
  const canWinget = Boolean(findWingetBin());
  try {
    const { stdout } = await execFileAsync(FFMPEG_BIN, ['-version'], { windowsHide: true, timeout: 6000 });
    const firstLine = stdout.split(/\r?\n/)[0]?.trim();
    return {
      available: true,
      ffmpegPath: FFMPEG_BIN,
      ffprobePath: FFPROBE_BIN,
      version: firstLine || 'FFmpeg ready',
      canWinget,
    };
  } catch {
    return {
      available: false,
      ffmpegPath: FFMPEG_BIN,
      ffprobePath: FFPROBE_BIN,
      canWinget,
    };
  }
}

let ffmpegFilterListCache: Set<string> | undefined;

/**
 * Names of the filters the active FFmpeg binary actually provides.
 *
 * Capability must be probed from the live binary, never inferred from the
 * version string: e.g. the ffmpeg-static linux-x64 build is FFmpeg 7.0.2 and
 * ships without libfreetype, so it has no `drawtext` filter and any timeline
 * containing a text clip fails to export.
 */
export async function getFfmpegFilterNames(): Promise<Set<string>> {
  if (ffmpegFilterListCache) return ffmpegFilterListCache;
  try {
    const { stdout } = await execFileAsync(FFMPEG_BIN, ['-hide_banner', '-filters'], {
      windowsHide: true,
      timeout: 8000,
    });
    const names = new Set<string>();
    for (const line of stdout.split(/\r?\n/)) {
      // Filter lines look like: " T.C drawtext   V->V   Draw text ...".
      const match = /^\s*[TSC.]+\s+([A-Za-z0-9_]+)\s/.exec(line);
      if (match) names.add(match[1]);
    }
    ffmpegFilterListCache = names;
  } catch {
    ffmpegFilterListCache = new Set<string>();
  }
  return ffmpegFilterListCache;
}

export async function hasFfmpegFilter(name: string): Promise<boolean> {
  const names = await getFfmpegFilterNames();
  return names.has(name);
}

export function resetFfmpegFilterCache(): void {
  ffmpegFilterListCache = undefined;
}

export async function installFfmpegWithWinget(): Promise<{ ok: boolean; message: string; status: FfmpegStatus }> {
  const winget = findWingetBin();
  if (!winget) {
    const status = await getFfmpegStatus();
    return {
      ok: false,
      message: 'WinGet is not available on this system. Install FFmpeg manually and add it to PATH.',
      status,
    };
  }
  try {
    await execFileAsync(
      winget,
      ['install', '--id', 'Gyan.FFmpeg', '-e', '--accept-package-agreements', '--accept-source-agreements'],
      { windowsHide: true, timeout: 300000 }
    );
    const status = await getFfmpegStatus();
    return {
      ok: status.available,
      message: status.available ? 'FFmpeg installed successfully.' : 'WinGet finished, please restart Vectrail to refresh PATH.',
      status,
    };
  } catch (err) {
    const status = await getFfmpegStatus();
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
      status,
    };
  }
}

/** Durable user records must never silently fork into the generic temp/cache
 * fallback. Existing app-data paths remain byte-for-byte compatible. */
export function getDurableDataDir(sub: string): string {
  try {
    const dir = path.join(resolveAppDataRoot(), sub);
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.statSync(dir).isDirectory()) throw new Error('Not a directory');
    return dir;
  } catch {
    throw new Error('Vectrail user data directory is unavailable. Check storage permissions and space; existing data was not replaced.');
  }
}

export function getCacheDir(sub: string): string {
  const override = process.env.VECTRAIL_CACHE_DIR ?? process.env.EDITROOM_CACHE_DIR;
  if (override) {
    const dir = path.join(override, sub);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  const primary = path.join(resolveAppDataRoot(), sub);
  try {
    fs.mkdirSync(primary, { recursive: true });
    return primary;
  } catch {
    const fallback = path.join(os.tmpdir(), 'Vectrail', sub);
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

export function fileHashKey(filePath: string): string {
  let stamp = filePath;
  try {
    const st = fs.statSync(filePath);
    stamp = `${filePath}|${st.size}|${st.mtimeMs}`;
  } catch {
    // fallback to path
  }
  return crypto.createHash('sha1').update(stamp).digest('hex').slice(0, 16);
}

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.tiff', '.tif']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.wma']);
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.m4v', '.mkv', '.webm', '.avi', '.wmv', '.ts', '.mts', '.m2ts']);

export function isSupportedMediaFile(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return VIDEO_EXTS.has(ext) || AUDIO_EXTS.has(ext) || IMAGE_EXTS.has(ext);
}

export function collectMediaFiles(inputPaths: string[]): Array<{ path: string; folder?: string }> {
  const results: Array<{ path: string; folder?: string }> = [];
  const seen = new Set<string>();

  const walkDir = (dirPath: string, rootName: string, relDir: string) => {
    const entries = fs
      .readdirSync(dirPath, { withFileTypes: true })
      .filter((e) => !e.name.startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isFile() && isSupportedMediaFile(full)) {
        const resolved = path.resolve(full);
        if (seen.has(resolved)) continue;
        seen.add(resolved);
        const folder = relDir ? `${rootName}/${relDir}` : rootName;
        results.push({ path: resolved, folder });
      }
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        walkDir(path.join(dirPath, entry.name), rootName, relDir ? `${relDir}/${entry.name}` : entry.name);
      }
    }
  };

  for (const raw of inputPaths) {
    const resolved = path.resolve(raw);
    if (!fs.existsSync(resolved)) continue;
    const st = fs.statSync(resolved);
    if (st.isDirectory()) {
      walkDir(resolved, path.basename(resolved), '');
    } else if (st.isFile()) {
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      results.push({ path: resolved });
    }
  }
  return results;
}

export async function probeMediaAsset(filePath: string): Promise<MediaAsset> {
  const resolved = path.resolve(filePath);
  const ext = path.extname(resolved).toLowerCase();
  const name = path.basename(resolved);
  if (IMAGE_EXTS.has(ext)) {
    const { stdout } = await execFileAsync(
      FFPROBE_BIN,
      ['-v', 'quiet', '-print_format', 'json', '-show_streams', resolved],
      { windowsHide: true }
    );
    const info = JSON.parse(stdout) as { streams?: Array<{ width?: number; height?: number; pix_fmt?: string }> };
    const vs = info.streams?.[0];
    // Preserve explicit still-image alpha metadata for native cutout overlays.
    const imagePixFmt = (vs?.pix_fmt ?? '').toLowerCase();
    const hasImageAlpha = /^(?:yuva|gbrap|rgba|bgra|argb|abgr|ya8|ya16)/.test(imagePixFmt);
    return {
      id: newId(),
      path: resolved,
      name,
      kind: 'image',
      duration: 5,
      width: vs?.width ?? 1920,
      height: vs?.height ?? 1080,
      fps: 30,
      hasAudio: false,
      ...(hasImageAlpha ? { hasAlpha: true } : {}),
    };
  }

  const { stdout } = await execFileAsync(
    FFPROBE_BIN,
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', resolved],
    { windowsHide: true }
  );
  const info = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      duration?: string;
      nb_frames?: string;
      pix_fmt?: string;
      tags?: Record<string, string>;
    }>;
  };
  const streams = info.streams ?? [];
  const vStream = streams.find((s) => s.codec_type === 'video');
  const aStream = streams.find((s) => s.codec_type === 'audio');
  const vPixFmt = (vStream?.pix_fmt ?? '').toLowerCase();
  const alphaTag = (vStream?.tags?.alpha_mode ?? vStream?.tags?.ALPHA_MODE ?? '').trim().toLowerCase();
  const hasAlpha =
    vPixFmt.startsWith('yuva') || vPixFmt === 'rgba' || vPixFmt === 'bgra' || alphaTag === '1' || alphaTag === 'true';
  const kind: MediaKind = vStream && !AUDIO_EXTS.has(ext) ? 'video' : 'audio';
  // A container can outlive its picture stream (e.g. an AAC tail).
  // Using that longer duration for the visual clip creates black frames at cuts.
  const positive = (value?: string): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  };
  const taggedDuration = (stream?: (typeof streams)[number]): number => {
    const tag = Object.entries(stream?.tags ?? {}).find(([key]) => key.toUpperCase() === 'DURATION')?.[1];
    const match = tag?.match(/^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/);
    return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : 0;
  };
  const streamDuration = (stream?: (typeof streams)[number]) =>
    positive(stream?.duration) || taggedDuration(stream);
  const rate = (value?: string): number => {
    const [num, den] = (value ?? '').split('/').map(Number);
    return Number.isFinite(num) && num > 0 && Number.isFinite(den) && den > 0 ? num / den : 0;
  };
  const averageFps = rate(vStream?.avg_frame_rate);
  const rawFps = averageFps || rate(vStream?.r_frame_rate);
  const fps = rawFps > 0 ? standardFPS(rawFps) : 30;
  const frames = positive(vStream?.nb_frames);
  const framesDuration = averageFps > 0 && frames > 0 ? frames / averageFps : 0;
  const formatDuration = positive(info.format?.duration);
  // Preserve video stream length; linked audio deliberately shares the visual clip's duration.
  const duration = (kind === 'video'
    ? streamDuration(vStream) || framesDuration || formatDuration || streamDuration(aStream)
    : formatDuration || streamDuration(aStream) || streamDuration(vStream)) || 1;

  return {
    id: newId(),
    path: resolved,
    name,
    kind,
    duration,
    width: vStream?.width ?? 0,
    height: vStream?.height ?? 0,
    fps,
    hasAudio: Boolean(aStream),
    ...(hasAlpha ? { hasAlpha: true } : {}),
  };
}

export interface WaveformData {
  peaksPerSecond: number;
  peaks: number[];
}

export async function extractWaveform(filePath: string, peaksPerSecond = 120, signal?: AbortSignal): Promise<WaveformData> {
  signal?.throwIfAborted();
  const cacheFile = path.join(getCacheDir('Waveforms'), `${fileHashKey(filePath)}-${peaksPerSecond}.json`);
  if (fs.existsSync(cacheFile)) {
    try {
      return JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as WaveformData;
    } catch {
      // re-extract
    }
  }

  const sampleRate = 8000;
  const samplesPerPeak = Math.max(1, Math.floor(sampleRate / peaksPerSecond));
  const pcm = await runFfmpegBuffer([
    '-v',
    'error',
    '-i',
    filePath,
    '-vn',
    '-ac',
    '1',
    '-ar',
    String(sampleRate),
    '-f',
    'f32le',
    'pipe:1',
  ], signal);
  signal?.throwIfAborted();

  const floats = new Float32Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 4));
  const peaks: number[] = [];
  for (let i = 0; i < floats.length; i += samplesPerPeak) {
    let mx = 0;
    const end = Math.min(floats.length, i + samplesPerPeak);
    for (let j = i; j < end; j++) {
      const v = Math.abs(floats[j]);
      if (v > mx) mx = v;
    }
    peaks.push(Math.round(Math.min(1, mx) * 1000) / 1000);
  }
  const out: WaveformData = { peaksPerSecond, peaks };
  try {
    fs.writeFileSync(cacheFile, JSON.stringify(out), 'utf8');
  } catch {
    // ignore cache write failure
  }
  return out;
}

export function runFfmpegBuffer(args: string[], signal?: AbortSignal, timeoutMs?: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const child = spawn(FFMPEG_BIN, args, { windowsHide: true });
    const chunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let errBytes = 0;
    let stopped: Error | undefined;
    let killTimer: NodeJS.Timeout | undefined;
    let timeout: NodeJS.Timeout | undefined;
    const stop = (reason: Error) => {
      if (stopped) return;
      stopped = reason;
      chunks.length = 0;
      child.kill();
      killTimer = setTimeout(() => child.kill('SIGKILL'), 2000);
      killTimer.unref();
    };
    const abort = () => stop(new Error('FFmpeg task cancelled.'));
    const cleanup = () => {
      signal?.removeEventListener('abort', abort);
      if (timeout) clearTimeout(timeout);
      if (killTimer) clearTimeout(killTimer);
    };
    signal?.addEventListener('abort', abort, { once: true });
    if (timeoutMs) { timeout = setTimeout(() => stop(new Error('FFmpeg task timed out.')), timeoutMs); timeout.unref(); }
    child.stdout.on('data', (d: Buffer) => { if (!stopped) chunks.push(d); });
    child.stderr.on('data', (d: Buffer) => {
      // Keep bounded diagnostics rather than retaining an unlimited log.
      if (errBytes < 65536) { const clipped = d.subarray(0, 65536 - errBytes); errChunks.push(clipped); errBytes += clipped.length; }
    });
    child.on('error', (err) => { cleanup(); reject(err); });
    child.on('close', (code) => {
      cleanup();
      if (stopped) reject(stopped);
      else if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(Buffer.concat(errChunks).toString('utf8') || `ffmpeg exited ${code}`));
    });
  });
}

export async function extractFrameJpeg(
  filePath: string,
  timeSec: number,
  maxSide = 640,
  signal?: AbortSignal
): Promise<Buffer> {
  const args = [
    '-v',
    'error',
    '-ss',
    Math.max(0, timeSec).toFixed(3),
    '-i',
    filePath,
    '-frames:v',
    '1',
    '-vf',
    `scale='min(${maxSide},iw)':'min(${maxSide},ih)':force_original_aspect_ratio=decrease`,
    '-f',
    'image2',
    '-vcodec',
    'mjpeg',
    'pipe:1',
  ];
  return runFfmpegBuffer(args, signal);
}

export async function extractThumbnailStrip(
  asset: MediaAsset,
  count = 8,
  signal?: AbortSignal
): Promise<string[]> {
  signal?.throwIfAborted();
  if (asset.kind === 'audio') return [];
  const cacheDir = path.join(getCacheDir('Thumbs'), `${fileHashKey(asset.path)}-${count}`);
  fs.mkdirSync(cacheDir, { recursive: true });
  const files: string[] = [];
  const times =
    asset.kind === 'image'
      ? [0]
      : Array.from({ length: count }, (_, i) => ((i + 0.5) / count) * Math.max(0.1, asset.duration));

  for (let i = 0; i < times.length; i++) {
    signal?.throwIfAborted();
    const outPath = path.join(cacheDir, `f${i}.jpg`);
    if (!fs.existsSync(outPath)) {
      try {
        const buf = await extractFrameJpeg(asset.path, times[i], 240, signal);
        signal?.throwIfAborted();
        fs.writeFileSync(outPath, buf);
      } catch {
        signal?.throwIfAborted();
        continue;
      }
    }
    if (fs.existsSync(outPath)) {
      const b64 = fs.readFileSync(outPath).toString('base64');
      files.push(`data:image/jpeg;base64,${b64}`);
    }
  }
  return files;
}

const WIN_FONT_MAP: Record<string, string[]> = {
  'microsoft yahei': ['msyhbd.ttc', 'msyh.ttc'],
  simhei: ['simhei.ttf'],
  'segoe ui': ['segoeuib.ttf', 'segoeui.ttf'],
  arial: ['arialbd.ttf', 'arial.ttf'],
  georgia: ['georgiab.ttf', 'georgia.ttf'],
  consolas: ['consolab.ttf', 'consola.ttf'],
  impact: ['impact.ttf'],
  'times new roman': ['timesbd.ttf', 'times.ttf'],
};

export function getDrawtextFontCandidates(
  text: string,
  fontName?: string,
  bold = false,
  platform: NodeJS.Platform = process.platform
): string[] {
  const hasNonAscii = /[^\x00-\x7F]/.test(text);
  if (platform === 'win32') {
    const winPreferred: string[] = [];
    if (fontName) {
      const mapped = WIN_FONT_MAP[fontName.trim().toLowerCase()];
      if (mapped) {
        const ordered = bold ? mapped : [...mapped].reverse();
        ordered.forEach((f) => winPreferred.push(path.join('C:\\Windows\\Fonts', f)));
      }
    }
    return hasNonAscii
      ? [
          ...winPreferred,
          'C:\\Windows\\Fonts\\msyh.ttc',
          'C:\\Windows\\Fonts\\simhei.ttf',
          'C:\\Windows\\Fonts\\segoeui.ttf',
          'C:\\Windows\\Fonts\\arial.ttf',
        ]
      : [
          ...winPreferred,
          'C:\\Windows\\Fonts\\segoeui.ttf',
          'C:\\Windows\\Fonts\\arial.ttf',
          'C:\\Windows\\Fonts\\msyh.ttc',
        ];
  }
  if (platform === 'darwin') {
    return hasNonAscii
      ? [
          '/System/Library/Fonts/PingFang.ttc',
          '/System/Library/Fonts/STHeiti Medium.ttc',
          '/System/Library/Fonts/STHeiti Light.ttc',
          '/System/Library/Fonts/Hiragino Sans GB.ttc',
          '/Library/Fonts/Arial Unicode.ttf',
          '/System/Library/Fonts/Helvetica.ttc',
        ]
      : [
          '/System/Library/Fonts/SFNS.ttf',
          '/System/Library/Fonts/HelveticaNeue.ttc',
          '/System/Library/Fonts/Helvetica.ttc',
          '/System/Library/Fonts/PingFang.ttc',
        ];
  }
  return hasNonAscii
    ? [
        '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
        '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc',
        '/usr/share/fonts/truetype/noto/NotoSansSC-Regular.ttf',
        '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
        '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
      ]
    : [
        '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
        '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
        '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
        '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc',
      ];
}

export function resolveDrawtextFontPath(
  text: string,
  fontName?: string,
  bold = false,
  platform: NodeJS.Platform = process.platform,
  existsFn: (p: string) => boolean = fs.existsSync
): string | undefined {
  const candidates = getDrawtextFontCandidates(text, fontName, bold, platform);
  return candidates.find((p) => existsFn(p));
}

/**
 * Resolves an explicit fontfile option for FFmpeg `drawtext` so Windows builds never rely on Fontconfig.
 */
export function resolveDrawtextFontOption(text: string, fontName?: string, bold = false): string {
  const fontPath = resolveDrawtextFontPath(text, fontName, bold);
  if (fontPath) {
    const escaped = fontPath.replace(/\\/g, '/').replace(':', '\\:');
    return `:fontfile='${escaped}'`;
  }
  return '';
}

export async function buildContactSheet(
  asset: MediaAsset,
  frames = 6,
  explicitTimes?: number[]
): Promise<{ dataUrl: string; base64: string; times: number[] } | undefined> {
  if (asset.kind === 'audio') return undefined;
  const clampedFrames = Math.min(12, Math.max(1, frames));
  if (asset.kind === 'image') {
    const buf = await extractFrameJpeg(asset.path, 0, 720);
    const base64 = buf.toString('base64');
    return { dataUrl: `data:image/jpeg;base64,${base64}`, base64, times: [0] };
  }

  const times = explicitTimes?.length
    ? explicitTimes.slice(0, 12).map((t) => Math.min(Math.max(0, t), Math.max(0, asset.duration - 0.05)))
    : Array.from({ length: clampedFrames }, (_, i) => ((i + 0.5) / clampedFrames) * asset.duration);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-sheet-'));
  try {
    const inputs: string[] = [];
    for (let i = 0; i < times.length; i++) {
      const fPath = path.join(tmpDir, `t${i}.jpg`);
      const buf = await extractFrameJpeg(asset.path, times[i], 360);
      fs.writeFileSync(fPath, buf);
      inputs.push(fPath);
    }
    if (!inputs.length) return undefined;
    const cols = Math.min(3, inputs.length);
    const rows = Math.ceil(inputs.length / cols);
    const args: string[] = ['-v', 'error'];
    for (const p of inputs) args.push('-i', p);
    const tileChains = inputs.map((_, idx) => {
      const label = `#${idx + 1} ${times[idx].toFixed(1)}s`.replace(/:/g, '\\:');
      const fontOpt = resolveDrawtextFontOption(label, undefined, true);
      return `[${idx}:v]scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2:color=#111111,drawtext=text='${label}'${fontOpt}:x=8:y=8:fontsize=15:fontcolor=white:box=1:boxcolor=black@0.68:boxborderw=4[v${idx}]`;
    });
    const stackInputs = inputs.map((_, idx) => `[v${idx}]`).join('');
    const stackLayout = Array.from(
      { length: inputs.length },
      (_, idx) => `${(idx % cols) * 320}_${Math.floor(idx / cols) * 180}`
    ).join('|');
    const filter =
      inputs.length === 1
        ? `${tileChains[0].replace('[v0]', '[out]')}`
        : `${tileChains.join(';')};${stackInputs}xstack=inputs=${inputs.length}:layout=${stackLayout}[out]`;
    args.push('-filter_complex', filter, '-map', '[out]', '-frames:v', '1', '-f', 'image2', '-vcodec', 'mjpeg', 'pipe:1');
    const buf = await runFfmpegBuffer(args);
    const base64 = buf.toString('base64');
    void rows;
    return { dataUrl: `data:image/jpeg;base64,${base64}`, base64, times };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

let cachedEncoders: { h264: string; hevc: string } | undefined;

async function canOpenEncoder(encoder: string): Promise<boolean> {
  try {
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=256x256:r=30:d=0.05',
        '-frames:v',
        '1',
        '-pix_fmt',
        'yuv420p',
        '-c:v',
        encoder,
        '-f',
        'null',
        '-',
      ],
      { windowsHide: true, timeout: 5000 }
    );
    return true;
  } catch {
    return false;
  }
}

export function hardwareEncoderCandidates(
  platform: NodeJS.Platform = process.platform
): { h264: string[]; hevc: string[] } {
  if (platform === 'darwin') {
    return { h264: ['h264_videotoolbox'], hevc: ['hevc_videotoolbox'] };
  }
  if (platform === 'linux') {
    return { h264: ['h264_nvenc', 'h264_vaapi', 'h264_qsv'], hevc: ['hevc_nvenc', 'hevc_vaapi', 'hevc_qsv'] };
  }
  return { h264: ['h264_nvenc', 'h264_qsv', 'h264_amf'], hevc: ['hevc_nvenc', 'hevc_qsv', 'hevc_amf'] };
}

export async function checkHardwareEncoders(): Promise<{ h264: string; hevc: string }> {
  if (cachedEncoders) return cachedEncoders;
  try {
    const { stdout } = await execFileAsync(FFMPEG_BIN, ['-v', 'quiet', '-encoders'], { windowsHide: true });
    const candidates = hardwareEncoderCandidates();
    let h264 = 'libx264';
    for (const candidate of candidates.h264) {
      if (stdout.includes(candidate) && (await canOpenEncoder(candidate))) {
        h264 = candidate;
        break;
      }
    }
    let hevc = 'libx265';
    for (const candidate of candidates.hevc) {
      if (stdout.includes(candidate) && (await canOpenEncoder(candidate))) {
        hevc = candidate;
        break;
      }
    }
    cachedEncoders = { h264, hevc };
    return cachedEncoders;
  } catch {
    cachedEncoders = { h264: 'libx264', hevc: 'libx265' };
    return cachedEncoders;
  }
}

const CHROMIUM_NATIVE_VIDEO_EXTS = new Set(['.mp4', '.m4v', '.webm']);
const CHROMIUM_NATIVE_VCODECS = new Set(['h264', 'vp8', 'vp9', 'av1']);
const CHROMIUM_NATIVE_ACODECS = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);
const pendingProxies = new Map<string, Promise<string | undefined>>();

/**
 * Detects whether a video source carries an alpha channel.
 *
 * VP9 yuva420p stores transparency as a separate alpha plane, so ffprobe reports the video stream as
 * `yuv420p` and flags transparency through the `alpha_mode=1` stream tag (pix_fmt only shows `yuva*` for
 * some muxers). Both signals are checked.
 */
export async function probeHasAlpha(filePath: string, signal?: AbortSignal): Promise<boolean> {
  signal?.throwIfAborted();
  try {
    const { stdout } = await execFileAsync(
      FFPROBE_BIN,
      ['-v', 'quiet', '-print_format', 'json', '-show_streams', filePath],
      { windowsHide: true, signal, timeout: 10000 }
    );
    const info = JSON.parse(stdout) as {
      streams?: Array<{ codec_type?: string; pix_fmt?: string; tags?: Record<string, string> }>;
    };
    const stream = info.streams?.find((s) => s.codec_type === 'video');
    const pixFmt = (stream?.pix_fmt ?? '').toLowerCase();
    if (pixFmt.startsWith('yuva') || pixFmt === 'rgba' || pixFmt === 'bgra') return true;
    const alphaTag = (stream?.tags?.alpha_mode ?? stream?.tags?.ALPHA_MODE ?? '').trim().toLowerCase();
    return alphaTag === '1' || alphaTag === 'true';
  } catch {
    signal?.throwIfAborted();
    return false;
  }
}

async function hasSparseKeyframes(filePath: string, duration: number): Promise<boolean> {
  if (duration <= 2.8) return false;
  try {
    const { stdout } = await execFileAsync(
      FFPROBE_BIN,
      [
        '-v',
        'quiet',
        '-select_streams',
        'v:0',
        '-read_intervals',
        '%+15',
        '-show_entries',
        'packet=pts_time,flags',
        '-of',
        'csv=p=0',
        filePath,
      ],
      { windowsHide: true, timeout: 6000 }
    );
    const keyTimes: number[] = [];
    for (const rawLine of stdout.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const [tStr, flags = ''] = line.split(',');
      if (!flags.includes('K')) continue;
      const t = Number.parseFloat(tStr);
      if (Number.isFinite(t)) keyTimes.push(t);
    }
    if (keyTimes.length === 0) return true;
    if (keyTimes[0] > 2.0) return true;
    for (let i = 1; i < keyTimes.length; i++) {
      if (keyTimes[i] - keyTimes[i - 1] > 2.5) return true;
    }
    const spanEnd = Math.min(duration, 15);
    if (spanEnd - keyTimes[keyTimes.length - 1] > 3.0) return true;
    return false;
  } catch {
    return false;
  }
}

export async function ensurePlayableProxy(asset: MediaAsset): Promise<string | undefined> {
  if (asset.kind !== 'video' || !fs.existsSync(asset.path)) return undefined;
  const playableDir = getCacheDir('Playable');
  if (path.resolve(asset.path).startsWith(path.resolve(playableDir))) return undefined;
  if (asset.hasAlpha) return undefined;
  const ext = path.extname(asset.path).toLowerCase();
  let vCodec = '';
  let aCodec = '';
  let vPixFmt = '';
  try {
    const { stdout } = await execFileAsync(
      FFPROBE_BIN,
      ['-v', 'quiet', '-print_format', 'json', '-show_streams', asset.path],
      { windowsHide: true }
    );
    const info = JSON.parse(stdout) as {
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        pix_fmt?: string;
        tags?: Record<string, string>;
      }>;
    };
    vCodec = (info.streams?.find((s) => s.codec_type === 'video')?.codec_name ?? '').toLowerCase();
    aCodec = (info.streams?.find((s) => s.codec_type === 'audio')?.codec_name ?? '').toLowerCase();
    const vStream = info.streams?.find((s) => s.codec_type === 'video');
    vPixFmt = (vStream?.pix_fmt ?? '').toLowerCase();
    const alphaTag = (vStream?.tags?.alpha_mode ?? vStream?.tags?.ALPHA_MODE ?? '').trim().toLowerCase();
    if (alphaTag === '1' || alphaTag === 'true') vPixFmt = 'yuva420p';
  } catch {
    return undefined;
  }

  const vOk = !vCodec || CHROMIUM_NATIVE_VCODECS.has(vCodec);
  const aOk = !aCodec || CHROMIUM_NATIVE_ACODECS.has(aCodec);
  const oversized = asset.width > 1920 || asset.height > 1920;
  // Alpha-carrying sources (VP9 yuva420p rembg cutouts, Code Motion overlays) must never be
  // re-encoded to H.264 mp4 — that silently drops the alpha channel and turns transparent
  // overlays into opaque black plates that cover every track underneath them.
  const hasAlpha = vPixFmt.startsWith('yuva') || vPixFmt === 'rgba' || vPixFmt === 'bgra';
  if (hasAlpha) {
    // Chromium decodes VP9 alpha natively; keep the original file so transparency survives.
    return undefined;
  }
  const sparseKeyframes = vOk && !oversized ? await hasSparseKeyframes(asset.path, asset.duration) : false;
  const containerNative =
    (CHROMIUM_NATIVE_VIDEO_EXTS.has(ext) && vOk && aOk) || (ext === '.mov' && vCodec === 'h264' && aOk);

  if (containerNative && !oversized && !sparseKeyframes) {
    return undefined;
  }

  const needsVideoTranscode = !vOk || oversized || sparseKeyframes;
  const suffix = needsVideoTranscode ? '-gop24-1080p.mp4' : '-1080p.mp4';
  const proxyPath = path.join(playableDir, `${fileHashKey(asset.path)}${suffix}`);
  if (fs.existsSync(proxyPath)) return proxyPath;
  const inFlight = pendingProxies.get(proxyPath);
  if (inFlight) return inFlight;

  const job = (async (): Promise<string | undefined> => {
    const tmpPath = `${proxyPath}.tmp.mp4`;
    const buildArgs = (videoEncoder: string): string[] => {
      const args: string[] = ['-hide_banner', '-v', 'error', '-y', '-i', asset.path];
      if (vCodec === 'h264' && !needsVideoTranscode) {
        args.push('-c:v', 'copy');
      } else {
        // Preserve up to 1920px on the long edge (even dimensions) so vertical 1080x1920 stays crisp.
        args.push(
          '-vf',
          "scale='trunc(iw*min(1\\,1920/max(iw\\,ih))/2)*2':'trunc(ih*min(1\\,1920/max(iw\\,ih))/2)*2'",
          '-c:v',
          videoEncoder
        );
        if (videoEncoder === 'h264_nvenc') {
          args.push('-preset', 'p4', '-cq', '19', '-g', '24', '-pix_fmt', 'yuv420p');
        } else if (videoEncoder === 'h264_qsv' || videoEncoder === 'h264_amf') {
          args.push('-global_quality', '20', '-g', '24', '-pix_fmt', 'yuv420p');
        } else {
          args.push('-preset', 'veryfast', '-crf', '18', '-g', '24', '-pix_fmt', 'yuv420p');
        }
      }
      if (aCodec) {
        if (aCodec === 'aac') {
          args.push('-c:a', 'copy');
        } else {
          args.push('-c:a', 'aac', '-b:a', '160k', '-ar', '48000');
        }
      } else {
        args.push('-an');
      }
      args.push('-movflags', '+faststart', tmpPath);
      return args;
    };
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      const { h264 } = !needsVideoTranscode && vCodec === 'h264' ? { h264: 'copy' } : await checkHardwareEncoders();
      try {
        await execFileAsync(FFMPEG_BIN, buildArgs(h264), { windowsHide: true, timeout: 120000 });
      } catch {
        if (h264 === 'libx264' || h264 === 'copy') throw new Error('proxy transcode failed');
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        await execFileAsync(FFMPEG_BIN, buildArgs('libx264'), { windowsHide: true, timeout: 120000 });
      }
      fs.renameSync(tmpPath, proxyPath);
      return proxyPath;
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
      return undefined;
    } finally {
      pendingProxies.delete(proxyPath);
    }
  })();

  pendingProxies.set(proxyPath, job);
  return job;
}

export interface AcousticSilenceInterval {
  start: number;
  end: number;
  duration: number;
}

/**
 * Uses FFmpeg `silencedetect` to find low-energy / silent audio spans directly from waveforms,
 * enabling pause cleanup even when no speech transcript exists.
 */
export async function detectAcousticSilence(
  filePath: string,
  options: { noiseDb?: number; minDurationSec?: number; totalDuration?: number } = {}
): Promise<AcousticSilenceInterval[]> {
  if (!fs.existsSync(filePath)) return [];
  const noiseDb = Math.min(-10, Math.max(-70, options.noiseDb ?? -34));
  const minDur = Math.max(0.15, options.minDurationSec ?? 0.45);
  const args = [
    '-hide_banner',
    '-v',
    'info',
    '-i',
    filePath,
    '-af',
    `silencedetect=n=${noiseDb}dB:d=${minDur.toFixed(2)}`,
    '-vn',
    '-sn',
    '-f',
    'null',
    '-',
  ];
  let stderr = '';
  try {
    const res = await execFileAsync(FFMPEG_BIN, args, { windowsHide: true, timeout: 60000, maxBuffer: 4 * 1024 * 1024 });
    stderr = res.stderr ?? '';
  } catch (err: unknown) {
    const e = err as { stderr?: string };
    stderr = e?.stderr ?? '';
  }
  const out: AcousticSilenceInterval[] = [];
  let openStart: number | null = null;
  for (const line of stderr.split(/\r?\n/)) {
    const mStart = line.match(/silence_start:\s*([0-9.]+)/);
    if (mStart) {
      openStart = Number(mStart[1]);
      continue;
    }
    const mEnd = line.match(/silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/);
    if (mEnd && openStart !== null) {
      const end = Number(mEnd[1]);
      const dur = Number(mEnd[2]);
      if (Number.isFinite(openStart) && Number.isFinite(end) && end > openStart) {
        out.push({ start: openStart, end, duration: dur });
      }
      openStart = null;
    }
  }
  if (openStart !== null && options.totalDuration && options.totalDuration > openStart + minDur) {
    out.push({
      start: openStart,
      end: options.totalDuration,
      duration: options.totalDuration - openStart,
    });
  }
  return out;
}

export interface AudioLoudnessStats {
  integratedLufs?: number;
  truePeakDb?: number;
  loudnessRangeLu?: number;
}

/** Measures integrated LUFS and true peak of an audio/video file via FFmpeg `loudnorm`. */
export async function measureAudioLoudness(filePath: string): Promise<AudioLoudnessStats> {
  if (!fs.existsSync(filePath)) return {};
  const args = [
    '-hide_banner',
    '-v',
    'info',
    '-i',
    filePath,
    '-af',
    'loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json',
    '-vn',
    '-sn',
    '-f',
    'null',
    '-',
  ];
  let stderr = '';
  try {
    const res = await execFileAsync(FFMPEG_BIN, args, { windowsHide: true, timeout: 60000, maxBuffer: 4 * 1024 * 1024 });
    stderr = res.stderr ?? '';
  } catch (err: unknown) {
    const e = err as { stderr?: string };
    stderr = e?.stderr ?? '';
  }
  const match = stderr.match(/\{\s*"input_i"\s*:[\s\S]*?\}/);
  if (!match) return {};
  try {
    const j = JSON.parse(match[0]) as { input_i?: string; input_tp?: string; input_lra?: string };
    const num = (v?: string) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    return {
      integratedLufs: num(j.input_i),
      truePeakDb: num(j.input_tp),
      loudnessRangeLu: num(j.input_lra),
    };
  } catch {
    return {};
  }
}

// Keep file-backed filters even for short graphs: input paths also consume the Windows command-line budget.
let filterFlagCache: { bin: string; flag: '-/filter_complex' | '-filter_complex_script' } | undefined;
export async function getFilterComplexFileFlag(): Promise<'-/filter_complex' | '-filter_complex_script'> {
  if (filterFlagCache?.bin === FFMPEG_BIN) return filterFlagCache.flag;
  const { stdout } = await execFileAsync(FFMPEG_BIN, ['-version'], { windowsHide: true, timeout: 6000 });
  const match = stdout.match(/ffmpeg version (?:n)?(\d+)/i);
  const flag = match && Number(match[1]) >= 7 ? '-/filter_complex' : '-filter_complex_script';
  filterFlagCache = { bin: FFMPEG_BIN, flag };
  return flag;
}

export interface ExportQaBlackSegment {
  start: number;
  end: number;
  duration: number;
}

export interface ExportQaReport {
  ok: boolean;
  filePath: string;
  sizeBytes: number;
  duration?: number;
  bitRate?: number;
  video?: {
    codec?: string;
    width?: number;
    height?: number;
    rFrameRate?: string;
    avgFrameRate?: string;
    fps?: number;
    avgFps?: number;
    nbFrames?: number;
    isCfr?: boolean;
  };
  audio?: {
    codec?: string;
    sampleRate?: number;
    channels?: number;
  };
  blackSegments: ExportQaBlackSegment[];
  warnings: string[];
  notes: string[];
}

function parseRationalFps(raw?: string): number | undefined {
  if (!raw) return undefined;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && num > 0 && Number.isFinite(den) && den > 0) return num / den;
    return undefined;
  }
  const val = Number(raw);
  return Number.isFinite(val) && val > 0 ? val : undefined;
}

export async function inspectExportQa(
  filePath: string,
  options?: {
    minBlackDuration?: number;
    blackPixelThreshold?: number;
    expectedFps?: number;
    expectedWidth?: number;
    expectedHeight?: number;
    expectedSampleRate?: number;
    timeoutMs?: number;
  }
): Promise<ExportQaReport> {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`Export file not found: ${filePath}`);
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size === 0) throw new Error('Export QA requires a nonempty regular file.');
  const warnings: string[] = [];
  const notes: string[] = [];
  if (stat.size <= 0) {
    warnings.push('Export file is empty (0 bytes).');
  }

  const timeoutMs = Math.max(1000, Math.min(120000, options?.timeoutMs ?? 120000));
  const { stdout: probeOut } = await execFileAsync(
    FFPROBE_BIN,
    [
      '-v', 'error',
      '-show_entries', 'format=duration,bit_rate,size:stream=codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,sample_rate,channels,nb_frames',
      '-of', 'json',
      filePath,
    ],
    { windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024 }
  );
  const probe = JSON.parse(probeOut) as {
    format?: { duration?: string; bit_rate?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      r_frame_rate?: string;
      avg_frame_rate?: string;
      sample_rate?: string;
      channels?: number;
      nb_frames?: string;
    }>;
  };
  const vStream = probe.streams?.find((s) => s.codec_type === 'video');
  const aStream = probe.streams?.find((s) => s.codec_type === 'audio');

  const durationRaw = Number(probe.format?.duration);
  const bitRateRaw = Number(probe.format?.bit_rate);
  const duration = Number.isFinite(durationRaw) ? Math.round(durationRaw * 1000) / 1000 : undefined;
  const bitRate = Number.isFinite(bitRateRaw) ? Math.round(bitRateRaw) : undefined;

  if (!vStream && !aStream) warnings.push('No audio or video streams found.');
  if (!vStream && (options?.expectedWidth || options?.expectedHeight || options?.expectedFps)) warnings.push('Expected video stream was not found.');
  if (!aStream && options?.expectedSampleRate) warnings.push('Expected audio stream was not found.');
  let video: ExportQaReport['video'];
  if (vStream) {
    const fps = parseRationalFps(vStream.r_frame_rate);
    const avgFps = parseRationalFps(vStream.avg_frame_rate);
    const nbFramesRaw = Number(vStream.nb_frames);
    const isCfr = fps !== undefined && avgFps !== undefined ? Math.abs(fps - avgFps) <= 0.05 : undefined;
    video = {
      codec: vStream.codec_name,
      width: vStream.width,
      height: vStream.height,
      rFrameRate: vStream.r_frame_rate,
      avgFrameRate: vStream.avg_frame_rate,
      fps: fps !== undefined ? Math.round(fps * 1000) / 1000 : undefined,
      avgFps: avgFps !== undefined ? Math.round(avgFps * 1000) / 1000 : undefined,
      nbFrames: Number.isFinite(nbFramesRaw) ? nbFramesRaw : undefined,
      isCfr,
    };
    notes.push('CFR/VFR is estimated from stream-level frame rates, not verified frame-by-frame.');
    if (isCfr === false) {
      warnings.push(`Video appears VFR (r_frame_rate=${vStream.r_frame_rate}, avg_frame_rate=${vStream.avg_frame_rate}).`);
    }
    if (options?.expectedFps && (avgFps === undefined || Math.abs(avgFps - options.expectedFps) > 0.1)) {
      warnings.push(`Video fps ${video.fps} differs from expected ${options.expectedFps}.`);
    }
    if (options?.expectedWidth && vStream.width && vStream.width !== options.expectedWidth) {
      warnings.push(`Video width ${vStream.width} differs from expected ${options.expectedWidth}.`);
    }
    if (options?.expectedHeight && vStream.height && vStream.height !== options.expectedHeight) {
      warnings.push(`Video height ${vStream.height} differs from expected ${options.expectedHeight}.`);
    }
  }

  let audio: ExportQaReport['audio'];
  if (aStream) {
    const srRaw = Number(aStream.sample_rate);
    const sampleRate = Number.isFinite(srRaw) ? srRaw : undefined;
    audio = {
      codec: aStream.codec_name,
      sampleRate,
      channels: aStream.channels,
    };
    const expectedSr = options?.expectedSampleRate;
    if (expectedSr !== undefined && sampleRate !== expectedSr) {
      warnings.push(`Audio sample rate is ${sampleRate} Hz (expected ${expectedSr} Hz).`);
    }
  }

  const blackSegments: ExportQaBlackSegment[] = [];
  if (vStream) {
    const minBlack = Math.min(5, Math.max(0.005, Number.isFinite(options?.minBlackDuration) ? options!.minBlackDuration! : 0.01));
    const pixTh = Math.min(0.5, Math.max(0.01, Number.isFinite(options?.blackPixelThreshold) ? options!.blackPixelThreshold! : 0.10));
    const bdArgs = [
      '-hide_banner',
      '-nostats',
      '-i', filePath,
      '-map', '0:v:0',
      '-vf', `blackdetect=d=${minBlack}:pix_th=${pixTh}`,
      '-an',
      '-f', 'null',
      '-',
    ];
    let stderr = '';
    try {
      const res = await execFileAsync(FFMPEG_BIN, bdArgs, {
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
      });
      stderr = res.stderr ?? '';
    } catch (err: unknown) {
      const e = err as { stderr?: string; message?: string };
      stderr = e?.stderr ?? '';
      warnings.push(`blackdetect exited early: ${e?.message ?? 'unknown error'}`);
    }
    for (const m of stderr.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)\s+black_duration:([\d.]+)/g)) {
      blackSegments.push({
        start: Math.round(Number(m[1]) * 1000) / 1000,
        end: Math.round(Number(m[2]) * 1000) / 1000,
        duration: Math.round(Number(m[3]) * 1000) / 1000,
      });
    }
    if (blackSegments.length > 0) {
      notes.push(
        `Detected ${blackSegments.length} black segment(s); intentional black intros/outros or dipToBlack transitions may also appear here.`
      );
    }
  }

  return {
    ok: warnings.length === 0 && blackSegments.length === 0,
    filePath,
    sizeBytes: stat.size,
    duration,
    bitRate,
    video,
    audio,
    blackSegments,
    warnings,
    notes,
  };
}
