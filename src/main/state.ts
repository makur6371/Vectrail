import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import {
  ActionHistoryEntry,
  ActionRole,
  AgentCursorState,
  ClipAnalysis,
  EditorUiCommand,
  EditorUiState,
  ExportJobInfo,
  MediaAsset,
  MusicAnalysis,
  Project,
  ReplayCaptureStatus,
  ScrubStripInfo,
  Transcript,
} from '../shared/types';
import { cloneProject, createEmptyProject, sanitizeProject } from '../shared/project';
import {
  collectMediaFiles,
  ensurePlayableProxy,
  extractThumbnailStrip,
  extractWaveform,
  probeHasAlpha,
  getCacheDir,
  probeMediaAsset,
  WaveformData,
} from './engine/ffmpeg';
import { addRecentProject, getAutoSaveEnabled } from './settings';
import {
  analyzeMusicAsset,
  analyzeVisualAsset,
  computeClipSceneTags,
  getCachedTranscript,
  transcribeMediaAsset,
} from './engine/analyzer';
import { ExportManager } from './engine/exporter';
import { ScrubCacheManager } from './engine/scrubCache';

export interface EditorSnapshot {
  project: Project;
  filePath?: string;
  title: string;
  isDirty: boolean;
  playhead: number;
  playing: boolean;
  canUndo: boolean;
  canRedo: boolean;
  agentCursor?: AgentCursorState;
  actionHistory: ActionHistoryEntry[];
  replayCapture: ReplayCaptureStatus;
  uiState: EditorUiState;
  waveforms: Record<string, WaveformData>;
  thumbs: Record<string, string[]>;
  scrubStrips: Record<string, ScrubStripInfo>;
  transcripts: Record<string, Transcript>;
  sceneTags: Record<string, string[]>;
  exports: ExportJobInfo[];
}

export function createDefaultUiState(): EditorUiState {
  return {
    selectedIds: [],
    activeModal: null,
    magicOpen: false,
    magicTab: 'agent',
    commandPaletteOpen: false,
    inspectorTab: 'clip',
    tool: 'select',
    snapping: true,
    sticky: false,
    showStrip: true,
    skim: false,
    audioScrub: true,
    zoomPx: 48,
  };
}

const actionMetaStorage = new AsyncLocalStorage<Partial<ActionHistoryEntry>>();

export function runWithActionMeta<T>(meta: Partial<ActionHistoryEntry>, fn: () => T): T {
  return actionMetaStorage.run(meta, fn);
}

function inferActionMeta(
  before: Project,
  after: Project,
  explicit?: Partial<ActionHistoryEntry>
): { actor: string; role: ActionRole; label: string; detail?: string } {
  if (explicit?.label) {
    return {
      actor: explicit.actor || 'User',
      role: explicit.role || 'User',
      label: explicit.label,
      detail: explicit.detail,
    };
  }
  const actor = explicit?.actor || 'User';
  let role: ActionRole = explicit?.role || 'User';
  let label = 'Timeline edit';
  const detail: string | undefined = explicit?.detail;

  if (after.clips.length > before.clips.length) {
    const added = after.clips.find((c) => !before.clips.some((b) => b.id === c.id));
    if (added?.kind === 'text') {
      role = explicit?.role ?? 'Titles';
      label = added.text?.string ? `Title "${added.text.string.slice(0, 14)}"` : 'Added title';
    } else if (added?.kind === 'audio') {
      role = explicit?.role ?? 'Sound';
      label = 'Placed audio clip';
    } else {
      role = explicit?.role ?? 'Cutter';
      label = `Placed ${after.clips.length - before.clips.length} clip(s)`;
    }
  } else if (after.clips.length < before.clips.length) {
    role = explicit?.role ?? 'Cutter';
    label = `Removed ${before.clips.length - after.clips.length} clip(s)`;
  } else {
    for (const c of after.clips) {
      const prev = before.clips.find((b) => b.id === c.id);
      if (!prev) continue;
      if (JSON.stringify(prev.grade ?? null) !== JSON.stringify(c.grade ?? null)) {
        role = explicit?.role ?? 'Color';
        label = c.grade?.look ? `Look: ${c.grade.look}` : 'Color grade';
        break;
      }
      if (JSON.stringify(prev.transform ?? null) !== JSON.stringify(c.transform ?? null)) {
        role = explicit?.role ?? 'Motion';
        const sc = c.transform?.scale ?? 1;
        label = Math.abs(sc - 1) > 0.01 ? `Scale ${sc.toFixed(2)}x` : 'Transform / Pan';
        break;
      }
      if (JSON.stringify(prev.transitionIn ?? null) !== JSON.stringify(c.transitionIn ?? null)) {
        role = explicit?.role ?? 'Cutter';
        label = c.transitionIn ? `Transition ${c.transitionIn.kind}` : 'Removed transition';
        break;
      }
      if (Math.abs(prev.start - c.start) > 1e-3 || Math.abs(prev.duration - c.duration) > 1e-3) {
        role = explicit?.role ?? 'Cutter';
        label = 'Trim / Move clip';
        break;
      }
    }
    if (JSON.stringify(before.captions ?? null) !== JSON.stringify(after.captions ?? null)) {
      role = explicit?.role ?? 'Titles';
      label = 'Updated captions';
    }
  }
  return { actor, role, label, detail };
}

