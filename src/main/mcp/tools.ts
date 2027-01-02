import { inspectWorkspacePlugins, inspectFfmpeg, getWorkspacePreferences, discoverImportCapability } from './workspaceCapabilityTools';
import { assertDraftToolSafe } from './draftSafety';
import { discoverEditingResources, getEditingResource, previewEditingResource, applyAgentEditingResource } from './resourceTools';
import { isPluginEnabled, pluginIdForTool } from './pluginToolGate';
import { MAKUR_MATERIALS_AGENT_GUIDANCE } from '../../shared/makurMaterials';
import { VIDEO_STYLE_AGENT_GUIDANCE } from '../../shared/videoStyleLibrary';
import { openDesignCodeMotionSpec, normalizeOpenDesignClipSettings, openDesignPresets } from '../../shared/openDesignPresets';
import { buildOpenDesignMotionHtml, validateOpenDesignMotionSpec } from '../../shared/openDesignMotionRuntime';
import { placeOpenDesignMotion, projectOpenDesignSpec } from '../engine/openDesignPlacement';
import fs from 'node:fs';
import https from 'node:https';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  ActionRole,
  AgentCursorState,
  AudioEnhanceMode,
  CaptionFix,
  CaptionPreset,
  Clip,
  ClipEffects,
  ColorGrade,
  EditorModalKind,
  ExportSettings,
  InspectorTabKind,
  MarkerTint,
  MaskShape,
  MediaAsset,
  Project,
  ReplayRequest,
  SpeedRamp,
  StabilizeMode,
  TextEntrance,
  Track,
  TrackKind,
  TransformKeyframe,
  TransitionKind,
  ViewerGuideMode,
  WheelPoint,
  ZoomMode,
} from '../../shared/types';
import { ensureExplainerBoardPng, ExplainerBoardStyle, VALID_BOARD_STYLES } from '../engine/boardGenerator';
import { ensureSfxWav, SfxKind, VALID_SFX_KINDS } from '../engine/sfxGenerator';
import { executeTemplateBlueprint } from '../engine/templateRunner';
import { listUserTemplates } from '../engine/templateStore';
import {
  compileTemplateExecutionPrompt,
  EDITING_TEMPLATES,
  findEditingTemplate,
} from '../../shared/editingTemplates';
import { findBuiltinSkill, listBuiltinSkills } from '../../shared/skillsRegistry';
import { classifySpeechScript, planSpeechRhythmKeyframes } from '../../shared/speechRhythm';
import { BUILT_IN_LOOKS, findBuiltInLook, isGradeNeutral, parseCubeText } from '../../shared/colorGrade';
import {
  addTrack,
  clipEnd,
  clipName,
  computeExportRenderSize,
  detachAudioLinks,
  duplicateClips,
  freeTrack,
  freezeFrameClip,
  hexToRgba,
  linkedIds,
  isTrackLocked,
  makeClipsForAsset,
  newId,
  projectDuration,
  removeClips,
  resolveOverlaps,
  resolveTrackByName,
  reverseClipGroup,
  rgbaToHex,
  snapFrame,
  splitClipsAt,
  standardFPS,
  trackLabel,
  trimClipHead,
  trimClipTail,
} from '../../shared/project';
import { clipSourceLength, clipSourceTimeAt, retimeClip } from '../../shared/speedRamp';
import {
  buildAssCaptionsDocument,
  buildCaptionBlocks,
  buildSrtCaptionsDocument,
  defaultCaptionStyle,
} from '../../shared/captions';
import { autoPlanEdit, AutoPlanRecipe, findBestMoments } from '../../shared/autoPlanner';
import {
  computePipLayoutTransform,
  CroppedAspectPreset,
  normalizeCrop,
  PipLayoutPreset,
  starterZoomMove,
} from '../../shared/zoomMove';
import {
  applyAuditFixes,
  applyTimelineCutRanges,
  auditProjectCuts,
  fixAllMissingAudioFades,
} from '../../shared/transcriptEdit';
import { detectSpeechCutsCloudFirst } from '../engine/cloudSpeech';
import { ProjectStore, runWithActionMeta } from '../state';
import {
  buildContactSheet,
  collectMediaFiles,
  detectAcousticSilence,
  extractFrameJpeg,
  extractWaveform,
  measureAudioLoudness,
  getDurableDataDir,
} from '../engine/ffmpeg';
import { MediaImportService } from '../plugins/media-import/service';
import { HighlightClipperService } from '../plugins/highlight-clipper/service';
import { VoiceDubbingService } from '../plugins/voice-dubbing/service';
import { RembgMattingService, RembgModel, VALID_REMBG_MODELS } from '../plugins/rembg-matting/service';
import { renderTimelineFrameJpeg, renderTimelineStripComposite } from '../engine/exporter';
import { previewCodeMotionFrames, renderCodeMotionVideo } from '../engine/codeMotion';
import {
  CodeMotionAudioContext,
  CodeMotionLyricLine,
  CodeMotionSpec,
  CodeMotionTemplateId,
} from '../../shared/codeMotionTemplates';
import { buildFcpxml, exportJianyingDraft } from '../engine/nleExport';
import {
  analyzeMusicAsset,
  analyzeVisualAsset,
  computeClipSceneTags,
  findWhisperModel,
  getMediaNote,
  saveMediaNote,
} from '../engine/analyzer';

export const MCP_INSTRUCTIONS =
  'Vectrail is an AI-native Windows video editor. Times are in seconds. Video tracks are V1, V2, ... (V1 is bottom; higher tracks overlay lower ones) and audio tracks are A1, A2, .... A video with sound is placed as a linked pair unless muted/detached. SPEED RULES: (1) Call get_ui_state or get_project+list_media once; (2) For multi-step edits, batch up to 32 tool calls inside run_mcp_batch (supports "$prev.clip_id" / "$steps.0.id" references) instead of single-call loops; (3) For full style workflows, inspect list_templates / get_template; run apply_template only when its structure fits content and actual media, for deterministic multi-track assembly + boards + SFX + QA; (4) Verify multiple timestamps at once via inspect_timeline_strip or get_frame before export. For editing resources use list_editing_resources(for_agent=true, optional intent: opinion, evidence, causality, roles, humor, comparison, process)/get_editing_resource, then apply_editing_resource directly by known resource_id with explicit validated parameters and required declared evidence_refs (no default sample facts): never open or simulate clicking the resource UI as the default. Inspect returned clip IDs and actual frames only as needed; preview_editing_resource is optional, read-only, and reports limitations/failures. Use ui_action + Ctrl+Shift+P only when explicitly coordinating with live UI/UIA.' + ' ' + MAKUR_MATERIALS_AGENT_GUIDANCE + ' ' + VIDEO_STYLE_AGENT_GUIDANCE;

export interface MCPToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; openWorldHint: boolean };
}

const str = (description: string) => ({ type: 'string', description });
const num = (description: string) => ({ type: 'number', description });
const bool = (description: string) => ({ type: 'boolean', description });

const VALID_TRANSITION_KINDS: TransitionKind[] = [
  'dissolve',
  'dipToBlack',
  'wipe',
  'slideLeft',
  'slideUp',
  'zoomIn',
  'whipPan',
  'flashWhite',
  'circleIris',
  'zoomOut',
];

const VALID_CAPTION_PRESETS: CaptionPreset[] = [
  'classic',
  'viralPill',
  'neonGlow',
  'editorialMix',
  'varietyYellow',
  'layeredSerif',
  'referenceKeywordOutline',
];

const VALID_TEXT_ENTRANCES: TextEntrance[] = [
  'none',
  'pop',
  'slideUp',
  'fade',
  'slideLeft',
  'slideRight',
  'flipX',
  'typewriter',
  'glitch',
];

const VALID_CODE_MOTION_TEMPLATES: CodeMotionTemplateId[] = [
  'flowchart_steps',
  'code_walkthrough',
  'pill_wall',
  'bento_card',
  'lyric_mv',
  'before_after_grade',
  'callout_focus',
  'bilibili_captions',
  'cyber_holo',
  'holo_3d',
  'morph_cards',
  'macro_3d',
  'depth_cards_3d',
  'google_aura',
  'reality_callout',
  'data_progress_ring',
  'heatmap_grid',
  'talk_pack_frame',
  'anime_scene',
  'trend_curve',
  'bar_compare',
  'headline_underline',
  'launch_3d',
  'custom_html',
];

function def(
  name: string,
  title: string,
  description: string,
  properties: Record<string, unknown> = {},
  required: string[] = [],
  readOnlyHint = false
): MCPToolDefinition {
  return {
    name,
    title,
    description,
    inputSchema: { type: 'object', properties, required },
    annotations: { readOnlyHint, destructiveHint: false, openWorldHint: false },
  };
}

