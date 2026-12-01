import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const outPath = path.resolve(process.cwd(), 'resources', 'ffmpeg', 'yt-dlp.exe');
fs.mkdirSync(path.dirname(outPath), { recursive: true });

const sumsRes = await fetch('https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS', {
  headers: { 'User-Agent': 'Vectrail-Release/1.3.0' },
});
if (!sumsRes.ok) {
  throw new Error(`Failed to fetch yt-dlp SHA2-256SUMS: HTTP ${sumsRes.status}`);
}
const sumsText = await sumsRes.text();
const match = sumsText
  .split(/\r?\n/)
  .map((line) => line.trim().split(/\s+/))
  .find((parts) => parts.length >= 2 && parts[1].replace(/^\*/, '') === 'yt-dlp.exe');

if (!match) {
  throw new Error('yt-dlp.exe entry not found in SHA2-256SUMS');
}
const expectedHash = match[0].toLowerCase();

const binRes = await fetch('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe', {
  headers: { 'User-Agent': 'Vectrail-Release/1.3.0' },
});
if (!binRes.ok) {
  throw new Error(`Failed to download yt-dlp.exe: HTTP ${binRes.status}`);
}
const buf = Buffer.from(await binRes.arrayBuffer());
const actualHash = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
if (actualHash !== expectedHash) {
  throw new Error(`yt-dlp.exe SHA-256 mismatch: expected ${expectedHash}, got ${actualHash}`);
}
fs.writeFileSync(outPath, buf);
console.log(`Downloaded and verified yt-dlp.exe (${buf.length} bytes, sha256=${actualHash})`);
