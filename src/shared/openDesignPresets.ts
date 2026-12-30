import { openDesignProductPresets } from './openDesignProductMotion';
import { openDesignEducationPresets } from './openDesignEducationMotion';
import { editorialMotionPresets, editorialImagePresetIds } from './editorialMotionPresets';
import { vibeOriginalMotionPresets } from './vibeOriginalMotionPresets';
import { vibeExplainerMotionPresets } from './vibeExplainerMotionPresets';
import { aduOriginalMotionPresets } from './aduOriginalMotionPresets';
import { captionMotionPresets, captionMotionIds } from './captionMotionPresets';
import { talkingHeadMetricPresets, TALKING_HEAD_METRIC_ID } from './talkingHeadMetricPresets';
import { talkingHeadOpeningPresets, talkingHeadOpeningIds } from './talkingHeadOpeningPresets';
import { originalMotionInput } from './originalMotionInputs';
import { getOpenDesignMotionTheme } from './openDesignMotionThemes';
import type { CodeMotionSpec } from './codeMotionTemplates';

export interface OpenDesignClipSettings {
  presetId: string; title: string; subtitle: string; accentColor: string; duration: number; themeId?: string; imageAssetId?: string;
}
export const openDesignPresets = [...openDesignProductPresets, ...openDesignEducationPresets, ...editorialMotionPresets, ...aduOriginalMotionPresets, ...vibeExplainerMotionPresets, ...vibeOriginalMotionPresets, ...captionMotionPresets, ...talkingHeadMetricPresets, ...talkingHeadOpeningPresets];
export function getOpenDesignPreset(id: string) { return openDesignPresets.find(p => p.id === id); }
export const openDesignImagePresetIds = ['od_product_promo','od_product_light_leak','od_product_warm_grain', ...editorialImagePresetIds,'od_vibe_review_grid'] as const;
export function supportsOpenDesignImage(id: string): boolean { return (openDesignImagePresetIds as readonly string[]).includes(id); }
export function defaultOpenDesignTheme(presetId: string) {
  const reference = originalMotionInput(presetId);
  if(reference) return getOpenDesignMotionTheme(reference.theme);
  const family = /editorial_chapter_grain/.test(presetId) ? 'editorial-spectrum'
    : /editorial_folder_index|editorial_accordion|editorial_review_pins/.test(presetId) ? 'signal-grid'
    : /editorial_metric_wall/.test(presetId) ? 'editorial-ember'
    : /editorial_torn_reveal|editorial_cover_wall/.test(presetId) ? 'film-stock'
    : /editorial_type_frame|editorial_triptych|editorial_case_grid|editorial_metric_wall/.test(presetId) ? 'night-cinema'
    : /warm_grain/.test(presetId) ? 'film-stock'
    : /vignelli/.test(presetId) ? 'white-editorial'
    : /annotated_code/.test(presetId) ? 'ice-interface'
    : /play_mode|glitch/.test(presetId) ? 'acid-stage'
    : /editorial|swiss|story_chapters/.test(presetId) ? 'paper-editorial'
    : /signal|voltage/.test(presetId) ? 'telemetry'
    : /liquid|logo_outro|light_leak/.test(presetId) ? 'night-cinema'
    : /promo|journey/.test(presetId) ? 'studio-violet'
    : /kinetic|semantic_stripes/.test(presetId) ? 'high-energy'
    : /causal|decision|route|organic/.test(presetId) ? 'modular-mint'
    : /chart|stat|rollup/.test(presetId) ? 'signal-grid' : 'neutral';
  return getOpenDesignMotionTheme(family);
}
export function normalizeOpenDesignClipSettings(input: OpenDesignClipSettings): OpenDesignClipSettings {
  if (!getOpenDesignPreset(input.presetId)) throw new Error('Unknown OpenDesign preset');
  const theme = input.themeId ? getOpenDesignMotionTheme(input.themeId) : defaultOpenDesignTheme(input.presetId);
  if(input.imageAssetId && !supportsOpenDesignImage(input.presetId)) throw new Error("This motion preset does not accept an image");
  return { presetId: input.presetId, title: String(input.title ?? '').slice(0,120), subtitle: String(input.subtitle ?? '').slice(0,160),
    accentColor: /^#[0-9a-f]{6}$/i.test(input.accentColor) ? input.accentColor : theme.tokens.accent,
    duration: Math.max(.5, Math.min(30, Number.isFinite(input.duration) ? input.duration : 5)), themeId: theme.id, ...(input.imageAssetId ? { imageAssetId: String(input.imageAssetId) } : {}) };
}
export function openDesignCodeMotionSpec(input: OpenDesignClipSettings, width: number, height: number, fps: number, verifiedImageDataUrl?: string): CodeMotionSpec {
  const normalized = normalizeOpenDesignClipSettings(input);
  const preset = getOpenDesignPreset(normalized.presetId)!;
  const theme = getOpenDesignMotionTheme(normalized.themeId);
  const {background,surface,text,muted,accentSecondary,border}=theme.tokens;
  const palette={background,surface,text,muted,accentSecondary,border};
  if(normalized.imageAssetId && !verifiedImageDataUrl) throw new Error('Selected image not loaded');
  const transparent=captionMotionIds.includes(normalized.presetId)||normalized.presetId===TALKING_HEAD_METRIC_ID||talkingHeadOpeningIds.includes(normalized.presetId); const params={width,height,duration:normalized.duration,title:normalized.title,subtitle:normalized.subtitle,
      accentColor:normalized.accentColor,dark:theme.dark,transparent,themeTokens:palette,theme:palette,
      ...(verifiedImageDataUrl && supportsOpenDesignImage(normalized.presetId) ? {imageDataUrl:verifiedImageDataUrl} : {})};
  return { template:'custom_html', width, height, fps, duration:normalized.duration, transparent,
    title:normalized.title || preset.titleEn, html: preset.build(params) };
}