export class ProjectStore {
  project: Project;
  filePath?: string;
  isDirty = false;
  playhead = 0;
  playing = false;
  agentCursor?: AgentCursorState;
  waveforms: Record<string, WaveformData> = {};
  thumbs: Record<string, string[]> = {};
  scrubStrips: Record<string, ScrubStripInfo> = {};
  clipAnalyses: Record<string, ClipAnalysis> = {};
  musicAnalyses: Record<string, MusicAnalysis> = {};
  transcripts: Record<string, Transcript> = {};
  sceneTags: Record<string, string[]> = {};
  undoStack: Project[] = [];
  redoStack: Project[] = [];
  undoEntries: ActionHistoryEntry[] = [];
  redoEntries: ActionHistoryEntry[] = [];
  replayCapture: ReplayCaptureStatus = { active: false, frames: 0 };
  uiState: EditorUiState = createDefaultUiState();
  private actionSeq = 0;
  readonly exports: ExportManager;
  readonly scrubCache: ScrubCacheManager;
  private listeners = new Set<(snap: EditorSnapshot) => void>();
  private uiCommandListeners = new Set<(cmd: EditorUiCommand) => void>();
  private agentClearTimer?: NodeJS.Timeout;
  private autoSaveTimer?: NodeJS.Timeout;
  private pendingWarmups = new Set<Promise<void>>();

  constructor() {
    this.project = createEmptyProject();
    this.exports = new ExportManager(() => this.emit());
    this.scrubCache = new ScrubCacheManager((assetId, strip) => {
      this.scrubStrips[assetId] = strip;
      this.emit();
    });
  }

  get title(): string {
    if (this.filePath) return path.basename(this.filePath, path.extname(this.filePath));
    return 'Untitled';
  }

