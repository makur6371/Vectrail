import fs from 'node:fs';
import path from 'node:path';
import { FFMPEG_BIN } from './ffmpeg';

/**
 * Three.js runtime for Code Motion scenes.
 *
 * Code Motion scenes render inside an offscreen Electron window whose page is loaded over `file://`.
 * ES modules are blocked there by CORS rules, so `import * as THREE from 'three'` cannot work in a scene.
 * Instead the library is bundled into a classic IIFE (`resources/motion/three.iife.js`) and injected
 * through the window preload script, which puts a real `THREE` global in front of every scene script.
 *
 * Scenes additionally get `window.__vectrailThree`, a small helper that wires the deterministic
 * seek-based playback model: scenes are rendered frame-by-frame at an explicit time `t`, so nothing may
 * rely on wall-clock time or `requestAnimationFrame` alone.
 */

const THREE_BUNDLE_RELATIVE = path.join('motion', 'three.iife.js');

export function resolveThreeBundlePath(): string | undefined {
  if (process.resourcesPath && !process.defaultApp) {
    // A packaged app must never load executable Three.js from the launch directory.
    const packaged = path.join(process.resourcesPath, THREE_BUNDLE_RELATIVE);
    return fs.existsSync(packaged) ? packaged : undefined;
  }

  const devBundle = path.join('resources', THREE_BUNDLE_RELATIVE);
  const candidates = [
    path.resolve(__dirname, '..', '..', '..', devBundle),
    path.resolve(process.cwd(), devBundle),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

/**
 * Preload-side injection script.
 *
 * The preload runs before any page script, so `THREE` is already defined when a scene's own
 * `<script>` executes. The IIFE is evaluated in the page's global scope rather than being
 * `require`d, because the preload and the page share the same JS context (contextIsolation is off).
 */
export function buildThreePreloadJs(): string {
  const bundlePath = resolveThreeBundlePath();
  if (!bundlePath) return '';
  return [
    '(function(){',
    '  try {',
    '    const fs = require("fs");',
    `    const src = fs.readFileSync(${JSON.stringify(bundlePath)}, "utf8");`,
    '    (0, eval)(src);',
    '  } catch (err) {',
    '    console.error("[Vectrail] Three.js runtime injection failed:", err && err.message);',
    '  }',
    '})();',
  ].join('\n');
}

/**
 * Scene-facing Three.js helper, injected alongside the library.
 *
 * `__vectrailThree.createStage()` returns a stage whose `render(t)` is a pure function of the
 * playback time, which is what Code Motion's frame-accurate rendering requires.
 */
export const THREE_SCENE_HELPER_JS = `
window.__vectrailThree = (function(){
  if (typeof THREE === 'undefined') {
    return { available: false, reason: 'Three.js runtime not injected' };
  }
  function createStage(options) {
    const opts = options || {};
    const width = opts.width || window.innerWidth;
    const height = opts.height || window.innerHeight;
    const canvas = opts.canvas || document.createElement('canvas');
    if (!canvas.parentNode && opts.attach !== false) {
      canvas.style.position = 'fixed';
      canvas.style.inset = '0';
      canvas.style.width = '100vw';
      canvas.style.height = '100vh';
      document.body.appendChild(canvas);
    }
    canvas.width = width;
    canvas.height = height;
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: opts.antialias !== false,
      alpha: opts.alpha === true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(opts.pixelRatio || 1);
    renderer.setSize(width, height, false);
    if (opts.toneMapping !== false) {
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = opts.exposure || 1;
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene();
    if (opts.background !== undefined) scene.background = new THREE.Color(opts.background);
    const camera = opts.orthographic
      ? new THREE.OrthographicCamera(-width / 2, width / 2, height / 2, -height / 2, 0.1, 1000)
      : new THREE.PerspectiveCamera(opts.fov || 50, width / height, opts.near || 0.1, opts.far || 200);
    if (opts.cameraPosition) camera.position.set(opts.cameraPosition[0], opts.cameraPosition[1], opts.cameraPosition[2]);
    else camera.position.set(0, 0, 6);
    if (opts.cameraTarget) camera.lookAt(new THREE.Vector3(opts.cameraTarget[0], opts.cameraTarget[1], opts.cameraTarget[2]));
    const clock = { t: 0 };
    const stage = {
      THREE,
      renderer,
      scene,
      camera,
      canvas,
      width,
      height,
      clock,
      add: function (obj) { scene.add(obj); return obj; },
      /** Pure function of playback time — no wall-clock reads. */
      render: function (t) {
        clock.t = t;
        if (typeof opts.onFrame === 'function') opts.onFrame(t, stage);
        renderer.render(scene, camera);
      },
      dispose: function () {
        renderer.dispose();
      },
    };
    return stage;
  }
  return { available: true, revision: THREE.REVISION, createStage };
})();
`;

/** Extra helper APIs that pair Three.js with the audio/beat context of a scene. */
export const THREE_BEAT_HELPER_JS = `
(function(){
  if (typeof THREE === 'undefined' || !window.__vectrailAudio) return;
  const aud = window.__vectrailAudio;
  window.__vectrailThreeBeat = {
    /** 0..1 ramp that peaks on each beat and decays — drive pulses/hits from the music. */
    pulse: function (t, decay) {
      return aud.beatPulse(t, decay || 0.24);
    },
    /** Normalised musical energy 0..1 at time t. */
    energy: function (t) {
      return aud.energyAt(t);
    },
    /** Phase 0..1 inside the current beat. */
    phase: function (t) {
      return aud.beatProgress ? aud.beatProgress(t) : 0;
    },
    bpm: aud.bpm,
  };
})();
`;

export function threeSceneHelperJs(): string {
  return `${THREE_SCENE_HELPER_JS}\n${THREE_BEAT_HELPER_JS}`;
}

export { FFMPEG_BIN };
