import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';

const fixtures:string[]=[];
function fixture(version='1.3.2',lockVersion=version) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-release-guard-'));
  fixtures.push(root);
  fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({version}));
  fs.writeFileSync(path.join(root,'package-lock.json'),JSON.stringify({version:lockVersion,packages:{'':{version:lockVersion}}}));
  fs.mkdirSync(path.join(root,'release'));
  return root;
}
const script=path.resolve('scripts/check-release.mjs');
function call(root:string,mode='version',tag='v1.3.2') {
  return spawnSync(process.execPath,[script,mode],{env:{...process.env,VECTRAIL_RELEASE_CHECK_ROOT:root,GITHUB_REF_TYPE:'tag',GITHUB_REF_NAME:tag},encoding:'utf8',windowsHide:true});
}
afterEach(()=>{for(const dir of fixtures.splice(0))fs.rmSync(dir,{recursive:true,force:true});});
describe('release version and asset integrity',()=>{
  it('accepts matching package, lock and tag, refuses mismatched package/lock and tag',()=>{
    expect(call(fixture()).status).toBe(0);
    const bad=call(fixture('1.3.2','1.3.1'));
    expect(bad.status).not.toBe(0); expect(bad.stderr).toContain('versions must match');
    const tag=call(fixture(),'version','v1.3.3');
    expect(tag.status).not.toBe(0); expect(tag.stderr).toContain('tag does not match');
  });
  it('hashes named executable assets and rejects invalid metadata or missing assets',()=>{
    const root=fixture(); const folder=path.join(root,'release');
    fs.writeFileSync(path.join(folder,'latest.yml'),'version: 1.3.2\n');
    expect(call(root,'assets').status).not.toBe(0);
    const setup=Buffer.from('MZsetupfixture'),portable=Buffer.from('MZportablefixture');
    fs.writeFileSync(path.join(folder,'Vectrail-Setup-1.3.2.exe'),setup);
    fs.writeFileSync(path.join(folder,'Vectrail-Windows-Portable-1.3.2-x64.exe'),portable);
    fs.writeFileSync(path.join(folder,'latest.yml'),'version: 1.3.2\npath: Vectrail-Setup-1.3.2.exe\nsha512: wrong\n');
    expect(call(root,'assets').status).not.toBe(0);
    fs.writeFileSync(path.join(folder,'latest.yml'),'version: 1.3.2\npath: Vectrail-Setup-1.3.2.exe\nsha512: '+crypto.createHash('sha512').update(setup).digest('base64')+'\n');
    expect(call(root,'assets').status).toBe(0);
    const lines=fs.readFileSync(path.join(folder,'SHA256SUMS.txt'),'utf8');
    expect(lines).toContain(crypto.createHash('sha256').update(setup).digest('hex')+'  Vectrail-Setup-1.3.2.exe');
    expect(lines).toContain(crypto.createHash('sha256').update(portable).digest('hex')+'  Vectrail-Windows-Portable-1.3.2-x64.exe');
    fs.writeFileSync(path.join(folder,'latest.yml'),'version: 1.3.1\n');
    expect(call(root,'assets').status).not.toBe(0);
  });
});
