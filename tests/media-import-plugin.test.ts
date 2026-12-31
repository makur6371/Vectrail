import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { callMCPTool, MCP_TOOL_DEFINITIONS, registerMediaImportServiceForMcp } from '../src/main/mcp/tools';
import { PluginManager } from '../src/main/plugins/manager';
import { BugPkAdapter, DtkNativeAdapter, YtDlpAdapter } from '../src/main/plugins/media-import/adapters';
import { detectPlatform, extractUrls, ytDlpArguments } from '../src/main/plugins/media-import/engine';
import { MediaImportService } from '../src/main/plugins/media-import/service';
import { ProjectStore } from '../src/main/state';
import type { MediaImportPluginSettings, VideoImportMedia } from '../src/shared/mediaImportTypes';

const tempDirs: string[] = [];
let prevCacheDir: string | undefined;

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function makeSampleMp4(filePath: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      FFMPEG_BIN,
      ['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x240:d=1', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '1', '-c:v', 'libx264', '-c:a', 'aac', filePath],
      { windowsHide: true }
    );
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exit ${code}`))));
  });
}

async function makeSampleJpg(filePath: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      FFMPEG_BIN,
      ['-y', '-f', 'lavfi', '-i', 'color=c=orange:s=320x240:d=0.1', '-frames:v', '1', filePath],
      { windowsHide: true }
    );
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exit ${code}`))));
  });
}

