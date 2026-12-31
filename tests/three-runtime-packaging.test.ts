import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadThreeBrowserSource, resolveThreeBundlePath } from '../src/main/engine/threeRuntime';

const keys = ['resourcesPath', 'defaultApp'] as const;
const original = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(process, key)]));

function setElectronProcess(resourcesPath: string, defaultApp = false): void {
  Object.defineProperty(process, 'resourcesPath', { value: resourcesPath, configurable: true });
  Object.defineProperty(process, 'defaultApp', { value: defaultApp, configurable: true });
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const key of keys) {
    const descriptor = original.get(key);
    if (descriptor) Object.defineProperty(process, key, descriptor);
    else Reflect.deleteProperty(process, key);
  }
});

describe('Code Motion runtime resource resolution', () => {
  const resources = path.resolve('isolated-package', 'resources');
  const packaged = path.join(resources, 'motion', 'three.iife.js');
  const dev = path.resolve('resources', 'motion', 'three.iife.js');

  it('loads the packaged resource even when a launch-directory bundle also exists', () => {
    setElectronProcess(resources);
    vi.spyOn(fs, 'existsSync').mockImplementation((file) => file === packaged || file === dev);
    expect(resolveThreeBundlePath()).toBe(packaged);
    const read=vi.spyOn(fs,'readFileSync').mockReturnValue('window.THREE={synthetic:true};');
    expect(loadThreeBrowserSource()).toBe('window.THREE={synthetic:true};');expect(read).toHaveBeenCalledWith(packaged,'utf8');
  });

  it('does not evaluate launch-directory JavaScript if the packaged bundle is missing', () => {
    setElectronProcess(resources);
    const probe = vi.spyOn(fs, 'existsSync').mockImplementation((file) => file === dev);
    expect(resolveThreeBundlePath()).toBeUndefined();
    expect(loadThreeBrowserSource()).toBe('');
    expect(probe.mock.calls).toEqual([[packaged], [packaged]]);
  });

  it('continues resolving the dev build when launched through electron .', () => {
    setElectronProcess(resources, true);
    vi.spyOn(fs, 'existsSync').mockImplementation((file) => file === dev);
    expect(resolveThreeBundlePath()).toBe(dev);
  });
});
