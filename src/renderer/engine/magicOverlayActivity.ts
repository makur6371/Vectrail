export const PRESENCE_LINGER_MS = 12000;

/** Keep the overlay awake only while there is something visible to animate. */
export function isMagicOverlayActive(
  animationsEnabled: boolean,
  thinking: boolean,
  showing: boolean,
  cursorUpdatedAt: number | undefined,
  now: number,
): boolean {
  return animationsEnabled && (thinking || showing ||
    (cursorUpdatedAt !== undefined && now - cursorUpdatedAt < PRESENCE_LINGER_MS));
}
