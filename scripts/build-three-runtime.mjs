#!/usr/bin/env node
/**
 * Builds the Three.js runtime bundle that Code Motion scenes get for free.
 *
 * Code Motion scenes render inside an offscreen Electron window whose page is loaded over `file://`.
 * ES modules are blocked there by CORS, so the library is bundled into a classic IIFE and injected
 * through the preload script — that puts a real `THREE` global in front of every scene script.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const entry = path.join(root, 'node_modules', 'three', 'build', 'three.module.js');
const outDir = path.join(root, 'resources', 'motion');
const outFile = path.join(outDir, 'three.iife.js');

if (!fs.existsSync(entry)) {
  console.error('[three-runtime] three is not installed. Run: npm install three');
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });

// esbuild's JS API is used instead of spawning the CLI: on Windows the `.cmd` shim cannot be
// launched via execFile without a shell.
const esbuild = await import('esbuild');
const license = fs.readFileSync(path.join(root, 'node_modules', 'three', 'LICENSE'), 'utf8');
await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  format: 'iife',
  globalName: 'THREE',
  legalComments: 'none',
  banner: { js: '/*\n' + license + '\n*/' },
  outfile: outFile,
  logLevel: 'warning',
});

const size = fs.statSync(outFile).size;
console.log(`[three-runtime] wrote ${path.relative(root, outFile)} (${(size / 1024 / 1024).toFixed(2)} MB)`);
