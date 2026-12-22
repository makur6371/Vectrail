import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ProjectStore } from '../../state';
import type { VectrailPlugin } from '../types';
import { getCacheDir, runFfmpegBuffer } from '../../engine/ffmpeg';
import { ensureExplainerBoardPng, ExplainerBoardStyle, VALID_BOARD_STYLES } from '../../engine/boardGenerator';
import {
  addTrack,
  detachAudioLinks,
  hexToRgba,
  makeClipsForAsset,
  newId,
  resolveOverlaps,
  snapFrame,
} from '../../../shared/project';
import { clipSourceLength } from '../../../shared/speedRamp';
import type { Clip, MediaAsset, TextEntrance } from '../../../shared/types';

const execFileAsync = promisify(execFile);

export type RembgModel =
  | 'u2net_human_seg'
  | 'birefnet-portrait'
  | 'bria-rmbg'
  | 'isnet-general-use'
  | 'u2net'
  | 'u2netp'
  | 'birefnet-general';

export const VALID_REMBG_MODELS: RembgModel[] = [
  'u2net_human_seg',
  'birefnet-portrait',
  'bria-rmbg',
  'isnet-general-use',
  'u2net',
  'u2netp',
  'birefnet-general',
];

export interface RembgRuntimeStatus {
  ready: boolean;
  installed: boolean;
  pythonPath?: string;
  uvAvailable: boolean;
  cachedModels: string[];
  venvDir: string;
  error?: string;
}

export interface RembgProgressEvent {
  stage: 'install' | 'extract' | 'matting' | 'encode' | 'done' | 'error';
  progress: number;
  message: string;
}

export interface RembgCutoutRequest {
  assetId?: string;
  clipId?: string;
  model?: RembgModel;
  alphaMatting?: boolean;
  onlyMask?: boolean;
  borderWidth?: number;
  borderColor?: string;
  fps?: number;
  maxWidth?: number;
  replaceClip?: boolean;
  placeOnTrack?: string;
  backdropStyle?: ExplainerBoardStyle;
  behindText?: string;
  behindTextEntrance?: TextEntrance;
}

export interface RembgCutoutResult {
  asset: MediaAsset;
  outputPath: string;
  clipId?: string;
  backdropClipId?: string;
  behindTextClipId?: string;
  track?: string;
  model: RembgModel;
  frameCount: number;
  elapsedMs: number;
}

