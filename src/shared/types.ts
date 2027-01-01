import type { ReferenceGrid } from './referenceGrid';

export interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

export const RGBA_WHITE: RGBA = { r: 1, g: 1, b: 1, a: 1 };
export const RGBA_BLACK: RGBA = { r: 0, g: 0, b: 0, a: 1 };

export type TrackKind = 'video' | 'audio';

export interface Track {
  id: string;
  kind: TrackKind;
  hidden?: boolean;
  muted?: boolean;
  gainDB?: number;
  solo?: boolean;
  locked?: boolean;
  duckUnder?: string;
  duckDB?: number;
}

export type ClipKind = 'video' | 'audio' | 'image' | 'solid' | 'text';

export type TextEntrance =
  | 'none'
  | 'pop'
  | 'slideUp'
  | 'fade'
  | 'slideLeft'
  | 'slideRight'
  | 'flipX'
  | 'typewriter'
  | 'glitch';

export interface TextStyle {
  string: string;
  fontName: string;
  bold: boolean;
  size: number;
  color: RGBA;
  x: number;
  y: number;
  rotation?: number;
  opacity?: number;
  entrance?: TextEntrance;
  strokeColor?: RGBA;
  strokeWidth?: number;
  bgColor?: RGBA;
  bgPadding?: number;
}

export type FadeCurve = 'linear' | 'easeIn' | 'easeOut' | 'smooth';

export interface WheelPoint {
  x: number;
  y: number;
}

export interface ColorGrade {
  look?: string;
  lookIntensity?: number;
  exposure?: number;
  contrast?: number;
  saturation?: number;
  temperature?: number;
  tint?: number;
  shadows?: WheelPoint;
  midtones?: WheelPoint;
  highlights?: WheelPoint;
}

export type TransitionKind =
  | 'dissolve'
  | 'dipToBlack'
  | 'wipe'
  | 'slideLeft'
  | 'slideUp'
  | 'zoomIn'
  | 'whipPan'
  | 'flashWhite'
  | 'circleIris'
  | 'zoomOut';

export interface Transition {
  kind: TransitionKind;
  duration: number;
}

export type ZoomMode = 'in' | 'inOut' | 'out';

export interface ZoomMove {
  mode: ZoomMode;
  p1: number;
  p2: number;
  p3: number;
  p4: number;
  smooth?: boolean;
}

export type KeyframeEasing = 'linear' | 'smooth';

export interface TransformKeyframe {
  time: number;
  scale?: number;
  scaleX?: number;
  scaleY?: number;
  x?: number;
  y?: number;
  rotation?: number;
  skewX?: number;
  skewY?: number;
  opacity?: number;
  easing?: KeyframeEasing;
}

export interface ClipTransform {
  scale: number;
  scaleX?: number;
  scaleY?: number;
  x: number;
  y: number;
  rotation?: number;
  skewX?: number;
  skewY?: number;
  opacity?: number;
  cropLeft?: number;
  cropRight?: number;
  cropTop?: number;
  cropBottom?: number;
  cornerRadius?: number;
  borderWidth?: number;
  borderColor?: string;
  zoom?: ZoomMove;
  keyframes?: TransformKeyframe[];
}

export interface ChromaKeyConfig {
  /** Hex color to key out, e.g. #00FF00. */
  color: string;
  /** Euclidean RGB tolerance in 0.02..0.6 (typical green screen: 0.16..0.24). */
  similarity: number;
  /** Edge feather blend in 0..0.3 (typical: 0.08). */
  blend?: number;
}

export type MaskShape = 'circle' | 'rect' | 'linear';

