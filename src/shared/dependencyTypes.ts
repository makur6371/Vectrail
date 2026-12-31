export type DependencyPlatformKey =
  | 'win32-x64'
  | 'win32-arm64'
  | 'darwin-x64'
  | 'darwin-arm64'
  | 'linux-x64'
  | 'linux-arm64';

export type DependencySourceId =
  | 'system'
  | 'gyan-official'
  | 'github-gyan'
  | 'npmmirror-611'
  | 'github-b611'
  | 'btbn-linux'
  | 'package-manager'
  | 'offline-import';

export type DependencyCategory = 'core' | 'media' | 'ai' | 'hardware' | 'runtime' | 'agent';

export interface DependencySourceCandidate {
  id: DependencySourceId;
  label: string;
  labelZh: string;
  platform: DependencyPlatformKey;
  version: string;
  format: 'zip' | 'gz-pair' | 'tar-xz' | 'system' | 'pkg-mgr' | 'local';
  files: Array<{
    url: string;
    size: number;
    sha256: string;
    binaryName?: 'ffmpeg' | 'ffprobe';
  }>;
  estimatedSizeLabel: string;
  isLegacy?: boolean;
  missingCapabilities?: string[];
  verifiedOnHost: boolean;
  notes: string;
  notesZh: string;
}

export interface DependencySpeedResult {
  sourceId: DependencySourceId;
  ok: boolean;
  latencyMs?: number;
  statusCode?: number;
  error?: string;
}

export interface DependencyCheckItem {
  id: string;
  name: string;
  nameZh: string;
  category: DependencyCategory;
  requiredForCoreEditing: boolean;
  status: 'ready' | 'degraded' | 'missing';
  version?: string;
  path?: string;
  source?: string;
  capabilities?: string[];
  missingCapabilities?: string[];
  detail: string;
  detailZh: string;
  fixHint?: string;
  fixHintZh?: string;
}

export interface DoctorReport {
  platform: DependencyPlatformKey;
  nodeVersion: string;
  appDataWritable: boolean;
  cacheDir: string;
  freeSpaceMB?: number;
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  ffmpegWhisperSupported: boolean;
  /** Whether the active FFmpeg build can render text clips (drawtext filter). */
  ffmpegDrawtextSupported: boolean;
  hwEncoders: string[];
  items: DependencyCheckItem[];
  sources: DependencySourceCandidate[];
  checkedAt: number;
}

export interface DependencyInstallProgress {
  sourceId: DependencySourceId;
  stage: 'downloading' | 'verifying' | 'extracting' | 'activating' | 'done' | 'error' | 'cancelled';
  percent: number;
  receivedBytes?: number;
  totalBytes?: number;
  message: string;
}

export interface DependencyInstallResult {
  ok: boolean;
  cancelled?: boolean;
  sourceId: DependencySourceId;
  message: string;
  installedDir?: string;
  report: DoctorReport;
}