export const MCP_TOOL_DEFINITIONS: MCPToolDefinition[] = [
  def('discover_import_capability', 'Discover import workflow for intent', 'Find import readiness and required user authorization; no URL or device access.', {intent:{type:'string',enum:['reproduce_reference_video','import_phone_media','import_dji_media']}}, ['intent'], true),
  def('list_plugins', 'Inspect bundled plugin lifecycle', 'Read cached plugin runtime state and setup guidance only.', {plugin_id:str('Optional exact bundled plugin ID')}, [], true),
  def('inspect_ffmpeg', 'Inspect local FFmpeg capabilities', 'Bounded local version/filter probes only; no install.', {}, [], true),
  def('get_workspace_preferences', 'Read safe application preferences', 'Read safe preferences only; excludes accounts, paths and credentials.', {}, [], true),

  def('list_editing_resources', 'List/search editing resources', 'Discover resource IDs, categories, apply routes and supported parameter schemas without opening UI.', {category:str('Optional category ID: sound, background, caption, transition, pip, motion, graphic. English/Chinese display names and common aliases accepted; omit for all. The motion gallery is not all animations.'),family:{type:'string',enum:['code_motion','background','caption_style','sound','transition','clip_effect','visual_layout'],description:'Optional execution family, independent of gallery category. Use code_motion with no category for animated scenes/titles.'},query:str('Optional short concrete keywords; exact AND match against ID/title/description and truthful visual aliases. No exact match means no dedicated resource; follow separate suggested queries if shown.'),mcp_ready:bool('Filter for direct MCP support'),intent:{type:'string',enum:['opinion','evidence','causality','roles','humor','comparison','process'],description:'Optional storytelling intent; returns ranked candidate resources and planning guidance.'},style_id:str('Optional selected video style ID (from list_skills category video-style). Ranks conditional candidates.'),director_method_id:str('Optional director-method ID (from list_skills category director-method). Ranks compatible candidates.'),for_agent:bool('Compact paginated machine-ready candidates with project prerequisites; use true for Agent.'),limit:num('Compact page size 1–12, default 8'),offset:num('Next page offset from previous result')},[],true),
  def('get_editing_resource', 'Get editing resource', 'Get exact parameter schema, defaults and target requirements before applying a resource.', {resource_id:str('Catalog resource ID')},['resource_id'],true),
  def('preview_editing_resource', 'Preview editing resource', 'Preview an actual rendered frame or motion strip without changing the live project. SFX returns raw WAV base64; gain is applied on the timeline. Preview is optional.', {resource_id:str('Catalog resource ID'),parameters:{type:'object',description:'Parameters per get_editing_resource'},start:num('Required insertion timestamp in seconds; optional for style preview'),target_clip_id:str('Explicit clip for transitions/keyframes'),track:str('Optional fixed insertion policy (new-top/new-bottom/new-audio) or existing target track assertion'),preview_time:num('Optional actual staged timeline time to sample')},['resource_id'],true),
  def('apply_editing_resource', 'Apply editing resource', 'Apply a catalog preset directly, atomically. For new content specify start; for transitions/keyframes specify target_clip_id; use exact parameters from get_editing_resource. Does not require UI or preview.', {resource_id:str('Catalog resource ID'),parameters:{type:'object',description:'Parameters per get_editing_resource'},start:num('Required insertion timestamp in seconds; not applicable to clip effect/caption style'),target_clip_id:str('Explicit clip for transitions/keyframes'),track:str('Optional track assertion; fixed insertion policy new-top/new-bottom/new-audio'),intent:str('Actual visual intent, never use simulation as evidence'),evidence_refs:{type:'array',items:{type:'object',properties:{kind:{type:'string',enum:['asset','clip','user_statement']},ref:{type:'string'}},required:['kind','ref']},description:'Required for factual resources: existing asset/clip IDs or genuine user-supplied factual excerpts. Never invent references.'}},['resource_id']),
  def('get_project', 'Get project', 'The sequence (size, frame rate, length), tracks, and every clip with its id, track, times, source, grade, sound and transition.', {}, [], true),
  def('list_media', 'List media', 'Everything in the library: id, name, kind, length, size, frame rate, whether people talk in it, and saved notes.', {}, [], true),
  def('import_media', 'Import media', 'Adds files or folders recursively to the library.', { paths: { type: 'array', items: { type: 'string' }, description: 'Absolute file or folder paths.' } }, ['paths']),
  def(
    'download_media',
    'Download media',
    'Downloads one music or sound file from an https URL and adds it to the library.',
    { url: str('Direct link to audio file.'), name: str('Track name.'), source_page: str('Source page URL.'), licence: str('Licence description.') },
    ['url', 'source_page', 'licence']
  ),
  def('analyze_media', 'Analyze media', 'Scores best moments for video/photo or detects BPM and beats for music.', { asset_id: str('Library item id.'), moment_length: num('Seconds per moment (default 2).') }, ['asset_id'], true),
  def('transcribe_media', 'Transcribe media', 'Transcribes spoken audio in a media item using local Whisper.', { asset_id: str('Library item id.'), language: str('Language code or auto.') }, ['asset_id']),
  def('get_transcript', 'Get transcript', 'Returns cached speech transcript for an asset if available.', { asset_id: str('Library item id.'), words: bool('Include word timings.') }, ['asset_id'], true),
  def('look_at_media', 'Look at media', 'Returns a photo or a contact-sheet grid of frames across a video.', { asset_id: str('Library item id.'), frames: { type: 'integer', description: 'Frame count (1..12, default 6).' }, times: { type: 'array', items: { type: 'number' }, description: 'Explicit times in seconds.' } }, ['asset_id'], true),
  def('note_media', 'Note media', 'Saves descriptive notes for a library asset.', { asset_id: str('Library item id.'), notes: str('What happens and when.') }, ['asset_id', 'notes']),
  def('get_frame', 'Get frame', 'Captures a frame of the timeline cut at a given time (default playhead).', { time: num('Timeline seconds.') }, [], true),
  def('search_media', 'Search media', 'Finds library items by visual notes or spoken words.', { shows: str('Keywords in notes.'), said: str('Words in transcript.') }, [], true),
  def('add_clip', 'Add clip', 'Places a library item onto the timeline.', { asset_id: str('Library item id.'), start: num('Timeline start.'), track: str('V1, V2... or A1, A2...'), source_start: num('Source in-point.'), duration: num('Duration in seconds.') }, ['asset_id']),
  def(
    'add_title',
    'Add title',
    'Adds a styled or animated text title / pill badge clip.',
    {
      text: str('Title text.'),
      start: num('Default 0.'),
      duration: num('Default 3.'),
      track: str('Video track name.'),
      x: num('Normalized X (0..1, default 0.5).'),
      y: num('Normalized Y (0..1, default 0.5).'),
      size: num('Font size (default 110).'),
      rotation: num('Tilt rotation in degrees (-180..180).'),
      color: str('Hex text color (default #FFFFFF).'),
      stroke_width: num('Outline stroke px (0..24).'),
      stroke_color: str('Outline stroke hex.'),
      bg_color: str('Optional pill background hex.'),
      entrance: { type: 'string', enum: VALID_TEXT_ENTRANCES, description: 'Entrance motion preset.' },
    },
    ['text']
  ),
  def('add_solid', 'Add solid', 'Adds a solid colour clip.', { color: str('Hex color like #000000.'), start: num('Default 0.'), duration: num('Default 3.'), track: str('Video track name.') }),
  def('set_solid_color', 'Solid colour', 'Changes a solid clip colour.', { clip_id: str('Clip id.'), color: str('Hex color.') }, ['clip_id', 'color']),
  def('move_clip', 'Move clip', 'Moves a clip (and linked partner) in time or track.', { clip_id: str('Clip id.'), start: num('New start seconds.'), track: str('Optional target track.') }, ['clip_id', 'start']),
  def('trim_clip', 'Trim clip', 'Trims a clip start and/or end.', { clip_id: str('Clip id.'), start: num('New start edge.'), end: num('New end edge.') }, ['clip_id']),
  def('split_clip', 'Split clip', 'Splits a clip at timeline time.', { clip_id: str('Clip id.'), at: num('Timeline seconds inside clip.') }, ['clip_id', 'at']),
  def('delete_clips', 'Delete clips', 'Deletes clips and linked partners.', { clip_ids: { type: 'array', items: { type: 'string' } }, ripple: bool('Close gap (default false).') }, ['clip_ids']),
  def('duplicate_clip', 'Duplicate clip', 'Copies a clip and linked partner.', { clip_id: str('Clip id.'), start: num('Optional target start.') }, ['clip_id']),
  def('set_speed', 'Set speed', 'Sets playback speed (0.05..100).', { clip_id: str('Clip id.'), speed: num('Playback speed multiplier.') }, ['clip_id', 'speed']),
  def('set_speed_ramp', 'Set speed ramp', 'Sets or removes a smooth speed ramp on a clip.', { clip_id: str('Clip id.'), speed: num('Target speed.'), from: num('Ease-in end in source seconds.'), to: num('Ease-out start in source seconds.'), ease: num('Ease duration in seconds.'), around: num('Surrounding speed.'), remove: bool('Remove ramp.') }, ['clip_id']),
  def('reverse_clip', 'Reverse', 'Toggles reverse playback on a clip.', { clip_id: str('Clip id.') }, ['clip_id']),
  def('freeze_frame', 'Freeze frame', 'Holds one frame of a video clip.', { clip_id: str('Clip id.'), at: num('Timeline time.'), seconds: num('Hold duration (default 2).') }, ['clip_id']),
  def('detach_audio', 'Detach audio', 'Unlinks a video clip from its audio.', { clip_id: str('Clip id.') }, ['clip_id']),
  def('list_looks', 'List looks', 'Lists built-in color looks.', {}, [], true),
  def('set_grade', 'Set grade', 'Adjusts colour grading, 3-way wheels, and LUT look on clips.', { clip_id: str('Single clip id.'), clip_ids: { type: 'array', items: { type: 'string' } }, look: str('Look name, .cube path, or "none".'), look_intensity: num('0..1.'), exposure: num('-2..2.'), contrast: num('-50..50.'), saturation: num('-100..100.'), temperature: num('-50..50.'), tint: num('-50..50.'), shadows: { type: 'object', description: 'Shadows wheel {x, y} in -1..1.' }, midtones: { type: 'object', description: 'Midtones wheel {x, y} in -1..1.' }, highlights: { type: 'object', description: 'Highlights wheel {x, y} in -1..1.' } }),
  def('set_audio', 'Set audio', 'Sets gain dB, fades, and voice denoise/studio enhance.', { clip_id: str('Clip id.'), gain_db: num('-60..12.'), fade_in: num('Fade in seconds.'), fade_out: num('Fade out seconds.'), enhance: { type: 'string', enum: ['off', 'denoise', 'studio'], description: 'Voice cleanup / Studio Sound mode.' } }, ['clip_id']),
  def('set_transition', 'Set transition', 'Sets incoming transition between touching clips.', { clip_id: str('Later clip id.'), kind: { type: 'string', enum: [...VALID_TRANSITION_KINDS, 'none'] }, duration: num('Seconds (default 0.5).') }, ['clip_id', 'kind']),
  def(
    'set_transform',
    'Set transform',
    'Moves, scales, crops, rounds corners, rotates, sets opacity, or animates keyframes on a visual clip.',
    {
      clip_id: str('Clip id.'),
      scale: num('0.05..10.'),
      scale_x: num('Horizontal stretch multiplier (0.2..4, default 1).'),
      scale_y: num('Vertical stretch multiplier (0.2..4, default 1).'),
      x: num('Normalized X offset.'),
      y: num('Normalized Y offset.'),
      rotation: num('Rotation in degrees (-360..360).'),
      skew_x: num('Creative horizontal skew/shear in degrees (-40..40).'),
      skew_y: num('Creative vertical perspective skew in degrees (-40..40).'),
      warp: {
        type: 'string',
        enum: ['tiltLeft', 'tiltRight', 'squash', 'stretch', 'none'],
        description: 'Quick creative deformation preset (maps to skew/stretch).',
      },
      opacity: num('Opacity (0..1).'),
      crop_left: num('Left crop fraction (0..0.45).'),
      crop_right: num('Right crop fraction (0..0.45).'),
      crop_top: num('Top crop fraction (0..0.45).'),
      crop_bottom: num('Bottom crop fraction (0..0.45).'),
      corner_radius: num('Rounded corner radius fraction (0..0.5, e.g. 0.14).'),
      border_width: num('Optional outline border px at 1080p (0..32, e.g. 6 for white sticker border).'),
      border_color: str('Optional outline hex color (default #FFFFFF).'),
      keyframes: {
        type: 'array',
        items: { type: 'object' },
        description: 'Optional keyframes [{time, scale, scaleX, scaleY, x, y, rotation, skewX, skewY, opacity, easing}].',
      },
      reset: bool('Reset transform.'),
    },
    ['clip_id']
  ),
  def(
    'apply_speech_rhythm',
    'Apply semantic speech rhythm',
    'Scans spoken transcript on a clip and auto-adds smooth keyframes: zooms in on emphasis words ("说重点就放大") and pulls back on negative/warning words ("负面词就缩小").',
    {
      clip_id: str('Talking-head video clip id.'),
      emphasis_words: { type: 'array', items: { type: 'string' }, description: 'Optional custom emphasis cues.' },
      negative_words: { type: 'array', items: { type: 'string' }, description: 'Optional custom negative/warning cues.' },
      emphasis_scale: num('Target scale for emphasis cues (default 1.18).'),
      negative_scale: num('Target scale for negative cues (default 0.90).'),
      creative_warp: bool('Add subtle squash/stretch/tilt pop on semantic hits (default false).'),
    },
    ['clip_id']
  ),
  def(
    'plan_talking_head_packaging',
    'Plan 5-part talking-head packaging',
    'Read-only by default. Classifies spoken transcript clauses into 5 packaging categories (golden_quote, emphasis_word, person_object, event, transition), optionally updates caption emphasisWords, and when apply_packaging=true executes speech rhythm keyframes + renders a matching Code Motion overlay onto V2.',
    {
      clip_id: str('Talking-head video or audio clip id.'),
      apply_emphasis: bool('Write extracted emphasis words into project.captions.emphasisWords (default false; explicit true changes project).'),
      apply_packaging: bool('If true, also applies speech-rhythm keyframes and renders/places a matching Code Motion card on V2 (default false).'),
      preset: {
        type: 'string',
        enum: VALID_CAPTION_PRESETS,
        description: 'Optional caption style preset to apply at the same time.',
      },
    },
    ['clip_id']
  ),
  def(
    'set_mask',
    'Set shape mask',
    'Applies or clears a feathered circle, rectangle, or linear split mask on clip(s) ("想突出用蒙版").',
    {
      clip_id: str('Single clip id.'),
      clip_ids: { type: 'array', items: { type: 'string' } },
      shape: { type: 'string', enum: ['circle', 'rect', 'linear', 'none'], description: 'Mask shape, or "none" to clear.' },
      x: num('Normalized mask center X (0..1, default 0.5).'),
      y: num('Normalized mask center Y (0..1, default 0.5).'),
      width: num('Normalized mask width (0.05..1.5, default 0.6).'),
      height: num('Normalized mask height (0.05..1.5, default 0.6).'),
      feather: num('Edge softness (0..0.5, default 0.05).'),
      rotation: num('Mask rotation degrees (-180..180).'),
      invert: bool('Invert mask cutout (default false).'),
      border_width: num('Optional cutout outline px at 1080p (0..32, e.g. 6).'),
      border_color: str('Optional outline hex color (default #FFFFFF).'),
    },
    ['shape']
  ),
  def(
    'set_luma_key',
    'Set luma key',
    'Enables or removes luminance-based transparency (ideal for dark studio or pure white backdrops).',
    {
      clip_id: str('Single clip id.'),
      clip_ids: { type: 'array', items: { type: 'string' } },
      enabled: bool('Enable (true) or remove luma key (false). Default true.'),
      threshold: num('Target luma 0..1 (e.g. 0.08 for dark, 0.94 for white).'),
      tolerance: num('Luma tolerance 0.005..0.5 (default 0.08).'),
      softness: num('Edge feather softness 0..0.5 (default 0.05).'),
    }
  ),
  def(
    'compose_opinion_cutout',
    'Compose text-behind-speaker cutout',
    '3-layer talking-head multi-point layout ("观点多用抠像"): backdrop on V1, animated opinion cards/pills on V2 behind the speaker, and chroma/luma/masked speaker foreground on V3.',
    {
      speaker_clip_id: str('Talking-head clip id.'),
      points: { type: 'array', items: { type: 'string' }, description: '2-5 short opinion points to place behind/around speaker.' },
      title: str('Optional heading for behind-speaker graphic.'),
      matte_mode: {
        type: 'string',
        enum: ['chroma', 'luma_dark', 'luma_light', 'mask_circle', 'mask_rect'],
        description: 'Foreground cutout strategy (default chroma).',
      },
      chroma_color: str('Chroma key color hex when matte_mode="chroma" (default #00FF00).'),
      bg_color: str('Backdrop solid hex color (default #0E121E).'),
      accent_color: str('Graphic accent hex color (default #FF4A1C).'),
    },
    ['speaker_clip_id', 'points']
  ),
  def(
    'place_broll',
    'Place B-Roll cutaway',
    'Places a video/photo B-Roll cutaway on V2 (or higher track) over talking-head footage without interrupting V1/A1 dialogue, with optional muted B-Roll audio, frame-fill crop, and fade.',
    {
      asset_id: str('B-Roll asset id.'),
      start: num('Timeline start seconds (default playhead).'),
      duration: num('Duration in seconds (default 2.5s or asset length).'),
      source_start: num('Source in-point seconds (default 0).'),
      track: str('Target video track (defaults to V2).'),
      mute_audio: bool('Mute/omit B-Roll audio so A1 speaker stays untouched (default true).'),
      duck_db: num('If mute_audio=false, gain attenuation dB (default -12).'),
      fade: num('Video fade-in/out duration seconds (default 0.12).'),
      fill_frame: bool('Auto-crop & fill sequence aspect ratio cleanly (default true).'),
    },
    ['asset_id']
  ),
  def(
    'place_pip',
    'Place or style PiP / Split-Screen',
    'Applies Picture-in-Picture layout to an existing visual clip or safely appends a new overlay. New overlays use the requested free visible unlocked track or the next free/new higher track. Existing clips are never silently removed. Only set overwrite when an explicit user request authorizes replacement on the exact named track.',
    {
      clip_id: str('Existing visual clip id to style (optional if asset_id provided).'),
      asset_id: str('Asset id to place on V2/free track if clip_id is omitted.'),
      start: num('Timeline start when placing new asset (default playhead).'),
      duration: num('Duration when placing new asset.'),
      track: str('Preferred video track (default V2). If occupied, use a free/new higher track without replacing original clips.'),
      overwrite: bool('Explicitly replace overlapped clips on the exact specified existing track. Default false; only when user expressly authorizes replacement.'),
      layout: {
        type: 'string',
        enum: [
          'corner_br',
          'corner_bl',
          'corner_tr',
          'corner_tl',
          'split_left',
          'split_right',
          'split_top',
          'split_bottom',
          'center_card',
          'full_frame',
        ],
        description: 'Preset layout position & split geometry.',
      },
      scale: num('Optional scale override (e.g. 0.28).'),
      crop_aspect: {
        type: 'string',
        enum: ['source', '1:1', '4:3', '16:9', '9:16'],
        description: 'Crop frame to target aspect ratio (corner PiPs default to 1:1).',
      },
      corner_radius: num('Rounded corner radius in 0..0.5 (default 0.14 for corner PiP, 0 for split).'),
      chroma_key_color: str('Optional hex color to key out, e.g. #00FF00.'),
      chroma_key_similarity: num('Optional key tolerance (0.05..0.5, default 0.18).'),
    },
    ['layout']
  ),
  def(
    'j_cut',
    'Apply J-Cut or L-Cut',
    'Creates an audio-lead (J-Cut) or audio-trail (L-Cut) overlap on a clip with smooth crossfade without breaking video timing.',
    {
      clip_id: str('Video or audio clip id.'),
      mode: { type: 'string', enum: ['j_cut', 'l_cut'], description: 'j_cut leads audio early; l_cut trails audio past video end.' },
      offset_sec: num('Overlap seconds (0.1..1.5, default 0.35).'),
      fade_sec: num('Fade duration seconds (0.03..0.5, default 0.08).'),
    },
    ['clip_id', 'mode']
  ),
  def(
    'set_chroma_key',
    'Set chroma key',
    'Enables or removes green-screen / blue-screen chroma key transparency on clip(s).',
    {
      clip_id: str('Single clip id.'),
      clip_ids: { type: 'array', items: { type: 'string' } },
      enabled: bool('Enable (true) or remove chroma key (false). Default true.'),
      color: str('Key color hex (default #00FF00).'),
      similarity: num('Color similarity tolerance 0.02..0.6 (default 0.18).'),
      blend: num('Edge feather blend 0..0.3 (default 0.08).'),
    }
  ),
  def(
    'set_stabilize',
    'Set video stabilization',
    'Configures FFmpeg shake stabilization on shaky handheld video clip(s).',
    {
      clip_id: str('Single clip id.'),
      clip_ids: { type: 'array', items: { type: 'string' } },
      mode: { type: 'string', enum: ['off', 'light', 'medium', 'strong'], description: 'Stabilization strength.' },
    },
    ['mode']
  ),
  def('set_zoom', 'Set zoom', 'Applies or removes a smooth zoom/pan animation on a visual clip.', { clip_id: str('Clip id.'), mode: { type: 'string', enum: ['in', 'out', 'inOut', 'none'] }, amount: num('Target scale (1.05..3.0, default 1.2).') }, ['clip_id', 'mode']),
  def(
    'set_title_style',
    'Title style',
    'Updates text clip typography, tilt rotation, opacity, pill box, and entrance motion.',
    {
      clip_id: str('Title clip id.'),
      text: str('Words.'),
      font: str('Font family.'),
      size: num('12..600.'),
      bold: bool('Bold.'),
      color: str('Hex color.'),
      stroke_width: num('0..24.'),
      stroke_color: str('Hex color.'),
      bg_color: str('Hex color or "none".'),
      bg_padding: num('2..48.'),
      x: num('0..1.'),
      y: num('0..1.'),
      rotation: num('Rotation angle in degrees (-180..180).'),
      opacity: num('Opacity (0..1).'),
      entrance: { type: 'string', enum: VALID_TEXT_ENTRANCES, description: 'Entrance animation.' },
    },
    ['clip_id']
  ),
  def(
    'preview_code_motion',
    'Preview Code-Motion keyframes',
    'Fast keyframe design-sheet preview (~1s): renders 1-8 timestamps of a preset template, custom HTML, or local html_path scene (with audio/lyric runtime context injected) into a horizontal strip JPEG so you can verify layout, typography, transparency, and beat alignment before rendering the full video.',
    {
      open_design_preset: { type:'string', enum:openDesignPresets.map(p=>p.id), description:'OpenDesign-inspired editable resource preset; optional title, subtitle, accent_color, duration, theme_id.' },
      theme_id: str('OpenDesign palette id; optional'),
      open_design_motion: { type:'object', description:'Validated declarative composition: id,width,height,duration,background?,clips[]. Text/rect/ellipse/line/arrow/progress/image (inline validated data only); no arbitrary JS. See open-design-code-motion skill.' },
      template: {
        type: 'string',
        enum: VALID_CODE_MOTION_TEMPLATES,
        description: 'Preset template, lyric_mv, or custom_html (defaults to custom_html when html_path is set).',
      },
      times: { type: 'array', items: { type: 'number' }, description: 'Timestamps in seconds to sample (default 5 evenly spaced points).' },
      duration: num('Animation duration seconds (0.5..360, default 4 or audio_asset_id duration).'),
      width: { type: 'integer', description: 'Render width px (defaults to sequence width).' },
      height: { type: 'integer', description: 'Render height px (defaults to sequence height).' },
      fps: { type: 'integer', description: 'Frame rate (10..60, default 24).' },
      transparent: bool('Preview over transparency checkerboard for VP9 WebM overlays.'),
      dark: bool('Dark theme.'),
      accent_color: str('Hex brand accent (default #FF4A1C).'),
      title: str('Main heading text.'),
      subtitle: str('Optional subtitle text.'),
      highlight_tag: str('Optional left badge/folder label.'),
      badge: str('Top pill badge text.'),
      target_x: num('Normalized 0..1 target X for callout_focus.'),
      target_y: num('Normalized 0..1 target Y for callout_focus.'),
      before_label: str('Left pill label for before_after_grade.'),
      after_label: str('Right pill label for before_after_grade.'),
      emphasis_words: { type: 'array', items: { type: 'string' }, description: 'Words to pop/highlight in bilibili_captions.' },
      steps: { type: 'array', items: { type: 'object' } },
      filename: str('Tab filename for code_walkthrough.'),
      lines: { type: 'array', items: { type: 'object' } },
      terminal_output: { type: 'array', items: { type: 'string' } },
      items: { type: 'array', items: { type: 'object' } },
      metrics: { type: 'array', items: { type: 'object' } },
      lyrics: { type: 'array', items: { type: 'object' }, description: 'Lyric cues [{start, end, text, words?}].' },
      bars: { type: 'array', items: { type: 'object' }, description: 'Bar-compare series [{label, value, unit, caption, color}].' },
      delta_label: str('Delta badge shown between the two bars of bar_compare.'),
      tiers: { type: 'array', items: { type: 'object' }, description: 'Launch-3D rocket tiers [{label, badge, size, color}].' },
      altitudes: { type: 'array', items: { type: 'string' }, description: 'Launch-3D altitude markers.' },
      audio_asset_id: str('Optional music/audio asset id to inject BPM, beats, and energy into window.__vectrailAudio.'),
      transcript_asset_id: str('Optional transcribed asset id to inject timed words/lines into window.__vectrailLyrics.'),
      bpm: num('Manual BPM fallback if no audio_asset_id is passed.'),
      image_asset_id: str('Optional library image asset id for reality_callout screenshot or anime_scene backdrop.'),
      image_path: str('Optional local image path for reality_callout or anime_scene.'),
      html: str('Inline custom HTML/CSS/SVG/JS motion scene.'),
      html_path: str('Absolute path to a local multi-file HTML scene (may load local CSS/JS/images/Three.js).'),
    },
    [],
    true
  ),
  def(
    'render_code_motion',
    'Render Code-Motion graphic video',
    'Renders an AE/Remotion/Opus-style animated infographic, code walkthrough, bento metrics card, tilted pill wall, beat-synced lyric_mv, or custom HTML/CSS/SVG/Canvas/Three.js animation deterministically via Chromium (up to 360s) into an alpha-transparent WebM or crisp MP4 and places it on the timeline.',
    {
      open_design_preset: { type:'string', enum:openDesignPresets.map(p=>p.id), description:'OpenDesign-inspired editable resource preset; optional title, subtitle, accent_color, duration, theme_id.' },
      theme_id: str('OpenDesign palette id; optional'),
      open_design_motion: { type:'object', description:'Validated declarative composition: id,width,height,duration,background?,clips[]. Text/rect/ellipse/line/arrow/progress/image (inline validated data only); no arbitrary JS. See open-design-code-motion skill.' },
      template: {
        type: 'string',
        enum: VALID_CODE_MOTION_TEMPLATES,
        description: 'Preset graphic template or custom_html for arbitrary LLM-authored HTML/CSS/SVG/Canvas scenes.',
      },
      start: num('Timeline start seconds (default playhead).'),
      duration: num('Animation duration seconds (0.5..360, default 4 or audio_asset_id duration).'),
      width: { type: 'integer', description: 'Render width px (defaults to sequence width).' },
      height: { type: 'integer', description: 'Render height px (defaults to sequence height).' },
      fps: { type: 'integer', description: 'Frame rate (10..60, default 24).' },
      transparent: bool('Render transparent alpha VP9 WebM for overlays (default true for pill_wall, false otherwise).'),
      dark: bool('Dark theme (default false for flowchart/bento, true for code_walkthrough).'),
      accent_color: str('Hex brand accent (default #FF4A1C).'),
      title: str('Main heading text.'),
      subtitle: str('Optional subtitle text.'),
      highlight_tag: str('Optional left badge/folder label for flowchart_steps.'),
      badge: str('Top pill badge text for bento_card.'),
      target_x: num('Normalized 0..1 target X for callout_focus.'),
      target_y: num('Normalized 0..1 target Y for callout_focus.'),
      before_label: str('Left pill label for before_after_grade.'),
      after_label: str('Right pill label for before_after_grade.'),
      emphasis_words: { type: 'array', items: { type: 'string' }, description: 'Words to pop/highlight in bilibili_captions.' },
      steps: { type: 'array', items: { type: 'object' }, description: 'Flowchart steps [{label, cue_time}].' },
      filename: str('Tab filename for code_walkthrough.'),
      lines: { type: 'array', items: { type: 'object' }, description: 'Code lines [{text, highlight, cue_time}].' },
      terminal_output: { type: 'array', items: { type: 'string' }, description: 'Optional terminal output lines.' },
      items: { type: 'array', items: { type: 'object' }, description: 'Pill wall items [{text, angle, x, y, delay}].' },
      metrics: { type: 'array', items: { type: 'object' }, description: 'Bento metrics [{label, value, accent}].' },
      bars: {
        type: 'array',
        items: { type: 'object' },
        description: 'Bar-compare series [{label, value, unit, caption, color}].',
      },
      delta_label: str('Delta badge shown between the two bars of bar_compare.'),
      tiers: {
        type: 'array',
        items: { type: 'object' },
        description: 'Launch-3D rocket tiers [{label, badge, size, color}].',
      },
      altitudes: { type: 'array', items: { type: 'string' }, description: 'Launch-3D altitude markers.' },
      lyrics: { type: 'array', items: { type: 'object' }, description: 'Timed lyric lines [{start, end, text, words?}].' },
      audio_asset_id: str('Music/audio asset id to inject BPM, beats[], energy[] into window.__vectrailAudio.'),
      transcript_asset_id: str('Transcribed asset id to inject timed words/lines into window.__vectrailLyrics.'),
      bpm: num('Manual BPM fallback when audio_asset_id is omitted.'),
      image_asset_id: str('Optional library image asset id for reality_callout screenshot or anime_scene backdrop.'),
      image_path: str('Optional local image path for reality_callout or anime_scene.'),
      html: str('Custom HTML/CSS/SVG/JS motion scene when template="custom_html". Uses CSS @keyframes or window.__vectrailSeek(t, frame, fps, total, duration).'),
      html_path: str('Absolute path to a local multi-file HTML scene (receives window.__vectrailMotion, __vectrailAudio, __vectrailLyrics, and calls window.__vectrailSeek).'),
      track: str('Target video track (default V2).'),
      place: bool('Import and place onto timeline immediately (default true).'),
    },
    []
  ),
  def(
    'compose_tech_split',
    'Compose tech creator split-screen',
    'One-call tech-creator layout: sets clean backdrop on V1, frames talking-head speaker into rounded left portrait card on V2 (preserving A1 speech), and renders + places animated flowchart/code/bento graphic on the right side on V3.',
    {
      speaker_clip_id: str('Talking-head video clip id on V1.'),
      template: {
        type: 'string',
        enum: ['flowchart_steps', 'code_walkthrough', 'bento_card', 'custom_html'],
        description: 'Right-panel animated graphic type.',
      },
      title: str('Right-panel heading.'),
      subtitle: str('Optional subtitle.'),
      highlight_tag: str('Optional folder/icon label (e.g. 去AI味).'),
      badge: str('Optional top chip label.'),
      steps: { type: 'array', items: { type: 'object' }, description: 'Steps [{label, cue_time}].' },
      filename: str('Optional filename for code_walkthrough.'),
      lines: { type: 'array', items: { type: 'object' }, description: 'Code lines [{text, highlight, cue_time}].' },
      terminal_output: { type: 'array', items: { type: 'string' } },
      metrics: { type: 'array', items: { type: 'object' } },
      html: str('Custom HTML motion code when template="custom_html".'),
      dark: bool('Use dark canvas backdrop (#0F111A) instead of light paper (#F6F7FB). Default false.'),
      bg_color: str('Optional custom backdrop hex color.'),
      accent_color: str('Accent hex color.'),
      fps: { type: 'integer', description: 'Motion FPS (default 24).' },
    },
    ['speaker_clip_id', 'template']
  ),
  def('set_sequence', 'Set sequence', 'Sets sequence resolution and frame rate.', { width: { type: 'integer' }, height: { type: 'integer' }, fps: num('Frame rate.') }),
  def(
    'set_viewer_guides',
    'Set viewer composition guides',
    'Shows or hides framing overlay guides (rule-of-thirds, center crosshair, vertical 9:16 social safe-zone) in the preview monitor ("辅助线").',
    {
      mode: { type: 'string', enum: ['off', 'thirds', 'center', 'safeZone', 'all'], description: 'Guide overlay mode.' },
    },
    ['mode']
  ),
  def('add_track', 'Add track', 'Adds an empty video or audio track.', { kind: { type: 'string', enum: ['video', 'audio'] } }, ['kind']),
  def('set_track', 'Set track', 'Updates track flags, gain, and audio ducking.', { track: str('V1.. or A1..'), hidden: bool('Video hidden.'), muted: bool('Audio muted.'), solo: bool('Audio solo.'), locked: bool('Locked.'), gain_db: num('-60..12.'), duck_under: str('Audio track name to duck under (e.g. A1), or "none".'), duck_db: num('Duck attenuation dB (-30..0).') }, ['track']),
  def('set_marker', 'Set marker', 'Adds or edits a timeline marker.', { marker_id: str('Existing marker id.'), time: num('Timeline seconds.'), name: str('Marker label.'), color: { type: 'string', enum: ['orange', 'red', 'yellow', 'green', 'blue', 'purple'] } }),
  def('delete_markers', 'Delete markers', 'Removes markers.', { marker_ids: { type: 'array', items: { type: 'string' } }, all: bool('Remove all markers.') }),
  def('set_in_out', 'Set in and out', 'Sets or clears timeline in/out range.', { in: num('In seconds.'), out: num('Out seconds.'), clear: bool('Clear range.') }),
  def('set_captions', 'Set captions', 'Captions spoken clips or updates caption style/preset/layout/text.', { clip_ids: { type: 'array', items: { type: 'string' } }, remove: bool('Remove captions.'), size: num('28..140.'), position: num('0.1..0.95.'), highlight: bool('Word highlight.'), preset: { type: 'string', enum: VALID_CAPTION_PRESETS, description: 'Caption visual style preset.' }, max_chars: num('Max weighted chars per line (10..60).'), emphasis_words: { type: 'array', items: { type: 'string' }, description: 'Keywords to emphasize continuously in captions.' }, hidden: bool('Hide captions.'), edit: { type: 'array', items: { type: 'object' } } }),
  def('playback', 'Playback', 'Play, pause, or seek playhead.', { action: { type: 'string', enum: ['play', 'pause', 'seek'] }, time: num('Seek target seconds.') }, ['action']),
  def('history', 'Undo or redo', 'Undoes or redoes the last edit.', { action: { type: 'string', enum: ['undo', 'redo'] } }, ['action']),
  def('auto_edit', 'Auto edit', 'Builds a beat-synced montage from library media.', { title: str('Optional opening or closing title text (empty string skips title).'), duration: num('Target duration in seconds.'), seconds: num('Alias for duration in seconds.'), pace: { type: 'string', enum: ['calm', 'normal', 'fast'], description: 'Cutting pace.' }, style: str('Optional style hint like beat_cut, calm, fast, highlights.'), look: str('Built-in look name or "none".'), song_asset_id: str('Specific audio asset id for music.'), music: { type: 'string', enum: ['auto', 'off'], description: 'Use background music or not.' }, shots: { type: 'integer', description: 'Target number of shots.' }, title_at_end: bool('Place title at end instead of opening.') }),
  def('save_project', 'Save project', 'Saves the current project file.', { path: str('Optional .vectrail file path for first-time save.'), title: str('Optional project title.') }),
  def('export', 'Export', 'Exports the timeline to MP4 or WAV using FFmpeg.', { name: str('Output base name.'), format: { type: 'string', enum: ['video', 'audio'] }, shape: { type: 'string', enum: ['original', 'vertical', 'square', 'portrait'] }, height: { type: 'integer' }, codec: { type: 'string', enum: ['h264', 'hevc'] }, quality: { type: 'string', enum: ['high', 'web'] }, include_audio: bool('Include audio.'), loudness: num('Target LUFS (-40..-5).'), range_only: bool('In/out range only.'), reframe_x: num('0..1.'), reframe_y: num('0..1.'), wait: bool('Wait for export completion.') }),
  def('export_status', 'Export status', 'Lists active and finished export jobs.', {}, [], true),
  def(
    'resolve_media_link',
    'Resolve media link',
    'Resolves a video link or raw share text (Douyin, XHS, Kuaishou, Bilibili, YouTube, TikTok, etc.) into metadata, cover, and quality formats without downloading.',
    { input: str('Video URL or raw share text.') },
    ['input'],
    true
  ),
  def(
    'import_media_link',
    'Import media link',
    'Resolves, downloads, FFprobe-verifies, and imports video(s) or image albums from one or more links/share texts into the library.',
    {
      input: str('One or multiple video URLs or share texts.'),
      format_id: str('Optional format id (defaults to auto preferred quality).'),
      wait: bool('Wait for download and library import to finish (default true).'),
    },
    ['input']
  ),
  def(
    'list_media_import_tasks',
    'List media import tasks',
    'Lists active, queued, completed, and failed video link import tasks.',
    {},
    [],
    true
  ),
  def(
    'inspect_timeline_strip',
    'Inspect timeline strip',
    'Renders a compact composite filmstrip + waveform + cut-boundary strip for [start, end] with aligned spoken words and silence gaps.',
    {
      start: num('Window start seconds (default 0).'),
      end: num('Window end seconds (default min(duration, start + 10)).'),
      steps: num('Number of sampled frames (2..8, default 5).'),
    },
    [],
    true
  ),
  def(
    'audit_cuts',
    'Audit cut boundaries',
    'Checks cut edges, tiny slivers, unintended V1 black gaps, portrait UI safe-zones (captions/titles), unrestored Log footage, and audio clipping risks.',
    {
      auto_fix_fades: bool('If true, automatically adds 30ms anti-pop fades to any touching audio cut edges missing them.'),
      auto_fix: bool('If true, auto-repairs missing fades, closes unintended short V1 black gaps, and moves unsafe portrait captions into safe zone.'),
    }
  ),
  def(
    'detect_silence',
    'Detect acoustic silence & loudness',
    'Measures FFmpeg acoustic silence spans and integrated LUFS loudness on an asset or timeline clip (no transcript required), optionally ripple-cutting silences.',
    {
      asset_id: str('Asset id (if clip_id omitted).'),
      clip_id: str('Timeline clip id to inspect/cut.'),
      noise_db: num('Silence threshold dB (-60..-15, default -34).'),
      min_duration: num('Minimum silence duration seconds (0.15..3, default 0.45).'),
      apply: bool('If clip_id is given and apply=true, ripple-cuts silent segments inside that clip with 30ms fades.'),
    }
  ),
  def(
    'multicam_switch',
    'Multi-cam speaker switch',
    'Analyzes overlapping audio track waveforms (e.g. A1 vs A2) and switches/trims secondary camera clips on V2 automatically to show whichever camera/speaker has higher vocal energy.',
    {
      primary_track: str('Primary video track name (default V1).'),
      secondary_track: str('Overlay/second-camera track name (default V2).'),
      segment_sec: num('Evaluation window in seconds (0.8..6, default 2.0).'),
    }
  ),
  def(
    'clean_speech_cuts',
    'Clean speech cuts',
    'Detects and optionally ripple-deletes dead-air pauses, filler words, and repeated false-start retakes with 30ms anti-pop audio fades.',
    {
      remove_silence: bool('Detect/cut silence pauses (default true).'),
      remove_fillers: bool('Detect/cut filler words like uh/umm/嗯/呃 (default true).'),
      remove_retakes: bool('Detect/cut immediate false-start repeated takes (default true).'),
      min_gap_sec: num('Minimum silence gap in seconds (default 0.55).'),
      apply: bool('Apply the cuts immediately (default true; pass false for dry-run preview).'),
    }
  ),
  def(
    'export_nle_project',
    'Export NLE project',
    'Exports the current timeline to an external NLE format (.fcpxml for DaVinci Resolve / Final Cut Pro / Premiere, or Jianying/CapCut draft folder).',
    {
      format: str('"fcpxml" or "jianying".'),
      output_path: str('Optional file path (.fcpxml) or folder path (for jianying draft).'),
      name: str('Optional project/sequence title.'),
    },
    ['format']
  ),
  def(
    'export_captions',
    'Export captions file',
    'Exports current timeline captions to standalone .srt or styled .ass subtitle file.',
    {
      format: { type: 'string', enum: ['srt', 'ass'], description: 'Subtitle file format (srt or ass).' },
      output_path: str('Optional destination file path.'),
      name: str('Optional base file name.'),
    },
    ['format']
  ),
  def(
    'find_highlights',
    'Find video highlights',
    'Locally scores highlight clips, hook cues, and social captions from existing transcripts or analysis and optionally inserts them onto the timeline. No cloud or transcription is triggered.',
    {
      asset_id: str('Target asset id.'),
      min_duration: num('Minimum highlight clip seconds (default 12).'),
      max_duration: num('Maximum highlight clip seconds (default 42).'),
      max_clips: num('Maximum highlight suggestions (default 5).'),
      apply_to_timeline: bool('If true, appends extracted highlights onto V1/A1 with 30ms fades.'),
    },
    ['asset_id']
  ),
  def(
    'generate_voiceover',
    'Generate Cloud AI voiceover',
    'Synthesizes narration via configured Cloud TTS after explicit Desktop user approval. Adds estimated word timing and an audio track atomically; headless use without approval is refused.',
    {
      text: str('Narration script text.'),
      voice: str('Voice name (nova, alloy, shimmer, onyx, echo, fable) or ElevenLabs voice id.'),
      provider: {type:'string',enum:['openai','elevenlabs'],description:'Explicit configured TTS route, default from settings.'},
      model: str('Optional TTS model (default tts-1 or eleven_multilingual_v2).'),
      speed: num('Speech speed multiplier (0.25..4.0, default 1.0).'),
      start: num('Timeline start seconds (defaults to playhead).'),
      track: str('Optional target audio track name such as A1 or A2.'),
      duck_music: bool('Auto-duck unlinked background audio tracks under this voiceover (default true).'),
    },
    ['text']
  ),
  def(
    'translate_captions',
    'Translate & dub captions',
    'Translates active timeline captions with explicit Desktop user authorization and optionally creates a dubbed TTS audio track. Caption/audio edits commit together; headless requests without approval are refused.',
    {
      target_language: str('Target language name, e.g. English, 简体中文, 日本語, Español.'),
      bilingual: bool('Keep original text alongside translation as bilingual captions (default true).'),
      also_generate_dubbing: bool('Also synthesize a Cloud TTS dubbing track (default false).'),
      voice: str('Optional voice name for dubbed track.'),
      provider:{type:'string',enum:['openai','elevenlabs'],description:'Optional configured dubbing TTS provider.'},
    },
    ['target_language']
  ),
  def(
    'list_skills',
    'List vertical editing & motion skills',
    'Lists on-demand editing playbooks, video style cards and director methods. Use a focused category if needed; once the relevant listing or video-style-library is loaded this turn, read only the selected skill IDs and proceed. Do not repeat the same listing to discover resources.',
    { category: str('Optional exact category, e.g. video-style, director-method, workflow, motion, captions, promo, talking-head, custom') },
    [],
    true
  ),
  def(
    'get_skill',
    'Read a vertical editing skill',
    'Returns the full playbook Markdown for a selected skill ID. Reuse the already-read body for the rest of this turn instead of requesting the same ID again.',
    { id: str('Skill identifier, e.g. video-style-library, code-motion-ae, talking-head-polish, or a style/director ID returned by list_skills.') },
    ['id'],
    true
  ),
  def(
    'get_action_history',
    'Get recorded edit action history',
    'Lists recorded timeline/edit steps with step index, actor role, label, and detail for batch undo or Action Replay.',
    {},
    [],
    true
  ),
  def(
    'batch_undo',
    'Batch undo to step',
    'Rolls back the project cleanly to just before target_index while preserving rolled-back steps on the redo stack.',
    { target_index: { type: 'integer', description: 'Zero-based action_history index to roll back before.' } },
    ['target_index']
  ),
  def(
    'replay_actions',
    'Replay recorded actions',
    'Triggers Vectrail built-in high-density multi-cursor Action Replay (and optional capturePage MP4 recording) for a range of recorded steps.',
    {
      from_index: { type: 'integer', description: 'Start action index (default 0).' },
      to_index: { type: 'integer', description: 'Exclusive end action index (defaults to latest).' },
      speed: num('Replay speed multiplier (0.5..4.0, default 1.5).'),
      record: bool('Record clean internal MP4 into Videos/Vectrail/Replays while replaying (default false).'),
    }
  ),
  def(
    'add_explainer_board',
    'Add procedural explainer board',
    'Generates and places a crisp high-res textured explainer backdrop PNG (xuan_paper, blackboard, grid_dark, grid_light, studio_dark, linen_warm) onto V1 (or target track) for stage-2 talking-head packaging.',
    {
      style: {
        type: 'string',
        enum: VALID_BOARD_STYLES,
        description: 'Textured board style.',
      },
      start: num('Timeline start seconds (default 0).'),
      duration: num('Board clip duration seconds (default 5).'),
      track: str('Target video track (default V1).'),
      width: { type: 'integer', description: 'Texture width px (defaults to sequence width).' },
      height: { type: 'integer', description: 'Texture height px (defaults to sequence height).' },
    },
    ['style']
  ),
  def(
    'add_sfx',
    'Add procedural sound effect',
    'Synthesizes a studio-clean 48kHz stereo sound effect WAV (whoosh, flashback, ding, pop, click, typing, impact, radio) and places it on an audio track (default A2) at the cue timestamp.',
    {
      kind: {
        type: 'string',
        enum: VALID_SFX_KINDS,
        description: 'Sound effect preset.',
      },
      start: num('Timeline start seconds (default playhead).'),
      track: str('Target audio track (default A2).'),
      gain_db: num('Volume offset dB (-30..12, default -6).'),
    },
    ['kind']
  ),
  def(
    'set_clip_effects',
    'Set clip visual effects',
    'Applies or clears stage-3 finishing visual effects (vignette, film grain, blur, CRT scanlines) on visual clip(s) across live preview and FFmpeg export.',
    {
      clip_id: str('Single clip id.'),
      clip_ids: { type: 'array', items: { type: 'string' } },
      vignette: num('Dark cinematic edge vignette (0..1).'),
      grain: num('Film grain intensity (0..1).'),
      blur: num('Soft blur amount (0..1).'),
      scanlines: num('CRT monitor scanline intensity (0..1).'),
      reset: bool('Clear all visual effects on clip(s).'),
    }
  ),
  def(
    'rembg_status',
    'Check rembg AI matting runtime',
    'Inspects local Python/rembg runtime availability, cached ONNX models, and supported danielgatis/rembg model presets.',
    {},
    [],
    true
  ),
  def(
    'rembg_cutout',
    'AI remove background (rembg)',
    'Zero-green-screen AI background removal powered by danielgatis/rembg (u2net_human_seg, birefnet-portrait, bria-rmbg, isnet-general-use). Produces a transparent RGBA PNG or VP9 alpha WebM with optional irregular white sticker outline + drop shadow, and optionally composites over an explainer board with Text-Behind-Speaker layering.',
    {
      clip_id: str('Optional timeline clip id to cut out (uses trimmed source range and keeps A1 speech intact).'),
      asset_id: str('Optional library image/video asset id (when clip_id is omitted).'),
      model: { type: 'string', enum: VALID_REMBG_MODELS, description: 'rembg ONNX model (default u2net_human_seg).' },
      alpha_matting: bool('Enable PyMatting edge refinement for hair/fur (default false).'),
      only_mask: bool('Output grayscale alpha mask instead of RGBA subject (default false).'),
      border_width: num('Optional irregular silhouette sticker border width px (0..24, e.g. 6 for white sticker edge).'),
      border_color: str('Optional sticker border hex color (default #FFFFFF).'),
      fps: { type: 'integer', description: 'Target video cutout FPS (8..30, default 24).' },
      max_width: { type: 'integer', description: 'Max video cutout width px (240..1920, default 1080).' },
      place_on_track: str('Optional target video track (e.g. V2 or V3).'),
      backdrop_style: { type: 'string', enum: VALID_BOARD_STYLES, description: 'Optional V1 explainer board backdrop.' },
      behind_text: str('Optional bold headline layered on V2 behind the cutout foreground.'),
      behind_text_entrance: { type: 'string', enum: VALID_TEXT_ENTRANCES, description: 'Entrance motion for behind_text.' },
      replace_clip: bool('Replace clip visual in-place when no backdrop/behind_text is added (default true).'),
    }
  ),
  def(
    'get_ui_state',
    'Get live editor UI state',
    'Returns the current live Vectrail UI state: selected clip IDs, active modal, Magic sidebar state, Command Palette state, active Inspector tab, timeline tool/toggles/zoom, playhead, playing state, and shortcut summary.',
    {},
    [],
    true
  ),
  def(
    'ui_action',
    'Control live editor UI state',
    'Drives Vectrail UI state deterministically (select clips, switch inspector tab, open/close modal, toggle Magic or Command Palette, switch timeline tool/flags/zoom, focus time) so MCP agents and GUI automation stay synchronized.',
    {
      action: {
        type: 'string',
        enum: [
          'select_clips',
          'clear_selection',
          'set_inspector_tab',
          'open_modal',
          'close_modal',
          'toggle_magic',
          'toggle_command_palette',
          'set_tool',
          'set_timeline_flags',
          'zoom_to_fit',
          'focus_time',
          'select_and_focus',
          'open_template_studio',
        ],
        description: 'UI action to perform.',
      },
      clip_ids: { type: 'array', items: { type: 'string' }, description: 'Clip IDs for select_clips.' },
      clip_id: str('Single clip ID for select_and_focus.'),
      tab: { type: 'string', enum: ['clip', 'sequence', 'transcript', 'agent', 'templates'], description: 'Tab for set_inspector_tab or toggle_magic.' },
      modal: {
        type: 'string',
        enum: ['export', 'settings', 'dji', 'media', 'marketplace', 'highlights', 'dubbing', 'rembg'],
        description: 'Modal dialog id for open_modal.',
      },
      open: bool('Explicit open/close boolean for toggle_magic or toggle_command_palette.'),
      tool: { type: 'string', enum: ['select', 'cut'], description: 'Timeline pointer tool for set_tool.' },
      snapping: bool('Snapping toggle for set_timeline_flags.'),
      sticky: bool('Sticky edges toggle for set_timeline_flags.'),
      show_strip: bool('Filmstrip thumbnails toggle for set_timeline_flags.'),
      skim: bool('Timeline skimming toggle for set_timeline_flags.'),
      audio_scrub: bool('Audio scrubbing toggle for set_timeline_flags.'),
      zoom_px: num('Timeline zoom pixels/second (12..240) for set_timeline_flags.'),
      time: num('Playhead time in seconds for focus_time.'),
    },
    ['action']
  ),
  def(
    'run_mcp_batch',
    'Execute a batch of MCP tools',
    'Runs up to 32 MCP tool calls in sequence inside ONE round-trip. Supports referencing JSON output fields from earlier steps via "$prev.field" or "$steps.<index>.field" inside string args (e.g. "$prev.id", "$prev.clip.id", "$steps.0.asset.id"). Cannot nest run_mcp_batch.',
    {
      steps: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            tool: str('Target MCP tool name.'),
            args: { type: 'object', description: 'Arguments object for that tool.' },
          },
          required: ['tool'],
        },
        description: 'Ordered list of {tool, args} calls (1..32).',
      },
      stop_on_error: bool('Stop immediately if a step throws (default true).'),
    },
    ['steps']
  ),
  def(
    'list_templates',
    'List full editing templates',
    'Lists all built-in and saved custom editing templates with aspect, target duration, look, required assets, and blueprint summary.',
    {},
    [],
    true
  ),
  def(
    'get_template',
    'Inspect full template blueprint',
    'Returns the full non-watered-down replication methodology for a template: track layout (V1/V2/V3/A1/A2), required media slots checked against current library assets, exact step-by-step tool parameters, compiled execution prompt, and QA checklist.',
    {
      id: str('Template ID (e.g. explainer-board-4stage, tech-creator-explainer, oral-seven-mnemonics, premium-oral-packaging, vibe-motion-showcase).'),
      locale: { type: 'string', enum: ['en', 'zh'], description: 'Language for compiled prompt (default en).' },
    },
    ['id'],
    true
  ),
  def(
    'apply_template',
    'Apply full template blueprint',
    'Deterministically executes an editing template blueprint across multi-track video/audio: speech cleanup, framing, look grading, explainer boards, white-bordered masks, optional rembg AI cutout, optional Code Motion overlays, speech-rhythm keyframes, captions, procedural SFX cues on A2, and cut-gap QA.',
    {
      template_id: str('Template ID from list_templates.'),
      target_seconds: num('Optional target duration override for montage templates.'),
      board_style: {
        type: 'string',
        enum: VALID_BOARD_STYLES,
        description: 'Optional explainer board texture override (xuan_paper, blackboard, grid_dark, grid_light, studio_dark, linen_warm).',
      },
      render_motion: bool('Render Code Motion overlay assets for templates that include them (default true).'),
      use_rembg: bool('Use local rembg AI matting for non-green-screen subject cutout when applicable (default false).'),
      locale: { type: 'string', enum: ['en', 'zh'] },
    },
    ['template_id']
  ),
];

