const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
// A packaged app must contain the matching platform sidecar. Build macOS x64
// and arm64 independently on corresponding runners.
module.exports = async (ctx) => {
  const res = ctx.electronPlatformName === 'darwin'
    ? path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : path.join(ctx.appOutDir, 'resources');
  const dir = path.join(res, 'native-agent');
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'runtime.json'), 'utf8'));
  const arch = ['ia32', 'x64', 'armv7l', 'arm64', 'universal'][ctx.arch];
  const node = path.resolve(dir, meta.platform === 'win32' ? 'node.exe' : 'node');
  if (meta.platform !== ctx.electronPlatformName || meta.arch !== arch || meta.platform !== process.platform || meta.arch !== process.arch || !fs.existsSync(node)) {
    throw new Error(`Embedded Agent runtime is ${meta.platform}/${meta.arch}, but app target is ${ctx.electronPlatformName}/${arch}. Build on the matching host.`);
  }
  if (execFileSync(node, ['--version'], { windowsHide: true, timeout: 10000, encoding: 'utf8' }).trim() !== `v${meta.node}`) throw new Error('Packaged Node runtime version mismatch.');
  const workerHash = createHash('sha256').update(fs.readFileSync(path.join(dir, 'worker.mjs'))).digest('hex');
  if (workerHash !== meta.workerHash || !fs.existsSync(path.join(dir, 'NODE-LICENSE'))) throw new Error('Packaged native Agent runtime is incomplete.');
  if (!meta.bundled || meta.coreVersion !== '1.12.0' || fs.existsSync(path.join(dir, 'node_modules'))) throw new Error('Packaged Agent bundle is invalid or contains redundant dependencies.');
  const noticeHash = createHash('sha256').update(fs.readFileSync(path.join(dir, 'THIRD_PARTY_NOTICES.txt'))).digest('hex');
  if (noticeHash !== meta.noticeHash || meta.packages?.length !== 6) throw new Error('Packaged native Agent license manifest is incomplete.');
};
