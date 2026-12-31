const test = require('node:test');
const { strict: assert } = require('node:assert');
const check = require('./check-native-agent-package.cjs');
const keys = require('../native-agent/audited-packages.json');
const locked = require('../native-agent/package-lock.json').packages;
const packages = keys.map(lockKey => ({
  name: lockKey.slice(lockKey.lastIndexOf('node_modules/') + 'node_modules/'.length),
  lockKey, version: locked[lockKey].version, license: locked[lockKey].license,
  resolved: locked[lockKey].resolved, integrity: locked[lockKey].integrity
}));
const notice = (ps) => [
  JSON.stringify(ps,null,2),
  '--- Pi Agent Core, Pi AI, Pi Schema, Pi Telemetry (MIT) ---',
  'Pi synthetic license fixture',
  '--- TypeBox portions embedded in Pi Schema (MIT) ---',
  'TypeBox synthetic license fixture',
  ...ps.filter(p=>!p.name.startsWith('@earendil-works/')).flatMap(p=>['--- '+p.name+' '+p.version+' / LICENSE ---','Synthetic license fixture'])
].join('\n\n');

test('current exact 35-package audited graph and lock pass', () => {
  assert.equal(packages.length, 35);
  assert.doesNotThrow(()=>check.validateLicenseManifest({packages},notice(packages)));
});
test('missing extra and duplicate packages fail even with matching notice', () => {
  for(const ps of [packages.slice(1),[...packages,packages[0]],[packages[0],...packages.slice(0,-1)]]) {
    assert.throws(()=>check.validateLicenseManifest({packages:ps},notice(ps)),/incomplete|duplicate/);
  }
  const ps=structuredClone(packages);ps[0].lockKey='node_modules/unknown';
  assert.throws(()=>check.validateLicenseManifest({packages:ps},notice(ps)),/Unexpected/);
});
test('name version integrity license and resolved metadata cannot be altered', () => {
  for(const field of ['name','version','integrity','license','resolved']){
    const ps=structuredClone(packages);ps[0][field]='invalid';
    assert.throws(()=>check.validateLicenseManifest({packages:ps},notice(ps)),/audited lock/);
  }
});
test('manifest, package license heading, Pi and TypeBox notice cannot be omitted', () => {
  const n=notice(packages);
  for(const missing of [JSON.stringify(packages,null,2),'--- '+packages[0].name+' '+packages[0].version+' / LICENSE ---','--- Pi Agent Core, Pi AI, Pi Schema, Pi Telemetry (MIT) ---','--- TypeBox portions embedded in Pi Schema (MIT) ---']){
    assert.throws(()=>check.validateLicenseManifest({packages},n.replace(missing,'')), /incomplete|license text missing/);
  }
});