let registeredMediaImportService: MediaImportService | null = null;
let registeredHighlightClipperService: HighlightClipperService | null = null;
let registeredVoiceDubbingService: VoiceDubbingService | null = null;
let registeredRembgMattingService: RembgMattingService | null = null;
let registeredReplayDispatcher: ((req: ReplayRequest) => Promise<{ ok: boolean; error?: string; outputPath?: string }>) | null = null;

/** Includes fallback services constructed by the standalone/headless CLI. */
export function hasPendingMcpDataWrites():boolean {
  return Boolean(registeredMediaImportService?.hasPendingWrites()||registeredHighlightClipperService?.getHealth().state==='busy'||registeredVoiceDubbingService?.getHealth().state==='busy'||registeredRembgMattingService?.getHealth().state==='busy');
}

export function registerMediaImportServiceForMcp(service: MediaImportService | null): void {
  registeredMediaImportService = service;
}

export function registerHighlightClipperForMcp(service: HighlightClipperService | null): void {
  registeredHighlightClipperService = service;
}

export function registerVoiceDubbingForMcp(service: VoiceDubbingService | null): void {
  registeredVoiceDubbingService = service;
}

export function registerRembgMattingForMcp(service: RembgMattingService | null): void {
  registeredRembgMattingService = service;
}

export function registerReplayDispatcherForMcp(
  fn: ((req: ReplayRequest) => Promise<{ ok: boolean; error?: string; outputPath?: string }>) | null
): void {
  registeredReplayDispatcher = fn;
}

function resolveMediaImportService(store: ProjectStore): MediaImportService {
  if (registeredMediaImportService) return registeredMediaImportService;
  const fallback = new MediaImportService(store);
  registeredMediaImportService = fallback;
  return fallback;
}

function resolveHighlightClipperService(store: ProjectStore): HighlightClipperService {
  // Registered renderer plugin owns the live store. A draft must never call it.
  if (store.isDraft) return new HighlightClipperService(store);
  if (registeredHighlightClipperService) return registeredHighlightClipperService;
  const fallback = new HighlightClipperService(store);
  registeredHighlightClipperService = fallback;
  return fallback;
}

function resolveVoiceDubbingService(store: ProjectStore): VoiceDubbingService {
  if(store.isDraft)throw new Error('Cloud voice operations require an explicit paid-data confirmation in Vectrail Desktop, not an unapproved Agent draft.');
  if (registeredVoiceDubbingService) return registeredVoiceDubbingService;
  const fallback = new VoiceDubbingService(store);
  registeredVoiceDubbingService = fallback;
  return fallback;
}

function resolveRembgMattingService(store: ProjectStore): RembgMattingService {
  if (registeredRembgMattingService) return registeredRembgMattingService;
  const fallback = new RembgMattingService(store);
  registeredRembgMattingService = fallback;
  return fallback;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const asNum = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function ensureVideoTrack(draft: Project, name: string): { id: string } {
  const m = name.trim().toUpperCase().match(/^V(\d+)$/);
  if (!m) throw new Error(`Unknown track ${name}`);
  const idx = Math.min(16, Math.max(1, Number.parseInt(m[1], 10)));
  while (draft.videoTracks.length < idx) addTrack(draft, 'video');
  return draft.videoTracks[idx - 1];
}

function parseOpenDesignPresetArgs(args:Record<string,unknown>) {
  return normalizeOpenDesignClipSettings({presetId:String(args.open_design_preset),title:String(args.title??''),subtitle:String(args.subtitle??''),
    accentColor:String(args.accent_color??''),duration:asNum(args.duration)??5,themeId:typeof args.theme_id==='string'?args.theme_id:undefined,imageAssetId:typeof args.image_asset_id==='string'?args.image_asset_id:undefined});
}
function parseCodeMotionSpec(
  args: Record<string, unknown>,
  defaultWidth: number,
  defaultHeight: number
): CodeMotionSpec {
  if(args.open_design_motion!==undefined) {
    if(args.open_design_preset!==undefined || args.html || args.html_path) throw new Error('Choose one OpenDesign source');
    const spec=validateOpenDesignMotionSpec(args.open_design_motion);
    return {template:'custom_html',html:buildOpenDesignMotionHtml(spec),width:spec.width,height:spec.height,duration:spec.duration,
      transparent:spec.background==='transparent',fps:asNum(args.fps)??24};
  }
  if(args.open_design_preset!==undefined) {
    if(args.html || args.html_path) throw new Error('Choose one OpenDesign source');
    return openDesignCodeMotionSpec(parseOpenDesignPresetArgs(args),asNum(args.width)??defaultWidth,asNum(args.height)??defaultHeight,asNum(args.fps)??24);
  }
  const htmlPath =
    typeof args.html_path === 'string' && args.html_path.trim()
      ? args.html_path.trim()
      : undefined;
  const template = String(
    args.template ?? (htmlPath ? 'custom_html' : 'flowchart_steps')
  ) as CodeMotionTemplateId;
  if (!VALID_CODE_MOTION_TEMPLATES.includes(template)) {
    throw new Error(`Invalid code motion template: ${template}`);
  }
  const lyrics: CodeMotionLyricLine[] | undefined = Array.isArray(args.lyrics)
    ? args.lyrics
        .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === 'object'))
        .map((l) => {
          const start = asNum(l.start) ?? 0;
          const end = asNum(l.end) ?? start + 2;
          const words = Array.isArray(l.words)
            ? l.words
                .filter((w): w is Record<string, unknown> => Boolean(w && typeof w === 'object'))
                .map((w) => ({
                  start: asNum(w.start) ?? start,
                  end: asNum(w.end) ?? end,
                  text: String(w.text ?? ''),
                }))
                .filter((w) => w.text.length > 0)
            : undefined;
          return { start, end, text: String(l.text ?? ''), ...(words?.length ? { words } : {}) };
        })
        .filter((l) => l.text.length > 0)
    : undefined;
  const bpm = asNum(args.bpm);
  return {
    template,
    width: asNum(args.width) ?? defaultWidth,
    height: asNum(args.height) ?? defaultHeight,
    duration: asNum(args.duration) ?? 4,
    fps: asNum(args.fps) ?? 24,
    transparent: typeof args.transparent === 'boolean' ? args.transparent : undefined,
    dark: typeof args.dark === 'boolean' ? args.dark : undefined,
    accentColor: typeof args.accent_color === 'string' ? args.accent_color : undefined,
    title: typeof args.title === 'string' ? args.title : undefined,
    subtitle: typeof args.subtitle === 'string' ? args.subtitle : undefined,
    highlightTag: typeof args.highlight_tag === 'string' ? args.highlight_tag : undefined,
    badge: typeof args.badge === 'string' ? args.badge : undefined,
    filename: typeof args.filename === 'string' ? args.filename : undefined,
    lyrics,
    ...(bpm ? { audioContext: { bpm } } : {}),
    html: typeof args.html === 'string' ? args.html : undefined,
    htmlPath,
    imagePath: typeof args.image_path === 'string' && args.image_path.trim() ? args.image_path.trim() : undefined,
    targetX: asNum(args.target_x),
    targetY: asNum(args.target_y),
    beforeLabel: typeof args.before_label === 'string' ? args.before_label : undefined,
    afterLabel: typeof args.after_label === 'string' ? args.after_label : undefined,
    emphasisWords: Array.isArray(args.emphasis_words) ? args.emphasis_words.map(String) : undefined,
    terminalOutput: Array.isArray(args.terminal_output) ? args.terminal_output.map(String) : undefined,
    steps: Array.isArray(args.steps)
      ? args.steps
          .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
          .map((s) => ({
            label: String(s.label ?? ''),
            cueTime: asNum(s.cue_time) ?? asNum(s.cueTime),
          }))
          .filter((s) => s.label.length > 0)
      : undefined,
    lines: Array.isArray(args.lines)
      ? args.lines
          .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === 'object'))
          .map((l) => ({
            text: String(l.text ?? ''),
            highlight: Boolean(l.highlight),
            cueTime: asNum(l.cue_time) ?? asNum(l.cueTime),
          }))
      : undefined,
    items: Array.isArray(args.items)
      ? args.items
          .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
          .map((it) => ({
            text: String(it.text ?? ''),
            angle: asNum(it.angle),
            x: asNum(it.x),
            y: asNum(it.y),
            delay: asNum(it.delay),
          }))
          .filter((it) => it.text.length > 0)
      : undefined,
    metrics: Array.isArray(args.metrics)
      ? args.metrics
          .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
          .map((m) => ({
            label: String(m.label ?? ''),
            value: String(m.value ?? ''),
            accent: typeof m.accent === 'string' ? m.accent : undefined,
          }))
      : undefined,
    bars: Array.isArray(args.bars)
      ? args.bars
          .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
          .map((b) => ({
            label: String(b.label ?? ''),
            value: asNum(b.value) ?? 0,
            display: typeof b.display === 'string' ? b.display : undefined,
            unit: typeof b.unit === 'string' ? b.unit : undefined,
            color: typeof b.color === 'string' ? b.color : undefined,
            caption: typeof b.caption === 'string' ? b.caption : undefined,
          }))
      : undefined,
    deltaLabel: typeof args.delta_label === 'string' ? args.delta_label : undefined,
    tiers: Array.isArray(args.tiers)
      ? args.tiers
          .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
          .map((t) => ({
            label: String(t.label ?? ''),
            badge: typeof t.badge === 'string' ? t.badge : undefined,
            size: asNum(t.size) ?? 1,
            color: typeof t.color === 'string' ? t.color : undefined,
            note: typeof t.note === 'string' ? t.note : undefined,
          }))
      : undefined,
    altitudes: Array.isArray(args.altitudes)
      ? args.altitudes.map((a) => String(a))
      : undefined,
  };
}

function buildLyricLinesFromWords(
  words: Array<{ start: number; end: number; text: string }>
): CodeMotionLyricLine[] {
  const lines: CodeMotionLyricLine[] = [];
  let cur: Array<{ start: number; end: number; text: string }> = [];
  let weight = 0;
  const flush = () => {
    if (!cur.length) return;
    const hasLatin = cur.some((w) => /[a-zA-Z0-9]/.test(w.text));
    lines.push({
      start: cur[0].start,
      end: cur[cur.length - 1].end,
      text: cur.map((w) => w.text).join(hasLatin ? ' ' : ''),
      words: cur,
    });
    cur = [];
    weight = 0;
  };
  for (const w of words) {
    const prev = cur[cur.length - 1];
    const gap = prev ? w.start - prev.end : 0;
    const wWeight = /[\u4e00-\u9fff]/.test(w.text) ? w.text.length : Math.max(1, Math.ceil(w.text.length / 2));
    if (cur.length && (gap > 0.45 || weight + wWeight > 16)) {
      flush();
    }
    cur.push(w);
    weight += wWeight;
    if (/[。！？.!?]$/.test(w.text)) flush();
  }
  flush();
  return lines;
}

async function resolveCodeMotionSpecWithMedia(
  args: Record<string, unknown>,
  defaultWidth: number,
  defaultHeight: number,
  store: ProjectStore
): Promise<CodeMotionSpec> {
  if(args.open_design_preset!==undefined){
    if(args.open_design_motion!==undefined || args.html || args.html_path) throw new Error('Choose one OpenDesign source');
    return projectOpenDesignSpec(store,parseOpenDesignPresetArgs(args),asNum(args.width)??defaultWidth,asNum(args.height)??defaultHeight,asNum(args.fps)??24);
  }
  const spec = parseCodeMotionSpec(args, defaultWidth, defaultHeight);
  if(args.open_design_motion!==undefined) return spec;
  let audioContext: CodeMotionAudioContext | undefined = spec.audioContext;
  if (typeof args.audio_asset_id === 'string' && args.audio_asset_id.trim()) {
    const aId = args.audio_asset_id.trim();
    const asset = store.project.assets.find((a) => a.id === aId);
    if (!asset) throw new Error(`Unknown audio_asset_id: ${aId}`);
    const ma = store.musicAnalyses[aId] ?? (await analyzeMusicAsset(asset));
    if (ma) {
      store.musicAnalyses[aId] = ma;
      audioContext = {
        bpm: ma.bpm,
        duration: ma.duration,
        beats: ma.beats,
        energy: ma.energy,
      };
      if (asNum(args.duration) === undefined && ma.duration > 0) {
        spec.duration = Math.min(360, Math.max(0.5, ma.duration));
      }
    }
  }
  spec.audioContext = audioContext;

  if (typeof args.transcript_asset_id === 'string' && args.transcript_asset_id.trim()) {
    const tId = args.transcript_asset_id.trim();
    const tr = store.transcripts[tId];
    if (!tr || !tr.words.length) {
      throw new Error(`No transcript found for transcript_asset_id: ${tId}. Call transcribe_media first.`);
    }
    spec.lyricsContext = {
      words: tr.words,
      lines: spec.lyrics?.length ? spec.lyrics : buildLyricLinesFromWords(tr.words),
    };
  } else if (spec.lyrics?.length) {
    spec.lyricsContext = {
      lines: spec.lyrics,
      words: spec.lyrics.flatMap((l) => l.words ?? []),
    };
  }
  if (!spec.imagePath && typeof args.image_asset_id === 'string' && args.image_asset_id.trim()) {
    const imgAsset = store.project.assets.find((a) => a.id === args.image_asset_id!.toString().trim());
    if (!imgAsset) throw new Error(`Unknown image_asset_id: ${args.image_asset_id}`);
    spec.imagePath = imgAsset.path;
  }
  return spec;
}

function assetToJson(
  a: MediaAsset,
  tags?: string[],
  commonTags?: Set<string>,
  hasTranscript?: boolean
) {
  const note = getMediaNote(a.path);
  const shows = tags?.filter((t) => !commonTags?.has(t));
  return {
    id: a.id,
    name: a.name,
    kind: a.kind,
    ...(a.folder ? { folder: a.folder } : {}),
    duration: r3(a.duration),
    width: a.width,
    height: a.height,
    fps: a.fps,
    has_audio: a.hasAudio,
    path: a.path,
    ...(shows && shows.length ? { shows } : {}),
    ...(hasTranscript ? { has_transcript: true } : {}),
    ...(note ? { notes: note.text } : {}),
  };
}

function clipToJson(c: Clip, p: Project) {
  return {
    id: c.id,
    name: clipName(p, c),
    kind: c.kind,
    track: trackLabel(p, c.trackID),
    asset_id: c.assetID,
    start: r3(c.start),
    end: r3(clipEnd(c)),
    duration: r3(c.duration),
    source_start: r3(c.sourceStart ?? 0),
    speed: r3(c.speed ?? 1),
    ...(c.ramp ? { ramp: c.ramp } : {}),
    reversed: Boolean(c.reversed),
    freeze: Boolean(c.freeze),
    gain_db: r3(c.gainDB ?? 0),
    fade_in: r3(c.fadeIn ?? 0),
    fade_out: r3(c.fadeOut ?? 0),
    ...(c.audioEnhance && c.audioEnhance !== 'off' ? { audio_enhance: c.audioEnhance } : {}),
    link_id: c.linkID,
    grade: c.grade,
    transform: c.transform,
    ...(c.chromaKey ? { chroma_key: c.chromaKey } : {}),
    ...(c.lumaKey ? { luma_key: c.lumaKey } : {}),
    ...(c.mask ? { mask: c.mask } : {}),
    ...(c.effects ? { effects: c.effects } : {}),
    ...(c.stabilize && c.stabilize !== 'off' ? { stabilize: c.stabilize } : {}),
    transition_in: c.transitionIn,
    text: c.text
      ? {
          ...c.text,
          color: rgbaToHex(c.text.color),
          ...(c.text.strokeColor ? { strokeColor: rgbaToHex(c.text.strokeColor) } : {}),
          ...(c.text.bgColor ? { bgColor: rgbaToHex(c.text.bgColor) } : {}),
        }
      : undefined,
    color: c.kind === 'solid' ? rgbaToHex(c.color) : undefined,
    captioned: Boolean(c.captioned),
  };
}

function projectToJson(store: ProjectStore) {
  const p = store.project;
  return {
    title: store.title,
    file: store.filePath,
    width: p.width,
    height: p.height,
    fps: p.fps,
    duration: r3(projectDuration(p)),
    playhead: r3(store.playhead),
    viewer_guides: p.viewerGuides ?? 'off',
    play_range: p.playRange,
    tracks: {
      video: p.videoTracks.map((t, i) => ({ name: `V${i + 1}`, id: t.id, hidden: Boolean(t.hidden), locked: Boolean(t.locked) })),
      audio: p.audioTracks.map((t, i) => ({ name: `A${i + 1}`, id: t.id, muted: Boolean(t.muted), solo: Boolean(t.solo), locked: Boolean(t.locked), gain_db: r3(t.gainDB ?? 0) })),
    },
    clips: p.clips.map((c) => clipToJson(c, p)),
    markers: p.markers ?? [],
    captions: p.captions,
  };
}

function requireAsset(args: Record<string, unknown>, p: Project): MediaAsset {
  const id = String(args.asset_id ?? '');
  const a = p.assets.find((x) => x.id === id);
  if (!a) throw new Error(`Unknown asset_id: ${id}`);
  return a;
}

function requireClip(args: Record<string, unknown>, p: Project): Clip {
  const id = String(args.clip_id ?? '');
  const c = p.clips.find((x) => x.id === id);
  if (!c) throw new Error(`Unknown clip_id: ${id}`);
  return c;
}

function downloadFile(urlStr: string, destPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const client = urlStr.startsWith('https:') ? https : http;
    client
      .get(urlStr, (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          downloadFile(res.headers.location, destPath).then(resolve, reject);
          return;
        }
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        const out = fs.createWriteStream(destPath);
        res.pipe(out);
        out.on('finish', () => out.close(() => resolve()));
        out.on('error', reject);
      })
      .on('error', reject);
  });
}

export type MCPContentBlock = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

const textOut = (text: string): MCPContentBlock[] => [{ type: 'text', text }];
const jsonOut = (val: unknown): MCPContentBlock[] => textOut(JSON.stringify(val, null, 2));

function userSkillsDir(): string {
  return getDurableDataDir('Skills');
}

