import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { VectrailReviewDaemon } from '../src/cli/daemon';

const execFileAsync = promisify(execFile);

function removeDirBestEffort(dir: string): void {
  // Windows can still hold a transient handle on the temp tree right after the
  // daemon releases its lock file, which makes the first rmSync fail with
  // EPERM. Retry briefly, then leave it to the OS temp cleaner rather than
  // failing the whole suite on cleanup.
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      return;
    } catch {
      // retry
    }
  }
}

describe('CLI daemon sequence size', () => {
  let tmpDir: string;
  let prevCacheDir: string | undefined;
  let smallVideo: string;
  let projectPath: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-cli-seq-'));
    prevCacheDir = process.env.VECTRAIL_CACHE_DIR;
    process.env.VECTRAIL_CACHE_DIR = path.join(tmpDir, 'cache');
    smallVideo = path.join(tmpDir, 'small-320x180.mp4');
    projectPath = path.join(tmpDir, 'seq-project.vectrail');
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=320x180:rate=24:duration=2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        smallVideo,
      ],
      { windowsHide: true, timeout: 30000 }
    );
  }, 45000);

  afterAll(async () => {
    if (prevCacheDir === undefined) delete process.env.VECTRAIL_CACHE_DIR;
    else process.env.VECTRAIL_CACHE_DIR = prevCacheDir;
    removeDirBestEffort(tmpDir);
  });

  it('keeps an explicitly requested sequence size when the first media is imported', async () => {
    const daemon = new VectrailReviewDaemon({ runtimeDir: path.join(tmpDir, 'runtime') });
    const state = await daemon.start({
      createProjectPath: projectPath,
      port: 0,
      width: 1280,
      height: 720,
      fps: 30,
    });
    try {
      expect(state.port).toBeGreaterThan(0);
      // ProjectStore auto-fits the canvas to an imported video while the
      // sequence is unlocked; an explicit CLI request must win.
      const store = (daemon as unknown as { store: { importFiles: (p: string[]) => Promise<unknown> } }).store;
      await store.importFiles([smallVideo]);
      const project = (
        daemon as unknown as { store: { project: { width: number; height: number; fps: number; settingsLocked?: boolean } } }
      ).store.project;
      expect(project.width).toBe(1280);
      expect(project.height).toBe(720);
      expect(project.fps).toBe(30);
      expect(project.settingsLocked).toBe(true);
    } finally {
      await daemon.stop();
    }
  });

  it('still auto-fits the canvas when no sequence size was requested', async () => {
    const autoPath = path.join(tmpDir, 'auto-project.vectrail');
    const daemon = new VectrailReviewDaemon({ runtimeDir: path.join(tmpDir, 'runtime-auto') });
    await daemon.start({ createProjectPath: autoPath, port: 0 });
    try {
      const store = (daemon as unknown as { store: { importFiles: (p: string[]) => Promise<unknown> } }).store;
      await store.importFiles([smallVideo]);
      const project = (
        daemon as unknown as { store: { project: { width: number; height: number } } }
      ).store.project;
      expect(project.width).toBe(320);
      expect(project.height).toBe(180);
    } finally {
      await daemon.stop();
    }
  });
});
