import fs from 'node:fs';
import path from 'node:path';

/** Resolve the Chromium worker from Vectrail's own runtime, including npm's hoisted dependency layout. */
export function resolveElectronWorkerBinary(): string | undefined {
  if (process.versions.electron && process.execPath && fs.existsSync(process.execPath)) {
    return process.execPath;
  }
  const relative = process.platform === 'darwin'
    ? 'Electron.app/Contents/MacOS/Electron'
    : process.platform === 'win32' ? 'electron.exe' : 'electron';
  const candidates: string[] = [];
  try {
    // Resolves relative to our module, not the caller's current working directory.
    const packageRoot = path.dirname(require.resolve('electron/package.json'));
    candidates.push(path.join(packageRoot, 'dist', relative));
  } catch {
    // A source checkout without Electron should report a missing optional runtime.
  }
  candidates.push(path.resolve(__dirname, '../../../node_modules/electron/dist', relative));
  return candidates.find(candidate => fs.existsSync(candidate));
}
