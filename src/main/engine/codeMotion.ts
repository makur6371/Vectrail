import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { resolveElectronWorkerBinary } from './electronWorkerRuntime';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  buildCodeMotionHtml,
  buildVectrailRuntimeBootstrapJs,
  CodeMotionSpec,
} from '../../shared/codeMotionTemplates';
import { FFMPEG_BIN, getDurableDataDir } from './ffmpeg';
import { loadThreeBrowserSource, threeSceneHelperJs } from './threeRuntime';
import {createMotionSession} from './codeMotionIsolation';

const execFileAsync = promisify(execFile);

function cleanupTempDirSafe(dirPath: string): void {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 12, retryDelay: 80 });
  } catch {
    // Best-effort cleanup: Windows Electron/Crashpad child handles can linger briefly after exit.
  }
}

/**
 * Trusted offline browser bootstrap for a Code Motion scene (no preload).
 *
 * Order matters: the actual bundled Three.js code is inserted first so `THREE` exists before any scene script
 * runs, then the Vectrail runtime bootstrap (motion helpers, audio/beat context) is installed.
 */
function buildMotionRuntimeSource(bootstrapJs: string): string {
  return [loadThreeBrowserSource(),bootstrapJs,threeSceneHelperJs()].join('\n;\n');
}

export interface RenderedCodeMotionResult {
  filePath: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  transparent: boolean;
  cached: boolean;
}

export interface PreviewCodeMotionResult {
  base64: string;
  times: number[];
  width: number;
  height: number;
  duration: number;
  transparent: boolean;
}

interface SampleStep {
  time: number;
  frame: number;
}

interface CaptureConfig {
  htmlPath: string;
  runtimeSource: string;
  bootstrapJs: string;
  framesDir: string;
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  duration: number;
  transparent: boolean;
  steps: SampleStep[];
}

function resolveInlineImageSpec(spec: CodeMotionSpec): CodeMotionSpec {
  if(!spec||typeof spec.template!=='string'||!/^[a-z][a-z0-9_]{0,48}$/.test(spec.template))throw Error('Invalid Code Motion template');
  for(const [key,value] of Object.entries({width:spec.width,height:spec.height,fps:spec.fps,duration:spec.duration}))if(value!==undefined&&(!Number.isFinite(value)||value<=0||((key==='width'||key==='height')&&value>4096)))throw Error('Invalid or oversized Code Motion geometry');
  if(spec.imageUrl&&(!/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(spec.imageUrl)||spec.imageUrl.length>44*1024*1024))throw Error('Use an imported local image or bounded inline image for Code Motion; external URLs are not loaded.');
  if (spec.imageUrl || !spec.imagePath) return spec;
  const absImg = path.resolve(spec.imagePath);
  const stat=fs.lstatSync(absImg);if(!stat.isFile()||stat.isSymbolicLink()||stat.size<=0||stat.size>32*1024*1024)throw Error('Image file is not a supported bounded local asset.');
  const ext = path.extname(absImg).toLowerCase();
  if(!['.png','.webp','.gif','.jpg','.jpeg'].includes(ext))throw Error('Unsupported local image format');
  const mime =
    ext === '.png'
      ? 'image/png'
      : ext === '.webp'
      ? 'image/webp'
      : ext === '.gif'
      ? 'image/gif'
      : 'image/jpeg';
  const b64 = fs.readFileSync(absImg).toString('base64');
  return { ...spec, imageUrl: `data:${mime};base64,${b64}` };
}