  onChange(fn: (snap: EditorSnapshot) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  snapshot(): EditorSnapshot {
    return {
      project: this.project,
      filePath: this.filePath,
      title: this.title,
      isDirty: this.isDirty,
      playhead: this.playhead,
      playing: this.playing,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      agentCursor: this.agentCursor,
      actionHistory: this.undoEntries.map((e, i) => ({ ...e, index: i })),
      replayCapture: { ...this.replayCapture },
      uiState: { ...this.uiState, selectedIds: [...this.uiState.selectedIds] },
      waveforms: this.waveforms,
      thumbs: this.thumbs,
      scrubStrips: this.scrubStrips,
      transcripts: this.transcripts,
      sceneTags: this.sceneTags,
      exports: this.exports.list(),
    };
  }

  onUiCommand(fn: (cmd: EditorUiCommand) => void): () => void {
    this.uiCommandListeners.add(fn);
    return () => this.uiCommandListeners.delete(fn);
  }

  updateUiState(patch: Partial<EditorUiState>): EditorUiState {
    this.uiState = {
      ...this.uiState,
      ...patch,
      selectedIds: patch.selectedIds ? [...patch.selectedIds] : [...this.uiState.selectedIds],
    };
    return this.uiState;
  }

  dispatchUiCommand(cmd: EditorUiCommand): EditorUiState {
    switch (cmd.type) {
      case 'select_clips':
        this.updateUiState({ selectedIds: cmd.clipIds });
        break;
      case 'set_inspector_tab':
        this.updateUiState({ inspectorTab: cmd.tab });
        break;
      case 'open_modal':
        this.updateUiState({ activeModal: cmd.modal });
        break;
      case 'toggle_magic':
        this.updateUiState({
          magicOpen: cmd.open ?? !this.uiState.magicOpen,
          ...(cmd.tab ? { magicTab: cmd.tab } : {}),
        });
        break;
      case 'toggle_command_palette':
        this.updateUiState({
          commandPaletteOpen: cmd.open ?? !this.uiState.commandPaletteOpen,
        });
        break;
      case 'set_tool':
        this.updateUiState({ tool: cmd.tool });
        break;
      case 'set_timeline_flags':
        this.updateUiState({
          ...(cmd.snapping !== undefined ? { snapping: cmd.snapping } : {}),
          ...(cmd.sticky !== undefined ? { sticky: cmd.sticky } : {}),
          ...(cmd.showStrip !== undefined ? { showStrip: cmd.showStrip } : {}),
          ...(cmd.skim !== undefined ? { skim: cmd.skim } : {}),
          ...(cmd.audioScrub !== undefined ? { audioScrub: cmd.audioScrub } : {}),
          ...(cmd.zoomPx !== undefined ? { zoomPx: Math.min(240, Math.max(12, cmd.zoomPx)) } : {}),
        });
        break;
      case 'focus_time':
        this.setPlayhead(cmd.time);
        break;
      case 'zoom_to_fit':
        break;
    }
    for (const fn of this.uiCommandListeners) fn(cmd);
    return this.uiState;
  }

  emit(): void {
    const snap = this.snapshot();
    for (const fn of this.listeners) fn(snap);
  }

  setReplayCapture(next: ReplayCaptureStatus): void {
    this.replayCapture = { ...next };
    this.emit();
  }

  private pushHistoryStep(before: Project, explicitMeta?: Partial<ActionHistoryEntry>): void {
    const ambient = actionMetaStorage.getStore();
    const merged: Partial<ActionHistoryEntry> = { ...ambient, ...explicitMeta };
    const inferred = inferActionMeta(before, this.project, merged);
    const entry: ActionHistoryEntry = {
      id: `act-${++this.actionSeq}-${Date.now()}`,
      index: this.undoEntries.length,
      timestamp: Date.now(),
      actor: inferred.actor,
      role: inferred.role,
      label: inferred.label,
      detail: inferred.detail,
      toolName: merged.toolName,
      time: merged.time,
      trackID: merged.trackID,
      clipID: merged.clipID,
      assetID: merged.assetID,
    };
    this.undoStack.push(before);
    this.undoEntries.push(entry);
    if (this.undoStack.length > 100) {
      this.undoStack.shift();
      this.undoEntries.shift();
    }
    this.redoStack = [];
    this.redoEntries = [];
  }

  mutate(mutator: (draft: Project) => void, recordHistory = true, meta?: Partial<ActionHistoryEntry>): void {
    const before = recordHistory ? cloneProject(this.project) : undefined;
    mutator(this.project);
    sanitizeProject(this.project);
    if (before) this.pushHistoryStep(before, meta);
    this.isDirty = true;
    this.scheduleAutoSave();
    this.emit();
  }

  replaceProject(nextProject: Project, recordHistory = true, meta?: Partial<ActionHistoryEntry>): void {
    const before = recordHistory ? cloneProject(this.project) : undefined;
    this.project = cloneProject(nextProject);
    sanitizeProject(this.project);
    if (before) this.pushHistoryStep(before, meta);
    this.isDirty = true;
    this.scheduleAutoSave();
    this.emit();
  }

  private scheduleAutoSave(): void {
    if (this.autoSaveTimer) clearTimeout(this.autoSaveTimer);
    if (!this.filePath || !getAutoSaveEnabled()) return;
    this.autoSaveTimer = setTimeout(() => {
      this.autoSaveTimer = undefined;
      if (this.filePath && this.isDirty && getAutoSaveEnabled()) {
        try {
          this.saveToFile();
        } catch {
          // ignore background autosave failure
        }
      }
    }, 2500);
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    const entry = this.undoEntries.pop();
    this.redoStack.push(cloneProject(this.project));
    if (entry) this.redoEntries.push(entry);
    this.project = prev;
    this.isDirty = true;
    this.emit();
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    const entry = this.redoEntries.pop();
    this.undoStack.push(cloneProject(this.project));
    if (entry) this.undoEntries.push(entry);
    this.project = next;
    this.isDirty = true;
    this.emit();
    return true;
  }

  /**
   * Batch undo: restores project cleanly to just before step `targetIndex`
   * while pushing all rolled-back snapshots onto the redo stack.
   */
  undoTo(targetIndex: number): boolean {
    if (targetIndex < 0 || targetIndex >= this.undoStack.length) return false;
    while (this.undoStack.length > targetIndex) {
      const prev = this.undoStack.pop();
      const entry = this.undoEntries.pop();
      if (!prev) break;
      this.redoStack.push(cloneProject(this.project));
      if (entry) this.redoEntries.push(entry);
      this.project = prev;
    }
    this.isDirty = true;
    this.scheduleAutoSave();
    this.emit();
    return true;
  }

  getReplayPair(fromIndex = 0, toIndex?: number): {
    before: Project;
    after: Project;
    entries: ActionHistoryEntry[];
  } | null {
    if (!this.undoStack.length) return null;
    const start = Math.max(0, Math.min(this.undoStack.length - 1, Math.floor(fromIndex)));
    const end =
      toIndex === undefined
        ? this.undoStack.length
        : Math.max(start + 1, Math.min(this.undoStack.length, Math.floor(toIndex)));
    const before = cloneProject(this.undoStack[start]);
    const after = end >= this.undoStack.length ? cloneProject(this.project) : cloneProject(this.undoStack[end]);
    const entries = this.undoEntries.slice(start, end).map((e, i) => ({ ...e, index: start + i }));
    return { before, after, entries };
  }

  setPlayhead(t: number): void {
    this.playhead = Math.max(0, t);
    this.emit();
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
    this.emit();
  }

  setAgentCursor(cursor?: Partial<AgentCursorState> & { name: string }): void {
    if (!cursor) {
      this.agentCursor = undefined;
      this.emit();
      return;
    }
    this.agentCursor = {
      name: cursor.name,
      activity: cursor.activity,
      targetKind: cursor.targetKind,
      assetID: cursor.assetID,
      clipID: cursor.clipID,
      trackID: cursor.trackID,
      time: cursor.time,
      toolName: cursor.toolName,
      updatedAt: Date.now(),
    };
    if (this.agentClearTimer) clearTimeout(this.agentClearTimer);
    this.agentClearTimer = setTimeout(() => {
      this.agentCursor = undefined;
      this.emit();
    }, 12000);
    this.emit();
  }

  createDraftClone(): ProjectStore {
    const draft = new ProjectStore();
    draft.project = cloneProject(this.project);
    draft.filePath = this.filePath;
    draft.playhead = this.playhead;
    draft.waveforms = { ...this.waveforms };
    draft.thumbs = { ...this.thumbs };
    draft.scrubStrips = { ...this.scrubStrips };
    draft.clipAnalyses = { ...this.clipAnalyses };
    draft.musicAnalyses = { ...this.musicAnalyses };
    draft.transcripts = { ...this.transcripts };
    draft.sceneTags = { ...this.sceneTags };
    return draft;
  }

  commitMagicProject(nextProject: Project, prompt?: string, tab?: string): void {
    const before = cloneProject(this.project);
    this.project = cloneProject(nextProject);
    if (prompt && prompt.trim()) {
      const trimmed = prompt.trim();
      const prev = (this.project.magicHistory ?? []).filter((h) => h.text !== trimmed);
      this.project.magicHistory = [{ text: trimmed, tab: tab ?? 'local', timestamp: Date.now() }, ...prev].slice(0, 24);
    }
    sanitizeProject(this.project);
    this.pushHistoryStep(before, {
      actor: tab ? `Magic (${tab})` : 'Vectrail AI',
      role: 'Vectrail AI',
      label: prompt?.trim() ? prompt.trim().slice(0, 28) : 'Magic AI edit',
    });
    this.isDirty = true;
    this.scheduleAutoSave();
    this.emit();
  }

  newProject(): void {
    this.project = createEmptyProject();
    this.filePath = undefined;
    this.isDirty = false;
    this.playhead = 0;
    this.playing = false;
    this.undoStack = [];
    this.redoStack = [];
    this.undoEntries = [];
    this.redoEntries = [];
    this.waveforms = {};
    this.thumbs = {};
    this.scrubStrips = {};
    this.transcripts = {};
    this.sceneTags = {};
    this.emit();
  }

  saveToFile(targetPath?: string): string {
    const outPath = targetPath ?? this.filePath;
    if (!outPath) throw new Error('No file path specified for saving project.');
    const projDir = path.dirname(path.resolve(outPath));
    for (const a of this.project.assets) {
      a.relativePath = path.relative(projDir, a.path).replace(/\\/g, '/');
    }
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(this.project, null, 2), 'utf8');
    this.filePath = path.resolve(outPath);
    this.isDirty = false;
    addRecentProject(this.filePath);
    this.emit();
    return this.filePath;
  }