export interface MaskConfig {
  shape: MaskShape;
  /** Normalized mask center X inside clip box (0..1, default 0.5). */
  x: number;
  /** Normalized mask center Y inside clip box (0..1, default 0.5). */
  y: number;
  /** Normalized mask width inside clip box (0.05..1.5, default 0.6). */
  width: number;
  /** Normalized mask height inside clip box (0.05..1.5, default 0.6). */
  height: number;
  /** Edge feather width (0..0.5, default 0.04). */
  feather: number;
  /** Mask rotation in degrees (-180..180). */
  rotation?: number;
  /** Inverts the mask cutout region when true. */
  invert?: boolean;
  /** Optional outline border width in pixels at 1080p baseline (0..32). */
  borderWidth?: number;
  /** Optional outline border hex color (default #FFFFFF). */
  borderColor?: string;
}

export interface ClipEffects {
  /** Dark cinematic vignette around edges (0..1). */
  vignette?: number;
  /** Film grain / screen noise intensity (0..1). */
  grain?: number;
  /** Soft background blur (0..1). */
  blur?: number;
  /** CRT scanlines / tech monitor overlay (0..1). */
  scanlines?: number;
}

export interface LumaKeyConfig {
  /** Luma threshold in 0..1 (e.g. 0.08 for dark studio, 0.92 for white backdrop). */
  threshold: number;
  /** Luma tolerance width in 0.01..0.5. */
  tolerance: number;
  /** Edge feather softness in 0..0.5. */
  softness?: number;
}

export type ViewerGuideMode = 'off' | 'thirds' | 'center' | 'safeZone' | 'all';

export type StabilizeMode = 'off' | 'light' | 'medium' | 'strong';

export type AudioEnhanceMode = 'off' | 'denoise' | 'studio';

export interface SpeedRamp {
  inFrom: number;
  inTo: number;
  outFrom: number;
  outTo: number;
  startSpeed: number;
  endSpeed: number;
}

export interface ReverseSource {
  assetID: string;
  sourceStart: number;
}

export interface Clip {
  id: string;
  trackID: string;
  kind: ClipKind;
  assetID?: string;
  start: number;
  duration: number;
  sourceStart?: number;
  speed?: number;
  fadeIn?: number;
  fadeOut?: number;
  fadeInCurve?: FadeCurve;
  fadeOutCurve?: FadeCurve;
  gainDB?: number;
  audioEnhance?: AudioEnhanceMode;
  linkID?: string;
  color?: RGBA;
  text?: TextStyle;
  grade?: ColorGrade;
  transform?: ClipTransform;
  chromaKey?: ChromaKeyConfig;
  lumaKey?: LumaKeyConfig;
  mask?: MaskConfig;
  effects?: ClipEffects;
  stabilize?: StabilizeMode;
  transitionIn?: Transition;
  freeze?: boolean;
  reversedFrom?: ReverseSource;
  reversed?: boolean;
  ramp?: SpeedRamp;
  captioned?: boolean;
  /** Editable generator settings for a rendered resource; not embedded text layers. */
  openDesignMotion?: import("./openDesignPresets").OpenDesignClipSettings;
}

export type MediaKind = 'video' | 'audio' | 'image';

export interface MediaAsset {
  id: string;
  path: string;
  relativePath?: string;
  playablePath?: string;
  /** True when the source carries an alpha channel (VP9 yuva420p rembg cutouts, transparent overlays). */
  hasAlpha?: boolean;
  folder?: string;
  name: string;
  kind: MediaKind;
  referenceGrid?: ReferenceGrid;
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
}

export type MarkerTint = 'orange' | 'red' | 'yellow' | 'green' | 'blue' | 'purple';

export interface Marker {
  id: string;
  time: number;
  name: string;
  color?: MarkerTint;
}

export interface PlayRange {
  in: number;
  out: number;
}

export type CaptionPreset =
  | 'classic'
  | 'viralPill'
  | 'neonGlow'
  | 'editorialMix'
  | 'varietyYellow'
  | 'layeredSerif'
  | 'referenceKeywordOutline';

export interface CaptionStyle {
  size: number;
  position: number;
  highlight: boolean;
  hidden?: boolean;
  preset?: CaptionPreset;
  maxCharsPerLine?: number;
  emphasisWords?: string[];
}

