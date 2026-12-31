import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import type { ProjectStore } from '../../state';
import type { PluginSummary } from '../../../shared/djiTypes';
import type {
  MediaImportEngineId,
  MediaImportHealthReport,
  MediaImportLogEntry,
  MediaImportPluginSettings,
  VideoImportFormat,
  VideoImportEngineStatus,
  VideoImportLinkRoute,
  VideoImportMedia,
  VideoImportPlatform,
  VideoImportTask,
} from '../../../shared/mediaImportTypes';
import type { VectrailPlugin } from '../types';
import { ScopedLinkImportService, type ScopedLinkWorkspace, type LinkApproval } from './scopedLinkImport';
import { probeMediaAsset } from '../../engine/ffmpeg';
import { getMediaImportSettings, saveMediaImportSettings } from '../../settings';
import { BugPkAdapter, DtkNativeAdapter, type MediaResolverAdapter, refererForPlatform, YtDlpAdapter } from './adapters';
import {
  defaultDownloadDirectory,
  detectPlatform,
  ENGINE_CAPABILITIES,
  expandShortUrl,
  extractUrls,
  installDtkRuntime,
  PLATFORM_ROUTES,
  updateYtDlpBinary,
} from './engine';

function sanitizeFilename(value: string): string {
  return value.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'web-video';
}

function selectPreferredFormat(
  media: VideoImportMedia,
  requestedFormatId: string,
  preferredMaxHeight: number
): VideoImportFormat | undefined {
  if (requestedFormatId && requestedFormatId !== 'auto' && requestedFormatId !== 'bv*+ba/b') {
    const exact = media.formats.find((format) => format.id === requestedFormatId);
    if (exact) return exact;
  }
  const videoFormats = media.formats.filter((format) => format.hasVideo);
  if (videoFormats.length > 0) {
    if (preferredMaxHeight > 0) {
      const capped = videoFormats.filter((format) => format.height > 0 && format.height <= preferredMaxHeight);
      if (capped.length > 0) {
        return capped.sort((a, b) => b.height - a.height || Number(b.hasAudio) - Number(a.hasAudio))[0];
      }
    }
    return videoFormats.sort((a, b) => b.height - a.height || Number(b.hasAudio) - Number(a.hasAudio))[0];
  }
  return media.formats[0];
}

function cdnRefererForUrl(targetUrl: string): string | undefined {
  const lower = targetUrl.toLowerCase();
  if (lower.includes('douyin') || lower.includes('iesdouyin') || lower.includes('byte')) return 'https://www.douyin.com/';
  if (lower.includes('tiktok')) return 'https://www.tiktok.com/';
  if (lower.includes('xhs') || lower.includes('xiaohongshu')) return 'https://www.xiaohongshu.com/';
  if (lower.includes('bili') || lower.includes('hdslb')) return 'https://www.bilibili.com/';
  if (lower.includes('kwimgs') || lower.includes('kuaishou') || lower.includes('yximgs')) return 'https://www.kuaishou.com/';
  return undefined;
}

export class MediaImportService implements VectrailPlugin {
  readonly id = 'media-link-import';
  readonly name = 'Universal Video Link Import';
  readonly nameZh = '万能视频链接解析导入';
  readonly version = '0.2.0';
  readonly description =
    'Paste links from Douyin, XHS, Kuaishou, Bilibili, YouTube, TikTok and more; resolve, download, verify, and import media with yt-dlp.';
  readonly descriptionZh =
    '粘贴抖音、小红书、快手、B 站、YouTube、TikTok 等链接，自动解析、下载、FFprobe 校验并导入素材库。';
  readonly defaultEnabled = true;

  private enabled = true;
  private readonly scopedImports = new Set<ScopedLinkImportService>();
  private engine: VideoImportEngineStatus & { binary: string } = {
    id: 'yt-dlp',
    available: false,
    binary: 'yt-dlp',
  };
  private readonly adapters: Map<MediaImportEngineId, MediaResolverAdapter>;
  private readonly media = new Map<string, VideoImportMedia>();
  private readonly tasks = new Map<string, VideoImportTask>();
  private readonly cancelHandles = new Map<string, () => void>();
  private readonly cancelledIds = new Set<string>();
  private readonly listeners = new Set<(tasks: VideoImportTask[]) => void>();
  private readonly logListeners = new Set<(logs: MediaImportLogEntry[]) => void>();
  private readonly pendingQueue: string[] = [];
  private readonly activeTaskIds = new Set<string>();
  private unsettledJobs=0;
  hasPendingWrites():boolean {return Boolean(this.unsettledJobs||this.pendingQueue.length||this.checking||this.publicRequests.size||this.scopedImports.size);}
  private logs: MediaImportLogEntry[] = [];