function describeMcpAction(
  name: string,
  args: Record<string, unknown>,
  clientName: string
): {
  actor: string;
  role: ActionRole;
  label: string;
  detail?: string;
  toolName: string;
  clipID?: string;
  assetID?: string;
  time?: number;
} {
  const clipID = typeof args.clip_id === 'string' ? args.clip_id : undefined;
  const assetID = typeof args.asset_id === 'string' ? args.asset_id : undefined;
  const time = asNum(args.time) ?? asNum(args.start);
  let role: ActionRole = 'Vectrail AI';
  let label = name.replace(/_/g, ' ');
  let detail: string | undefined;

  if (name === 'add_clip' || name === 'place_broll' || name === 'place_pip') {
    role = 'Cutter';
    label = name === 'place_pip' ? 'Place PiP overlay' : name === 'place_broll' ? 'Insert B-Roll' : 'Place clip on track';
    if (typeof args.track === 'string') detail = args.track;
  } else if (name === 'split_clip' || name === 'trim_clip' || name === 'move_clip' || name === 'delete_clips') {
    role = 'Cutter';
    label =
      name === 'split_clip'
        ? `Split @ ${(asNum(args.time) ?? 0).toFixed(2)}s`
        : name === 'trim_clip'
        ? 'Trim clip range'
        : name === 'move_clip'
        ? 'Move clip'
        : 'Delete clips';
  } else if (name === 'clean_speech_cuts' || name === 'detect_silence' || name === 'multicam_switch') {
    role = 'Cutter';
    label = name === 'clean_speech_cuts' ? 'Clean speech & pauses' : name === 'detect_silence' ? 'Cut silence' : 'Multicam switch';
  } else if (name === 'set_transition') {
    role = 'Cutter';
    label = `Transition: ${String(args.kind ?? 'dissolve')}`;
  } else if (name === 'set_grade') {
    role = 'Color';
    label = typeof args.look === 'string' && args.look ? `Look: ${args.look}` : 'Adjust color grade';
  } else if (
    name === 'set_zoom' ||
    name === 'set_transform' ||
    name === 'set_speed' ||
    name === 'set_speed_ramp' ||
    name === 'apply_speech_rhythm' ||
    name === 'set_mask' ||
    name === 'set_luma_key' ||
    name === 'set_clip_effects' ||
    name === 'rembg_cutout'
  ) {
    role = 'Motion';
    if (name === 'set_zoom') {
      label = `Zoom ${String(args.mode ?? 'in')}`;
    } else if (name === 'apply_speech_rhythm') {
      label = 'Apply speech rhythm';
    } else if (name === 'set_mask') {
      label = `Mask: ${String(args.shape ?? 'circle')}`;
    } else if (name === 'set_luma_key') {
      label = 'Set luma key';
    } else if (name === 'set_clip_effects') {
      label = 'Set clip FX';
    } else if (name === 'rembg_cutout') {
      label = `AI cutout (${String(args.model ?? 'u2net_human_seg')})`;
    } else if (name === 'set_transform') {
      const sc = asNum(args.scale);
      label = sc !== undefined ? `Scale ${sc.toFixed(2)}x` : 'Set transform';
    } else {
      label = 'Adjust speed curve';
    }
  } else if (
    name === 'add_title' ||
    name === 'set_title_style' ||
    name === 'set_captions' ||
    name === 'translate_captions' ||
    name === 'add_explainer_board'
  ) {
    role = 'Titles';
    label =
      name === 'add_title'
        ? `Title "${String(args.text ?? '').slice(0, 14)}"`
        : name === 'set_captions'
        ? 'Style captions'
        : name === 'translate_captions'
        ? 'Translate captions'
        : name === 'add_explainer_board'
        ? `Board: ${String(args.style ?? 'xuan_paper')}`
        : 'Style title';
  } else if (name === 'set_audio' || name === 'detach_audio' || name === 'j_cut' || name === 'generate_voiceover' || name === 'add_sfx') {
    role = 'Sound';
    label =
      name === 'j_cut'
        ? 'Apply J-Cut audio'
        : name === 'generate_voiceover'
        ? 'AI voiceover'
        : name === 'add_sfx'
        ? `SFX: ${String(args.kind ?? 'whoosh')}`
        : name === 'detach_audio'
        ? 'Detach audio'
        : 'Balance audio';
  } else if (name === 'render_code_motion' || name === 'compose_tech_split' || name === 'compose_opinion_cutout') {
    role = 'Motion';
    const tpl = String(args.template ?? 'custom_html');
    label =
      name === 'compose_tech_split'
        ? 'Compose Tech Split'
        : name === 'compose_opinion_cutout'
        ? 'Compose Opinion Cutout'
        : `CodeMotion: ${tpl}`;
  } else if (name === 'auto_edit') {
    role = 'Vectrail AI';
    label = `Auto edit (${String(args.style ?? 'beat_cut')})`;
  }

  if (!detail && time !== undefined) detail = `${time.toFixed(2)}s`;
  return { actor: clientName || 'Vectrail AI', role, label, detail, toolName: name, clipID, assetID, time };
}

/** Internal-only observation of a real scoped batch child. This is never
 * constructed from model/RPC parameters, and it is not an extra tool call. */
export interface ScopedBatchStepEvent {
  batchId:string;
  index:number;
  toolName:string;
  phase:'running'|'done'|'error';
  /** Explicit target IDs only; do not forward user text/command/tool results. */
  targetArgs:Record<string,unknown>;
  cursor?:AgentCursorState;
}
export interface ScopedBatchObserver {
  batchId:string;
  isCurrent:()=>boolean;
  onStep:(event:ScopedBatchStepEvent)=>void;
}
interface ScopedMcpObserverContext {batch:ScopedBatchObserver;index?:number}
function batchChildFailed(result:MCPContentBlock[]):boolean {
  // Some tools return explicit structured failure rather than throw. Keep
  // the existing aggregate execution contract, but never animate fake success.
  const text=result.find((block):block is {type:'text';text:string}=>block.type==='text')?.text;
  if(!text||text.length>512*1024)return false;
  try{const data=JSON.parse(text);return data!==null&&typeof data==='object'&&!Array.isArray(data)&&(data.ok===false||data.success===false);}catch{return false;}
}

export async function callMCPTool(
  name: string,
  args: Record<string, unknown>,
  store: ProjectStore,
  clientName = 'Agent',
  context?:ScopedMcpObserverContext
): Promise<MCPContentBlock[]> {
  if(context&&!context.batch.isCurrent())throw Error('The editing session has ended.');
  assertDraftToolSafe(store, name, args);
  // The single execution entry for every agent path (MCP over HTTP, the
  // legacy cloud loop, run_mcp_batch recursion and the CLI/Pi adapters).
  // A plugin that is switched off must not be callable at all.
  const owner = pluginIdForTool(name);
  if (owner && !isPluginEnabled(owner)) {
    throw new Error(
      `The "${name}" tool is unavailable because the "${owner}" plugin is disabled. Enable it in the plugin center first.`
    );
  }
  const execute=()=>runWithActionMeta(describeMcpAction(name, args, clientName), () =>
    executeMCPTool(name, args, store, clientName,context)
  );
  if(!context||context.index===undefined)return execute();
  const {batch,index}=context,previousCursor=store.agentCursor;
  const targetArgs:Record<string,unknown>={};
  for(const key of ['clip_id','asset_id'])if(typeof args[key]==='string')targetArgs[key]=args[key];
  const emit=(phase:ScopedBatchStepEvent['phase'],cursor?:AgentCursorState)=>{
    if(!batch.isCurrent())return;
    try{batch.onStep({batchId:batch.batchId,index,toolName:name,phase,targetArgs:{...targetArgs},...(cursor?{cursor:structuredClone(cursor)}:{})});}catch{/* observers cannot change execution */}
  };
  // Only after the real draft and plugin admission checks above.
  emit('running');
  try{
    if(!batch.isCurrent())throw Error('The editing session has ended.');
    const result=await execute();
    if(!batch.isCurrent())throw Error('The editing session has ended.');
    const raw=store.agentCursor;
    if(batchChildFailed(result))emit('error');
    else emit('done',raw!==previousCursor&&raw?.toolName===name?raw:undefined);
    return result;
  }catch(error){emit('error');throw error;}
}

