#!/usr/bin/env node
// Build with npm run pack:cli. The package is private and is never published by this script.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const sourcePackage = readJson(path.join(root, 'package.json'));
const sourceLock = readJson(path.join(root, 'package-lock.json'));
const version = name => {
  const v = sourceLock.packages['node_modules/' + name]?.version;
  if (!v) throw Error('Missing locked runtime dependency: ' + name);
  return v;
};
const npmCli = process.env.npm_execpath;
if (!npmCli || !fs.existsSync(npmCli)) throw Error('Run this script via npm run pack:cli.');
const npm = (cwd, args) => execFileSync(process.execPath, [npmCli, ...args], {
  cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true,
});
const output = path.join(root, 'qa-cache', 'cli-release');
fs.mkdirSync(output, { recursive: true });
const stage = fs.mkdtempSync(path.join(output, 'stage-'));
const copy = relative => {
  const input = path.join(root, relative);
  if (!fs.existsSync(input)) throw Error('Missing build output: ' + relative);
  const target = path.join(stage, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(input, target, { recursive: true, filter: file => {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) throw Error('Symlink in CLI distribution input: ' + path.relative(root, file));
    return !/\.(map|log|tsbuildinfo)$/i.test(file);
  }});
};
for (const relative of [
  'dist', 'dist-electron/cli', 'dist-electron/shared', 'dist-electron/main',
  'resources/motion/three.iife.js', 'build/Base.mp4', 'LICENSE',
]) copy(relative);
copy('docs/CLI-DISTRIBUTION.md');
fs.copyFileSync(path.join(stage, 'docs/CLI-DISTRIBUTION.md'), path.join(stage, 'README.md'));

// Plugins are checked-in runtime resources, never copy a dirty directory, caches or local configuration.
const tracked = execFileSync('git', ['ls-files', '-z', '--', 'plugins'], {cwd:root, encoding:'utf8'}).split('\0').filter(Boolean);
for (const file of tracked) {
  if (/\.(pyc|log|env)$/i.test(file) || /(?:^|\/)(?:__pycache__|\.env(?:\.|$)|node_modules|qa-cache)(?:\/|$)/i.test(file)) {
    throw Error('Unexpected plugin path: ' + file);
  }
  copy(file);
}
copy('src/main/plugins/ios-import/usb/LICENSE.ios_transfer');
// Preserve copyright notices for actual bundled browser/runtime packages.
const notices = ['Vectrail CLI third-party notices', ''];
for (const [key, item] of Object.entries(sourceLock.packages)) {
  if (!key.startsWith('node_modules/') || item.dev || item.optional || item.link) continue;
  const dir = path.join(root, key);
  if (!fs.existsSync(dir)) continue;
  const files = fs.readdirSync(dir).filter(name => /^(licen[cs]e|copying|notice)(?:\.|$)/i.test(name));
  for (const name of files) {
    const f = path.join(dir, name);
    if (!fs.statSync(f).isFile()) continue;
    notices.push('=== ' + key.replace(/^node_modules\//, '') + '@' + item.version + ' : ' + name + ' ===', fs.readFileSync(f, 'utf8'), '');
  }
}
fs.writeFileSync(path.join(stage, 'THIRD_PARTY_NOTICES.txt'), notices.join('\n'));

// JS CLI shares the existing engine rather than shipping the separate Desktop Pi sidecar.
// Electron is installed as the same pinned runtime used for invisible Code Motion rendering.
const manifest = {
  name: '@makur/vectrail-cli',
  version: sourcePackage.version,
  private: true,
  description: 'Vectrail headless CLI and local browser preview (candidate)',
  license: sourcePackage.license,
  author: sourcePackage.author,
  repository: sourcePackage.repository,
  engines: { node: '>=22.19.0' },
  bin: { vectrail: 'dist-electron/cli/index.js' },
  files: ['dist/', 'dist-electron/', 'resources/motion/three.iife.js', 'build/Base.mp4',
    'plugins/', 'src/main/plugins/ios-import/usb/LICENSE.ios_transfer',
    'LICENSE', 'README.md', 'THIRD_PARTY_NOTICES.txt', 'npm-shrinkwrap.json'],
  dependencies: { electron: version('electron'), typescript: version('typescript') },
};
fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
const bin = path.join(stage, manifest.bin.vectrail);
if (!fs.readFileSync(bin, 'utf8').startsWith('#!/usr/bin/env node')) throw Error('CLI bin is missing its shebang');
fs.chmodSync(bin, 0o755);

// Derive the install lock from the vetted source lock, prune dev and non-CLI packages offline,
// then ship npm-shrinkwrap.json (npm only honors shrinkwrap, not package-lock in installed packages).
fs.copyFileSync(path.join(root, 'package-lock.json'), path.join(stage, 'package-lock.json'));
npm(stage, ['install', '--package-lock-only', '--ignore-scripts', '--offline', '--no-audit', '--no-fund']);
const lock = readJson(path.join(stage, 'package-lock.json'));
for (const [name, item] of Object.entries(lock.packages)) {
  if (name && (item.link || !item.integrity || !item.resolved?.startsWith('https://registry.npmjs.org/'))) {
    throw Error('Unlocked or non-public dependency in CLI package: ' + name);
  }
}
npm(stage, ['shrinkwrap']);
const raw = npm(stage, ['pack', '--json', '--ignore-scripts', '--pack-destination', output]);
const [packed] = JSON.parse(raw);
const names = new Set(packed.files.map(f => f.path));
for (const required of ['package.json', 'npm-shrinkwrap.json', manifest.bin.vectrail,
  'dist/index.html', 'resources/motion/three.iife.js', 'dist-electron/main/mcp/tools.js',
  'LICENSE', 'THIRD_PARTY_NOTICES.txt']) {
  if (!names.has(required)) throw Error('Tarball is missing: ' + required);
}
if (!packed.files.some(f => f.path.startsWith('dist/assets/') && f.path.endsWith('.js'))) throw Error('Missing browser JS from CLI package');
if (packed.files.some(f => /(?:^|\/)(?:node_modules|qa-cache|native-agent|\.env(?:\.|$))(?:\/|$)/i.test(f.path))) {
  throw Error('Unexpected private or redundant runtime in tarball');
}
const archive = path.join(output, packed.filename);
const result = { archive, version: manifest.version, bytes: packed.size, unpackedBytes: packed.unpackedSize,
  files: packed.entryCount, runtimeDependencies: manifest.dependencies,
  sha256: createHash('sha256').update(fs.readFileSync(archive)).digest('hex') };
fs.writeFileSync(path.join(output, 'package-evidence.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
