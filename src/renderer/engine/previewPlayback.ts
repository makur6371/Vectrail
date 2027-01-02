/** Pure playback policy; does not mutate a project, approve tools, or issue IPC. */
export function selectPlaybackProject<T>(specialist: T | null | undefined, director: T | null | undefined, magic: T | null | undefined, applied: T | null | undefined): T | null {
  return specialist ?? director ?? magic ?? applied ?? null;
}

export function clampPreviewTime(time: number, duration: number): number {
  return Math.min(Number.isFinite(duration) ? Math.max(0, duration) : 0, Number.isFinite(time) ? Math.max(0, time) : 0);
}

export function canLiftPlaybackStrip(animated: boolean, thinking: boolean, showKind: 'magic' | 'replay' | null, obscured: boolean): boolean {
  return animated && (thinking || showKind !== null) && showKind !== 'replay' && !obscured;
}

export function isPlaybackControlKey(control: 'button' | 'range' | null, key: string, modified: boolean): boolean {
  if (!control || modified) return false;
  return control === 'button' ? ['Enter', ' '].includes(key)
    : ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(key);
}