export interface CaptionFix {
  start: number;
  text?: string;
  merged?: boolean;
}

export interface TranscriptWord {
  start: number;
  end: number;
  text: string;
}

export interface Transcript {
  duration: number;
  words: TranscriptWord[];
}

export interface CaptionWord {
  start: number;
  end: number;
  text: string;
  source: number;
  covers: number[];
}

export interface CaptionBlock {
  clipID: string;
  assetID: string;
  start: number;
  end: number;
  words: CaptionWord[];
}

export interface Project {
  workspace?: import('./projectWorkspace').ProjectWorkspaceMetadata;
  version: number;
  width: number;
  height: number;
  fps: number;
  settingsLocked?: boolean;
  assets: MediaAsset[];
  videoTracks: Track[];
  audioTracks: Track[];
  clips: Clip[];
  markers?: Marker[];
  playRange?: PlayRange;
  captions?: CaptionStyle;
  captionFixes?: Record<string, CaptionFix[]>;
  exportDir?: string;
  exportName?: string;
  magicHistory?: MagicHistoryEntry[];
  viewerGuides?: ViewerGuideMode;
}

export interface MagicHistoryEntry {
  text: string;
  tab: string;
  timestamp: number;
}

export interface ClipSample {
  time: number;
  luma: number;
  sharpness: number;
  motion: number;
  color: number;
  faces: number;
  aesthetic?: number;
  utility?: boolean;
}

export interface ClipAnalysis {
  duration: number;
  created?: string;
  samples: ClipSample[];
}

export interface MusicAnalysis {
  duration: number;
  bpm: number;
  beats: number[];
  barPhase: number;
  energy: number[];
}

export interface ScrubStripInfo {
  rate: number;
  files: string[];
}

export interface AgentCursorState {
  name: string;
  activity?: string;
  targetKind?: 'asset' | 'viewer' | 'clip' | 'track' | 'inspector' | 'timeline';
  assetID?: string;
  clipID?: string;
  trackID?: string;
  time?: number;
  toolName?: string;
  updatedAt: number;
  workspaceId?: string;
  sessionId?: string;
  operationId?: string;
  toolCallId?: string;
  clipDuration?: number;
  scope?: 'draft' | 'live';
  phase?: 'running' | 'done';
  actorRole?: 'subtitle' | 'audio' | 'motion' | 'material';
}

export type MagicStage = 'looking' | 'analyzing' | 'thinking' | 'editing';
/** local is preserved only for historical records; it cannot be executed. */
export type MagicBackend = 'cloud' | 'local' | 'codex' | 'claude';

export interface MagicProcessStep {
  id: string;
  timestamp: number;
  stage: MagicStage;
  title: string;
  detail?: string;
  toolName?: string;
  status: 'running' | 'done' | 'error';
}

export interface MagicRunRecord {
  id: string;
  backend: MagicBackend | 'external';
  worker: string;
  detail?: string;
  prompt: string;
  startedAt: number;
  finishedAt?: number;
  durationMs?: number;
  status: 'running' | 'done' | 'error' | 'cancelled';
  summary?: string;
  changed?: boolean;
  steps: MagicProcessStep[];
}

export interface ExternalMcpActivityEvent {
  id: string;
  timestamp: number;
  clientName: string;
  toolName: string;
  detail?: string;
  status: 'done' | 'error';
}

export interface MagicProgressEvent {
  runId: string;
  stage: MagicStage;
  worker: string;
  backend?: MagicBackend;
  status?: string;
  focusAssetId?: string;
  draftProject?: Project;
  step?: MagicProcessStep;
}

export interface MagicRunResult {
  ok: boolean;
  cancelled?: boolean;
  summary: string;
  steps?: string[];
  processSteps?: MagicProcessStep[];
  backend?: MagicBackend;
  worker?: string;
  detail?: string;
  changed?: boolean;
  durationMs?: number;
  beforeProject?: Project;
  afterProject?: Project;
}

