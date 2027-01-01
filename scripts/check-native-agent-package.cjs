const {preparePackagedFullPiPlan}=require('./check-full-pi-plan.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const auditedPackages = require('../native-agent/audited-packages.json');
const lockedPackages = require('../native-agent/package-lock.json').packages;

function validateLicenseManifest(meta, notice) {
  const expected = new Set(auditedPackages);
  const packages = meta.packages;
  if (!Array.isArray(packages) || packages.length !== expected.size) throw new Error('Packaged native Agent license manifest is incomplete.');
  for (const pkg of packages) {
    const key = pkg?.lockKey;
    if (!expected.delete(key)) throw new Error('Unexpected or duplicate packaged native Agent dependency.');
    const lock = lockedPackages[key];
    const name = key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
    if (!lock?.integrity || !lock.license || !lock.resolved || pkg.name !== name
      || pkg.version !== lock.version || pkg.integrity !== lock.integrity
      || pkg.license !== lock.license || pkg.resolved !== lock.resolved) {
      throw new Error('Packaged native Agent dependency does not match audited lock: ' + name);
    }
    if (!name.startsWith('@earendil-works/') && !notice.includes('--- ' + name + ' ' + pkg.version + ' / ')
      && !notice.includes('--- ' + name + ' ' + pkg.version + ' ---')) {
      throw new Error('Packaged native Agent dependency license text missing: ' + name);
    }
  }
  if (expected.size !== 0 || !notice.includes(JSON.stringify(packages, null, 2))
    || !notice.includes('--- Pi Agent Core, Pi AI, Pi Schema, Pi Telemetry (MIT) ---')
    || !notice.includes('--- TypeBox portions embedded in Pi Schema (MIT) ---')) {
    throw new Error('Packaged native Agent license manifest is incomplete.');
  }
}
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
  const notice = fs.readFileSync(path.join(dir, 'THIRD_PARTY_NOTICES.txt'), 'utf8');
  const noticeHash = createHash('sha256').update(notice).digest('hex');
  if (noticeHash !== meta.noticeHash) throw new Error('Packaged native Agent license manifest hash mismatch.');
  validateLicenseManifest(meta, notice);
  console.log('Optional full Pi target plan:', JSON.stringify(preparePackagedFullPiPlan(res)));
};
module.exports.validateLicenseManifest = validateLicenseManifest;
