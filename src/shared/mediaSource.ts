import type { MediaAsset } from './types';

/**
 * Playback source for preview rendering.
 *
 * Alpha-bearing assets (VP9 yuva420p rembg cutouts, transparent Code Motion overlays) must always be
 * decoded from the original file: the H.264 mp4 playback proxy drops the alpha channel, which turns a
 * transparent overlay into an opaque black plate that covers every track underneath it.
 */
export function playbackSourcePath(asset: MediaAsset): string {
  if (asset.hasAlpha) return asset.path;
  return asset.playablePath ?? asset.path;
}