export type ExportFormat = 'video' | 'audio';
export type ExportQuality = 'high' | 'web';
export type ExportCodec = 'h264' | 'hevc';
export type ExportShape = 'original' | 'vertical' | 'square' | 'portrait';

export interface ExportSettings {
  format: ExportFormat;
  height?: number;
  codec: ExportCodec;
  quality: ExportQuality;
  includeAudio: boolean;
  loudness?: number;
  shape: ExportShape;
  reframeX: number;
  reframeY: number;
  rangeOnly: boolean;
  enhanceDetail?: boolean;
  name?: string;
  outputDir?: string;
}

export interface CloudAiConfig {
  /** Main-owned per-bound-model metadata; no automatic high-token request. */
  modelCapability?: import('./modelCapabilities').ModelCapabilityRecord;
  protocol?: import('./providerProfiles').ProviderProtocol;
  authKind?: import('./providerProfiles').ProviderAuthKind;
  apiKeyConfigured?: boolean;
  asrApiKeyConfigured?: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  asrProvider?: 'openai' | 'elevenlabs';
  asrBaseUrl?: string;
  asrApiKey?: string;
  asrModel?: string;
}

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion?: string;
  hasUpdate: boolean;
  releaseUrl?: string;
  error?: string;
}

export interface ExportJobInfo {
  id: string;
  file: string;
  status: 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';
  progress: number;
  sizeLabel: string;
  error?: string;
}

export type ActionRole =
  | 'User'
  | 'Vectrail AI'
  | 'Cutter'
  | 'Color'
  | 'Sound'
  | 'Titles'
  | 'Motion';

export interface ActionHistoryEntry {
  id: string;
  index: number;
  timestamp: number;
  actor: string;
  role: ActionRole;
  label: string;
  detail?: string;
  toolName?: string;
  time?: number;
  trackID?: string;
  clipID?: string;
  assetID?: string;
}

export interface ReplayCaptureStatus {
  active: boolean;
  frames: number;
  startedAt?: number;
  outputPath?: string;
  error?: string;
}

export interface ReplayRequest {
  requestId?: string;
  fromIndex: number;
  toIndex: number;
  speed: number;
  record: boolean;
}

export type EditorModalKind =
  | 'export'
  | 'settings'
  | 'dji'
  | 'ios'
  | 'media'
  | 'marketplace'
  | 'highlights'
  | 'dubbing'
  | 'rembg';

export type InspectorTabKind = 'clip' | 'sequence' | 'transcript';

export interface EditorUiState {
  selectedIds: string[];
  activeModal: EditorModalKind | null;
  magicOpen: boolean;
  magicTab: 'agent' | 'templates';
  commandPaletteOpen: boolean;
  inspectorTab: InspectorTabKind;
  tool: 'select' | 'cut';
  snapping: boolean;
  sticky: boolean;
  showStrip: boolean;
  skim: boolean;
  audioScrub: boolean;
  zoomPx: number;
  locale?: 'zh' | 'en';
}

export type EditorUiCommand =
  | { type: 'select_clips'; clipIds: string[] }
  | { type: 'set_inspector_tab'; tab: InspectorTabKind }
  | { type: 'open_modal'; modal: EditorModalKind | null }
  | { type: 'toggle_magic'; open?: boolean; tab?: 'agent' | 'templates' }
  | { type: 'toggle_command_palette'; open?: boolean }
  | { type: 'set_tool'; tool: 'select' | 'cut' }
  | {
      type: 'set_timeline_flags';
      snapping?: boolean;
      sticky?: boolean;
      showStrip?: boolean;
      skim?: boolean;
      audioScrub?: boolean;
      zoomPx?: number;
    }
  | { type: 'zoom_to_fit' }
  | { type: 'focus_time'; time: number };
