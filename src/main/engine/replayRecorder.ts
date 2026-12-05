import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BrowserWindow } from 'electron';
import { FFMPEG_BIN } from './ffmpeg';
import type { ProjectStore } from '../state';

export interface ReplayCaptureResult {
  ok: boolean;
  filePath?: string;
  frames: number;
  durationSec: number;
  error?: string;
}

export class ReplayCaptureController {
  private proc: ChildProcess | null = null;
  private timer: NodeJS.Timeout | null = null;
  private capturing = false;
  private stopping: Promise<ReplayCaptureResult> | null = null;
  private outPath = '';
  private frames = 0;
  private startedAt = 0;
  private fps = 30;
  private store: ProjectStore;
  private stderr = '';

  constructor(store: ProjectStore) {
    this.store = store;
  }

  isActive(): boolean {
    return Boolean(this.proc && !this.stopping);
  }

  async start(win: BrowserWindow, fps = 30): Promise<string> {
    if (this.proc || this.stopping) {
      await this.stop().catch(() => undefined);
    }
    const dir = path.join(os.homedir(), 'Videos', 'Vectrail', 'Replays');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    this.outPath = path.join(dir, `Vectrail-Replay-${stamp}.mp4`);
    this.frames = 0;
    this.fps = Math.max(15, Math.min(60, Math.round(fps)));
    this.startedAt = Date.now();
    this.stderr = '';
    this.stopping = null;

    const proc = spawn(
      FFMPEG_BIN,
      [
        '-y',
        '-f',
        'image2pipe',
        '-vcodec',
        'png',
        '-framerate',
        String(this.fps),
        '-i',
        'pipe:0',
        '-vf',
        'scale=trunc(iw/2)*2:trunc(ih/2)*2',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '17',
        '-pix_fmt',
        'yuv420p',
        this.outPath,
      ],
      { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true }
    );
    this.proc = proc;
    proc.stderr?.on('data', (chunk: Buffer) => {
      this.stderr += chunk.toString('utf8');
      if (this.stderr.length > 4000) this.stderr = this.stderr.slice(-4000);
    });

    this.store.setReplayCapture({
      active: true,
      frames: 0,
      startedAt: this.startedAt,
      outputPath: this.outPath,
    });

    const intervalMs = Math.max(16, Math.round(1000 / this.fps));
    const tick = async () => {
      if (!this.proc || this.stopping || this.capturing || win.isDestroyed()) return;
      this.capturing = true;
      try {
        const img = await win.webContents.capturePage();
        if (!this.proc || this.stopping || !this.proc.stdin?.writable) return;
        const buf = img.toPNG();
        this.proc.stdin.write(buf);
        this.frames++;
        if (this.frames % 10 === 0) {
          this.store.setReplayCapture({
            active: true,
            frames: this.frames,
            startedAt: this.startedAt,
            outputPath: this.outPath,
          });
        }
      } catch {
        // ignore single-frame transient capture glitch
      } finally {
        this.capturing = false;
      }
    };

    await tick();
    this.timer = setInterval(() => {
      void tick();
    }, intervalMs);
    return this.outPath;
  }

  async stop(): Promise<ReplayCaptureResult> {
    if (this.stopping) return this.stopping;
    const proc = this.proc;
    if (!proc) {
      return { ok: false, frames: 0, durationSec: 0, error: 'No replay capture active.' };
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }

    this.stopping = new Promise<ReplayCaptureResult>((resolve) => {
      const finish = (code: number | null) => {
        this.proc = null;
        this.stopping = null;
        const ok = code === 0 && fs.existsSync(this.outPath) && fs.statSync(this.outPath).size > 512;
        const durationSec = Math.round((this.frames / this.fps) * 100) / 100;
        this.store.setReplayCapture({
          active: false,
          frames: this.frames,
          outputPath: ok ? this.outPath : undefined,
          ...(ok ? {} : { error: this.stderr.trim() || `FFmpeg exited with ${code}` }),
        });
        resolve({
          ok,
          filePath: ok ? this.outPath : undefined,
          frames: this.frames,
          durationSec,
          ...(ok ? {} : { error: this.stderr.trim() || `FFmpeg exited with ${code}` }),
        });
      };
      proc.once('close', finish);
      proc.once('error', (err) => {
        this.proc = null;
        this.stopping = null;
        this.store.setReplayCapture({ active: false, frames: this.frames, error: err.message });
        resolve({ ok: false, frames: this.frames, durationSec: 0, error: err.message });
      });
      try {
        proc.stdin?.end();
      } catch {
        finish(1);
      }
    });

    return this.stopping;
  }
}
