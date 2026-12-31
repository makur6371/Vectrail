export type VideoImportPlatform =
  | 'douyin'
  | 'xiaohongshu'
  | 'kuaishou'
  | 'bilibili'
  | 'youtube'
  | 'tiktok'
  | 'instagram'
  | 'twitter'
  | 'weibo'
  | 'wechat_channels'
  | 'facebook'
  | 'vimeo'
  | 'generic';

export type MediaImportEngineId = 'dtk-native' | 'yt-dlp' | 'bugpk';

export type VideoImportTaskStatus =
  | 'resolving'
  | 'downloading'
  | 'merging'
  | 'done'
  | 'failed'
  | 'cancelled';

export interface VideoImportFormat {
  id: string;
  label: string;
  url?: string;
  extension: string;
  height: number;
  fps: number;
  filesize: number | null;
  filesizeApprox: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
}

export interface VideoImportMedia {
  engine: string;
  platform: VideoImportPlatform;
  sourceUrl: string;
  id: string;
  title: string;
  description: string;
  author: string;
  authorId: string;
  duration: number;
  thumbnailUrl?: string;
  formats: VideoImportFormat[];
  subtitles: Array<{ language: string; url: string; automatic: boolean }>;
  gallery: string[];
}

export interface VideoImportTask {
  id: string;
  sourceUrl: string;
  platform: VideoImportPlatform;
  engine: string;
  formatId: string;
  title: string;
  status: VideoImportTaskStatus;
  downloadedBytes: number;
  totalBytes: number | null;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  destinationPath?: string;
  importedAssetIds: string[];
  error?: string;
  startedAt: number;
  updatedAt: number;
}

export interface VideoImportEngineStatus {
  id: string;
  available: boolean;
  version?: string;
  error?: string;
}

export type MediaImportRouteState = 'unchecked' | 'available' | 'unavailable' | 'consent_required' | 'disabled' | 'error';

export interface VideoImportLinkRoute {
  id: MediaImportEngineId;
  label: string;
  labelZh: string;
  available: boolean;
  version?: string;
  error?: string;
  capabilities?: MediaImportCapabilities;
  state?: MediaImportRouteState;
  checkedAt?: number;
}

export interface MediaImportCapabilities {
  id: MediaImportEngineId;
  label: string;
  labelZh: string;
  license: string;
  platforms: VideoImportPlatform[];
  supportsBatch: boolean;
  supportsCookies: boolean;
  supportsQualitySelection: boolean;
  supportsGallery: boolean;
  supportsProgress: boolean;
  supportsCancel: boolean;
  isPublicFallback?: boolean;
}

export interface MediaImportPluginSettings {
  downloadDir: string;
  cookiesFilePath: string;
  enablePublicFallback: boolean;
  publicFallbackConsent?: 'granted' | 'denied' | 'legacy_pending';
  preferredEngine: 'auto' | MediaImportEngineId;
  preferredMaxHeight: number;
  autoImportToProject: boolean;
  concurrentDownloads: 1 | 2;
}

export interface MediaImportLogEntry {
  id: string;
  timestamp: number;
  level: 'info' | 'warn' | 'error';
  source: string;
  message: string;
}

export interface MediaImportHealthReport extends VideoImportEngineStatus {
  enabled: boolean;
  binary: string;
  routes: VideoImportLinkRoute[];
  settings: MediaImportPluginSettings;
}
