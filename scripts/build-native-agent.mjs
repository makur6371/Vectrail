import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, rmSync, realpathSync, lstatSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { build, version as esbuildVersion } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = path.join(root, 'native-agent');
const resources = path.join(root, 'resources');
const destination = path.join(resources, 'native-agent');
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 19)) throw new Error('Vectrail native Agent build requires Node 22.19+ (the user does not need to install a runtime).');
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const lockPath = path.join(source, 'package-lock.json');
const expected = {
  bundled: true, coreVersion: '1.12.0', node: process.versions.node, platform: process.platform, arch: process.arch,
  dependencyLock: hash(lockPath), sourceHash: hash(path.join(source, 'worker.mjs')),
  builderHash: hash(fileURLToPath(import.meta.url)), esbuild: esbuildVersion,
};
const nodeFile = process.platform === 'win32' ? 'node.exe' : 'node';
const workerFile = path.join(destination, 'worker.mjs');
const noticeFile = path.join(destination, 'THIRD_PARTY_NOTICES.txt');
const manifestFile = path.join(destination, 'runtime.json');
let previous = {};
try { previous = JSON.parse(readFileSync(manifestFile, 'utf8')); } catch { /* first build */ }
const cached = Object.entries(expected).every(([k, v]) => previous[k] === v) &&
  existsSync(path.join(destination, nodeFile)) && existsSync(workerFile) && existsSync(noticeFile) &&
  existsSync(path.join(destination, 'NODE-LICENSE')) && hash(workerFile) === previous.workerHash && hash(noticeFile) === previous.noticeHash;
if (cached) {
  console.log(`Native Agent bundle reused: ${process.platform}/${process.arch}, Node ${process.versions.node}`);
} else {
  const npmCli = process.env.npm_execpath;
  if (!npmCli) throw new Error('Use npm run build:native-agent.');
  const install = spawnSync(process.execPath, [npmCli, 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: source, stdio: 'inherit' });
  if (install.status !== 0) throw new Error('Native agent dependency install failed.');
  // Only replace verified generated build artifacts; never follow a link or
  // remove a path outside the workspace's resources/native-agent directory.
  if (existsSync(destination)) {
    if (!lstatSync(destination).isDirectory() || lstatSync(destination).isSymbolicLink() ||
        realpathSync(destination) !== path.join(realpathSync(resources), 'native-agent')) throw new Error('Unsafe native Agent staging directory.');
    rmSync(destination, { recursive: true, force: true });
  }
  mkdirSync(destination, { recursive: true });
  copyFileSync(process.execPath, path.join(destination, nodeFile));
  if (process.platform !== 'win32') chmodSync(path.join(destination, nodeFile), 0o755);
  const nodeLicense = path.join(path.dirname(process.execPath), 'LICENSE');
  if (existsSync(nodeLicense)) copyFileSync(nodeLicense, path.join(destination, 'NODE-LICENSE'));
  else if (process.versions.node === '24.15.0') copyFileSync(path.join(source, 'NODE-LICENSE'), path.join(destination, 'NODE-LICENSE'));
  else throw new Error('Node runtime license missing. Use an official Node distribution or the tested portable Node 24.15.0.');

  // Pi Core intentionally imports only the OpenAI-completions stream adapter.
  // Tree-shake unused provider SDKs (AWS, Google, Anthropic, etc.) out of the
  // distribution. Do not ship a complete node_modules tree or rely on PATH.
  const result = await build({
    absWorkingDir: root, entryPoints: [path.join(source, 'worker.mjs')], outfile: workerFile,
    bundle: true, platform: 'node', format: 'esm', target: 'node22.19', metafile: true, legalComments: 'eof',
    banner: { js: 'import { createRequire as __nativeRequire } from "node:module"; const require = __nativeRequire(import.meta.url);' },
  });
  const outputs = Object.values(result.metafile.outputs);
  if (outputs.length !== 1 || outputs.some(output => output.imports.some(item => !item.external || !item.path.startsWith('node:')))) {
    throw new Error('Native Agent bundle has unresolved imports. Do not ship until all non-Node dependencies are bundled.');
  }
  const names = new Set();
  // Record all packages parsed by the bundle graph, including modules that
  // happened to contribute zero bytes after tree shaking, to avoid omitted notices.
  for (const input of Object.keys(result.metafile.inputs)) {
    const segment = input.replace(/\\/g, '/').split('node_modules/').at(-1);
    if (!input.includes('node_modules/')) continue;
    const parts = segment.split('/');
    names.add(parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]);
  }
  const known = new Set(['@earendil-works/pi-agent-core', '@earendil-works/pi-ai', '@earendil-works/pi-schema', '@earendil-works/pi-telemetry', 'openai', 'partial-json']);
  if (names.size !== known.size || [...names].some(name => !known.has(name))) throw new Error(`Native Agent bundle dependencies changed; review licenses first: ${[...names].join(', ')}`);
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  const packages = [...names].sort().map(name => {
    const moduleDir = path.join(source, 'node_modules', name);
    const pkg = JSON.parse(readFileSync(path.join(moduleDir, 'package.json'), 'utf8'));
    const locked = lock.packages[`node_modules/${name}`];
    if (!locked || pkg.version !== locked.version || !locked.integrity) throw new Error(`Unverified native dependency: ${name}`);
    if (name.startsWith('@earendil-works/') && pkg.version !== expected.coreVersion) throw new Error(`Unexpected Pi package version: ${name}`);
    return { name, version: pkg.version, license: pkg.license, resolved: locked.resolved, integrity: locked.integrity };
  });
  const piLicense = readFileSync(path.join(source, 'licenses/pi-MIT.txt'), 'utf8');
  const typeboxSource = readFileSync(path.join(source, 'node_modules/@earendil-works/pi-schema/dist/formats/typebox/date.js'), 'utf8');
  const typeboxLicense = typeboxSource.match(/^\/\*[\s\S]*?\*\//)?.[0];
  if (!typeboxLicense || !typeboxLicense.includes('Haydn Paterson') || !typeboxLicense.includes('Permission is hereby granted')) throw new Error('Pi schema TypeBox MIT attribution missing.');
  const notices = [
    'Vectrail Native Agent bundled third-party software notices',
    'Official Pi v1.12.0 source: https://github.com/earendil-works/pi/tree/v1.12.0 (tag commit 145f6b3a1f9239e82e587ad60a17290227ae1b55).',
    'The bundle is unmodified library logic plus Vectrail integration, tree-shaken with esbuild. Runtime Node license is included separately.',
    JSON.stringify(packages, null, 2),
    '--- Pi Agent Core, Pi AI, Pi Schema, Pi Telemetry (MIT) ---', piLicense,
    '--- TypeBox portions embedded in Pi Schema (MIT) ---', typeboxLicense,
    '--- OpenAI JavaScript SDK (Apache-2.0) ---', readFileSync(path.join(source, 'node_modules/openai/LICENSE'), 'utf8'),
    '--- partial-json (MIT) ---', readFileSync(path.join(source, 'node_modules/partial-json/LICENSE'), 'utf8'),
  ].join('\n\n');
  writeFileSync(noticeFile, notices);
  writeFileSync(manifestFile, JSON.stringify({ ...expected, packages, workerHash: hash(workerFile), noticeHash: hash(noticeFile) }));
  console.log(`Native Agent single-file bundle built: ${process.platform}/${process.arch}, Node ${process.versions.node}; ${packages.length} audited packages.`);
}