function buildElectronOffscreenLoopJs(config: CaptureConfig): string {
  return `
const { app, BrowserWindow, protocol } = require('electron');
const fs = require('fs');
const path = require('path');
app.setPath('userData', path.join(path.dirname(${JSON.stringify(config.framesDir)}), 'electron-user'));
protocol.registerSchemesAsPrivileged([{scheme: 'vectrail-motion', privileges: {standard:true,secure:true,supportFetchAPI:true}}]);
if (process.platform === 'linux') {
  app.disableHardwareAcceleration();
}
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.whenReady().then(async () => {
  let win, isolation, exitCode=0;
  try {
    const {createMotionSession}=require(${JSON.stringify(resolveMotionIsolationModule())});
    isolation=createMotionSession(${JSON.stringify(config.htmlPath)},${JSON.stringify(config.runtimeSource)});
    win = new BrowserWindow({
      width: ${config.width},
      height: ${config.height},
      show: false,
      frame: false,
      transparent: ${Boolean(config.transparent)},
      useContentSize: true,
      enableLargerThanScreen: true,
      webPreferences: {
        offscreen: true,
        backgroundThrottling: false,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        session:isolation.session,
      },
    });
    let paintResolve = null;
    let frameImg = null;
    let lastValidImg = null;
    win.webContents.on('paint', (_ev, _dirty, img) => {
      if (img && !img.isEmpty()) {
        frameImg = img;
        lastValidImg = img;
      }
      if (paintResolve) {
        const r = paintResolve;
        paintResolve = null;
        r(img && !img.isEmpty() ? img : null);
      }
    });
    const waitFramePaint = () => new Promise((resolve) => {
      if (frameImg) { resolve(frameImg); return; }
      paintResolve = resolve;
      win.webContents.invalidate();
      setTimeout(() => {
        if (paintResolve) { paintResolve = null; resolve(null); }
      }, 500);
    });
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.webContents.on('will-navigate',event=>event.preventDefault());
    win.webContents.on('will-redirect',event=>event.preventDefault());
    win.webContents.on('will-attach-webview',event=>event.preventDefault());
    await win.loadURL(isolation.url);
    await win.webContents.executeJavaScript('(document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve()');
    await win.webContents.executeJavaScript('Promise.all(Array.from(document.images).map(i => i.complete ? Promise.resolve() : new Promise(r => { i.onload = r; i.onerror = r; })))');
    await win.webContents.executeJavaScript(${JSON.stringify(config.bootstrapJs)});
    const [availW, availH] = win.getContentSize();
    const fitScale = (availW < ${config.width} || availH < ${config.height}) ? Math.min(availW / ${config.width}, availH / ${config.height}) : 1;
    if (fitScale < 0.999) {
      win.webContents.setZoomFactor(fitScale);
      await win.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
      await new Promise((r) => setTimeout(r, 80));
    }
    const steps = ${JSON.stringify(config.steps)};
    for (let i = 0; i < steps.length; i++) {
      const { time: t, frame: f } = steps[i];
      await win.webContents.executeJavaScript(
        'if (window.__vectrailSeek) window.__vectrailSeek(' + t.toFixed(5) + ',' + f + ',${config.fps},${config.totalFrames},${config.duration.toFixed(5)}); void document.body.offsetHeight; new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))'
      );
      let img = await win.webContents.capturePage();
      if (!img || img.isEmpty()) {
        frameImg = null;
        img = await waitFramePaint();
      }
      if (!img || img.isEmpty()) img = lastValidImg;
      if (!img || img.isEmpty()) throw new Error('Offscreen Electron returned empty frame ' + i);
      const name = 'frame-' + String(i).padStart(5, '0') + '.png';
      fs.writeFileSync(path.join(${JSON.stringify(config.framesDir)}, name), img.toPNG());
    }
  } catch (err) {
    console.error('Motion capture failed');
    exitCode=1;
  } finally {
    try { if (win && !win.isDestroyed()) win.close(); } catch {}
    try { await isolation?.close(); } catch {}
    app.exit(exitCode);
  }
});
`;
}

