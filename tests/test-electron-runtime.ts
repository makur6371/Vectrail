import { createRequire } from 'node:module';
import { resolveCodeMotionWorkerArgs } from '../src/main/engine/codeMotion';

// Electron's own Node entry point resolves the installed distribution path:
// electron.exe on Windows, electron on Linux, Electron.app on macOS.
const electronRequire = createRequire(import.meta.url);
export function findTestElectron(): string {
  const binary = electronRequire('electron');
  if (typeof binary !== 'string') throw new Error('Electron test binary was not resolved');
  return binary;
}
export function testElectronArgs(workerPath: string): string[] {
  return resolveCodeMotionWorkerArgs(workerPath);
}
