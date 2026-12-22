import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FFMPEG_BIN, FFPROBE_BIN } from '../src/main/engine/ffmpeg';
import { MCPServer } from '../src/main/mcp/server';
import { ProjectStore } from '../src/main/state';
import { createEmptyProject } from '../src/shared/project';
import { appendReferenceTalk } from '../src/shared/referenceTalk';
import { appendReferenceWealth } from '../src/shared/referenceWealth';
import { renderTimelineFrameJpeg } from '../src/main/engine/exporter';
import { appendReferenceTutorial } from '../src/shared/referenceTutorial';
const execAsync = promisify(execFile);

describe('editable tutorial export', () => {
  const originalCache = process.env.VECTRAIL_CACHE_DIR;
  let tmp: string;
  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-reference-tutorial-'));
    process.env.VECTRAIL_CACHE_DIR = tmp;
  });
  afterAll(() => {
    if (originalCache === undefined) delete process.env.VECTRAIL_CACHE_DIR;
    else process.env.VECTRAIL_CACHE_DIR = originalCache;
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('exports presenter, silent screen splice, and presenter again with continuous audio', async () => {
    const hostPath = path.join(tmp, 'host.mp4');
    const screenPath = path.join(tmp, 'screen.mp4');
    const opt = { windowsHide: true };
    await execAsync(FFMPEG_BIN, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=640x360:r=30:d=12',
      '-f', 'lavfi', '-i', 'sine=frequency=450:duration=12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', hostPath], opt);
    await execAsync(FFMPEG_BIN, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=640x360:r=30:d=6',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', screenPath], opt);
    const store = new ProjectStore();
    store.replaceProject(createEmptyProject(640, 360, 30), false);
    const [host, screen] = await store.importFiles([hostPath, screenPath]);
    await store.waitForIdle();
    expect(host?.hasAudio).toBe(true);
    expect(screen?.hasAudio).toBe(false);
    const timeline = appendReferenceTutorial(store.project, host.id, screen.id);
    store.replaceProject(timeline.project, true);
    const out = await new MCPServer(store).handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'export', arguments: { name: 'reference-tutorial-qa', height: 360, quality: 'web', wait: true } },
    });
    const result = JSON.parse((out?.result as { content: { text: string }[] }).content[0].text);
    expect(result).toMatchObject({ status: 'done' });
    const probed = await execAsync(FFPROBE_BIN, ['-v', 'error', '-show_streams', '-of', 'json', result.file], opt);
    const streams = JSON.parse(probed.stdout).streams as Array<{ codec_type: string; duration: string }>;
    expect(Number(streams.find((x) => x.codec_type === 'audio')?.duration)).toBeCloseTo(11, 1);
    for (const [at, ch] of [[1, 0], [5, 2], [9, 0]]) {
      const { stdout } = await execAsync(FFMPEG_BIN, ['-v', 'error', '-ss', String(at), '-i', result.file, '-frames:v', '1',
        '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { ...opt, encoding: 'buffer', maxBuffer: 4 * 1024 * 1024 });
      expect(stdout[(40 * 640 + 40) * 3 + ch]).toBeGreaterThan(200);
    }
  }, 60000);

  it('renders a circular presenter on the right and keeps the left dark canvas outside the mask', async () => {
    const hostPath = path.join(tmp, 'wealth-host.mp4');
    const opt = { windowsHide: true };
    await execAsync(FFMPEG_BIN, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=640x360:r=30:d=13',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', hostPath], opt);
    const store = new ProjectStore();
    store.replaceProject(createEmptyProject(640, 360, 30), false);
    const [host] = await store.importFiles([hostPath]);
    await store.waitForIdle();
    const timeline = appendReferenceWealth(store.project, host.id);
    const still = await renderTimelineFrameJpeg(timeline.project, 3.8, {}, 640);
    expect(still).toBeDefined();
    const stillPath = path.join(tmp, 'wealth-still.jpg');
    fs.writeFileSync(stillPath, still!);
    const { stdout } = await execAsync(FFMPEG_BIN, ['-v', 'error', '-i', stillPath, '-frames:v', '1',
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { ...opt, encoding: 'buffer', maxBuffer: 4 * 1024 * 1024 });
    const redAt = (x: number, y: number) => stdout[(y * 640 + x) * 3];
    expect(redAt(555, 140)).toBeGreaterThan(200);
    expect(redAt(550, 50)).toBeLessThan(85);
    expect(timeline.project.clips.some((c) => c.kind === 'video' && c.start <= 6.3 && c.start + c.duration > 6.3)).toBe(false);
    expect(timeline.project.clips.filter((c) => c.kind === 'video').map((c) => c.start)).toEqual([0, 8.4]);
  }, 60000);

  it('preserves one speech track, left/right visual timing, and independently editable highlight text', async () => {
    const hostPath = path.join(tmp, 'portrait-host.mp4');
    const opt = { windowsHide: true };
    await execAsync(FFMPEG_BIN, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=360x640:r=30:d=11',
      '-f', 'lavfi', '-i', 'sine=frequency=450:duration=11', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', hostPath], opt);
    const store = new ProjectStore();
    store.replaceProject(createEmptyProject(360, 640, 30), false);
    const [host] = await store.importFiles([hostPath]);
    await store.waitForIdle();
    const { project } = appendReferenceTalk(store.project, host.id);
    expect(project.clips.filter((clip) => clip.kind === 'audio')).toHaveLength(1);
    const video = project.clips.filter((clip) => clip.kind === 'video');
    expect(video.map((clip) => clip.transform?.x)).toEqual([.25, -.25]);
    expect(video.every((clip) => !clip.linkID && clip.start === 0 && clip.duration === 10)).toBe(true);
    expect(project.clips.filter((clip) => clip.text?.color.b === .18).length).toBe(5);
    const output = await renderTimelineFrameJpeg(project, 2, {}, 360);
    expect(output).toBeDefined();
    const png = path.join(tmp, 'speech-still.jpg');
    fs.writeFileSync(png, output!);
    const { stdout } = await execAsync(FFMPEG_BIN,
      ['-v', 'error', '-i', png, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
      { ...opt, encoding: 'buffer', maxBuffer: 5 * 1024 * 1024 });
    const pixel = (x: number, y: number) => stdout[(y * 360 + x) * 3];
    expect(pixel(75, 175)).toBeGreaterThan(170);
    expect(pixel(270, 175)).toBeGreaterThan(170);
    expect(pixel(270, 500)).toBeLessThan(95);
  }, 60000);
});