class MotionTimeBudgetExceeded extends Error{}
async function captureFramesInProcess(config: CaptureConfig,timeoutMs:number): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const electronMod = require('electron') as {
    app?: { isReady?: () => boolean };
    BrowserWindow?: new (opts: Record<string, unknown>) => {
      loadURL: (p: string) => Promise<void>;
      getContentSize: () => [number, number];
      isDestroyed: () => boolean;
      close: () => void;
      destroy: () => void;
      webContents: {
        on: (ev: string, fn: (e: any, d: unknown, img: { toPNG: () => Buffer }) => void) => void;
        setWindowOpenHandler: (fn:()=>{action:'deny'})=>void;
        setZoomFactor: (factor: number) => void;
        invalidate: () => void;
        executeJavaScript: (code: string) => Promise<unknown>;
        capturePage: () => Promise<{ toPNG: () => Buffer }>;
      };
    };
  };
  if (!electronMod?.BrowserWindow || !electronMod?.app?.isReady?.()) {
    throw new Error('In-process Electron BrowserWindow is not ready.');
  }
  const isolation=createMotionSession(config.htmlPath,config.runtimeSource);
  const win = new electronMod.BrowserWindow({
    width: config.width,
    height: config.height,
    show: false,
    frame: false,
    transparent: config.transparent,
    useContentSize: true,
    enableLargerThanScreen: true,
    webPreferences: {
      offscreen: true,
      backgroundThrottling: false,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      session:isolation.session,
    },
  });
  let expired=false;const deadline=setTimeout(()=>{expired=true;if(!win.isDestroyed())win.destroy();},timeoutMs);
  type NativeImg = { toPNG: () => Buffer; isEmpty: () => boolean };
  let frameImg: NativeImg | null = null;
  let lastValidImg: NativeImg | null = null;
  let paintResolve: ((img: NativeImg | null) => void) | null = null;
  win.webContents.on('paint', (_ev, _dirty, img) => {
    const ni = img as unknown as NativeImg;
    if (ni && !ni.isEmpty()) {
      frameImg = ni;
      lastValidImg = ni;
    }
    if (paintResolve) {
      const r = paintResolve;
      paintResolve = null;
      r(ni && !ni.isEmpty() ? ni : null);
    }
  });
  const waitFramePaint = () =>
    new Promise<NativeImg | null>((resolve) => {
      if (frameImg) {
        resolve(frameImg);
        return;
      }
      paintResolve = resolve;
      win.webContents.invalidate();
      setTimeout(() => {
        if (paintResolve) {
          paintResolve = null;
          resolve(null);
        }
      }, 500);
    });

  try {
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    for(const event of ['will-navigate','will-redirect','will-attach-webview'])win.webContents.on(event,e=>e.preventDefault());
    await win.loadURL(isolation.url);
    await win.webContents.executeJavaScript(
      '(document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve()'
    );
    await win.webContents.executeJavaScript(
      'Promise.all(Array.from(document.images).map(i => i.complete ? Promise.resolve() : new Promise(r => { i.onload = r; i.onerror = r; })))'
    );
    await win.webContents.executeJavaScript(config.bootstrapJs);
    // Windows clamps offscreen BrowserWindow height to the display work area; zoom down to fit so bottom regions never clip.
    const [availW, availH] = win.getContentSize();
    const fitScale =
      availW < config.width || availH < config.height
        ? Math.min(availW / config.width, availH / config.height)
        : 1;
    if (fitScale < 0.999) {
      win.webContents.setZoomFactor(fitScale);
      await win.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
      await new Promise((r) => setTimeout(r, 80));
    }
    for (let i = 0; i < config.steps.length; i++) {
      const { time: t, frame: f } = config.steps[i];
      await win.webContents.executeJavaScript(
        `if (window.__vectrailSeek) window.__vectrailSeek(${t.toFixed(5)}, ${f}, ${config.fps}, ${config.totalFrames}, ${config.duration.toFixed(5)}); void document.body.offsetHeight; new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))`
      );
      let img: NativeImg | null = (await win.webContents.capturePage()) as unknown as NativeImg | null;
      if (!img || img.isEmpty()) {
        frameImg = null;
        img = await waitFramePaint();
      }
      if (!img || img.isEmpty()) img = lastValidImg;
      if (!img || img.isEmpty()) throw new Error(`Offscreen capture returned empty frame ${i}`);
      const frameFile = path.join(config.framesDir, `frame-${String(i).padStart(5, '0')}.png`);
      fs.writeFileSync(frameFile, img.toPNG());
    }
  } catch(e){if(expired)throw new MotionTimeBudgetExceeded('Code Motion exceeded its time budget; no automatic retry.');throw e;} finally {
    clearTimeout(deadline);
    try {
      if (!win.isDestroyed()) win.close();
    } catch {
      // ignore window cleanup error
    }
    await isolation.close();
  }
}

