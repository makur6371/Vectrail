import { ALL_FORMATS, Input, InputVideoTrack, UrlSource, VideoSample, VideoSampleSink } from 'mediabunny';
import type { MediaAsset } from '../../shared/types';

export interface DecodedVideoFrameEntry {
  frame: VideoFrame;
  timestamp: number;
  endTimestamp: number;
  displayWidth: number;
  displayHeight: number;
  rotation: 0 | 90 | 180 | 270;
  flip: boolean;
}

interface VideoAssetDecoderState {
  srcPath: string;
  url: string;
  status: 'loading' | 'ready' | 'unsupported';
  input?: Input<UrlSource>;
  track?: InputVideoTrack;
  sink?: VideoSampleSink;
  lastUsedMs: number;
  // Ordered lookahead ring buffer for smooth forward playback
  queue: DecodedVideoFrameEntry[];
  // Most recent single frame from playback or scrub seek
  current: DecodedVideoFrameEntry | null;
  // Active sequential playback iterator control
  streamGen: number;
  streamIterator?: AsyncGenerator<VideoSample, void, unknown>;
  streamNextAnchor?: number;
  // Single-flight latest-wins scrub state
  scrubInFlight: boolean;
  pendingScrubTime: number | null;
}

const MAX_DECODER_CACHE = 6;
const LOOKAHEAD_FRAMES = 12;
const STALE_SEEK_GAP_S = 0.6;

export function isWebCodecsAvailable(): boolean {
  return (
    typeof VideoDecoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined' &&
    typeof fetch !== 'undefined'
  );
}

function closeEntry(entry: DecodedVideoFrameEntry | null): void {
  if (!entry) return;
  try {
    entry.frame.close();
  } catch {
    // Frame may already be closed
  }
}

function clearQueue(state: VideoAssetDecoderState): void {
  while (state.queue.length > 0) {
    closeEntry(state.queue.shift() ?? null);
  }
}

