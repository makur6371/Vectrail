import { describe, expect, it } from 'vitest';
import { isMagicOverlayActive, PRESENCE_LINGER_MS } from '../src/renderer/engine/magicOverlayActivity';
describe('idle overlay lifecycle', () => {
  it('sleeps with no activity or disabled animation; wakes for thinking, replay and fresh cursor then expires', () => {
    const now = 100_000;
    expect(isMagicOverlayActive(true, false, false, undefined, now)).toBe(false);
    expect(isMagicOverlayActive(false, true, true, now, now)).toBe(false);
    expect(isMagicOverlayActive(true, true, false, undefined, now)).toBe(true);
    expect(isMagicOverlayActive(true, false, true, undefined, now)).toBe(true);
    expect(isMagicOverlayActive(true, false, false, now, now)).toBe(true);
    expect(isMagicOverlayActive(true, false, false, now, now + PRESENCE_LINGER_MS - 1)).toBe(true);
    expect(isMagicOverlayActive(true, false, false, now, now + PRESENCE_LINGER_MS)).toBe(false);
    expect(isMagicOverlayActive(true, false, false, now + PRESENCE_LINGER_MS, now + PRESENCE_LINGER_MS)).toBe(true);
  });
});
