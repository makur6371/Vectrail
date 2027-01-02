import {editorToolLabel} from '../shared/editorToolPresence';
import { recoveryKeyFor,recoveryRecordKey,saveRecoveryRecord,newestRecoveryRecord,clearRecoveryRecord } from './storage/recoveryStore';
import { readDurableJson,writeDurableJson,isRecord } from './storage/durableJson';
import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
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
  getDurableDataDir,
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
  missingAssetIds: string[];
  lastSaveError?: string;
  lastRecoveryError?: string;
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

export interface RecoverySnapshotInfo {
  filePath?: string;
  title: string;
  savedAt: number;
  clipCount: number;
  assetCount: number;
}

export type ExistingProjectSaveProof={path:string;device:number;inode:number;size:number;mtime:number;sha256:string};
/** Capture exactly the trusted project's existing regular file, no path grants
 * from CLI or renderer. Bound reads and reject linked/replaced target. */
export function existingProjectSaveProof(file:string):ExistingProjectSaveProof{
  const resolved=path.resolve(file),canon=fs.realpathSync(resolved);
  const normalize=(p:string)=>process.platform==='win32'?p.toLowerCase():p;
  if(normalize(canon)!==normalize(resolved))throw Error('Existing project location changed.');
  const before=fs.lstatSync(resolved);
  if(!before.isFile()||before.isSymbolicLink()||before.size>128*1024*1024)throw Error('Existing project file is not safely writable.');
  const bytes=fs.readFileSync(resolved),after=fs.lstatSync(resolved);
  if(before.dev!==after.dev||before.ino!==after.ino||before.size!==after.size||before.mtimeMs!==after.mtimeMs||bytes.length!==after.size)throw Error('Existing project changed while reading.');
  return {path:resolved,device:after.dev,inode:after.ino,size:after.size,mtime:after.mtimeMs,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
}
export function assertExistingProjectSaveProof(file:string,proof:ExistingProjectSaveProof):void{
 const current=existingProjectSaveProof(file);if(JSON.stringify(current)!==JSON.stringify(proof))throw Error('Existing project has changed outside Vectrail. Save manually after reviewing it.');
}
export interface WriteFileAtomicOptions {
  /** Main-owned one-shot proof; ordinary user Save/Save As unaffected. */
  expectedExisting?:ExistingProjectSaveProof;
  faultInject?: 'before-write' | 'before-rename';
}

export interface RelinkBatchReport {
  relinked: Array<{ assetId: string; oldPath: string; newPath: string }>;
  unresolved: Array<{ assetId: string; path: string; reason: string }>;
}

export interface PortableExportReport {
  projectFile: string;
  mediaDir: string;
  copiedAssets: Array<{ assetId: string; sourcePath: string; portablePath: string; relativePath: string }>;
  missingAssets: Array<{ assetId: string; path: string }>;
}

export function writeFileAtomicSync(
  targetPath: string,
  content: string,
  options?: WriteFileAtomicOptions
): void {
  const resolved = path.resolve(targetPath);
  const dir = path.dirname(resolved);
  if(options?.expectedExisting)assertExistingProjectSaveProof(resolved,options.expectedExisting);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(resolved)}.tmp.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`
  );
  let fd: number | undefined;
  try {
    fd = fs.openSync(tmpPath, 'wx');
    if (options?.faultInject === 'before-write') {
      throw new Error('Injected fault before atomic write');
    }
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    if (options?.faultInject === 'before-rename') {
      throw new Error('Injected fault before atomic rename');
    }
    if(options?.expectedExisting)assertExistingProjectSaveProof(resolved,options.expectedExisting);
    fs.renameSync(tmpPath, resolved);
    if(options?.expectedExisting&&fs.readFileSync(resolved,'utf8')!==content)throw Error('Project save receipt could not be verified.');
  } catch (err) {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore fd close error
      }
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore tmp cleanup failure
    }
    throw err;
  }
}

function resolvePortableRelativePath(baseDir: string, rawRelative: string): string {
  const segments = rawRelative.split(/[\\/]+/).filter(Boolean);
  return path.resolve(baseDir, ...segments);
}

function indexFilesInSearchDirs(dirs: string[], maxDepth = 4): Map<string, string[]> {
  const byLowerName = new Map<string, string[]>();
  const visited = new Set<string>();
  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth) return;
    let real: string;
    try {
      real = fs.realpathSync(dir);
    } catch {
      return;
    }
    if (visited.has(real)) return;
    visited.add(real);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(real, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(real, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile()) {
        const key = ent.name.toLowerCase();
        const list = byLowerName.get(key) ?? [];
        list.push(full);
        byLowerName.set(key, list);
      }
    }
  };
  for (const d of dirs) {
    if (d && fs.existsSync(d)) walk(d, 0);
  }
  return byLowerName;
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

interface AssetWarmup {
  asset: MediaAsset;
  generation: number;
  controller: AbortController;
  done: Promise<void>;
  resolve: () => void;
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
  lastSaveError?: string;
  lastRecoveryError?: string;
  private actionSeq = 0;
  readonly exports: ExportManager;
  readonly scrubCache: ScrubCacheManager;
  private listeners = new Set<(snap: EditorSnapshot) => void>();
  private projectSavedListeners = new Set<(oldKey: string, newKey: string) => void>();
  private projectPersistedListeners = new Set<()=>void>();
  private projectReplacingListeners = new Set<() => void>();
  private uiCommandListeners = new Set<(cmd: EditorUiCommand) => void>();
  private agentClearTimer?: NodeJS.Timeout;
  private autoSaveTimer?: NodeJS.Timeout;
  private recoveryTimer?: NodeJS.Timeout;
  private restoredRecoveryKey?: string;
  private loadedSaveProof?:ExistingProjectSaveProof;
  getCleanExistingSaveProof():ExistingProjectSaveProof|undefined{
    if(this.isDraft||this.isDirty||!this.filePath||!this.loadedSaveProof)return;
    try{assertExistingProjectSaveProof(this.filePath,this.loadedSaveProof);return structuredClone(this.loadedSaveProof);}catch{return;}
  }
  private pendingWarmups = new Set<Promise<void>>();
  // Analysis/proxy/waveform can decode an entire recording. Keep one active
  // asset warmup per store, plus the independently serial scrub worker.
  private warmupGeneration = 0;
  private projectEditEpoch = 0;
  private warmupMetadataRevision = 0;
  private warmupMetadataWrites = new WeakMap<MediaAsset,Partial<Record<'hasAlpha'|'playablePath',{revision:number;value:string|boolean|undefined}>>>();

  private warmupQueue: AssetWarmup[] = [];
  private warmupJobs = new Map<string, AssetWarmup>();
  private activeWarmup?: AssetWarmup;
  private untitledToken = `untitled-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  /** Draft stores are transactions, never owners of on-disk projects or recovery state. */
  constructor(readonly isDraft = false) {
    this.project = createEmptyProject();
    this.exports = new ExportManager(() => this.emit());
    this.scrubCache = new ScrubCacheManager((assetId, strip) => {
      this.scrubStrips[assetId] = strip;
      this.emit();
    });
  }

  get title(): string {
    if (typeof this.project.workspace?.name==='string'&&this.project.workspace.name.trim()) return this.project.workspace.name;
    if (this.filePath) return path.basename(this.filePath, path.extname(this.filePath));
    return 'Untitled';
  }

  get sessionProjectKey(): string {
    return this.filePath ? path.resolve(this.filePath) : this.untitledToken;
  }

  getMissingAssetIds(): string[] {
    return this.project.assets.filter((a) => !fs.existsSync(a.path)).map((a) => a.id);
  }

  onChange(fn: (snap: EditorSnapshot) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Actual successful disk save notification, including the same project path. */
  onProjectPersisted(fn:()=>void):()=>void{this.projectPersistedListeners.add(fn);return()=>this.projectPersistedListeners.delete(fn);}

  /** A successful Save/Save As is distinct from opening or creating a project. */
  onProjectSaved(fn: (oldKey: string, newKey: string) => void): () => void {
    this.projectSavedListeners.add(fn);
    return () => this.projectSavedListeners.delete(fn);
  }

  /** Notify before replacing the actual project, not a Save or an undoable edit. */
  onProjectReplacing(fn:()=>void):()=>void {
    this.projectReplacingListeners.add(fn);
    return()=>this.projectReplacingListeners.delete(fn);
  }
  private notifyProjectReplacing():void {
    if(this.agentClearTimer)clearTimeout(this.agentClearTimer);
    this.agentClearTimer=undefined;this.agentCursor=undefined;
    if(!this.isDraft)for(const fn of this.projectReplacingListeners)fn();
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
      missingAssetIds: this.getMissingAssetIds(),
      ...(this.lastSaveError ? { lastSaveError: this.lastSaveError } : {}),
      ...(this.lastRecoveryError ? { lastRecoveryError: this.lastRecoveryError } : {}),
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
    this.projectEditEpoch++;
    const before = recordHistory ? cloneProject(this.project) : undefined;
    const workspace=this.project.workspace?{...this.project.workspace}:undefined;
    mutator(this.project);
    if(!this.isDraft){if(workspace)this.project.workspace=workspace;else delete this.project.workspace;}
    sanitizeProject(this.project);
    if (before) this.pushHistoryStep(before, meta);
    this.isDirty = true;
    this.scheduleAutoSave();
    this.scheduleRecoverySnapshot();
    this.emit();
  }

  /** Metadata is project-level, not an editable timeline operation. */
  adoptWorkspaceMetadata(metadata: NonNullable<Project['workspace']>):void {
    this.projectEditEpoch++;
    this.project.workspace={...metadata};for(const p of [...this.undoStack,...this.redoStack])p.workspace={...metadata};
    if(this.isDirty)this.scheduleRecoverySnapshot();this.emit();
  }

  replaceProject(nextProject: Project, recordHistory = true, meta?: Partial<ActionHistoryEntry>): void {
    const workspace=this.project.workspace;
    const before = recordHistory ? cloneProject(this.project) : undefined;
    this.project = cloneProject(nextProject);
    if(!this.isDraft){if(workspace)this.project.workspace={...workspace};else delete this.project.workspace;}
    sanitizeProject(this.project);
    if (before) this.pushHistoryStep(before, meta);
    this.isDirty = true;
    this.scheduleAutoSave();
    this.scheduleRecoverySnapshot();
    this.emit();
  }

  private scheduleAutoSave(): void {
    if (this.isDraft) return;
    if (this.autoSaveTimer) clearTimeout(this.autoSaveTimer);
    if (!this.filePath || !getAutoSaveEnabled()) return;
    this.autoSaveTimer = setTimeout(() => {
      this.autoSaveTimer = undefined;
      if (this.filePath && this.isDirty && getAutoSaveEnabled()) {
        try {
          this.saveToFile();
        } catch (err) {
          this.lastSaveError = err instanceof Error ? err.message : String(err);
          this.emit();
        }
      }
    }, 2500);
  }

  private currentRecoveryKey(): string {
    return this.restoredRecoveryKey ?? recoveryKeyFor(this.project,this.filePath,this.untitledToken);
  }

  private flushRecoverySnapshot(): void {
    if (this.isDraft || process.env.VECTRAIL_DISABLE_RECOVERY === '1' || !this.isDirty) return;
    saveRecoveryRecord({ recoveryKey:this.currentRecoveryKey(), filePath:this.filePath, title:this.title,
      savedAt:Date.now(),project:cloneProject(this.project) });
  }

  private scheduleRecoverySnapshot(): void {
    if (this.isDraft || process.env.VECTRAIL_DISABLE_RECOVERY === '1') return;
    if (this.recoveryTimer) clearTimeout(this.recoveryTimer);
    this.recoveryTimer = setTimeout(() => {
      this.recoveryTimer = undefined;
      try {
        this.flushRecoverySnapshot();
        if(this.lastRecoveryError){this.lastRecoveryError=undefined;this.emit();}
      } catch (err) {
        this.lastRecoveryError = err instanceof Error ? err.message : String(err);
        this.emit();
      }
    }, 1200);
  }

  getRecoveryInfo(): RecoverySnapshotInfo | null {
    if (this.isDraft) return null;
    try {
      const raw = newestRecoveryRecord();
      if (!raw?.project || !Array.isArray(raw.project.clips)) return null;
      return {
        filePath: raw.filePath,
        title: raw.title || 'Untitled',
        savedAt: raw.savedAt || Date.now(),
        clipCount: raw.project.clips.length,
        assetCount: Array.isArray(raw.project.assets) ? raw.project.assets.length : 0,
      };
    } catch (err) {
      this.lastRecoveryError = err instanceof Error ? err.message : String(err);
      return null;
    }
  }

  restoreRecoverySnapshot(): boolean {
    if (this.isDraft) return false;
    if(this.isDirty)throw Error('Save the current project before restoring another recovery snapshot.');
    try {
      const raw = newestRecoveryRecord();
      if (!raw?.project) return false;
      if (raw.filePath) {
        const projDir = path.dirname(path.resolve(raw.filePath));
        for (const a of raw.project.assets ?? []) {
          if (!fs.existsSync(a.path) && a.relativePath) {
            const candidate = resolvePortableRelativePath(projDir, a.relativePath);
            if (fs.existsSync(candidate)) a.path = candidate;
          }
        }
      }
      sanitizeProject(raw.project);
      this.keepRecoveryBeforeProjectSwitch();
      this.notifyProjectReplacing();
      if(this.autoSaveTimer){clearTimeout(this.autoSaveTimer);this.autoSaveTimer=undefined;}
      this.resetProjectWarmups();
      this.project = raw.project;
      this.filePath = raw.filePath;this.loadedSaveProof=undefined;
      this.restoredRecoveryKey=recoveryRecordKey(raw);
      this.isDirty = true;
      this.lastSaveError = undefined;
      this.lastRecoveryError = undefined;
      this.playhead = 0;
      this.playing = false;
      this.undoStack = [];
      this.redoStack = [];
      this.undoEntries = [];
      this.redoEntries = [];
      this.emit();
      for (const a of raw.project.assets) {
        void this.warmAsset(a);
      }
      return true;
    } catch (err) {
      this.lastRecoveryError = err instanceof Error ? err.message : String(err);
      this.emit();
      return false;
    }
  }

  clearRecoverySnapshot(key=this.currentRecoveryKey()): void {
    if (this.isDraft) return;
    if (this.recoveryTimer) {clearTimeout(this.recoveryTimer);this.recoveryTimer=undefined;}
    this.lastRecoveryError=undefined;
    try{clearRecoveryRecord(key);}catch{/* retain inaccessible records */}
  }
  /** Explicit recovery-banner discard removes only the latest offered record. */
  discardLatestRecoverySnapshot(): void {
    if(this.isDraft)return;
    try{const offered=newestRecoveryRecord();if(offered)clearRecoveryRecord(recoveryRecordKey(offered));}
    catch(err){this.lastRecoveryError=err instanceof Error?err.message:String(err);this.emit();}
  }
  private keepRecoveryBeforeProjectSwitch():void {
    if(this.isDirty)this.flushRecoverySnapshot();
    if(this.recoveryTimer){clearTimeout(this.recoveryTimer);this.recoveryTimer=undefined;}
    this.restoredRecoveryKey=undefined;
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    const entry = this.undoEntries.pop();
    this.redoStack.push(cloneProject(this.project));
    if (entry) this.redoEntries.push(entry);
    this.project = prev;
    this.isDirty = true;
    this.scheduleAutoSave();
    this.scheduleRecoverySnapshot();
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
    this.scheduleAutoSave();
    this.scheduleRecoverySnapshot();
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
    this.scheduleRecoverySnapshot();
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
      if(this.agentClearTimer)clearTimeout(this.agentClearTimer);
      this.agentClearTimer=undefined;
      this.agentCursor = undefined;
      this.emit();
      return;
    }
    this.agentCursor = {
      name: cursor.name,
      activity:cursor.toolName?editorToolLabel(cursor.toolName):undefined,
      targetKind: cursor.targetKind,
      assetID: cursor.assetID,
      clipID: cursor.clipID,
      trackID: cursor.trackID,
      time: cursor.time,
      toolName: cursor.toolName,
      workspaceId:this.project.workspace?.id,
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
    const draft = new ProjectStore(true);
    draft.project = cloneProject(this.project);
    draft.filePath = this.filePath;
    draft.playhead = this.playhead;
    // Nested arrays/records can be mutated by transcript and media analysis tools.
    draft.waveforms = structuredClone(this.waveforms);
    draft.thumbs = structuredClone(this.thumbs);
    draft.scrubStrips = structuredClone(this.scrubStrips);
    draft.clipAnalyses = structuredClone(this.clipAnalyses);
    draft.musicAnalyses = structuredClone(this.musicAnalyses);
    draft.transcripts = structuredClone(this.transcripts);
    draft.sceneTags = structuredClone(this.sceneTags);
    return draft;
  }

  commitMagicProject(nextProject: Project, prompt?: string, tab?: string,scheduleAutomaticSave=true): void {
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
    if(scheduleAutomaticSave)this.scheduleAutoSave();else if(this.autoSaveTimer){clearTimeout(this.autoSaveTimer);this.autoSaveTimer=undefined;}
    this.scheduleRecoverySnapshot();
    this.emit();
  }

  newProject(): void {
    this.keepRecoveryBeforeProjectSwitch();
    this.notifyProjectReplacing();
    if(this.autoSaveTimer){clearTimeout(this.autoSaveTimer);this.autoSaveTimer=undefined;}
    this.resetProjectWarmups();
    this.project = createEmptyProject();
    this.filePath = undefined;this.loadedSaveProof=undefined;
    this.untitledToken = `untitled-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    this.isDirty = false;
    this.lastSaveError = undefined;
    this.playhead = 0;
    this.playing = false;
    this.undoStack = [];
    this.redoStack = [];
    this.undoEntries = [];
    this.redoEntries = [];
    this.emit();
  }

  saveToFile(targetPath?: string, options?: WriteFileAtomicOptions): string {
    if (this.isDraft) throw new Error('Cannot save an uncommitted draft. Commit it through the editor first.');
    const outPath = targetPath ?? this.filePath;
    if (!outPath) throw new Error('No file path specified for saving project.');
    if (this.autoSaveTimer) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = undefined;
    }
    const oldKey = this.sessionProjectKey;
    const oldRecoveryKey=this.currentRecoveryKey();
    const resolvedOut = path.resolve(outPath);
    const projDir = path.dirname(resolvedOut);
    const serializable = cloneProject(this.project);
    const isCopy=!!this.filePath&&(process.platform==='win32'?resolvedOut.toLowerCase()!==path.resolve(this.filePath).toLowerCase():resolvedOut!==path.resolve(this.filePath))&&!!serializable.workspace;
    if(isCopy&&serializable.workspace)serializable.workspace={id:crypto.randomUUID(),name:path.basename(resolvedOut,path.extname(resolvedOut))};
    for (const a of serializable.assets) {
      a.relativePath = path.relative(projDir, a.path).replace(/\\/g, '/');
    }
    try {
      const contents=JSON.stringify(serializable,null,2);
      writeFileAtomicSync(resolvedOut, contents, options);
      try{const proof=existingProjectSaveProof(resolvedOut);this.loadedSaveProof=proof.sha256===crypto.createHash('sha256').update(contents).digest('hex')?proof:undefined;}catch{this.loadedSaveProof=undefined;}
      if(options?.expectedExisting&&!this.loadedSaveProof)throw Error('Project saved bytes could not be verified.');
      this.filePath = resolvedOut;
      if(isCopy&&serializable.workspace){this.project.workspace={...serializable.workspace};for(const p of [...this.undoStack,...this.redoStack])p.workspace={...serializable.workspace};}
      this.isDirty = false;
      this.lastSaveError = undefined;
      this.clearRecoverySnapshot(oldRecoveryKey);this.restoredRecoveryKey=undefined;
      addRecentProject(this.filePath);
      const newKey = this.sessionProjectKey;
      if (oldKey !== newKey) {
        for (const fn of this.projectSavedListeners) fn(oldKey, newKey);
      }
      for(const fn of this.projectPersistedListeners)try{fn();}catch{console.warn('Project saved; independent work memory receipt was not recorded.');}
      this.emit();
      return this.filePath;
    } catch (err) {
      this.lastSaveError = err instanceof Error ? err.message : String(err);
      this.emit();
      throw err;
    }
  }

  dispose(): void {
    this.cancelProjectWarmups();
    this.projectSavedListeners.clear();
    this.projectPersistedListeners.clear();
    this.projectReplacingListeners.clear();
    if (this.autoSaveTimer) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = undefined;
    }
    if (this.recoveryTimer) {
      clearTimeout(this.recoveryTimer);
      this.recoveryTimer = undefined;
    }
    if (this.agentClearTimer) {
      clearTimeout(this.agentClearTimer);
      this.agentClearTimer = undefined;
    }
  }

  openFromFile(filePath: string): void {
    if (this.isDraft) throw new Error('Cannot open a different project inside an editing draft.');
    const resolved = path.resolve(filePath);
    const contents=fs.readFileSync(resolved,'utf8'),raw=JSON.parse(contents) as Project;
    let proof:ExistingProjectSaveProof|undefined;
    try{const candidate=existingProjectSaveProof(resolved);if(candidate.sha256===crypto.createHash('sha256').update(contents).digest('hex'))proof=candidate;}catch{/* user can still edit, safe Apply+Save unavailable */}
    const projDir = path.dirname(resolved);
    for (const a of raw.assets) {
      if (!fs.existsSync(a.path) && a.relativePath) {
        const candidate = resolvePortableRelativePath(projDir, a.relativePath);
        if (fs.existsSync(candidate)) a.path = candidate;
      }
    }
    sanitizeProject(raw);
    // Index writes can fail; only notify replacement after the project has loaded and the index persisted.
    addRecentProject(resolved);
    this.keepRecoveryBeforeProjectSwitch();
    this.notifyProjectReplacing();
    if(this.autoSaveTimer){clearTimeout(this.autoSaveTimer);this.autoSaveTimer=undefined;}
    this.resetProjectWarmups();
    this.project = raw;
    this.filePath = resolved;this.loadedSaveProof=proof;
    this.isDirty = false;
    this.lastSaveError = undefined;
    this.playhead = 0;
    this.playing = false;
    this.undoStack = [];
    this.redoStack = [];
    this.undoEntries = [];
    this.redoEntries = [];
    this.emit();
    for (const a of raw.assets) {
      void this.warmAsset(a);
    }
  }

  hasPendingStorageWrites():boolean {return Boolean(this.autoSaveTimer||this.recoveryTimer||this.pendingWarmups.size||this.activeWarmup||this.scrubCache.hasPendingWrites()||this.exports.hasPendingWrites());}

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
    const generation = this.warmupGeneration;
    const expanded = collectMediaFiles(paths);
    for (const entry of expanded) {
      if (generation !== this.warmupGeneration) break;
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
      if (generation !== this.warmupGeneration) break;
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
    const generation = this.warmupGeneration;
    const oldPath = existing.path;
    const probed = await probeMediaAsset(oldPath);
    if (generation !== this.warmupGeneration || !this.project.assets.some(a => a.id === assetID && a.path === oldPath)) return undefined;
    this.invalidateAssetWarmup(assetID);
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

  async relinkAsset(assetID: string, nextPath: string): Promise<MediaAsset | undefined> {
    const resolved = path.resolve(nextPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Selected media file does not exist: ${resolved}`);
    }
    const existing = this.project.assets.find((a) => a.id === assetID);
    if (!existing) throw new Error(`Unknown asset: ${assetID}`);
    const generation = this.warmupGeneration;
    const oldPath = existing.path;
    const probed = await probeMediaAsset(resolved);
    if (generation !== this.warmupGeneration || !this.project.assets.some(a => a.id === assetID && a.path === oldPath)) return undefined;
    this.invalidateAssetWarmup(assetID);
    this.mutate(
      (p) => {
        const target = p.assets.find((a) => a.id === assetID);
        if (!target) return;
        target.path = resolved;
        target.name = path.basename(resolved);
        target.duration = probed.duration;
        target.width = probed.width;
        target.height = probed.height;
        target.fps = probed.fps;
        target.hasAudio = probed.hasAudio;
        if (probed.hasAlpha !== undefined) target.hasAlpha = probed.hasAlpha;
        delete target.playablePath;
      },
      true,
      { actor: 'User', role: 'User', label: `Relinked ${path.basename(resolved)}`, assetID }
    );
    const updated = this.project.assets.find((a) => a.id === assetID);
    if (updated) void this.warmAsset(updated);
    return updated;
  }

  async relinkMissingAssets(searchDirs: string[]): Promise<RelinkBatchReport> {
    const missing = this.project.assets.filter((a) => !fs.existsSync(a.path));
    const relinked: RelinkBatchReport['relinked'] = [];
    const unresolved: RelinkBatchReport['unresolved'] = [];
    if (!missing.length) return { relinked, unresolved };

    const generation = this.warmupGeneration;
    const indexed = indexFilesInSearchDirs(searchDirs);
    const draft = cloneProject(this.project);
    const warmedIds: string[] = [];

    for (const asset of missing) {
      const target = draft.assets.find((a) => a.id === asset.id);
      if (!target) continue;
      let matchedPath: string | undefined;
      if (asset.relativePath) {
        for (const dir of searchDirs) {
          const candidate = resolvePortableRelativePath(path.resolve(dir), asset.relativePath);
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            matchedPath = candidate;
            break;
          }
        }
      }
      if (!matchedPath) {
        const baseName = path.basename(asset.path).toLowerCase();
        const hits = indexed.get(baseName) ?? [];
        if (hits.length === 1) {
          matchedPath = hits[0];
        } else if (hits.length > 1) {
          unresolved.push({
            assetId: asset.id,
            path: asset.path,
            reason: `Ambiguous matches (${hits.length}) for ${path.basename(asset.path)}; use explicit relink --asset`,
          });
          continue;
        }
      }
      if (!matchedPath) {
        unresolved.push({
          assetId: asset.id,
          path: asset.path,
          reason: 'Not found in search directories',
        });
        continue;
      }
      const probed = await probeMediaAsset(matchedPath);
      if (generation !== this.warmupGeneration) throw new Error('Project changed during asset relink. Nothing committed.');
      const oldPath = target.path;
      target.path = matchedPath;
      target.name = path.basename(matchedPath);
      target.duration = probed.duration;
      target.width = probed.width;
      target.height = probed.height;
      target.fps = probed.fps;
      target.hasAudio = probed.hasAudio;
      if (probed.hasAlpha !== undefined) target.hasAlpha = probed.hasAlpha;
      delete target.playablePath;
      relinked.push({ assetId: asset.id, oldPath, newPath: matchedPath });
      warmedIds.push(asset.id);
    }

    if (relinked.length > 0) {
      for (const id of warmedIds) this.invalidateAssetWarmup(id);
      this.replaceProject(draft, true, {
        actor: 'User',
        role: 'User',
        label: `Relinked ${relinked.length} missing asset(s)`,
      });
      for (const id of warmedIds) {
        const updated = this.project.assets.find((a) => a.id === id);
        if (updated) void this.warmAsset(updated);
      }
    }
    return { relinked, unresolved };
  }

  exportPortableProject(
    targetDir: string,
    options?: { projectFileName?: string }
  ): PortableExportReport {
    if (this.isDraft) throw new Error('Cannot export an uncommitted draft. Commit it through the editor first.');
    const resolvedDir = path.resolve(targetDir);
    const mediaDir = path.join(resolvedDir, 'media');
    fs.mkdirSync(mediaDir, { recursive: true });

    const rawName = (options?.projectFileName?.trim() || `${this.title || 'project'}.vectrail`).replace(
      /[\\/:*?"<>|]/g,
      '-'
    );
    const fileName = rawName.toLowerCase().endsWith('.vectrail') ? rawName : `${rawName}.vectrail`;
    const projectFile = path.join(resolvedDir, fileName);

    const portable = cloneProject(this.project);
    if(portable.workspace)portable.workspace={id:crypto.randomUUID(),name:portable.workspace.name};
    const copiedAssets: PortableExportReport['copiedAssets'] = [];
    const missingAssets: PortableExportReport['missingAssets'] = [];
    const usedNames = new Set<string>();

    for (const asset of portable.assets) {
      if (!fs.existsSync(asset.path)) {
        missingAssets.push({ assetId: asset.id, path: asset.path });
        continue;
      }
      const base = path.basename(asset.path).replace(/[\\/:*?"<>|]/g, '-');
      let destName = base;
      if (usedNames.has(destName.toLowerCase())) {
        const ext = path.extname(base);
        const stem = path.basename(base, ext);
        destName = `${stem}-${asset.id.slice(0, 6)}${ext}`;
      }
      usedNames.add(destName.toLowerCase());
      const destPath = path.join(mediaDir, destName);
      fs.copyFileSync(asset.path, destPath);
      const rel = path.posix.join('media', destName);
      copiedAssets.push({
        assetId: asset.id,
        sourcePath: asset.path,
        portablePath: destPath,
        relativePath: rel,
      });
      asset.path = destPath;
      asset.relativePath = rel;
      delete asset.playablePath;
    }

    writeFileAtomicSync(projectFile, JSON.stringify(portable, null, 2));
    return { projectFile, mediaDir, copiedAssets, missingAssets };
  }

  deleteAsset(assetID: string): void {
    this.cancelAssetWarmup(assetID);
    this.scrubCache.forget(assetID);
    delete this.scrubStrips[assetID];
    this.mutate((p) => {
      p.assets = p.assets.filter((a) => a.id !== assetID);
      p.clips = p.clips.filter((c) => c.assetID !== assetID);
    }, true);
  }

  /**
   * Long-running paid voice actions must still reject every actual project edit.
   * Only the two cache fields written by a current, host-owned warmup are allowed
   * to change. A direct/manual field change does not acquire that provenance.
   */
  captureAssetWarmupGuard(): {isCurrent():boolean;mergeInto(next:Project):void} {
    const original=this.project, revision=this.warmupMetadataRevision, editEpoch=this.projectEditEpoch, filePath=this.filePath;
    const semantic=(p:Project)=>JSON.stringify({...p,assets:p.assets.map(a=>{const copy={...a};delete copy.hasAlpha;delete copy.playablePath;return copy;})});
    const signature=semantic(original);
    const fingerprint=(p:string)=>{
      try{const s=fs.statSync(p,{bigint:true});return [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].map(String).join(':');}
      catch(e){return 'unavailable:'+((e as NodeJS.ErrnoException).code??'unknown');}
    };
    const baseline=original.assets.map(asset=>({asset,hasAlpha:asset.hasAlpha,playablePath:asset.playablePath,source:fingerprint(asset.path)}));
    const isCurrent=()=>{
      if(this.project!==original||this.filePath!==filePath||this.projectEditEpoch!==editEpoch||semantic(this.project)!==signature)return false;
      return baseline.every((old,i)=>{
        const current=this.project.assets[i];if(current!==old.asset||fingerprint(current.path)!==old.source)return false;
        const writes=this.warmupMetadataWrites.get(current);
        return (['hasAlpha','playablePath'] as const).every(key=>{
          if(current[key]===old[key])return true;
          const write=writes?.[key];return !!write&&write.revision>revision&&write.value===current[key];
        });
      });
    };
    return {isCurrent,mergeInto:(next:Project)=>{
      if(!isCurrent())throw Error('Project changed or plugin stopped. No result applied.');
      for(const old of baseline){
        const current=old.asset,target=next.assets.find(a=>a.id===current.id&&a.path===current.path);
        if(!target)continue;
        if(current.hasAlpha===undefined)delete target.hasAlpha;else target.hasAlpha=current.hasAlpha;
        if(current.playablePath===undefined)delete target.playablePath;else target.playablePath=current.playablePath;
      }
    }};
  }

  private noteWarmupMetadata(asset:MediaAsset,key:'hasAlpha'|'playablePath'):void {
    const writes=this.warmupMetadataWrites.get(asset)??{};
    writes[key]={revision:++this.warmupMetadataRevision,value:asset[key]};
    this.warmupMetadataWrites.set(asset,writes);
  }

  private isCurrentWarmup(job: AssetWarmup): MediaAsset | undefined {
    if (job.controller.signal.aborted || job.generation !== this.warmupGeneration ||
        this.warmupJobs.get(job.asset.id) !== job) return undefined;
    return this.project.assets.find(a => a.id === job.asset.id && a.path === job.asset.path);
  }

  private cancelAssetWarmup(assetID: string): void {
    const job = this.warmupJobs.get(assetID);
    if (!job) return;
    job.controller.abort();
    this.warmupJobs.delete(assetID);
    if (this.activeWarmup !== job) {
      this.warmupQueue = this.warmupQueue.filter(item => item !== job);
      job.resolve();
    }
  }

  private invalidateAssetWarmup(assetID: string): void {
    this.cancelAssetWarmup(assetID);
    this.scrubCache.forget(assetID);
    delete this.scrubStrips[assetID];
    delete this.thumbs[assetID];
    delete this.waveforms[assetID];
    delete this.clipAnalyses[assetID];
    delete this.musicAnalyses[assetID];
    delete this.sceneTags[assetID];
    delete this.transcripts[assetID];
  }

  private cancelProjectWarmups(): void {
    this.warmupGeneration++;
    for (const id of [...this.warmupJobs.keys()]) this.cancelAssetWarmup(id);
    this.scrubCache.reset();
  }

  private resetProjectWarmups(): void {
    this.cancelProjectWarmups();
    // Only ephemeral maps. Persisted media, project data, transcript caches and
    // the current project's undo history remain under their existing owners.
    this.waveforms = {};
    this.thumbs = {};
    this.scrubStrips = {};
    this.clipAnalyses = {};
    this.musicAnalyses = {};
    this.transcripts = {};
    this.sceneTags = {};
  }

  async warmAsset(asset: MediaAsset): Promise<void> {
    if (!fs.existsSync(asset.path) || !this.project.assets.some(a => a.id === asset.id && a.path === asset.path)) return;
    const prev = this.warmupJobs.get(asset.id);
    if (prev && this.isCurrentWarmup(prev)) return prev.done;
    if (prev) this.cancelAssetWarmup(asset.id);
    let resolve!: () => void;
    const done = new Promise<void>(r => { resolve = r; });
    const job: AssetWarmup = { asset: { ...asset }, generation: this.warmupGeneration, controller: new AbortController(), done, resolve };
    this.warmupJobs.set(asset.id, job);
    this.warmupQueue.push(job);
    this.pendingWarmups.add(done);
    void done.then(() => this.pendingWarmups.delete(done));
    void this.pumpWarmups();
    return done;
  }

  private async pumpWarmups(): Promise<void> {
    if (this.activeWarmup) return;
    while (this.warmupQueue.length) {
      const job = this.warmupQueue.shift()!;
      if (!this.isCurrentWarmup(job)) {
        if (this.warmupJobs.get(job.asset.id) === job) this.warmupJobs.delete(job.asset.id);
        job.resolve();
        continue;
      }
      this.activeWarmup = job;
      try { await this.runWarmAsset(job); }
      finally {
        if (this.warmupJobs.get(job.asset.id) === job) this.warmupJobs.delete(job.asset.id);
        this.activeWarmup = undefined;
        job.resolve();
      }
    }
  }

  private async runWarmAsset(job: AssetWarmup): Promise<void> {
    const asset = job.asset;
    const signal = job.controller.signal;
    const current = () => this.isCurrentWarmup(job);
    try {
      if (!current()) return;
      if (asset.kind !== 'audio') {
        if (asset.kind === 'video' && asset.hasAlpha === undefined) {
          const hasAlpha = await probeHasAlpha(asset.path, signal);
          const target = current();
          if (!target) return;
          target.hasAlpha = hasAlpha || undefined;
          this.noteWarmupMetadata(target,'hasAlpha');
          asset.hasAlpha = hasAlpha || undefined;
          if (hasAlpha && asset.playablePath) {
            delete asset.playablePath;
            delete target.playablePath;
            this.noteWarmupMetadata(target,'playablePath');
            this.emit();
          }
        }
        if (asset.kind === 'video' && !asset.playablePath) {
          // Proxy generation is shared by canonical output path. Keep the slot
          // until it finishes instead of terminating another caller's proxy.
          const proxy = await ensurePlayableProxy(asset);
          const target = current();
          if (!target) return;
          if (proxy) {
            target.playablePath = proxy;
            this.noteWarmupMetadata(target,'playablePath');
            asset.playablePath = proxy;
            this.emit();
          }
        }
        const strip = await extractThumbnailStrip(asset, asset.kind === 'image' ? 1 : 8, signal);
        if (!current()) return;
        this.thumbs[asset.id] = strip;
        this.emit();
        if (asset.kind === 'video') this.scrubCache.enqueue(asset);
      }
      if (asset.kind === 'audio' || asset.hasAudio) {
        const wf = await extractWaveform(asset.path, 120, signal);
        if (!current()) return;
        this.waveforms[asset.id] = wf;
        this.emit();
      }
      if (!current()) return;
      const cachedTr = getCachedTranscript(asset.path);
      if (cachedTr) {
        this.transcripts[asset.id] = cachedTr;
        this.emit();
      }
      if (asset.kind === 'audio') {
        const ma = await analyzeMusicAsset(asset, signal);
        if (!current()) return;
        if (ma) this.musicAnalyses[asset.id] = ma;
      } else {
        const va = await analyzeVisualAsset(asset, signal);
        if (!current()) return;
        if (va) {
          this.clipAnalyses[asset.id] = va;
          this.sceneTags[asset.id] = computeClipSceneTags(va);
          this.emit();
        }
      }
    } catch {
      // Canceled or background warm failures are non-fatal.
    }
  }

  async transcribeAsset(assetID: string, language = 'auto', options: { localOnly?:boolean; cloudOnly?:boolean; cancellation?:AbortSignal } = {}): Promise<Transcript> {
    const asset = this.project.assets.find((a) => a.id === assetID);
    if (!asset) throw new Error(`Unknown asset: ${assetID}`);
    const tr = await transcribeMediaAsset(asset, language, { allowCloud: !this.isDraft && !options.localOnly, allowModelDownload: !options.localOnly&&!options.cloudOnly, cloudOnly: !this.isDraft&&options.cloudOnly, cancellation:options.cancellation });
    options.cancellation?.throwIfAborted();
    this.transcripts[asset.id] = tr;
    this.emit();
    return tr;
  }
}

const validShortcuts=(v:unknown):v is Record<string,string>=>isRecord(v)&&Object.values(v).every(x=>typeof x==='string');
function shortcutsPath(): string {return path.join(getDurableDataDir('Config'),'shortcuts.json');}
export function loadSavedShortcuts(): Record<string, string> {
  return readDurableJson(shortcutsPath(),{},validShortcuts,'keyboard shortcuts');
}

export function saveShortcutsConfig(map: Record<string, string>): void {
  // Strictly inspect old data before replacing; do not turn a corrupt map into
  // empty then silently save defaults.
  loadSavedShortcuts();
  if(!validShortcuts(map))throw Error('Invalid shortcut map.');
  writeDurableJson(shortcutsPath(),map);
}
