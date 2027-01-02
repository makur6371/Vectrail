import { selectPlaybackProject, clampPreviewTime, canLiftPlaybackStrip } from './engine/previewPlayback';
import type {ComposerTurnAttachments} from '../shared/composerAttachments';
import { durableLocalStorage as localStorage,getUiPreferenceError } from './uiPreferences';
import { providerModelOptionId } from '../shared/providerProfiles';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Clip,
  ColorGrade,
  EditorModalKind,
  ExportSettings,
  InspectorTabKind,
  MagicProcessStep,
  MagicProgressEvent,
  MagicRunRecord,
  MediaAsset,
  Project,
  ReplayRequest,
} from '../shared/types';
import { buildMagicPlan, buildReplayPlan } from '../shared/magicPlan';
import { MagicBackend } from '../main/magic/agentConnect';
import { AppThemeName, THEMES, normalizeAppTheme, toggleAppTheme } from '../shared/themes';
import type {
  AgentApprovalDecision,
  AgentAttachment,
  AgentProviderId,
  AgentProviderStatus,
  AgentResultRef,
  AgentSession,
  RecentProjectCard,
  WorkspaceMode,
} from '../shared/agentTypes';
import { allProviderMeta } from '../shared/agentRuntimes';
import {
  addTrack,
  clipEnd,
  clipName,
  closeAllGaps,
  createSolidClip,
  detachAudioLinks,
  duplicateClips,
  evenOutAudioLevels,
  freeTrack,
  formatTimecode,
  freezeFrameClip,
  linkedIds,
  makeClipsForAsset,
  nearestEditPoint,
  newId,
  pasteClipGroup,
  projectDuration,
  removeClips,
  resolveOverlaps,
  reverseClipGroup,
  rippleTrimEdge,
  snapFrame,
  splitClipsAt,
  trackLabel,
} from '../shared/project';
import { EditorSnapshot, RecoverySnapshotInfo } from '../main/state';
import type { FfmpegStatus } from '../main/engine/ffmpeg';
import type { ReplayCaptureResult } from '../main/engine/replayRecorder';
import type { DjiPluginStateSnapshot, PluginSummary } from '../shared/djiTypes';
import { formatEventCombo, mergeShortcutBindings, ShortcutActionId } from '../shared/shortcuts';
import { AudioMixer } from './engine/audioMixer';
import { useI18n } from './i18n';
import { TitleBar } from './components/TitleBar';
import { AgentStudioPanel } from './components/AgentStudioPanel';
import { WorkMemoryHostPanel } from './components/WorkMemoryHostPanel';
import { DirectorSpecialistActivity, SpecialistCollaboration, useSpecialistCollaboration } from './components/SpecialistCollaboration';
import {cursorMatchesProject,editorToolLabel} from '../shared/editorToolPresence';
import {DraftCursorQueue,reviewedDraftDrainScope,type DraftCursorContext,type ReviewedDraftDrain} from './engine/draftCursorQueue';
import {useDraftCursorPresentation} from './engine/useDraftCursorPresentation';
import { LinkedAgentDock } from './components/LinkedAgentDock';
import { agentSelectionReady } from './components/AgentConnectionPicker';
import { AgentSetupWizard,ExternalSetupModal } from './components/AgentSetupWizard';
import {externalSetupPresentation,type ExternalSetupCompletion} from '../shared/externalAgentOnboarding';
import { WorkspaceHome } from './components/WorkspaceHome';
import { HomeWorkbench, useHomeWorkbench } from './components/HomeWorkbench';
import { ProjectWorkspaceDialog, type ProjectWorkspaceDialogState } from './components/ProjectWorkspaceDialog';
import { LibraryView } from './components/LibraryView';
import { applyResourcePreset, createResourceValues, EditingResourceBrowser, EditingResourceSettings, EditingResourceStage, type AppliedResource, type ResourceValues } from './components/EditingResourceLibrary';
import { resourcePresets, type ResourcePreset } from './components/resourceCatalog';
import { PinnedSourceState, ViewerScreen } from './components/ViewerScreen';
import { InspectorView } from './components/InspectorView';
import { TimelinePanel } from './components/TimelinePanel';
import {
  ExportModal,
  loadSavedMagicTab,
  MagicNotePopover,
  MagicPopover,
  saveMagicTab,
  SettingsModal,
} from './components/Modals';
import { IosImportModal } from './components/IosImportModal';
import { DjiImportModal } from './components/DjiImportModal';
import { MediaLinkImportModal } from './components/MediaLinkImportModal';
import { PluginMarketplaceModal } from './components/PluginMarketplaceModal';
import { HighlightClipperModal } from './components/HighlightClipperModal';
import { VoiceDubbingModal } from './components/VoiceDubbingModal';
import { RembgModal } from './components/RembgModal';
import { MagicOverlay, MagicShowSession } from './components/MagicOverlay';
import { CommandPaletteItem, CommandPaletteModal } from './components/CommandPaletteModal';

const MAGIC_RECORDS_KEY = 'vectrail.magicRecords.v1';

function loadMagicRecords(): MagicRunRecord[] {
  try {
    const raw = localStorage.getItem(MAGIC_RECORDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as MagicRunRecord[];
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 40).map((r) =>
      r.status === 'running'
        ? {
            ...r,
            status: 'cancelled',
            finishedAt: r.finishedAt ?? Date.now(),
            steps: Array.isArray(r.steps)
              ? r.steps.map((s) => (s.status === 'running' ? { ...s, status: 'error' } : s))
              : [],
          }
        : { ...r, steps: Array.isArray(r.steps) ? r.steps : [] }
    );
  } catch {
    return [];
  }
}

function upsertProcessStep(steps: MagicProcessStep[], step: MagicProcessStep): MagicProcessStep[] {
  const idx = steps.findIndex((s) => s.id === step.id);
  if (idx >= 0) {
    const next = [...steps];
    next[idx] = step;
    return next;
  }
  return [...steps, step];
}

const DEFAULT_LAYOUT = { libraryW: 268, inspectorW: 300, magicW: 376, timelineH: 310 };

function clampLayout(
  raw: Partial<typeof DEFAULT_LAYOUT>,
  winW = typeof window !== 'undefined' ? window.innerWidth : 1460,
  winH = typeof window !== 'undefined' ? window.innerHeight : 920,
  magicOpen = false
) {
  const minViewerW = 360;
  let libraryW = Math.min(440, Math.max(200, raw.libraryW ?? DEFAULT_LAYOUT.libraryW));
  let inspectorW = Math.min(420, Math.max(250, raw.inspectorW ?? DEFAULT_LAYOUT.inspectorW));
  let magicW = Math.min(460, Math.max(320, raw.magicW ?? DEFAULT_LAYOUT.magicW));
  const sideOverhead = magicOpen ? magicW : 0;
  const maxSides = Math.max(480, winW - minViewerW - 12);
  const totalSides = libraryW + inspectorW + sideOverhead;
  if (totalSides > maxSides && totalSides > 0) {
    const ratio = maxSides / totalSides;
    libraryW = Math.max(190, Math.floor(libraryW * ratio));
    inspectorW = Math.max(230, Math.floor(inspectorW * ratio));
    if (magicOpen) magicW = Math.max(300, Math.floor(magicW * ratio));
  }
  const maxTimelineH = Math.max(190, winH - 280);
  const timelineH = Math.min(Math.min(520, maxTimelineH), Math.max(190, raw.timelineH ?? DEFAULT_LAYOUT.timelineH));
  return { libraryW, inspectorW, magicW, timelineH };
}

function loadLayout() {
  try {
    const raw = localStorage.getItem('vectrail.layout.v1');
    if (!raw) return clampLayout(DEFAULT_LAYOUT);
    const parsed = JSON.parse(raw) as Partial<typeof DEFAULT_LAYOUT>;
    return clampLayout(parsed);
  } catch {
    return clampLayout(DEFAULT_LAYOUT);
  }
}

const THEME_STORAGE_KEY = 'vectrail.theme.v1';
const DARK_THEME_STORAGE_KEY = 'vectrail.lastDarkTheme.v1';
const WORKSPACE_MODE_KEY = 'vectrail.workspaceMode.v1';

function loadInitialWorkspaceMode(): WorkspaceMode {
  try {
    const q = new URLSearchParams(window.location.search).get('mode');
    if (q === 'home' || q === 'edit' || q === 'agent') return q;
    const saved = localStorage.getItem(WORKSPACE_MODE_KEY);
    if (saved === 'home' || saved === 'edit' || saved === 'agent') return saved;
  } catch {
    // ignore
  }
  return 'agent';
}

function loadSavedTheme(): AppThemeName {
  try { return normalizeAppTheme(localStorage.getItem(THEME_STORAGE_KEY)); }
  catch { return 'dark'; }
}