  openFromFile(filePath: string): void {
    const resolved = path.resolve(filePath);
    const raw = JSON.parse(fs.readFileSync(resolved, 'utf8')) as Project;
    const projDir = path.dirname(resolved);
    for (const a of raw.assets) {
      if (!fs.existsSync(a.path) && a.relativePath) {
        const candidate = path.resolve(projDir, a.relativePath);
        if (fs.existsSync(candidate)) a.path = candidate;
      }
    }
    sanitizeProject(raw);
    this.project = raw;
    this.filePath = resolved;
    addRecentProject(resolved);
    this.isDirty = false;
    this.playhead = 0;
    this.playing = false;
    this.undoStack = [];
    this.redoStack = [];
    this.undoEntries = [];
    this.redoEntries = [];
    this.scrubStrips = {};
    this.emit();
    for (const a of raw.assets) {
      void this.warmAsset(a);
    }
  }

  async waitForIdle(): Promise<void> {
    do {
      while (this.pendingWarmups.size > 0) {
        await Promise.allSettled([...this.pendingWarmups]);
      }
      await this.scrubCache.waitForIdle();
    } while (this.pendingWarmups.size > 0);
  }

  async importFiles(paths: string[]): Promise<MediaAsset[]> {
    const added: MediaAsset[] = [];
    const expanded = collectMediaFiles(paths);
    for (const entry of expanded) {
      const resolved = entry.path;
      if (!fs.existsSync(resolved)) continue;
      const existing = this.project.assets.find((a) => path.resolve(a.path) === resolved);
      if (existing) {
        if (entry.folder && existing.folder !== entry.folder) {
          this.mutate((p) => {
            const target = p.assets.find((a) => a.id === existing.id);
            if (target) target.folder = entry.folder;
          }, false);
        }
        added.push(existing);
        continue;
      }
      const asset = await probeMediaAsset(resolved);
      if (entry.folder) asset.folder = entry.folder;
      this.mutate((p) => {
        p.assets.push(asset);
        if (!p.settingsLocked && p.clips.length === 0 && asset.kind === 'video' && asset.width > 0 && asset.height > 0) {
          p.width = asset.width;
          p.height = asset.height;
          p.fps = asset.fps;
        }
      });
      added.push(asset);
      void this.warmAsset(asset);
    }
    return added;
  }

