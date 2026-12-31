import { ALL_FORMATS, Input, InputVideoTrack, UrlSource, VideoSample, VideoSampleSink } from 'mediabunny';
import type { MediaAsset } from '../../shared/types';
import { playbackSourcePath } from '../../shared/mediaSource';
import { resolveMediaUrl } from './mediaUrl';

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
  scrubSink?: VideoSampleSink;
  lastUsedMs: number;
  // Single-frame scrub cache (used when paused / scrubbing / fallback)
  scrubCurrent: DecodedVideoFrameEntry | null;
  scrubInFlight: boolean;
  pendingScrubTime: number | null;
}

interface PlaybackStreamSlot {
  slotKey: string;
  srcPath: string;
  sink?: VideoSampleSink;
  lastUsedMs: number;
  // Ordered lookahead ring buffer for smooth forward playback
  queue: DecodedVideoFrameEntry[];
  // Most recent frame emitted by this playback slot
  current: DecodedVideoFrameEntry | null;
  // Active sequential playback iterator control
  streamGen: number;
  streamIterator?: AsyncGenerator<VideoSample, void, unknown>;
  streamStartAt?: number;
  streamNextAnchor?: number;
  pendingStartAt: number | null;
}

const MAX_DECODER_CACHE = 8;
const MAX_PLAYBACK_SLOTS = 10;
const LOOKAHEAD_FRAMES = 20;
const FORWARD_SEEK_GAP_S = 0.65;
const BACKWARD_SEEK_GAP_S = 0.12;

export function isWebCodecsAvailable(): boolean {
  return (
    typeof VideoDecoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined' &&
    typeof fetch !== 'undefined'
  );
}

function cloneEntry(entry: DecodedVideoFrameEntry): DecodedVideoFrameEntry | null {
  try {
    return {
      ...entry,
      frame: entry.frame.clone(),
    };
  } catch {
    return null;
  }
}

function closeEntry(entry: DecodedVideoFrameEntry | null): void {
  if (!entry) return;
  try {
    entry.frame.close();
  } catch {
    // Frame may already be closed
  }
}