function hashSceneInputs(spec: CodeMotionSpec, normalized: {
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  transparent: boolean;
  bootstrapJs: string;
}, htmlContent?: string): string {
  const h = crypto.createHash('sha256');
  h.update(
    JSON.stringify({
      isolationPolicy:'scene-v1',
      width: normalized.width,
      height: normalized.height,
      fps: normalized.fps,
      totalFrames: normalized.totalFrames,
      transparent: normalized.transparent,
      bootstrapJs: normalized.bootstrapJs,
    })
  );
  if (spec.htmlPath) {
    const absHtml = path.resolve(spec.htmlPath);
    if (!fs.existsSync(absHtml)) {
      throw new Error(`html_path not found: ${absHtml}`);
    }
    h.update(fs.readFileSync(absHtml));
    try {
      const dir = path.dirname(absHtml);
      const entries = fs.readdirSync(dir).sort().slice(0, 200);
      for (const name of entries) {
        try {
          const st = fs.statSync(path.join(dir, name));
          if (st.isFile()) h.update(`|${name}:${st.size}:${Math.round(st.mtimeMs)}`);
        } catch {
          // ignore unreadable sibling file
        }
      }
    } catch {
      // ignore dir scan failure
    }
  } else if (htmlContent !== undefined) {
    h.update(htmlContent);
  }
  return h.digest('hex').slice(0, 20);
}

// BrowserWindow offscreen still requires a platform backend. Linux without
// DISPLAY/Wayland explicitly selects Chromium's native headless Ozone backend.
// This does not disable the Linux process sandbox. Allow opt-in when CI's
// DISPLAY variable is set but cannot be used.
export function resolveCodeMotionWorkerArgs(runnerPath:string, platform:NodeJS.Platform=process.platform, env:NodeJS.ProcessEnv=process.env):string[] {
  if(platform==='win32')return [runnerPath];
  if(platform==='linux'&&(env.VECTRAIL_CODE_MOTION_HEADLESS==='1'||(!env.DISPLAY?.trim()&&!env.WAYLAND_DISPLAY?.trim())))return ['--ozone-platform=headless','--headless',runnerPath];
  return [runnerPath];
}

function resolveMotionIsolationModule(){
  const direct=path.join(__dirname,'codeMotionIsolation.js');
  const compiled=path.resolve(__dirname,'../../../dist-electron/main/engine/codeMotionIsolation.js');
  const result=[direct,compiled].find(p=>fs.existsSync(p));
  if(!result)throw Error('Compiled isolated Code Motion runtime is unavailable');
  return result;
}

async function runOffscreenCapture(config: CaptureConfig, timeoutMs: number): Promise<void> {
  let usedInProcess = false;
  if (process.versions.electron) {
    try {
      await captureFramesInProcess(config,timeoutMs);
      usedInProcess = true;
    } catch(e) {
      if(e instanceof MotionTimeBudgetExceeded)throw e;
      usedInProcess = false;
    }
  }
  if (!usedInProcess) {
    const electronBin = resolveElectronWorkerBinary();
    if (!electronBin) {
      throw new Error('Electron Chromium runtime not found for Code Motion rendering.');
    }
    const runnerPath = path.join(path.dirname(config.framesDir), 'worker.cjs');
    fs.writeFileSync(runnerPath, buildElectronOffscreenLoopJs(config), 'utf8');
    const env:NodeJS.ProcessEnv={};
    for(const n of ['SystemRoot','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','HOME','USERPROFILE','DISPLAY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR','LANG','LC_ALL','PATH'])if(process.env[n])env[n]=process.env[n];
    const args = resolveCodeMotionWorkerArgs(runnerPath, process.platform, env);
    await execFileAsync(electronBin, args, { windowsHide: true, timeout: timeoutMs, env });
  }
}

function createCheckerboardPpm(width: number, height: number, cellSize = 14): Buffer {
  const header = Buffer.from(`P6\n${width} ${height}\n255\n`, 'ascii');
  const body = Buffer.allocUnsafe(width * height * 3);
  for (let y = 0; y < height; y++) {
    const cy = Math.floor(y / cellSize);
    for (let x = 0; x < width; x++) {
      const light = ((Math.floor(x / cellSize) + cy) & 1) === 0;
      const idx = (y * width + x) * 3;
      body[idx] = light ? 42 : 28;
      body[idx + 1] = light ? 46 : 31;
      body[idx + 2] = light ? 58 : 40;
    }
  }
  return Buffer.concat([header, body]);
}

/**
 * Fast multi-keyframe design-sheet preview (~1s) for HTML/Canvas/MV scenes before full frame rendering.
 */