  async reloadAsset(assetID: string): Promise<MediaAsset | undefined> {
    const existing = this.project.assets.find((a) => a.id === assetID);
    if (!existing || !fs.existsSync(existing.path)) return undefined;
    const probed = await probeMediaAsset(existing.path);
    this.scrubCache.forget(assetID);
    delete this.scrubStrips[assetID];
    this.mutate((p) => {
      const target = p.assets.find((a) => a.id === assetID);
      if (!target) return;
      target.duration = probed.duration;
      target.width = probed.width;
      target.height = probed.height;
      target.fps = probed.fps;
      target.hasAudio = probed.hasAudio;
      delete target.playablePath;
    }, false);
    const updated = this.project.assets.find((a) => a.id === assetID);
    if (updated) void this.warmAsset(updated);
    return updated;
  }

  deleteAsset(assetID: string): void {
    this.scrubCache.forget(assetID);
    delete this.scrubStrips[assetID];
    this.mutate((p) => {
      p.assets = p.assets.filter((a) => a.id !== assetID);
      p.clips = p.clips.filter((c) => c.assetID !== assetID);
    }, true);
  }

  async warmAsset(asset: MediaAsset): Promise<void> {
    if (!fs.existsSync(asset.path)) return;
    const task = (async () => {
      await this.runWarmAsset(asset);
    })();
    this.pendingWarmups.add(task);
    try {
      await task;
    } finally {
      this.pendingWarmups.delete(task);
    }
  }

