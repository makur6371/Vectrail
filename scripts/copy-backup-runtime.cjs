// tsc excludes JavaScript by design. Copy only the two audited CJS backup
// modules, not arbitrary src files; Electron main remains CommonJS.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const src = path.join(root, 'src', 'main', 'backup');
const dist = path.join(root, 'dist-electron', 'main', 'backup');
fs.mkdirSync(dist, { recursive: true });
for (const file of ['sanitizers.cjs', 'userDataBackup.cjs', 'mediaArchive.cjs']) {
  fs.copyFileSync(path.join(src, file), path.join(dist, file));
}