export async function previewCodeMotionFrames(
  spec: CodeMotionSpec,
  times?: number[]
): Promise<PreviewCodeMotionResult> {
  const resolvedSpec = resolveInlineImageSpec(spec);
  const width = Math.max(160, Math.round((resolvedSpec.width ?? 1280) / 2) * 2);
  const height = Math.max(160, Math.round((resolvedSpec.height ?? 720) / 2) * 2);
  const fps = Math.min(60, Math.max(10, Math.round(resolvedSpec.fps ?? 24)));
  const duration = Math.min(360, Math.max(0.5, resolvedSpec.duration ?? 4));
  const transparent = resolvedSpec.transparent ?? resolvedSpec.template === 'pill_wall';
  const rawTimes =
    times && times.length > 0
      ? times
      : [
          Math.min(0.12, duration * 0.08),
          duration * 0.28,
          duration * 0.5,
          duration * 0.72,
          Math.max(0.05, duration * 0.92),
        ];
  const sampledTimes = [...new Set(rawTimes.map((t) => Number(Math.min(duration, Math.max(0, t)).toFixed(3))))]
    .sort((a, b) => a - b)
    .slice(0, 8);
  const totalFrames = Math.max(2, Math.round(duration * fps));
  const bootstrapJs = buildVectrailRuntimeBootstrapJs(resolvedSpec);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-motion-prev-'));
  const framesDir = path.join(tmpDir, 'frames');
  fs.mkdirSync(framesDir, { recursive: true });
  const runtimeSource=buildMotionRuntimeSource(bootstrapJs);

  let htmlPath: string;
  if (resolvedSpec.htmlPath) {
    htmlPath = path.resolve(resolvedSpec.htmlPath);
    if (!fs.existsSync(htmlPath)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      throw new Error(`html_path not found: ${htmlPath}`);
    }
  } else {
    const html = buildCodeMotionHtml({ ...resolvedSpec, width, height, duration, fps, transparent });
    htmlPath = path.join(tmpDir, 'scene.html');
    fs.writeFileSync(htmlPath, html, 'utf8');
  }

  try {
    const steps: SampleStep[] = sampledTimes.map((t) => ({
      time: t,
      frame: Math.min(totalFrames - 1, Math.max(0, Math.round(t * fps))),
    }));
    await runOffscreenCapture(
      {
        htmlPath,
        runtimeSource,
        bootstrapJs,
        framesDir,
        width,
        height,
        fps,
        totalFrames,
        duration,
        transparent,
        steps,
      },
      90000
    );

    const n = steps.length;
    const tileW = Math.max(160, Math.floor(Math.min(480, 1600 / n) / 2) * 2);
    const tileH = Math.max(90, Math.round((tileW * height) / width / 2) * 2);
    const outJpg = path.join(tmpDir, 'preview.jpg');
    const inputArgs: string[] = [];
    for (let i = 0; i < n; i++) {
      inputArgs.push('-i', path.join(framesDir, `frame-${String(i).padStart(5, '0')}.png`));
    }
    let filterGraph: string;
    if (n === 1) {
      filterGraph = `[0:v]scale=${tileW}:${tileH}:flags=lanczos[strip]`;
    } else {
      const scaled = Array.from({ length: n }, (_, i) => `[${i}:v]scale=${tileW}:${tileH}:flags=lanczos[s${i}]`).join(';');
      const refs = Array.from({ length: n }, (_, i) => `[s${i}]`).join('');
      filterGraph = `${scaled};${refs}hstack=inputs=${n}[strip]`;
    }
    let finalArgs: string[];
    if (transparent) {
      const checkerPath = path.join(tmpDir, 'checker.ppm');
      fs.writeFileSync(checkerPath, createCheckerboardPpm(tileW * n, tileH));
      inputArgs.push('-i', checkerPath);
      filterGraph += `;[${n}:v][strip]overlay=0:0[out]`;
      finalArgs = ['-hide_banner', '-v', 'error', '-y', ...inputArgs, '-filter_complex', filterGraph, '-map', '[out]', '-frames:v', '1', '-q:v', '3', outJpg];
    } else {
      finalArgs = ['-hide_banner', '-v', 'error', '-y', ...inputArgs, '-filter_complex', filterGraph, '-map', '[strip]', '-frames:v', '1', '-q:v', '3', outJpg];
    }
    await execFileAsync(FFMPEG_BIN, finalArgs, { windowsHide: true, timeout: 60000 });
    return {
      base64: fs.readFileSync(outJpg).toString('base64'),
      times: sampledTimes,
      width,
      height,
      duration,
      transparent,
    };
  } finally {
    cleanupTempDirSafe(tmpDir);
  }
}

