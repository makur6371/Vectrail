import fs from 'node:fs';
import path from 'node:path';
import type {
  MediaImportCapabilities,
  MediaImportEngineId,
  MediaImportPluginSettings,
  VideoImportEngineStatus,
  VideoImportFormat,
  VideoImportMedia,
  VideoImportPlatform,
} from '../../../shared/mediaImportTypes';
import {
  createDownload,
  ENGINE_CAPABILITIES,
  getDtkRouteStatus,
  getEngineStatus,
  resolveBugPkMedia,
  resolveDtkMedia,
  resolveMedia,
  type DownloadHandle,
} from './engine';

export interface AdapterResolveContext {
  rawInput: string;
  platform: VideoImportPlatform;
  settings: MediaImportPluginSettings;
  signal?: AbortSignal;
}

export interface AdapterDownloadRequest {
  taskId: string;
  url: string;
  platform: VideoImportPlatform;
  format?: VideoImportFormat;
  outputTemplate: string;
  directTarget: string;
  cookiesFilePath?: string;
  onProgress: (downloaded: number, total: number | null, speed: number) => void;
  onLog: (line: string) => void;
  onMerging?: () => void;
  directDownloader: (
    url: string,
    destination: string,
    referer: string,
    taskId: string,
    onProgress: (downloaded: number, total: number | null, speed: number) => void,
    signal?: AbortSignal
  ) => Promise<string>;
}

export interface MediaResolverAdapter {
  readonly id: MediaImportEngineId;
  supports(platform: VideoImportPlatform, url: string, settings: MediaImportPluginSettings): boolean;
  resolve(url: string, context: AdapterResolveContext): Promise<VideoImportMedia>;
  download(request: AdapterDownloadRequest): { cancel: () => void; promise: Promise<string> };
  cancel(taskId: string): void;
  healthCheck(installIfMissing?: boolean): Promise<VideoImportEngineStatus & { binary?: string }>;
  getCapabilities(): MediaImportCapabilities;
}

export function refererForPlatform(platform: VideoImportPlatform): string {
  if (platform === 'douyin') return 'https://www.douyin.com/';
  if (platform === 'tiktok') return 'https://www.tiktok.com/';
  if (platform === 'xiaohongshu') return 'https://www.xiaohongshu.com/';
  if (platform === 'bilibili') return 'https://www.bilibili.com/';
  if (platform === 'kuaishou') return 'https://www.kuaishou.com/';
  return 'https://www.google.com/';
}

export class DtkNativeAdapter implements MediaResolverAdapter {
  readonly id: MediaImportEngineId = 'dtk-native';
  private readonly active = new Map<string, () => void>();

  getCapabilities(): MediaImportCapabilities {
    return ENGINE_CAPABILITIES['dtk-native'];
  }

  supports(platform: VideoImportPlatform, _url: string, _settings: MediaImportPluginSettings): boolean {
    return platform === 'douyin' || platform === 'tiktok';
  }

  async resolve(url: string, context: AdapterResolveContext): Promise<VideoImportMedia> {
    return resolveDtkMedia(context.rawInput || url);
  }

  download(request: AdapterDownloadRequest): { cancel: () => void; promise: Promise<string> } {
    if (!request.format?.url) {
      return {
        cancel: () => undefined,
        promise: Promise.reject(new Error('DTK native resolver returned no direct media URL.')),
      };
    }
    const controller = new AbortController();
    this.active.set(request.taskId, () => controller.abort());
    const normalizedUrl = request.format.url.startsWith('//')
      ? `https:${request.format.url}`
      : request.format.url;
    const promise = request
      .directDownloader(
        normalizedUrl,
        request.directTarget,
        refererForPlatform(request.platform),
        request.taskId,
        request.onProgress,
        controller.signal
      )
      .finally(() => this.active.delete(request.taskId));
    return {
      cancel: () => this.cancel(request.taskId),
      promise,
    };
  }

  cancel(taskId: string): void {
    this.active.get(taskId)?.();
    this.active.delete(taskId);
  }

  async healthCheck(installIfMissing = false): Promise<VideoImportEngineStatus> {
    const route = await getDtkRouteStatus(installIfMissing);
    return {
      id: this.id,
      available: route.available,
      version: route.version,
      error: route.error,
    };
  }
}

export class YtDlpAdapter implements MediaResolverAdapter {
  readonly id: MediaImportEngineId = 'yt-dlp';
  private binary = 'yt-dlp';
  private readonly handles = new Map<string, DownloadHandle>();

  getCapabilities(): MediaImportCapabilities {
    return ENGINE_CAPABILITIES['yt-dlp'];
  }

