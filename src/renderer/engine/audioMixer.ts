import { Project } from '../../shared/types';
import { clipEnd, clipFadeGainAt, dbToLinear } from '../../shared/project';
import { clipSourceTimeAt, clipSpeedAt } from '../../shared/speedRamp';
import { duckGainAt, trackAudioActivity, WaveformEnvelopeInput } from '../../shared/audioLevels';
import { resolveMediaUrl } from './mediaUrl';

interface AudioNodeChain {
  el: HTMLAudioElement;
  gain?: GainNode;
  highpass?: BiquadFilterNode;
  presence?: BiquadFilterNode;
  compressor?: DynamicsCompressorNode;
}

export class AudioMixer {
  private chains = new Map<string, AudioNodeChain>();
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private leftAnalyser: AnalyserNode | null = null;
  private rightAnalyser: AnalyserNode | null = null;
  private meterBuf = new Float32Array(256);
  private lastScrubMs = 0;
  private scrubStopTimer: number | null = null;
  private activityCache: {
    project: Project;
    waveforms: Record<string, WaveformEnvelopeInput>;
    byTrack: Map<string, ReturnType<typeof trackAudioActivity>>;
  } | null = null;

  private getTrackActivity(
    trackId: string,
    project: Project,
    waveforms: Record<string, WaveformEnvelopeInput>
  ): ReturnType<typeof trackAudioActivity> {
    if (
      !this.activityCache ||
      this.activityCache.project !== project ||
      this.activityCache.waveforms !== waveforms
    ) {
      this.activityCache = { project, waveforms, byTrack: new Map() };
    }
    let spans = this.activityCache.byTrack.get(trackId);
    if (!spans) {
      spans = trackAudioActivity(trackId, project, waveforms);
      this.activityCache.byTrack.set(trackId, spans);
    }
    return spans;
  }

  private ensureContext(): void {
    if (this.ctx || typeof AudioContext === 'undefined') return;
    const ctx = new AudioContext();
    const master = ctx.createGain();
    const splitter = ctx.createChannelSplitter(2);
    const la = ctx.createAnalyser();
    const ra = ctx.createAnalyser();
    la.fftSize = 256;
    ra.fftSize = 256;
    master.connect(splitter);
    splitter.connect(la, 0);
    splitter.connect(ra, 1);
    master.connect(ctx.destination);
    this.ctx = ctx;
    this.masterGain = master;
    this.leftAnalyser = la;
    this.rightAnalyser = ra;
  }

  private getChain(pathStr: string, slotKey = pathStr): AudioNodeChain {
    let chain = this.chains.get(slotKey);
    if (!chain) {
      const el = document.createElement('audio');
      el.crossOrigin = 'anonymous';
      el.src = resolveMediaUrl(pathStr);
      el.preload = 'auto';
      el.addEventListener('loadedmetadata', () => {
        const pending = Number(el.dataset.pendingSeek);
        if (Number.isFinite(pending) && pending >= 0) {
          el.currentTime = pending;
          delete el.dataset.pendingSeek;
        }
      });
      chain = { el };
      if (this.ctx && this.masterGain) {
        try {
          const src = this.ctx.createMediaElementSource(el);
          const highpass = this.ctx.createBiquadFilter();
          highpass.type = 'highpass';
          highpass.frequency.value = 10;
          const presence = this.ctx.createBiquadFilter();
          presence.type = 'peaking';
          presence.frequency.value = 3200;
          presence.Q.value = 1.2;
          presence.gain.value = 0;
          const compressor = this.ctx.createDynamicsCompressor();
          compressor.threshold.value = 0;
          compressor.ratio.value = 1;
          const gain = this.ctx.createGain();
          src.connect(highpass);
          highpass.connect(presence);
          presence.connect(compressor);
          compressor.connect(gain);
          gain.connect(this.masterGain);
          chain.highpass = highpass;
          chain.presence = presence;
          chain.compressor = compressor;
          chain.gain = gain;
        } catch {
          // fallback to HTMLAudioElement volume
        }
      }
      this.chains.set(slotKey, chain);
    }
    return chain;
  }