const REMBG_WORKER_PY = `import json
import os
import sys
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt
from rembg import new_session, remove

def parse_hex_rgb(hex_str):
    s = (hex_str or "#FFFFFF").lstrip("#")
    if len(s) != 6:
        return (255, 255, 255)
    try:
        return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
    except Exception:
        return (255, 255, 255)

def apply_sticker_border(rgba_img, border_w, border_hex):
    if border_w <= 0.25:
        return rgba_img
    arr = np.asarray(rgba_img, dtype=np.float32)
    fg_a = arr[:, :, 3] / 255.0
    dist = distance_transform_edt(fg_a < 0.5)
    bw = float(border_w)
    # Smooth anti-aliased sticker contour + soft drop shadow
    stroke_a = np.clip((bw + 0.75 - dist) / 1.5, 0.0, 1.0)
    sh_dist = dist - bw
    sh_a = np.where((sh_dist > -0.5) & (sh_dist < 8.5),
                    np.clip((8.5 - sh_dist) / 7.5, 0.0, 1.0) * 0.28,
                    0.0)
    br, bg, bb = parse_hex_rgb(border_hex)
    out_bg_a = np.clip(stroke_a + sh_a * (1.0 - stroke_a), 0.0, 1.0)
    wb = np.where(out_bg_a > 1e-4, stroke_a / np.maximum(out_bg_a, 1e-4), 0.0)
    bg_rgb = np.zeros((arr.shape[0], arr.shape[1], 3), dtype=np.float32)
    bg_rgb[:, :, 0] = br * wb
    bg_rgb[:, :, 1] = bg * wb
    bg_rgb[:, :, 2] = bb * wb
    fg_rgb = arr[:, :, :3]
    out_a = fg_a + out_bg_a * (1.0 - fg_a)
    out_rgb = np.where(
        out_a[:, :, None] > 1e-4,
        (fg_rgb * fg_a[:, :, None] + bg_rgb * out_bg_a[:, :, None] * (1.0 - fg_a[:, :, None])) / np.maximum(out_a[:, :, None], 1e-4),
        0.0
    )
    out = np.zeros_like(arr, dtype=np.uint8)
    out[:, :, :3] = np.clip(np.round(out_rgb), 0, 255).astype(np.uint8)
    out[:, :, 3] = np.clip(np.round(out_a * 255.0), 0, 255).astype(np.uint8)
    return Image.fromarray(out, mode="RGBA")

def main():
    cfg_path = sys.argv[1]
    with open(cfg_path, "r", encoding="utf-8") as f:
        cfg = json.load(f)
    model = cfg.get("model") or "u2net_human_seg"
    alpha_matting = bool(cfg.get("alpha_matting", False))
    only_mask = bool(cfg.get("only_mask", False))
    border_w = float(cfg.get("border_width", 0) or 0)
    border_color = cfg.get("border_color") or "#FFFFFF"
    session = new_session(model)

    def run_one(src, dst):
        img = Image.open(src).convert("RGBA")
        res = remove(
            img,
            session=session,
            alpha_matting=alpha_matting,
            only_mask=only_mask,
            post_process_mask=(not alpha_matting),
        ).convert("RGBA")
        if border_w > 0.25 and not only_mask:
            res = apply_sticker_border(res, border_w, border_color)
        res.save(dst, format="PNG")

    if cfg.get("mode") == "image":
        run_one(cfg["input_path"], cfg["output_path"])
        print(json.dumps({"done": 1, "total": 1}), flush=True)
        return

    in_dir = cfg["input_path"]
    out_dir = cfg["output_path"]
    os.makedirs(out_dir, exist_ok=True)
    names = sorted([n for n in os.listdir(in_dir) if n.lower().endswith(".png")])
    total = len(names)
    for idx, name in enumerate(names):
        run_one(os.path.join(in_dir, name), os.path.join(out_dir, name))
        print(json.dumps({"done": idx + 1, "total": total}), flush=True)

if __name__ == "__main__":
    main()
`;

function ensureWorkerScriptPath(): string {
  const dir = getCacheDir('Plugins');
  const scriptPath = path.join(dir, 'rembg_worker.py');
  const cur = fs.existsSync(scriptPath) ? fs.readFileSync(scriptPath, 'utf8') : '';
  if (cur !== REMBG_WORKER_PY) {
    fs.writeFileSync(scriptPath, REMBG_WORKER_PY, 'utf8');
  }
  return scriptPath;
}

function managedVenvDir(): string {
  return path.join(getCacheDir('Plugins'), 'rembg-venv');
}

function managedPythonBin(): string {
  const venv = managedVenvDir();
  return process.platform === 'win32'
    ? path.join(venv, 'Scripts', 'python.exe')
    : path.join(venv, 'bin', 'python');
}

function listCachedRembgModels(): string[] {
  const dirs = [
    path.join(os.homedir(), '.rembg', 'models'),
    path.join(os.homedir(), '.u2net'),
  ];
  const found = new Set<string>();
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      const walk = (d: string) => {
        for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
          if (entry.isDirectory()) walk(path.join(d, entry.name));
          else if (entry.name.toLowerCase().endsWith('.onnx')) {
            found.add(entry.name.replace(/\.onnx$/i, ''));
          }
        }
      };
      walk(dir);
    } catch {
      // ignore unreadable cache dirs
    }
  }
  return [...found].sort();
}

async function canImportRembg(pythonBin: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync(
      pythonBin,
      ['-c', 'import rembg, PIL, scipy; print("ok")'],
      { timeout: 15000 }
    );
    return stdout.trim() === 'ok';
  } catch {
    return false;
  }
}