async function executeMCPTool(
  name: string,
  args: Record<string, unknown>,
  store: ProjectStore,
  clientName: string,
  context?:ScopedMcpObserverContext
): Promise<MCPContentBlock[]> {
  const p = store.project;
  const touchCursor = (
    activity: string,
    clipID?: string,
    time?: number,
    extra?: {
      targetKind?: 'asset' | 'viewer' | 'clip' | 'track' | 'inspector' | 'timeline';
      assetID?: string;
      trackID?: string;
    }
  ) => {
    const clip = clipID ? store.project.clips.find((c) => c.id === clipID) : undefined;
    const inferredKind =
      extra?.targetKind ??
      (clipID ? 'clip' : extra?.assetID ? 'asset' : time !== undefined ? 'timeline' : undefined);
    store.setAgentCursor({
      name: clientName,
      activity,
      clipID,
      trackID: extra?.trackID ?? clip?.trackID,
      assetID: extra?.assetID ?? clip?.assetID,
      targetKind: inferredKind,
      time: time ?? clip?.start,
      toolName: name,
    });
  };

  switch (name) {
    case 'discover_import_capability': return jsonOut(discoverImportCapability(args));
    case 'list_plugins': return jsonOut(inspectWorkspacePlugins(args));
    case 'inspect_ffmpeg': return jsonOut(await inspectFfmpeg(args));
    case 'get_workspace_preferences': return jsonOut(getWorkspacePreferences(args));

    case 'list_editing_resources': return jsonOut(discoverEditingResources(args,store));
    case 'get_editing_resource': return jsonOut(getEditingResource(args,store));
    case 'preview_editing_resource': return previewEditingResource(store,args);
    case 'apply_editing_resource': return jsonOut(await applyAgentEditingResource(store,args));
    case 'get_project':
      return jsonOut(projectToJson(store));

    case 'list_media': {
      const taggedAssets = p.assets.map((a) => store.sceneTags[a.id]).filter((t): t is string[] => Boolean(t?.length));
      const tagCounts = new Map<string, number>();
      for (const tags of taggedAssets) {
        for (const tag of new Set(tags)) {
          tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
        }
      }
      const common = new Set<string>();
      if (taggedAssets.length >= 4) {
        for (const [tag, count] of tagCounts.entries()) {
          if (count >= taggedAssets.length * 0.6) common.add(tag);
        }
      }
      return jsonOut(
        p.assets.map((a) => assetToJson(a, store.sceneTags[a.id], common, Boolean(store.transcripts[a.id]?.words?.length)))
      );
    }

    case 'list_looks':
      return jsonOut(BUILT_IN_LOOKS.map((l) => l.name));

    case 'import_media': {
      const paths = Array.isArray(args.paths) ? args.paths.map(String) : [];
      const missing = paths.filter((fp) => !fs.existsSync(fp));
      if (missing.length) throw new Error(`No file at: ${missing.join(', ')}`);
      const candidateCount = collectMediaFiles(paths).length;
      const assets = await store.importFiles(paths);
      return jsonOut({ imported: assets.map((a) => assetToJson(a)), failed: Math.max(0, candidateCount - assets.length) });
    }

    case 'download_media': {
      const url = String(args.url ?? '').trim();
      if (!url.startsWith('https://')) throw new Error('url must be an https link to an audio file.');
      const baseDir = store.filePath ? path.dirname(store.filePath) : path.join(os.homedir(), 'Videos', 'VectrailMedia');
      fs.mkdirSync(baseDir, { recursive: true });
      const ext = path.extname(new URL(url).pathname) || '.mp3';
      const safeName = String(args.name ?? 'audio')
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .replace(/^-|-$/g, '') || 'audio';
      const dest = path.join(baseDir, `${safeName}${ext}`);
      await downloadFile(url, dest);
      const imported = await store.importFiles([dest]);
      if (!imported.length) throw new Error('Downloaded file could not be imported.');
      saveMediaNote(dest, `Downloaded from ${String(args.source_page ?? url)} (${String(args.licence ?? '')})`, clientName);
      return jsonOut({ added: assetToJson(imported[0]), saved_to: dest });
    }

    case 'analyze_media': {
      const asset = requireAsset(args, p);
      touchCursor(`analyzing ${asset.name}`, undefined, undefined, {
        targetKind: 'asset',
        assetID: asset.id,
      });
      if (asset.kind === 'audio') {
        const m = await analyzeMusicAsset(asset);
        if (!m) throw new Error(`Could not analyze audio for ${asset.name}`);
        store.musicAnalyses[asset.id] = m;
        return jsonOut({
          bpm: m.bpm,
          beat_length: r3(60 / m.bpm),
          beat_count: m.beats.length,
          first_beat: r3(m.beats[0] ?? 0),
          bar_starts: m.beats.filter((_, i) => (i - m.barPhase) % 4 === 0).slice(0, 80).map(r3),
        });
      }
      const a = await analyzeVisualAsset(asset);
      if (!a) throw new Error(`Could not analyze visual asset ${asset.name}`);
      store.clipAnalyses[asset.id] = a;
      const tags = computeClipSceneTags(a);
      store.sceneTags[asset.id] = tags;
      const length = asNum(args.moment_length) ?? 2;
      const moments = findBestMoments(a, asset.duration, length, 5);
      const meanLuma = a.samples.reduce((acc, s) => acc + s.luma, 0) / Math.max(1, a.samples.length);
      return jsonOut({
        duration: r3(Math.min(a.duration, asset.duration)),
        best_moments: moments.map((m) => ({ start: r3(m.start), end: r3(m.end), score: r3(m.score), faces: m.faces })),
        average_brightness: r3(meanLuma),
        has_faces: a.samples.some((s) => s.faces > 0),
        tags,
        ...(a.created ? { filmed: a.created } : {}),
      });
    }

    case 'transcribe_media': {
      const asset = requireAsset(args, p);
      if (asset.kind === 'image' || (!asset.hasAudio && asset.kind !== 'audio')) {
        return jsonOut({ asset_id: asset.id, status: 'no_sound', words: [] });
      }
      touchCursor(`transcribing ${asset.name}`, undefined, undefined, {
        targetKind: 'asset',
        assetID: asset.id,
      });
      const tr = await store.transcribeAsset(asset.id, String(args.language ?? 'auto'));
      return jsonOut({
        asset_id: asset.id,
        duration: r3(tr.duration),
        word_count: tr.words.length,
        text: tr.words.map((w) => w.text).join(' '),
      });
    }

    case 'get_transcript': {
      const asset = requireAsset(args, p);
      if (asset.kind === 'image' || (!asset.hasAudio && asset.kind !== 'audio')) {
        return jsonOut({
          asset_id: asset.id,
          status: 'no_sound',
          note: `${asset.name} has no audio track.`,
        });
      }
      let tr = store.transcripts[asset.id];
      if (!tr && findWhisperModel()) {
        touchCursor(`transcribing ${asset.name}`, undefined, undefined, {
          targetKind: 'asset',
          assetID: asset.id,
        });
        tr = await store.transcribeAsset(asset.id, 'auto');
      }
      if (!tr) {
        return jsonOut({
          asset_id: asset.id,
          status: 'unavailable',
          note: 'No Whisper model installed yet; download a model in Settings -> Whisper or call transcribe_media.',
        });
      }
      return jsonOut({
        asset_id: asset.id,
        duration: r3(tr.duration),
        text: tr.words.map((w) => w.text).join(' '),
        ...(args.words ? { words: tr.words } : {}),
      });
    }

    case 'look_at_media': {
      const asset = requireAsset(args, p);
      if (asset.kind === 'audio') throw new Error(`${asset.name} is audio-only; use analyze_media for beats.`);
      touchCursor(`looking at ${asset.name}`, undefined, undefined, {
        targetKind: 'asset',
        assetID: asset.id,
      });
      const frames = asNum(args.frames) ?? 6;
      const times = Array.isArray(args.times) ? args.times.map(Number).filter(Number.isFinite) : undefined;
      const sheet = await buildContactSheet(asset, frames, times);
      if (!sheet) throw new Error(`Could not extract contact sheet for ${asset.name}`);
      const saved = getMediaNote(asset.path);
      const note =
        asset.kind === 'image'
          ? `${asset.name}, a photo.`
          : `${asset.name}, ${r3(asset.duration)}s long. Frames at ${sheet.times.map((t) => `${t.toFixed(1)}s`).join(', ')}.`;
      return [
        { type: 'image', data: sheet.base64, mimeType: 'image/jpeg' },
        { type: 'text', text: note + (saved ? ` Saved notes: ${saved.text}` : ' Save what you see with note_media.') },
      ];
    }

    case 'note_media': {
      const asset = requireAsset(args, p);
      const notes = String(args.notes ?? '').trim();
      if (!notes) throw new Error('notes cannot be empty.');
      saveMediaNote(asset.path, notes, clientName);
      return textOut(`Saved notes for ${asset.name}.`);
    }

    case 'get_frame': {
      if (!p.clips.length) throw new Error('Timeline is empty.');
      const t = asNum(args.time) ?? store.playhead;
      touchCursor(`inspecting frame at ${r3(t)}s`, undefined, t, { targetKind: 'viewer' });
      const activeClips = [...p.clips]
        .filter((c) => {
          if (c.kind === 'audio' || c.start > t || clipEnd(c) < t) return false;
          const tr = p.videoTracks.find((vt) => vt.id === c.trackID);
          return !tr?.hidden;
        })
        .sort((a, b) => {
          const ia = p.videoTracks.findIndex((tr) => tr.id === a.trackID);
          const ib = p.videoTracks.findIndex((tr) => tr.id === b.trackID);
          return ib - ia;
        });
      if (!activeClips.length) throw new Error(`No visual clip at ${r3(t)}s.`);
      const baseClip = [...activeClips].reverse().find((c) => c.kind === 'video' || c.kind === 'image') ?? activeClips[0];
      const hasActiveCaption =
        Boolean(p.captions && !p.captions.hidden) &&
        buildCaptionBlocks(p, store.transcripts).some((b) => t >= b.start && t <= b.end);
      const needsComposite =
        activeClips.length > 1 ||
        hasActiveCaption ||
        baseClip.kind === 'solid' ||
        baseClip.kind === 'text' ||
        Boolean(baseClip.grade && !isGradeNeutral(baseClip.grade)) ||
        Boolean(baseClip.transform) ||
        Boolean(baseClip.mask) ||
        Boolean(baseClip.lumaKey) ||
        Boolean(baseClip.effects) ||
        Boolean(baseClip.stabilize && baseClip.stabilize !== 'off');

      if (needsComposite) {
        const compBuf = await renderTimelineFrameJpeg(p, t, store.transcripts, 854);
        if (compBuf) {
          const layerNames = [...activeClips].reverse().map((c) => clipName(p, c));
          return [
            { type: 'image', data: compBuf.toString('base64'), mimeType: 'image/jpeg' },
            { type: 'text', text: `Composited frame at timeline ${r3(t)}s. Layers: ${layerNames.join(' + ')}.` },
          ];
        }
      }

      const overlays = activeClips
        .filter((c) => c.kind === 'text')
        .map((c) => c.text?.string ?? 'Title');
      const clip = baseClip;
      if (clip.kind === 'solid' || clip.kind === 'text') {
        return textOut(`At ${r3(t)}s: ${clip.kind} clip "${clipName(p, clip)}"`);
      }
      const asset = p.assets.find((a) => a.id === clip.assetID);
      if (!asset) throw new Error('Missing source asset for clip.');
      const rawSrc = clip.kind === 'image' ? 0 : clipSourceTimeAt(clip, t);
      const srcTime =
        clip.kind === 'video' && clip.reversed
          ? Math.max(0, Math.min(Math.max(0, asset.duration - 0.02), asset.duration - rawSrc))
          : rawSrc;
      const buf = await extractFrameJpeg(asset.path, srcTime, 640);
      const overlayNote = overlays.length ? ` Overlays: ${overlays.join(', ')}.` : '';
      return [
        { type: 'image', data: buf.toString('base64'), mimeType: 'image/jpeg' },
        { type: 'text', text: `Frame from ${asset.name} at timeline ${r3(t)}s (source ${r3(srcTime)}s).${overlayNote}` },
      ];
    }

    case 'search_media': {
      const shows = String(args.shows ?? '').toLowerCase().trim().split(/\s+/).filter(Boolean);
      const said = String(args.said ?? '').toLowerCase().trim();
      const matches = p.assets.filter((a) => {
        const noteParts = [
          getMediaNote(a.path)?.text ?? '',
          a.name,
          ...(store.sceneTags[a.id] ?? []),
        ];
        const note = noteParts.join(' ').toLowerCase();
        const trText = (store.transcripts[a.id]?.words.map((w) => w.text).join(' ') ?? '').toLowerCase();
        const okShows = shows.length === 0 || shows.every((w) => note.includes(w));
        const okSaid = !said || trText.includes(said);
        return okShows && okSaid;
      });
      return jsonOut(
        matches.map((a) => assetToJson(a, store.sceneTags[a.id], undefined, Boolean(store.transcripts[a.id]?.words?.length)))
      );
    }

    case 'add_clip': {
      const asset = requireAsset(args, p);
      const audioOnly = asset.kind === 'audio';
      const track = resolveTrackByName(p, String(args.track ?? (audioOnly ? 'A1' : 'V1')), audioOnly ? 'audio' : 'video');
      if (!track) throw new Error(`Invalid track: ${String(args.track)}`);
      const trackMax = p.clips.filter((c) => c.trackID === track.id).reduce((mx, c) => Math.max(mx, clipEnd(c)), 0);
      const start = Math.max(0, asNum(args.start) ?? trackMax);
      const sourceStart = Math.max(0, asNum(args.source_start) ?? 0);
      if (asset.kind !== 'image' && sourceStart >= asset.duration - 0.05) {
        throw new Error(`source_start exceeds duration of ${asset.name}`);
      }
      const rest = asset.kind === 'image' ? 5 : asset.duration - sourceStart;
      const dur = Math.max(1 / p.fps, Math.min(asNum(args.duration) ?? rest, asset.kind === 'image' ? 3600 : rest));
      let addedClips: Clip[] = [];
      store.mutate((draft) => {
        const audioTrackID = audioOnly
          ? track.id
          : freeTrack(draft, 'audio', start, dur) ?? draft.audioTracks[0]?.id ?? addTrack(draft, 'audio').id;
        addedClips = makeClipsForAsset(draft, asset, start, audioOnly ? draft.videoTracks[0].id : track.id, audioTrackID, sourceStart, dur);
        draft.clips.push(...addedClips);
        resolveOverlaps(draft, new Set(addedClips.map((c) => c.id)));
      });
      touchCursor(`placing ${asset.name}`, addedClips[0]?.id, start);
      return jsonOut({ added: addedClips.map((c) => clipToJson(c, store.project)) });
    }

    case 'add_title': {
      const text = String(args.text ?? '').trim();
      if (!text) throw new Error('Title text is required.');
      const start = snapFrame(Math.max(0, asNum(args.start) ?? 0), p.fps);
      const duration = snapFrame(Math.max(0.2, asNum(args.duration) ?? 3), p.fps);
      let created!: Clip;
      store.mutate((draft) => {
        let trackID: string;
        if (typeof args.track === 'string') {
          trackID = ensureVideoTrack(draft, args.track).id;
        } else {
          const freeUpper = draft.videoTracks
            .slice(1)
            .find((t) => !draft.clips.some((c) => c.trackID === t.id && c.start < start + duration && clipEnd(c) > start));
          trackID = freeUpper?.id ?? addTrack(draft, 'video').id;
        }
        const tColor = (typeof args.color === 'string' && hexToRgba(args.color)) || { r: 1, g: 1, b: 1, a: 1 };
        const sColor = typeof args.stroke_color === 'string' ? hexToRgba(args.stroke_color) : undefined;
        const bColor = typeof args.bg_color === 'string' && args.bg_color.toLowerCase() !== 'none'
          ? hexToRgba(args.bg_color)
          : undefined;
        const entrance =
          typeof args.entrance === 'string' && VALID_TEXT_ENTRANCES.includes(args.entrance as TextEntrance)
            ? (args.entrance as TextEntrance)
            : undefined;
        created = {
          id: newId(),
          trackID,
          kind: 'text',
          start,
          duration,
          text: {
            string: text,
            fontName: '',
            bold: true,
            size: asNum(args.size) !== undefined ? clamp(asNum(args.size)!, 12, 600) : 110,
            color: tColor,
            x: asNum(args.x) !== undefined ? clamp(asNum(args.x)!, 0, 1) : 0.5,
            y: asNum(args.y) !== undefined ? clamp(asNum(args.y)!, 0, 1) : 0.5,
            ...(asNum(args.rotation) !== undefined ? { rotation: clamp(asNum(args.rotation)!, -180, 180) } : {}),
            ...(asNum(args.stroke_width) !== undefined ? { strokeWidth: clamp(asNum(args.stroke_width)!, 0, 24) } : {}),
            ...(sColor ? { strokeColor: sColor } : {}),
            ...(bColor ? { bgColor: { ...bColor, a: 0.92 } } : {}),
            ...(entrance ? { entrance } : {}),
          },
        };
        draft.clips.push(created);
        resolveOverlaps(draft, new Set([created.id]));
      });
      touchCursor(`adding title "${text}"`, created.id, start);
      return jsonOut(clipToJson(created, store.project));
    }

    case 'add_solid': {
      const color = args.color ? hexToRgba(String(args.color)) : { r: 0, g: 0, b: 0, a: 1 };
      if (!color) throw new Error('Invalid hex color.');
      const start = snapFrame(Math.max(0, asNum(args.start) ?? 0), p.fps);
      const duration = snapFrame(Math.max(1 / p.fps, asNum(args.duration) ?? 3), p.fps);
      let created!: Clip;
      store.mutate((draft) => {
        const trackID =
          typeof args.track === 'string'
            ? resolveTrackByName(draft, args.track, 'video')?.id ?? draft.videoTracks[0].id
            : freeTrack(draft, 'video', start, duration) ?? addTrack(draft, 'video').id;
        created = { id: newId(), trackID, kind: 'solid', start, duration, color };
        draft.clips.push(created);
        resolveOverlaps(draft, new Set([created.id]));
      });
      touchCursor('adding solid', created.id, start);
      return jsonOut(clipToJson(created, store.project));
    }

    case 'set_solid_color': {
      const c = requireClip(args, p);
      if (c.kind !== 'solid') throw new Error('Clip is not a solid.');
      const color = hexToRgba(String(args.color ?? ''));
      if (!color) throw new Error('color must be hex like #1A1A1A.');
      store.mutate((draft) => {
        const target = draft.clips.find((x) => x.id === c.id);
        if (target) target.color = color;
      });
      touchCursor('changing solid colour', c.id, c.start);
      return jsonOut(clipToJson(store.project.clips.find((x) => x.id === c.id)!, store.project));
    }

    case 'move_clip': {
      const c = requireClip(args, p);
      const newStart = snapFrame(Math.max(0, asNum(args.start) ?? c.start), p.fps);
      const groupIds = linkedIds(p, [c.id]);
      store.mutate((draft) => {
        const delta = newStart - c.start;
        for (const item of draft.clips) {
          if (!groupIds.has(item.id)) continue;
          item.start = Math.max(0, snapFrame(item.start + delta, draft.fps));
          if (item.id === c.id && typeof args.track === 'string') {
            const expectedKind: TrackKind = item.kind === 'audio' ? 'audio' : 'video';
            const tr = resolveTrackByName(draft, args.track, expectedKind);
            if (!tr) throw new Error(`Invalid track ${args.track}`);
            item.trackID = tr.id;
          }
        }
        resolveOverlaps(draft, groupIds);
      });
      touchCursor(`moving ${clipName(p, c)}`, c.id, newStart);
      return jsonOut([...groupIds].map((id) => clipToJson(store.project.clips.find((x) => x.id === id)!, store.project)));
    }

    case 'trim_clip': {
      const c = requireClip(args, p);
      const groupIds = linkedIds(p, [c.id]);
      const newStart = asNum(args.start);
      const newEnd = asNum(args.end);
      if (newStart === undefined && newEnd === undefined) throw new Error('Provide start and/or end.');
      store.mutate((draft) => {
        for (const item of draft.clips) {
          if (!groupIds.has(item.id)) continue;
          if (newStart !== undefined) trimClipHead(item, snapFrame(Math.max(0, newStart), draft.fps));
          if (newEnd !== undefined) trimClipTail(item, snapFrame(Math.max(item.start + 1 / draft.fps, newEnd), draft.fps));
        }
        resolveOverlaps(draft, groupIds);
      });
      touchCursor(`trimming ${clipName(p, c)}`, c.id, newStart ?? c.start);
      return jsonOut([...groupIds].map((id) => clipToJson(store.project.clips.find((x) => x.id === id)!, store.project)));
    }

    case 'split_clip': {
      const c = requireClip(args, p);
      const at = snapFrame(asNum(args.at) ?? store.playhead, p.fps);
      const groupIds = [...linkedIds(p, [c.id])];
      let created: string[] = [];
      store.mutate((draft) => {
        created = splitClipsAt(draft, groupIds, at);
      });
      if (!created.length) throw new Error('Split point must be inside the clip.');
      touchCursor(`splitting ${clipName(p, c)}`, created[0], at);
      return jsonOut(created.map((id) => clipToJson(store.project.clips.find((x) => x.id === id)!, store.project)));
    }

    case 'delete_clips': {
      const ids = Array.isArray(args.clip_ids) ? args.clip_ids.map(String) : [];
      const group = linkedIds(p, ids);
      store.mutate((draft) => {
        removeClips(draft, group, Boolean(args.ripple));
      });
      touchCursor('removing clips');
      return textOut(`Deleted ${group.size} clip(s).`);
    }

    case 'duplicate_clip': {
      const c = requireClip(args, p);
      let copies: Clip[] = [];
      store.mutate((draft) => {
        copies = duplicateClips(draft, [c.id], asNum(args.start));
      });
      touchCursor(`duplicating ${clipName(p, c)}`, copies[0]?.id, copies[0]?.start);
      return jsonOut(copies.map((x) => clipToJson(x, store.project)));
    }

    case 'set_speed': {
      const c = requireClip(args, p);
      const speed = clamp(asNum(args.speed) ?? 1, 0.05, 100);
      const groupIds = [...linkedIds(p, [c.id])];
      store.mutate((draft) => {
        for (const id of groupIds) {
          const item = draft.clips.find((x) => x.id === id);
          if (!item) continue;
          retimeClip(item, (t) => snapFrame(t, draft.fps), 1 / draft.fps, (x) => {
            x.speed = speed;
          });
        }
        resolveOverlaps(draft, new Set(groupIds));
      });
      touchCursor(`setting speed ${speed}x`, c.id, c.start);
      return jsonOut(groupIds.map((id) => clipToJson(store.project.clips.find((x) => x.id === id)!, store.project)));
    }

    case 'set_speed_ramp': {
      const c = requireClip(args, p);
      const groupIds = [...linkedIds(p, [c.id])];
      store.mutate((draft) => {
        for (const id of groupIds) {
          const item = draft.clips.find((x) => x.id === id);
          if (!item) continue;
          retimeClip(item, (t) => snapFrame(t, draft.fps), 1 / draft.fps, (x) => {
            if (args.remove) {
              x.ramp = undefined;
              return;
            }
            const s0 = x.sourceStart ?? 0;
            const s1 = s0 + clipSourceLength(x);
            const spd = clamp(asNum(args.speed) ?? 0.5, 0.05, 100);
            const around = clamp(asNum(args.around) ?? 1, 0.05, 100);
            const ease = Math.max(0.05, asNum(args.ease) ?? 0.4);
            const inTo = asNum(args.from) ?? s0;
            const outFrom = asNum(args.to) ?? s1;
            const ramp: SpeedRamp = {
              inFrom: Math.max(s0, inTo - ease),
              inTo,
              outFrom,
              outTo: Math.min(s1, outFrom + ease),
              startSpeed: around,
              endSpeed: around,
            };
            x.speed = spd;
            x.ramp = ramp;
          });
        }
        resolveOverlaps(draft, new Set(groupIds));
      });
      touchCursor(`setting speed ramp`, c.id, c.start);
      return jsonOut(groupIds.map((id) => clipToJson(store.project.clips.find((x) => x.id === id)!, store.project)));
    }

    case 'reverse_clip': {
      const c = requireClip(args, p);
      let group: string[] = [];
      store.mutate((draft) => {
        group = reverseClipGroup(draft, c.id);
      });
      touchCursor(`reversing ${clipName(p, c)}`, c.id, c.start);
      return jsonOut(group.map((id) => clipToJson(store.project.clips.find((x) => x.id === id)!, store.project)));
    }

    case 'freeze_frame': {
      const c = requireClip(args, p);
      let frozen: Clip | undefined;
      store.mutate((draft) => {
        frozen = freezeFrameClip(draft, c.id, asNum(args.at), asNum(args.seconds) ?? 2);
      });
      if (!frozen) throw new Error('Freeze frame requires a video clip.');
      touchCursor(`freezing frame`, frozen.id, frozen.start);
      return jsonOut(clipToJson(frozen, store.project));
    }

    case 'detach_audio': {
      const c = requireClip(args, p);
      let ids: string[] = [];
      store.mutate((draft) => {
        ids = detachAudioLinks(draft, [c.id]);
      });
      touchCursor('detaching audio', c.id, c.start);
      return jsonOut(ids.map((id) => clipToJson(store.project.clips.find((x) => x.id === id)!, store.project)));
    }

    case 'set_grade': {
      const ids = Array.isArray(args.clip_ids)
        ? args.clip_ids.map(String)
        : typeof args.clip_id === 'string'
        ? [args.clip_id]
        : [];
      if (!ids.length) throw new Error('Provide clip_ids or clip_id.');
      store.mutate((draft) => {
        for (const id of ids) {
          const c = draft.clips.find((x) => x.id === id);
          if (!c || c.kind === 'audio') continue;
          const g: ColorGrade = { ...(c.grade ?? {}) };
          if (typeof args.look === 'string') {
            if (args.look === 'none') {
              g.look = undefined;
            } else if (findBuiltInLook(args.look) || (args.look.endsWith('.cube') && fs.existsSync(args.look) && parseCubeText(fs.readFileSync(args.look, 'utf8')))) {
              g.look = args.look;
            } else {
              throw new Error(`Unknown look: ${args.look}`);
            }
          }
          if (asNum(args.look_intensity) !== undefined) g.lookIntensity = clamp(asNum(args.look_intensity)!, 0, 1);
          if (asNum(args.exposure) !== undefined) g.exposure = clamp(asNum(args.exposure)!, -2, 2);
          if (asNum(args.contrast) !== undefined) g.contrast = clamp(asNum(args.contrast)!, -50, 50);
          if (asNum(args.saturation) !== undefined) g.saturation = clamp(asNum(args.saturation)!, -100, 100);
          if (asNum(args.temperature) !== undefined) g.temperature = clamp(asNum(args.temperature)!, -50, 50);
          if (asNum(args.tint) !== undefined) g.tint = clamp(asNum(args.tint)!, -50, 50);
          const parseWheel = (raw: unknown): WheelPoint | undefined => {
            if (!raw || typeof raw !== 'object') return undefined;
            const obj = raw as Record<string, unknown>;
            const x = asNum(obj.x);
            const y = asNum(obj.y);
            if (x === undefined && y === undefined) return undefined;
            return { x: clamp(x ?? 0, -1, 1), y: clamp(y ?? 0, -1, 1) };
          };
          const sh = parseWheel(args.shadows);
          if (sh) g.shadows = sh;
          const mid = parseWheel(args.midtones);
          if (mid) g.midtones = mid;
          const hi = parseWheel(args.highlights);
          if (hi) g.highlights = hi;
          c.grade = isGradeNeutral(g) ? undefined : g;
        }
      });
      touchCursor('grading clips', ids[0], undefined, { targetKind: 'inspector' });
      return jsonOut(ids.map((id) => clipToJson(store.project.clips.find((x) => x.id === id)!, store.project)));
    }

    case 'set_audio': {
      const c = requireClip(args, p);
      store.mutate((draft) => {
        const item = draft.clips.find((x) => x.id === c.id);
        if (!item) return;
        if (asNum(args.gain_db) !== undefined) item.gainDB = clamp(asNum(args.gain_db)!, -60, 12);
        if (asNum(args.fade_in) !== undefined) item.fadeIn = clamp(asNum(args.fade_in)!, 0, item.duration);
        if (asNum(args.fade_out) !== undefined) item.fadeOut = clamp(asNum(args.fade_out)!, 0, item.duration);
        if (typeof args.enhance === 'string') {
          if (!['off', 'denoise', 'studio'].includes(args.enhance)) {
            throw new Error('enhance must be off, denoise, or studio.');
          }
          item.audioEnhance = args.enhance as AudioEnhanceMode;
        }
      });
      touchCursor('mixing audio', c.id, c.start);
      return jsonOut(clipToJson(store.project.clips.find((x) => x.id === c.id)!, store.project));
    }

    case 'set_transition': {
      const c = requireClip(args, p);
      const kind = String(args.kind ?? 'dissolve');
      store.mutate((draft) => {
        const item = draft.clips.find((x) => x.id === c.id);
        if (!item) return;
        if (kind === 'none') {
          item.transitionIn = undefined;
        } else {
          if (!VALID_TRANSITION_KINDS.includes(kind as TransitionKind)) {
            throw new Error(`kind must be one of ${VALID_TRANSITION_KINDS.join(', ')}, or none.`);
          }
          item.transitionIn = { kind: kind as TransitionKind, duration: Math.max(0.04, asNum(args.duration) ?? 0.5) };
        }
      });
      touchCursor('adding transition', c.id, c.start);
      return jsonOut(clipToJson(store.project.clips.find((x) => x.id === c.id)!, store.project));
    }

    case 'set_transform': {
      const c = requireClip(args, p);
      store.mutate((draft) => {
        const item = draft.clips.find((x) => x.id === c.id);
        if (!item) return;
        if (args.reset) {
          item.transform = undefined;
          return;
        }
        const cur = item.transform ?? { scale: 1, x: 0, y: 0 };
        let nextKeyframes = cur.keyframes;
        if (Array.isArray(args.keyframes)) {
          nextKeyframes = args.keyframes
            .filter((k): k is Record<string, unknown> => Boolean(k && typeof k === 'object'))
            .map((k) => {
              const kf: TransformKeyframe = {
                time: clamp(asNum(k.time) ?? 0, 0, item.duration),
              };
              if (asNum(k.scale) !== undefined) kf.scale = clamp(asNum(k.scale)!, 0.05, 10);
              if (asNum(k.scaleX ?? k.scale_x) !== undefined) kf.scaleX = clamp(asNum(k.scaleX ?? k.scale_x)!, 0.2, 4);
              if (asNum(k.scaleY ?? k.scale_y) !== undefined) kf.scaleY = clamp(asNum(k.scaleY ?? k.scale_y)!, 0.2, 4);
              if (asNum(k.x) !== undefined) kf.x = asNum(k.x)!;
              if (asNum(k.y) !== undefined) kf.y = asNum(k.y)!;
              if (asNum(k.rotation) !== undefined) kf.rotation = clamp(asNum(k.rotation)!, -360, 360);
              if (asNum(k.skewX ?? k.skew_x) !== undefined) kf.skewX = clamp(asNum(k.skewX ?? k.skew_x)!, -40, 40);
              if (asNum(k.skewY ?? k.skew_y) !== undefined) kf.skewY = clamp(asNum(k.skewY ?? k.skew_y)!, -40, 40);
              if (asNum(k.opacity) !== undefined) kf.opacity = clamp(asNum(k.opacity)!, 0, 1);
              if (k.easing === 'linear' || k.easing === 'smooth') kf.easing = k.easing;
              return kf;
            })
            .sort((a, b) => a.time - b.time);
          if (!nextKeyframes.length) nextKeyframes = undefined;
        }
        const normCrop = normalizeCrop({
          cropLeft: asNum(args.crop_left) ?? cur.cropLeft,
          cropRight: asNum(args.crop_right) ?? cur.cropRight,
          cropTop: asNum(args.crop_top) ?? cur.cropTop,
          cropBottom: asNum(args.crop_bottom) ?? cur.cropBottom,
        });
        const warpMode = typeof args.warp === 'string' ? args.warp : undefined;
        let nextScaleX = asNum(args.scale_x) !== undefined ? clamp(asNum(args.scale_x)!, 0.2, 4) : cur.scaleX;
        let nextScaleY = asNum(args.scale_y) !== undefined ? clamp(asNum(args.scale_y)!, 0.2, 4) : cur.scaleY;
        let nextSkewX = asNum(args.skew_x) !== undefined ? clamp(asNum(args.skew_x)!, -40, 40) : cur.skewX;
        let nextSkewY = asNum(args.skew_y) !== undefined ? clamp(asNum(args.skew_y)!, -40, 40) : cur.skewY;
        if (warpMode === 'tiltLeft') {
          nextSkewX = -10;
          nextSkewY = -6;
        } else if (warpMode === 'tiltRight') {
          nextSkewX = 10;
          nextSkewY = 6;
        } else if (warpMode === 'squash') {
          nextScaleX = 1.18;
          nextScaleY = 0.84;
        } else if (warpMode === 'stretch') {
          nextScaleX = 0.86;
          nextScaleY = 1.16;
        } else if (warpMode === 'none') {
          nextScaleX = undefined;
          nextScaleY = undefined;
          nextSkewX = undefined;
          nextSkewY = undefined;
        }
        item.transform = {
          ...cur,
          scale: asNum(args.scale) !== undefined ? clamp(asNum(args.scale)!, 0.05, 10) : cur.scale,
          scaleX: nextScaleX,
          scaleY: nextScaleY,
          x: asNum(args.x) ?? cur.x,
          y: asNum(args.y) ?? cur.y,
          rotation: asNum(args.rotation) !== undefined ? clamp(asNum(args.rotation)!, -360, 360) : cur.rotation,
          skewX: nextSkewX,
          skewY: nextSkewY,
          opacity: asNum(args.opacity) !== undefined ? clamp(asNum(args.opacity)!, 0, 1) : cur.opacity,
          cropLeft: normCrop.left,
          cropRight: normCrop.right,
          cropTop: normCrop.top,
          cropBottom: normCrop.bottom,
          cornerRadius:
            asNum(args.corner_radius) !== undefined
              ? clamp(asNum(args.corner_radius)!, 0, 0.5)
              : cur.cornerRadius,
          borderWidth:
            asNum(args.border_width) !== undefined
              ? clamp(asNum(args.border_width)!, 0, 32)
              : cur.borderWidth,
          borderColor:
            typeof args.border_color === 'string' && args.border_color.trim()
              ? args.border_color.trim()
              : cur.borderColor,
          keyframes: nextKeyframes,
        };
      });
      touchCursor('framing clip', c.id, c.start);
      return jsonOut(clipToJson(store.project.clips.find((x) => x.id === c.id)!, store.project));
    }

    case 'apply_speech_rhythm': {
      const c = requireClip(args, p);
      if (c.kind !== 'video') throw new Error('apply_speech_rhythm requires a video clip.');
      const tr = c.assetID ? store.transcripts[c.assetID] : undefined;
      if (!tr?.words?.length) {
        throw new Error('No transcript found for this clip. Call transcribe_media first.');
      }
      const plan = planSpeechRhythmKeyframes(c, tr, {
        emphasisWords: Array.isArray(args.emphasis_words) ? args.emphasis_words.map(String) : undefined,
        negativeWords: Array.isArray(args.negative_words) ? args.negative_words.map(String) : undefined,
        emphasisScale: asNum(args.emphasis_scale),
        negativeScale: asNum(args.negative_scale),
        creativeWarp: Boolean(args.creative_warp),
      });
      if (!plan.hits.length) {
        return jsonOut({
          clip_id: c.id,
          hits_count: 0,
          emphasis_count: 0,
          negative_count: 0,
          hits: [],
          message: 'No emphasis or negative cue words matched in transcript.',
        });
      }
      store.mutate((draft) => {
        const item = draft.clips.find((x) => x.id === c.id);
        if (!item) return;
        item.transform = {
          ...(item.transform ?? { scale: 1, x: 0, y: 0 }),
          keyframes: plan.keyframes,
        };
      });
      touchCursor('applying speech rhythm', c.id, c.start);
      return jsonOut({
        clip_id: c.id,
        hits_count: plan.hits.length,
        emphasis_count: plan.hits.filter((h) => h.kind === 'emphasis').length,
        negative_count: plan.hits.filter((h) => h.kind === 'negative').length,
        hits: plan.hits,
        clip: clipToJson(store.project.clips.find((x) => x.id === c.id)!, store.project),
      });
    }

    case 'plan_talking_head_packaging': {
      const c = requireClip(args, p);
      const tr = c.assetID ? store.transcripts[c.assetID] : undefined;
      if (!tr?.words?.length) {
        throw new Error('No transcript found for this clip. Call transcribe_media first.');
      }
      const plan = classifySpeechScript(c, tr);
      const applyEmph = args.apply_emphasis === true;
      const applyPackaging = Boolean(args.apply_packaging);
      const presetArg = typeof args.preset === 'string' ? args.preset : undefined;
      if (presetArg && !VALID_CAPTION_PRESETS.includes(presetArg as CaptionPreset)) {
        throw new Error(`preset must be one of ${VALID_CAPTION_PRESETS.join(', ')}.`);
      }
      const rhythm = applyPackaging && c.kind === 'video' ? planSpeechRhythmKeyframes(c, tr, { creativeWarp: true }) : undefined;
      if (applyEmph || presetArg || (rhythm && rhythm.hits.length > 0)) {
        store.mutate((draft) => {
          if (!draft.captions) draft.captions = defaultCaptionStyle();
          if (applyEmph && plan.emphasisWords.length) {
            const merged = new Set([...(draft.captions.emphasisWords ?? []), ...plan.emphasisWords]);
            draft.captions.emphasisWords = Array.from(merged).slice(0, 28);
            const target = draft.clips.find((x) => x.id === c.id);
            if (target) target.captioned = true;
          }
          if (presetArg) {
            draft.captions.preset = presetArg as CaptionPreset;
          }
          if (rhythm && rhythm.hits.length > 0) {
            const target = draft.clips.find((x) => x.id === c.id);
            if (target) {
              target.transform = {
                ...(target.transform ?? { scale: 1, x: 0, y: 0 }),
                keyframes: rhythm.keyframes,
              };
            }
          }
        });
        touchCursor('planning talking-head packaging', c.id, c.start);
      }
      let placedMotionClipId: string | undefined;
      let placedSfxClipId: string | undefined;
      if (applyPackaging) {
        const quoteSegs = plan.segments.filter((s) => s.category === 'golden_quote').slice(0, 3);
        const emphSeg = plan.segments.find((s) => s.category === 'emphasis_word');
        const motionSpec: CodeMotionSpec = quoteSegs.length
          ? {
              template: 'morph_cards',
              width: Math.max(320, Math.round(p.width * 0.65)),
              height: Math.max(180, Math.round(p.height * 0.28)),
              duration: Math.min(4.5, Math.max(2.4, c.duration * 0.6)),
              fps: 24,
              transparent: true,
              dark: true,
              lines: quoteSegs.map((q) => ({ text: q.text })),
            }
          : {
              template: 'talk_pack_frame',
              width: p.width,
              height: p.height,
              duration: Math.min(4.5, c.duration),
              fps: 24,
              transparent: true,
              dark: true,
              title: emphSeg?.text.slice(0, 18) || '重点精讲',
            };
        const rendered = await renderCodeMotionVideo(motionSpec);
        const imported = await store.importFiles([rendered.filePath]);
        const asset = imported[0] ?? store.project.assets.find((a) => a.path === rendered.filePath);
        if (asset) {
          const placeStart = quoteSegs[0]?.start ?? emphSeg?.start ?? c.start;
          store.mutate((draft) => {
            while (draft.videoTracks.length < 2) addTrack(draft, 'video');
            const v2 = draft.videoTracks[1];
            const a1 = draft.audioTracks[0]?.id ?? addTrack(draft, 'audio').id;
            const made = makeClipsForAsset(draft, asset, placeStart, v2.id, a1, 0, rendered.duration).filter(
              (x) => x.kind !== 'audio'
            );
            for (const mc of made) {
              delete mc.linkID;
              if (motionSpec.template !== 'talk_pack_frame') {
                mc.transform = { scale: 0.72, x: 0, y: -0.22 };
              }
              placedMotionClipId = mc.id;
              draft.clips.push(mc);
            }
            resolveOverlaps(draft, new Set(made.map((x) => x.id)));
          });
        }
        const sfxKind: SfxKind = plan.segments.some((s) => s.category === 'transition') ? 'whoosh' : 'ding';
        const sfxPath = ensureSfxWav(sfxKind);
        const sfxImported = await store.importFiles([sfxPath]);
        const sfxAsset = sfxImported[0] ?? store.project.assets.find((a) => a.path === sfxPath);
        if (sfxAsset) {
          const sfxStart = snapFrame(Math.max(0, quoteSegs[0]?.start ?? emphSeg?.start ?? c.start), p.fps);
          store.mutate((draft) => {
            while (draft.audioTracks.length < 2) addTrack(draft, 'audio');
            const a2 = draft.audioTracks[1];
            const v1 = draft.videoTracks[0]?.id ?? addTrack(draft, 'video').id;
            const madeSfx = makeClipsForAsset(draft, sfxAsset, sfxStart, v1, a2.id, 0, sfxAsset.duration);
            for (const sc of madeSfx) {
              if (sc.kind === 'audio') {
                sc.gainDB = -8;
                placedSfxClipId = sc.id;
                draft.clips.push(sc);
              }
            }
            resolveOverlaps(draft, new Set(placedSfxClipId ? [placedSfxClipId] : []));
          });
        }
      }
      return jsonOut({
        clip_id: c.id,
        counts: plan.counts,
        emphasis_words: plan.emphasisWords,
        segments: plan.segments,
        captions: store.project.captions,
        ...(rhythm ? { rhythm_hits: rhythm.hits.length } : {}),
        ...(placedMotionClipId ? { placed_motion_clip_id: placedMotionClipId } : {}),
        ...(placedSfxClipId ? { placed_sfx_clip_id: placedSfxClipId } : {}),
      });
    }

    case 'set_mask': {
      const ids = Array.isArray(args.clip_ids)
        ? args.clip_ids.map(String)
        : typeof args.clip_id === 'string'
        ? [args.clip_id]
        : [];
      if (!ids.length) throw new Error('clip_id or clip_ids required.');
      const shapeRaw = String(args.shape ?? 'circle');
      if (!['circle', 'rect', 'linear', 'none'].includes(shapeRaw)) {
        throw new Error('shape must be circle, rect, linear, or none.');
      }
      store.mutate((draft) => {
        for (const id of ids) {
          const item = draft.clips.find((x) => x.id === id);
          if (!item || item.kind === 'audio') continue;
          if (shapeRaw === 'none') {
            item.mask = undefined;
          } else {
            item.mask = {
              shape: shapeRaw as MaskShape,
              x: clamp(asNum(args.x) ?? item.mask?.x ?? 0.5, 0, 1),
              y: clamp(asNum(args.y) ?? item.mask?.y ?? 0.5, 0, 1),
              width: clamp(asNum(args.width) ?? item.mask?.width ?? 0.6, 0.05, 1.5),
              height: clamp(asNum(args.height) ?? item.mask?.height ?? 0.6, 0.05, 1.5),
              feather: clamp(asNum(args.feather) ?? item.mask?.feather ?? 0.05, 0, 0.5),
              rotation: asNum(args.rotation) !== undefined ? clamp(asNum(args.rotation)!, -180, 180) : item.mask?.rotation,
              invert: args.invert !== undefined ? Boolean(args.invert) : item.mask?.invert,
              borderWidth:
                asNum(args.border_width) !== undefined
                  ? clamp(asNum(args.border_width)!, 0, 32)
                  : item.mask?.borderWidth,
              borderColor:
                typeof args.border_color === 'string' && args.border_color.trim()
                  ? args.border_color.trim()
                  : item.mask?.borderColor,
            };
          }
        }
      });
      return jsonOut(ids.map((id) => clipToJson(store.project.clips.find((x) => x.id === id)!, store.project)));
    }

    case 'place_broll': {
      const asset = requireAsset(args, p);
      if (asset.kind === 'audio') throw new Error('place_broll requires a video or image asset.');
      const start = Math.max(0, asNum(args.start) ?? store.playhead);
      const srcStart = Math.max(0, asNum(args.source_start) ?? 0);
      const availDur = asset.kind === 'image' ? 10 : Math.max(0.2, asset.duration - srcStart);
      const dur = Math.min(availDur, Math.max(0.25, asNum(args.duration) ?? Math.min(2.5, availDur)));
      const muteAudio = args.mute_audio !== false;
      const fadeSec = Math.min(dur / 3, Math.max(0, asNum(args.fade) ?? 0.12));
      const fillFrame = args.fill_frame !== false;

      let createdVidId = '';
      store.mutate((draft) => {
        while (draft.videoTracks.length < 2) addTrack(draft, 'video');
        let vTrack = typeof args.track === 'string' ? resolveTrackByName(draft, args.track, 'video') : draft.videoTracks[1];
        if (!vTrack) vTrack = addTrack(draft, 'video');
        const aTrackId =
          (!muteAudio && asset.hasAudio ? freeTrack(draft, 'audio', start, dur) : undefined) ??
          draft.audioTracks[0]?.id ??
          addTrack(draft, 'audio').id;
        const made = makeClipsForAsset(draft, asset, start, vTrack.id, aTrackId, srcStart, dur);
        const kept = muteAudio ? made.filter((c) => c.kind !== 'audio') : made;
        for (const item of kept) {
          if (item.kind !== 'audio') {
            if (muteAudio) delete item.linkID;
            if (fadeSec > 0) {
              item.fadeIn = fadeSec;
              item.fadeOut = fadeSec;
            }
            if (fillFrame) {
              item.transform = computePipLayoutTransform('full_frame', draft.width, draft.height, asset.width, asset.height);
            }
            createdVidId = item.id;
          } else {
            item.gainDB = clamp(asNum(args.duck_db) ?? -12, -60, 0);
            if (fadeSec > 0) {
              item.fadeIn = fadeSec;
              item.fadeOut = fadeSec;
            }
          }
          draft.clips.push(item);
        }
        resolveOverlaps(draft, new Set(kept.map((c) => c.id)));
      });
      const placed = store.project.clips.find((x) => x.id === createdVidId);
      if (placed) touchCursor('placing B-Roll', placed.id, placed.start);
      return jsonOut(placed ? clipToJson(placed, store.project) : { ok: true });
    }

    case 'place_pip': {
      const layout = String(args.layout ?? 'corner_br') as PipLayoutPreset;
      const validLayouts: PipLayoutPreset[] = [
        'corner_br',
        'corner_bl',
        'corner_tr',
        'corner_tl',
        'split_left',
        'split_right',
        'split_top',
        'split_bottom',
        'center_card',
        'full_frame',
      ];
      if (!validLayouts.includes(layout)) throw new Error(`Invalid layout: ${layout}`);

      let targetId = typeof args.clip_id === 'string' ? args.clip_id : '';
      const existing=targetId?p.clips.find(c=>c.id===targetId):undefined;
      if(targetId&&(!existing||!['video','image'].includes(existing.kind)))throw Error('Unknown or non-media PiP clip');
      if(existing&&isTrackLocked(p,existing.trackID))throw Error('PiP clip track is locked');
      if(args.overwrite!==undefined&&typeof args.overwrite!=='boolean')throw Error('overwrite must be a boolean');
      if(existing&&args.overwrite===true)throw Error('overwrite applies only when placing a new asset');
      let placement:{asset:MediaAsset;start:number;duration:number;videoIndex:number;audioIndex?:number;overwrite:boolean}|undefined;
      if(!existing){
        const asset=requireAsset(args,p);
        if(asset.kind==='audio')throw Error('place_pip requires a video or image asset.');
        const start=snapFrame(Math.max(0,asNum(args.start)??store.playhead),p.fps);
        const duration=Math.max(1/p.fps,snapFrame(Math.max(.25,asNum(args.duration)??(asset.kind==='image'?4:asset.duration)),p.fps));
        const free=(t:Track)=>!t.locked&&!t.hidden&&!p.clips.some(c=>c.trackID===t.id&&c.start<start+duration-1e-6&&clipEnd(c)>start+1e-6);
        const overwrite=args.overwrite===true;
        const requested=typeof args.track==='string'?resolveTrackByName(p,args.track,'video'):undefined;
        let preferred=requested?p.videoTracks.findIndex(t=>t.id===requested.id):1;
        if(typeof args.track==='string'&&!requested){
          const m=args.track.trim().toUpperCase().match(/^V(\d+)$/),idx=m?Number(m[1]):0;
          if(!idx||idx>16)throw Error('Unknown preferred PiP video track');
          preferred=idx-1;
        }
        if(overwrite&&(!requested||requested.locked||requested.hidden))throw Error('Explicit replacement requires exact existing unlocked visible video track');
        let videoIndex=overwrite?preferred:p.videoTracks.findIndex((t,i)=>i>=preferred&&free(t));
        if(videoIndex<0)videoIndex=Math.max(preferred,p.videoTracks.length);
        if(videoIndex>=16)throw Error('No available higher PiP track; original clips retained');
        let audioIndex:number|undefined;
        if(asset.hasAudio){
          audioIndex=p.audioTracks.findIndex(t=>free(t));
          if(audioIndex<0)audioIndex=p.audioTracks.length;
          if(audioIndex>=16)throw Error('No available audio track; original clips retained');
        }
        placement={asset,start,duration,videoIndex,audioIndex,overwrite};
      }
      store.mutate((draft) => {
        let item = targetId ? draft.clips.find((x) => x.id === targetId) : undefined;
        let sw = draft.width;
        let sh = draft.height;
        if (placement) {
          const {asset,start,duration,videoIndex,audioIndex,overwrite}=placement;
          while(draft.videoTracks.length<=videoIndex)addTrack(draft,'video');
          if(audioIndex!==undefined)while(draft.audioTracks.length<=audioIndex)addTrack(draft,'audio');
          const made=makeClipsForAsset(draft,asset,start,draft.videoTracks[videoIndex].id,draft.audioTracks[audioIndex??0]?.id??'',0,duration);
          draft.clips.push(...made);
          if(overwrite)resolveOverlaps(draft,new Set(made.filter(c=>c.kind!=='audio').map(c=>c.id)));
          item=made.find(m=>m.kind!=='audio');if(item)targetId=item.id;
        }
        if (!item) throw new Error('Could not find or create visual clip for PiP.');
        if (item.assetID) {
          const a = draft.assets.find((x) => x.id === item!.assetID);
          if (a && a.width > 0 && a.height > 0) {
            sw = a.width;
            sh = a.height;
          }
        }
        item.transform = computePipLayoutTransform(layout, draft.width, draft.height, sw, sh, {
          scale: asNum(args.scale),
          cropAspect: (typeof args.crop_aspect === 'string' ? args.crop_aspect : undefined) as CroppedAspectPreset | undefined,
          cornerRadius: asNum(args.corner_radius) !== undefined ? clamp(asNum(args.corner_radius)!, 0, 0.5) : undefined,
        });
        if (typeof args.chroma_key_color === 'string') {
          item.chromaKey = {
            color: args.chroma_key_color,
            similarity: clamp(asNum(args.chroma_key_similarity) ?? 0.18, 0.02, 0.6),
            blend: 0.08,
          };
        }
      });
      const updated = store.project.clips.find((x) => x.id === targetId);
      if (updated) touchCursor(`layout ${layout}`, updated.id, updated.start);
      return jsonOut(updated ? clipToJson(updated, store.project) : { ok: true });
    }

    case 'j_cut': {
      const c = requireClip(args, p);
      const mode = args.mode === 'l_cut' ? 'l_cut' : 'j_cut';
      const offset = clamp(asNum(args.offset_sec) ?? 0.35, 0.08, 2.0);
      const fadeSec = clamp(asNum(args.fade_sec) ?? 0.08, 0.02, 0.5);
      let resultAudioId = '';
      store.mutate((draft) => {
        const target = draft.clips.find((x) => x.id === c.id);
        if (!target) throw new Error('Clip not found.');
        const group = linkedIds(draft, [target.id]);
        const vid = [...group].map((id) => draft.clips.find((x) => x.id === id)).find((x) => x && x.kind !== 'audio');
        const aud = [...group].map((id) => draft.clips.find((x) => x.id === id)).find((x) => x && x.kind === 'audio');
        if (!vid || !aud) throw new Error('j_cut requires a linked video+audio clip pair.');
        detachAudioLinks(draft, [vid.id]);
        const asset = aud.assetID ? draft.assets.find((a) => a.id === aud.assetID) : undefined;
        resultAudioId = aud.id;

        if (mode === 'j_cut') {
          const srcAvail = Math.max(0, aud.sourceStart ?? 0);
          const extendAudio = Math.min(offset, srcAvail, aud.start);
          if (extendAudio >= 0.04) {
            aud.start = snapFrame(aud.start - extendAudio, draft.fps);
            aud.sourceStart = Math.max(0, (aud.sourceStart ?? 0) - extendAudio);
            aud.duration += extendAudio;
          } else {
            // If already at sourceStart=0, delay video head slightly so audio leads smoothly.
            const trimV = Math.min(offset, vid.duration * 0.35);
            if (trimV > 0.04) trimClipHead(vid, snapFrame(vid.start + trimV, draft.fps));
          }
          aud.fadeIn = Math.max(aud.fadeIn ?? 0, fadeSec);
        } else {
          const curSrcEnd = (aud.sourceStart ?? 0) + clipSourceLength(aud);
          const assetTailAvail = asset ? Math.max(0, asset.duration - curSrcEnd) : 0;
          if (assetTailAvail >= 0.04) {
            const extendTail = Math.min(offset, assetTailAvail);
            aud.duration += extendTail;
          } else {
            const trimV = Math.min(offset, vid.duration * 0.35);
            if (trimV > 0.04) trimClipTail(vid, snapFrame(clipEnd(vid) - trimV, draft.fps));
          }
          aud.fadeOut = Math.max(aud.fadeOut ?? 0, fadeSec);
        }

        // Place detached audio on a free track if overlapping an existing clip on the same track.
        const collides = draft.clips.some(
          (o) =>
            o.id !== aud.id &&
            o.trackID === aud.trackID &&
            clipEnd(o) > aud.start + 1e-4 &&
            o.start < clipEnd(aud) - 1e-4
        );
        if (collides) {
          aud.trackID = freeTrack(draft, 'audio', aud.start, aud.duration) ?? addTrack(draft, 'audio').id;
        }
      });
      const outClip = store.project.clips.find((x) => x.id === resultAudioId);
      if (outClip) touchCursor(mode === 'j_cut' ? 'applying J-Cut' : 'applying L-Cut', outClip.id, outClip.start);
      return jsonOut(outClip ? clipToJson(outClip, store.project) : { ok: true });
    }

    case 'set_chroma_key': {
      const ids = Array.isArray(args.clip_ids)
        ? args.clip_ids.map(String)
        : typeof args.clip_id === 'string'
        ? [args.clip_id]
        : [];
      if (!ids.length) throw new Error('clip_id or clip_ids required.');
      const enabled = args.enabled !== false;
      store.mutate((draft) => {
        for (const id of ids) {
          const item = draft.clips.find((x) => x.id === id);
          if (!item || item.kind === 'audio') continue;
          if (!enabled) {
            item.chromaKey = undefined;
          } else {
            item.chromaKey = {
              color: typeof args.color === 'string' ? args.color : item.chromaKey?.color ?? '#00FF00',
              similarity: clamp(asNum(args.similarity) ?? item.chromaKey?.similarity ?? 0.18, 0.02, 0.6),
              blend: clamp(asNum(args.blend) ?? item.chromaKey?.blend ?? 0.08, 0, 0.3),
            };
          }
        }
      });
      return jsonOut(ids.map((id) => clipToJson(store.project.clips.find((x) => x.id === id)!, store.project)));
    }

    case 'set_luma_key': {
      const ids = Array.isArray(args.clip_ids)
        ? args.clip_ids.map(String)
        : typeof args.clip_id === 'string'
        ? [args.clip_id]
        : [];
      if (!ids.length) throw new Error('clip_id or clip_ids required.');
      const enabled = args.enabled !== false;
      store.mutate((draft) => {
        for (const id of ids) {
          const item = draft.clips.find((x) => x.id === id);
          if (!item || item.kind === 'audio') continue;
          if (!enabled) {
            item.lumaKey = undefined;
          } else {
            item.lumaKey = {
              threshold: clamp(asNum(args.threshold) ?? item.lumaKey?.threshold ?? 0.08, 0, 1),
              tolerance: clamp(asNum(args.tolerance) ?? item.lumaKey?.tolerance ?? 0.08, 0.005, 0.5),
              softness: clamp(asNum(args.softness) ?? item.lumaKey?.softness ?? 0.05, 0, 0.5),
            };
          }
        }
      });
      return jsonOut(ids.map((id) => clipToJson(store.project.clips.find((x) => x.id === id)!, store.project)));
    }

    case 'set_stabilize': {
      const ids = Array.isArray(args.clip_ids)
        ? args.clip_ids.map(String)
        : typeof args.clip_id === 'string'
        ? [args.clip_id]
        : [];
      if (!ids.length) throw new Error('clip_id or clip_ids required.');
      const mode = String(args.mode ?? 'medium') as StabilizeMode;
      if (!['off', 'light', 'medium', 'strong'].includes(mode)) {
        throw new Error('mode must be off, light, medium, or strong.');
      }
      store.mutate((draft) => {
        for (const id of ids) {
          const item = draft.clips.find((x) => x.id === id);
          if (!item || item.kind !== 'video') continue;
          item.stabilize = mode === 'off' ? undefined : mode;
        }
      });
      return jsonOut(ids.map((id) => clipToJson(store.project.clips.find((x) => x.id === id)!, store.project)));
    }

    case 'set_zoom': {
      const c = requireClip(args, p);
      const mode = String(args.mode ?? 'in');
      store.mutate((draft) => {
        const item = draft.clips.find((x) => x.id === c.id);
        if (!item) return;
        if (mode === 'none') {
          if (item.transform) item.transform = { ...item.transform, scale: 1, x: 0, y: 0, zoom: undefined };
          return;
        }
        if (!['in', 'out', 'inOut'].includes(mode)) throw new Error('mode must be in, out, inOut or none.');
        const amount = clamp(asNum(args.amount) ?? 1.2, 1.02, 3.0);
        const cur = item.transform ?? { scale: amount, x: 0, y: 0 };
        item.transform = {
          ...cur,
          scale: Math.max(cur.scale > 1.02 ? cur.scale : amount, 1.02),
          zoom: starterZoomMove(mode as ZoomMode, item.duration),
        };
      });
      touchCursor(`zooming ${mode}`, c.id, c.start);
      return jsonOut(clipToJson(store.project.clips.find((x) => x.id === c.id)!, store.project));
    }

    case 'set_title_style': {
      const c = requireClip(args, p);
      if (c.kind !== 'text') throw new Error('Clip is not a title.');
      store.mutate((draft) => {
        const item = draft.clips.find((x) => x.id === c.id);
        if (!item || !item.text) return;
        if (typeof args.text === 'string') item.text.string = args.text;
        if (typeof args.font === 'string') item.text.fontName = args.font === 'System' ? '' : args.font;
        if (asNum(args.size) !== undefined) item.text.size = clamp(asNum(args.size)!, 12, 600);
        if (typeof args.bold === 'boolean') item.text.bold = args.bold;
        if (typeof args.color === 'string') {
          const col = hexToRgba(args.color);
          if (!col) throw new Error('Invalid hex color.');
          item.text.color = col;
        }
        if (asNum(args.x) !== undefined) item.text.x = clamp(asNum(args.x)!, 0, 1);
        if (asNum(args.y) !== undefined) item.text.y = clamp(asNum(args.y)!, 0, 1);
        if (asNum(args.stroke_width) !== undefined) item.text.strokeWidth = clamp(asNum(args.stroke_width)!, 0, 24);
        if (typeof args.stroke_color === 'string') {
          const scol = hexToRgba(args.stroke_color);
          if (!scol) throw new Error('Invalid stroke hex color.');
          item.text.strokeColor = scol;
        }
        if (typeof args.bg_color === 'string') {
          if (args.bg_color.toLowerCase() === 'none') delete item.text.bgColor;
          else {
            const bcol = hexToRgba(args.bg_color);
            if (!bcol) throw new Error('Invalid background hex color.');
            item.text.bgColor = { ...bcol, a: item.text.bgColor?.a ?? 0.75 };
          }
        }
        if (asNum(args.bg_padding) !== undefined) item.text.bgPadding = clamp(asNum(args.bg_padding)!, 2, 48);
        if (asNum(args.rotation) !== undefined) item.text.rotation = clamp(asNum(args.rotation)!, -180, 180);
        if (asNum(args.opacity) !== undefined) item.text.opacity = clamp(asNum(args.opacity)!, 0, 1);
        if (typeof args.entrance === 'string') {
          if (!VALID_TEXT_ENTRANCES.includes(args.entrance as TextEntrance)) {
            throw new Error(`entrance must be one of ${VALID_TEXT_ENTRANCES.join(', ')}.`);
          }
          item.text.entrance = args.entrance as TextEntrance;
        }
      });
      touchCursor('styling title', c.id, c.start);
      return jsonOut(clipToJson(store.project.clips.find((x) => x.id === c.id)!, store.project));
    }

    case 'preview_code_motion': {
      const spec = await resolveCodeMotionSpecWithMedia(args, p.width, p.height, store);
      const times = Array.isArray(args.times)
        ? args.times.map(Number).filter((t) => Number.isFinite(t) && t >= 0)
        : undefined;
      const prev = await previewCodeMotionFrames(spec, times);
      return [
        { type: 'image', data: prev.base64, mimeType: 'image/jpeg' },
        {
          type: 'text',
          text: JSON.stringify(
            {
              times: prev.times,
              width: prev.width,
              height: prev.height,
              duration: prev.duration,
              transparent: prev.transparent,
            },
            null,
            2
          ),
        },
      ];
    }

    case 'render_code_motion': {
      if(args.open_design_preset!==undefined && args.place!==false) {
        if(args.open_design_motion!==undefined || args.html || args.html_path) throw new Error('Choose one OpenDesign source');
        const result=await placeOpenDesignMotion(store,parseOpenDesignPresetArgs(args),{start:asNum(args.start)});
        const clip=store.project.clips.find(c=>c.id===result.clipId)!;
        touchCursor('rendered OpenDesign motion',clip.id,clip.start);
        return jsonOut({clip:clipToJson(clip,store.project),openDesignSettings:clip.openDesignMotion,placement:'new unlocked video track'});
      }
      const start = snapFrame(Math.max(0, asNum(args.start) ?? store.playhead), p.fps);
      const spec = await resolveCodeMotionSpecWithMedia(args, p.width, p.height, store);
      const rendered = await renderCodeMotionVideo(spec);
      const imported = await store.importFiles([rendered.filePath]);
      const asset = imported[0] ?? store.project.assets.find((a) => a.path === rendered.filePath);
      if (!asset) throw new Error('Failed to import rendered code motion asset.');
      if (args.place === false) {
        return jsonOut({ asset: assetToJson(asset), rendered });
      }
      let clipId = '';
      store.mutate((draft) => {
        while (draft.videoTracks.length < 2) addTrack(draft, 'video');
        const vTrack =
          (typeof args.track === 'string' ? ensureVideoTrack(draft, args.track) : undefined) ??
          draft.videoTracks[1];
        const aTrackId = draft.audioTracks[0]?.id ?? addTrack(draft, 'audio').id;
        const made = makeClipsForAsset(draft, asset, start, vTrack.id, aTrackId, 0, rendered.duration);
        const vOnly = made.filter((c) => c.kind !== 'audio');
        for (const c of vOnly) {
          delete c.linkID;
          clipId = c.id;
          draft.clips.push(c);
        }
        resolveOverlaps(draft, new Set(vOnly.map((c) => c.id)));
      });
      const placed = store.project.clips.find((x) => x.id === clipId);
      if (placed) touchCursor('rendered code motion', placed.id, placed.start);
      return jsonOut({
        rendered,
        asset: assetToJson(asset),
        ...(placed ? { clip: clipToJson(placed, store.project) } : {}),
      });
    }

    case 'compose_tech_split': {
      const speaker = requireClip({ clip_id: args.speaker_clip_id }, p);
      if (speaker.kind === 'audio') throw new Error('speaker_clip_id must reference a video clip.');
      const spanStart = speaker.start;
      const spanDur = speaker.duration;
      const rightW = Math.max(160, Math.round((p.width * 0.6) / 2) * 2);
      const rightH = Math.max(160, Math.round((p.height * 0.9) / 2) * 2);
      const dark = Boolean(args.dark);
      const spec = parseCodeMotionSpec(
        {
          ...args,
          width: rightW,
          height: rightH,
          duration: spanDur,
          transparent: true,
          dark,
        },
        rightW,
        rightH
      );
      const rendered = await renderCodeMotionVideo(spec);
      const imported = await store.importFiles([rendered.filePath]);
      const motionAsset = imported[0] ?? store.project.assets.find((a) => a.path === rendered.filePath);
      if (!motionAsset) throw new Error('Failed to import rendered split-screen motion asset.');

      const bgHex =
        typeof args.bg_color === 'string' && args.bg_color.trim()
          ? args.bg_color.trim()
          : dark
          ? '#0F111A'
          : '#F6F7FB';
      const bgRgba = hexToRgba(bgHex) ?? { r: 0.96, g: 0.97, b: 0.98, a: 1 };
      let motionClipId = '';
      let backdropClipId = '';
      store.mutate((draft) => {
        while (draft.videoTracks.length < 3) addTrack(draft, 'video');
        const sp = draft.clips.find((c) => c.id === speaker.id);
        if (!sp) return;
        // Detach audio if linked so A1 stays continuous while V2 floats as left portrait card over V1 backdrop.
        if (sp.linkID) detachAudioLinks(draft, [sp.id]);
        sp.trackID = draft.videoTracks[1].id;
        const spAsset = sp.assetID ? draft.assets.find((a) => a.id === sp.assetID) : undefined;
        const cardTransform = computePipLayoutTransform(
          'center_card',
          draft.width,
          draft.height,
          spAsset?.width || draft.width,
          spAsset?.height || draft.height,
          { scale: 0.82, cropAspect: '9:16', cornerRadius: 0.06 }
        );
        sp.transform = { ...cardTransform, x: -0.31, y: -0.02 };

        backdropClipId = newId();
        draft.clips.push({
          id: backdropClipId,
          trackID: draft.videoTracks[0].id,
          kind: 'solid',
          start: spanStart,
          duration: spanDur,
          color: bgRgba,
        });

        const aTrackId = draft.audioTracks[0]?.id ?? addTrack(draft, 'audio').id;
        const motionMade = makeClipsForAsset(
          draft,
          motionAsset,
          spanStart,
          draft.videoTracks[2].id,
          aTrackId,
          0,
          spanDur
        ).filter((c) => c.kind !== 'audio');
        for (const mc of motionMade) {
          delete mc.linkID;
          mc.transform = { scale: 1, x: 0.2, y: 0 };
          motionClipId = mc.id;
          draft.clips.push(mc);
        }
        resolveOverlaps(draft, new Set([backdropClipId, sp.id, motionClipId].filter(Boolean)));
      });
      touchCursor('composed tech split', motionClipId || speaker.id, spanStart);
      return jsonOut({
        backdrop_clip_id: backdropClipId,
        speaker_clip: clipToJson(store.project.clips.find((c) => c.id === speaker.id)!, store.project),
        motion_clip: clipToJson(store.project.clips.find((c) => c.id === motionClipId)!, store.project),
        rendered,
      });
    }

    case 'compose_opinion_cutout': {
      const speaker = requireClip({ clip_id: args.speaker_clip_id }, p);
      if (speaker.kind === 'audio') throw new Error('speaker_clip_id must reference a video clip.');
      const rawPoints = Array.isArray(args.points)
        ? args.points.map((pt) => String(pt).trim()).filter(Boolean).slice(0, 6)
        : [];
      if (!rawPoints.length) throw new Error('points must contain at least one opinion string.');
      const matteMode = String(args.matte_mode ?? 'chroma');
      const bgHex = typeof args.bg_color === 'string' && args.bg_color.trim() ? args.bg_color.trim() : '#0E121E';
      const bgRgba = hexToRgba(bgHex) ?? { r: 0.055, g: 0.07, b: 0.12, a: 1 };
      const accentHex = typeof args.accent_color === 'string' && args.accent_color.trim() ? args.accent_color.trim() : '#FF4A1C';
      const spanStart = speaker.start;
      const spanDur = speaker.duration;

      const motionSpec = parseCodeMotionSpec(
        {
          template: 'pill_wall',
          width: p.width,
          height: p.height,
          duration: spanDur,
          transparent: true,
          dark: true,
          accent_color: accentHex,
          title: typeof args.title === 'string' ? args.title : undefined,
          items: rawPoints.map((text, idx) => ({
            text,
            angle: idx % 2 === 0 ? -5 : 4,
            x: idx % 2 === 0 ? 0.18 : 0.72,
            y: 0.18 + (idx / Math.max(1, rawPoints.length)) * 0.56,
            delay: idx * 0.25,
          })),
        },
        p.width,
        p.height
      );
      const rendered = await renderCodeMotionVideo(motionSpec);
      const imported = await store.importFiles([rendered.filePath]);
      const motionAsset = imported[0] ?? store.project.assets.find((a) => a.path === rendered.filePath);
      if (!motionAsset) throw new Error('Failed to import opinion cutout graphic.');

      let backdropId = '';
      let motionClipId = '';
      store.mutate((draft) => {
        while (draft.videoTracks.length < 3) addTrack(draft, 'video');
        const sp = draft.clips.find((c) => c.id === speaker.id);
        if (!sp) return;
        if (sp.linkID) detachAudioLinks(draft, [sp.id]);
        // V1: Backdrop, V2: Opinion cards BEHIND speaker, V3: Keyed/masked speaker foreground
        sp.trackID = draft.videoTracks[2].id;
        sp.chromaKey = undefined;
        sp.lumaKey = undefined;
        sp.mask = undefined;
        if (matteMode === 'luma_dark') {
          sp.lumaKey = { threshold: 0.08, tolerance: 0.09, softness: 0.05 };
        } else if (matteMode === 'luma_light') {
          sp.lumaKey = { threshold: 0.94, tolerance: 0.09, softness: 0.05 };
        } else if (matteMode === 'mask_circle' || matteMode === 'mask_rect') {
          sp.mask = {
            shape: matteMode === 'mask_circle' ? 'circle' : 'rect',
            x: 0.5,
            y: 0.45,
            width: 0.56,
            height: 0.72,
            feather: 0.06,
          };
        } else {
          sp.chromaKey = {
            color: typeof args.chroma_color === 'string' ? args.chroma_color : '#00FF00',
            similarity: 0.18,
            blend: 0.08,
          };
        }

        backdropId = newId();
        draft.clips.push({
          id: backdropId,
          trackID: draft.videoTracks[0].id,
          kind: 'solid',
          start: spanStart,
          duration: spanDur,
          color: bgRgba,
        });

        const aTrackId = draft.audioTracks[0]?.id ?? addTrack(draft, 'audio').id;
        const motionMade = makeClipsForAsset(
          draft,
          motionAsset,
          spanStart,
          draft.videoTracks[1].id,
          aTrackId,
          0,
          spanDur
        ).filter((c) => c.kind !== 'audio');
        for (const mc of motionMade) {
          delete mc.linkID;
          motionClipId = mc.id;
          draft.clips.push(mc);
        }
        resolveOverlaps(draft, new Set([backdropId, motionClipId, sp.id].filter(Boolean)));
      });
      touchCursor('composed opinion cutout', speaker.id, spanStart);
      return jsonOut({
        backdrop_clip_id: backdropId,
        motion_clip: clipToJson(store.project.clips.find((c) => c.id === motionClipId)!, store.project),
        speaker_clip: clipToJson(store.project.clips.find((c) => c.id === speaker.id)!, store.project),
        matte_mode: matteMode,
      });
    }

    case 'set_sequence': {
      store.mutate((draft) => {
        if (asNum(args.width) !== undefined && asNum(args.height) !== undefined) {
          draft.width = clamp(Math.round(asNum(args.width)!), 16, 8192);
          draft.height = clamp(Math.round(asNum(args.height)!), 16, 8192);
        }
        if (asNum(args.fps) !== undefined) draft.fps = standardFPS(asNum(args.fps)!);
        draft.settingsLocked = true;
      });
      touchCursor('updating sequence');
      return jsonOut({ width: store.project.width, height: store.project.height, fps: store.project.fps });
    }

    case 'set_viewer_guides': {
      const mode = String(args.mode ?? 'off') as ViewerGuideMode;
      if (!['off', 'thirds', 'center', 'safeZone', 'all'].includes(mode)) {
        throw new Error('mode must be off, thirds, center, safeZone, or all.');
      }
      store.mutate((draft) => {
        draft.viewerGuides = mode;
      });
      touchCursor(`guides ${mode}`);
      return jsonOut({ viewer_guides: store.project.viewerGuides });
    }

    case 'add_track': {
      const kind: TrackKind = args.kind === 'audio' ? 'audio' : 'video';
      store.mutate((draft) => {
        addTrack(draft, kind);
      });
      const count = kind === 'video' ? store.project.videoTracks.length : store.project.audioTracks.length;
      const createdTrack=(kind==='video'?store.project.videoTracks:store.project.audioTracks)[count-1];
      if(createdTrack)touchCursor('adding track',undefined,undefined,{targetKind:'track',trackID:createdTrack.id});
      return textOut(`Added ${kind === 'video' ? 'V' : 'A'}${count}.`);
    }

    case 'set_track': {
      const nameStr = String(args.track ?? '');
      const tr = resolveTrackByName(p, nameStr);
      if (!tr) throw new Error(`Unknown track ${nameStr}`);
      store.mutate((draft) => {
        const target = [...draft.videoTracks, ...draft.audioTracks].find((t) => t.id === tr.id);
        if (!target) return;
        if (typeof args.hidden === 'boolean') target.hidden = args.hidden;
        if (typeof args.muted === 'boolean') target.muted = args.muted;
        if (typeof args.solo === 'boolean') target.solo = args.solo;
        if (typeof args.locked === 'boolean') target.locked = args.locked;
        if (asNum(args.gain_db) !== undefined) target.gainDB = clamp(asNum(args.gain_db)!, -60, 12);
        if (typeof args.duck_under === 'string') {
          if (args.duck_under.toLowerCase() === 'none' || !args.duck_under.trim()) {
            target.duckUnder = undefined;
          } else {
            const under = resolveTrackByName(draft, args.duck_under, 'audio');
            if (!under) throw new Error(`Unknown audio track ${args.duck_under}`);
            target.duckUnder = under.id;
          }
        }
        if (asNum(args.duck_db) !== undefined) target.duckDB = clamp(asNum(args.duck_db)!, -30, 0);
      });
      return textOut(`Updated track ${nameStr}.`);
    }

    case 'set_marker': {
      let markerId = typeof args.marker_id === 'string' ? args.marker_id : undefined;
      store.mutate((draft) => {
        if (!draft.markers) draft.markers = [];
        if (markerId) {
          const existing = draft.markers.find((m) => m.id === markerId);
          if (!existing) throw new Error(`Unknown marker_id: ${markerId}`);
          if (asNum(args.time) !== undefined) existing.time = Math.max(0, asNum(args.time)!);
          if (typeof args.name === 'string') existing.name = args.name;
          if (typeof args.color === 'string') existing.color = args.color as MarkerTint;
        } else {
          const t = asNum(args.time) ?? store.playhead;
          markerId = newId();
          draft.markers.push({
            id: markerId,
            time: Math.max(0, t),
            name: String(args.name ?? 'Marker'),
            color: (args.color as MarkerTint | undefined) ?? 'orange',
          });
        }
      });
      return jsonOut(store.project.markers?.find((m) => m.id === markerId));
    }

    case 'delete_markers': {
      store.mutate((draft) => {
        if (args.all) {
          draft.markers = [];
          return;
        }
        const ids = new Set(Array.isArray(args.marker_ids) ? args.marker_ids.map(String) : []);
        draft.markers = (draft.markers ?? []).filter((m) => !ids.has(m.id));
      });
      return textOut('Markers updated.');
    }

    case 'set_in_out': {
      store.mutate((draft) => {
        if (args.clear) {
          draft.playRange = undefined;
          return;
        }
        const inT = Math.max(0, asNum(args.in) ?? draft.playRange?.in ?? 0);
        const outT = Math.max(inT + 0.1, asNum(args.out) ?? draft.playRange?.out ?? projectDuration(draft));
        draft.playRange = { in: inT, out: outT };
      });
      return jsonOut(store.project.playRange ?? null);
    }

    case 'set_captions': {
      store.mutate((draft) => {
        if (args.remove && !Array.isArray(args.clip_ids)) {
          for (const c of draft.clips) c.captioned = false;
          draft.captions = undefined;
          return;
        }
        if (!draft.captions) draft.captions = defaultCaptionStyle();
        if (asNum(args.size) !== undefined) draft.captions.size = clamp(asNum(args.size)!, 28, 140);
        if (asNum(args.position) !== undefined) draft.captions.position = clamp(asNum(args.position)!, 0.1, 0.95);
        if (typeof args.highlight === 'boolean') draft.captions.highlight = args.highlight;
        if (typeof args.preset === 'string') {
          if (!VALID_CAPTION_PRESETS.includes(args.preset as CaptionPreset)) {
            throw new Error(`preset must be one of ${VALID_CAPTION_PRESETS.join(', ')}.`);
          }
          draft.captions.preset = args.preset as CaptionPreset;
        }
        if (asNum(args.max_chars) !== undefined) {
          draft.captions.maxCharsPerLine = clamp(Math.round(asNum(args.max_chars)!), 10, 60);
        }
        if (Array.isArray(args.emphasis_words)) {
          draft.captions.emphasisWords = args.emphasis_words.map(String).map((s) => s.trim()).filter(Boolean);
        }
        if (typeof args.hidden === 'boolean') draft.captions.hidden = args.hidden;
        if (Array.isArray(args.clip_ids)) {
          const set = new Set(args.clip_ids.map(String));
          for (const c of draft.clips) {
            if (set.has(c.id)) c.captioned = !args.remove;
          }
        } else if (!args.remove) {
          for (const c of draft.clips) {
            if (
              c.kind === 'audio' ||
              (c.kind === 'video' && !(c.linkID && draft.clips.some((o) => o.kind === 'audio' && o.linkID === c.linkID)))
            ) {
              c.captioned = true;
            }
          }
        }
        if (Array.isArray(args.edit) && args.edit.length > 0) {
          if (!draft.captionFixes) draft.captionFixes = {};
          for (const rawFix of args.edit) {
            if (!rawFix || typeof rawFix !== 'object') continue;
            const fixObj = rawFix as Record<string, unknown>;
            const start = asNum(fixObj.start);
            if (start === undefined) continue;
            const targetAssetId =
              typeof fixObj.asset_id === 'string' && fixObj.asset_id
                ? fixObj.asset_id
                : draft.clips.find((c) => c.captioned && c.assetID)?.assetID;
            if (!targetAssetId) continue;
            const list: CaptionFix[] = draft.captionFixes[targetAssetId] ?? [];
            const entry: CaptionFix = {
              start,
              ...(typeof fixObj.text === 'string' ? { text: fixObj.text } : {}),
              ...(typeof fixObj.merged === 'boolean' ? { merged: fixObj.merged } : {}),
            };
            const idx = list.findIndex((f: CaptionFix) => Math.abs(f.start - start) < 0.0005);
            if (idx >= 0) list[idx] = { ...list[idx], ...entry };
            else list.push(entry);
            draft.captionFixes[targetAssetId] = list;
          }
        }
      });
      return jsonOut(buildCaptionBlocks(store.project, store.transcripts));
    }

    case 'playback': {
      const action = String(args.action ?? 'pause');
      if (action === 'play') store.setPlaying(true);
      else if (action === 'pause') store.setPlaying(false);
      else if (action === 'seek') store.setPlayhead(asNum(args.time) ?? 0);
      return jsonOut({ playing: store.playing, playhead: r3(store.playhead) });
    }

    case 'get_ui_state': {
      const selectedClips = store.uiState.selectedIds
        .map((id) => p.clips.find((c) => c.id === id))
        .filter((c): c is Clip => Boolean(c))
        .map((c) => clipToJson(c, p));
      const timelineClips = [...p.clips]
        .sort((a, b) => a.start - b.start)
        .slice(0, 60)
        .map((c) => ({
          id: c.id,
          name: clipName(p, c),
          track: trackLabel(p, c.trackID),
          kind: c.kind,
          start: r3(c.start),
          end: r3(clipEnd(c)),
        }));
      return jsonOut({
        project: {
          title: store.title,
          dirty: store.isDirty,
          width: p.width,
          height: p.height,
          fps: p.fps,
          duration: r3(projectDuration(p)),
          clip_count: p.clips.length,
          asset_count: p.assets.length,
        },
        playback: {
          playing: store.playing,
          playhead: r3(store.playhead),
        },
        ui_state: store.uiState,
        selected_clips: selectedClips,
        timeline_clips: timelineClips,
        shortcuts: {
          command_palette: 'Ctrl+Shift+P',
          magic_bar: 'Ctrl+K',
          export_modal: 'Ctrl+E',
          import_media: 'Ctrl+I',
          split_at_playhead: 'S',
          play_pause: 'Space',
        },
      });
    }

    case 'ui_action': {
      const action = String(args.action ?? '').trim();
      const validModals: EditorModalKind[] = [
        'export',
        'settings',
        'dji',
        'media',
        'marketplace',
        'highlights',
        'dubbing',
        'rembg',
      ];
      const validInspectorTabs: InspectorTabKind[] = ['clip', 'sequence', 'transcript'];
      switch (action) {
        case 'select_clips': {
          const ids = Array.isArray(args.clip_ids) ? args.clip_ids.map(String) : [];
          const valid = ids.filter((id) => p.clips.some((c) => c.id === id));
          if (ids.length > 0 && valid.length === 0) {
            throw new Error(`None of the provided clip_ids exist on the timeline: ${ids.join(', ')}`);
          }
          store.dispatchUiCommand({ type: 'select_clips', clipIds: valid });
          break;
        }
        case 'clear_selection':
          store.dispatchUiCommand({ type: 'select_clips', clipIds: [] });
          break;
        case 'set_inspector_tab': {
          const tab = String(args.tab ?? '') as InspectorTabKind;
          if (!validInspectorTabs.includes(tab)) {
            throw new Error(`tab must be one of ${validInspectorTabs.join(', ')}.`);
          }
          store.dispatchUiCommand({ type: 'set_inspector_tab', tab });
          break;
        }
        case 'open_modal': {
          const modal = String(args.modal ?? '') as EditorModalKind;
          if (!validModals.includes(modal)) {
            throw new Error(`modal must be one of ${validModals.join(', ')}.`);
          }
          store.dispatchUiCommand({ type: 'open_modal', modal });
          break;
        }
        case 'close_modal':
          store.dispatchUiCommand({ type: 'open_modal', modal: null });
          break;
        case 'toggle_magic': {
          const tab = args.tab === 'agent' || args.tab === 'templates' ? args.tab : undefined;
          store.dispatchUiCommand({
            type: 'toggle_magic',
            ...(typeof args.open === 'boolean' ? { open: args.open } : {}),
            ...(tab ? { tab } : {}),
          });
          break;
        }
        case 'toggle_command_palette':
          store.dispatchUiCommand({
            type: 'toggle_command_palette',
            ...(typeof args.open === 'boolean' ? { open: args.open } : {}),
          });
          break;
        case 'set_tool': {
          const tool = String(args.tool ?? '');
          if (tool !== 'select' && tool !== 'cut') throw new Error('tool must be "select" or "cut".');
          store.dispatchUiCommand({ type: 'set_tool', tool });
          break;
        }
        case 'set_timeline_flags':
          store.dispatchUiCommand({
            type: 'set_timeline_flags',
            ...(typeof args.snapping === 'boolean' ? { snapping: args.snapping } : {}),
            ...(typeof args.sticky === 'boolean' ? { sticky: args.sticky } : {}),
            ...(typeof args.show_strip === 'boolean' ? { showStrip: args.show_strip } : {}),
            ...(typeof args.skim === 'boolean' ? { skim: args.skim } : {}),
            ...(typeof args.audio_scrub === 'boolean' ? { audioScrub: args.audio_scrub } : {}),
            ...(asNum(args.zoom_px) !== undefined ? { zoomPx: asNum(args.zoom_px)! } : {}),
          });
          break;
        case 'zoom_to_fit':
          store.dispatchUiCommand({ type: 'zoom_to_fit' });
          break;
        case 'focus_time': {
          const time = Math.max(0, asNum(args.time) ?? 0);
          store.dispatchUiCommand({ type: 'focus_time', time });
          break;
        }
        case 'select_and_focus': {
          const single = typeof args.clip_id === 'string' ? args.clip_id.trim() : '';
          const ids = Array.isArray(args.clip_ids)
            ? args.clip_ids.map(String)
            : single
            ? [single]
            : [];
          const validClips = ids
            .map((id) => p.clips.find((c) => c.id === id))
            .filter((c): c is Clip => Boolean(c));
          if (!validClips.length) {
            throw new Error('select_and_focus requires a valid clip_id or clip_ids.');
          }
          const target = validClips[0];
          const focusAt = target.start + Math.min(0.25, target.duration * 0.25);
          store.dispatchUiCommand({ type: 'select_clips', clipIds: validClips.map((c) => c.id) });
          store.dispatchUiCommand({ type: 'focus_time', time: focusAt });
          store.dispatchUiCommand({ type: 'set_inspector_tab', tab: 'clip' });
          break;
        }
        case 'open_template_studio': {
          store.dispatchUiCommand({ type: 'toggle_magic', open: true, tab: 'templates' });
          break;
        }
        default:
          throw new Error(`Unknown ui_action: ${action}`);
      }
      return jsonOut({ ok: true, action, ui_state: store.uiState, playhead: r3(store.playhead) });
    }

    case 'run_mcp_batch': {
      const rawSteps = Array.isArray(args.steps)
        ? (args.steps as Array<{ tool?: unknown; args?: unknown }>)
        : [];
      if (!rawSteps.length) throw new Error('steps array must contain at least 1 item.');
      if (rawSteps.length > 32) throw new Error('run_mcp_batch supports at most 32 steps per call.');
      const stopOnError = args.stop_on_error !== false;
      const parsedStepOutputs: Array<unknown> = [];
      const stepReports: Array<{
        index: number;
        tool: string;
        ok: boolean;
        elapsed_ms: number;
        output?: unknown;
        error?: string;
      }> = [];

      const resolveRefPath = (expr: string): unknown => {
        const trimmed = expr.trim();
        let root: unknown;
        let pathParts: string[];
        if (trimmed === '$prev') {
          return parsedStepOutputs[parsedStepOutputs.length - 1];
        }
        if (trimmed.startsWith('$prev.')) {
          root = parsedStepOutputs[parsedStepOutputs.length - 1];
          pathParts = trimmed.slice('$prev.'.length).split('.');
        } else if (trimmed.startsWith('$steps.')) {
          const parts = trimmed.slice('$steps.'.length).split('.');
          const idx = Number.parseInt(parts[0] ?? '', 10);
          if (Number.isNaN(idx) || idx < 0 || idx >= parsedStepOutputs.length) return expr;
          root = parsedStepOutputs[idx];
          pathParts = parts.slice(1);
        } else {
          return expr;
        }
        let cur: unknown = root;
        for (const seg of pathParts) {
          if (cur == null || typeof cur !== 'object') return expr;
          cur = Array.isArray(cur)
            ? cur[Number.parseInt(seg, 10)]
            : (cur as Record<string, unknown>)[seg];
        }
        return cur === undefined ? expr : cur;
      };

      const resolveArgsTree = (val: unknown): unknown => {
        if (typeof val === 'string' && (val.startsWith('$prev') || val.startsWith('$steps.'))) {
          return resolveRefPath(val);
        }
        if (Array.isArray(val)) return val.map(resolveArgsTree);
        if (val && typeof val === 'object') {
          const out: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
            out[k] = resolveArgsTree(v);
          }
          return out;
        }
        return val;
      };

      const startedAll = Date.now();
      for (let i = 0; i < rawSteps.length; i++) {
        // Stop further work after scope cancellation even when stop_on_error=false.
        if(context&&!context.batch.isCurrent())throw Error('The editing session has ended.');
        const stepTool = String(rawSteps[i]?.tool ?? '').trim();
        const stepArgs = resolveArgsTree(
          rawSteps[i]?.args && typeof rawSteps[i].args === 'object' ? rawSteps[i].args : {}
        ) as Record<string, unknown>;
        const t0 = Date.now();
        try {
          if (!stepTool) throw new Error(`Step ${i} is missing tool name.`);
          if (stepTool === 'run_mcp_batch') throw new Error('Nested run_mcp_batch is not allowed.');
          const resBlocks = await callMCPTool(stepTool, stepArgs, store, clientName,context?{batch:context.batch,index:i}:undefined);
          const textMerged = resBlocks
            .filter((b) => b.type === 'text')
            .map((b) => b.text ?? '')
            .join('\n')
            .trim();
          let parsed: unknown = textMerged;
          if (textMerged.startsWith('{') || textMerged.startsWith('[')) {
            try {
              parsed = JSON.parse(textMerged);
            } catch {
              parsed = textMerged;
            }
          }
          parsedStepOutputs.push(parsed);
          stepReports.push({
            index: i,
            tool: stepTool,
            ok: true,
            elapsed_ms: Date.now() - t0,
            output: typeof parsed === 'string' && parsed.length > 260 ? `${parsed.slice(0, 257)}...` : parsed,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          parsedStepOutputs.push({ error: msg });
          stepReports.push({
            index: i,
            tool: stepTool,
            ok: false,
            elapsed_ms: Date.now() - t0,
            error: msg,
          });
          if (stopOnError) {
            return jsonOut({
              ok: false,
              completed_steps: i,
              total_steps: rawSteps.length,
              elapsed_ms: Date.now() - startedAll,
              results: stepReports,
              error: `Step ${i} (${stepTool}) failed: ${msg}`,
            });
          }
        }
      }
      return jsonOut({
        ok: stepReports.every((r) => r.ok),
        completed_steps: stepReports.filter((r) => r.ok).length,
        total_steps: rawSteps.length,
        elapsed_ms: Date.now() - startedAll,
        results: stepReports,
      });
    }

    case 'list_templates': {
      const custom = listUserTemplates();
      const all = [...EDITING_TEMPLATES, ...custom];
      return jsonOut(
        all.map((t) => ({
          id: t.id,
          name: t.name,
          name_zh: t.nameZh,
          category: t.category,
          aspect: t.aspect,
          target_seconds: t.targetSeconds,
          look: t.blueprint?.look ?? null,
          caption_preset: t.blueprint?.captionPreset ?? null,
          board_style: t.blueprint?.boardStyle ?? null,
          sfx_cues: t.blueprint?.sfxCues ?? [],
          skill_ids: t.skillIds,
          has_blueprint: Boolean(t.blueprint),
          is_custom: Boolean(t.isCustom),
        }))
      );
    }

    case 'get_template': {
      const id = String(args.id ?? '').trim();
      const locale = args.locale === 'zh' ? 'zh' : 'en';
      const tpl = findEditingTemplate(id, listUserTemplates());
      if (!tpl) throw new Error(`Template "${id}" not found.`);
      const required = (tpl.blueprint?.requiredAssets ?? []).map((req) => ({
        ...req,
        satisfied: p.assets.some((a) =>
          req.kind === 'video' ? a.kind === 'video' || a.kind === 'image' : a.kind === req.kind
        ),
      }));
      return jsonOut({
        ...tpl,
        required_check: required,
        compiled_prompt: compileTemplateExecutionPrompt(tpl, locale),
      });
    }

    case 'apply_template': {
      const templateId = String(args.template_id ?? '').trim();
      if (!templateId) throw new Error('template_id is required.');
      const boardRaw = typeof args.board_style === 'string' ? (args.board_style as ExplainerBoardStyle) : undefined;
      if (boardRaw && !VALID_BOARD_STYLES.includes(boardRaw)) {
        throw new Error(`board_style must be one of ${VALID_BOARD_STYLES.join(', ')}.`);
      }
      if (args.use_rembg && !isPluginEnabled('rembg-matting')) {
        throw new Error(
          'apply_template was asked to use rembg, but the "rembg-matting" plugin is disabled. Enable it in the plugin center first.'
        );
      }
      const res = await executeTemplateBlueprint(store, {
        templateId,
        targetSeconds: asNum(args.target_seconds),
        boardStyle: boardRaw,
        renderMotion: args.render_motion !== false,
        useRembg: Boolean(args.use_rembg),
        // apply_template can pull in the rembg service directly, so the
        // plugin switch has to be honoured here too - not only on the
        // rembg_* tools.
        rembgService:
          args.use_rembg && isPluginEnabled('rembg-matting')
            ? resolveRembgMattingService(store)
            : undefined,
        locale: args.locale === 'zh' ? 'zh' : 'en',
        recordHistory: true,
      });
      touchCursor(`applying template ${res.template.id}`, undefined, 0);
      return jsonOut({
        ok: res.ok,
        template_id: res.template.id,
        summary: res.summary,
        notes: res.notes,
        duration: res.duration,
        clip_count: res.clipCount,
        tracks: res.tracks,
        audit_issues: res.auditIssues,
      });
    }

    case 'history': {
      const action = String(args.action ?? 'undo');
      const ok = action === 'redo' ? store.redo() : store.undo();
      if (!ok) throw new Error(`Nothing to ${action}.`);
      return textOut(`${action === 'redo' ? 'Redid' : 'Undid'} last edit.`);
    }

    case 'auto_edit': {
      const visualAssets = p.assets.filter((a) => a.kind !== 'audio');
      if (!visualAssets.length) throw new Error('Import at least one video or image first.');
      const clipInputs = [];
      for (const a of visualAssets) {
        const analysis = store.clipAnalyses[a.id] ?? (await analyzeVisualAsset(a));
        if (analysis) {
          store.clipAnalyses[a.id] = analysis;
          if (!store.sceneTags[a.id]) {
            store.sceneTags[a.id] = computeClipSceneTags(analysis);
          }
          clipInputs.push({ asset: a, analysis });
        }
      }
      const musicOff = args.music === 'off';
      const songAssetId = typeof args.song_asset_id === 'string' ? args.song_asset_id : undefined;
      const musicAsset = musicOff
        ? undefined
        : songAssetId
        ? p.assets.find((a) => a.id === songAssetId && a.kind === 'audio')
        : p.assets.find((a) => a.kind === 'audio');
      let musicInput;
      if (musicAsset) {
        const ma = store.musicAnalyses[musicAsset.id] ?? (await analyzeMusicAsset(musicAsset));
        if (ma) {
          store.musicAnalyses[musicAsset.id] = ma;
          musicInput = { asset: musicAsset, analysis: ma };
        }
      }
      const styleHint = typeof args.style === 'string' ? args.style.toLowerCase() : '';
      const paceArg = typeof args.pace === 'string' ? args.pace.toLowerCase() : '';
      const pace: AutoPlanRecipe['pace'] =
        paceArg === 'calm' || styleHint.includes('calm') || styleHint.includes('slow')
          ? 'calm'
          : paceArg === 'fast' || styleHint.includes('fast') || styleHint.includes('beat')
          ? 'fast'
          : 'unchanged';
      const seconds = asNum(args.duration) ?? asNum(args.seconds);
      const hasExplicitTitle = typeof args.title === 'string';
      const explicitTitle = hasExplicitTitle ? String(args.title).trim() : undefined;
      const recipe: AutoPlanRecipe = {
        ...(seconds !== undefined ? { seconds: Math.max(1, seconds) } : {}),
        pace,
        look: typeof args.look === 'string' && args.look.trim() ? args.look.trim() : 'Warm film',
        musicMode: musicOff ? 'off' : 'add',
        ...(asNum(args.shots) !== undefined ? { shots: Math.max(1, Math.round(asNum(args.shots)!)) } : {}),
        ...(hasExplicitTitle ? { title: explicitTitle } : { defaultTitle: true }),
        ...(typeof args.title_at_end === 'boolean' ? { titleAtEnd: args.title_at_end } : {}),
      };
      const decision = autoPlanEdit(p, clipInputs, musicInput, recipe);
      if (!decision) throw new Error('Could not build an auto edit from current library.');
      store.mutate((draft) => {
        draft.clips = [];
        let cursor = 0;
        for (const shot of decision.shots) {
          const vTrack = draft.videoTracks[0].id;
          const aTrack = draft.audioTracks[0].id;
          const made = makeClipsForAsset(draft, shot.asset, cursor, vTrack, aTrack, shot.source, shot.duration);
          for (const c of made) {
            if (c.kind !== 'audio') {
              c.grade = {
                ...(decision.look && decision.look !== 'none' ? { look: decision.look, lookIntensity: 1 } : {}),
                exposure: shot.exposure,
              };
              if (shot.dissolve) c.transitionIn = { kind: 'dissolve', duration: 0.45 };
            } else {
              c.gainDB = shot.gainDB;
            }
          }
          draft.clips.push(...made);
          cursor += shot.duration;
        }
        if (decision.music) {
          const mTrack = draft.audioTracks[1]?.id ?? addTrack(draft, 'audio').id;
          draft.clips.push({
            id: newId(),
            trackID: mTrack,
            kind: 'audio',
            assetID: decision.music.asset.id,
            start: 0,
            duration: decision.music.duration,
            sourceStart: decision.music.source,
            speed: 1,
            gainDB: -3,
            fadeOut: decision.music.fadeOut,
          });
        }
        if (decision.title) {
          const titleTrack = draft.videoTracks[1]?.id ?? addTrack(draft, 'video').id;
          const titleDur = Math.min(3.5, Math.max(1.5, cursor));
          const titleStart = decision.titleAtEnd ? Math.max(0, snapFrame(cursor - titleDur, draft.fps)) : 0.3;
          draft.clips.push({
            id: newId(),
            trackID: titleTrack,
            kind: 'text',
            start: titleStart,
            duration: titleDur,
            fadeIn: 0.4,
            fadeOut: 0.4,
            text: {
              string: decision.title,
              fontName: '',
              bold: true,
              size: 110,
              color: { r: 1, g: 1, b: 1, a: 1 },
              x: 0.5,
              y: 0.5,
            },
          });
        }
      });
      touchCursor('building auto edit', store.project.clips[0]?.id, 0);
      return jsonOut({
        shots: decision.shots.length,
        bpm: decision.bpm,
        title: decision.title,
        duration: r3(projectDuration(store.project)),
      });
    }

    case 'save_project': {
      const explicitPath = typeof args.path === 'string' && args.path.trim() ? path.resolve(args.path.trim()) : undefined;
      const targetPath = explicitPath ?? store.filePath;
      if (!targetPath) throw new Error('Project has not been saved yet; pass a .vectrail path or save in the app first.');
      const normalizedPath = targetPath.toLowerCase().endsWith('.vectrail') ? targetPath : `${targetPath}.vectrail`;
      fs.mkdirSync(path.dirname(normalizedPath), { recursive: true });
      const saved = store.saveToFile(normalizedPath);
      return textOut(`Saved to ${saved}`);
    }

    case 'export': {
      if (!p.clips.length) throw new Error('Timeline is empty.');
      const settings: ExportSettings = {
        format: args.format === 'audio' ? 'audio' : 'video',
        shape: (['original', 'vertical', 'square', 'portrait'].includes(String(args.shape)) ? String(args.shape) : 'original') as ExportSettings['shape'],
        height: asNum(args.height) ? clamp(Math.round(asNum(args.height)!), 144, 4320) : undefined,
        codec: args.codec === 'hevc' ? 'hevc' : 'h264',
        quality: args.quality === 'web' ? 'web' : 'high',
        includeAudio: args.include_audio !== false,
        loudness: asNum(args.loudness) !== undefined ? clamp(asNum(args.loudness)!, -40, -5) : undefined,
        rangeOnly: Boolean(args.range_only),
        enhanceDetail: Boolean(args.enhance_detail),
        reframeX: clamp(asNum(args.reframe_x) ?? 0.5, 0, 1),
        reframeY: clamp(asNum(args.reframe_y) ?? 0.5, 0, 1),
      };
      const outDir =
        p.exportDir && fs.existsSync(p.exportDir)
          ? p.exportDir
          : store.filePath
          ? path.dirname(store.filePath)
          : path.join(os.homedir(), 'Videos');
      fs.mkdirSync(outDir, { recursive: true });
      const ext = settings.format === 'audio' ? 'wav' : 'mp4';
      const base = String(args.name ?? p.exportName ?? store.title).replace(/[\\/:*?"<>|]/g, '-').trim() || 'Vectrail-Export';
      let target = path.join(outDir, `${base}.${ext}`);
      let n = 2;
      while (fs.existsSync(target)) {
        target = path.join(outDir, `${base} ${n}.${ext}`);
        n++;
      }
      const size = computeExportRenderSize(p, settings.shape, settings.height);
      const runPromise = store.exports.startExport(p, settings, target, store.transcripts, store.waveforms);
      if (args.wait) {
        const done = await runPromise;
        return jsonOut(done);
      }
      return jsonOut({
        file: target,
        size: settings.format === 'audio' ? 'audio' : `${size.width}x${size.height}`,
        status: 'running',
      });
    }

    case 'export_status':
      return jsonOut(store.exports.list());

    case 'resolve_media_link': {
      const input = String(args.input ?? '').trim();
      if (!input) throw new Error('input is required.');
      const svc = resolveMediaImportService(store);
      const media = await svc.resolveLink(input);
      return jsonOut({
        engine: media.engine,
        platform: media.platform,
        id: media.id,
        title: media.title,
        author: media.author,
        duration: media.duration,
        sourceUrl: media.sourceUrl,
        thumbnailUrl: media.thumbnailUrl,
        galleryCount: media.gallery.length,
        formats: media.formats.slice(0, 12).map((f) => ({
          id: f.id,
          label: f.label,
          extension: f.extension,
          height: f.height,
          hasVideo: f.hasVideo,
          hasAudio: f.hasAudio,
          filesize: f.filesize ?? f.filesizeApprox,
        })),
      });
    }

    case 'import_media_link': {
      const input = String(args.input ?? '').trim();
      if (!input) throw new Error('input is required.');
      const formatId = args.format_id ? String(args.format_id) : undefined;
      const wait = args.wait !== false;
      const svc = resolveMediaImportService(store);
      const initialTasks = await svc.importLinks(input, formatId);
      const targetIds = new Set(initialTasks.map((t) => t.id));
      if (!wait) {
        return jsonOut({ tasks: initialTasks });
      }
      const finalTasks = await new Promise<typeof initialTasks>((resolve) => {
        const isDone = (list: typeof initialTasks) =>
          list.filter((t) => targetIds.has(t.id)).every((t) => t.status === 'done' || t.status === 'failed' || t.status === 'cancelled');
        const current = svc.listTasks();
        if (isDone(current)) {
          resolve(current.filter((t) => targetIds.has(t.id)));
          return;
        }
        let unsub: () => void = () => undefined;
        const timer = setTimeout(() => {
          unsub();
          resolve(svc.listTasks().filter((t) => targetIds.has(t.id)));
        }, 120000);
        unsub = svc.onTasks((tasks) => {
          if (isDone(tasks)) {
            clearTimeout(timer);
            unsub();
            resolve(tasks.filter((t) => targetIds.has(t.id)));
          }
        });
      });
      const destPaths = finalTasks
        .map((t) => t.destinationPath)
        .filter((filePath): filePath is string => Boolean(filePath && fs.existsSync(filePath)));
      const missingInTarget = destPaths.filter((filePath) => !store.project.assets.some((a) => a.path === filePath));
      if (missingInTarget.length > 0) {
        await store.importFiles(missingInTarget);
      }
      const importedAssetIds = finalTasks.flatMap((t) => t.importedAssetIds);
      return jsonOut({
        importedAssetIds,
        assets: store.project.assets
          .filter((a) => importedAssetIds.includes(a.id))
          .map((a) => assetToJson(a)),
        tasks: finalTasks,
      });
    }

    case 'list_media_import_tasks': {
      const svc = resolveMediaImportService(store);
      return jsonOut(svc.listTasks());
    }

    case 'inspect_timeline_strip': {
      const totalDur = projectDuration(p);
      if (totalDur <= 0 || !p.clips.length) throw new Error('Timeline is empty.');
      const start = Math.max(0, asNum(args.start) ?? 0);
      const end = Math.min(totalDur, asNum(args.end) ?? Math.min(totalDur, start + 10));
      const steps = clamp(Math.round(asNum(args.steps) ?? 5), 2, 8);
      touchCursor('inspecting timeline strip', undefined, start, { targetKind: 'timeline' });
      const strip = await renderTimelineStripComposite(p, start, end, store.transcripts, store.waveforms, steps);
      if (!strip) throw new Error('Could not render timeline strip.');
      return [
        { type: 'image', data: strip.base64, mimeType: 'image/jpeg' },
        {
          type: 'text',
          text: JSON.stringify(
            {
              window: { start: r3(start), end: r3(end) },
              times: strip.times,
              cuts: strip.cuts,
              gaps: strip.gaps,
              words: strip.words,
            },
            null,
            2
          ),
        },
      ];
    }

    case 'audit_cuts': {
      let fixedFades = 0;
      let fixesApplied: { fadesFixed: number; gapsClosed: number; safeZoneAdjusted: boolean } | undefined;
      if (args.auto_fix) {
        store.mutate((proj) => {
          fixesApplied = applyAuditFixes(proj);
          fixedFades = fixesApplied.fadesFixed;
        });
      } else if (args.auto_fix_fades) {
        store.mutate((proj) => {
          fixedFades = fixAllMissingAudioFades(proj, 0.03);
        });
      }
      const report = auditProjectCuts(store.project, store.transcripts);
      return jsonOut({
        fixed_fades: fixedFades,
        ...(fixesApplied ? { fixes_applied: fixesApplied } : {}),
        ...report,
      });
    }

    case 'detect_silence': {
      const clip = typeof args.clip_id === 'string' ? p.clips.find((c) => c.id === args.clip_id) : undefined;
      const asset = clip?.assetID
        ? p.assets.find((a) => a.id === clip.assetID)
        : requireAsset(args, p);
      if (!asset) throw new Error('Asset not found.');
      const noiseDb = clamp(asNum(args.noise_db) ?? -34, -60, -15);
      const minDur = clamp(asNum(args.min_duration) ?? 0.45, 0.15, 3);
      const [silences, loudness] = await Promise.all([
        detectAcousticSilence(asset.path, { noiseDb, minDurationSec: minDur, totalDuration: asset.duration }),
        measureAudioLoudness(asset.path),
      ]);

      let cutResult: { cutsApplied: number; removedSeconds: number; fadesApplied: number } | undefined;
      if (args.apply && clip) {
        const s0 = clip.sourceStart ?? 0;
        const s1 = s0 + clipSourceLength(clip);
        const pad = 0.08;
        const timelineRanges = silences
          .map((s) => {
            const srcA = Math.max(s0, s.start + pad);
            const srcB = Math.min(s1, s.end - pad);
            if (srcB - srcA < 0.12) return null;
            const tA = clip.start + (srcA - s0) / Math.max(0.05, clip.speed ?? 1);
            const tB = clip.start + (srcB - s0) / Math.max(0.05, clip.speed ?? 1);
            return { start: tA, end: tB };
          })
          .filter((x): x is { start: number; end: number } => Boolean(x));
        if (timelineRanges.length) {
          store.mutate((proj) => {
            cutResult = applyTimelineCutRanges(proj, timelineRanges, { fadeSec: 0.03, scope: 'spoken_linked' });
          });
        }
      }
      return jsonOut({
        asset_id: asset.id,
        silence_count: silences.length,
        silences: silences.map((s) => ({ start: r3(s.start), end: r3(s.end), duration: r3(s.duration) })),
        loudness,
        ...(cutResult ? { applied_cuts: cutResult, new_duration: r3(projectDuration(store.project)) } : {}),
      });
    }

    case 'multicam_switch': {
      const primaryName = typeof args.primary_track === 'string' ? args.primary_track : 'V1';
      const secondaryName = typeof args.secondary_track === 'string' ? args.secondary_track : 'V2';
      const pTrack = resolveTrackByName(p, primaryName, 'video');
      const sTrack = resolveTrackByName(p, secondaryName, 'video');
      if (!pTrack || !sTrack) throw new Error('Both primary and secondary video tracks must exist.');
      const segSec = clamp(asNum(args.segment_sec) ?? 2.0, 0.6, 6.0);

      // Ensure waveforms exist for all clips on V1 and V2
      const assetsToSample = new Set<string>();
      for (const c of p.clips) {
        if ((c.trackID === pTrack.id || c.trackID === sTrack.id) && c.assetID) assetsToSample.add(c.assetID);
      }
      for (const aid of assetsToSample) {
        if (!store.waveforms[aid]) {
          const a = p.assets.find((x) => x.id === aid);
          if (a && a.hasAudio && fs.existsSync(a.path)) {
            store.waveforms[aid] = await extractWaveform(a.path, 120);
          }
        }
      }

      const energyAt = (clip: Clip, t0: number, t1: number): number => {
        const wf = clip.assetID ? store.waveforms[clip.assetID] : undefined;
        if (!wf?.peaks.length) return 0;
        const src0 = clipSourceTimeAt(clip, t0);
        const src1 = clipSourceTimeAt(clip, t1);
        const i0 = Math.max(0, Math.floor(Math.min(src0, src1) * wf.peaksPerSecond));
        const i1 = Math.min(wf.peaks.length - 1, Math.ceil(Math.max(src0, src1) * wf.peaksPerSecond));
        let sum = 0;
        let cnt = 0;
        for (let idx = i0; idx <= i1; idx++) {
          sum += wf.peaks[idx] ?? 0;
          cnt++;
        }
        return cnt > 0 ? sum / cnt : 0;
      };

      let cutsMade = 0;
      let removedSegments = 0;
      store.mutate((draft) => {
        const secClips = draft.clips.filter((c) => c.trackID === sTrack.id && c.kind !== 'audio');
        for (const sc of secClips) {
          const cStart = sc.start;
          const cEnd = clipEnd(sc);
          const splitEdges: number[] = [];
          const keepWindows: Array<{ a: number; b: number; keepSec: boolean }> = [];
          for (let t = cStart; t < cEnd - 0.1; t += segSec) {
            const tEnd = Math.min(cEnd, t + segSec);
            const pc = draft.clips.find(
              (c) => c.trackID === pTrack.id && c.kind !== 'audio' && c.start < tEnd && clipEnd(c) > t
            );
            const eSec = energyAt(sc, t, tEnd);
            const ePri = pc ? energyAt(pc, t, tEnd) : 0;
            keepWindows.push({ a: t, b: tEnd, keepSec: eSec > ePri * 1.15 });
            if (t > cStart + 0.05) splitEdges.push(t);
          }
          for (const edge of splitEdges) {
            const hit = draft.clips.find(
              (c) => c.trackID === sTrack.id && c.kind !== 'audio' && edge > c.start + 0.05 && edge < clipEnd(c) - 0.05
            );
            if (hit) {
              splitClipsAt(draft, [hit.id], snapFrame(edge, draft.fps));
              cutsMade++;
            }
          }
          // Remove V2 pieces where primary camera had stronger/equal audio
          const toDelete: string[] = [];
          for (const win of keepWindows) {
            if (win.keepSec) continue;
            const mid = (win.a + win.b) / 2;
            const segClip = draft.clips.find(
              (c) => c.trackID === sTrack.id && c.kind !== 'audio' && mid >= c.start && mid <= clipEnd(c)
            );
            if (segClip) toDelete.push(segClip.id);
          }
          if (toDelete.length) {
            removeClips(draft, new Set(toDelete), false);
            removedSegments += toDelete.length;
          }
        }
      });
      return jsonOut({ cuts_made: cutsMade, removed_secondary_segments: removedSegments });
    }

    case 'clean_speech_cuts': {
      const removeSilence = args.remove_silence !== false;
      const removeFillers = args.remove_fillers !== false;
      const removeRetakes = args.remove_retakes !== false;
      const minGapSec = clamp(asNum(args.min_gap_sec) ?? 0.55, 0.25, 3);
      const apply = args.apply !== false;

      const detected = await detectSpeechCutsCloudFirst(p, store.transcripts, {
        removeSilence,
        removeFillers,
        removeRetakes,
        minGapSec,
        preferCloud: !store.isDraft,
      });
      let candidates = detected.candidates;
      let activeMode: string = detected.mode;

      // Fallback to FFmpeg acoustic silence detection when no Whisper/Cloud transcript exists
      if (!candidates.length && removeSilence) {
        const acoustic: typeof candidates = [];
        for (const clip of p.clips.filter((c) => c.kind === 'video' || c.kind === 'audio')) {
          if (!clip.assetID || store.transcripts[clip.assetID]?.words.length) continue;
          const asset = p.assets.find((a) => a.id === clip.assetID);
          if (!asset || !asset.hasAudio || !fs.existsSync(asset.path)) continue;
          const spans = await detectAcousticSilence(asset.path, {
            noiseDb: -34,
            minDurationSec: minGapSec,
            totalDuration: asset.duration,
          });
          const s0 = clip.sourceStart ?? 0;
          const s1 = s0 + clipSourceLength(clip);
          for (const sp of spans) {
            const aSrc = Math.max(s0, sp.start + 0.08);
            const bSrc = Math.min(s1, sp.end - 0.08);
            if (bSrc - aSrc < 0.2) continue;
            const spd = Math.max(0.05, clip.speed ?? 1);
            const tA = clip.start + (aSrc - s0) / spd;
            const tB = clip.start + (bSrc - s0) / spd;
            acoustic.push({
              id: `acoustic:${clip.id}:${tA.toFixed(2)}`,
              kind: 'silence',
              start: tA,
              end: tB,
              duration: tB - tA,
              label: `Acoustic silence (${(tB - tA).toFixed(2)}s)`,
              tokenIds: [],
            });
          }
        }
        if (acoustic.length) {
          candidates = acoustic;
          activeMode = 'acoustic';
        }
      }

      if (!apply || !candidates.length) {
        return jsonOut({
          applied: false,
          mode: activeMode,
          silence_count: Math.max(detected.silenceCount, candidates.filter((c) => c.kind === 'silence').length),
          filler_count: detected.fillerCount,
          retake_count: detected.retakeCount,
          candidates: candidates.map((c) => ({
            kind: c.kind,
            start: r3(c.start),
            end: r3(c.end),
            duration: r3(c.duration),
            label: c.label,
          })),
        });
      }

      let result = { cutsApplied: 0, removedSeconds: 0, fadesApplied: 0 };
      store.mutate((proj) => {
        result = applyTimelineCutRanges(proj, candidates, { fadeSec: 0.03, scope: 'spoken_linked' });
      });
      touchCursor('cleaned speech cuts', store.project.clips[0]?.id, 0);
      return jsonOut({
        applied: true,
        mode: activeMode,
        silence_count: Math.max(detected.silenceCount, candidates.filter((c) => c.kind === 'silence').length),
        filler_count: detected.fillerCount,
        retake_count: detected.retakeCount,
        ...result,
        new_duration: r3(projectDuration(store.project)),
      });
    }

    case 'export_nle_project': {
      if (!p.clips.length) throw new Error('Timeline is empty.');
      const format = args.format === 'jianying' ? 'jianying' : 'fcpxml';
      const base =
        String(args.name ?? p.exportName ?? store.title)
          .replace(/[\\/:*?"<>|]/g, '-')
          .trim() || 'Vectrail-Project';
      const defaultRoot =
        p.exportDir && fs.existsSync(p.exportDir)
          ? p.exportDir
          : store.filePath
          ? path.dirname(store.filePath)
          : path.join(os.homedir(), 'Videos');
      fs.mkdirSync(defaultRoot, { recursive: true });

      if (format === 'fcpxml') {
        const outPath =
          typeof args.output_path === 'string' && args.output_path.trim()
            ? path.resolve(args.output_path.trim())
            : path.join(defaultRoot, `${base}.fcpxml`);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        const xml = buildFcpxml(p, base);
        fs.writeFileSync(outPath, xml, 'utf8');
        return jsonOut({ format: 'fcpxml', file: outPath, clips: p.clips.length });
      }

      const draftDir =
        typeof args.output_path === 'string' && args.output_path.trim()
          ? path.resolve(args.output_path.trim())
          : path.join(defaultRoot, `${base}-jianying-draft`);
      const res = exportJianyingDraft(p, base, draftDir, store.transcripts);
      return jsonOut({ format: 'jianying', ...res });
    }

    case 'export_captions': {
      const blocks = buildCaptionBlocks(p, store.transcripts);
      if (!blocks.length) throw new Error('No caption blocks found. Enable captions on spoken clips first.');
      const fmt = args.format === 'ass' ? 'ass' : 'srt';
      const base =
        String(args.name ?? p.exportName ?? store.title)
          .replace(/[\\/:*?"<>|]/g, '-')
          .trim() || 'Vectrail-Captions';
      const defaultRoot =
        p.exportDir && fs.existsSync(p.exportDir)
          ? p.exportDir
          : store.filePath
          ? path.dirname(store.filePath)
          : path.join(os.homedir(), 'Videos');
      fs.mkdirSync(defaultRoot, { recursive: true });
      const outPath =
        typeof args.output_path === 'string' && args.output_path.trim()
          ? path.resolve(args.output_path.trim())
          : path.join(defaultRoot, `${base}.${fmt}`);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      const content =
        fmt === 'ass'
          ? buildAssCaptionsDocument(p, store.transcripts, { width: p.width, height: p.height })
          : buildSrtCaptionsDocument(p, store.transcripts);
      fs.writeFileSync(outPath, content, 'utf8');
      return jsonOut({ format: fmt, path: outPath, blockCount: blocks.length });
    }

    case 'find_highlights': {
      const asset = requireAsset(args, p);
      const clipper = resolveHighlightClipperService(store);
      const highlights = await clipper.extractHighlightsCloudFirst(asset.id, {
        minDuration: asNum(args.min_duration),
        maxDuration: asNum(args.max_duration),
        maxClips: asNum(args.max_clips),
        preferCloud: false,
      });
      let inserted: { insertedClips: number; timelineStart: number; timelineEnd: number } | undefined;
      if (args.apply_to_timeline && highlights.length) {
        inserted = clipper.insertHighlightsToTimeline(asset.id, highlights, { fadeSec: 0.03, appendToEnd: true });
        touchCursor('inserted highlight clips', store.project.clips[store.project.clips.length - 1]?.id, inserted.timelineStart);
      }
      return jsonOut({
        asset_id: asset.id,
        count: highlights.length,
        highlights,
        ...(inserted ? { inserted } : {}),
      });
    }

    case 'generate_voiceover': {
      const svc = resolveVoiceDubbingService(store);
      const text = String(args.text ?? '').trim();
      if (!text) throw new Error('text is required.');
      const res = await svc.generateVoiceover({
        text,
        provider: args.provider==='openai'||args.provider==='elevenlabs'?args.provider:undefined,
        voice: typeof args.voice === 'string' ? args.voice : undefined,
        model: typeof args.model === 'string' ? args.model : undefined,
        speed: asNum(args.speed),
        start: asNum(args.start),
        trackName: typeof args.track === 'string' ? args.track : undefined,
        duckMusic: args.duck_music !== false,
      });
      touchCursor('generated cloud voiceover', res.clipID, asNum(args.start) ?? store.playhead);
      return jsonOut(res);
    }

    case 'translate_captions': {
      const svc = resolveVoiceDubbingService(store);
      const targetLanguage = String(args.target_language ?? '').trim();
      if (!targetLanguage) throw new Error('target_language is required.');
      const res = await svc.translateProjectCaptions({
        targetLanguage,
        bilingual: args.bilingual !== false,
        alsoGenerateDubbing: Boolean(args.also_generate_dubbing),
        provider:args.provider==='openai'||args.provider==='elevenlabs'?args.provider:undefined,
        voice: typeof args.voice === 'string' ? args.voice : undefined,
      });
      touchCursor(`translated captions to ${targetLanguage}`, undefined, 0);
      return jsonOut(res);
    }

    case 'list_skills': {
      const builtins = listBuiltinSkills();
      const dir = userSkillsDir();
      const custom: Array<{ id: string; title: string; category: string; summary: string; source: string }> = [];
      if (fs.existsSync(dir)) {
        for (const f of fs.readdirSync(dir)) {
          if (!f.toLowerCase().endsWith('.md')) continue;
          const id = f.slice(0, -3);
          custom.push({
            id,
            title: id,
            category: 'custom',
            summary: `User skill loaded from ${path.join(dir, f)}`,
            source: 'user',
          });
        }
      }
      const requestedCategory = typeof args.category === 'string' ? args.category.trim().toLowerCase() : '';
      const skills = [...builtins.map((s) => ({ ...s, source: 'builtin' })), ...custom];
      return jsonOut({ skills: requestedCategory ? skills.filter(s => s.category === requestedCategory) : skills });
    }

    case 'get_skill': {
      const id = String(args.id ?? '').trim();
      if (!id) throw new Error('id is required.');
      const userFile = path.join(userSkillsDir(), `${id.replace(/[^a-zA-Z0-9._-]/g, '')}.md`);
      if (fs.existsSync(userFile)) {
        return jsonOut({ id, source: 'user', path: userFile, content: fs.readFileSync(userFile, 'utf8') });
      }
      const builtin = findBuiltinSkill(id);
      if (!builtin) throw new Error(`Unknown skill id: ${id}`);
      return jsonOut({ ...builtin, source: 'builtin' });
    }

    case 'get_action_history': {
      return jsonOut({
        count: store.undoEntries.length,
        canRedo: store.redoStack.length,
        entries: store.undoEntries.map((e, i) => ({ ...e, index: i })),
      });
    }

    case 'batch_undo': {
      const targetIndex = Math.floor(asNum(args.target_index) ?? -1);
      if (targetIndex < 0 || targetIndex >= store.undoStack.length) {
        throw new Error(`Invalid target_index ${targetIndex}; valid range is 0..${Math.max(0, store.undoStack.length - 1)}.`);
      }
      const ok = store.undoTo(targetIndex);
      touchCursor(`batch undo to step #${targetIndex}`, undefined, 0, { targetKind: 'timeline' });
      return jsonOut({ ok, remainingSteps: store.undoEntries.length, redoCount: store.redoStack.length });
    }

    case 'replay_actions': {
      if (!store.undoStack.length) throw new Error('No recorded action history to replay yet.');
      const fromIndex = Math.max(0, Math.floor(asNum(args.from_index) ?? 0));
      const toIndex = args.to_index !== undefined ? Math.floor(asNum(args.to_index)!) : store.undoEntries.length;
      const speed = clamp(asNum(args.speed) ?? 1.5, 0.5, 4);
      const record = Boolean(args.record);
      const req: ReplayRequest = { fromIndex, toIndex, speed, record };
      if (!registeredReplayDispatcher) {
        const pair = store.getReplayPair(fromIndex, toIndex);
        return jsonOut({ ok: true, mode: 'headless_plan_only', stepCount: pair?.entries.length ?? 0 });
      }
      const res = await registeredReplayDispatcher(req);
      return jsonOut(res);
    }

    case 'add_explainer_board': {
      const style = String(args.style ?? '') as ExplainerBoardStyle;
      if (!VALID_BOARD_STYLES.includes(style)) {
        throw new Error(`style must be one of ${VALID_BOARD_STYLES.join(', ')}.`);
      }
      const bw = Math.max(320, Math.min(3840, Math.round(asNum(args.width) ?? p.width)));
      const bh = Math.max(320, Math.min(3840, Math.round(asNum(args.height) ?? p.height)));
      const boardPath = ensureExplainerBoardPng(style, bw, bh);
      const imported = await store.importFiles([boardPath]);
      const asset = imported[0] ?? store.project.assets.find((a) => a.path === boardPath);
      if (!asset) throw new Error('Failed to import generated explainer board PNG.');
      const start = snapFrame(Math.max(0, asNum(args.start) ?? 0), p.fps);
      const duration = snapFrame(Math.max(0.25, asNum(args.duration) ?? 5), p.fps);
      let created!: Clip;
      store.mutate((draft) => {
        const targetTrack =
          typeof args.track === 'string' && args.track.trim()
            ? ensureVideoTrack(draft, args.track.trim())
            : draft.videoTracks[0] ?? addTrack(draft, 'video');
        const a1 = draft.audioTracks[0]?.id ?? addTrack(draft, 'audio').id;
        const made = makeClipsForAsset(draft, asset, start, targetTrack.id, a1, 0, duration).filter(
          (x) => x.kind !== 'audio'
        );
        created = made[0];
        if (created) {
          delete created.linkID;
          draft.clips.push(created);
          resolveOverlaps(draft, new Set([created.id]));
        }
      });
      touchCursor(`adding ${style} explainer board`, created?.id, start);
      return jsonOut(created ? clipToJson(created, store.project) : { ok: false });
    }

    case 'add_sfx': {
      const kind = String(args.kind ?? '') as SfxKind;
      if (!VALID_SFX_KINDS.includes(kind)) {
        throw new Error(`kind must be one of ${VALID_SFX_KINDS.join(', ')}.`);
      }
      const wavPath = ensureSfxWav(kind);
      const imported = await store.importFiles([wavPath]);
      const asset = imported[0] ?? store.project.assets.find((a) => a.path === wavPath);
      if (!asset) throw new Error('Failed to import generated SFX WAV.');
      const start = snapFrame(Math.max(0, asNum(args.start) ?? store.playhead), p.fps);
      const gainDB = clamp(asNum(args.gain_db) ?? -6, -30, 12);
      let created!: Clip;
      store.mutate((draft) => {
        let targetTrackID: string;
        if (typeof args.track === 'string' && args.track.trim()) {
          const idx = Math.max(1, Number.parseInt(args.track.replace(/\D/g, ''), 10) || 2);
          while (draft.audioTracks.length < idx) addTrack(draft, 'audio');
          targetTrackID = draft.audioTracks[idx - 1].id;
        } else {
          while (draft.audioTracks.length < 2) addTrack(draft, 'audio');
          targetTrackID = draft.audioTracks[1].id;
        }
        const v1 = draft.videoTracks[0]?.id ?? addTrack(draft, 'video').id;
        const made = makeClipsForAsset(draft, asset, start, v1, targetTrackID, 0, asset.duration).filter(
          (x) => x.kind === 'audio'
        );
        created = made[0];
        if (created) {
          created.gainDB = gainDB;
          draft.clips.push(created);
          resolveOverlaps(draft, new Set([created.id]));
        }
      });
      touchCursor(`adding ${kind} SFX`, created?.id, start);
      return jsonOut(created ? clipToJson(created, store.project) : { ok: false });
    }

    case 'set_clip_effects': {
      const ids = Array.isArray(args.clip_ids)
        ? args.clip_ids.map(String)
        : typeof args.clip_id === 'string'
        ? [args.clip_id]
        : [];
      if (!ids.length) throw new Error('clip_id or clip_ids required.');
      store.mutate((draft) => {
        for (const id of ids) {
          const item = draft.clips.find((x) => x.id === id);
          if (!item || item.kind === 'audio') continue;
          if (args.reset) {
            item.effects = undefined;
            continue;
          }
          const cur: ClipEffects = item.effects ?? {};
          const next: ClipEffects = {
            ...(asNum(args.vignette) !== undefined
              ? { vignette: clamp(asNum(args.vignette)!, 0, 1) }
              : cur.vignette !== undefined
              ? { vignette: cur.vignette }
              : {}),
            ...(asNum(args.grain) !== undefined
              ? { grain: clamp(asNum(args.grain)!, 0, 1) }
              : cur.grain !== undefined
              ? { grain: cur.grain }
              : {}),
            ...(asNum(args.blur) !== undefined
              ? { blur: clamp(asNum(args.blur)!, 0, 1) }
              : cur.blur !== undefined
              ? { blur: cur.blur }
              : {}),
            ...(asNum(args.scanlines) !== undefined
              ? { scanlines: clamp(asNum(args.scanlines)!, 0, 1) }
              : cur.scanlines !== undefined
              ? { scanlines: cur.scanlines }
              : {}),
          };
          item.effects = Object.values(next).some((v) => (v ?? 0) > 0.005) ? next : undefined;
        }
      });
      touchCursor('applying visual FX', ids[0], p.clips.find((x) => x.id === ids[0])?.start ?? 0);
      return jsonOut(ids.map((id) => clipToJson(store.project.clips.find((x) => x.id === id)!, store.project)));
    }

    case 'rembg_status': {
      const svc = resolveRembgMattingService(store);
      const st = await svc.getStatus();
      return jsonOut({ ...st, available_models: VALID_REMBG_MODELS });
    }

    case 'rembg_cutout': {
      const svc = resolveRembgMattingService(store);
      const modelRaw = typeof args.model === 'string' ? (args.model as RembgModel) : undefined;
      if (modelRaw && !VALID_REMBG_MODELS.includes(modelRaw)) {
        throw new Error(`model must be one of ${VALID_REMBG_MODELS.join(', ')}.`);
      }
      const backdropRaw = typeof args.backdrop_style === 'string' ? (args.backdrop_style as ExplainerBoardStyle) : undefined;
      if (backdropRaw && !VALID_BOARD_STYLES.includes(backdropRaw)) {
        throw new Error(`backdrop_style must be one of ${VALID_BOARD_STYLES.join(', ')}.`);
      }
      const res = await svc.removeBackground({
        clipId: typeof args.clip_id === 'string' ? args.clip_id : undefined,
        assetId: typeof args.asset_id === 'string' ? args.asset_id : undefined,
        model: modelRaw,
        alphaMatting: Boolean(args.alpha_matting),
        onlyMask: Boolean(args.only_mask),
        borderWidth: asNum(args.border_width),
        borderColor: typeof args.border_color === 'string' ? args.border_color : undefined,
        fps: asNum(args.fps),
        maxWidth: asNum(args.max_width),
        placeOnTrack: typeof args.place_on_track === 'string' ? args.place_on_track : undefined,
        backdropStyle: backdropRaw,
        behindText: typeof args.behind_text === 'string' ? args.behind_text : undefined,
        behindTextEntrance:
          typeof args.behind_text_entrance === 'string' &&
          VALID_TEXT_ENTRANCES.includes(args.behind_text_entrance as TextEntrance)
            ? (args.behind_text_entrance as TextEntrance)
            : undefined,
        replaceClip: args.replace_clip !== false,
      });
      touchCursor(`AI rembg cutout (${res.model})`, res.clipId, store.playhead);
      return jsonOut({
        asset: assetToJson(res.asset),
        output_path: res.outputPath,
        clip_id: res.clipId,
        backdrop_clip_id: res.backdropClipId,
        behind_text_clip_id: res.behindTextClipId,
        track: res.track,
        model: res.model,
        frame_count: res.frameCount,
        elapsed_ms: res.elapsedMs,
      });
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