  private readRms(analyser: AnalyserNode | null): number {
    if (!analyser) return 0;
    analyser.getFloatTimeDomainData(this.meterBuf);
    let sum = 0;
    for (let i = 0; i < this.meterBuf.length; i++) {
      const v = this.meterBuf[i];
      sum += v * v;
    }
    return Math.min(1, Math.sqrt(sum / this.meterBuf.length) * 3.2);
  }

  sync(
    project: Project,
    playhead: number,
    playing: boolean,
    waveforms: Record<string, WaveformEnvelopeInput> = {}
  ): { left: number; right: number } {
    if (playing) {
      this.ensureContext();
      if (this.ctx?.state === 'suspended') void this.ctx.resume().catch(() => {});
    }
    const anySolo = project.audioTracks.some((t) => t.solo);
    const activeSlotKeys = new Set<string>();
    const pathOccurrence = new Map<string, number>();
    const upcoming: Array<{ mediaPath: string; preSrc: number }> = [];
    let maxLevel = 0;

    for (const track of project.audioTracks) {
      if (track.muted || (anySolo && !track.solo)) continue;
      let duckMult = 1;
      if (track.duckUnder) {
        const underTrack = project.audioTracks.find((t) => t.id === track.duckUnder);
        const underAudible = underTrack && !underTrack.muted && (!anySolo || underTrack.solo);
        if (underAudible) {
          const spans = this.getTrackActivity(track.duckUnder, project, waveforms);
          if (spans.length) {
            duckMult = duckGainAt(playhead, spans, dbToLinear(track.duckDB ?? -10));
          }
        }
      }
      for (const clip of project.clips) {
        if (clip.trackID !== track.id || clip.kind !== 'audio' || !clip.assetID) continue;
        const asset = project.assets.find((a) => a.id === clip.assetID);
        if (!asset) continue;
        const mediaPath = asset.playablePath ?? asset.path;
        if (playhead < clip.start || playhead > clipEnd(clip)) {
          if (playing && !clip.reversed && clip.start > playhead && clip.start - playhead <= 1.2) {
            const preSrc = Math.max(0, Math.min(Math.max(0, asset.duration - 0.02), clip.sourceStart ?? 0));
            upcoming.push({ mediaPath, preSrc });
          }
          continue;
        }
        const occ = pathOccurrence.get(mediaPath) ?? 0;
        pathOccurrence.set(mediaPath, occ + 1);
        const slotKey = `${mediaPath}#${occ}`;
        activeSlotKeys.add(slotKey);
        const chain = this.getChain(mediaPath, slotKey);
        const el = chain.el;
        const enhance = clip.audioEnhance ?? 'off';
        if (chain.highpass && chain.presence && chain.compressor) {
          chain.highpass.frequency.value = enhance === 'off' ? 10 : enhance === 'denoise' ? 85 : 95;
          chain.presence.gain.value = enhance === 'studio' ? 3.2 : 0;
          chain.compressor.threshold.value = enhance === 'studio' ? -20 : 0;
          chain.compressor.ratio.value = enhance === 'studio' ? 3 : 1;
        }
        const gain = dbToLinear((clip.gainDB ?? 0) + (track.gainDB ?? 0)) * clipFadeGainAt(clip, playhead) * duckMult;
        if (chain.gain) {
          chain.gain.gain.value = Math.max(0, gain);
          el.volume = 1;
        } else {
          el.volume = Math.min(1, Math.max(0, gain));
        }
        maxLevel = Math.max(maxLevel, Math.min(1, gain));
        const targetSrc = Math.max(
          0,
          Math.min(
            asset.duration - 0.02,
            clip.reversed ? asset.duration - clipSourceTimeAt(clip, playhead) : clipSourceTimeAt(clip, playhead)
          )
        );
        if (playing && !clip.reversed) {
          const baseSpeed = Math.min(4, Math.max(0.25, clipSpeedAt(clip, playhead - clip.start) || 1));
          const drift = targetSrc - el.currentTime;
          if (el.readyState < 1) {
            el.dataset.pendingSeek = String(targetSrc);
          } else if (Math.abs(drift) > 0.5 && !el.seeking) {
            el.currentTime = targetSrc;
            el.playbackRate = baseSpeed;
          } else if (!el.paused && Math.abs(drift) > 0.08) {
            el.playbackRate = Math.min(4, Math.max(0.25, baseSpeed * (1 + Math.max(-0.06, Math.min(0.06, drift * 0.2)))));
          } else {
            el.playbackRate = baseSpeed;
          }
          if (el.paused && el.readyState >= 2) void el.play().catch(() => {});
        } else {
          if (!el.paused) el.pause();
        }
      }
    }

    for (const [p, chain] of this.chains.entries()) {
      if (!activeSlotKeys.has(p) && !chain.el.paused) chain.el.pause();
    }

    if (playing && upcoming.length > 0) {
      for (const { mediaPath, preSrc } of upcoming) {
        const slotKey = `${mediaPath}#0`;
        if (activeSlotKeys.has(slotKey)) continue;
        const chain = this.getChain(mediaPath, slotKey);
        const el = chain.el;
        if (!el.paused) el.pause();
        if (el.readyState < 1) {
          el.dataset.pendingSeek = String(preSrc);
        } else if (!el.seeking && Math.abs(el.currentTime - preSrc) > 0.15) {
          el.currentTime = preSrc;
        }
      }
    }

    if (!playing) return { left: 0, right: 0 };
    const rmsL = this.readRms(this.leftAnalyser);
    const rmsR = this.readRms(this.rightAnalyser);
    if (rmsL > 0.001 || rmsR > 0.001) return { left: rmsL, right: rmsR };
    return { left: maxLevel, right: maxLevel * 0.96 };
  }

