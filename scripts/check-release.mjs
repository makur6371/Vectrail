import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = process.env.VECTRAIL_RELEASE_CHECK_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fail = message => { throw new Error(message); };
const readJson = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const version = readJson('package.json').version;
const lock = readJson('package-lock.json');
if (!/^\d+\.\d+\.\d+$/.test(version)) fail('A stable Windows release needs a major.minor.patch version.');
if (lock.version !== version || lock.packages?.['']?.version !== version) fail('package.json and package-lock.json versions must match.');
if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== 'v' + version) {
  fail('Release tag does not match package version ' + version);
}
const mode = process.argv[2] || 'version';
if (mode === 'version') {
  console.log('Release version verified: ' + version);
} else if (mode === 'assets') {
  const directory = path.resolve(root, process.argv[3] || 'release');
  const relative = path.relative(root,directory);
  if (!relative || relative === '..' || relative.startsWith('..'+path.sep) || path.isAbsolute(relative)) fail('Release output must be within the project directory.');
  const meta = fs.readFileSync(path.join(directory,'latest.yml'),'utf8');
  const actual = /(?:^|\r?\n)version:\s*['"]?([^\r\n'"]+)['"]?\s*(?:\r?\n|$)/.exec(meta)?.[1]?.trim();
  if (actual !== version) fail('latest.yml version does not match ' + version);
  const targets = [
    { local:'Vectrail-Setup-'+version+'.exe', upload:'Vectrail-Setup-'+version+'.exe' },
    { local:'Vectrail-Windows-Portable-'+version+'-x64.exe', upload:'Vectrail-Windows-Portable-'+version+'-x64.exe' },
  ];
  const setupName = targets[0].local;
  const metaFile = /(?:^|\r?\n)path:\s*([^\r\n]+)(?:\r?\n|$)/.exec(meta)?.[1]?.trim();
  if (metaFile !== setupName) fail('latest.yml installer path must match '+setupName);
  const metaDigest = /(?:^|\r?\n)sha512:\s*([^\r\n]+)(?:\r?\n|$)/.exec(meta)?.[1]?.trim();
  const lines = [];
  for (const item of targets) {
    const file = path.join(directory,item.local);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile() || fs.statSync(file).size < 2) fail('Missing or empty release asset '+item.local);
    const handle=fs.openSync(file,'r'); const signature=Buffer.alloc(2);
    try { fs.readSync(handle,signature,0,2,0); } finally { fs.closeSync(handle); }
    if (signature.toString('ascii') !== 'MZ') fail('Not a Windows executable '+item.local);
    const digest = crypto.createHash('sha256');
    const updateDigest = item.local === setupName ? crypto.createHash('sha512') : null;
    for await (const part of createReadStream(file)) { digest.update(part); updateDigest?.update(part); }
    if (updateDigest && updateDigest.digest('base64') !== metaDigest) fail('latest.yml installer SHA-512 mismatch');
    // Stable space-free names are identical in latest.yml and GitHub Releases.
    lines.push(digest.digest('hex')+'  '+item.upload);
  }
  fs.writeFileSync(path.join(directory,'SHA256SUMS.txt'),lines.join('\n')+'\n','utf8');
  console.log('Verified Windows assets and SHA-256 checksums for v'+version);
} else fail('Unknown release check mode: '+mode);