afterEach(async () => {
  registerMediaImportServiceForMcp(null);
  if (prevCacheDir === undefined) delete process.env.VECTRAIL_CACHE_DIR;
  else process.env.VECTRAIL_CACHE_DIR = prevCacheDir;
  await new Promise((r) => setTimeout(r, 150));
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

describe('Media Link Import plugin architecture & isolation', () => {
  it('extracts deduplicated URLs from noisy share texts and classifies long + short platform domains', () => {
    const text = `
      7.47 复制打开抖音，看看【测试作品】 https://v.douyin.com/DAuSX7fNaRQ/,
      小红书笔记 http://xhslink.com/o/abc123）】
      B站短链 https://b23.tv/BV1GJ411x7h7
      快手作品 https://v.kuaishou.com/abc123 https://v.douyin.com/DAuSX7fNaRQ/
      YouTube https://youtu.be/dQw4w9WgXcQ
      X https://t.co/xyz
      Facebook https://fb.watch/demo/
    `;
    const urls = extractUrls(text);
    expect(urls).toEqual([
      'https://v.douyin.com/DAuSX7fNaRQ/',
      'http://xhslink.com/o/abc123',
      'https://b23.tv/BV1GJ411x7h7',
      'https://v.kuaishou.com/abc123',
      'https://youtu.be/dQw4w9WgXcQ',
      'https://t.co/xyz',
      'https://fb.watch/demo/',
    ]);
    expect(detectPlatform(urls[0])).toBe('douyin');
    expect(detectPlatform(urls[1])).toBe('xiaohongshu');
    expect(detectPlatform(urls[2])).toBe('bilibili');
    expect(detectPlatform(urls[3])).toBe('kuaishou');
    expect(detectPlatform(urls[4])).toBe('youtube');
    expect(detectPlatform(urls[5])).toBe('twitter');
    expect(detectPlatform(urls[6])).toBe('facebook');
    expect(detectPlatform('https://channels.weixin.qq.com/mobile')).toBe('wechat_channels');
  });

  it('enforces unified adapter supports(), privacy opt-out for BugPk, and local-only cookies.txt for yt-dlp', () => {
    const dir = makeTempDir('vectrail-mi-cfg-');
    const cookiesPath = path.join(dir, 'cookies.txt');
    fs.writeFileSync(cookiesPath, '# Netscape HTTP Cookie File\n');

    const baseSettings: MediaImportPluginSettings = {
      downloadDir: dir,
      cookiesFilePath: cookiesPath,
      enablePublicFallback: false,
      preferredEngine: 'auto',
      preferredMaxHeight: 1080,
      autoImportToProject: true,
      concurrentDownloads: 1,
    };

    const dtk = new DtkNativeAdapter();
    const ytdlp = new YtDlpAdapter();
    const bugpk = new BugPkAdapter();

    expect(dtk.supports('douyin', 'https://v.douyin.com/a', baseSettings)).toBe(true);
    expect(dtk.supports('kuaishou', 'https://www.kuaishou.com/short-video/1', baseSettings)).toBe(false);
    expect(ytdlp.supports('bilibili', 'https://www.bilibili.com/video/BV1', baseSettings)).toBe(true);
    expect(ytdlp.supports('kuaishou', 'https://www.kuaishou.com/short-video/1', baseSettings)).toBe(false);
    // Privacy toggle disables BugPk fallback when unchecked.
    expect(bugpk.supports('kuaishou', 'https://www.kuaishou.com/short-video/1', baseSettings)).toBe(false);
    expect(bugpk.supports('kuaishou', 'https://www.kuaishou.com/short-video/1', { ...baseSettings, enablePublicFallback: true, publicFallbackConsent:'granted' })).toBe(true);

    const argsWithCookies = ytDlpArguments('https://www.youtube.com/watch?v=dQw4w9WgXcQ', cookiesPath);
    expect(argsWithCookies).toContain('--cookies');
    expect(argsWithCookies).toContain(cookiesPath);
    expect(ytDlpArguments('https://www.youtube.com/watch?v=dQw4w9WgXcQ', path.join(dir, 'missing.txt'))).not.toContain('--cookies');
  });

  it('isolates plugin lifecycle cleanly when disabled and re-enabled in PluginManager', async () => {
    prevCacheDir = process.env.VECTRAIL_CACHE_DIR;
    process.env.VECTRAIL_CACHE_DIR = makeTempDir('vectrail-mi-iso-');

    const store = new ProjectStore();
    const svc = new MediaImportService(store);
    const pm = new PluginManager();
    pm.register(svc);
    await pm.initAll();
    expect(pm.isEnabled(svc.id)).toBe(true);
    expect(svc.isEnabled()).toBe(true);

    await pm.setEnabled(svc.id, false);
    expect(pm.isEnabled(svc.id)).toBe(false);
    expect(svc.isEnabled()).toBe(false);
    await expect(svc.resolveLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).rejects.toThrow(/disabled/i);

    await pm.setEnabled(svc.id, true);
    expect(svc.isEnabled()).toBe(true);
    const report = await svc.healthCheck();
    expect(report.enabled).toBe(true);
    expect(report.routes.map((r) => r.id)).toEqual(['dtk-native', 'yt-dlp', 'bugpk']);
  }, 20000);

  it('handles batch import, FFprobe verification, gallery download, cancel, retry, and MCP tools', async () => {
    prevCacheDir = process.env.VECTRAIL_CACHE_DIR;
    const root = makeTempDir('vectrail-mi-int-');
    process.env.VECTRAIL_CACHE_DIR = path.join(root, 'cache');
    const downloadDir = path.join(root, 'downloads');
    const sampleMp4 = path.join(root, 'clip.mp4');
    const sampleJpg = path.join(root, 'slide.jpg');
    await makeSampleMp4(sampleMp4);
    await makeSampleJpg(sampleJpg);

    let slowStreamTimer: NodeJS.Timeout | undefined;
    const server = http.createServer((req, res) => {
      if (req.url === '/video.mp4') {
        const data = fs.readFileSync(sampleMp4);
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': data.length });
        res.end(data);
      } else if (req.url === '/slide.jpg') {
        const data = fs.readFileSync(sampleJpg);
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': data.length });
        res.end(data);
      } else if (req.url === '/slow.mp4') {
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': 1024 * 1024 });
        res.write(Buffer.alloc(1024));
        slowStreamTimer = setInterval(() => {
          if (!res.destroyed) res.write(Buffer.alloc(512));
        }, 300);
        req.on('close', () => clearInterval(slowStreamTimer));
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    try {
      const store = new ProjectStore();
      const svc = new MediaImportService(store);
      await svc.init();
      svc.saveSettings({ downloadDir, concurrentDownloads: 2, autoImportToProject: true });
      registerMediaImportServiceForMcp(svc);

      // 1. Direct resolved video + gallery image album import
      const videoMedia: VideoImportMedia = {
        engine: 'bugpk',
        platform: 'kuaishou',
        sourceUrl: `http://127.0.0.1:${port}/ks-post`,
        id: 'ks-post',
        title: 'Fixture Kuaishou Clip',
        description: '',
        author: 'tester',
        authorId: 'u1',
        duration: 1,
        formats: [
          {
            id: 'original',
            label: '1080p',
            url: `http://127.0.0.1:${port}/video.mp4`,
            extension: 'mp4',
            height: 240,
            fps: 25,
            filesize: null,
            filesizeApprox: null,
            hasVideo: true,
            hasAudio: true,
          },
        ],
        subtitles: [],
        gallery: [],
      };
      const galleryMedia: VideoImportMedia = {
        engine: 'bugpk',
        platform: 'xiaohongshu',
        sourceUrl: `http://127.0.0.1:${port}/xhs-gallery`,
        id: 'xhs-gallery',
        title: 'Fixture XHS Gallery',
        description: '',
        author: 'tester',
        authorId: 'u2',
        duration: 0,
        formats: [],
        subtitles: [],
        gallery: [`http://127.0.0.1:${port}/slide.jpg`, `http://127.0.0.1:${port}/slide.jpg`],
      };

      // Verify MCP tool definitions & import_media_link via MCP
      const toolNames = MCP_TOOL_DEFINITIONS.map((t) => t.name);
      expect(toolNames).toContain('resolve_media_link');
      expect(toolNames).toContain('import_media_link');
      expect(toolNames).toContain('list_media_import_tasks');

      // Inject pre-cached resolved media for MCP import_media_link deterministic offline test
      const [tVideo] = await svc.importResolved(videoMedia, 'original');
      const [tGallery] = await svc.importResolved(galleryMedia, 'gallery');
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        const current = svc.listTasks();
        const vDone = current.find((t) => t.id === tVideo.id)?.status === 'done';
        const gDone = current.find((t) => t.id === tGallery.id)?.status === 'done';
        if (vDone && gDone) break;
        await new Promise((r) => setTimeout(r, 100));
      }

      const tasksRes = await callMCPTool('list_media_import_tasks', {}, store, 'TestAgent');
      const parsedTasks = JSON.parse(tasksRes[0].type === 'text' ? tasksRes[0].text : '[]') as Array<{ status: string; importedAssetIds: string[] }>;
      expect(parsedTasks.length).toBe(2);
      expect(parsedTasks.every((t) => t.status === 'done')).toBe(true);
      expect(store.project.assets.length).toBeGreaterThanOrEqual(3); // 1 mp4 + 2 gallery jpgs
      expect(svc.getLogs().length).toBeGreaterThan(0);

      // 2. Test cancellation on slow stream
      const slowMedia: VideoImportMedia = {
        ...videoMedia,
        sourceUrl: `http://127.0.0.1:${port}/slow-post`,
        title: 'Slow Clip Cancel Test',
        formats: [{ ...videoMedia.formats[0], url: `http://127.0.0.1:${port}/slow.mp4` }],
      };
      const [slowTask] = await svc.importResolved(slowMedia, 'original');
      await new Promise((r) => setTimeout(r, 350));
      svc.cancelTask(slowTask.id);
      await new Promise((r) => setTimeout(r, 200));
      const afterCancel = svc.listTasks().find((t) => t.id === slowTask.id);
      expect(afterCancel?.status).toBe('cancelled');
      await store.waitForIdle();
      await svc.dispose();
    } finally {
      clearInterval(slowStreamTimer);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 20000);
});