  constructor(private readonly store: ProjectStore) {
    this.adapters = new Map<MediaImportEngineId, MediaResolverAdapter>([
      ['dtk-native', new DtkNativeAdapter()],
      ['yt-dlp', new YtDlpAdapter()],
      ['bugpk', new BugPkAdapter()],
    ]);
  }

  private appendLog(level: MediaImportLogEntry['level'], source: string, message: string): void {
    const entry: MediaImportLogEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      level,
      source,
      message,
    };
    this.logs = [...this.logs.slice(-249), entry];
    const snapshot = this.getLogs();
    for (const listener of this.logListeners) listener(snapshot);
  }

  getLogs(): MediaImportLogEntry[] {
    return [...this.logs];
  }

  clearLogs(): MediaImportLogEntry[] {
    this.logs = [];
    const snapshot: MediaImportLogEntry[] = [];
    for (const listener of this.logListeners) listener(snapshot);
    return snapshot;
  }

  onLogs(fn: (logs: MediaImportLogEntry[]) => void): () => void {
    this.logListeners.add(fn);
    return () => this.logListeners.delete(fn);
  }

  getSettings(): MediaImportPluginSettings {
    return getMediaImportSettings();
  }

  saveSettings(patch: Partial<MediaImportPluginSettings>): MediaImportPluginSettings {
    const saved = saveMediaImportSettings(patch);
    if(!saved.enablePublicFallback) this.cancelPublicRequests();
    this.appendLog(
      'info',
      'settings',
      `Updated settings (engine=${saved.preferredEngine}, fallback=${saved.enablePublicFallback}, concurrency=${saved.concurrentDownloads})`
    );
    void this.pumpQueue();
    return saved;
  }

  /** Trusted supervisor factory; no raw MCP/IPC grant endpoint. Manual queue is unchanged. */
  createScopedLinkImport(workspace:()=>ScopedLinkWorkspace|undefined,approve:(request:Readonly<LinkApproval>)=>Promise<boolean>,assertHostCommit?:()=>void):ScopedLinkImportService {
    this.assertEnabled();
    const service=new ScopedLinkImportService(()=>{const w=workspace();return w?.store===this.store?w:undefined;},()=>this.enabled,()=>{const s=this.getSettings();return s.enablePublicFallback&&s.publicFallbackConsent==='granted';},approve,undefined,undefined,undefined,assertHostCommit);
    this.scopedImports.add(service);
    return service;
  }
  releaseScopedLinkImport(service:ScopedLinkImportService):void {service.cancelAll();this.scopedImports.delete(service);}

  isEnabled(): boolean {
    return this.enabled;
  }

  private assertEnabled(): void {
    if (!this.enabled) {
      throw new Error('Media Link Import plugin is disabled. Enable it in Plugin Marketplace first.');
    }
  }

  onTasks(fn: (tasks: VideoImportTask[]) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const tasks = this.listTasks();
    for (const listener of this.listeners) listener(tasks);
  }

  private updateTask(taskId: string, patch: Partial<VideoImportTask>): void {
    const task = this.tasks.get(taskId);
    if (!task) return;
    Object.assign(task, patch, { updatedAt: Date.now() });
    this.emit();
  }

  snapshotTasks(): VideoImportTask[] {
    return this.listTasks();
  }

  listTasks(): VideoImportTask[] {
    return [...this.tasks.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  private routeHealth = new Map<MediaImportEngineId, { status: VideoImportEngineStatus; checkedAt: number; failed?:boolean }>();
  private checking?: Promise<MediaImportHealthReport>;
  private publicRequests=new Set<AbortController>();
  private cancelPublicRequests():void { for(const request of this.publicRequests) request.abort(); }
  private probeGeneration = 0;

  private reportHealth(): MediaImportHealthReport {
    const settings = this.getSettings();
    const routes: VideoImportLinkRoute[] = (['dtk-native','yt-dlp','bugpk'] as const).map(id => {
      const capabilities = ENGINE_CAPABILITIES[id];
      const checked = this.routeHealth.get(id);
      let state: VideoImportLinkRoute['state'] = checked ? checked.status.available ? 'available' : 'unavailable' : 'unchecked';
      let error = checked?.status.error;
      if (!this.enabled) state = 'disabled';
      else if (id === 'bugpk' && !settings.enablePublicFallback) {
        state = 'consent_required';
        error = 'Public BugPk route requires explicit permission to forward the URL to api.bugpk.com.';
      } else if (checked?.failed) state = 'error';
      return { id, label:capabilities.label, labelZh:capabilities.labelZh,
        available:state==='available', version:checked?.status.version, error, capabilities, state, checkedAt:checked?.checkedAt };
    });
    return {id:'yt-dlp',available:routes.some(r=>r.available),version:this.engine.version,
      binary:this.engine.binary,enabled:this.enabled,routes,settings};
  }

  async healthCheck(): Promise<MediaImportHealthReport> {
    if (!this.enabled) return this.reportHealth();
    if (this.checking) return this.checking;
    const generation = this.probeGeneration;
    const task = (async () => {
      // Only inspect local executable/dependency readiness. Public API
      // connectivity is verified only on an explicitly authorized request.
      await Promise.all((['yt-dlp','dtk-native'] as const).map(async id => {
        let status: VideoImportEngineStatus & {binary?:string};
        try { status=await this.adapters.get(id)!.healthCheck(false); }
        catch(err) { status={id,available:false,error:err instanceof Error?err.message:String(err)}; }
        if (!this.enabled || generation!==this.probeGeneration) return;
        this.routeHealth.set(id,{status,checkedAt:Date.now()});
        if (id==='yt-dlp') this.engine={...status,binary:status.binary??'yt-dlp'};
      }));
      return this.reportHealth();
    })();
    this.checking=task;
    try { return await task; } finally { if(this.checking===task) this.checking=undefined; }
  }

  async installDtkDependencies(): Promise<MediaImportHealthReport> {
    this.assertEnabled();
    this.appendLog('info', 'dtk-native', 'Installing DTK Python dependencies (httpx, pydantic, structlog)...');
    await installDtkRuntime();
    this.appendLog('info', 'dtk-native', 'DTK Python dependencies ready.');
    return this.healthCheck();
  }

  async updateYtDlp(): Promise<MediaImportHealthReport> {
    this.assertEnabled();
    this.appendLog('info', 'yt-dlp', 'Checking latest yt-dlp release and verifying SHA-256...');
    const status = await updateYtDlpBinary();
    this.appendLog('info', 'yt-dlp', `Updated yt-dlp to ${status.version ?? 'latest'} at ${status.binary}`);
    return this.healthCheck();
  }

  async init(): Promise<void> {
    this.enabled = true;
    this.appendLog('info', 'plugin', 'Initialized Media Link Import plugin (no engine probes).');
  }

  async dispose(): Promise<void> {
    this.enabled = false;
    for(const service of this.scopedImports)service.cancelAll();
    this.scopedImports.clear();
    this.probeGeneration++;
    this.cancelPublicRequests();
    this.checking=undefined;
    this.routeHealth.clear();
    this.pendingQueue.length = 0;
    for (const cancel of this.cancelHandles.values()) cancel();
    this.cancelHandles.clear();
    this.activeTaskIds.clear();
    this.media.clear();
    this.appendLog('info', 'plugin', 'Disposed Media Link Import plugin and stopped active tasks.');
  }

  async onEnabledChange(enabled: boolean): Promise<void> {
    this.enabled = enabled;
  }

  getHealth(): { healthy: boolean; error?: string; state?: 'unverified' | 'ready' | 'needs_dependency' } {
    const report=this.reportHealth();
    if(report.available) return {healthy:true,state:'ready'};
    if(report.routes.some(r=>r.state==='unchecked')) return {healthy:true,state:'unverified'};
    return {healthy:false,state:'needs_dependency',error:'No resolver is ready. Open Media Link Import to inspect engines.'};
  }

  async resolveLink(input: string): Promise<VideoImportMedia> {
    this.assertEnabled();
    const rawUrl = extractUrls(input)[0];
    if (!rawUrl) throw new Error('No valid http(s) link found.');
    const expandedUrl = await expandShortUrl(rawUrl);
    const platform = detectPlatform(expandedUrl) !== 'generic' ? detectPlatform(expandedUrl) : detectPlatform(rawUrl);
    const settings = this.getSettings();
    const baseRoutes = PLATFORM_ROUTES[platform] ?? PLATFORM_ROUTES.generic;
    const orderedRoutes =
      settings.preferredEngine !== 'auto'
        ? [settings.preferredEngine, ...baseRoutes.filter((id) => id !== settings.preferredEngine)]
        : baseRoutes;
    const failures: string[] = [];
    let publicBlocked=false;
    this.appendLog('info', 'resolve', `Resolving ${platform} link: ${expandedUrl}`);
    for (const engineId of orderedRoutes) {
      this.assertEnabled();
      // Re-read immediately before every public forwarding attempt, so a
      // revocation during local resolution takes effect before any URL leaves.
      const currentSettings=this.getSettings();
      if (engineId==='bugpk' && (!currentSettings.enablePublicFallback || currentSettings.publicFallbackConsent!=='granted')) { publicBlocked=true; continue; }
      const adapter = this.adapters.get(engineId);
      if (!adapter || !adapter.supports(platform, expandedUrl, currentSettings)) {
        continue;
      }
      const publicController=engineId==='bugpk'?new AbortController():undefined;
      if(publicController) this.publicRequests.add(publicController);
      try {
        const media = await adapter.resolve(expandedUrl, {
          rawInput: expandedUrl === rawUrl ? input : expandedUrl,
          platform,
          settings: currentSettings,
          signal:publicController?.signal,
        });
        publicController?.signal.throwIfAborted();
        this.assertEnabled();
        this.routeHealth.set(engineId,{status:{id:engineId,available:true},checkedAt:Date.now()});
        this.media.set(rawUrl, media);
        this.media.set(media.sourceUrl, media);
        this.appendLog(
          'info',
          engineId,
          `Resolved "${media.title}" (${media.formats.length} formats, ${media.gallery.length} images)`
        );
        return media;
      } catch (err) {
        if(publicController?.signal.aborted) throw new Error('Public BugPk request cancelled.');
        const message = err instanceof Error ? err.message : String(err);
        if (this.enabled) this.routeHealth.set(engineId,{status:{id:engineId,available:false,error:message},checkedAt:Date.now(),failed:true});
        failures.push(`${engineId}: ${message}`);
        this.appendLog('warn', engineId, `Resolve failed: ${message}`);
      } finally { if(publicController) this.publicRequests.delete(publicController); }
    }
    if(publicBlocked) failures.push('BugPk public fallback is off. To send the URL to api.bugpk.com, explicitly allow it in plugin settings.');
    throw new Error(failures.join(' | ') || 'No resolver could handle this link.');
  }

  async importLinks(input: string, formatId?: string): Promise<VideoImportTask[]> {
    this.assertEnabled();
    const urls = extractUrls(input);
    if (urls.length === 0) throw new Error('No valid http(s) link found.');
    const created: VideoImportTask[] = [];
    for (const url of urls) {
      const platform = detectPlatform(url);
      const batch = await this.importMedia(this.resolveLink(url), platform, formatId ?? 'auto', url);
      created.push(...batch);
    }
    return created;
  }

  async importResolved(media: VideoImportMedia, formatId: string): Promise<VideoImportTask[]> {
    this.assertEnabled();
    this.media.set(media.sourceUrl, media);
    return this.importMedia(Promise.resolve(media), media.platform, formatId, media.sourceUrl);
  }

  private async importMedia(
    mediaPromise: Promise<VideoImportMedia>,
    platform: VideoImportPlatform,
    formatId: string,
    sourceUrl?: string
  ): Promise<VideoImportTask[]> {
    const taskId = `web-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const now = Date.now();
    try {
      const media = await mediaPromise;
      const task: VideoImportTask = {
        id: taskId,
        sourceUrl: sourceUrl || media.sourceUrl,
        platform: media.platform,
        engine: media.engine,
        formatId,
        title: media.title,
        status: 'resolving',
        downloadedBytes: 0,
        totalBytes: null,
        speedBytesPerSec: 0,
        etaSeconds: null,
        importedAssetIds: [],
        startedAt: now,
        updatedAt: now,
      };
      this.tasks.set(task.id, task);
      this.pendingQueue.push(task.id);
      this.emit();
      void this.pumpQueue();
      return [task];
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const failedTask: VideoImportTask = {
        id: taskId,
        sourceUrl: sourceUrl ?? '',
        platform,
        engine: 'none',
        formatId,
        title: sourceUrl ?? 'Failed link',
        status: /cancelled|aborted/i.test(message) ? 'cancelled' : 'failed',
        downloadedBytes: 0,
        totalBytes: null,
        speedBytesPerSec: 0,
        etaSeconds: null,
        importedAssetIds: [],
        error: message,
        startedAt: now,
        updatedAt: now,
      };
      this.tasks.set(failedTask.id, failedTask);
      this.emit();
      return [failedTask];
    }
  }

  private async pumpQueue(): Promise<void> {
    if (!this.enabled) return;
    const maxConcurrent = this.getSettings().concurrentDownloads;
    while (this.activeTaskIds.size < maxConcurrent && this.pendingQueue.length > 0) {
      const nextId = this.pendingQueue.shift()!;
      const task = this.tasks.get(nextId);
      if (!task || this.cancelledIds.has(nextId)) continue;
      this.activeTaskIds.add(nextId);
      this.unsettledJobs++;
      void this.runTask(task)
        .catch(() => undefined)
        .finally(() => {
          this.unsettledJobs--;
          this.activeTaskIds.delete(nextId);
          void this.pumpQueue();
        });
    }
  }

  cancelTask(taskId: string): void {
    this.cancelledIds.add(taskId);
    const queueIdx = this.pendingQueue.indexOf(taskId);
    if (queueIdx >= 0) this.pendingQueue.splice(queueIdx, 1);
    this.cancelHandles.get(taskId)?.();
    this.cancelHandles.delete(taskId);
    this.appendLog('warn', 'task', `Cancelled task ${taskId}`);
    this.updateTask(taskId, { status: 'cancelled', speedBytesPerSec: 0, etaSeconds: null });
  }

  async retryTask(taskId: string): Promise<VideoImportTask[]> {
    this.assertEnabled();
    const task = this.tasks.get(taskId);
    if (!task) return this.listTasks();
    if (task.status !== 'failed' && task.status !== 'cancelled') return this.listTasks();
    this.cancelledIds.delete(taskId);
    this.updateTask(taskId, { status: 'resolving', error: undefined, downloadedBytes: 0 });
    this.pendingQueue.push(task.id);
    void this.pumpQueue();
    return this.listTasks();
  }

  clearFinishedTasks(): void {
    for (const [id, task] of this.tasks) {
      if (task.status === 'done' || task.status === 'failed' || task.status === 'cancelled') {
        this.tasks.delete(id);
        this.cancelHandles.delete(id);
      }
    }
    this.emit();
  }

  private async runTask(task: VideoImportTask): Promise<void> {
    try {
      const settings = this.getSettings();
      let media = this.media.get(task.sourceUrl);
      if (!media || (media.formats.length === 0 && media.gallery.length === 0)) {
        media = await this.resolveLink(task.sourceUrl);
      }
      const selected = selectPreferredFormat(media, task.formatId, settings.preferredMaxHeight);
      const directory = settings.downloadDir || defaultDownloadDirectory();
      fs.mkdirSync(directory, { recursive: true });
      const baseName = `${Date.now()}-${sanitizeFilename(media.title)}`;
      const taskPrefix = `vt-${task.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
      const outputTemplate = path.join(directory, `${taskPrefix}-${baseName}.%(ext)s`);
      const directTarget = path.join(directory, `${baseName}.${selected?.extension || 'mp4'}`);
      this.updateTask(task.id, {
        title: media.title,
        engine: media.engine,
        formatId: selected?.id ?? 'best',
        status: 'downloading',
        totalBytes: selected?.filesize ?? selected?.filesizeApprox ?? null,
      });

      let importedPaths: string[] = [];
      if (
        media.gallery.length > 0 &&
        (!selected || selected.id === 'gallery' || (!selected.hasVideo && !selected.hasAudio))
      ) {
        this.appendLog('info', 'download', `Downloading ${media.gallery.length} gallery images for "${media.title}"`);
        const totalImages = media.gallery.length;
        for (const [index, imageUrl] of media.gallery.entries()) {
          if (this.cancelledIds.has(task.id)) throw new Error('Cancelled');
          const imageTarget = path.join(directory, `${baseName}-${String(index + 1).padStart(2, '0')}.jpg`);
          const savedPath = await this.downloadDirect(
            imageUrl.startsWith('//') ? `https:${imageUrl}` : imageUrl,
            imageTarget,
            refererForPlatform(media.platform),
            task.id,
            () => undefined
          );
          const probe = await probeMediaAsset(savedPath);
          if (probe.kind !== 'image' && probe.kind !== 'video') {
            throw new Error(`FFprobe rejected gallery item ${index + 1}`);
          }
          importedPaths.push(savedPath);
          this.updateTask(task.id, {
            downloadedBytes: index + 1,
            totalBytes: totalImages,
          });
        }
      } else {
        const adapterId: MediaImportEngineId =
          media.engine === 'dtk-native' || media.engine === 'bugpk' ? media.engine : 'yt-dlp';
        const adapter = this.adapters.get(adapterId)!;
        if (adapterId === 'yt-dlp' && !this.engine.available) {
          await adapter.healthCheck();
        }
        const handle = adapter.download({
          taskId: task.id,
          url: media.sourceUrl || task.sourceUrl,
          platform: media.platform,
          format: selected,
          outputTemplate,
          directTarget,
          cookiesFilePath: settings.cookiesFilePath || undefined,
          onProgress: (downloaded, total, speed) => {
            this.updateTask(task.id, {
              downloadedBytes: downloaded,
              totalBytes: total ?? task.totalBytes,
              speedBytesPerSec: speed,
              etaSeconds: total && speed > 0 ? Math.ceil((total - downloaded) / speed) : null,
            });
          },
          onLog: (line) => {
            this.appendLog('info', adapterId, line);
          },
          onMerging: () => {
            this.updateTask(task.id, { status: 'merging' });
          },
          directDownloader: (url, destination, referer, tId, onProgress, signal) =>
            this.downloadDirect(url, destination, referer, tId, onProgress, signal),
        });
        this.cancelHandles.set(task.id, handle.cancel);
        const destination = await handle.promise;
        this.cancelHandles.delete(task.id);
        const probe = await probeMediaAsset(destination);
        if (probe.kind !== 'video' && probe.kind !== 'audio' && probe.kind !== 'image') {
          throw new Error('FFprobe could not identify a playable media stream.');
        }
        this.appendLog(
          'info',
          'ffprobe',
          `Verified ${path.basename(destination)} (${probe.kind}, ${probe.width ?? 0}x${probe.height ?? 0}, ${probe.duration?.toFixed(1) ?? 0}s)`
        );
        importedPaths = [destination];
      }

      if (importedPaths.length === 0) throw new Error('Download completed but no output file was found.');
      const finalPath = importedPaths[0];
      const totalSize = importedPaths.reduce((acc, filePath) => acc + fs.statSync(filePath).size, 0);
      const imported = settings.autoImportToProject ? await this.store.importFiles(importedPaths) : [];
      this.updateTask(task.id, {
        status: 'done',
        destinationPath: finalPath,
        downloadedBytes: totalSize,
        totalBytes: totalSize,
        speedBytesPerSec: 0,
        etaSeconds: 0,
        importedAssetIds: imported.map((asset) => asset.id),
      });
      this.appendLog('info', 'import', `Completed "${media.title}" -> ${imported.length} asset(s) imported.`);
    } catch (err) {
      const isCancelled = this.cancelledIds.has(task.id) || (err instanceof Error && err.message === 'Cancelled');
      const message = isCancelled ? 'Cancelled' : err instanceof Error ? err.message : String(err);
      if (!isCancelled) {
        this.appendLog('error', 'task', `Task "${task.title}" failed: ${message}`);
      }
      this.updateTask(task.id, {
        status: isCancelled ? 'cancelled' : 'failed',
        error: isCancelled ? undefined : message,
        speedBytesPerSec: 0,
        etaSeconds: null,
      });
    }
  }

  private downloadDirect(
    url: string,
    destination: string,
    referer: string | undefined,
    taskId: string,
    onProgress: (downloaded: number, total: number | null, speed: number) => void,
    signal?: AbortSignal
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted || this.cancelledIds.has(taskId)) {
        reject(new Error('Cancelled'));
        return;
      }
      const partPath = `${destination}.part`;
      const protocol = url.startsWith('https:') ? https : http;
      let downloaded = 0;
      let lastTick = Date.now();
      let windowBytes = 0;
      const headers: Record<string, string> = { 'User-Agent': 'Mozilla/5.0' };
      if (referer) headers.Referer = referer;
      let resumeFrom = 0;
      if (fs.existsSync(partPath)) resumeFrom = fs.statSync(partPath).size;
      if (resumeFrom > 0) headers.Range = `bytes=${resumeFrom}-`;
      let activeResponse: http.IncomingMessage | null = null;
      let activeOutput: fs.WriteStream | null = null;
      const cleanupStreams = () => {
        if (activeOutput) {
          activeOutput.destroy();
          activeOutput = null;
        }
        if (activeResponse) {
          activeResponse.destroy();
          activeResponse = null;
        }
      };
      const request = protocol.get(url, { headers }, (response) => {
        activeResponse = response;
        const contentLength = Number(response.headers['content-length']) || null;
        if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400) {
          const location = response.headers.location;
          if (location) {
            response.resume();
            this.downloadDirect(
              new URL(location, url).toString(),
              destination,
              referer,
              taskId,
              onProgress,
              signal
            ).then(resolve, reject);
            return;
          }
        }
        if (response.statusCode === 206) {
          downloaded = resumeFrom;
        } else if (response.statusCode === 200 && resumeFrom > 0) {
          resumeFrom = 0;
          downloaded = 0;
          if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
        }
        const total = contentLength ? contentLength + (response.statusCode === 206 ? resumeFrom : 0) : null;
        if (response.statusCode !== 200 && response.statusCode !== 206) {
          response.resume();
          reject(new Error(`Direct download HTTP ${response.statusCode}`));
          return;
        }
        const output = fs.createWriteStream(partPath, { flags: resumeFrom > 0 ? 'a' : 'w' });
        activeOutput = output;
        response.on('data', (chunk: Buffer) => {
          if (signal?.aborted || this.cancelledIds.has(taskId)) {
            cleanupStreams();
            request.destroy(new Error('Cancelled'));
            return;
          }
          downloaded += chunk.length;
          windowBytes += chunk.length;
          const now = Date.now();
          if (now - lastTick >= 250) {
            onProgress(downloaded, total, Math.round((windowBytes / (now - lastTick)) * 1000));
            lastTick = now;
            windowBytes = 0;
          }
        });
        response.pipe(output);
        output.on('finish', () => {
          activeOutput = null;
          activeResponse = null;
          if (fs.existsSync(destination)) fs.unlinkSync(destination);
          fs.renameSync(partPath, destination);
          onProgress(fs.statSync(destination).size, fs.statSync(destination).size, 0);
          resolve(destination);
        });
        output.on('error', reject);
        response.on('error', reject);
      });
      request.on('error', reject);
      const abortDownload = () => {
        cleanupStreams();
        request.destroy(new Error('Cancelled'));
      };
      signal?.addEventListener('abort', abortDownload, { once: true });
      this.cancelHandles.set(taskId, abortDownload);
    });
  }

  async streamRemote(url: string, range?: string): Promise<unknown> {
    this.assertEnabled();
    return new Promise((resolve, reject) => {
      const protocol = url.startsWith('https:') ? https : http;
      const referer = cdnRefererForUrl(url);
      const request = protocol.get(
        url,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            ...(referer ? { Referer: referer } : {}),
            ...(range ? { Range: range } : {}),
          },
        },
        (response) => {
          if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400) {
            const location = response.headers.location;
            if (location) {
              response.resume();
              this.streamRemote(new URL(location, url).toString(), range).then(resolve, reject);
              return;
            }
          }
          resolve({
            status: response.statusCode ?? 500,
            contentType: response.headers['content-type'] ?? 'video/mp4',
            contentLength: response.headers['content-length'],
            contentRange: response.headers['content-range'],
            acceptRanges: response.headers['accept-ranges'] ?? 'bytes',
            body: response,
          });
        }
      );
      request.on('error', reject);
    });
  }
}

export function toPluginSummary(plugin: MediaImportService): PluginSummary {
  const health = plugin.getHealth();
  return {
    id: plugin.id,
    name: plugin.name,
    nameZh: plugin.nameZh,
    version: plugin.version,
    description: plugin.description,
    descriptionZh: plugin.descriptionZh,
    enabled: plugin.isEnabled(),
    healthy: health.healthy,
    error: health.error,
  };
}
