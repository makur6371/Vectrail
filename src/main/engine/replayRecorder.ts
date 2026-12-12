import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BrowserWindow, screen } from 'electron';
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
  private stopping: Promise<ReplayCaptureResult> | null = null;
  private outPath = '';
  private frames = 0;
  private startedAt = 0;
  private fps = 30;
  private store: ProjectStore;
  private stderr = '';
  private activeWin: BrowserWindow | null = null;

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
    if (!win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.setAlwaysOnTop(true, 'screen-saver');
      win.moveTop();
      win.focus();
      for (let i = 0; i < 8; i++) {
        await new Promise((r) => setTimeout(r, 75));
        const b = win.getContentBounds();
        if (!win.isMinimized() && b.x > -10000 && b.y > -10000 && b.width > 200 && b.height > 200) break;
      }
    }
    this.activeWin = win;
    const dir = path.join(os.homedir(), 'Videos', 'Vectrail', 'Replays');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    this.outPath = path.join(dir, `Vectrail-Replay-${stamp}.mp4`);
    this.frames = 0;
    this.fps = Math.max(15, Math.min(60, Math.round(fps)));
    this.startedAt = Date.now();
    this.stderr = '';
    this.stopping = null;

    // Capture the physical screen rectangle of the window content area from `desktop`
    // because `gdigrab title=...` yields black frames for Electron's DirectComposition surface.
    const dipBounds = !win.isDestroyed() ? win.getContentBounds() : { x: 0, y: 0, width: 1280, height: 800 };
    const disp = screen.getDisplayMatching(dipBounds);
    const physWin = screen.dipToScreenRect(win, dipBounds);
    const physDisp = screen.dipToScreenRect(win, disp.bounds);
    const left = Math.max(physDisp.x, physWin.x);
    const top = Math.max(physDisp.y, physWin.y);
    const right = Math.min(physDisp.x + physDisp.width, physWin.x + physWin.width);
    const bottom = Math.min(physDisp.y + physDisp.height, physWin.y + physWin.height);
    const capW = Math.max(2, (right - left) & ~1);
    const capH = Math.max(2, (bottom - top) & ~1);

    const proc = spawn(
      FFMPEG_BIN,
      [
        '-y',
        '-f',
        'gdigrab',
        '-framerate',
        String(this.fps),
        '-draw_mouse',
        '0',
        '-offset_x',
        String(left),
        '-offset_y',
        String(top),
        '-video_size',
        `${capW}x${capH}`,
        '-i',
        'desktop',
        '-vf',
        'scale=trunc(iw/2)*2:trunc(ih/2)*2',
        '-r',
        String(this.fps),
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

    // GDI grab runs at a true fixed frame rate inside FFmpeg (no per-frame IPC/PNG round-trip).
    this.timer = setInterval(() => {
      if (!this.proc || this.stopping) return;
      this.frames = Math.round(((Date.now() - this.startedAt) / 1000) * this.fps);
      this.store.setReplayCapture({
        active: true,
        frames: this.frames,
        startedAt: this.startedAt,
        outputPath: this.outPath,
      });
    }, 1000);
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
      let settled = false;
      const finish = (code: number | null) => {
        if (settled) return;
        settled = true;
        if (safety) clearTimeout(safety);
        if (this.activeWin && !this.activeWin.isDestroyed()) {
          this.activeWin.setAlwaysOnTop(false);
        }
        this.activeWin = null;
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
      // Some ffmpeg builds flush and close stdin but never deliver 'close' to the parent on Windows;
      // the recording is already on disk, so fall back to 'exit' and finally a hard deadline.
      const safety = setTimeout(() => finish(proc.exitCode ?? 0), 6000);
      proc.once('exit', (code) => finish(code));
      proc.once('close', finish);
      proc.once('error', (err) => {
        if (settled) return;
        settled = true;
        if (safety) clearTimeout(safety);
        if (this.activeWin && !this.activeWin.isDestroyed()) {
          this.activeWin.setAlwaysOnTop(false);
        }
        this.activeWin = null;
        this.proc = null;
        this.stopping = null;
        this.store.setReplayCapture({ active: false, frames: this.frames, error: err.message });
        resolve({ ok: false, frames: this.frames, durationSec: 0, error: err.message });
      });
      try {
        proc.stdin?.write('q');
        proc.stdin?.end();
      } catch {
        finish(1);
      }
    });

    return this.stopping;
  }
}