export const App: React.FC = () => {
  const { locale, toggleLocale, L } = useI18n();
  const homeWorkbench=useHomeWorkbench();
  const [snap, setSnap] = useState<EditorSnapshot | null>(null);
  const specialist=useSpecialistCollaboration(snap?.project.workspace?.id);
  const [specialistOpen,setSpecialistOpen]=useState(false);
  useEffect(()=>{if(specialist.group&&specialist.group.origin!=='director-consult'&&specialist.busy)setSpecialistOpen(true);},[specialist.group?.groupId,specialist.busy]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [tool, setTool] = useState<'select' | 'cut'>('select');
  const [snapping, setSnapping] = useState(true);
  const [sticky, setSticky] = useState(false);
  const [showStrip, setShowStrip] = useState(true);
  const [skim, setSkim] = useState(false);
  const [audioScrub, setAudioScrub] = useState(false);
  const [skimTime, setSkimTime] = useState<number | null>(null);
  const [zoomPx, setZoomPx] = useState(48);
  const [loop, setLoop] = useState(false);
  const [theme, setTheme] = useState<AppThemeName>(loadSavedTheme);
  const [copiedGrade, setCopiedGrade] = useState<ColorGrade | undefined>();
  const [clipClipboard, setClipClipboard] = useState<Clip[]>([]);
  const [modal, setModal] = useState<EditorModalKind | null>(null);
  const [marketplaceInitialPluginId, setMarketplaceInitialPluginId] = useState<string>();
  useEffect(() => { if (modal !== 'marketplace') setMarketplaceInitialPluginId(undefined); }, [modal]);
  const dataSettingsBusy=useRef(false);
  const [settingsInitialCategory, setSettingsInitialCategory] = useState<'general' | 'providers'>('general');
  const [magicOpen, setMagicOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTabKind>('clip');
  const [resourceOpen, setResourceOpen] = useState(false);
  const [appliedResource, setAppliedResource] = useState<AppliedResource | null>(null);
  const [resourceReveal, setResourceReveal] = useState<{ clipId: string } | undefined>();
  const resourceApplyLock = useRef(false);
  const [resourceSelection, setResourceSelection] = useState<{ preset: ResourcePreset; values: ResourceValues } | null>(null);
  const [resourceBusy, setResourceBusy] = useState(false);
  const [resourceError, setResourceError] = useState('');
  const [mcpRunning, setMcpRunning] = useState(false);
  const [meter, setMeter] = useState({ left: 0, right: 0 });
  const [dropActive, setDropActive] = useState(false);
  const [shuttleRate, setShuttleRate] = useState(1);
  const [shortcutMap, setShortcutMap] = useState<Record<string, string>>({});
  const [layout, setLayout] = useState(loadLayout);
  const [sourcePreview, setSourcePreview] = useState<{ asset: MediaAsset; time: number } | null>(null);
  const [pinnedSource, setPinnedSource] = useState<PinnedSourceState | null>(null);
  const [toast, setToast] = useState<{ text: string; kind: 'info' | 'error' } | null>(null);
  const [magicPrompt, setMagicPrompt] = useState('');
  const [magicBackend, setMagicBackend] = useState<MagicBackend>(loadSavedMagicTab);
  const [magicPanelTab, setMagicPanelTab] = useState<'run' | 'templates' | 'activity'>('run');
  const [magicRecords, setMagicRecords] = useState<MagicRunRecord[]>(loadMagicRecords);
  const [magicThinking, setMagicThinking] = useState<MagicProgressEvent | null>(null);
  const [magicShow, setMagicShow] = useState<MagicShowSession | null>(null);
  const [magicPreviewProj, setMagicPreviewProj] = useState<Project | null>(null);
  const [magicNote, setMagicNote] = useState<{
    worker: string;
    detail?: string;
    summary: string;
    changed: boolean;
  } | null>(null);
  const [magicAnimated, setMagicAnimated] = useState(true);
  const [recentProjects, setRecentProjects] = useState<string[]>([]);
  const [ffmpegStatus, setFfmpegStatus] = useState<FfmpegStatus | null>(null);
  const [ffmpegBannerDismissed, setFfmpegBannerDismissed] = useState(false);
  const [ffmpegInstalling, setFfmpegInstalling] = useState(false);
  const [djiState, setDjiState] = useState<DjiPluginStateSnapshot | null>(null);
  const [plugins, setPlugins] = useState<PluginSummary[]>([]);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>(loadInitialWorkspaceMode);
  const [recentCards, setRecentCards] = useState<RecentProjectCard[]>([]);
  const [allProjectCards,setAllProjectCards]=useState<RecentProjectCard[]>([]);
  const [projectDialog,setProjectDialog]=useState<ProjectWorkspaceDialogState|null>(null);
  const [agentProvider, setAgentProvider] = useState<AgentProviderId>(() => {
    try {
      const saved = localStorage.getItem('vectrail.agentProvider.v1');
      if (saved && allProviderMeta().some((p) => p.id === saved)) return saved as AgentProviderId;
    } catch {
      // ignore
    }
    return 'cloud';
  });
  const [agentProviderStatuses, setAgentProviderStatuses] = useState<Partial<Record<AgentProviderId, AgentProviderStatus>>>({});
  const [discoveringProvider, setDiscoveringProvider] = useState<AgentProviderId | null>(null);
  const [agentConnectorEnabled, setAgentConnectorEnabled] = useState(false);
  const [showAgentSetup,setShowAgentSetup]=useState(true);
  const [revisitAgentSetup,setRevisitAgentSetup]=useState(false);
  const [setupBrowseDismissed,setSetupBrowseDismissed]=useState(false);
  const setupPresentation=externalSetupPresentation(showAgentSetup,workspaceMode,revisitAgentSetup,setupBrowseDismissed);
  const [activeExternalSelection,setActiveExternalSelection]=useState<ExternalSetupCompletion>();
  const activateExternalHome=async(result:ExternalSetupCompletion)=>{await homeWorkbench.activateExternalHome(providerModelOptionId(result.provider,result.model));setActiveExternalSelection(result);setAgentSessions(await window.vectrail.agentListSessions(true));};
  const homeExternalStatus:AgentProviderStatus|undefined=activeExternalSelection?(()=>{
    const status=agentProviderStatuses[activeExternalSelection.provider as AgentProviderId];
    if(!status)return;
    const model=status.models.find(m=>m.id===activeExternalSelection.model);if(!model)return;
    return {...status,models:[{...model,id:providerModelOptionId(activeExternalSelection.provider,activeExternalSelection.model),providerRevision:activeExternalSelection.bindingGeneration}],currentModel:providerModelOptionId(activeExternalSelection.provider,activeExternalSelection.model)};
  })():undefined;
  // Every process launch verifies the external runtime again. Old preference
  // flags and built-in credentials are retained as data, not setup authority.
  const finishAgentSetup=(completed:boolean)=>{
    if(!completed)return;
    setShowAgentSetup(false);setRevisitAgentSetup(false);
  };

  const [agentSessions, setAgentSessions] = useState<AgentSession[]>([]);
  const [activeAgentSessionId, setActiveAgentSessionId] = useState<string | null>(null);
  const [agentSuggestion, setAgentSuggestion] = useState('');
  const [agentModel, setAgentModel] = useState('');
  const [agentEffort, setAgentEffort] = useState('');
  const [agentReviewBeforeCommit, setAgentReviewBeforeCommit] = useState(false);
  const [agentDraftProject, setAgentDraftProject] = useState<Project | null>(null);
  const draftCursorQueueRef=useRef<DraftCursorQueue|null>(null);
  if(!draftCursorQueueRef.current)draftCursorQueueRef.current=new DraftCursorQueue();
  const draftCursorQueue=draftCursorQueueRef.current;
  const [,wakeDraftCursor]=useState(0);
  const cursorRevisionRef=useRef(0);
  const cursorDraftRef=useRef<Project|null>(null);
  const cursorSessionsRef=useRef(new Map<string,AgentSession>());
  const cursorInputEnabledRef=useRef(false);
  const cursorDrainRef=useRef<ReviewedDraftDrain|null>(null);
  const [agentSidebarCollapsed, setAgentSidebarCollapsed] = useState(false);
  useEffect(()=>{if(agentSidebarCollapsed||workspaceMode!=='agent')specialist.clearMarks();},[agentSidebarCollapsed,workspaceMode,specialistOpen]);
  const [agentChatWidth, setAgentChatWidth] = useState<number | null>(() => {
    try {
      const raw = localStorage.getItem('vectrail.agentChatWidth');
      const width = raw === null ? NaN : Number(raw);
      return Number.isFinite(width) ? Math.max(290, Math.min(480, width)) : null;
    } catch { return null; }
  });
  useEffect(() => {
    try {
      if (agentChatWidth === null) localStorage.removeItem('vectrail.agentChatWidth');
      else localStorage.setItem('vectrail.agentChatWidth', String(agentChatWidth));
    } catch { /* preferences unavailable */ }
  }, [agentChatWidth]);
  const [agentPreviewLeft, setAgentPreviewLeft] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem('vectrail.agentPreviewLeft');
      if (stored === '0') return false;
      if (stored === '1') return true;
      // New users: a large preview on the left with the Agent panel on the
      // right. An explicit 0/1 preference from an earlier session always wins.
      return true;
    } catch {
      return true;
    }
  });
  const [agentMediaOpen, setAgentMediaOpen] = useState(false);
  const [agentInspectorOpen, setAgentInspectorOpen] = useState(false);
  const [timelineCollapsed, setTimelineCollapsed] = useState(false);
  const [recoveryInfo, setRecoveryInfo] = useState<RecoverySnapshotInfo | null>(null);
  const activeMagicRunIdRef = useRef<string | null>(null);
  const magicPhaseRef = useRef<'idle' | 'thinking' | 'showing'>('idle');
  const replayRecordRef = useRef<{ importResult: boolean } | null>(null);
  const handledReplayIdsRef = useRef<Set<string>>(new Set());
  const startReplayRef = useRef<((req: ReplayRequest, importResult?: boolean) => Promise<void>) | null>(null);
  const zoomToFitRef = useRef<() => void>(() => {});
  const magicAnimatedRef = useRef(magicAnimated);
  magicAnimatedRef.current = magicAnimated;

  const mixerRef = useRef<AudioMixer | null>(null);
  if (!mixerRef.current) mixerRef.current = new AudioMixer();
  const snapRef = useRef<EditorSnapshot | null>(null);
  snapRef.current = snap;
  const previewProjectRef = useRef<Project | null>(null);
  previewProjectRef.current = selectPlaybackProject(specialist.preview, agentDraftProject, magicPreviewProj, snap?.project);
  const livePlayheadRef = useRef<number>(0);
  const liveMeterRef = useRef<{ left: number; right: number }>({ left: 0, right: 0 });
  const externalSeekEpochRef = useRef<number>(0);
  if (!snap?.playing) {
    livePlayheadRef.current = snap?.playhead ?? 0;
  }
  const activePlayhead = () => (snapRef.current?.playing ? livePlayheadRef.current : snapRef.current?.playhead ?? 0);
  const toastTimerRef = useRef<number | null>(null);
  const showToast = (text: string, kind: 'info' | 'error' = 'info') => {
    setToast({ text, kind });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), kind === 'error' ? 5000 : 2600);
  };

  useEffect(()=>{
    const warn=(event:Event)=>showToast(String((event as CustomEvent).detail??'Preferences unavailable.'),'error');
    const initial=getUiPreferenceError();if(initial)showToast(initial,'error');
    window.addEventListener('vectrail-preference-error',warn);
    return()=>window.removeEventListener('vectrail-preference-error',warn);
  },[]);

  // The disconnected DJI monitor no longer broadcasts periodic snapshots.
  // Refresh USB discovery/state once when the user opens its import panel;
  // the existing Check Env action can explicitly re-probe Wi-Fi/Bluetooth.
  useEffect(() => {
    if (modal !== 'dji') return;
    let alive = true;
    void window.vectrail.getDjiState().then((next) => {
      if (alive) setDjiState(next);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [modal]);

  useEffect(() => {
    void window.vectrail.getSnapshot().then((initialSnap) => {
      setSnap(initialSnap);
      const u = initialSnap.uiState;
      if (u) {
        if (u.selectedIds?.length) setSelectedIds(u.selectedIds);
        if (u.activeModal !== undefined) setModal(u.activeModal);
        if (u.magicOpen !== undefined) setMagicOpen(u.magicOpen);
        if (u.magicTab) setMagicPanelTab(u.magicTab === 'templates' ? 'templates' : 'run');
        if (u.commandPaletteOpen !== undefined) setCommandPaletteOpen(u.commandPaletteOpen);
        if (u.inspectorTab) setInspectorTab(u.inspectorTab);
        if (u.tool) setTool(u.tool);
        if (u.snapping !== undefined) setSnapping(u.snapping);
        if (u.sticky !== undefined) setSticky(u.sticky);
        if (u.showStrip !== undefined) setShowStrip(u.showStrip);
        if (u.skim !== undefined) setSkim(u.skim);
        if (u.audioScrub !== undefined) setAudioScrub(u.audioScrub);
        if (u.zoomPx !== undefined) setZoomPx(u.zoomPx);
      }
    });
    void window.vectrail.getMcpStatus().then((m) => setMcpRunning(m.running));
    void window.vectrail.getShortcuts().then(setShortcutMap).catch(error=>showToast(error instanceof Error?error.message:String(error),'error'));
    void window.vectrail.getMagicAnimated().then(setMagicAnimated);
    void window.vectrail.getRecentProjects().then(setRecentProjects);
    void window.vectrail.getRecentProjectCards().then(setRecentCards);
    void window.vectrail.listProjectWorkspaces().then(setAllProjectCards).catch(()=>undefined);
    void window.vectrail.getFfmpegStatus().then(setFfmpegStatus).catch(()=>undefined);
    void window.vectrail.getRecoveryInfo().then(setRecoveryInfo);
    void window.vectrail.getDjiState().then(setDjiState);
    void window.vectrail.listPlugins().then(setPlugins);
    void window.vectrail.agentListSessions(true).then((list) => {
      for(const session of list){const prior=cursorSessionsRef.current.get(session.id);if(!prior||prior.updatedAt<session.updatedAt)cursorSessionsRef.current.set(session.id,session);}
      setAgentSessions(list);
      if (list[0]?.id) setActiveAgentSessionId(list[0].id);
    });
    setDiscoveringProvider(agentProvider);
    void window.vectrail
      .agentGetConnectorState()
      .then((st) => setAgentConnectorEnabled(st.enabled))
      .catch(() => undefined);
    void window.vectrail
      .agentDiscoverAll(false)
      .then(setAgentProviderStatuses)
      .catch(() => undefined)
      .finally(() => setDiscoveringProvider(null));
    const unsub = window.vectrail.onSnapshot((next) => {
      const prev = snapRef.current;
      if (next.playing && prev?.playing && Math.abs(next.playhead - prev.playhead) > 1e-4) {
        livePlayheadRef.current = next.playhead;
        externalSeekEpochRef.current += 1;
      }
      cursorRevisionRef.current++;
      setSnap(next);
    });
    const unsubAgent = window.vectrail.onAgentEvent((ev) => {
      if (ev.type === 'provider_status' && ev.providerStatus) {
        setAgentProviderStatuses((prev) => ({ ...prev, [ev.providerStatus!.provider]: ev.providerStatus }));
      } else if (ev.type === 'session_updated' && ev.session) {
        const old=cursorSessionsRef.current.get(ev.session.id);
        if(!old||ev.session.updatedAt>=old.updatedAt){
          cursorSessionsRef.current.set(ev.session.id,ev.session);
          const draining=cursorDrainRef.current;
          if(draining&&(ev.session.status==='running'&&ev.session.activeRunId!==draining.operationId||ev.session.status==='error')){
            draftCursorQueue.invalidate(draining.sessionId,draining.operationId);cursorDrainRef.current=null;
          }
          if(old?.activeRunId&&(ev.session.status==='idle'||ev.session.status==='error'||old.activeRunId!==ev.session.activeRunId)){
            // Host finalizeTurnEdits emits its final real draft before this
            // normal terminal receipt. Cancels, errors, partial or committed
            // drafts cannot drain, even if an older draft exists.
            const exactSuccessfulDraft=reviewedDraftDrainScope(old,ev.session,cursorDraftRef.current,snapRef.current?.project,Date.now());
            if(exactSuccessfulDraft){
              cursorDrainRef.current=exactSuccessfulDraft;
            }else{draftCursorQueue.invalidate(old.id,old.activeRunId);cursorDrainRef.current=null;}
            wakeDraftCursor(n=>n+1);
          }
        }
        setAgentSessions((prev) => {
          const idx = prev.findIndex((s) => s.id === ev.session!.id);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = ev.session!;
            return next;
          }
          return [ev.session!, ...prev];
        });
        setActiveAgentSessionId((cur) => cur ?? ev.session!.id);
      } else if(ev.type==='cursor_presence'){
        const c=ev.cursor;
        if(!c){
          const recent=cursorDrainRef.current;
          if(ev.cursorSessionId&&ev.cursorOperationId&&!(recent&&Date.now()<recent.until&&recent.sessionId===ev.cursorSessionId&&recent.operationId===ev.cursorOperationId)){draftCursorQueue.clear(ev.cursorSessionId,ev.cursorOperationId);wakeDraftCursor(n=>n+1);}
        }else if(cursorInputEnabledRef.current&&c.sessionId===ev.cursorSessionId&&c.operationId===ev.cursorOperationId&&c.sessionId&&c.operationId&&c.workspaceId){
          const session=cursorSessionsRef.current.get(c.sessionId);
          if(session?.status==='running'&&session.activeRunId===c.operationId&&draftCursorQueue.enqueue(c,{sessionId:c.sessionId,operationId:c.operationId,workspaceId:c.workspaceId,projectKey:session.projectKey},cursorDraftRef.current??snapRef.current?.project,cursorRevisionRef.current,Date.now()))wakeDraftCursor(n=>n+1);
        }
      } else if (ev.type === 'draft_preview') {
        cursorRevisionRef.current++;
        const recent=cursorDrainRef.current;
        if(recent&&ev.draftProject!==recent.project){draftCursorQueue.invalidate(recent.sessionId,recent.operationId);cursorDrainRef.current=null;}
        cursorDraftRef.current=ev.draftProject??null;
        setAgentDraftProject(ev.draftProject ?? null);
        if(!ev.draftProject){draftCursorQueue.clear();wakeDraftCursor(n=>n+1);}
      }
    });
    const unsubDji = window.vectrail.onDjiState(setDjiState);
    const unsubReplay = window.vectrail.onReplayRequest((req) => {
      const fn = startReplayRef.current;
      if (!fn) return;
      void fn(req, false).catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        console.error('[Vectrail] replay request failed:', err);
        void window.vectrail.notifyReplayFinished({ ok: false, error: message }).catch(() => undefined);
        showToast(`回放启动失败：${message}`, 'error');
      });
    });
    const replayPoll = window.setInterval(() => {
      void window.vectrail
        .pollReplayRequest()
        .then((req) => {
          if (req && startReplayRef.current) {
            void startReplayRef.current(req, false).catch((err: unknown) => {
              const message = err instanceof Error ? err.message : String(err);
              console.error('[Vectrail] polled replay failed:', err);
              void window.vectrail.notifyReplayFinished({ ok: false, error: message }).catch(() => undefined);
              showToast(`回放启动失败：${message}`, 'error');
            });
          }
        })
        .catch(() => undefined);
    }, 500);
    const unsubMagic = window.vectrail.onMagicProgress((ev) => {
      if (ev.runId === activeMagicRunIdRef.current && magicPhaseRef.current === 'thinking') {
        setMagicThinking(ev);
      }
      const evStep = ev.step;
      if (evStep) {
        setMagicRecords((prev) =>
          prev.map((rec) =>
            rec.id === ev.runId
              ? { ...rec, steps: upsertProcessStep(rec.steps, evStep) }
              : rec
          )
        );
      }
    });
    const unsubMcpActivity = window.vectrail.onMcpActivity((ev) => {
      setMagicRecords((prev) => {
        const latest = prev[0];
        const step: MagicProcessStep = {
          id: ev.id,
          timestamp: ev.timestamp,
          stage: 'editing',
          title: ev.toolName,
          detail: ev.detail,
          toolName: ev.toolName,
          status: ev.status,
        };
        if (
          latest &&
          latest.backend === 'external' &&
          latest.worker === ev.clientName &&
          ev.timestamp - (latest.finishedAt ?? latest.startedAt) < 60_000
        ) {
          const updated: MagicRunRecord = {
            ...latest,
            finishedAt: ev.timestamp,
            summary: `${latest.steps.length + 1} external MCP tool call(s)`,
            steps: [...latest.steps, step].slice(-40),
          };
          return [updated, ...prev.slice(1)];
        }
        const created: MagicRunRecord = {
          id: `ext-${ev.timestamp}-${Math.random().toString(36).slice(2, 6)}`,
          backend: 'external',
          worker: ev.clientName,
          detail: 'MCP Server',
          prompt: `${ev.clientName} MCP session`,
          startedAt: ev.timestamp,
          finishedAt: ev.timestamp,
          status: ev.status === 'error' ? 'error' : 'done',
          summary: `1 external MCP tool call (${ev.toolName})`,
          steps: [step],
        };
        return [created, ...prev].slice(0, 40);
      });
    });
    return () => {
      unsub();
      unsubAgent();
      unsubDji();
      unsubReplay();
      window.clearInterval(replayPoll);
      unsubMagic();
      unsubMcpActivity();
    };
  }, []);

  useEffect(() => {
    if (!snap) return;
    void window.vectrail.agentListSessions(true).then((list) => {
      for(const session of list){const prior=cursorSessionsRef.current.get(session.id);if(!prior||prior.updatedAt<session.updatedAt)cursorSessionsRef.current.set(session.id,session);}
      setAgentSessions(list);
      setActiveAgentSessionId((cur) => (cur && list.some((s) => s.id === cur) ? cur : list[0]?.id ?? null));
    });
  }, [snap?.filePath, snap?.title]);

  useEffect(() => {
    const unsubUiCommand = window.vectrail.onUiCommand((cmd) => {
      switch (cmd.type) {
        case 'select_clips':
          setSelectedIds(cmd.clipIds);
          break;
        case 'set_inspector_tab':
          setInspectorTab(cmd.tab);
          break;
        case 'open_modal':
          if (cmd.modal === 'marketplace') {
            void window.vectrail.listPlugins().then(setPlugins);
          }
          setModal(cmd.modal);
          break;
        case 'toggle_magic':
          setMagicNote(null);
          if (cmd.tab) {
            setMagicPanelTab(cmd.tab === 'templates' ? 'templates' : 'run');
          }
          setMagicOpen((v) => (cmd.open !== undefined ? cmd.open : !v));
          break;
        case 'toggle_command_palette':
          setCommandPaletteOpen((v) => (cmd.open !== undefined ? cmd.open : !v));
          break;
        case 'set_tool':
          setTool(cmd.tool);
          break;
        case 'set_timeline_flags':
          if (cmd.snapping !== undefined) setSnapping(cmd.snapping);
          if (cmd.sticky !== undefined) setSticky(cmd.sticky);
          if (cmd.showStrip !== undefined) setShowStrip(cmd.showStrip);
          if (cmd.skim !== undefined) setSkim(cmd.skim);
          if (cmd.audioScrub !== undefined) setAudioScrub(cmd.audioScrub);
          if (cmd.zoomPx !== undefined) setZoomPx(Math.min(240, Math.max(12, cmd.zoomPx)));
          break;
        case 'zoom_to_fit':
          zoomToFitRef.current();
          break;
        case 'focus_time':
          void window.vectrail.setPlayhead(cmd.time);
          break;
      }
    });
    return () => unsubUiCommand();
  }, []);

  useEffect(() => {
    if (!snap) return;
    const hasSelectedClip = snap.project.clips.some((c) => c.id === selectedIds[0]);
    const effectiveInspectorTab: InspectorTabKind =
      inspectorTab === 'transcript' ? 'transcript' : hasSelectedClip ? inspectorTab : 'sequence';
    void window.vectrail.reportUiState({
      selectedIds,
      activeModal: modal,
      magicOpen,
      magicTab: magicPanelTab === 'templates' ? 'templates' : 'agent',
      commandPaletteOpen,
      inspectorTab: effectiveInspectorTab,
      tool,
      snapping,
      sticky,
      showStrip,
      skim,
      audioScrub,
      zoomPx,
      locale,
    });
  }, [
    Boolean(snap),
    snap?.project.clips,
    selectedIds,
    modal,
    magicOpen,
    magicPanelTab,
    commandPaletteOpen,
    inspectorTab,
    tool,
    snapping,
    sticky,
    showStrip,
    skim,
    audioScrub,
    zoomPx,
    locale,
  ]);

  useEffect(() => {
    const onResize = () => {
      setLayout((prev) => clampLayout(prev, window.innerWidth, window.innerHeight, magicOpen));
    };
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [magicOpen]);

  useEffect(() => {
    try {
      const compact = magicRecords.slice(0, 40).map((r) => ({
        ...r,
        steps: r.steps.slice(-40),
      }));
      localStorage.setItem(MAGIC_RECORDS_KEY, JSON.stringify(compact));
    } catch {
      // ignore storage errors
    }
  }, [magicRecords]);

  useEffect(() => {
    try {
      localStorage.setItem('vectrail.layout.v1', JSON.stringify(layout));
    } catch {
      // ignore storage errors
    }
  }, [layout]);

  useLayoutEffect(() => {
    const pal = THEMES[theme];
    const root = document.documentElement.style;
    root.colorScheme = pal.isLight ? 'light' : 'dark';
    root.setProperty('--bg', pal.bg);
    root.setProperty('--panel', pal.panel);
    root.setProperty('--lane', pal.lane);
    root.setProperty('--lane-alt', pal.laneAlt);
    root.setProperty('--raised', pal.raised);
    root.setProperty('--field', pal.field);
    root.setProperty('--stroke', pal.stroke);
    root.setProperty('--hover', pal.hover);
    root.setProperty('--text', pal.text);
    root.setProperty('--text-dim', pal.textDim);
    root.setProperty('--text-faint', pal.textFaint);
    root.setProperty('--on-text', pal.onText);
    root.setProperty('--accent', pal.accent);
    root.setProperty('--video', pal.video);
    root.setProperty('--audio', pal.audio);
    root.setProperty('--text-clip', pal.textClip);
    root.setProperty('--clip-stroke', pal.clipStroke);
    root.setProperty('--hint', pal.hint);
    root.setProperty('--well', pal.well);
    root.setProperty('--control', pal.control);
    root.setProperty('--button', pal.button);
    root.setProperty('--button-hover', pal.buttonHover);
    root.setProperty('--transport', pal.transport);
    root.setProperty('--outline', pal.outline);
    root.setProperty('--meter-low', pal.meterLow);
    root.setProperty('--chip', pal.chip);
    root.setProperty('--sheet', pal.sheet);
    root.setProperty('--sheet-field', pal.sheetField);
    root.setProperty('--sheet-field-hover', pal.sheetFieldHover);
    root.setProperty('--sheet-field-stroke', pal.sheetFieldStroke);
    root.setProperty('--sheet-label', pal.sheetLabel);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
      // Retain the old key for downgrade compatibility and normalize it even
      // when upgrading a user who currently prefers the light palette.
      localStorage.setItem(DARK_THEME_STORAGE_KEY, 'dark');
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const toggleLightDark = () => {
    setTheme(toggleAppTheme);
  };

  useEffect(() => {
    if (!snap?.playing) {
      mixerRef.current?.pauseAll();
      liveMeterRef.current = { left: 0, right: 0 };
      setMeter({ left: 0, right: 0 });
      setShuttleRate(1);
      return;
    }
    let last = performance.now();
    let curTime = snapRef.current?.playhead ?? 0;
    let seenSeekEpoch = externalSeekEpochRef.current;
    livePlayheadRef.current = curTime;
    let raf = 0;

    const tick = (now: number) => {
      const latestSnap = snapRef.current;
      if (!latestSnap) return;
      if (seenSeekEpoch !== externalSeekEpochRef.current) {
        curTime = livePlayheadRef.current;
        seenSeekEpoch = externalSeekEpochRef.current;
      }
      const dt = (now - last) / 1000;
      last = now;
      const preview = previewProjectRef.current ?? latestSnap.project;
      const dur = Math.max(0, projectDuration(preview));
      curTime += dt * shuttleRate;
      if (curTime <= 0 && shuttleRate < 0) {
        curTime = 0;
        livePlayheadRef.current = 0;
        void window.vectrail.setPlaying(false);
        void window.vectrail.setPlayhead(0);
        return;
      }
      if (curTime >= dur) {
        if (loop && dur > 0) {
          const start = clampPreviewTime(preview.playRange?.in ?? 0, dur);
          curTime = start < dur ? start : 0;
        } else {
          curTime = dur;
          livePlayheadRef.current = dur;
          void window.vectrail.setPlaying(false);
          void window.vectrail.setPlayhead(dur);
          return;
        }
      }
      livePlayheadRef.current = curTime;
      const m =
        mixerRef.current?.sync(preview, curTime, true, latestSnap.waveforms) ?? {
          left: 0,
          right: 0,
        };
      liveMeterRef.current = m;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      void window.vectrail.setPlayhead(curTime);
    };
  }, [snap?.playing, loop, shuttleRate]);

  const mutate = (fn: (p: Project) => void, recordHistory = true) => {
    if(specialist.busy){showToast(L('请先处理专项协作草稿。','Resolve the specialist draft first.'),'info');return;}
    const cur = snapRef.current;
    if (!cur) return;
    const draft = JSON.parse(JSON.stringify(cur.project)) as Project;
    fn(draft);
    void window.vectrail.mutateProject(draft, recordHistory);
  };

  const handleAddAsset = (asset: MediaAsset, inTime?: number, outTime?: number) => {
    mutate((p) => {
      const vTrack = p.videoTracks[0].id;
      const trackMax = p.clips
        .filter((c) => c.trackID === (asset.kind === 'audio' ? p.audioTracks[0].id : vTrack))
        .reduce((mx, c) => Math.max(mx, clipEnd(c)), 0);
      const s0 = Math.max(0, inTime ?? 0);
      const rawDur = outTime !== undefined && outTime > s0 + 0.05 ? outTime - s0 : Math.max(0.1, asset.duration - s0);
      const aTrack =
        asset.kind === 'audio'
          ? p.audioTracks[0].id
          : freeTrack(p, 'audio', trackMax, rawDur) ?? p.audioTracks[0]?.id ?? addTrack(p, 'audio').id;
      const made = makeClipsForAsset(p, asset, trackMax, vTrack, aTrack, s0, rawDur);
      p.clips.push(...made);
      resolveOverlaps(p, new Set(made.map((c) => c.id)));
    });
  };

  const handleDropAssetOnTimeline = (assetID: string, time: number, trackID?: string) => {
    if (!snap) return;
    const asset = snap.project.assets.find((a) => a.id === assetID);
    if (!asset) return;
    mutate((p) => {
      const targetV =
        trackID && p.videoTracks.some((t) => t.id === trackID) ? trackID : p.videoTracks[0].id;
      const targetA =
        trackID && p.audioTracks.some((t) => t.id === trackID)
          ? trackID
          : freeTrack(p, 'audio', time, asset.duration) ?? p.audioTracks[0].id;
      const made = makeClipsForAsset(p, asset, time, targetV, targetA);
      p.clips.push(...made);
      resolveOverlaps(p, new Set(made.map((c) => c.id)));
    });
  };

  const handleTranscribeAsset = async (assetID: string) => {
    if (!snap) return;
    const asset = snap.project.assets.find((a) => a.id === assetID);
    showToast(`Transcribing ${asset?.name ?? 'clip'}...`);
    try {
      await window.vectrail.transcribeAsset(assetID);
      showToast(`Transcribed ${asset?.name ?? 'clip'}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleTranscribeAll = async () => {
    if (!snap) return;
    const targets = snap.project.assets.filter((a) => a.kind === 'audio' || a.hasAudio);
    if (targets.length === 0) {
      showToast('No audio clips found to transcribe', 'error');
      return;
    }
    showToast(`Transcribing ${targets.length} clip(s)...`);
    let okCount = 0;
    let lastErr = '';
    for (const a of targets) {
      try {
        await window.vectrail.transcribeAsset(a.id);
        okCount++;
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      }
    }
    if (okCount > 0) showToast(`Transcribed ${okCount}/${targets.length} clip(s)`);
    else if (lastErr) showToast(lastErr, 'error');
  };

  const handleSplitAtPlayhead = () => {
    if (!snap) return;
    const t = snapFrame(activePlayhead(), snap.project.fps);
    mutate((p) => {
      const targets =
        selectedIds.length > 0
          ? [...linkedIds(p, selectedIds)]
          : p.clips.filter((c) => t > c.start + 0.05 && t < clipEnd(c) - 0.05).map((c) => c.id);
      splitClipsAt(p, targets, t);
    });
  };

  const handleDeleteSelected = (ripple: boolean) => {
    if (!snap || selectedIds.length === 0) return;
    mutate((p) => {
      const group = linkedIds(p, selectedIds);
      removeClips(p, group, ripple);
    });
    setSelectedIds([]);
  };

  const handleAddText = () => {
    if (!snap) return;
    const curT = activePlayhead();
    mutate((p) => {
      const start = snapFrame(curT, p.fps);
      const dur = 3;
      const upper = p.videoTracks.slice(1).find((tr) => !p.clips.some((c) => c.trackID === tr.id && c.start < start + dur && clipEnd(c) > start));
      const trackID = upper?.id ?? addTrack(p, 'video').id;
      p.clips.push({
        id: newId(),
        trackID,
        kind: 'text',
        start,
        duration: dur,
        text: { string: 'Title', fontName: '', bold: true, size: 110, color: { r: 1, g: 1, b: 1, a: 1 }, x: 0.5, y: 0.5 },
      });
    });
  };

  const handleAddSolid = () => {
    if (!snap) return;
    const curT = activePlayhead();
    mutate((p) => {
      const clip = createSolidClip(p, '#111216', curT, 3);
      setSelectedIds([clip.id]);
    });
  };

  const handleZoomToFit = () => {
    if (!snap) return;
    const dur = Math.max(4, projectDuration(snap.project) + 1);
    const avail = Math.max(320, window.innerWidth - 130);
    setZoomPx(Math.min(240, Math.max(12, Math.floor(avail / dur))));
  };
  zoomToFitRef.current = handleZoomToFit;

  const handleCopyClips = () => {
    if (!snap || selectedIds.length === 0) return;
    const ids = linkedIds(snap.project, selectedIds);
    const group = snap.project.clips.filter((c) => ids.has(c.id));
    if (group.length > 0) {
      setClipClipboard(JSON.parse(JSON.stringify(group)) as Clip[]);
      showToast(`Copied ${group.length} clip(s)`);
    }
  };

  const handleCutClips = () => {
    if (!snap || selectedIds.length === 0) return;
    handleCopyClips();
    handleDeleteSelected(false);
  };

  const handlePasteClips = () => {
    if (!snap || clipClipboard.length === 0) return;
    const curT = activePlayhead();
    mutate((p) => {
      const created = pasteClipGroup(p, clipClipboard, curT);
      if (created.length) setSelectedIds(created.map((c) => c.id));
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!snap) return;
      if (e.key === 'Escape') {
        if (commandPaletteOpen) {
          e.preventDefault();
          setCommandPaletteOpen(false);
          return;
        }
        if (modal) {
          e.preventDefault();
          if(modal==='settings'&&dataSettingsBusy.current)return;
          setModal(null);
          return;
        }
        if (magicNote) {
          e.preventDefault();
          setMagicNote(null);
          return;
        }
      }
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (modal || commandPaletteOpen) {
        return;
      }
      const combo = formatEventCombo(e);
      if (!combo) return;
      const bindings = mergeShortcutBindings(shortcutMap);
      const match = bindings.find((b) => b.combo.toLowerCase() === combo.toLowerCase());
      const action: ShortcutActionId | undefined = match?.id;

      if (action === 'undo') {
        e.preventDefault();
        void window.vectrail.undo();
      } else if (action === 'redo') {
        e.preventDefault();
        void window.vectrail.redo();
      } else if (action === 'saveProject') {
        e.preventDefault();
        void window.vectrail.saveProjectDialog(e.shiftKey);
      } else if (action === 'importMedia') {
        e.preventDefault();
        void window.vectrail.importFilesDialog();
      } else if (action === 'exportVideo') {
        e.preventDefault();
        setMagicNote(null);
        setModal('export');
      } else if (action === 'magic') {
        e.preventDefault();
        setMagicNote(null);
        setMagicOpen((v) => !v);
      } else if (action === 'commandPalette') {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
      } else if (action === 'split') {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if (action === 'playPause') {
        e.preventDefault();
        void window.vectrail.setPlaying(!snap.playing);
      } else if (action === 'shuttleReverse') {
        e.preventDefault();
        setShuttleRate((r) => (snap.playing && r < 0 ? Math.max(-4, r * 2) : -1));
        if (!snap.playing) void window.vectrail.setPlaying(true);
      } else if (action === 'shuttlePause') {
        e.preventDefault();
        setShuttleRate(1);
        void window.vectrail.setPlaying(false);
      } else if (action === 'shuttleForward') {
        e.preventDefault();
        setShuttleRate((r) => (snap.playing && r > 0 ? Math.min(4, r * 2) : 1));
        if (!snap.playing) void window.vectrail.setPlaying(true);
      } else if (action === 'stepBack') {
        e.preventDefault();
        void window.vectrail.setPlayhead(Math.max(0, activePlayhead() - 1 / snap.project.fps));
      } else if (action === 'stepForward') {
        e.preventDefault();
        void window.vectrail.setPlayhead(activePlayhead() + 1 / snap.project.fps);
      } else if (action === 'previousEdit') {
        e.preventDefault();
        const prev = nearestEditPoint(snap.project, activePlayhead(), false);
        if (prev !== undefined) void window.vectrail.setPlayhead(prev);
      } else if (action === 'nextEdit') {
        e.preventDefault();
        const next = nearestEditPoint(snap.project, activePlayhead(), true);
        if (next !== undefined) void window.vectrail.setPlayhead(next);
      } else if (action === 'addDissolve') {
        e.preventDefault();
        const curT = activePlayhead();
        mutate((p) => {
          const target =
            (selectedIds.length ? p.clips.find((c) => selectedIds.includes(c.id) && c.kind !== 'audio') : undefined) ??
            p.clips.find((c) => c.kind !== 'audio' && curT >= c.start && curT <= clipEnd(c));
          if (target) target.transitionIn = { kind: 'dissolve', duration: Math.min(0.5, target.duration) };
        });
      } else if (action === 'rippleTrimStart') {
        e.preventDefault();
        const curT = activePlayhead();
        mutate((p) => rippleTrimEdge(p, selectedIds, curT, true));
      } else if (action === 'rippleTrimEnd') {
        e.preventDefault();
        const curT = activePlayhead();
        mutate((p) => rippleTrimEdge(p, selectedIds, curT, false));
      } else if (action === 'closeAllGaps') {
        e.preventDefault();
        mutate((p) => closeAllGaps(p));
      } else if (action === 'markIn') {
        e.preventDefault();
        const curT = activePlayhead();
        mutate((p) => {
          const t = snapFrame(curT, p.fps);
          const out = Math.max(t + 0.1, p.playRange?.out ?? Math.max(t + 1, projectDuration(p)));
          p.playRange = { in: t, out };
        });
      } else if (action === 'markOut') {
        e.preventDefault();
        const curT = activePlayhead();
        mutate((p) => {
          const t = snapFrame(curT, p.fps);
          const inn = Math.min(t - 0.1, p.playRange?.in ?? 0);
          p.playRange = { in: Math.max(0, inn), out: Math.max(0.1, t) };
        });
      } else if (action === 'clearInOut') {
        e.preventDefault();
        mutate((p) => {
          delete p.playRange;
        });
      } else if (action === 'addMarker') {
        e.preventDefault();
        const curT = activePlayhead();
        mutate((p) => {
          if (!p.markers) p.markers = [];
          p.markers.push({ id: newId(), time: curT, name: 'Marker', color: 'orange' });
        });
      } else if (action === 'selectTool') setTool('select');
      else if (action === 'cutTool') setTool('cut');
      else if (action === 'toggleSnap') setSnapping((s) => !s);
      else if (action === 'toggleSticky') setSticky((s) => !s);
      else if (action === 'toggleStrip') setShowStrip((s) => !s);
      else if (action === 'toggleSkim') setSkim((s) => !s);
      else if (action === 'toggleAudioScrub') setAudioScrub((s) => !s);
      else if (action === 'toggleLoop') setLoop((l) => !l);
      else if (action === 'zoomIn') setZoomPx((z) => Math.min(240, z * 1.25));
      else if (action === 'zoomOut') setZoomPx((z) => Math.max(12, z * 0.8));
      else if (action === 'zoomToFit') {
        e.preventDefault();
        handleZoomToFit();
      } else if (action === 'selectAll') {
        e.preventDefault();
        setSelectedIds(snap.project.clips.map((c) => c.id));
      } else if (action === 'copyClips') {
        e.preventDefault();
        handleCopyClips();
      } else if (action === 'cutClips') {
        e.preventDefault();
        handleCutClips();
      } else if (action === 'pasteClips') {
        e.preventDefault();
        handlePasteClips();
      }
      else if (action === 'copyGrade' && selectedClip?.grade) {
        setCopiedGrade(JSON.parse(JSON.stringify(selectedClip.grade)));
      } else if (action === 'pasteGrade' && copiedGrade && selectedClip) {
        mutate((p) => {
          const c = p.clips.find((x) => x.id === selectedClip.id);
          if (c) c.grade = JSON.parse(JSON.stringify(copiedGrade));
        });
      } else if (action === 'deleteClip') {
        handleDeleteSelected(false);
      } else if (action === 'rippleDelete') {
        handleDeleteSelected(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const activeAgentSession =
    agentSessions.find((s) => s.id === activeAgentSessionId) ?? agentSessions[0] ?? null;
  useEffect(()=>{
    if(!homeWorkbench.result&&!homeWorkbench.task)return;
    void window.vectrail.listProjectWorkspaces().then(setAllProjectCards).catch(()=>undefined);
    void window.vectrail.getRecentProjectCards().then(setRecentCards).catch(()=>undefined);
  },[homeWorkbench.result?.workspaceId,homeWorkbench.task?.workspace.workspaceId,homeWorkbench.result?.state]);


  // Viewing an archive must not change the verified live Agent/model or
  // accidentally send its old history. A different binding requires an
  // explicit new conversation via the verified selection.
  useEffect(()=>{
    if(activeExternalSelection){setAgentProvider(activeExternalSelection.provider as AgentProviderId);setAgentModel(activeExternalSelection.model);setAgentEffort(activeAgentSession?.provider===activeExternalSelection.provider&&activeAgentSession?.model===activeExternalSelection.model?activeAgentSession.effort||'':'');}
  },[activeAgentSession?.id,activeExternalSelection?.candidateId,activeExternalSelection?.bindingGeneration]);
  // Actual cursor receipts are presented on the bounded renderer clock.
  const presenceVisible=magicAnimated&&workspaceMode==='agent'&&!agentSidebarCollapsed&&!timelineCollapsed&&setupPresentation==='hidden';
  const cursorProject=previewProjectRef.current??snap?.project;
  cursorInputEnabledRef.current=presenceVisible&&magicAnimated&&!specialist.preview&&!magicPreviewProj;
  const recentCursorDrain=cursorDrainRef.current;
  const drainCurrent=recentCursorDrain&&Date.now()<recentCursorDrain.until&&activeAgentSession?.status==='idle'&&activeAgentSession.id===recentCursorDrain.sessionId&&activeAgentSession.projectKey===recentCursorDrain.projectKey&&activeAgentSession.draft.status==='previewing'&&activeAgentSession.draft.partial===false&&activeAgentSession.draft.runId===recentCursorDrain.operationId&&cursorProject===recentCursorDrain.project&&agentDraftProject===recentCursorDrain.project;
  const cursorOperation=activeAgentSession?.status==='running'?activeAgentSession.activeRunId:drainCurrent?recentCursorDrain.operationId:undefined;
  const cursorContext:DraftCursorContext|undefined=cursorInputEnabledRef.current&&cursorProject?.workspace?.id&&snap?.project.workspace?.id===cursorProject.workspace.id&&activeAgentSession&&cursorOperation
    ?{enabled:true,project:cursorProject,revision:cursorRevisionRef.current,workspaceId:cursorProject.workspace.id,projectKey:activeAgentSession.projectKey,sessionId:activeAgentSession.id,operationId:cursorOperation,...(drainCurrent?{drainingUntil:recentCursorDrain.until}:{})}:undefined;
  const presentedDraft=useDraftCursorPresentation(draftCursorQueue,cursorContext);

  if (!snap) {
    return (
      <div
        className="w-full h-full flex items-center justify-center text-[12px]"
        style={{ background: 'var(--bg)', color: 'var(--text-dim)' }}
      >
        {L('正在启动 Vectrail...', 'Loading Vectrail...')}
      </div>
    );
  }

  const selectedClip = snap.project.clips.find((c) => c.id === selectedIds[0]);
  const displayProject = previewProjectRef.current ?? snap.project;
  const allowPlaybackStrip = canLiftPlaybackStrip(magicAnimated, !!magicThinking, magicShow ? magicShow.kind ?? "magic" : null, !!(modal || commandPaletteOpen || projectDialog || setupPresentation!=='hidden'));
  const validDraftCursor=presentedDraft.presentations[0]?.cursor;
  const toolCursors=presenceVisible?Object.values(Object.fromEntries(specialist.marks.filter(m=>m.scope===(specialist.preview?'draft':'live')&&m.workspaceId===displayProject.workspace?.id&&m.change.kind!=='removed').map(m=>[m.role,{name:({subtitle:'字幕',audio:'音频',motion:'动效',material:'素材'} as const)[m.role],actorRole:m.role,activity:editorToolLabel(m.tool),toolName:m.tool,updatedAt:m.updatedAt??0,workspaceId:m.workspaceId,operationId:m.key,scope:m.scope,phase:'done' as const,targetKind:'clip' as const,clipID:m.change.clipId,trackID:m.change.trackId,time:m.change.start,clipDuration:m.change.end-m.change.start}]))).filter(c=>cursorMatchesProject(c,displayProject)):[];
  const visibleCursor=presenceVisible?(specialist.preview?undefined:validDraftCursor):undefined;


  const changeWorkspaceMode = (nextMode: WorkspaceMode) => {
    setWorkspaceMode(nextMode);
    try {
      localStorage.setItem(WORKSPACE_MODE_KEY, nextMode);
    } catch {
      // ignore
    }
    if (nextMode === 'home') {
      void window.vectrail.getRecentProjectCards().then(setRecentCards);
    void window.vectrail.listProjectWorkspaces().then(setAllProjectCards).catch(()=>undefined);
    }
  };

  const refreshProjectIndex=()=>{void window.vectrail.getRecentProjects().then(setRecentProjects);void window.vectrail.getRecentProjectCards().then(setRecentCards);void window.vectrail.listProjectWorkspaces().then(setAllProjectCards);};
  const projectError=(e:unknown)=>showToast((e instanceof Error?e.message:String(e)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i,''),'error');
  const seekViewer = (time: number) => {
    const t=clampPreviewTime(time, projectDuration(displayProject));
    setSourcePreview(null); setPinnedSource(null); setSkimTime(null);
    livePlayheadRef.current=t; externalSeekEpochRef.current+=1;
    void window.vectrail.setPlayhead(t).catch(projectError);
  };
  const toggleViewerPlay = async () => {
    if (snap.playing) { await window.vectrail.setPlaying(false); return; }
    const duration=projectDuration(displayProject);
    if(duration<=0)return;
    setSourcePreview(null);setPinnedSource(null);setSkimTime(null);
    if(activePlayhead()>=duration)await window.vectrail.setPlayhead(0);
    await window.vectrail.setPlaying(true);
  };

  const openKnownProject=async(fp:string,mode:'agent'|'edit'='agent')=>{
    const next=await window.vectrail.openProjectWorkspace(fp);setSnap(next);refreshProjectIndex();changeWorkspaceMode(mode);return next;
  };
  const openWorkbenchProject=async(workspaceId:string,sessionId?:string,reviewTaskId?:string,homeId?:string)=>{
    if(homeId&&homeWorkbench.session?.id!==homeId)throw Error(L('小 V 会话已切换，请重新选择项目。','The Little V conversation changed; select the project again.'));
    const cards=await window.vectrail.listProjectWorkspaces();setAllProjectCards(cards);
    const matches=cards.filter(c=>c.exists&&c.workspaceId===workspaceId);
    if(matches.length!==1)throw Error(L('关联项目不可用或存在重复标识，请在项目列表明确打开。','Linked project unavailable or identity ambiguous; open it explicitly from Projects.'));
    const card=matches[0];
    const current=await window.vectrail.getSnapshot();
    const samePath=(a?:string,b?:string)=>!!a&&!!b&&(/^[a-z]:/i.test(a)?a.replace(/\\/g,'/').toLowerCase()===b.replace(/\\/g,'/').toLowerCase():a===b);
    if(reviewTaskId){
      const task=await window.vectrail.workbenchGetTask(reviewTaskId);
      const active=await window.vectrail.workbenchGetActive();
      if(active?.phase!=='review'||active.taskId!==reviewTaskId||task?.workspace.workspaceId!==workspaceId||task.sessionId!==sessionId||!samePath(current.filePath,card.filePath))
        throw Error(L('草稿已变化或项目不匹配，请返回小 V 刷新。','The draft or project changed; return to Little V.'));
      const linked= await window.vectrail.agentGetSession(task.sessionId);
      if(!linked||linked.id!==task.sessionId)throw Error(L('原剪辑会话不可用，不能审阅。','The original editing session is unavailable; cannot review.'));
      const draft=await window.vectrail.workbenchGetDraftPreview(reviewTaskId);
      if(!draft)throw Error(L('当前草稿不可预览，不能提交。','The draft is not available to preview.'));
      setSnap(current);setAgentDraftProject(draft);
      setAgentSessions(prev=>[linked,...prev.filter(s=>s.id!==linked.id)]);setActiveAgentSessionId(linked.id);
    }else{
      // Do not reopen an already-current project just to navigate from its
      // supervisor task card. A different project still uses native idle/dirty checks.
      if(!samePath(current.filePath,card.filePath)){
        const next=await window.vectrail.openProjectWorkspace(card.filePath);setSnap(next);refreshProjectIndex();
      }else setSnap(current);
      if(sessionId){
        if(!homeId)throw Error(L('缺少小 V 会话标识，不能替换原项目导演。','Missing Little V conversation; cannot replace the original director.'));
        const linked=await window.vectrail.workbenchGetLinkedProjectSession(homeId,workspaceId);
        if(!linked||linked.id!==sessionId)throw Error(L('原项目导演会话暂不可用，不会创建替代会话。','The original director conversation is unavailable. No replacement is created.'));
        setAgentSessions(prev=>[linked,...prev.filter(s=>s.id!==linked.id)]);setActiveAgentSessionId(linked.id);
      }
    }
    setAgentSidebarCollapsed(false);setTimelineCollapsed(false);changeWorkspaceMode('agent');
  };
  const resolveWorkbenchDraft=async(sid:string,decision:'commit'|'commit-save'|'discard')=>{
    if(homeWorkbench.active?.phase==='review'&&homeWorkbench.task?.sessionId===sid){
      if(await homeWorkbench.review(decision)){
        setSnap(await window.vectrail.getSnapshot());setAgentDraftProject(null);refreshProjectIndex();
      }
      return;
    }
    if(homeWorkbench.busy){showToast(L('请先在工作台处理当前任务。','Resolve the current Workbench task first.'),'info');return;}
    const res=decision==='commit-save'?await window.vectrail.agentCommitSaveDraft(sid):decision==='commit'?await window.vectrail.agentCommitDraft(sid):await window.vectrail.agentDiscardDraft(sid);
    setSnap(res.snapshot);if(res.ok)setAgentDraftProject(null);showToast(res.message);
  };
  const editProjectName=(card:RecentProjectCard)=>{
    void window.vectrail.resolveProjectWorkspace(card.filePath).then(ref=>setProjectDialog({kind:'rename',card:{...card,title:ref.displayName,workspaceId:ref.workspaceId,revision:ref.revision}})).catch(projectError);
  };

  const prepareAutoEdit = () => {setAgentSuggestion('Make a beat-synced highlight cut.'); changeWorkspaceMode('agent');};

  const refreshAgentProvider = (prov: AgentProviderId) => {
    setDiscoveringProvider(prov);
    void window.vectrail
      .agentDiscoverProvider(prov, true)
      .then((st) => setAgentProviderStatuses((prev) => ({ ...prev, [prov]: st })))
      .finally(() => setDiscoveringProvider((cur) => (cur === prov ? null : cur)));
  };

  const refreshAgentConnectorState = () => {
    void window.vectrail
      .agentGetConnectorState()
      .then((st) => {
        setAgentConnectorEnabled(st.enabled);
        if (st.enabled) {
          setDiscoveringProvider(agentProvider);
          void window.vectrail
            .agentDiscoverAll(true)
            .then(setAgentProviderStatuses)
            .catch(() => undefined)
            .finally(() => setDiscoveringProvider(null));
        }
      })
      .catch(() => undefined);
  };

  const selectAgentProvider = (p: AgentProviderId) => {
    if (p === 'local' || p === 'cloud') {setRevisitAgentSetup(true);return;}
    setAgentProvider(p);
    let savedModel = '';
    let savedEffort = '';
    try {
      savedModel = (JSON.parse(localStorage.getItem('vectrail.agentModel.byProvider') || '{}') as Record<string, string>)[p] || '';
      savedEffort = (JSON.parse(localStorage.getItem('vectrail.agentEffort.byProvider') || '{}') as Record<string, string>)[p] || '';
    } catch {
      // ignore
    }
    setAgentModel(savedModel);
    setAgentEffort(savedEffort);
    try {
      localStorage.setItem('vectrail.agentProvider.v1', p);
    } catch {
      // ignore
    }
    if (!agentProviderStatuses[p]) refreshAgentProvider(p);
  };

  const handleAgentNewSession = async () => {
    if(showAgentSetup){setRevisitAgentSetup(true);return;}
    if (!agentSelectionReady(agentProvider, agentProviderStatuses, agentModel, agentConnectorEnabled)) { showToast(L('请先选择可用模型。','Choose an available model first.'), 'info'); return; }
    try {
      const created = await window.vectrail.agentCreateSession(agentProvider, agentModel || undefined, agentEffort || undefined);
      setActiveAgentSessionId(created.id);
    } catch(err) { showToast(err instanceof Error ? err.message : String(err), 'error'); }
  };

  const handleAgentSendTurn = async (promptText: string, attachments: AgentAttachment[],composerAttachments?:ComposerTurnAttachments):Promise<boolean> => {
    if(showAgentSetup){setRevisitAgentSetup(true);return false;}
    if (agentProvider === 'local' || agentProvider === 'cloud' || activeAgentSession?.provider === 'local' || activeAgentSession?.provider === 'cloud') { showToast(L('旧本地会话仅供查看，请选择模型后新建会话。','Choose a model and start a new chat; retired Local history is read-only.'), 'info'); return false; }
    try {
      let sid = activeAgentSession?.id;
      if (sid && activeAgentSession && (activeAgentSession.provider !== agentProvider || activeAgentSession.model !== agentModel)) {
        showToast(L('Agent 或模型已改变，请明确新建会话。原会话仍保留。','Agent or model changed; start a new conversation explicitly. The previous conversation is retained.'),'info');return false;
      }
      if (!sid) {
        const created = await window.vectrail.agentCreateSession(agentProvider, agentModel || undefined, agentEffort || undefined);
        sid = created.id;
        setActiveAgentSessionId(created.id);
      }
      await window.vectrail.agentSendTurn({
        sessionId: sid,
        provider: agentProvider,
        prompt: promptText,
        selectedClipIds: selectedIds,
        attachments,
        ...(composerAttachments?{composerAttachments}:{}),
        model: agentModel || undefined,
        effort: agentEffort || undefined,
        reviewBeforeCommit: agentReviewBeforeCommit,
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(msg.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, ''), 'error');
      return false;
    }
  };

  const handleAgentResultRef = (ref: AgentResultRef) => {
    if (ref.kind === 'clip' && ref.id) {
      setSelectedIds([ref.id]);
      setResourceReveal({ clipId: ref.id });
      setTimelineCollapsed(false);
      if (ref.time !== undefined) void window.vectrail.setPlayhead(ref.time);
    } else if (ref.kind === 'asset' && ref.id) {
      const asset = displayProject.assets.find((a) => a.id === ref.id);
      if (asset) setPinnedSource({ asset, time: 0 });
      if (workspaceMode === 'agent') setAgentMediaOpen(true);
    } else if (ref.time !== undefined) {
      void window.vectrail.setPlayhead(ref.time);
    }
  };

  // Watch mode is a view preference, not a different project or renderer.
  // Keep manual drawer choices while watching and restore them on return.
  const agentTimelineVisible = !agentSidebarCollapsed && !timelineCollapsed;
  const mediaDrawerVisible = !agentSidebarCollapsed && agentMediaOpen;
  const inspectorDrawerVisible = !agentSidebarCollapsed && (agentInspectorOpen || Boolean(resourceOpen && resourceSelection));
  const allAgentEditPanelsOpen = mediaDrawerVisible && agentInspectorOpen && agentTimelineVisible;
  const immersivePreview = agentSidebarCollapsed;
  const agentTimelineHeight = Math.min(layout.timelineH,260,Math.max(150,Math.floor(window.innerHeight*.38)));
  const toggleAgentWatchMode = () => {
    setAgentSidebarCollapsed(v=>!v);
    // Returning from watching always restores the core creation timeline.
    setTimelineCollapsed(false);
  };
  // Also invoked by the focused TitleBar menu (btn-agent-toggle-all-panels).
  const toggleAllAgentEditPanels = () => {
    if (allAgentEditPanelsOpen) {
      setAgentMediaOpen(false);
      setAgentInspectorOpen(false);
      // Close only the optional professional drawers. The creation
      // timeline is now part of the base editing/Agent experience.
      if(resourceOpen&&!resourceBusy)closeResourceBrowser();
      setTimelineCollapsed(false);
    } else {
      setAgentSidebarCollapsed(false);
      setAgentMediaOpen(true);
      setAgentInspectorOpen(true);
      setTimelineCollapsed(false);
    }
  };

  const workerNameFor = (b: MagicBackend): string =>
    b === 'claude' ? 'Claude' : b === 'codex' ? 'Codex' : b === 'cloud' ? 'Cloud AI' : 'Local';

  const toggleAgentPreviewSide = () => {
    setAgentPreviewLeft((v) => {
      const next = !v;
      try {
        localStorage.setItem('vectrail.agentPreviewLeft', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleStopMagic = () => {
    if (magicShow?.kind === 'replay') {
      magicPhaseRef.current = 'idle';
      setMagicThinking(null);
      setMagicShow(null);
      setMagicPreviewProj(null);
      void finishReplayShow(false, 'Replay cancelled.');
      return;
    }
    const rid = activeMagicRunIdRef.current;
    activeMagicRunIdRef.current = null;
    magicPhaseRef.current = 'idle';
    if (rid) void window.vectrail.cancelMagic(rid);
    if (rid) {
      setMagicRecords((prev) =>
        prev.map((rec) =>
          rec.id === rid && rec.status === 'running'
            ? {
                ...rec,
                status: 'cancelled',
                finishedAt: Date.now(),
                summary: rec.summary || 'Stopped.',
                steps: rec.steps.map((s) => (s.status === 'running' ? { ...s, status: 'error' } : s)),
              }
            : rec
        )
      );
    }
    setMagicThinking(null);
    setMagicShow(null);
    setMagicPreviewProj(null);
  };

  const handleRunMagic = async (
    promptText: string,
    backend: MagicBackend,
    options?: { model?: string; effort?: string }
  ) => {
    if (backend === 'local') { changeWorkspaceMode('agent'); return; }
    const runId = `magic-${Date.now()}`;
    const startedAt = Date.now();
    activeMagicRunIdRef.current = runId;
    magicPhaseRef.current = 'thinking';
    const worker = workerNameFor(backend);
    setMagicBackend(backend);
    saveMagicTab(backend);
    setMagicOpen(true);
    setMagicPanelTab('activity');
    setMagicNote(null);
    setMagicPrompt('');
    setMagicRecords((prev) =>
      [
        {
          id: runId,
          backend,
          worker,
          detail: [options?.model, options?.effort].filter(Boolean).join(' · ') || undefined,
          prompt: promptText.trim(),
          startedAt,
          status: 'running' as const,
          steps: [],
        },
        ...prev,
      ].slice(0, 40)
    );
    setMagicThinking({ runId, stage: 'looking', worker, status: 'Looking at media' });

    try {
      const res = await window.vectrail.runMagic(promptText, backend, selectedIds, runId, options);
      if (activeMagicRunIdRef.current !== runId || res.cancelled) {
        magicPhaseRef.current = 'idle';
        setMagicThinking(null);
        setMagicRecords((prev) =>
          prev.map((rec) =>
            rec.id === runId
              ? {
                  ...rec,
                  status: 'cancelled',
                  finishedAt: Date.now(),
                  durationMs: res.durationMs ?? Date.now() - startedAt,
                  detail: res.detail ?? rec.detail,
                  summary: res.summary || 'Stopped.',
                  steps: res.processSteps?.length ? res.processSteps : rec.steps,
                }
              : rec
          )
        );
        return;
      }
      magicPhaseRef.current = res.changed && res.beforeProject && res.afterProject ? 'showing' : 'idle';
      setMagicThinking(null);
      if (res.changed && res.beforeProject && res.afterProject) {
        setMagicRecords((prev) =>
          prev.map((rec) =>
            rec.id === runId
              ? {
                  ...rec,
                  detail: res.detail ?? rec.detail,
                  durationMs: res.durationMs,
                  summary: res.summary,
                  changed: true,
                  steps: res.processSteps?.length ? res.processSteps : rec.steps,
                }
              : rec
          )
        );
        const dur = Math.max(4, projectDuration(res.afterProject));
        const avail = Math.max(400, window.innerWidth - 110);
        setZoomPx(Math.min(200, Math.max(14, avail / dur)));
        const choreography = buildMagicPlan(res.beforeProject, res.afterProject, res.worker ?? worker);
        setMagicPreviewProj(res.beforeProject);
        setMagicShow({
          runId,
          choreography,
          summary: res.summary,
          detail: res.detail ?? '',
          worker: res.worker ?? worker,
          prompt: promptText,
          tab: backend,
          changed: true,
        });
      } else {
        activeMagicRunIdRef.current = null;
        setMagicRecords((prev) =>
          prev.map((rec) =>
            rec.id === runId
              ? {
                  ...rec,
                  status: res.ok ? 'done' : 'error',
                  finishedAt: Date.now(),
                  durationMs: res.durationMs ?? Date.now() - startedAt,
                  detail: res.detail ?? rec.detail,
                  summary: res.summary,
                  changed: Boolean(res.changed),
                  steps: res.processSteps?.length ? res.processSteps : rec.steps,
                }
              : rec
          )
        );
        setMagicNote({
          worker: res.worker ?? worker,
          detail: res.detail,
          summary: res.summary,
          changed: Boolean(res.changed),
        });
      }
    } catch (err) {
      if (activeMagicRunIdRef.current === runId) {
        activeMagicRunIdRef.current = null;
        magicPhaseRef.current = 'idle';
        setMagicThinking(null);
        setMagicShow(null);
        setMagicPreviewProj(null);
        const rawErr = err instanceof Error ? err.message : String(err);
        const cleanErr = rawErr.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim();
        setMagicRecords((prev) =>
          prev.map((rec) =>
            rec.id === runId
              ? {
                  ...rec,
                  status: 'error',
                  finishedAt: Date.now(),
                  durationMs: Date.now() - startedAt,
                  summary: cleanErr || 'Magic edit failed.',
                  steps: rec.steps.map((s) => (s.status === 'running' ? { ...s, status: 'error' } : s)),
                }
              : rec
          )
        );
        setMagicNote({
          worker,
          summary: cleanErr || 'Magic edit failed.',
          changed: false,
        });
      }
    }
  };

  const finishReplayShow = async (ok: boolean, error?: string) => {
    const meta = replayRecordRef.current;
    replayRecordRef.current = null;
    if (!meta) {
      await window.vectrail.notifyReplayFinished({ ok, error });
      return;
    }
    const capture = await Promise.race([
      window.vectrail.stopReplayCapture(meta.importResult),
      new Promise<ReplayCaptureResult>((resolve) =>
        window.setTimeout(
          () => resolve({ ok: false, frames: 0, durationSec: 0, error: 'Capture stop timed out.' }),
          8000
        )
      ),
    ]).catch(
      (err: unknown): ReplayCaptureResult => ({
        ok: false,
        frames: 0,
        durationSec: 0,
        error: err instanceof Error ? err.message : String(err),
      })
    );
    if (capture.ok && capture.filePath) {
      showToast(
        meta.importResult
          ? `回放已录制并导入：${capture.filePath}`
          : `回放已录制：${capture.filePath}`,
        'info'
      );
    } else if (ok) {
      showToast(`录制失败：${capture.error || '未知错误'}`, 'error');
    }
    await window.vectrail.notifyReplayFinished({
      ok: ok && capture.ok,
      error: error ?? capture.error,
      capture,
    });
  };

  const startReplay = async (req: ReplayRequest, importResult = false) => {
    if (req.requestId) {
      if (handledReplayIdsRef.current.has(req.requestId)) return;
      handledReplayIdsRef.current.add(req.requestId);
      if (handledReplayIdsRef.current.size > 60) {
        const first = handledReplayIdsRef.current.values().next().value;
        if (first) handledReplayIdsRef.current.delete(first);
      }
    }
    if (magicPhaseRef.current !== 'idle') {
      await window.vectrail.notifyReplayFinished({
        ok: false,
        error: 'Another Magic run or replay is already active.',
      });
      showToast(L('已有剪辑或回放正在进行', 'A Magic run or replay is already active'), 'error');
      return;
    }
    const pair = await window.vectrail.getReplayPair(req.fromIndex, req.toIndex);
    (window as unknown as { __replayStage?: string }).__replayStage = 'pair';
    if (!pair || !pair.entries.length) {
      await window.vectrail.notifyReplayFinished({ ok: false, error: 'No action history to replay.' });
      showToast(L('没有可回放的操作记录', 'No action history to replay'), 'error');
      return;
    }
    const choreography = buildReplayPlan(pair.before, pair.after, pair.entries, req.speed || 1.5);
    (window as unknown as { __replayStage?: string }).__replayStage = 'plan';
    if (!choreography.steps.length) {
      await window.vectrail.notifyReplayFinished({
        ok: false,
        error: 'Selected actions produced no visible diff.',
      });
      showToast(L('所选操作没有可见的改动', 'Selected actions produced no visible diff'), 'error');
      return;
    }
    const record = req.record && magicAnimatedRef.current;
    if (req.record && !record) {
      showToast(L('动画已关闭，本次仅回放不录制', 'Animations are off; replaying without recording'), 'error');
    }
    let captureStarted = record;
    if (record) {
      try {
        await Promise.race([
          window.vectrail.startReplayCapture(30).then(() => true),
          new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), 4000)),
        ]).then((started) => {
          if (!started) {
            captureStarted = false;
            console.warn('[Vectrail] replay capture did not start within 4s; replaying without recording');
            replayRecordRef.current = null;
          }
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await window.vectrail.notifyReplayFinished({ ok: false, error: message });
        showToast(L('启动录制失败：', 'Failed to start capture: ') + message, 'error');
        return;
      }
    }
    replayRecordRef.current = captureStarted ? { importResult } : null;
    (window as unknown as { __replayStage?: string }).__replayStage = 'showing';
    magicPhaseRef.current = 'showing';
    setMagicPanelTab('activity');
    setMagicShow({
      kind: 'replay',
      choreography,
      summary: `Action Replay · ${pair.entries.length} ${L('步', 'steps')}`,
      detail: `${Math.round(choreography.totalDurationMs)} ms`,
      worker: 'Action Replay',
      prompt: '',
      tab: 'activity',
      changed: false,
    });
  };
  startReplayRef.current = startReplay;

  const handleMagicShowComplete = (session: MagicShowSession) => {
    if (session.kind === 'replay') {
      (window as unknown as { __replayStage?: string }).__replayStage = 'complete';
      activeMagicRunIdRef.current = null;
      magicPhaseRef.current = 'idle';
      setMagicThinking(null);
      setMagicShow(null);
      setMagicPreviewProj(null);
      void finishReplayShow(true);
      return;
    }
    activeMagicRunIdRef.current = null;
    magicPhaseRef.current = 'idle';
    setMagicThinking(null);
    setMagicShow(null);
    setMagicPreviewProj(null);
    if (session.runId) {
      setMagicRecords((prev) =>
        prev.map((rec) =>
          rec.id === session.runId
            ? {
                ...rec,
                status: 'done',
                finishedAt: Date.now(),
                detail: session.detail || rec.detail,
                summary: session.summary,
                changed: session.changed,
              }
            : rec
        )
      );
    }
    void window.vectrail.commitMagic(session.choreography.after, session.prompt, session.tab).then((nextSnap) => {
      setSnap(nextSnap);
      void window.vectrail.setPlayhead(0);
      setMagicNote({
        worker: session.worker,
        detail: session.detail,
        summary: session.summary,
        changed: session.changed,
      });
    });
  };

  const activeMagicStatus = magicShow
    ? { worker: magicShow.worker, stage: 'editing' as const, status: 'Editing' }
    : magicThinking
    ? { worker: magicThinking.worker, stage: magicThinking.stage, status: magicThinking.status }
    : null;

  const selectResource = (preset: ResourcePreset | null) => {
    setResourceError('');
    setResourceSelection(prev => preset ? (prev?.preset.id === preset.id ? prev : { preset, values: createResourceValues(preset) }) : null);
    if (preset && snap.playing) void window.vectrail.setPlaying(false);
  };
  const closeResourceBrowser = () => {
    setResourceOpen(false);
    setAppliedResource(null);
    selectResource(null);
  };
  const revealResourceClip = (clipId: string) => {
    setSelectedIds([clipId]);
    setResourceReveal({ clipId });
  };
  const applySelectedResource = async () => {
    if (!resourceSelection || resourceApplyLock.current) return;
    resourceApplyLock.current = true;
    setResourceBusy(true);
    setResourceError('');
    try {
      const { preset, values } = resourceSelection;
      const result = await applyResourcePreset(preset, values, locale === 'zh', selectedIds);
      setSnap(result.snapshot);
      const clip = result.snapshot.project.clips.find(c => c.id === result.clipId);
      if (clip) revealResourceClip(clip.id);
      setAppliedResource({
        title: L(preset.titleZh, preset.titleEn),
        result: clip ? formatTimecode(clip.start, result.snapshot.project.fps)
          : preset.category === 'caption' ? L('已更新项目字幕样式', 'Project caption style updated')
          : L('已更新项目', 'Project updated'),
        clipId: clip?.id,
      });
      selectResource(null);
    } catch (err) { setResourceError(err instanceof Error ? err.message : String(err)); }
    finally { resourceApplyLock.current = false; setResourceBusy(false); }
  };

  const startSplitDrag = (axis: 'library' | 'inspector' | 'magic' | 'timeline', e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const init = { ...layout };
    const onMove = (ev: MouseEvent) => {
      if (axis === 'library') {
        setLayout((prev) =>
          clampLayout({ ...prev, libraryW: init.libraryW + (ev.clientX - startX) }, window.innerWidth, window.innerHeight, magicOpen)
        );
      } else if (axis === 'inspector') {
        setLayout((prev) =>
          clampLayout({ ...prev, inspectorW: init.inspectorW - (ev.clientX - startX) }, window.innerWidth, window.innerHeight, magicOpen)
        );
      } else if (axis === 'magic') {
        setLayout((prev) =>
          clampLayout({ ...prev, magicW: init.magicW - (ev.clientX - startX) }, window.innerWidth, window.innerHeight, true)
        );
      } else {
        setLayout((prev) =>
          clampLayout({ ...prev, timelineH: init.timelineH - (ev.clientY - startY) }, window.innerWidth, window.innerHeight, magicOpen)
        );
      }
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const commandPaletteItems: CommandPaletteItem[] = [
    { id: 'play-pause', category: L('播放', 'Playback'), label: L('播放 / 暂停', 'Play / Pause'), shortcut: 'Space', run: () => void window.vectrail.setPlaying(!snap.playing) },
    { id: 'seek-start', category: L('播放', 'Playback'), label: L('跳到时间线开头', 'Go to Timeline Start'), run: () => void window.vectrail.setPlayhead(0) },
    { id: 'seek-end', category: L('播放', 'Playback'), label: L('跳到时间线末尾', 'Go to Timeline End'), run: () => void window.vectrail.setPlayhead(projectDuration(snap.project)) },
    { id: 'split', category: L('时间线', 'Timeline'), label: L('在播放头分割片段', 'Split Clip at Playhead'), shortcut: 'S', run: handleSplitAtPlayhead },
    { id: 'add-text', category: L('时间线', 'Timeline'), label: L('添加文字标题', 'Add Title Clip'), run: handleAddText },
    { id: 'add-solid', category: L('时间线', 'Timeline'), label: L('添加纯色图层', 'Add Solid Clip'), run: handleAddSolid },
    { id: 'add-marker', category: L('时间线', 'Timeline'), label: L('添加时间线标记', 'Add Timeline Marker'), shortcut: 'M', run: () => mutate((p) => { if (!p.markers) p.markers = []; p.markers.push({ id: newId(), time: activePlayhead(), name: 'Marker', color: 'orange' }); }) },
    { id: 'close-gaps', category: L('时间线', 'Timeline'), label: L('清除所有空隙', 'Close All Gaps'), shortcut: 'Alt+G', run: () => mutate((p) => closeAllGaps(p)) },
    { id: 'even-levels', category: L('音频', 'Audio'), label: L('均衡所有音量电平', 'Even Audio Levels'), run: () => mutate((p) => evenOutAudioLevels(p)) },
    { id: 'zoom-fit', category: L('时间线', 'Timeline'), label: L('时间线适应全长', 'Zoom Timeline to Fit'), shortcut: 'Shift+Z', run: handleZoomToFit },
    { id: 'toggle-snap', category: L('时间线', 'Timeline'), label: L('切换磁性吸附', 'Toggle Snapping'), shortcut: 'N', run: () => setSnapping((s) => !s) },
    { id: 'toggle-sticky', category: L('时间线', 'Timeline'), label: L('切换波纹跟随', 'Toggle Sticky Edges'), shortcut: 'R', run: () => setSticky((s) => !s) },
    { id: 'tool-select', category: L('工具', 'Tools'), label: L('切换选择工具', 'Use Select Tool'), shortcut: 'V', run: () => setTool('select') },
    { id: 'tool-cut', category: L('工具', 'Tools'), label: L('切换剃刀分割工具', 'Use Blade Cut Tool'), shortcut: 'C', run: () => setTool('cut') },
    { id: 'undo', category: L('历史', 'History'), label: L('撤销上一步', 'Undo Last Action'), shortcut: 'Ctrl+Z', run: () => void window.vectrail.undo() },
    { id: 'redo', category: L('历史', 'History'), label: L('重做', 'Redo'), shortcut: 'Ctrl+Shift+Z', run: () => void window.vectrail.redo() },
    { id: 'import', category: L('项目', 'Project'), label: L('导入媒体文件', 'Import Media'), shortcut: 'Ctrl+I', run: () => void window.vectrail.importFilesDialog() },
    { id: 'save', category: L('项目', 'Project'), label: L('保存项目', 'Save Project'), shortcut: 'Ctrl+S', run: () => void window.vectrail.saveProjectDialog(false) },
    { id: 'export', category: L('项目', 'Project'), label: L('导出视频 / 工程', 'Export Video / NLE'), shortcut: 'Ctrl+E', run: () => setModal('export') },
    { id: 'magic', category: 'AI', label: L('打开 / 收起 Magic 工作台', 'Toggle Magic AI Studio'), shortcut: 'Ctrl+K', run: () => setMagicOpen((v) => !v) },
    { id: 'mode-home', category: L('工作区', 'Workspace'), label: L('切换到项目主页', 'Switch to Workspace Home'), run: () => changeWorkspaceMode('home') },
    { id: 'mode-agent', category: L('工作区', 'Workspace'), label: L('切换到 Agent 剪辑模式', 'Switch to Agent Editing Mode'), run: () => changeWorkspaceMode('agent') },
    { id: 'mode-edit', category: L('工作区', 'Workspace'), label: L('切换到普通时间线剪辑', 'Switch to Timeline Edit Mode'), run: () => changeWorkspaceMode('edit') },
    { id: 'magic-templates', category: 'AI', label: L('打开 Magic 模板配方库', 'Open Magic Templates Studio'), run: () => { setMagicPanelTab('templates'); setMagicOpen(true); } },
    { id: 'rembg', category: 'AI', label: L('打开 AI 智能人像抠图 (rembg)', 'Open AI Portrait Cutout (rembg)'), run: () => setModal('rembg') },
    { id: 'highlights', category: 'AI', label: L('打开高光拆条插件', 'Open Highlight Clipper'), run: () => setModal('highlights') },
    { id: 'dubbing', category: 'AI', label: L('打开 AI 配音与译制', 'Open Voiceover & Dubbing'), run: () => setModal('dubbing') },
    { id: 'marketplace', category: L('插件', 'Plugins'), label: L('打开插件市场', 'Open Plugin Marketplace'), run: () => { void window.vectrail.listPlugins().then(setPlugins); setModal('marketplace'); } },
    { id: 'settings', category: L('设置', 'Settings'), label: L('打开设置与 MCP 配置', 'Open Settings & MCP'), run: () => setModal('settings') },
    { id: 'tab-clip', category: L('检查器', 'Inspector'), label: L('检查器：切换到片段标签', 'Inspector: Switch to Clip Tab'), run: () => setInspectorTab('clip') },
    { id: 'tab-sequence', category: L('检查器', 'Inspector'), label: L('检查器：切换到序列标签', 'Inspector: Switch to Sequence Tab'), run: () => setInspectorTab('sequence') },
    { id: 'tab-transcript', category: L('检查器', 'Inspector'), label: L('检查器：切换到文稿标签', 'Inspector: Switch to Text/Transcript Tab'), run: () => setInspectorTab('transcript') },
    { id: 'toggle-theme', category: L('外观', 'View'), label: L('切换深色 / 浅色主题', 'Toggle Light / Dark Theme'), run: toggleLightDark },
    { id: 'toggle-locale', category: L('外观', 'View'), label: L('切换中英文界面', 'Switch Language (ZH/EN)'), run: toggleLocale },
    ...displayProject.clips.slice(0, 60).map((c) => {
      const tr = trackLabel(displayProject, c.trackID);
      const nm = clipName(displayProject, c);
      return {
        id: `clip-${c.id}`,
        category: tr,
        label: L(`选中片段: ${nm} (${c.start.toFixed(2)}s)`, `Select Clip: ${nm} (${c.start.toFixed(2)}s)`),
        keywords: `${tr} ${c.kind} ${c.id}`,
        run: () => {
          setSelectedIds([c.id]);
          setInspectorTab('clip');
          void window.vectrail.setPlayhead(c.start);
        },
      };
    }),
  ];

  return (
    <div
      data-testid="vectrail-app"
      className="w-full h-full flex flex-col relative"
      onDragOver={(e) => {
        e.preventDefault();
        setDropActive(true);
      }}
      onDragLeave={() => setDropActive(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDropActive(false);
        const paths: string[] = [];
        for (const f of Array.from(e.dataTransfer.files)) {
          const p = (f as File & { path?: string }).path;
          if (p) paths.push(p);
        }
        const projFile = paths.find((fp) => /\.(vectrail|editroom)$/i.test(fp));
        if (projFile) {
          void window.vectrail.openProjectPath(projFile).then(next=>{setSnap(next);refreshProjectIndex();}).catch(projectError);
        } else if (paths.length) {
          void window.vectrail.importPaths(paths);
        }
      }}
    >
      <TitleBar
        title={snap.title}
        isDirty={snap.isDirty}
        canUndo={snap.canUndo}
        canRedo={snap.canRedo}
        exportsList={snap.exports}
        mcpRunning={mcpRunning}
        isLightTheme={THEMES[theme].isLight}
        workspaceMode={workspaceMode}
        onChangeWorkspaceMode={changeWorkspaceMode}
        magicOpen={magicOpen}
        magicBackend={magicBackend}
        magicStatus={activeMagicStatus}
        actionHistory={snap.actionHistory}
        replayCapture={snap.replayCapture}
        replayBusy={magicShow?.kind === 'replay'}
        recentProjects={recentProjects}
        onNew={() => setProjectDialog({kind:'create',mode:workspaceMode==='edit'?'edit':'agent'})}
        onOpen={() => void window.vectrail.openProjectDialog().then(next=>{setSnap(next);refreshProjectIndex();}).catch(projectError)}
        onOpenRecent={fp => void openKnownProject(fp,workspaceMode==='edit'?'edit':'agent').catch(projectError)}
        onClearRecents={() => void window.vectrail.clearRecentProjects().then(setRecentProjects)}
        onSave={() =>
          void window.vectrail.saveProjectDialog(false).then(() => {
            void window.vectrail.getRecentProjects().then(setRecentProjects);
            void window.vectrail.getRecentProjectCards().then(setRecentCards);
    void window.vectrail.listProjectWorkspaces().then(setAllProjectCards).catch(()=>undefined);
          })
        }
        onSaveAs={() => void window.vectrail.saveProjectDialog(true).then(() => {
          void window.vectrail.getRecentProjects().then(setRecentProjects);
          void window.vectrail.getRecentProjectCards().then(setRecentCards);
    void window.vectrail.listProjectWorkspaces().then(setAllProjectCards).catch(()=>undefined);
        })}
        onToggleProfessional={toggleAllAgentEditPanels}
        professionalOpen={allAgentEditPanelsOpen}
        onImport={() => void window.vectrail.importFilesDialog()}
        onUndo={() => void window.vectrail.undo()}
        onRedo={() => void window.vectrail.redo()}
        onUndoTo={(index) => {
          void window.vectrail.undoTo(index).then((next) => {
            setSnap(next);
            showToast(L(`已撤回至第 ${index + 1} 步之前`, `Undone back to before step ${index + 1}`));
          });
        }}
        onReplayActions={(from, to, opts) => {
          void startReplay(
            { fromIndex: from, toIndex: to, speed: 1.5, record: opts.record },
            opts.importResult
          );
        }}
        onOpenMagic={() => {
          setMagicNote(null);
          if (workspaceMode === 'home') {
            changeWorkspaceMode('agent');
            return;
          }
          if (activeMagicStatus && !magicOpen) {
            setMagicPanelTab('activity');
          }
          setMagicOpen((v) => !v);
        }}
        onStopMagic={handleStopMagic}
        onOpenExport={() => {
          setMagicNote(null);
          setModal('export');
        }}
        onOpenSettings={() => {
          setMagicNote(null);
          setModal('settings');
        }}
        onOpenMarketplace={() => {
          setMagicNote(null);
          void window.vectrail.listPlugins().then(setPlugins);
          setModal('marketplace');
        }}
        onOpenCommandPalette={() => {
          setMagicNote(null);
          setCommandPaletteOpen(true);
        }}
        onToggleLightDark={toggleLightDark}
        onCancelExport={(id) => void window.vectrail.cancelExport(id)}
        onShowExportInExplorer={(file) => void window.vectrail.showInExplorer(file)}
      />

      {ffmpegStatus && !ffmpegStatus.available && !ffmpegBannerDismissed && (
        <div
          className="px-3 py-1.5 flex items-center justify-between gap-3 text-[11px] shrink-0"
          style={{
            background: THEMES[theme].isLight ? '#FFF1EC' : '#2A1812',
            borderBottom: '1px solid rgba(255, 74, 28, 0.35)',
            color: THEMES[theme].isLight ? '#7A2714' : '#FFD8CC',
          }}
        >
          <span>
            {L(
              '未检测到 FFmpeg：缩略图、代理播放、Whisper 字幕与 MP4 导出均依赖 FFmpeg。',
              'FFmpeg was not detected on PATH. Thumbnails, proxy playback, Whisper captions, and MP4 export require FFmpeg.'
            )}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {ffmpegStatus.canWinget && (
              <button
                disabled={ffmpegInstalling}
                onClick={async () => {
                  setFfmpegInstalling(true);
                  try {
                    const res = await window.vectrail.installFfmpeg();
                    setFfmpegStatus(res.status);
                    showToast(res.message, res.ok ? 'info' : 'error');
                  } finally {
                    setFfmpegInstalling(false);
                  }
                }}
                className="px-2.5 py-0.5 rounded font-semibold"
                style={{ background: 'var(--accent)', color: '#FFFFFF' }}
              >
                {ffmpegInstalling
                  ? L('正在安装 FFmpeg...', 'Installing FFmpeg...')
                  : L('WinGet 一键安装', 'Install via WinGet')}
              </button>
            )}
            <button
              onClick={() => setModal('settings')}
              className="px-2 py-0.5 rounded"
              style={{
                background: THEMES[theme].isLight ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.1)',
                color: THEMES[theme].isLight ? '#7A2714' : '#FFFFFF',
              }}
            >
              {L('依赖源设置', 'Dependency Sources')}
            </button>
            <button
              onClick={() => setFfmpegBannerDismissed(true)}
              className="px-1.5 py-0.5 rounded opacity-75 hover:opacity-100"
            >
              {L('忽略', 'Dismiss')}
            </button>
          </div>
        </div>
      )}

      {recoveryInfo && (
        <div
          data-testid="recovery-banner"
          className="px-3 py-1.5 flex items-center justify-between gap-3 text-[11px] shrink-0"
          style={{
            background: THEMES[theme].isLight ? '#EFF6FF' : '#132133',
            borderBottom: '1px solid rgba(59, 130, 246, 0.35)',
            color: THEMES[theme].isLight ? '#1E3A8A' : '#BFDBFE',
          }}
        >
          <span>
            {L(
              `检测到未保存的工程恢复快照（${recoveryInfo.title} · ${recoveryInfo.clipCount} 片段），是否恢复？`,
              `Unsaved recovery snapshot found (${recoveryInfo.title} · ${recoveryInfo.clipCount} clip(s)). Restore it?`
            )}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                void window.vectrail.restoreRecovery().then((next) => {
                  setSnap(next);
                  setRecoveryInfo(null);
                  showToast(L('已恢复未保存工程', 'Restored recovery snapshot'));
                })
              }
              data-testid="btn-restore-recovery"
              className="px-2.5 py-0.5 rounded font-semibold"
              style={{ background: 'var(--accent)', color: '#FFFFFF' }}
            >
              {L('恢复工程', 'Restore')}
            </button>
            <button
              type="button"
              onClick={() => void window.vectrail.discardRecovery().then(() => setRecoveryInfo(null))}
              className="px-2 py-0.5 rounded opacity-80 hover:opacity-100"
            >
              {L('丢弃', 'Discard')}
            </button>
          </div>
        </div>
      )}

      {snap.missingAssetIds?.length > 0 && (
        <div
          data-testid="missing-assets-banner"
          className="px-3 py-1.5 flex items-center justify-between gap-3 text-[11px] shrink-0"
          style={{
            background: THEMES[theme].isLight ? '#FEF2F2' : '#311517',
            borderBottom: '1px solid rgba(239, 68, 68, 0.4)',
            color: THEMES[theme].isLight ? '#991B1B' : '#FECACA',
          }}
        >
          <span>
            {L(
              `当前工程有 ${snap.missingAssetIds.length} 个素材文件缺失或已移动，原有时间线片段已保留。`,
              `${snap.missingAssetIds.length} media file(s) are missing or moved; timeline edits are preserved.`
            )}
          </span>
          <button
            type="button"
            data-testid="btn-relink-missing-asset"
            onClick={() =>
              void window.vectrail.relinkAssetDialog(snap.missingAssetIds[0]).then((next) => {
                setSnap(next);
              })
            }
            className="px-2.5 py-0.5 rounded font-semibold shrink-0"
            style={{ background: '#EF4444', color: '#FFFFFF' }}
          >
            {L('重新定位缺失素材', 'Locate Missing Media')}
          </button>
        </div>
      )}

      {workspaceMode!=='home'&&homeWorkbench.busy&&<div data-testid="workbench-project-status" role="status" className="flex items-center justify-between px-4 py-2 gap-2 text-[12px] shrink-0" style={{background:'var(--panel)',borderBottom:'1px solid var(--stroke)'}}>
        <span>{homeWorkbench.error||(homeWorkbench.active?.phase==='review'?L('工作台草稿待审阅，确认后才写入时间线。','Workbench draft awaits review; confirm before applying.'):L('工作台正在处理任务。','Workbench task in progress.'))}</span>
        <div className="flex items-center gap-2 shrink-0">
          <button type="button" className="vt-hover px-2 py-1 rounded" onClick={()=>changeWorkspaceMode('home')}>{L('返回工作台','Back to Workbench')}</button>
          {homeWorkbench.active&&homeWorkbench.active.phase!=='review'&&<button type="button" onClick={()=>void homeWorkbench.stop()} className="vt-hover px-2 py-1 rounded">{L('停止','Stop')}</button>}
        </div>
      </div>}
      {workspaceMode === 'home' ? (
        <WorkspaceHome
          workbenchController={homeWorkbench}
          workbench={welcomeProjects=>setupPresentation==='home'?<><AgentSetupWizard onDone={finishAgentSetup} onProvider={selectAgentProvider} onModel={setAgentModel} onComplete={activateExternalHome} onConnector={(next,statuses)=>{setPlugins(next);setAgentConnectorEnabled(true);setAgentProviderStatuses(statuses);}}/>{welcomeProjects}</>:<HomeWorkbench controller={homeWorkbench} status={homeExternalStatus} cards={allProjectCards}
            isDirty={snap.isDirty} onSettings={()=>setRevisitAgentSetup(true)}
            onOpenProject={openWorkbenchProject} welcomeProjects={welcomeProjects}
            workMemoryPanel={<WorkMemoryHostPanel scope={{kind:'home',homeId:'supervisor'}} busy={homeWorkbench.busy||specialist.busy}
              onOpenHandoff={async(target)=>{await openWorkbenchProject(target.workspaceId);if(target.sessionId){const linked=await window.vectrail.agentGetSession(target.sessionId);const current=await window.vectrail.getSnapshot();if(!linked||linked.projectKey!==current.filePath)throw Error('Original project director unavailable.');setAgentSessions(prev=>[linked,...prev.filter(x=>x.id!==linked.id)]);setActiveAgentSessionId(linked.id);}}}/>}
          />}
          project={snap.project}
          projectTitle={snap.title}
          projectFilePath={snap.filePath}
          isDirty={snap.isDirty}
          missingAssetIds={snap.missingAssetIds}
          thumbs={snap.thumbs}
          recentCards={recentCards}
          allCards={allProjectCards}
          onRenameProject={editProjectName}
          onProjectDetails={card=>setProjectDialog({kind:'details',card})}
          plugins={plugins}
          provider={agentProvider}
          providerStatuses={agentProviderStatuses}
          connectorEnabled={agentConnectorEnabled}
          onOpenPluginCenter={() => setModal('marketplace')}
          selectedModel={agentModel}
          selectedEffort={agentEffort}
          onChangeProvider={selectAgentProvider}
          onChangeModel={setAgentModel}
          onChangeEffort={setAgentEffort}
          onRefreshProvider={refreshAgentProvider}
          onStartAgentTask={async(promptText,target,attachments)=>{
            try{
              if(target==='new'){setProjectDialog({kind:'create',mode:'agent',prompt:promptText});return false;}
              if(target!=='current'){
                await openKnownProject(target,'agent');
                // Prepare the prompt on the newly opened project. Do not dispatch against the old session.
                setAgentSuggestion(promptText);return true;
              }
              changeWorkspaceMode('agent');await handleAgentSendTurn(promptText,attachments);return true;
            }catch(e){projectError(e);return false;}
          }}
          onEnterProject={mode=>changeWorkspaceMode(mode)}
          onNewProject={(mode='agent')=>setProjectDialog({kind:'create',mode})}
          onOpenProjectDialog={()=>void window.vectrail.openProjectDialog().then(next=>{
            const changed=next.filePath!==snap.filePath;setSnap(next);refreshProjectIndex();if(changed&&next.filePath)changeWorkspaceMode('agent');
          }).catch(projectError)}
          onOpenProjectDirectory={()=>void window.vectrail.openProjectDirectory().then(next=>{
            const changed=next.filePath!==snap.filePath;setSnap(next);refreshProjectIndex();if(changed&&next.filePath)changeWorkspaceMode('agent');
          }).catch(projectError)}
          onOpenProjectPath={(fp,mode='agent')=>void openKnownProject(fp,mode).catch(projectError)}
          onImportMedia={() => void window.vectrail.importFilesDialog()}
          onRelinkAsset={(assetId) =>
            void window.vectrail.relinkAssetDialog(assetId).then((next) => setSnap(next))
          }
          onTogglePlugin={(pluginId, enabled) => {
            void window.vectrail.setPluginEnabled(pluginId, enabled).then((next) => {
              setPlugins(next);
              refreshAgentConnectorState();
              void window.vectrail.getDjiState().then(setDjiState);
            });
          }}
          onOpenPluginAction={(pluginId) => {
            if (pluginId === 'apple-ios-import') setModal('ios');
            else if (pluginId === 'dji-wireless-import') setModal('dji');
            else if (pluginId === 'media-link-import') setModal('media');
            else if (pluginId === 'highlight-clipper') setModal('highlights');
            else if (pluginId === 'voice-clone-dubbing') setModal('dubbing');
            else if (pluginId === 'rembg-matting') setModal('rembg');
            else if (pluginId === 'agent-connector') { setSettingsInitialCategory('providers'); setModal('settings'); }
            else if (pluginId === 'full-pi-runtime') { setMarketplaceInitialPluginId(pluginId); setModal('marketplace'); }
            else setModal('marketplace');
          }}
          onOpenMarketplace={() => {
            void window.vectrail.listPlugins().then(setPlugins);
            setModal('marketplace');
          }}
          onOpenSettings={() => setModal('settings')}
          onOpenAgentSetup={()=>setRevisitAgentSetup(true)}
          onApplyTemplatePrompt={(tplPrompt) => {
            changeWorkspaceMode('agent');
            void handleAgentSendTurn(tplPrompt, []);
          }}
          onPreviewResource={(preset) => {
            changeWorkspaceMode('agent');
            setAgentSidebarCollapsed(false);
            setTimelineCollapsed(false);
            setAgentMediaOpen(true);
            setAgentInspectorOpen(true);
            setResourceOpen(true);
            selectResource(preset);
          }}
        />
      ) : workspaceMode === 'agent' ? (
        <div
          className="agent-workspace-frame flex-1 flex min-h-0 overflow-hidden p-2.5 gap-1.5"
          data-testid="agent-workspace"
          data-view-mode={agentSidebarCollapsed?'watch':'create'}
          style={{ flexDirection: agentPreviewLeft ? 'row-reverse' : 'row' }}
        >
          <div className="agent-chat-dock flex shrink-0 h-full min-h-0" data-side={agentPreviewLeft ? 'right' : 'left'}
               data-collapsed={String(agentSidebarCollapsed)}>
          <AgentStudioPanel
            workMemoryPanel={snap.project.workspace?.layoutVersion===1&&snap.filePath?<WorkMemoryHostPanel scope={{kind:'project',workspaceId:snap.project.workspace.id}} filePath={snap.filePath} dirty={snap.isDirty}
              busy={homeWorkbench.busy||specialist.busy||activeAgentSession?.status==='running'||activeAgentSession?.status==='waiting_approval'}
              onProjectSession={session=>{setAgentSessions(prev=>[session,...prev.filter(x=>x.id!==session.id)]);setActiveAgentSessionId(session.id);}}/>:undefined}
            specialistActivity={specialist.group?.origin==='director-consult'&&specialist.group.request.directorSessionId===activeAgentSession?.id&&specialist.group.updatedAt>=(activeAgentSession.items.filter(x=>x.kind==='user').at(-1)?.timestamp??0)?<DirectorSpecialistActivity record={specialist.group}/>:undefined}
            specialistOpen={specialistOpen}
            onOpenSpecialists={()=>{if(!activeExternalSelection){setRevisitAgentSetup(true);return;}setSpecialistOpen(true);}}
            specialistPanel={<SpecialistCollaboration controller={specialist} project={snap.project} selectedIds={selectedIds} isDirty={snap.isDirty}
              directorSession={activeAgentSession&&!activeAgentSession.readOnly&&activeAgentSession.provider===activeExternalSelection?.provider&&activeAgentSession.model===activeExternalSelection?.model&&activeAgentSession.status==='idle'&&activeAgentSession.draft.status!=='previewing'&&activeAgentSession.projectKey===snap.filePath?activeAgentSession:null}
              resolveDirector={async model=>{
                const binding=activeExternalSelection;if(!binding||model!==providerModelOptionId(binding.provider,binding.model))throw Error(L('请选择当前已验证外置模型。','Select the current verified external model.'));
                if(homeWorkbench.busy||specialist.busy||agentDraftProject||magicPreviewProj||agentSessions.some(s=>s.status==='running'||s.status==='waiting_approval'||s.draft.status==='previewing'))throw Error(L('请先结束当前导演任务或草稿。','Finish the current director task or draft first.'));
                const latest=await window.vectrail.agentListSessions(true);
                const found=latest.find(s=>!s.readOnly&&s.projectKey===snap.filePath&&s.provider===binding.provider&&s.model===binding.model&&s.status==='idle'&&!s.draft.partialRecovery&&s.draft.status!=='previewing');
                const selected=found??await window.vectrail.agentCreateSession(binding.provider as AgentProviderId,binding.model);
                setActiveAgentSessionId(selected.id);return selected.id;
              }}
              blocked={!activeExternalSelection||homeWorkbench.busy||!!agentDraftProject||!!magicPreviewProj||activeAgentSession?.status==='running'||activeAgentSession?.status==='waiting_approval'}
              status={homeExternalStatus} onRefresh={()=>{if(activeExternalSelection)void refreshAgentProvider(activeExternalSelection.provider as AgentProviderId);}} onSettings={()=>setRevisitAgentSetup(true)}
              onShowTimeline={()=>setTimelineCollapsed(false)} onClose={()=>setSpecialistOpen(false)}/>}
            project={displayProject}
            assets={displayProject.assets}
            selectedIds={selectedIds}
            playhead={snap.playhead}
            width={agentChatWidth === null ? "clamp(290px, 27vw, 400px)" : `clamp(290px, ${agentChatWidth}px, min(480px, 42vw))`}
            collapsed={agentSidebarCollapsed}
            side={agentPreviewLeft ? 'right' : 'left'}
            onToggleSide={toggleAgentPreviewSide}
            provider={agentProvider}
            providerStatuses={agentProviderStatuses}
            discoveringProvider={discoveringProvider}
            connectorEnabled={agentConnectorEnabled}
            onOpenPluginCenter={() => setModal('marketplace')}
            sessions={agentSessions}
            activeSession={activeAgentSession}
            suggestedPrompt={agentSuggestion}
            onConsumeSuggestion={() => setAgentSuggestion('')}
            selectedModel={agentModel}
            selectedEffort={agentEffort}
            reviewBeforeCommit={agentReviewBeforeCommit}
            onChangeProvider={selectAgentProvider}
            onChangeModel={setAgentModel}
            onChangeEffort={setAgentEffort}
            onToggleReviewBeforeCommit={setAgentReviewBeforeCommit}
            onRefreshProvider={refreshAgentProvider}
            onSelectSession={(sid) => setActiveAgentSessionId(sid)}

            onNewSession={() => {if(homeWorkbench.busy){showToast(L('请先处理工作台当前任务。','Resolve the current Workbench task first.'),'info');return;}void handleAgentNewSession();}}
            onDeleteSession={(sid) => {
              if(homeWorkbench.busy){showToast(L('请先处理工作台当前任务。','Resolve the current Workbench task first.'),'info');return;}
              void window.vectrail.agentDeleteSession(sid).then((ok) => {
                if (ok) {
                  setAgentSessions((prev) => prev.filter((s) => s.id !== sid));
                  if (activeAgentSessionId === sid) setActiveAgentSessionId(null);
                }
              });
            }}
            attachmentScopeIdentity={snap.filePath??'unsaved'}
            onSendTurn={async(p, atts, files) => {if(specialist.busy){showToast(L('请先处理专项协作。','Resolve specialist team first.'),'info');return false;}if(homeWorkbench.busy){showToast(L('请先处理工作台当前任务。','Resolve the current Workbench task first.'),'info');return false;}return handleAgentSendTurn(p, atts,files);}}
            onCancelRun={() => {if(activeAgentSession?.activeRunId){draftCursorQueue.invalidate(activeAgentSession.id,activeAgentSession.activeRunId);cursorDrainRef.current=null;wakeDraftCursor(n=>n+1);}if(homeWorkbench.active)void homeWorkbench.stop();else void window.vectrail.agentCancelRun(activeAgentSession?.id);}}
            onResolveApproval={(sid, reqId, dec: AgentApprovalDecision) =>
              void window.vectrail.agentResolveApproval(sid, reqId, dec)
            }
            onRestorePartial={sid=>{if(homeWorkbench.busy){showToast(L('请先处理工作台任务。','Resolve the Workbench task first.'),'info');return;}void window.vectrail.agentRestorePartial(sid).then(r=>showToast(r.message)).catch(projectError);}}
            onCommitDraft={(sid)=>void resolveWorkbenchDraft(sid,'commit').catch(projectError)}
            onCommitSaveDraft={snap?.filePath&&!snap.isDirty?(sid)=>void resolveWorkbenchDraft(sid,'commit-save').catch(projectError):undefined}
            onDiscardDraft={(sid)=>void resolveWorkbenchDraft(sid,'discard').catch(projectError)}
            onUndoLast={() => void window.vectrail.undo()}
            onOpenSettings={()=>setRevisitAgentSetup(true)}
            onImportMedia={() => void window.vectrail.importFilesDialog()}
            onSelectResultRef={handleAgentResultRef}
            onToggleCollapse={toggleAgentWatchMode}
          />
            <div
              onMouseDown={(e) => {
                if (agentSidebarCollapsed) return;
                e.preventDefault();
                const startX = e.clientX;
                const initW = e.currentTarget.previousElementSibling?.querySelector('[data-testid="agent-studio-panel"]')?.getBoundingClientRect().width ?? 376;
                const onMove = (ev: MouseEvent) => {
                  const delta = agentPreviewLeft ? -(ev.clientX - startX) : ev.clientX - startX;
                  const nextW = Math.min(480, Math.max(290, initW + delta));
                  setAgentChatWidth(nextW);
                };
                const onUp = () => {
                  window.removeEventListener('mousemove', onMove);
                  window.removeEventListener('mouseup', onUp);
                };
                window.addEventListener('mousemove', onMove);
                window.addEventListener('mouseup', onUp);
              }}
              role="separator" aria-orientation="vertical" tabIndex={agentSidebarCollapsed ? -1 : 0}
              aria-hidden={agentSidebarCollapsed}
              aria-label={L('调整对话宽度','Resize chat')}
              onDoubleClick={() => { if (!agentSidebarCollapsed) setAgentChatWidth(null); }}
              onKeyDown={(e) => {
                if (agentSidebarCollapsed) return;
                if (e.key === 'Home') { e.preventDefault(); setAgentChatWidth(null); return; }
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                e.preventDefault();
                const actual = e.currentTarget.previousElementSibling?.querySelector('[data-testid="agent-studio-panel"]')?.getBoundingClientRect().width ?? 376;
                const delta = (e.key === 'ArrowRight' ? 20 : -20) * (agentPreviewLeft ? -1 : 1);
                setAgentChatWidth(Math.min(480, Math.max(290, actual + delta)));
              }}
              className="agent-chat-resizer shrink-0 cursor-col-resize rounded-full hover:bg-[var(--accent)]/50 transition-colors"
              style={{ background: 'transparent' }}
              title={L('拖拽调整宽度，双击恢复','Drag to resize; double-click to reset')}
            />
          </div>
          <div className="agent-preview-card relative flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden rounded-[20px]"
               data-immersive={immersivePreview ? 'true' : 'false'}
               style={{border:'1px solid var(--stroke)',background:'var(--panel)'}}>
            {immersivePreview && (agentDraftProject||specialist.preview) && <span className="absolute top-3 left-3 z-20 px-2 py-1 rounded text-[11px]"
              style={{background:'var(--panel)',color:'var(--accent)'}}>{L('草稿预览','Draft preview')}</span>}
            <LinkedAgentDock open={!immersivePreview} className="agent-linked-toolbar" testId="agent-creation-toolbar">
              <div className="min-h-0 overflow-hidden">
              <div
              className="px-3 py-1.5 flex items-center justify-between gap-x-3 gap-y-1 flex-wrap shrink-0 text-[11px]"
              style={{ background: 'var(--panel)', borderBottom: '1px solid var(--stroke)' }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="mono-num text-[10.5px] truncate" style={{ color: 'var(--text-dim)' }}>
                  {displayProject.width}×{displayProject.height} · {displayProject.fps}fps · {displayProject.clips.length} {L('片段', 'clips')}
                </span>
                {(agentDraftProject||specialist.preview) && (
                  <span
                    className="px-1.5 py-0.5 rounded text-[10px] font-medium"
                    style={{ background: 'rgba(255, 74, 28, 0.14)', color: 'var(--accent)' }}
                  >
                    {L('实时草稿预览', 'Live Draft Preview')}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={toggleAllAgentEditPanels}
                  data-testid="btn-agent-collapse-edit-tools"
                  aria-pressed={allAgentEditPanelsOpen}
                  className="px-2 py-0.5 rounded text-[10.5px] font-semibold transition-colors"
                  style={{
                    background: allAgentEditPanelsOpen ? 'rgba(255, 74, 28, 0.14)' : 'var(--button)',
                    color: allAgentEditPanelsOpen ? 'var(--accent)' : 'var(--text)',
                    border: `1px solid ${allAgentEditPanelsOpen ? 'var(--accent)' : 'var(--stroke)'}`,
                  }}
                  title={L('展开或收起素材与属性等专业剪辑区；基础时间线保持可见', 'Expand or collapse professional Media and Inspector while keeping the creation timeline')}
                >
                  {allAgentEditPanelsOpen ? L('收起专业编辑','Hide tools') : L('专业编辑','Edit tools')}
                </button>
                {(agentMediaOpen||agentInspectorOpen||timelineCollapsed||resourceOpen)&&<>
                <button
                  type="button"
                  onClick={() => setAgentMediaOpen((v) => !v)}
                  data-testid="btn-agent-drawer-media"
                  aria-pressed={agentMediaOpen}
                  title={L("项目媒体","Project media")}
                  className="px-2 py-0.5 rounded text-[10.5px] font-medium"
                  style={{
                    background: agentMediaOpen ? 'var(--raised)' : 'transparent',
                    color: agentMediaOpen ? 'var(--text)' : 'var(--text-dim)',
                    border: agentMediaOpen ? '1px solid var(--stroke)' : '1px solid transparent',
                  }}
                >
                  {L('媒体', 'Media')}
                </button>
                <button
                  type="button"
                  onClick={() => setAgentInspectorOpen((v) => !v)}
                  data-testid="btn-agent-drawer-inspector"
                  aria-pressed={agentInspectorOpen}
                  className="px-2 py-0.5 rounded text-[10.5px] font-medium"
                  style={{
                    background: agentInspectorOpen ? 'var(--raised)' : 'transparent',
                    color: agentInspectorOpen ? 'var(--text)' : 'var(--text-dim)',
                    border: agentInspectorOpen ? '1px solid var(--stroke)' : '1px solid transparent',
                  }}
                >
                  {L('属性', 'Inspector')}
                </button>
                <button
                  type="button"
                  onClick={() => setTimelineCollapsed((v) => !v)}
                  data-testid="btn-agent-toggle-timeline"
                  aria-pressed={!timelineCollapsed}
                  className="px-2 py-0.5 rounded text-[10.5px] font-medium"
                  style={{
                    background: !timelineCollapsed ? 'var(--raised)' : 'transparent',
                    color: !timelineCollapsed ? 'var(--text)' : 'var(--text-dim)',
                    border: !timelineCollapsed ? '1px solid var(--stroke)' : '1px solid transparent',
                  }}
                >
                  {L('时间线','Timeline')}
                </button>
                </>}
              </div>
            </div>
            </div>
            </LinkedAgentDock>

            <div className="flex-1 flex min-h-0 overflow-hidden">
              <LinkedAgentDock open={mediaDrawerVisible} className="agent-linked-side shrink-0 min-h-0" style={{'--agent-linked-size':'clamp(168px,16vw,224px)'} as React.CSSProperties} testId="agent-media-dock">
                <div
                  data-testid="agent-media-panel"
                  className="agent-linked-side-inner h-full shrink-0 min-h-0 flex flex-col overflow-hidden"
                  style={{ borderRight: '1px solid var(--stroke)', background: 'var(--panel)' }}
                >
                  <div className="flex shrink-0 items-center gap-1 border-b px-2 py-1" style={{ borderColor: 'var(--stroke)' }}>
                    <button type="button" className="vt-btn px-2 py-0.5 text-[11px]" disabled={resourceBusy}
                      aria-pressed={!resourceOpen} onClick={closeResourceBrowser}>{L('项目媒体', 'Media')}</button>
                    <button type="button" className="vt-btn px-2 py-0.5 text-[11px] font-semibold" disabled={resourceBusy}
                      style={resourceOpen ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : undefined}
                      onClick={() => { if (resourceOpen) closeResourceBrowser(); else setResourceOpen(true); }}>
                      {L('公共素材库', 'Resources')}
                    </button>
                  </div>
                  {resourceOpen ? (
                    <EditingResourceBrowser
                      zh={locale === 'zh'}
                      selected={resourceSelection?.preset ?? null}
                      onSelect={selectResource}
                      onClose={closeResourceBrowser}
                      locked={resourceBusy}
                      applied={appliedResource?.clipId && !snap.project.clips.some((c) => c.id === appliedResource.clipId) ? null : appliedResource}
                      onReveal={revealResourceClip}
                    />
                  ) : (
                    <div className="min-h-0 flex-1 overflow-hidden">
                      <LibraryView
                        assets={displayProject.assets}
                        thumbs={snap.thumbs}
                        sceneTags={snap.sceneTags ?? {}}
                        transcripts={snap.transcripts ?? {}}
                        fps={displayProject.fps}
                        width="100%"
                        activeSourceId={pinnedSource?.asset.id}
                        djiEnabled={Boolean(djiState?.enabled)}
                        onOpenDjiImport={() => setModal('dji')}
                        onImport={() => void window.vectrail.importFilesDialog()}
                        onImportFolder={() => void window.vectrail.importFolderDialog()}
                        onAddAsset={handleAddAsset}
                        onAddText={handleAddText}
                        onAddSolid={handleAddSolid}
                        onHoverPreview={setSourcePreview}
                        onSelectSource={(asset) => setPinnedSource({ asset, time: 0 })}
                        onAutoEdit={prepareAutoEdit}
                        onTranscribeAsset={(id) => void handleTranscribeAsset(id)}
                      />
                    </div>
                  )}
                </div>
              </LinkedAgentDock>
              <div className="relative flex flex-1 min-w-0 min-h-0">
                <ViewerScreen
                  project={displayProject}
                  playhead={snap.playhead}
                  livePlayheadRef={livePlayheadRef}
                  liveMeterRef={liveMeterRef}
                  playing={snap.playing}
                  loop={loop}
                  meter={meter}
                  transcripts={snap.transcripts ?? {}}
                  scrubStrips={snap.scrubStrips}
                  selectedClip={immersivePreview ? undefined : selectedClip}
                  shuttleRate={shuttleRate}
                  skimTime={skim ? skimTime : null}
                  sourcePreview={sourcePreview}
                  pinnedSource={pinnedSource}
                  onChangePinnedSource={setPinnedSource}
                  onInsertSourceRange={(asset, inT, outT) => handleAddAsset(asset, inT, outT)}
                  onMutate={mutate}
                  playbackAboveMagicLock={allowPlaybackStrip}
                  onTogglePlay={() => void toggleViewerPlay().catch(projectError)}
                  onSeek={seekViewer}
                  onStep={(frames) =>
                    seekViewer(activePlayhead() + frames / displayProject.fps)
                  }
                  onJumpEdit={(forward) => {
                    const target = nearestEditPoint(displayProject, activePlayhead(), forward);
                    if (target !== undefined) seekViewer(target);
                  }}
                  onToggleLoop={() => setLoop((l) => !l)}
                  onImport={() => void window.vectrail.importFilesDialog()}
                />
                {!immersivePreview && resourceOpen && resourceSelection && (
                  <EditingResourceStage
                    key={resourceSelection.preset.id}
                    preset={resourceSelection.preset}
                    values={resourceSelection.values}
                    zh={locale === 'zh'}
                    project={snap.project}
                    onClose={() => selectResource(null)}
                    locked={resourceBusy}
                  />
                )}
              </div>
              <LinkedAgentDock open={inspectorDrawerVisible} className="agent-linked-side shrink-0 min-h-0" style={{'--agent-linked-size':'252px'} as React.CSSProperties} testId="agent-inspector-dock">
                <div data-testid="agent-inspector-panel" className="agent-linked-side-inner h-full shrink-0 min-h-0 overflow-hidden" style={{ borderLeft: '1px solid var(--stroke)' }}>
                  {resourceOpen && resourceSelection ? (
                    <EditingResourceSettings
                      preset={resourceSelection.preset}
                      values={resourceSelection.values}
                      zh={locale === 'zh'}
                      width={252}
                      project={snap.project}
                      playhead={snap.playhead}
                      selectedIds={selectedIds}
                      busy={resourceBusy}
                      error={resourceError}
                      onChange={(patch) => {
                        setResourceError('');
                        setResourceSelection((item) => (item ? { ...item, values: { ...item.values, ...patch } } : null));
                      }}
                      onApply={() => void applySelectedResource()}
                    />
                  ) : (
                    <InspectorView
                    project={displayProject}
                    selectedClip={selectedClip}
                    transcripts={snap.transcripts}
                    playhead={snap.playhead}
                    copiedGrade={copiedGrade}
                    width={252}
                    tab={inspectorTab}
                    onTabChange={setInspectorTab}
                    onUpdateClip={(id, fn) =>
                      mutate((p) => {
                        const c = p.clips.find((x) => x.id === id);
                        if (c) fn(c);
                      })
                    }
                    onUpdateSequence={(fn) => mutate(fn)}
                    onSeek={(t) => void window.vectrail.setPlayhead(t)}
                    onCopyGrade={(grade) => {
                      setCopiedGrade(grade);
                      showToast(L('已复制调色参数', 'Color grade copied'));
                    }}
                    onFreezeFrame={(id) => mutate((p) => freezeFrameClip(p, id, activePlayhead(), 2))}
                    onReverseClip={(id) => mutate((p) => reverseClipGroup(p, id))}
                    onDetachAudio={(id) => mutate((p) => detachAudioLinks(p, [id]))}
                    onTranscribeAll={() => void handleTranscribeAll()}
                    onOpenRembg={() => setModal('rembg')}
                  />
                  )}
                </div>
              </LinkedAgentDock>
            </div>

            {timelineCollapsed&&!immersivePreview && (
              <button type="button" onClick={() => setTimelineCollapsed(false)}
                className="h-8 px-3 flex items-center justify-between shrink-0 text-[11px] vt-hover"
                style={{background:'var(--panel)',borderTop:'1px solid var(--stroke)',color:'var(--text-dim)'}}
                title={L('展开时间线','Expand timeline')}>
                <span>{L('时间线','Timeline')} · {displayProject.clips.length} {L('片段','clips')}</span>
                <span className="mono-num">{formatTimecode(snap.playhead,displayProject.fps)} ↑</span>
              </button>
            )}
            <LinkedAgentDock open={agentTimelineVisible} className="agent-linked-timeline shrink-0 min-w-0" testId="agent-timeline-dock"
              style={{'--agent-linked-size':`${agentTimelineHeight+4}px`} as React.CSSProperties}>
                <div
                  onMouseDown={(e) => startSplitDrag('timeline', e)}
                  onDoubleClick={() => setLayout((prev) => ({ ...prev, timelineH: DEFAULT_LAYOUT.timelineH }))}
                  className="h-1 shrink-0 cursor-row-resize hover:bg-[var(--accent)]/50 transition-colors"
                  style={{ background: 'var(--stroke)' }}
                />
                <TimelinePanel
                  reveal={resourceReveal}
                  project={displayProject}
                  playhead={snap.playhead}
                  livePlayheadRef={livePlayheadRef}
                  playing={snap.playing}
                  selectedIds={selectedIds}
                  theme={theme}
                  tool={tool}
                  snapping={snapping}
                  sticky={sticky}
                  showStrip={showStrip}
                  skim={skim}
                  audioScrub={audioScrub}
                  zoomPx={zoomPx}
                  height={agentTimelineHeight}
                  copiedGrade={copiedGrade}
                  thumbs={snap.thumbs}
                  waveforms={snap.waveforms}
                  agentCursor={magicAnimated&&!specialist.busy?visibleCursor??(!agentDraftProject&&!specialist.preview?snap.agentCursor:undefined):undefined}
                  readOnly={specialist.busy}
                  onSetTool={setTool}
                  onToggleSnap={() => setSnapping((s) => !s)}
                  onToggleSticky={() => setSticky((s) => !s)}
                  onToggleStrip={() => setShowStrip((s) => !s)}
                  onToggleSkim={() => setSkim((s) => !s)}
                  onToggleAudioScrub={() => setAudioScrub((s) => !s)}
                  onSetZoom={setZoomPx}
                  onZoomToFit={handleZoomToFit}
                  onSeek={(t) => void window.vectrail.setPlayhead(t)}
                  onSkimTime={setSkimTime}
                  onScrubAudio={(t) => mixerRef.current?.scrubAt(displayProject, t)}
                  onSelectClips={setSelectedIds}
                  onMutate={mutate}
                  onSplitAtPlayhead={handleSplitAtPlayhead}
                  onDeleteSelected={handleDeleteSelected}
                  onAddText={handleAddText}
                  onAddMarker={() =>
                    mutate((p) => {
                      if (!p.markers) p.markers = [];
                      p.markers.push({ id: newId(), time: activePlayhead(), name: 'Marker', color: 'orange' });
                    })
                  }
                  onAutoEdit={prepareAutoEdit}
                  onCloseAllGaps={() => mutate((p) => closeAllGaps(p))}
                  onEvenLevels={() => mutate((p) => evenOutAudioLevels(p))}
                  onDropAsset={handleDropAssetOnTimeline}
                  onCopyGrade={setCopiedGrade}
                  onDuplicateClip={(clipID) => mutate((p) => { duplicateClips(p, [clipID]); })}
                  onFreezeFrame={(clipID) => mutate((p) => { freezeFrameClip(p, clipID, activePlayhead(), 2); })}
                  onReverseClip={(clipID) => mutate((p) => { reverseClipGroup(p, clipID); })}
                  onDetachAudio={(clipID) => mutate((p) => { detachAudioLinks(p, [clipID]); })}
                />
            </LinkedAgentDock>
          </div>

        </div>
      ) : (
        <>
      <main className="flex-1 flex min-h-0" aria-label={L('编辑工作区', 'Editor Workspace')}>
        <div className="flex min-h-0 shrink-0 flex-col" style={{ width: layout.libraryW, background: 'var(--panel)' }}>
          <div className="flex shrink-0 items-center gap-1 border-b px-2 py-1.5" style={{ borderColor: 'var(--stroke)' }}>
            <button type="button" className="vt-btn px-2 py-1 text-xs" disabled={resourceBusy}
              aria-pressed={!resourceOpen} onClick={closeResourceBrowser}>{L('素材', 'Media')}</button>
            <button type="button" className="vt-btn px-2 py-1 text-xs font-semibold" disabled={resourceBusy}
              data-testid="btn-editing-resources" aria-expanded={resourceOpen}
              style={resourceOpen ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : undefined}
              onClick={() => { if (resourceOpen) closeResourceBrowser(); else setResourceOpen(true); }}>
              {L('剪辑资源', 'Editing Resources')}
            </button>
          </div>
          {resourceOpen ? <EditingResourceBrowser zh={locale === 'zh'} selected={resourceSelection?.preset ?? null}
            onSelect={selectResource} onClose={closeResourceBrowser} locked={resourceBusy}
            applied={appliedResource?.clipId && !snap.project.clips.some(c => c.id === appliedResource.clipId) ? null : appliedResource}
            onReveal={revealResourceClip}/>
            : <div className="min-h-0 flex-1 overflow-hidden"><LibraryView
          assets={snap.project.assets}
          thumbs={snap.thumbs}
          sceneTags={snap.sceneTags ?? {}}
          transcripts={snap.transcripts ?? {}}
          fps={snap.project.fps}
          width={layout.libraryW}
          activeSourceId={pinnedSource?.asset.id}
          djiEnabled={Boolean(djiState?.enabled)}
          djiActiveDownloads={
            djiState?.tasks.filter((t) => t.status === 'queued' || t.status === 'downloading' || t.status === 'verifying' || t.status === 'importing').length ?? 0
          }
          onOpenDjiImport={() => setModal('dji')}
          onImport={() => void window.vectrail.importFilesDialog()}
          onImportFolder={() => void window.vectrail.importFolderDialog()}
          onAddAsset={handleAddAsset}
          onAddText={handleAddText}
          onAddSolid={handleAddSolid}
          onMatchSequence={(asset) => {
            mutate((p) => {
              p.width = asset.width;
              p.height = asset.height;
              if (asset.fps > 0) p.fps = asset.fps;
              p.settingsLocked = true;
            });
            showToast(L(`已匹配序列为 ${asset.width}x${asset.height} @ ${asset.fps}fps`, `Matched sequence to ${asset.width}x${asset.height} @ ${asset.fps}fps`));
          }}
          onShowInExplorer={(asset) => void window.vectrail.showInExplorer(asset.path)}
          onReloadAsset={(id) => {
            void window.vectrail.reloadAsset(id);
            showToast(L('已从磁盘重新加载素材', 'Reloaded asset from disk'));
          }}
          onDeleteAsset={(id) => {
            void window.vectrail.deleteAsset(id);
            showToast(L('已从素材库移除', 'Removed asset from library'));
          }}
          onHoverPreview={setSourcePreview}
          onSelectSource={(asset) => setPinnedSource({ asset, time: 0 })}
          onAutoEdit={prepareAutoEdit}
          onTranscribeAsset={(id) => void handleTranscribeAsset(id)}
        /></div>}
        </div>
        <div
          onMouseDown={(e) => startSplitDrag('library', e)}
          onDoubleClick={() => setLayout((prev) => ({ ...prev, libraryW: DEFAULT_LAYOUT.libraryW }))}
          className="w-1 shrink-0 cursor-col-resize hover:bg-[var(--accent)]/50 transition-colors"
          style={{ background: 'var(--stroke)' }}
          title={L('拖拽调整素材库宽度（双击重置）', 'Drag to resize Library (double-click to reset)')}
        />
        <div className="relative flex min-w-0 min-h-0 flex-1">
        <ViewerScreen
          project={displayProject}
          playhead={snap.playhead}
          livePlayheadRef={livePlayheadRef}
          liveMeterRef={liveMeterRef}
          playing={snap.playing}
          loop={loop}
          meter={meter}
          transcripts={snap.transcripts ?? {}}
          scrubStrips={snap.scrubStrips}
          selectedClip={selectedClip}
          shuttleRate={shuttleRate}
          skimTime={skim ? skimTime : null}
          sourcePreview={sourcePreview}
          pinnedSource={pinnedSource}
          onChangePinnedSource={setPinnedSource}
          onInsertSourceRange={(asset, inT, outT) => handleAddAsset(asset, inT, outT)}
          onMutate={mutate}
          playbackAboveMagicLock={allowPlaybackStrip}
          onTogglePlay={() => void toggleViewerPlay().catch(projectError)}
          onSeek={seekViewer}
          onStep={(frames) =>
            seekViewer(activePlayhead() + frames / displayProject.fps)
          }
          onJumpEdit={(forward) => {
            const target = nearestEditPoint(displayProject, activePlayhead(), forward);
            if (target !== undefined) seekViewer(target);
          }}
          onToggleLoop={() => setLoop((l) => !l)}
          onImport={() => void window.vectrail.importFilesDialog()}
        />
        {resourceOpen && resourceSelection && <EditingResourceStage key={resourceSelection.preset.id}
          preset={resourceSelection.preset} values={resourceSelection.values} zh={locale === 'zh'} project={snap.project}
          onClose={() => selectResource(null)} locked={resourceBusy}/>}
        </div>
        <div
          onMouseDown={(e) => startSplitDrag('inspector', e)}
          onDoubleClick={() => setLayout((prev) => ({ ...prev, inspectorW: DEFAULT_LAYOUT.inspectorW }))}
          className="w-1 shrink-0 cursor-col-resize hover:bg-[var(--accent)]/50 transition-colors"
          style={{ background: 'var(--stroke)' }}
          title={L('拖拽调整检查器宽度（双击重置）', 'Drag to resize Inspector (double-click to reset)')}
        />
        {resourceOpen && resourceSelection ? <EditingResourceSettings
          preset={resourceSelection.preset} values={resourceSelection.values} zh={locale === 'zh'} width={layout.inspectorW}
          project={snap.project} playhead={snap.playhead} selectedIds={selectedIds} busy={resourceBusy} error={resourceError}
          onChange={(patch) => { setResourceError(''); setResourceSelection((item) => item ? { ...item, values: { ...item.values, ...patch } } : null); }}
          onApply={() => void applySelectedResource()} />
          : <InspectorView
          project={displayProject}
          selectedClip={selectedClip}
          onEditOpenDesignMotion={(clip)=>{
            const motion=clip.openDesignMotion; if(!motion || resourceApplyLock.current)return;
            const preset=resourcePresets.find(p=>p.id===motion.presetId); if(!preset)return;
            if(snap.playing)void window.vectrail.setPlaying(false);
            setResourceOpen(true); setAppliedResource(null); setResourceError('');
            setResourceSelection({preset,values:{...createResourceValues(preset),title:motion.title,subtitle:motion.subtitle,primary:motion.accentColor,duration:motion.duration,themeId:motion.themeId,assetId:motion.imageAssetId??"",replaceClipId:clip.id}});
          }}
          transcripts={snap.transcripts}
          playhead={snap.playhead}
          copiedGrade={copiedGrade}
          width={layout.inspectorW}
          tab={inspectorTab}
          onTabChange={setInspectorTab}
          onUpdateClip={(id, fn) =>
            mutate((p) => {
              const c = p.clips.find((x) => x.id === id);
              if (c) fn(c);
            })
          }
          onUpdateSequence={(fn) => mutate(fn)}
          onSeek={(t) => void window.vectrail.setPlayhead(t)}
          onCopyGrade={(grade) => {
            setCopiedGrade(grade);
            showToast(L('已复制调色参数', 'Color grade copied'));
          }}
          onFreezeFrame={(id) =>
            mutate((p) => {
              freezeFrameClip(p, id, activePlayhead(), 2);
            })
          }
          onReverseClip={(id) =>
            mutate((p) => {
              reverseClipGroup(p, id);
            })
          }
          onDetachAudio={(id) =>
            mutate((p) => {
              detachAudioLinks(p, [id]);
            })
          }
          onTranscribeAll={() => void handleTranscribeAll()}
          onOpenRembg={() => setModal('rembg')}
        />}
        {magicOpen && (
          <>
            <div
              onMouseDown={(e) => startSplitDrag('magic', e)}
              onDoubleClick={() => setLayout((prev) => clampLayout({ ...prev, magicW: DEFAULT_LAYOUT.magicW }, window.innerWidth, window.innerHeight, true))}
              className="w-1 shrink-0 cursor-col-resize hover:bg-[var(--accent)]/50 transition-colors z-[47]"
              style={{ background: 'var(--stroke)' }}
              title={L('拖拽调整 Magic 工作台宽度（双击重置）', 'Drag to resize Magic Studio (double-click to reset)')}
            />
            <MagicPopover
              project={snap.project}
              assets={snap.project.assets}
              selectedIds={selectedIds}
              hasEdit={snap.project.clips.some((c) => c.kind !== 'audio')}
              backend={magicBackend}
              panelTab={magicPanelTab}
              width={layout.magicW}
              isRunning={Boolean(activeMagicStatus)}
              activeStatus={activeMagicStatus}
              completionNote={magicNote}
              records={magicRecords}
              prompt={magicPrompt}
              history={snap.project.magicHistory ?? []}
              onChangeBackend={(b) => {
                setMagicBackend(b);
                saveMagicTab(b);
              }}
              onChangePanelTab={setMagicPanelTab}
              onChangePrompt={setMagicPrompt}
              onSubmit={(p, b, opts) => void handleRunMagic(p, b, opts)}
              onStop={handleStopMagic}
              onUndo={() => void window.vectrail.undo()}
              onDismissNote={() => setMagicNote(null)}
              onClearRecords={() => setMagicRecords((prev) => prev.filter((r) => r.status === 'running'))}
              onOpenSettings={() => {
                setMagicNote(null);
                setModal('settings');
              }}
              onSnapshotApplied={(nextSnap, placedClipId) => {
                setSnap(nextSnap);
                if (placedClipId) setSelectedIds([placedClipId]);
              }}
              onNotify={(msg, tone) => showToast(msg, tone)}
              onClose={() => setMagicOpen(false)}
            />
          </>
        )}
      </main>

      <div
        onMouseDown={(e) => startSplitDrag('timeline', e)}
        onDoubleClick={() => setLayout((prev) => ({ ...prev, timelineH: DEFAULT_LAYOUT.timelineH }))}
        className="h-1 shrink-0 cursor-row-resize hover:bg-[var(--accent)]/50 transition-colors"
        style={{ background: 'var(--stroke)' }}
        title={L('拖拽调整时间线高度（双击重置）', 'Drag to resize Timeline (double-click to reset)')}
      />

      <TimelinePanel
        reveal={resourceReveal}
        project={displayProject}
        playhead={snap.playhead}
        livePlayheadRef={livePlayheadRef}
        playing={snap.playing}
        selectedIds={selectedIds}
        theme={theme}
        tool={tool}
        snapping={snapping}
        sticky={sticky}
        showStrip={showStrip}
        skim={skim}
        audioScrub={audioScrub}
        zoomPx={zoomPx}
        height={layout.timelineH}
        copiedGrade={copiedGrade}
        thumbs={snap.thumbs}
        waveforms={snap.waveforms}
        agentCursor={magicAnimated&&!specialist.busy?visibleCursor??(!agentDraftProject&&!specialist.preview?snap.agentCursor:undefined):undefined}
        readOnly={specialist.busy}
        onSetTool={setTool}
        onToggleSnap={() => setSnapping((s) => !s)}
        onToggleSticky={() => setSticky((s) => !s)}
        onToggleStrip={() => setShowStrip((s) => !s)}
        onToggleSkim={() => setSkim((s) => !s)}
        onToggleAudioScrub={() => setAudioScrub((s) => !s)}
        onSetZoom={setZoomPx}
        onZoomToFit={handleZoomToFit}
        onSeek={(t) => void window.vectrail.setPlayhead(t)}
        onSkimTime={setSkimTime}
        onScrubAudio={(t) => mixerRef.current?.scrubAt(displayProject, t)}
        onSelectClips={setSelectedIds}
        onMutate={mutate}
        onSplitAtPlayhead={handleSplitAtPlayhead}
        onDeleteSelected={handleDeleteSelected}
        onAddText={handleAddText}
        onAddMarker={() =>
          mutate((p) => {
            if (!p.markers) p.markers = [];
            p.markers.push({ id: newId(), time: activePlayhead(), name: 'Marker', color: 'orange' });
          })
        }
        onAutoEdit={prepareAutoEdit}
        onCloseAllGaps={() => mutate((p) => closeAllGaps(p))}
        onEvenLevels={() => mutate((p) => evenOutAudioLevels(p))}
        onDropAsset={handleDropAssetOnTimeline}
        onCopyGrade={setCopiedGrade}
        onDuplicateClip={(clipID) =>
          mutate((p) => {
            duplicateClips(p, [clipID]);
          })
        }
        onFreezeFrame={(clipID) =>
          mutate((p) => {
            freezeFrameClip(p, clipID, activePlayhead(), 2);
          })
        }
        onReverseClip={(clipID) =>
          mutate((p) => {
            reverseClipGroup(p, clipID);
          })
        }
        onDetachAudio={(clipID) =>
          mutate((p) => {
            detachAudioLinks(p, [clipID]);
          })
        }
      />
        </>
      )}

      {dropActive && (
        <div
          className="absolute inset-0 z-40 pointer-events-none flex items-center justify-center"
          style={{ background: 'rgba(255, 74, 28, 0.08)', border: '2px solid var(--accent)' }}
        >
          <div className="px-4 py-2 rounded-full text-[13px] font-semibold" style={{ background: 'var(--raised)' }}>
            {L('松开以导入素材', 'Drop to import')}
          </div>
        </div>
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          data-testid="toast-banner"
          className="fixed bottom-4 right-4 z-50 px-3 py-1.5 rounded-lg shadow-xl text-[11px] font-medium"
          style={{
            background:
              toast.kind === 'error'
                ? THEMES[theme].isLight
                  ? '#FFF0EE'
                  : '#3A1515'
                : 'var(--sheet)',
            color:
              toast.kind === 'error'
                ? THEMES[theme].isLight
                  ? '#B42318'
                  : '#FFB4AB'
                : 'var(--text)',
            border: `1px solid ${toast.kind === 'error' ? '#FF453A' : 'var(--sheet-field-stroke)'}`,
          }}
        >
          {toast.text}
        </div>
      )}

      {modal === 'export' && (
        <ExportModal
          project={snap.project}
          title={snap.title}
          transcripts={snap.transcripts ?? {}}
          scrubStrips={snap.scrubStrips ?? {}}
          onClose={() => setModal(null)}
          onStart={(s: ExportSettings) => void window.vectrail.startExport(s)}
        />
      )}
      {magicNote && !magicOpen && !activeMagicStatus && (
        <MagicNotePopover
          worker={magicNote.worker}
          detail={magicNote.detail}
          summary={magicNote.summary}
          changed={magicNote.changed}
          onUndo={() => void window.vectrail.undo()}
          onClose={() => setMagicNote(null)}
        />
      )}
      {modal === 'ios' && <IosImportModal onClose={()=>setModal(null)}/>}
      {modal === 'dji' && djiState && (
        <DjiImportModal state={djiState} onClose={() => setModal(null)} />
      )}
      {modal === 'media' && <MediaLinkImportModal onClose={() => setModal(null)} />}
      {modal === 'highlights' && (
        <HighlightClipperModal
          assets={snap.project.assets}
          transcripts={snap.transcripts}
          onSuccessToast={(msg) => showToast(msg)}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'dubbing' && (
        <VoiceDubbingModal
          project={snap.project}
          transcripts={snap.transcripts}
          onSuccessToast={(msg) => showToast(msg)}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'rembg' && (
        <RembgModal
          project={snap.project}
          selectedClipId={selectedClip?.id}
          onSuccessToast={(msg) => showToast(msg)}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'marketplace' && (
        <PluginMarketplaceModal
          initialPluginId={marketplaceInitialPluginId}
          onOpenAgentConnector={() => { setSettingsInitialCategory('providers'); setModal('settings'); }}
          plugins={plugins}
          onTogglePlugin={async (pluginId, enabled) => {
            const next = await window.vectrail.setPluginEnabled(pluginId, enabled);
            setPlugins(next);
            refreshAgentConnectorState();
            void window.vectrail.getDjiState().then(setDjiState);
          }}
          onOpenDjiImport={() => setModal('dji')}
          onOpenIosImport={() => setModal('ios')}
          onOpenMediaImport={() => setModal('media')}
          onOpenHighlights={() => setModal('highlights')}
          onOpenDubbing={() => setModal('dubbing')}
          onOpenRembg={() => setModal('rembg')}
          onOpenTemplates={() => {
            setMagicPanelTab('templates');
            setMagicOpen(true);
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal === 'settings' && (
        <SettingsModal
          initialCategory={settingsInitialCategory}
          onOpenAgentSetup={()=>{setModal(null);setRevisitAgentSetup(true);}}
          theme={theme}
          shortcutMap={shortcutMap}
          magicAnimated={magicAnimated}
          onChangeMagicAnimated={setMagicAnimated}
          onPluginsChange={(next) => {
            setPlugins(next);
            void window.vectrail.getDjiState().then(setDjiState);
          }}
          onOpenMarketplace={() => {
            void window.vectrail.listPlugins().then(setPlugins);
            setModal('marketplace');
          }}
          onUseAgentModel={(provider, model, effort) => {
            if (provider === 'local' || provider === 'cloud') {setRevisitAgentSetup(true);return;}
            setAgentProvider(provider);
            setAgentModel(model || '');
            setAgentEffort(effort || '');
            try {
              localStorage.setItem('vectrail.agentProvider.v1', provider);
            } catch {
              // ignore
            }
            showToast(`已选择 ${provider}${model ? ` · ${model}` : ''}${effort ? ` · ${effort}` : ''}`, 'info');
          }}
          onUpdateShortcuts={(next) => {
            void window.vectrail.saveShortcuts(next).then(setShortcutMap).catch(error=>showToast(error instanceof Error?error.message:String(error),'error'));
          }}
          onChangeTheme={setTheme}
          onFfmpegChange={setFfmpegStatus}
          onDataBusy={busy=>{dataSettingsBusy.current=busy;}}
          onShowRecovery={info=>{setRecoveryInfo(info);setModal(null);}}
          onOpenRestoredProject={next=>{setSnap(next);setModal(null);changeWorkspaceMode('agent');refreshProjectIndex();}}
          onClose={() => { setSettingsInitialCategory('general'); setModal(null); refreshAgentProvider('cloud'); }}
        />
      )}
      {setupPresentation==='dialog'&&<ExternalSetupModal onClose={()=>{setRevisitAgentSetup(false);setSetupBrowseDismissed(true);}} onDone={finishAgentSetup} onProvider={selectAgentProvider} onModel={setAgentModel} onComplete={activateExternalHome} onConnector={(next,statuses)=>{setPlugins(next);setAgentConnectorEnabled(true);setAgentProviderStatuses(statuses);}}/>}
      {projectDialog&&<ProjectWorkspaceDialog key={projectDialog.kind+(projectDialog.kind==='create'?'':projectDialog.card.filePath)} state={projectDialog} onClose={()=>setProjectDialog(null)}
        onCreate={async(request)=>{const next=await window.vectrail.createProjectWorkspace(request);setSnap(next);refreshProjectIndex();if(projectDialog.kind==='create'){changeWorkspaceMode(projectDialog.mode);if(projectDialog.prompt)setAgentSuggestion(projectDialog.prompt);}}}
        onRename={async(request)=>{await window.vectrail.renameProjectWorkspace(request);refreshProjectIndex();}}/>}
      {commandPaletteOpen && (
        <CommandPaletteModal
          items={commandPaletteItems}
          onClose={() => setCommandPaletteOpen(false)}
        />
      )}
      <MagicOverlay
        project={displayProject}
        zoomPx={zoomPx}
        thinking={magicThinking}
        show={magicShow}
        agentCursor={workspaceMode==='agent'?(presenceVisible&&!agentDraftProject&&!specialist.preview&&!presentedDraft.presentations.length?snap.agentCursor:undefined):workspaceMode==='edit'?snap.agentCursor:undefined}
        toolCursors={toolCursors}
        draftPresence={presentedDraft.presentations}
        skippedDraftPresence={presentedDraft.skipped}
        animationsEnabled={magicAnimated}
        rightInset={magicOpen ? layout.magicW : 0}
        onStopMagic={handleStopMagic}
        allowPlaybackStrip={allowPlaybackStrip}
        onTogglePlay={() => void toggleViewerPlay().catch(projectError)}
        onShowProjectUpdate={setMagicPreviewProj}
        onShowComplete={handleMagicShowComplete}
      />
    </div>
  );
};