  private async runWarmAsset(asset: MediaAsset): Promise<void> {
    try {
      if (asset.kind !== 'audio') {
        if (asset.kind === 'video' && asset.hasAlpha === undefined) {
          // Alpha-bearing sources (rembg cutouts, transparent Code Motion overlays) must not be
          // proxied to H.264 mp4 — that drops the alpha channel and turns the overlay opaque.
          const hasAlpha = await probeHasAlpha(asset.path);
          const target = this.project.assets.find((a) => a.id === asset.id);
          if (target) target.hasAlpha = hasAlpha || undefined;
          asset.hasAlpha = hasAlpha || undefined;
          if (hasAlpha && asset.playablePath) {
            delete asset.playablePath;
            if (target) delete target.playablePath;
            this.emit();
          }
        }
        if (asset.kind === 'video' && !asset.playablePath) {
          const proxy = await ensurePlayableProxy(asset);
          if (proxy) {
            const target = this.project.assets.find((a) => a.id === asset.id);
            if (target) target.playablePath = proxy;
            asset.playablePath = proxy;
            this.emit();
          }
        }
        const strip = await extractThumbnailStrip(asset, asset.kind === 'image' ? 1 : 8);
        this.thumbs[asset.id] = strip;
        this.emit();
        if (asset.kind === 'video') {
          this.scrubCache.enqueue(asset);
        }
      }
      if (asset.kind === 'audio' || asset.hasAudio) {
        const wf = await extractWaveform(asset.path, 120);
        this.waveforms[asset.id] = wf;
        this.emit();
      }
      const cachedTr = getCachedTranscript(asset.path);
      if (cachedTr) {
        this.transcripts[asset.id] = cachedTr;
        this.emit();
      }
      if (asset.kind === 'audio') {
        const ma = await analyzeMusicAsset(asset);
        if (ma) this.musicAnalyses[asset.id] = ma;
      } else {
        const va = await analyzeVisualAsset(asset);
        if (va) {
          this.clipAnalyses[asset.id] = va;
          this.sceneTags[asset.id] = computeClipSceneTags(va);
          this.emit();
        }
      }
    } catch {
      // background warm failures are non-fatal
    }
  }

  async transcribeAsset(assetID: string, language = 'auto'): Promise<Transcript> {
    const asset = this.project.assets.find((a) => a.id === assetID);
    if (!asset) throw new Error(`Unknown asset: ${assetID}`);
    const tr = await transcribeMediaAsset(asset, language);
    this.transcripts[asset.id] = tr;
    this.emit();
    return tr;
  }
}

export function loadSavedShortcuts(): Record<string, string> {
  try {
    const p = path.join(getCacheDir('Config'), 'shortcuts.json');
    if (!fs.existsSync(p)) return {};
    return JSON.parse(fs.readFileSync(p, 'utf8')) as Record<string, string>;
  } catch {
    return {};
  }
}

export function saveShortcutsConfig(map: Record<string, string>): void {
  try {
    const p = path.join(getCacheDir('Config'), 'shortcuts.json');
    fs.writeFileSync(p, JSON.stringify(map, null, 2), 'utf8');
  } catch {
    // ignore
  }
}