function normalizeRotation(rot: number): 0 | 90 | 180 | 270 {
  const mod = ((Math.round(rot / 90) * 90) % 360 + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
}

function sampleToEntry(sample: VideoSample): DecodedVideoFrameEntry {
  const frame = sample.toVideoFrame();
  const dur = Math.max(0.016, sample.duration || 0.033);
  const out: DecodedVideoFrameEntry = {
    frame,
    timestamp: sample.timestamp,
    endTimestamp: sample.timestamp + dur,
    displayWidth: Math.max(1, sample.displayWidth),
    displayHeight: Math.max(1, sample.displayHeight),
    rotation: normalizeRotation(sample.rotation),
    flip: Boolean(sample.flip),
  };
  sample.close();
  return out;
}

/**
 * Hardware-accelerated frame provider backed by Mediabunny demuxing + WebCodecs VideoDecoder.
 * Eliminates HTMLVideoElement keyframe seek stalls and supports zero-copy GPU VideoFrame uploads.
 */
export class WebCodecsVideoProvider {
  private states = new Map<string, VideoAssetDecoderState>();
  private onReady?: () => void;

  setOnReady(cb?: () => void): void {
    this.onReady = cb;
  }

  isAssetReady(asset: MediaAsset): boolean {
    if (asset.kind !== 'video') return false;
    const srcPath = asset.playablePath ?? asset.path;
    return this.states.get(srcPath)?.status === 'ready';
  }

  isAssetUnsupported(asset: MediaAsset): boolean {
    if (!isWebCodecsAvailable()) return true;
    if (asset.kind !== 'video') return false;
    const srcPath = asset.playablePath ?? asset.path;
    return this.states.get(srcPath)?.status === 'unsupported';
  }

  private mediaUrl(filePath: string): string {
    return `vectrail-media://local?path=${encodeURIComponent(filePath)}`;
  }

  private evictIfNeeded(): void {
    if (this.states.size <= MAX_DECODER_CACHE) return;
    const sorted = [...this.states.values()].sort((a, b) => a.lastUsedMs - b.lastUsedMs);
    while (this.states.size > MAX_DECODER_CACHE && sorted.length > 0) {
      const victim = sorted.shift()!;
      this.disposeState(victim);
      this.states.delete(victim.srcPath);
    }
  }

  private disposeState(state: VideoAssetDecoderState): void {
    state.streamGen += 1;
    const iter = state.streamIterator;
    state.streamIterator = undefined;
    if (iter) void iter.return().catch(() => {});
    clearQueue(state);
    closeEntry(state.current);
    state.current = null;
    try {
      state.input?.dispose();
    } catch {
      // ignore dispose errors
    }
  }

  dispose(): void {
    for (const state of this.states.values()) {
      this.disposeState(state);
    }
    this.states.clear();
  }

  private getOrInitState(asset: MediaAsset): VideoAssetDecoderState | null {
    if (!isWebCodecsAvailable() || asset.kind !== 'video') return null;
    const srcPath = asset.playablePath ?? asset.path;
    // WebM VP9 alpha transparency requires HTMLVideoElement fallback; WebCodecs strips alpha side-data.
    if (srcPath.toLowerCase().endsWith('.webm')) return null;
    const existing = this.states.get(srcPath);
    if (existing) {
      existing.lastUsedMs = performance.now();
      return existing.status === 'unsupported' ? null : existing;
    }

    const state: VideoAssetDecoderState = {
      srcPath,
      url: this.mediaUrl(srcPath),
      status: 'loading',
      lastUsedMs: performance.now(),
      queue: [],
      current: null,
      streamGen: 0,
      scrubInFlight: false,
      pendingScrubTime: null,
    };
    this.states.set(srcPath, state);
    this.evictIfNeeded();
    void this.initDecoder(state);
    return state;
  }

  private async initDecoder(state: VideoAssetDecoderState): Promise<void> {
    try {
      const input = new Input({
        formats: ALL_FORMATS,
        source: new UrlSource(state.url),
      });
      const track = await input.getPrimaryVideoTrack();
      if (!track || !(await track.canDecode())) {
        input.dispose();
        state.status = 'unsupported';
        return;
      }
      state.input = input;
      state.track = track;
      state.sink = new VideoSampleSink(track, { optimizeForLatency: true });
      state.status = 'ready';
      if (state.pendingScrubTime !== null) {
        const t = state.pendingScrubTime;
        state.pendingScrubTime = null;
        void this.pumpScrub(state, t);
      }
      this.onReady?.();
    } catch {
      state.status = 'unsupported';
    }
  }

  private stopStream(state: VideoAssetDecoderState): void {
    state.streamGen += 1;
    const iter = state.streamIterator;
    state.streamIterator = undefined;
    state.streamNextAnchor = undefined;
    if (iter) void iter.return().catch(() => {});
    clearQueue(state);
  }

  private ensurePlaybackStream(state: VideoAssetDecoderState, targetTime: number): void {
    if (state.status !== 'ready' || !state.sink) return;
    // Check if current active iterator covers near-future playback cleanly without restarting.
    const queueHead = state.queue[0];
    const latestQueuedEnd = state.queue.at(-1)?.endTimestamp ?? state.current?.endTimestamp ?? -1;
    const needsRestart =
      !state.streamIterator ||
      targetTime < (state.streamNextAnchor ?? targetTime) - STALE_SEEK_GAP_S ||
      (latestQueuedEnd >= 0 && targetTime > latestQueuedEnd + STALE_SEEK_GAP_S) ||
      (queueHead && targetTime < queueHead.timestamp - STALE_SEEK_GAP_S);

    if (!needsRestart) return;

    this.stopStream(state);
    const gen = state.streamGen;
    const startAt = Math.max(0, targetTime);
    state.streamNextAnchor = startAt;
    const iter = state.sink.samples(startAt);
    state.streamIterator = iter;

    const pump = async () => {
      try {
        while (state.streamGen === gen) {
          if (state.queue.length >= LOOKAHEAD_FRAMES) {
            await new Promise((r) => setTimeout(r, 8));
            continue;
          }
          const next = await iter.next();
          if (state.streamGen !== gen || next.done) break;
          const entry = sampleToEntry(next.value);
          if (state.streamGen !== gen) {
            closeEntry(entry);
            break;
          }
          state.queue.push(entry);
          state.streamNextAnchor = entry.endTimestamp;
          if (!state.current) {
            this.onReady?.();
          }
        }
      } catch {
        // Stream interrupted or end-of-file
      }
    };
    void pump();
  }

  private async pumpScrub(state: VideoAssetDecoderState, targetTime: number): Promise<void> {
    if (state.status !== 'ready' || !state.sink) {
      state.pendingScrubTime = targetTime;
      return;
    }
    if (state.scrubInFlight) {
      state.pendingScrubTime = targetTime;
      return;
    }
    state.scrubInFlight = true;
    let requested = targetTime;
    try {
      while (true) {
        const sample = await state.sink.getSample(Math.max(0, requested));
        if (sample) {
          const nextEntry = sampleToEntry(sample);
          if (state.current !== nextEntry) {
            closeEntry(state.current);
            state.current = nextEntry;
          }
          this.onReady?.();
        }
        if (state.pendingScrubTime === null || Math.abs(state.pendingScrubTime - requested) < 0.005) {
          state.pendingScrubTime = null;
          break;
        }
        requested = state.pendingScrubTime;
        state.pendingScrubTime = null;
      }
    } catch {
      // Scrub error falls back smoothly to HTMLVideoElement
    } finally {
      state.scrubInFlight = false;
    }
  }

  syncClip(asset: MediaAsset, targetTime: number, playing: boolean, reversed: boolean): void {
    const state = this.getOrInitState(asset);
    if (!state) return;
    if (playing && !reversed) {
      this.ensurePlaybackStream(state, targetTime);
    } else {
      if (state.streamIterator) this.stopStream(state);
      const cur = state.current;
      const curMatches = cur && targetTime >= cur.timestamp - 0.02 && targetTime <= cur.endTimestamp + 0.02;
      if (!curMatches) {
        void this.pumpScrub(state, targetTime);
      }
    }
  }

  /**
   * Warms a decoder for an upcoming clip without disturbing an active playback stream.
   * Crucially, it never stops a running iterator: on fragmented timelines the same asset is
   * often both the clip on screen and the next clip 1.5s ahead, and tearing the stream down
   * there drains the lookahead queue on every frame (visible as playback stutter).
   */
  prefetchClip(asset: MediaAsset, targetTime: number, reversed: boolean): void {
    const state = this.getOrInitState(asset);
    if (!state || state.status !== 'ready') return;
    if (state.streamIterator) return;
    if (reversed) return;
    const cur = state.current;
    const covered =
      (cur && targetTime >= cur.timestamp - 0.25 && targetTime <= cur.endTimestamp + 0.25) ||
      (state.queue.length > 0 &&
        targetTime >= state.queue[0].timestamp - 0.25 &&
        targetTime <= (state.queue.at(-1)?.endTimestamp ?? 0) + 0.25);
    if (covered) return;
    if (!state.scrubInFlight) void this.pumpScrub(state, targetTime);
  }

  pauseAll(): void {
    for (const state of this.states.values()) {
      if (state.streamIterator) this.stopStream(state);
    }
  }

  /** Returns a live WebCodecs VideoFrame near `targetTime` if ready, else null (caller falls back to HTMLVideoElement). */
  getFrame(asset: MediaAsset, targetTime: number, playing: boolean): DecodedVideoFrameEntry | null {
    const state = this.getOrInitState(asset);
    if (!state || state.status !== 'ready') return null;

    if (playing && state.queue.length > 0) {
      // Advance queue up to the newest frame with timestamp <= targetTime (+small presentation slack)
      while (state.queue.length > 0 && state.queue[0].timestamp <= targetTime + 0.012) {
        const next = state.queue.shift()!;
        closeEntry(state.current);
        state.current = next;
      }
      // If queue only starts slightly ahead on initial startup, display earliest decoded frame rather than dropping
      if (!state.current && state.queue.length > 0 && Math.abs(state.queue[0].timestamp - targetTime) <= 0.25) {
        state.current = state.queue.shift()!;
      }
    }

    if (state.current) {
      const tolerance = playing ? 0.35 : 0.08;
      if (
        targetTime >= state.current.timestamp - tolerance &&
        targetTime <= state.current.endTimestamp + tolerance
      ) {
        return state.current;
      }
      // Hold the last decoded frame instead of returning null mid-playback: falling back to a
      // paused HTMLVideoElement (or a scrub thumbnail) there reads as a hard stutter at cuts.
      if (playing) return state.current;
    }
    return null;
  }
}