/**
 * Renders an HTML/SVG/Canvas/CSS Code-Motion scene deterministically frame-by-frame via Electron Chromium
 * and encodes either alpha-transparent VP9 WebM or crisp H.264 MP4 ready for timeline compositing.
 */
export async function renderCodeMotionVideo(spec: CodeMotionSpec): Promise<RenderedCodeMotionResult> {
  const resolvedSpec = resolveInlineImageSpec(spec);
  const width = Math.max(160, Math.round((resolvedSpec.width ?? 1280) / 2) * 2);
  const height = Math.max(160, Math.round((resolvedSpec.height ?? 720) / 2) * 2);
  const fps = Math.min(60, Math.max(10, Math.round(resolvedSpec.fps ?? 24)));
  const duration = Math.min(360, Math.max(0.5, resolvedSpec.duration ?? 4));
  const transparent = resolvedSpec.transparent ?? resolvedSpec.template === 'pill_wall';
  const totalFrames = Math.max(2, Math.round(duration * fps));
  const bootstrapJs = buildVectrailRuntimeBootstrapJs(resolvedSpec);
  const htmlContent = resolvedSpec.htmlPath
    ? undefined
    : buildCodeMotionHtml({ ...resolvedSpec, width, height, duration, fps, transparent });

  const key = hashSceneInputs(
    resolvedSpec,
    { width, height, fps, totalFrames, transparent, bootstrapJs },
    htmlContent
  );
  const ext = transparent ? 'webm' : 'mp4';
  const cacheDir = getDurableDataDir('CodeMotion');
  const tag = spec.htmlPath ? 'html_file' : spec.template;
  const outPath = path.join(cacheDir, `motion-${tag}-${key}.${ext}`);
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 512) {
    return { filePath: outPath, width, height, fps, duration, transparent, cached: true };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-motion-'));
  const framesDir = path.join(tmpDir, 'frames');
  fs.mkdirSync(framesDir, { recursive: true });
  const runtimeSource=buildMotionRuntimeSource(bootstrapJs);
  const htmlPath = spec.htmlPath ? path.resolve(spec.htmlPath) : path.join(tmpDir, 'scene.html');
  if (!spec.htmlPath && htmlContent !== undefined) {
    fs.writeFileSync(htmlPath, htmlContent, 'utf8');
  }

  try {
    const steps: SampleStep[] = Array.from({ length: totalFrames }, (_, f) => ({
      time: f / fps,
      frame: f,
    }));
    const execTimeout = Math.max(120000, Math.min(900000, totalFrames * 80));
    await runOffscreenCapture(
      {
        htmlPath,
        runtimeSource,
        bootstrapJs,
        framesDir,
        width,
        height,
        fps,
        totalFrames,
        duration,
        transparent,
        steps,
      },
      execTimeout
    );

    const tmpOut = path.join(tmpDir, `out.${ext}`);
    const framePattern = path.join(framesDir, 'frame-%05d.png');
    const args = transparent
      ? [
          '-hide_banner',
          '-v',
          'error',
          '-y',
          '-framerate',
          String(fps),
          '-i',
          framePattern,
          '-vf',
          `scale=${width}:${height}:flags=lanczos`,
          '-c:v',
          'libvpx-vp9',
          '-pix_fmt',
          'yuva420p',
          '-auto-alt-ref',
          '0',
          '-b:v',
          '0',
          '-crf',
          '22',
          '-an',
          tmpOut,
        ]
      : [
          '-hide_banner',
          '-v',
          'error',
          '-y',
          '-framerate',
          String(fps),
          '-i',
          framePattern,
          '-vf',
          `scale=${width}:${height}:flags=lanczos`,
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-crf',
          '16',
          '-preset',
          'veryfast',
          '-movflags',
          '+faststart',
          '-an',
          tmpOut,
        ];
    await execFileAsync(FFMPEG_BIN, args, { windowsHide: true, timeout: execTimeout });
    fs.copyFileSync(tmpOut, outPath);
    return { filePath: outPath, width, height, fps, duration, transparent, cached: false };
  } finally {
    cleanupTempDirSafe(tmpDir);
  }
}
