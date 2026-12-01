import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const outPath = path.resolve(process.cwd(), 'resources', 'ffmpeg', 'yt-dlp.exe');
fs.mkdirSync(path.dirname(outPath), { recursive: true });

const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

async function downloadAsset(name, releaseAssets) {
  const asset = releaseAssets?.find((a) => a.name === name);
  const url = asset ? asset.url : `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${name}`;
  const headers = {
    'User-Agent': 'Vectrail-Release/1.3.0',
    ...(asset ? { Accept: 'application/octet-stream' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`Failed to fetch yt-dlp ${name}: HTTP ${res.status}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

let releaseAssets = null;
if (token) {
  const relRes = await fetch('https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest', {
    headers: {
      'User-Agent': 'Vectrail-Release/1.3.0',
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
    },
  });
  if (!relRes.ok) {
    throw new Error(`Failed to query yt-dlp latest release API: HTTP ${relRes.status}`);
  }
  const rel = await relRes.json();
  releaseAssets = Array.isArray(rel.assets) ? rel.assets : null;
}

const sumsBuf = await downloadAsset('SHA2-256SUMS', releaseAssets);
const sumsText = sumsBuf.toString('utf8');
const match = sumsText
  .split(/\r?\n/)
  .map((line) => line.trim().split(/\s+/))
  .find((parts) => parts.length >= 2 && parts[1].replace(/^\*/, '') === 'yt-dlp.exe');

if (!match) {
  throw new Error('yt-dlp.exe entry not found in SHA2-256SUMS');
}
const expectedHash = match[0].toLowerCase();

const buf = await downloadAsset('yt-dlp.exe', releaseAssets);
const actualHash = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
if (actualHash !== expectedHash) {
  throw new Error(`yt-dlp.exe SHA-256 mismatch: expected ${expectedHash}, got ${actualHash}`);
}
fs.writeFileSync(outPath, buf);
console.log(`Downloaded and verified yt-dlp.exe (${buf.length} bytes, sha256=${actualHash})`);
