import { describe, expect, it } from 'vitest';
import { resolveCodeMotionWorkerArgs } from '../src/main/engine/codeMotion';

describe('Code Motion worker display backend', () => {
  const runner = '/test/worker.cjs';
  it('selects native headless Ozone on display-less Linux without disabling the process sandbox', () => {
    const args = resolveCodeMotionWorkerArgs(runner, 'linux', {});
    expect(args).toEqual(['--ozone-platform=headless', '--headless', runner]);
    expect(args).not.toContain('--no-sandbox');
    expect(args).not.toContain('--disable-gpu-sandbox');
  });
  it('keeps a real X11 or Wayland display, with explicit CI headless opt-in', () => {
    expect(resolveCodeMotionWorkerArgs(runner, 'linux', { DISPLAY: ':0' })).toEqual([runner]);
    expect(resolveCodeMotionWorkerArgs(runner, 'linux', { WAYLAND_DISPLAY: 'wayland-0' })).toEqual([runner]);
    expect(resolveCodeMotionWorkerArgs(runner, 'linux', { DISPLAY: ':0', VECTRAIL_CODE_MOTION_HEADLESS: '1' })).toContain('--headless');
  });
  it('preserves existing macOS and Windows launch flags', () => {
    expect(resolveCodeMotionWorkerArgs(runner, 'darwin', {})).toEqual([runner]);
    expect(resolveCodeMotionWorkerArgs(runner, 'win32', {})).toEqual(['--no-sandbox', '--disable-gpu-sandbox', runner]);
  });
});
