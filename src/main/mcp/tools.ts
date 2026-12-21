import fs from 'node:fs';
import https from 'node:https';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  ActionRole,
  AudioEnhanceMode,
  CaptionFix,
  CaptionPreset,
  Clip,
  ColorGrade,
  ExportSettings,
  MarkerTint,
  MaskShape,
  MediaAsset,
  Project,
  ReplayRequest,
  SpeedRamp,
  StabilizeMode,
  TrackKind,
  TransformKeyframe,
  TransitionKind,
  ViewerGuideMode,
  WheelPoint,
  ZoomMode,
} from '../../shared/types';
import { findBuiltinSkill, listBuiltinSkills } from '../../shared/skillsRegistry';
import { planSpeechRhythmKeyframes } from '../../shared/speechRhythm';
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
  inspectExportQa,
  measureAudioLoudness,
} from '../engine/ffmpeg';
import { MediaImportService } from '../plugins/media-import/service';
import { HighlightClipperService } from '../plugins/highlight-clipper/service';
import { VoiceDubbingService } from '../plugins/voice-dubbing/service';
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
  'Vectrail is an AI-native Windows video editor. Times are in seconds. Video tracks are V1, V2, ... (V1 is bottom; higher tracks overlay lower ones) and audio tracks are A1, A2, .... A video with sound is placed as a linked pair unless muted/detached. Start with get_project and list_media; read vertical playbooks via list_skills/get_skill (including oral-7-rules-playbook for the 7 talking-head rules: apply_speech_rhythm to zoom in on emphasis & pull back on negative words, set_mask for circle/rect/linear focus & spotlight masks, set_chroma_key / set_luma_key / compose_opinion_cutout for text-behind-speaker foreground cutouts, set_transform with keyframes + skew_x/skew_y/scale_x/scale_y/warp for kinetic motion & creative deformation, place_broll / bento_card for facts & illustrations, and set_viewer_guides for thirds/center/safe-zone guides). Always inspect with get_frame / inspect_timeline_strip and audit_cuts before export or export_nle_project.';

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
      entrance: { type: 'string', enum: ['none', 'pop', 'slideUp', 'fade'], description: 'Entrance motion preset.' },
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
  def('set_transition', 'Set transition', 'Sets incoming transition between touching clips.', { clip_id: str('Later clip id.'), kind: { type: 'string', enum: ['dissolve', 'dipToBlack', 'wipe', 'slideLeft', 'slideUp', 'zoomIn', 'none'] }, duration: num('Seconds (default 0.5).') }, ['clip_id', 'kind']),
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
    'Applies Picture-in-Picture corner card, split-screen, or center card layout (with safe-zone margins, aspect crop, rounded corners, and optional chroma key) to an existing clip or new overlay asset.',
    {
      clip_id: str('Existing visual clip id to style (optional if asset_id provided).'),
      asset_id: str('Asset id to place on V2/free track if clip_id is omitted.'),
      start: num('Timeline start when placing new asset (default playhead).'),
      duration: num('Duration when placing new asset.'),
      track: str('Video track when placing new asset (defaults to V2).'),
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
      entrance: { type: 'string', enum: ['none', 'pop', 'slideUp', 'fade'], description: 'Entrance animation.' },
    },
    ['clip_id']
  ),
  def(
    'preview_code_motion',
    'Preview Code-Motion keyframes',
    'Fast keyframe design-sheet preview (~1s): renders 1-8 timestamps of a preset template, custom HTML, or local html_path scene (with audio/lyric runtime context injected) into a horizontal strip JPEG so you can verify layout, typography, transparency, and beat alignment before rendering the full video.',
    {
      template: {
        type: 'string',
        enum: ['flowchart_steps', 'code_walkthrough', 'pill_wall', 'bento_card', 'lyric_mv', 'before_after_grade', 'callout_focus', 'bilibili_captions', 'custom_html'],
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
      audio_asset_id: str('Optional music/audio asset id to inject BPM, beats, and energy into window.__vectrailAudio.'),
      transcript_asset_id: str('Optional transcribed asset id to inject timed words/lines into window.__vectrailLyrics.'),
      bpm: num('Manual BPM fallback if no audio_asset_id is passed.'),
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
      template: {
        type: 'string',
        enum: ['flowchart_steps', 'code_walkthrough', 'pill_wall', 'bento_card', 'lyric_mv', 'before_after_grade', 'callout_focus', 'bilibili_captions', 'custom_html'],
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
      lyrics: { type: 'array', items: { type: 'object' }, description: 'Timed lyric lines [{start, end, text, words?}].' },
      audio_asset_id: str('Music/audio asset id to inject BPM, beats[], energy[] into window.__vectrailAudio.'),
      transcript_asset_id: str('Transcribed asset id to inject timed words/lines into window.__vectrailLyrics.'),
      bpm: num('Manual BPM fallback when audio_asset_id is omitted.'),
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
  def('set_captions', 'Set captions', 'Captions spoken clips or updates caption style/preset/layout/text.', { clip_ids: { type: 'array', items: { type: 'string' } }, remove: bool('Remove captions.'), size: num('28..140.'), position: num('0.1..0.95.'), highlight: bool('Word highlight.'), preset: { type: 'string', enum: ['classic', 'viralPill', 'neonGlow'], description: 'Caption visual style preset.' }, max_chars: num('Max weighted chars per line (10..60).'), emphasis_words: { type: 'array', items: { type: 'string' }, description: 'Keywords to emphasize continuously in captions.' }, hidden: bool('Hide captions.'), edit: { type: 'array', items: { type: 'object' } } }),
  def('playback', 'Playback', 'Play, pause, or seek playhead.', { action: { type: 'string', enum: ['play', 'pause', 'seek'] }, time: num('Seek target seconds.') }, ['action']),
  def('history', 'Undo or redo', 'Undoes or redoes the last edit.', { action: { type: 'string', enum: ['undo', 'redo'] } }, ['action']),
  def('auto_edit', 'Auto edit', 'Builds a beat-synced montage from library media.', { title: str('Optional opening or closing title text (empty string skips title).'), duration: num('Target duration in seconds.'), seconds: num('Alias for duration in seconds.'), pace: { type: 'string', enum: ['calm', 'normal', 'fast'], description: 'Cutting pace.' }, style: str('Optional style hint like beat_cut, calm, fast, highlights.'), look: str('Built-in look name or "none".'), song_asset_id: str('Specific audio asset id for music.'), music: { type: 'string', enum: ['auto', 'off'], description: 'Use background music or not.' }, shots: { type: 'integer', description: 'Target number of shots.' }, title_at_end: bool('Place title at end instead of opening.') }),
  def('save_project', 'Save project', 'Saves the current project file.', { path: str('Optional .vectrail file path for first-time save.'), title: str('Optional project title.') }),
  def('export', 'Export', 'Exports the timeline to MP4 or WAV using FFmpeg.', { name: str('Output base name.'), format: { type: 'string', enum: ['video', 'audio'] }, shape: { type: 'string', enum: ['original', 'vertical', 'square', 'portrait'] }, height: { type: 'integer' }, codec: { type: 'string', enum: ['h264', 'hevc'] }, quality: { type: 'string', enum: ['high', 'web'] }, include_audio: bool('Include audio.'), loudness: num('Target LUFS (-40..-5).'), range_only: bool('In/out range only.'), reframe_x: num('0..1.'), reframe_y: num('0..1.'), wait: bool('Wait for export completion.') }),
  def('export_status', 'Export status', 'Lists active and finished export jobs.', {}, [], true),
  def(
    'verify_export',
    'Verify exported file QA',
    'Read-only QA check on an exported media file: probes streams (resolution, CFR/VFR, fps, frame count, audio sample rate) and scans for black frames via FFmpeg blackdetect. Defaults to the latest finished export.',
    {
      file_path: str('Optional absolute path to exported MP4/WAV. Defaults to latest finished export.'),
      min_black_duration: num('Minimum black duration in seconds (default 0.01 to catch single 60fps frames).'),
      pixel_threshold: num('blackdetect pix_th 0.01..0.5 (default 0.10).'),
      expected_fps: num('Optional expected video fps.'),
      expected_sample_rate: { type: 'integer', description: 'Optional expected audio sample rate (default 48000).' },
    },
    [],
    true
  ),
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
    'Extracts high-retention highlight clips, hook scores, and social captions from a transcribed asset and optionally inserts them onto the timeline.',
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
    'Synthesizes narration via Cloud TTS (OpenAI-compatible or ElevenLabs), imports it, adds aligned word transcripts, and places it on an audio track with optional BGM ducking.',
    {
      text: str('Narration script text.'),
      voice: str('Voice name (nova, alloy, shimmer, onyx, echo, fable) or ElevenLabs voice id.'),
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
    'Translates active timeline captions into target_language via Cloud LLM, updates bilingual/translated caption fixes, and optionally synthesizes a dubbed Cloud TTS audio track.',
    {
      target_language: str('Target language name, e.g. English, 简体中文, 日本語, Español.'),
      bilingual: bool('Keep original text alongside translation as bilingual captions (default true).'),
      also_generate_dubbing: bool('Also synthesize a Cloud TTS dubbing track (default false).'),
      voice: str('Optional voice name for dubbed track.'),
    },
    ['target_language']
  ),
  def(
    'list_skills',
    'List vertical editing & motion skills',
    'Lists available on-demand vertical Skill playbooks (AE motion, Bilibili captions, talking-head polish, custom local skills).',
    {},
    [],
    true
  ),
  def(
    'get_skill',
    'Read a vertical editing skill',
    'Returns the full playbook Markdown instructions for a skill id returned by list_skills.',
    { id: str('Skill identifier, e.g. code-motion-ae, bilibili-flower-captions, bilibili-tech-promo, talking-head-polish.') },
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
];

let registeredMediaImportService: MediaImportService | null = null;
let registeredHighlightClipperService: HighlightClipperService | null = null;
let registeredVoiceDubbingService: VoiceDubbingService | null = null;
let registeredReplayDispatcher: ((req: ReplayRequest) => Promise<{ ok: boolean; error?: string; outputPath?: string }>) | null = null;

export function registerMediaImportServiceForMcp(service: MediaImportService | null): void {
  registeredMediaImportService = service;
}

export function registerHighlightClipperForMcp(service: HighlightClipperService | null): void {
  registeredHighlightClipperService = service;
}

export function registerVoiceDubbingForMcp(service: VoiceDubbingService | null): void {
  registeredVoiceDubbingService = service;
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
  if (registeredHighlightClipperService) return registeredHighlightClipperService;
  const fallback = new HighlightClipperService(store);
  registeredHighlightClipperService = fallback;
  return fallback;
}

function resolveVoiceDubbingService(store: ProjectStore): VoiceDubbingService {
  if (registeredVoiceDubbingService) return registeredVoiceDubbingService;
  const fallback = new VoiceDubbingService(store);
  registeredVoiceDubbingService = fallback;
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

function parseCodeMotionSpec(
  args: Record<string, unknown>,
  defaultWidth: number,
  defaultHeight: number
): CodeMotionSpec {
  const htmlPath =
    typeof args.html_path === 'string' && args.html_path.trim()
      ? args.html_path.trim()
      : undefined;
  const template = String(
    args.template ?? (htmlPath ? 'custom_html' : 'flowchart_steps')
  ) as CodeMotionTemplateId;
  const valid: CodeMotionTemplateId[] = [
    'flowchart_steps',
    'code_walkthrough',
    'pill_wall',
    'bento_card',
    'lyric_mv',
    'before_after_grade',
    'callout_focus',
    'bilibili_captions',
    'custom_html',
  ];
  if (!valid.includes(template)) {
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
  const spec = parseCodeMotionSpec(args, defaultWidth, defaultHeight);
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
  const appData = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'Vectrail', 'Skills');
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
    name === 'set_luma_key'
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
    } else if (name === 'set_transform') {
      const sc = asNum(args.scale);
      label = sc !== undefined ? `Scale ${sc.toFixed(2)}x` : 'Set transform';
    } else {
      label = 'Adjust speed curve';
    }
  } else if (name === 'add_title' || name === 'set_title_style' || name === 'set_captions' || name === 'translate_captions') {
    role = 'Titles';
    label =
      name === 'add_title'
        ? `Title "${String(args.text ?? '').slice(0, 14)}"`
        : name === 'set_captions'
        ? 'Style captions'
        : name === 'translate_captions'
        ? 'Translate captions'
        : 'Style title';
  } else if (name === 'set_audio' || name === 'detach_audio' || name === 'j_cut' || name === 'generate_voiceover') {
    role = 'Sound';
    label =
      name === 'j_cut'
        ? 'Apply J-Cut audio'
        : name === 'generate_voiceover'
        ? 'AI voiceover'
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

export async function callMCPTool(
  name: string,
  args: Record<string, unknown>,
  store: ProjectStore,
  clientName = 'Agent'
): Promise<MCPContentBlock[]> {
  return runWithActionMeta(describeMcpAction(name, args, clientName), () =>
    executeMCPTool(name, args, store, clientName)
  );
}

async function executeMCPTool(
  name: string,
  args: Record<string, unknown>,
  store: ProjectStore,
  clientName: string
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
        Boolean(baseClip.transform);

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
          args.entrance === 'pop' || args.entrance === 'slideUp' || args.entrance === 'fade'
            ? args.entrance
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
          if (!['dissolve', 'dipToBlack', 'wipe', 'slideLeft', 'slideUp', 'zoomIn'].includes(kind)) {
            throw new Error('kind must be dissolve, dipToBlack, wipe, slideLeft, slideUp, zoomIn or none.');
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
      store.mutate((draft) => {
        let item = targetId ? draft.clips.find((x) => x.id === targetId) : undefined;
        let sw = draft.width;
        let sh = draft.height;
        if (!item) {
          const asset = requireAsset(args, draft);
          if (asset.kind === 'audio') throw new Error('place_pip requires a video or image asset.');
          const start = Math.max(0, asNum(args.start) ?? store.playhead);
          const dur = Math.max(0.25, asNum(args.duration) ?? (asset.kind === 'image' ? 4 : asset.duration));
          while (draft.videoTracks.length < 2) addTrack(draft, 'video');
          const vTrack =
            (typeof args.track === 'string' ? resolveTrackByName(draft, args.track, 'video') : undefined) ??
            draft.videoTracks[1];
          const aTrack =
            (asset.hasAudio ? freeTrack(draft, 'audio', start, dur) : undefined) ??
            draft.audioTracks[0]?.id ??
            addTrack(draft, 'audio').id;
          const made = makeClipsForAsset(draft, asset, start, vTrack.id, aTrack, 0, dur);
          draft.clips.push(...made);
          resolveOverlaps(draft, new Set(made.map((m) => m.id)));
          item = made.find((m) => m.kind !== 'audio');
          if (item) targetId = item.id;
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
          if (!['none', 'pop', 'slideUp', 'fade'].includes(args.entrance)) {
            throw new Error('entrance must be none, pop, slideUp, or fade.');
          }
          item.text.entrance = args.entrance as NonNullable<Clip['text']>['entrance'];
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
          if (!['classic', 'viralPill', 'neonGlow'].includes(args.preset)) {
            throw new Error('preset must be classic, viralPill, or neonGlow.');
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

    case 'verify_export': {
      let target = typeof args.file_path === 'string' && args.file_path.trim() ? args.file_path.trim() : '';
      if (!target) {
        const finished = store.exports.list().filter((j) => j.status === 'done' && j.file);
        target = finished[finished.length - 1]?.file ?? '';
      }
      if (!target) {
        throw new Error('No file_path provided and no finished export job found.');
      }
      const report = await inspectExportQa(target, {
        minBlackDuration: asNum(args.min_black_duration),
        blackPixelThreshold: asNum(args.pixel_threshold),
        expectedFps: asNum(args.expected_fps),
        expectedSampleRate: asNum(args.expected_sample_rate),
      });
      return jsonOut(report);
    }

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
        preferCloud: true,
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
      return jsonOut({ skills: [...builtins.map((s) => ({ ...s, source: 'builtin' })), ...custom] });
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

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