  pauseAll(): void {
    if (this.scrubStopTimer) {
      window.clearTimeout(this.scrubStopTimer);
      this.scrubStopTimer = null;
    }
    for (const chain of this.chains.values()) {
      if (!chain.el.paused) chain.el.pause();
    }
  }

  scrubAt(project: Project, time: number): void {
    const now = performance.now();
    if (now - this.lastScrubMs < 55) return;
    this.lastScrubMs = now;
    this.ensureContext();
    if (this.ctx?.state === 'suspended') void this.ctx.resume().catch(() => {});

    const anySolo = project.audioTracks.some((t) => t.solo);
    const playingChains: HTMLAudioElement[] = [];

    for (const track of project.audioTracks) {
      if (track.muted || (anySolo && !track.solo)) continue;
      for (const clip of project.clips) {
        if (clip.trackID !== track.id || clip.kind !== 'audio' || !clip.assetID) continue;
        if (time < clip.start || time > clipEnd(clip)) continue;
        const asset = project.assets.find((a) => a.id === clip.assetID);
        if (!asset) continue;
        const chain = this.getChain(asset.playablePath ?? asset.path);
        const gain = dbToLinear((clip.gainDB ?? 0) + (track.gainDB ?? 0)) * clipFadeGainAt(clip, time);
        if (chain.gain) {
          chain.gain.gain.value = Math.max(0, gain);
          chain.el.volume = 1;
        } else {
          chain.el.volume = Math.min(1, Math.max(0, gain));
        }
        const targetSrc = Math.max(
          0,
          Math.min(
            Math.max(0, asset.duration - 0.05),
            clip.reversed ? asset.duration - clipSourceTimeAt(clip, time) : clipSourceTimeAt(clip, time)
          )
        );
        chain.el.playbackRate = 1;
        if (Math.abs(chain.el.currentTime - targetSrc) > 0.04) {
          chain.el.currentTime = targetSrc;
        }
        if (chain.el.readyState >= 2) {
          void chain.el.play().catch(() => {});
          playingChains.push(chain.el);
        }
      }
    }

    if (this.scrubStopTimer) window.clearTimeout(this.scrubStopTimer);
    this.scrubStopTimer = window.setTimeout(() => {
      this.scrubStopTimer = null;
      for (const el of playingChains) {
        if (!el.paused) el.pause();
      }
    }, 70);
  }
}
