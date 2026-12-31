import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, rmSync, realpathSync, lstatSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { builtinModules } from 'node:module';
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

  // Only the four explicitly supported pinned Pi stream adapters are included.
  // Exclude optional ws native addons and debug colors (not in native lock).
  // No complete node_modules tree or global PATH is shipped.
  const result = await build({
    absWorkingDir: root, entryPoints: [path.join(source, 'worker.mjs')], outfile: workerFile,
    bundle: true, platform: 'node', format:'esm', target:'node22.19', metafile:true, legalComments:'eof',
    minifySyntax:true,
    define:{'process.env.WS_NO_BUFFER_UTIL':'"1"','process.env.WS_NO_UTF_8_VALIDATE':'"1"'},
    plugins:[{name:'disable-optional-debug-color',setup(b){
      b.onResolve({filter:/^supports-color$/},args=>args.importer.includes('/debug/')||args.importer.includes('\\debug\\')?{path:'disabled',namespace:'vectrail-optional-debug-color'}:undefined);
      b.onLoad({filter:/.*/,namespace:'vectrail-optional-debug-color'},()=>({contents:'module.exports = undefined;',loader:'js'}));
    }}],
    banner: { js: 'import { createRequire as __nativeRequire } from "node:module"; const require = __nativeRequire(import.meta.url);' },
  });
  const outputs = Object.values(result.metafile.outputs);
  if (outputs.length !== 1 || outputs.some(output => output.imports.some(item => !item.external || !(item.path.startsWith('node:')||builtinModules.includes(item.path))))) {
    throw new Error('Native Agent bundle has unresolved imports. Do not ship until all non-Node dependencies are bundled.');
  }
  if (readFileSync(workerFile).byteLength>5*1024*1024) throw Error('Native Agent worker exceeded the 5 MiB size budget.');
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  const dirs = new Map();
  for (const input of Object.keys(result.metafile.inputs)) {
    const normalized = input.replace(/\\/g, '/');
    const pos = normalized.lastIndexOf('node_modules/');
    if (pos < 0) continue;
    const parts = normalized.slice(pos+'node_modules/'.length).split('/');
    const name = parts[0].startsWith('@') ? parts.slice(0,2).join('/') : parts[0];
    const dir = path.resolve(root,normalized.slice(0,pos+'node_modules/'.length)+name);
    const lockKey = path.relative(source,dir).replace(/\\/g,'/');
    if (!lockKey.startsWith('node_modules/')) throw Error('Bundle depends on a package outside the native dependency lock: '+name);
    dirs.set(lockKey,{dir,name});
  }
  const known = new Set(['node_modules/@anthropic-ai/sdk', 'node_modules/@earendil-works/pi-agent-core', 'node_modules/@earendil-works/pi-ai', 'node_modules/@earendil-works/pi-schema', 'node_modules/@earendil-works/pi-telemetry', 'node_modules/@google/genai', 'node_modules/base64-js', 'node_modules/bignumber.js', 'node_modules/buffer-equal-constant-time', 'node_modules/data-uri-to-buffer', 'node_modules/debug', 'node_modules/ecdsa-sig-formatter', 'node_modules/extend', 'node_modules/fetch-blob', 'node_modules/formdata-polyfill', 'node_modules/gaxios', 'node_modules/gaxios/node_modules/agent-base', 'node_modules/gaxios/node_modules/https-proxy-agent', 'node_modules/gcp-metadata', 'node_modules/google-auth-library', 'node_modules/google-logging-utils', 'node_modules/json-bigint', 'node_modules/jwa', 'node_modules/jws', 'node_modules/ms', 'node_modules/node-domexception', 'node_modules/node-fetch', 'node_modules/openai', 'node_modules/p-retry', 'node_modules/partial-json', 'node_modules/retry', 'node_modules/safe-buffer', 'node_modules/standardwebhooks', 'node_modules/web-streams-polyfill', 'node_modules/ws']);
  if ([...dirs.keys()].some(k=>!known.has(k))) throw Error('Native Agent package graph changed; review licenses: '+[...dirs.keys()].filter(k=>!known.has(k)).join(', '));
  const packages = [...dirs.keys()].sort().map(lockKey=>{
    const {dir,name}=dirs.get(lockKey);
    const pkg=JSON.parse(readFileSync(path.join(dir,'package.json'),'utf8'));
    const locked=lock.packages[lockKey];
    if(!locked||pkg.version!==locked.version||!locked.integrity)throw Error('Unverified native dependency: '+lockKey);
    if(name.startsWith('@earendil-works/')&&pkg.version!==expected.coreVersion)throw Error('Unexpected Pi package version: '+name);
    return {name,lockKey,version:pkg.version,license:pkg.license,resolved:locked.resolved,integrity:locked.integrity};
  });
  const licenseTexts=packages.filter(p=>!p.name.startsWith('@earendil-works/')).flatMap(p=>{
    const {dir}=dirs.get(p.lockKey);
    let files=readdirSync(dir).filter(n=>/^(licen[sc]e|copying|notice)(?:\.[a-z0-9]+)?$/i.test(n));
    if(p.name==='data-uri-to-buffer' && !files.length){
      const license=readFileSync(path.join(dir,'README.md'),'utf8').split('License\n-------')[1]?.split('[rfc]:')[0];
      if(!license?.includes('Permission is hereby granted'))throw Error('Data URI MIT license missing.');
      return ['--- '+p.name+' '+p.version+' ---',license];
    }
    if(!files.length)throw Error('License text missing: '+p.lockKey);
    return files.sort().flatMap(n=>['--- '+p.name+' '+p.version+' / '+n+' ---',readFileSync(path.join(dir,n),'utf8')]);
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
    ...licenseTexts,
  ].join('\n\n');
  writeFileSync(noticeFile, notices);
  writeFileSync(manifestFile, JSON.stringify({ ...expected, packages, workerHash: hash(workerFile), noticeHash: hash(noticeFile) }));
  console.log(`Native Agent single-file bundle built: ${process.platform}/${process.arch}, Node ${process.versions.node}; ${packages.length} audited packages.`);
}