  supports(platform: VideoImportPlatform, _url: string, _settings: MediaImportPluginSettings): boolean {
    // yt-dlp does not bundle a native Kuaishou extractor, though all other platforms work directly or via cookies.
    return platform !== 'kuaishou';
  }

  async resolve(url: string, context: AdapterResolveContext): Promise<VideoImportMedia> {
    if (!this.binary || this.binary === 'yt-dlp') {
      const status = await getEngineStatus();
      if (status.available) this.binary = status.binary;
    }
    const media = await resolveMedia(this.binary, url, context.settings.cookiesFilePath || undefined);
    return {
      ...media,
      engine: 'yt-dlp',
    };
  }

  download(request: AdapterDownloadRequest): { cancel: () => void; promise: Promise<string> } {
    if (request.format?.url) {
      const controller = new AbortController();
      const normalizedUrl = request.format.url.startsWith('//')
        ? `https:${request.format.url}`
        : request.format.url;
      return {
        cancel: () => controller.abort(),
        promise: request.directDownloader(
          normalizedUrl,
          request.directTarget,
          refererForPlatform(request.platform),
          request.taskId,
          request.onProgress,
          controller.signal
        ),
      };
    }
    const formatSpec = request.format?.id ?? 'bv*+ba/b';
    const handle = createDownload(
      this.binary,
      request.url,
      formatSpec,
      request.outputTemplate,
      request.onProgress,
      (line) => {
        request.onLog(line);
        if (/Merging formats|Deleting original file/i.test(line)) {
          request.onMerging?.();
        }
      },
      request.cookiesFilePath
    );
    this.handles.set(request.taskId, handle);
    const expectedPrefix = path.basename(request.outputTemplate).replace(/\.%\(ext\)s$/, '');
    const outputDir = path.dirname(request.outputTemplate);
    const promise = handle.promise
      .then(() => {
        const produced = fs
          .readdirSync(outputDir)
          .filter((entry) => entry.startsWith(expectedPrefix))
          .map((entry) => path.join(outputDir, entry))
          .filter((entry) => fs.existsSync(entry) && fs.statSync(entry).isFile())
          .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
        if (!produced[0]) {
          throw new Error('yt-dlp finished but no output media file was found.');
        }
        return produced[0];
      })
      .finally(() => {
        this.handles.delete(request.taskId);
      });
    return {
      cancel: () => this.cancel(request.taskId),
      promise,
    };
  }

  cancel(taskId: string): void {
    this.handles.get(taskId)?.cancel();
    this.handles.delete(taskId);
  }

  async healthCheck(): Promise<VideoImportEngineStatus & { binary: string }> {
    const status = await getEngineStatus();
    if (status.available) this.binary = status.binary;
    return status;
  }
}

export class BugPkAdapter implements MediaResolverAdapter {
  readonly id: MediaImportEngineId = 'bugpk';

  getCapabilities(): MediaImportCapabilities {
    return ENGINE_CAPABILITIES.bugpk;
  }

  supports(platform: VideoImportPlatform, _url: string, settings: MediaImportPluginSettings): boolean {
    if (!settings.enablePublicFallback || settings.publicFallbackConsent !== 'granted') return false;
    return ENGINE_CAPABILITIES.bugpk.platforms.includes(platform);
  }

  async resolve(url: string, context: AdapterResolveContext): Promise<VideoImportMedia> {
    if (!context.settings.enablePublicFallback || context.settings.publicFallbackConsent !== 'granted') throw new Error('Public BugPk URL forwarding requires explicit user consent.');
    return resolveBugPkMedia(url,context.signal);
  }

  download(request: AdapterDownloadRequest): { cancel: () => void; promise: Promise<string> } {
    if (!request.format?.url) {
      return {
        cancel: () => undefined,
        promise: Promise.reject(new Error('BugPk resolver returned no direct media URL.')),
      };
    }
    const controller = new AbortController();
    const normalizedUrl = request.format.url.startsWith('//')
      ? `https:${request.format.url}`
      : request.format.url;
    return {
      cancel: () => controller.abort(),
      promise: request.directDownloader(
        normalizedUrl,
        request.directTarget,
        refererForPlatform(request.platform),
        request.taskId,
        request.onProgress,
        controller.signal
      ),
    };
  }

  cancel(_taskId: string): void {
    // Direct HTTP download cancellation is driven via cancelHandles in MediaImportService.
  }

  async healthCheck(): Promise<VideoImportEngineStatus> {
    return {
      id: this.id,
      available: false,
      error: 'Public route is not verified without an authorized link request.',
      version: 'Public API',
    };
  }
}