async function checkUvAvailable(): Promise<boolean> {
  try {
    await execFileAsync('uv', ['--version'], { timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

async function resolveSystemPython(): Promise<string | undefined> {
  const candidates = process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python'];
  for (const bin of candidates) {
    try {
      await execFileAsync(bin, ['--version'], { timeout: 5000 });
      return bin;
    } catch {
      // try next
    }
  }
  return undefined;
}

function runCommandStreaming(
  cmd: string,
  args: string[],
  onLine?: (line: string) => void
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let lineBuf = '';
    proc.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stdout += text;
      lineBuf += text;
      const lines = lineBuf.split(/\r?\n/);
      lineBuf = lines.pop() ?? '';
      for (const l of lines) if (l.trim()) onLine?.(l.trim());
    });
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (lineBuf.trim()) onLine?.(lineBuf.trim());
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd} exited with code ${code}: ${stderr.slice(-500) || stdout.slice(-300)}`));
    });
  });
}

export class RembgMattingService implements VectrailPlugin {
  readonly id = 'rembg-matting';
  readonly name = 'AI Portrait & Subject Cutout (rembg)';
  readonly nameZh = 'AI 智能人像抠图去背 (rembg)';
  readonly version = '1.0.0';
  readonly description =
    'Zero-green-screen AI background removal powered by danielgatis/rembg (birefnet-portrait, u2net_human_seg, bria-rmbg) with irregular sticker white-borders & text-behind-speaker compositing.';
  readonly descriptionZh =
    '集成开源 rembg (birefnet-portrait / u2net_human_seg / bria-rmbg) 本地 AI 模型，无需绿幕即可一键人像/物体抠图去背、加不规则白色贴纸描边或人像前置字效。';
  readonly defaultEnabled = true;

  private cachedPythonPath?: string;
  private healthy = true;
  private lastError?: string;
  private onProgressListener?: (ev: RembgProgressEvent) => void;

  constructor(private readonly store: ProjectStore) {}

  setProgressListener(cb?: (ev: RembgProgressEvent) => void): void {
    this.onProgressListener = cb;
  }

  private emit(ev: RembgProgressEvent): void {
    this.onProgressListener?.(ev);
  }

  async init(): Promise<void> {
    this.healthy = true;
    this.lastError = undefined;
    const managed = managedPythonBin();
    if (fs.existsSync(managed)) {
      this.cachedPythonPath = managed;
    }
  }

  async dispose(): Promise<void> {
    this.cachedPythonPath = undefined;
  }

  getHealth(): { healthy: boolean; error?: string } {
    return { healthy: this.healthy, error: this.lastError };
  }

  async resolvePythonPath(): Promise<string | undefined> {
    if (this.cachedPythonPath && fs.existsSync(this.cachedPythonPath)) {
      return this.cachedPythonPath;
    }
    const managed = managedPythonBin();
    if (fs.existsSync(managed) && (await canImportRembg(managed))) {
      this.cachedPythonPath = managed;
      return managed;
    }
    const sysPy = await resolveSystemPython();
    if (sysPy && (await canImportRembg(sysPy))) {
      this.cachedPythonPath = sysPy;
      return sysPy;
    }
    return undefined;
  }

  async getStatus(): Promise<RembgRuntimeStatus> {
    const [pythonPath, uvAvailable] = await Promise.all([
      this.resolvePythonPath(),
      checkUvAvailable(),
    ]);
    return {
      ready: Boolean(pythonPath),
      installed: Boolean(pythonPath),
      pythonPath,
      uvAvailable,
      cachedModels: listCachedRembgModels(),
      venvDir: managedVenvDir(),
      ...(this.lastError ? { error: this.lastError } : {}),
    };
  }

  async installRuntime(): Promise<RembgRuntimeStatus> {
    const existing = await this.resolvePythonPath();
    if (existing) return this.getStatus();

    const venv = managedVenvDir();
    const pyBin = managedPythonBin();
    const uvOk = await checkUvAvailable();
    this.emit({ stage: 'install', progress: 0.1, message: 'Preparing Python environment for rembg...' });
    fs.mkdirSync(path.dirname(venv), { recursive: true });

    try {
      if (uvOk) {
        if (!fs.existsSync(pyBin)) {
          await runCommandStreaming('uv', ['venv', venv, '--python', '3.12']);
        }
        this.emit({ stage: 'install', progress: 0.35, message: 'Installing rembg + ONNX Runtime via uv...' });
        await runCommandStreaming('uv', ['pip', 'install', '--python', pyBin, 'rembg[cpu]', 'pillow', 'numpy', 'scipy']);
      } else {
        const sysPy = await resolveSystemPython();
        if (!sysPy) {
          throw new Error('Neither uv nor Python 3.10+ was found on PATH. Install Python or uv first.');
        }
        if (!fs.existsSync(pyBin)) {
          await runCommandStreaming(sysPy, ['-m', 'venv', venv]);
        }
        this.emit({ stage: 'install', progress: 0.35, message: 'Installing rembg + ONNX Runtime via pip...' });
        await runCommandStreaming(pyBin, ['-m', 'pip', 'install', 'rembg[cpu]', 'pillow', 'numpy', 'scipy']);
      }
      this.cachedPythonPath = undefined;
      const ok = await this.resolvePythonPath();
      if (!ok) throw new Error('rembg installation completed but import verification failed.');
      this.lastError = undefined;
      this.emit({ stage: 'done', progress: 1, message: 'rembg runtime ready.' });
      return this.getStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.emit({ stage: 'error', progress: 0, message: msg });
      throw err;
    }
  }

  private async ensureReadyPython(): Promise<string> {
    const py = await this.resolvePythonPath();
    if (py) return py;
    const status = await this.installRuntime();
    if (!status.pythonPath) {
      throw new Error('rembg runtime is not installed. Run installRuntime first.');
    }
    return status.pythonPath;
  }

  async removeBackground(req: RembgCutoutRequest): Promise<RembgCutoutResult> {
    const t0 = Date.now();
    const model: RembgModel = VALID_REMBG_MODELS.includes(req.model as RembgModel)
      ? (req.model as RembgModel)
      : 'u2net_human_seg';
    const clip = req.clipId ? this.store.project.clips.find((c) => c.id === req.clipId) : undefined;
    if (req.clipId && !clip) throw new Error(`Unknown clip_id: ${req.clipId}`);
    const assetId = req.assetId ?? clip?.assetID;
    const asset = assetId ? this.store.project.assets.find((a) => a.id === assetId) : undefined;
    if (!asset || !fs.existsSync(asset.path)) {
      throw new Error('A valid image or video asset_id (or clip_id) is required for rembg cutout.');
    }
    if (asset.kind === 'audio') {
      throw new Error('rembg cutout only supports image or video assets.');
    }

    const pythonBin = await this.ensureReadyPython();
    const workerPy = ensureWorkerScriptPath();
    const cutoutsDir = getCacheDir('Cutouts');
    fs.mkdirSync(cutoutsDir, { recursive: true });

    const borderWidth = Math.max(0, Math.min(24, Number(req.borderWidth ?? 0) || 0));
    const borderColor = req.borderColor && /^#[0-9a-fA-F]{6}$/.test(req.borderColor) ? req.borderColor : '#FFFFFF';
    const alphaMatting = Boolean(req.alphaMatting);
    const onlyMask = Boolean(req.onlyMask);

    const srcStart = clip ? Math.max(0, clip.sourceStart ?? 0) : 0;
    const srcDur = clip
      ? Math.max(0.1, clipSourceLength(clip))
      : Math.max(0.1, asset.duration || 5);
    const fps = Math.max(8, Math.min(30, Math.round(req.fps ?? (asset.fps || 24))));
    const maxWidth = Math.max(240, Math.min(1920, Math.round(req.maxWidth ?? 1080)));

    const cacheHash = crypto
      .createHash('sha1')
      .update(
        JSON.stringify({
          path: asset.path,
          kind: asset.kind,
          model,
          alphaMatting,
          onlyMask,
          borderWidth,
          borderColor,
          srcStart: Math.round(srcStart * 100),
          srcDur: Math.round(srcDur * 100),
          fps,
          maxWidth,
        })
      )
      .digest('hex')
      .slice(0, 14);

    let outPath: string;
    let frameCount = 1;

    if (asset.kind === 'image') {
      outPath = path.join(cutoutsDir, `cutout-${cacheHash}.png`);
      if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 128) {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-rembg-'));
        try {
          const cfgPath = path.join(tmpDir, 'cfg.json');
          fs.writeFileSync(
            cfgPath,
            JSON.stringify({
              mode: 'image',
              input_path: asset.path,
              output_path: outPath,
              model,
              alpha_matting: alphaMatting,
              only_mask: onlyMask,
              border_width: borderWidth,
              border_color: borderColor,
            }),
            'utf8'
          );
          this.emit({ stage: 'matting', progress: 0.4, message: `Running ${model} cutout on ${asset.name}...` });
          await runCommandStreaming(pythonBin, [workerPy, cfgPath]);
        } finally {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
      }
    } else {
      outPath = path.join(cutoutsDir, `cutout-${cacheHash}.webm`);
      frameCount = Math.max(1, Math.round(srcDur * fps));
      if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 256) {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-rembg-vid-'));
        const inFrames = path.join(tmpDir, 'in');
        const outFrames = path.join(tmpDir, 'out');
        fs.mkdirSync(inFrames, { recursive: true });
        fs.mkdirSync(outFrames, { recursive: true });
        try {
          this.emit({ stage: 'extract', progress: 0.12, message: 'Extracting source frames for AI matting...' });
          await runFfmpegBuffer([
            '-y',
            '-v',
            'error',
            '-ss',
            srcStart.toFixed(4),
            '-t',
            srcDur.toFixed(4),
            '-i',
            asset.path,
            '-vf',
            `fps=${fps},scale='min(${maxWidth},iw)':-2:flags=lanczos`,
            path.join(inFrames, '%06d.png'),
          ]);
          const extracted = fs.readdirSync(inFrames).filter((f) => f.toLowerCase().endsWith('.png'));
          frameCount = extracted.length;
          if (frameCount === 0) throw new Error('No video frames were extracted for rembg cutout.');

          const cfgPath = path.join(tmpDir, 'cfg.json');
          fs.writeFileSync(
            cfgPath,
            JSON.stringify({
              mode: 'frames',
              input_path: inFrames,
              output_path: outFrames,
              model,
              alpha_matting: alphaMatting,
              only_mask: onlyMask,
              border_width: borderWidth,
              border_color: borderColor,
            }),
            'utf8'
          );
          this.emit({ stage: 'matting', progress: 0.25, message: `Matting ${frameCount} frames with ${model}...` });
          await runCommandStreaming(pythonBin, [workerPy, cfgPath], (line) => {
            try {
              const msg = JSON.parse(line) as { done?: number; total?: number };
              if (typeof msg.done === 'number' && typeof msg.total === 'number' && msg.total > 0) {
                const frac = msg.done / msg.total;
                this.emit({
                  stage: 'matting',
                  progress: 0.25 + frac * 0.55,
                  message: `Matting frame ${msg.done}/${msg.total} (${model})`,
                });
              }
            } catch {
              // ignore non-json stdout
            }
          });

          this.emit({ stage: 'encode', progress: 0.85, message: 'Encoding transparent VP9 alpha WebM...' });
          await runFfmpegBuffer([
            '-y',
            '-v',
            'error',
            '-framerate',
            String(fps),
            '-i',
            path.join(outFrames, '%06d.png'),
            '-c:v',
            'libvpx-vp9',
            '-pix_fmt',
            'yuva420p',
            '-auto-alt-ref',
            '0',
            '-crf',
            '24',
            '-b:v',
            '0',
            outPath,
          ]);
        } finally {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
      }
    }

    const imported = await this.store.importFiles([outPath]);
    const cutoutAsset = imported[0] ?? this.store.project.assets.find((a) => a.path === outPath);
    if (!cutoutAsset) throw new Error('Failed to import matted transparent asset into library.');

    let placedClipId: string | undefined;
    let backdropClipId: string | undefined;
    let behindTextClipId: string | undefined;
    let placedTrackLabel: string | undefined;

    const wantsBackdrop = Boolean(req.backdropStyle && VALID_BOARD_STYLES.includes(req.backdropStyle));
    const wantsBehindText = Boolean(req.behindText && req.behindText.trim());
    const shouldPlace = Boolean(clip || req.placeOnTrack || wantsBackdrop || wantsBehindText);

    if (shouldPlace) {
      const start = snapFrame(clip?.start ?? this.store.playhead ?? 0, this.store.project.fps);
      const dur = snapFrame(clip?.duration ?? (cutoutAsset.kind === 'image' ? 4 : cutoutAsset.duration), this.store.project.fps);
      const p = this.store.project;
      let boardAsset: MediaAsset | undefined;
      if (wantsBackdrop && req.backdropStyle) {
        const boardPng = ensureExplainerBoardPng(req.backdropStyle, p.width, p.height);
        const bImp = await this.store.importFiles([boardPng]);
        boardAsset = bImp[0] ?? this.store.project.assets.find((a) => a.path === boardPng);
      }

      this.store.mutate((draft) => {
        if (clip && req.replaceClip !== false && !wantsBackdrop && !wantsBehindText) {
          detachAudioLinks(draft, [clip.id]);
          const existing = draft.clips.find((c) => c.id === clip.id);
          if (existing) {
            existing.assetID = cutoutAsset.id;
            existing.kind = cutoutAsset.kind === 'image' ? 'image' : 'video';
            existing.sourceStart = 0;
            existing.chromaKey = undefined;
            existing.lumaKey = undefined;
            placedClipId = existing.id;
            const trIdx = draft.videoTracks.findIndex((t) => t.id === existing.trackID);
            placedTrackLabel = `V${Math.max(1, trIdx + 1)}`;
          }
          return;
        }

        const a1 = draft.audioTracks[0]?.id ?? addTrack(draft, 'audio').id;
        if (clip) {
          detachAudioLinks(draft, [clip.id]);
          if (wantsBackdrop) {
            draft.clips = draft.clips.filter((c) => c.id !== clip.id);
          }
        }

        if (boardAsset) {
          const v1 = draft.videoTracks[0] ?? addTrack(draft, 'video');
          const boardMade = makeClipsForAsset(draft, boardAsset, start, v1.id, a1, 0, dur).filter(
            (c) => c.kind !== 'audio'
          );
          for (const bc of boardMade) {
            delete bc.linkID;
            backdropClipId = bc.id;
            draft.clips.push(bc);
          }
          resolveOverlaps(draft, new Set(boardMade.map((c) => c.id)));
        }

        if (wantsBehindText && req.behindText) {
          while (draft.videoTracks.length < 2) addTrack(draft, 'video');
          const v2 = draft.videoTracks[1];
          const txtClip: Clip = {
            id: newId(),
            trackID: v2.id,
            kind: 'text',
            start,
            duration: dur,
            text: {
              string: req.behindText.trim(),
              fontName: '',
              bold: true,
              size: 165,
              color: hexToRgba('#FFFFFF') ?? { r: 1, g: 1, b: 1, a: 1 },
              x: 0.5,
              y: 0.34,
              strokeColor: { r: 0, g: 0, b: 0, a: 0.6 },
              strokeWidth: 3,
              entrance: req.behindTextEntrance ?? 'pop',
            },
          };
          behindTextClipId = txtClip.id;
          draft.clips.push(txtClip);
          resolveOverlaps(draft, new Set([txtClip.id]));
        }

        const desiredIdx = req.placeOnTrack
          ? Math.max(0, (Number.parseInt(req.placeOnTrack.replace(/\D/g, ''), 10) || 1) - 1)
          : wantsBehindText
          ? 2
          : wantsBackdrop
          ? 1
          : 1;
        while (draft.videoTracks.length <= desiredIdx) addTrack(draft, 'video');
        const fgTrack = draft.videoTracks[desiredIdx];
        placedTrackLabel = `V${desiredIdx + 1}`;
        const fgMade = makeClipsForAsset(draft, cutoutAsset, start, fgTrack.id, a1, 0, dur).filter(
          (c) => c.kind !== 'audio'
        );
        for (const fc of fgMade) {
          delete fc.linkID;
          if (clip?.transform) fc.transform = { ...clip.transform };
          if (clip?.grade) fc.grade = { ...clip.grade };
          if (clip?.effects) fc.effects = { ...clip.effects };
          placedClipId = fc.id;
          draft.clips.push(fc);
        }
        resolveOverlaps(draft, new Set(fgMade.map((c) => c.id)));
      });
    }

    this.emit({ stage: 'done', progress: 1, message: 'AI cutout completed.' });
    return {
      asset: cutoutAsset,
      outputPath: outPath,
      clipId: placedClipId,
      backdropClipId,
      behindTextClipId,
      track: placedTrackLabel,
      model,
      frameCount,
      elapsedMs: Date.now() - t0,
    };
  }
}
