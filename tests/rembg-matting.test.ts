import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FFMPEG_BIN, FFPROBE_BIN } from '../src/main/engine/ffmpeg';
import { MCPServer } from '../src/main/mcp/server';
import { registerRembgMattingForMcp } from '../src/main/mcp/tools';
import { PluginManager } from '../src/main/plugins/manager';
import { RembgMattingService, VALID_REMBG_MODELS } from '../src/main/plugins/rembg-matting/service';
import { ProjectStore } from '../src/main/state';
import { PLUGIN_MARKETPLACE_CATALOG } from '../src/shared/pluginMarketplace';

const execFileAsync = promisify(execFile);

describe('rembg AI Matting Plugin & Sticker Cutout', () => {
  let tmpDir: string;
  let sampleImg: string;
  let sampleVid: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-rembg-test-'));
    sampleImg = path.join(tmpDir, 'subject.png');
    sampleVid = path.join(tmpDir, 'subject.mp4');

    // Clean silhouette test card (non-green-screen busy gradient + center subject)
    await execFileAsync(FFMPEG_BIN, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=#334155:s=320x240:d=1',
      '-vf',
      "drawbox=x=110:y=35:w=100:h=170:color=#F59E0B:t=fill,drawbox=x=130:y=45:w=60:h=60:color=#FDE68A:t=fill",
      '-frames:v',
      '1',
      sampleImg,
    ]);
    await execFileAsync(FFMPEG_BIN, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=#334155:s=320x240:d=0.6:r=10',
      '-f',
      'lavfi',
      '-i',
      'sine=f=440:d=0.6',
      '-vf',
      "drawbox=x=110:y=35:w=100:h=170:color=#F59E0B:t=fill,drawbox=x=130:y=45:w=60:h=60:color=#FDE68A:t=fill",
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      sampleVid,
    ]);
  });

  afterAll(() => {
    registerRembgMattingForMcp(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('registers rembg-matting in PluginManager and Marketplace catalog', async () => {
    const store = new ProjectStore();
    const pm = new PluginManager();
    const svc = new RembgMattingService(store);
    pm.register(svc);
    await pm.initAll();

    const listed = pm.list();
    const entry = listed.find((p) => p.id === 'rembg-matting');
    expect(entry).toBeDefined();
    expect(entry?.enabled).toBe(true);
    expect(entry?.healthy).toBe(true);

    await pm.setEnabled('rembg-matting', false);
    expect(pm.isEnabled('rembg-matting')).toBe(false);
    await pm.setEnabled('rembg-matting', true);
    expect(pm.isEnabled('rembg-matting')).toBe(true);

    const mkt = PLUGIN_MARKETPLACE_CATALOG.find((p) => p.id === 'rembg-matting');
    expect(mkt).toBeDefined();
    expect(mkt?.actionType).toBe('open_rembg');
    expect(mkt?.status).toBe('installed');
  });

  it('exposes rembg_status and executes real cutout + sticker white border + Text-Behind-Speaker export', async () => {
    const store = new ProjectStore();
    store.mutate((d) => {
      d.exportDir = tmpDir;
    });
    const svc = new RembgMattingService(store);
    registerRembgMattingForMcp(svc);
    const mcp = new MCPServer(store);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const res = await mcp.handleRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      const payload = res?.result as {
        isError?: boolean;
        content: Array<{ type: string; text?: string; data?: string }>;
      };
      if (payload.isError) throw new Error(payload.content[0]?.text ?? 'MCP tool error');
      return payload.content;
    };

    const status = JSON.parse((await call('rembg_status'))[0].text ?? '{}') as {
      ready: boolean;
      cachedModels?: string[];
      available_models: string[];
    };
    expect(status.available_models).toEqual(VALID_REMBG_MODELS);
    if (!status.ready || !status.cachedModels?.includes('u2net_human_seg')) {
      return;
    }

    const imp = JSON.parse((await call('import_media', { paths: [sampleImg, sampleVid] }))[0].text ?? '{}') as {
      imported: Array<{ id: string }>;
    };
    const [imgId, vidId] = imp.imported.map((a) => a.id);

    // 1. Image cutout with white sticker border
    const imgCut = JSON.parse(
      (
        await call('rembg_cutout', {
          asset_id: imgId,
          model: 'u2net_human_seg',
          border_width: 6,
          border_color: '#FFFFFF',
        })
      )[0].text ?? '{}'
    ) as { output_path: string; asset: { id: string; kind: string } };
    expect(imgCut.asset.kind).toBe('image');
    expect(fs.existsSync(imgCut.output_path)).toBe(true);
    expect(imgCut.output_path.toLowerCase().endsWith('.png')).toBe(true);

    // 2. Video clip cutout + xuan_paper explainer board + Text-Behind-Speaker on V2
    const added = JSON.parse((await call('add_clip', { asset_id: vidId, start: 0, duration: 0.6 }))[0].text ?? '{}') as {
      added: Array<{ id: string; kind: string }>;
    };
    const vClipId = added.added.find((c) => c.kind === 'video')!.id;

    const vidCut = JSON.parse(
      (
        await call('rembg_cutout', {
          clip_id: vClipId,
          model: 'u2net_human_seg',
          border_width: 6,
          border_color: '#FFFFFF',
          fps: 10,
          max_width: 320,
          backdrop_style: 'xuan_paper',
          behind_text: 'AI 抠图字在人后',
        })
      )[0].text ?? '{}'
    ) as {
      output_path: string;
      backdrop_clip_id?: string;
      behind_text_clip_id?: string;
      clip_id?: string;
      track?: string;
      frame_count: number;
    };
    expect(vidCut.output_path.toLowerCase().endsWith('.webm')).toBe(true);
    expect(fs.existsSync(vidCut.output_path)).toBe(true);
    expect(vidCut.frame_count).toBeGreaterThanOrEqual(4);
    expect(vidCut.backdrop_clip_id).toBeTruthy();
    expect(vidCut.behind_text_clip_id).toBeTruthy();
    expect(vidCut.clip_id).toBeTruthy();
    expect(vidCut.track).toBe('V3');

    // Verify WebM preserves yuva420p alpha channel
    const webmProbe = await execFileAsync(FFPROBE_BIN, [
      '-v',
      'error',
      '-c:v',
      'libvpx-vp9',
      '-show_entries',
      'stream=codec_name,pix_fmt:stream_tags',
      '-of',
      'json',
      vidCut.output_path,
    ]);
    const webmStreams = JSON.parse(webmProbe.stdout) as {
      streams: Array<{ codec_name: string; pix_fmt: string; tags?: { alpha_mode?: string } }>;
    };
    expect(webmStreams.streams[0]?.codec_name).toBe('vp9');
    expect(webmStreams.streams[0]?.pix_fmt).toBe('yuva420p');
    expect(webmStreams.streams[0]?.tags?.alpha_mode).toBe('1');

    // Verify A1 audio was preserved alongside V1+V2+V3 layers
    expect(store.project.clips.some((c) => c.kind === 'audio')).toBe(true);

    const frame = await call('get_frame', { time: 0.2 });
    expect((frame[0].data ?? '').length).toBeGreaterThan(2000);

    const expRes = JSON.parse(
      (await call('export', { name: 'rembg-sticker-e2e', height: 240, quality: 'web', wait: true }))[0].text ?? '{}'
    ) as { status: string; file: string; error?: string };
    expect(expRes.error).toBeUndefined();
    expect(expRes.status).toBe('done');
    expect(fs.existsSync(expRes.file)).toBe(true);
    expect(fs.statSync(expRes.file).size).toBeGreaterThan(2000);
  }, 90000);
});