function clearQueue(state: { queue: DecodedVideoFrameEntry[] }): void {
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
  private slots = new Map<string, PlaybackStreamSlot>();
  private onReady?: () => void;

  setOnReady(cb?: () => void): void {
    this.onReady = cb;
  }

  isAssetReady(asset: MediaAsset): boolean {
    if (asset.kind !== 'video') return false;
    const srcPath = playbackSourcePath(asset);
    return this.states.get(srcPath)?.status === 'ready';
  }

  isAssetUnsupported(asset: MediaAsset): boolean {
    if (!isWebCodecsAvailable()) return true;
    if (asset.kind !== 'video') return false;
    const srcPath = playbackSourcePath(asset);
    return this.states.get(srcPath)?.status === 'unsupported';
  }

  private mediaUrl(filePath: string): string {
    return resolveMediaUrl(filePath);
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

  private evictSlotsIfNeeded(): void {
    if (this.slots.size <= MAX_PLAYBACK_SLOTS) return;
    const sorted = [...this.slots.values()].sort((a, b) => a.lastUsedMs - b.lastUsedMs);
    while (this.slots.size > MAX_PLAYBACK_SLOTS && sorted.length > 0) {
      const victim = sorted.shift()!;
      this.disposeSlot(victim);
      this.slots.delete(victim.slotKey);
    }
  }

  private disposeState(state: VideoAssetDecoderState): void {
    for (const [key, slot] of [...this.slots.entries()]) {
      if (slot.srcPath === state.srcPath) {
        this.disposeSlot(slot);
        this.slots.delete(key);
      }
    }
    closeEntry(state.scrubCurrent);
    state.scrubCurrent = null;
    try {
      state.input?.dispose();
    } catch {
      // ignore dispose errors
    }
  }

  private disposeSlot(slot: PlaybackStreamSlot): void {
    this.stopSlotStream(slot);
    closeEntry(slot.current);
    slot.current = null;
  }

  private stopSlotStream(slot: PlaybackStreamSlot): void {
    slot.streamGen += 1;
    const iter = slot.streamIterator;
    slot.streamIterator = undefined;
    slot.streamStartAt = undefined;
    slot.streamNextAnchor = undefined;
    if (iter) void iter.return().catch(() => {});
    clearQueue(slot);
  }

  dispose(): void {
    for (const slot of this.slots.values()) this.disposeSlot(slot);
    this.slots.clear();
    for (const state of this.states.values()) {
      this.disposeState(state);
    }
    this.states.clear();
  }

  private getOrInitState(asset: MediaAsset): VideoAssetDecoderState | null {
    if (!isWebCodecsAvailable() || asset.kind !== 'video') return null;
    const srcPath = playbackSourcePath(asset);
    // WebM VP9 alpha transparency requires HTMLVideoElement fallback; WebCodecs strips alpha side-data.
    if (asset.hasAlpha || srcPath.toLowerCase().endsWith('.webm')) return null;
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
      scrubCurrent: null,
      scrubInFlight: false,
      pendingScrubTime: null,
    };
    this.states.set(srcPath, state);
    this.evictIfNeeded();
    void this.initDecoder(state);
    return state;
  }

  private getOrCreateSlot(slotKey: string, state: VideoAssetDecoderState): PlaybackStreamSlot {
    let slot = this.slots.get(slotKey);
    if (!slot || slot.srcPath !== state.srcPath) {
      if (slot) this.disposeSlot(slot);
      slot = {
        slotKey,
        srcPath: state.srcPath,
        lastUsedMs: performance.now(),
        queue: [],
        current: null,
        streamGen: 0,
        pendingStartAt: null,
      };
      this.slots.set(slotKey, slot);
      this.evictSlotsIfNeeded();
    }
    slot.lastUsedMs = performance.now();
    return slot;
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
      state.scrubSink = new VideoSampleSink(track, { optimizeForLatency: true });
      state.status = 'ready';
      if (state.pendingScrubTime !== null) {
        const t = state.pendingScrubTime;
        state.pendingScrubTime = null;
        void this.pumpScrub(state, t);
      }
      for (const slot of this.slots.values()) {
        if (slot.srcPath === state.srcPath && slot.pendingStartAt !== null) {
          const startAt = slot.pendingStartAt;
          slot.pendingStartAt = null;
          this.ensurePlaybackStream(state, slot, startAt);
        }
      }
      this.onReady?.();
    } catch {
      state.status = 'unsupported';
    }
  }

  private ensurePlaybackStream(state: VideoAssetDecoderState, slot: PlaybackStreamSlot, targetTime: number): void {
    if (state.status !== 'ready' || !state.track) {
      slot.pendingStartAt = targetTime;
      return;
    }
    slot.pendingStartAt = null;
    if (!slot.sink) {
      slot.sink = new VideoSampleSink(state.track, { optimizeForLatency: true });
    }
    // Check if current active iterator covers near-future playback cleanly without restarting.
    const queueHead = slot.queue[0];
    const earliestCovered = queueHead?.timestamp ?? slot.current?.timestamp ?? slot.streamStartAt;
    const latestQueuedEnd = slot.queue.at(-1)?.endTimestamp ?? slot.current?.endTimestamp ?? -1;
    const needsRestart =
      !slot.streamIterator ||
      (earliestCovered !== undefined && targetTime < earliestCovered - BACKWARD_SEEK_GAP_S) ||
      (latestQueuedEnd >= 0 && targetTime > latestQueuedEnd + FORWARD_SEEK_GAP_S);

    if (!needsRestart) return;

    this.stopSlotStream(slot);
    const gen = slot.streamGen;
    const startAt = Math.max(0, targetTime);
    slot.streamStartAt = startAt;
    slot.streamNextAnchor = startAt;
    const iter = slot.sink.samples(startAt);
    slot.streamIterator = iter;

    const pump = async () => {
      try {
        while (slot.streamGen === gen) {
          if (slot.queue.length >= LOOKAHEAD_FRAMES) {
            await new Promise((r) => setTimeout(r, 8));
            continue;
          }
          const next = await iter.next();
          if (slot.streamGen !== gen || next.done) break;
          const entry = sampleToEntry(next.value);
          if (slot.streamGen !== gen) {
            closeEntry(entry);
            break;
          }
          slot.queue.push(entry);
          slot.streamNextAnchor = entry.endTimestamp;
          if (!slot.current && slot.queue.length === 1) {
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
    if (state.status !== 'ready' || !state.scrubSink) {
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
        const sample = await state.scrubSink.getSample(Math.max(0, requested));
        if (sample) {
          const nextEntry = sampleToEntry(sample);
          if (state.scrubCurrent !== nextEntry) {
            closeEntry(state.scrubCurrent);
            state.scrubCurrent = nextEntry;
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

  syncClip(
    asset: MediaAsset,
    targetTime: number,
    playing: boolean,
    reversed: boolean,
    slotKey: string = playbackSourcePath(asset)
  ): void {
    const state = this.getOrInitState(asset);
    if (!state) return;
    if (playing && !reversed) {
      const slot = this.getOrCreateSlot(slotKey, state);
      this.ensurePlaybackStream(state, slot, targetTime);
    } else {
      const slot = this.slots.get(slotKey);
      if (slot?.streamIterator) this.stopSlotStream(slot);
      const cur = state.scrubCurrent;
      const curMatches = cur && targetTime >= cur.timestamp - 0.02 && targetTime <= cur.endTimestamp + 0.02;
      if (!curMatches) {
        void this.pumpScrub(state, targetTime);
      }
    }
  }

  /**
   * Pre-warms a dedicated per-clip playback stream ahead of an edit cut so frames starting
   * at `targetTime` are already decoded past any preceding keyframe before the cut arrives.
   */
  prefetchClip(
    asset: MediaAsset,
    targetTime: number,
    reversed: boolean,
    slotKey: string = playbackSourcePath(asset)
  ): void {
    if (reversed) return;
    const state = this.getOrInitState(asset);
    if (!state) return;
    const slot = this.getOrCreateSlot(slotKey, state);
    this.ensurePlaybackStream(state, slot, targetTime);
  }

  pruneSlots(activeSlotKeys: Set<string>): void {
    for (const [key, slot] of [...this.slots.entries()]) {
      if (!activeSlotKeys.has(key)) {
        this.disposeSlot(slot);
        this.slots.delete(key);
      }
    }
  }

  pauseAll(): void {
    for (const slot of this.slots.values()) {
      if (slot.current) {
        const state = this.states.get(slot.srcPath);
        if (state && !state.scrubCurrent) {
          state.scrubCurrent = cloneEntry(slot.current);
        }
      }
      if (slot.streamIterator || slot.queue.length > 0 || slot.pendingStartAt !== null) {
        slot.pendingStartAt = null;
        this.stopSlotStream(slot);
      }
    }
  }

  /** Returns a live WebCodecs VideoFrame near `targetTime` if ready, else null (caller falls back to HTMLVideoElement). */
  getFrame(
    asset: MediaAsset,
    targetTime: number,
    playing: boolean,
    slotKey: string = playbackSourcePath(asset)
  ): DecodedVideoFrameEntry | null {
    const state = this.getOrInitState(asset);
    if (!state || state.status !== 'ready') return null;

    if (playing) {
      const slot = this.slots.get(slotKey);
      if (slot) {
        slot.lastUsedMs = performance.now();
        if (slot.queue.length > 0) {
          // Advance queue up to the newest frame with timestamp <= targetTime (+small presentation slack)
          while (slot.queue.length > 0 && slot.queue[0].timestamp <= targetTime + 0.012) {
            const next = slot.queue.shift()!;
            closeEntry(slot.current);
            slot.current = next;
          }
          // If queue only starts slightly ahead on initial startup, display earliest decoded frame rather than dropping
          if (!slot.current && slot.queue.length > 0 && Math.abs(slot.queue[0].timestamp - targetTime) <= 0.35) {
            slot.current = slot.queue.shift()!;
          }
        }
        if (slot.current) {
          return slot.current;
        }
      }
    }

    if (state.scrubCurrent) {
      const tolerance = playing ? 0.25 : 0.08;
      if (
        targetTime >= state.scrubCurrent.timestamp - tolerance &&
        targetTime <= state.scrubCurrent.endTimestamp + tolerance
      ) {
        return state.scrubCurrent;
      }
    }
    return null;
  }
}
