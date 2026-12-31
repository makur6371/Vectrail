// Which MCP tools belong to which plugin.
//
// The shared 92 editing tools are the video core and are NOT gated: the core
// must always work. Only the tools that a plugin brings with it are gated, so
// switching a plugin off really removes its tools from the agent's palette
// AND makes them non-executable - not just a UI switch.

import { getPluginEnabledState } from '../settings';

export interface PluginToolGroup {
  pluginId: string;
  label: string;
  labelZh: string;
  tools: string[];
}

export const PLUGIN_TOOL_GROUPS: PluginToolGroup[] = [
  {
    pluginId: 'media-link-import',
    label: 'Media link import',
    labelZh: '媒体链接导入',
    tools: ['import_media_link', 'list_media_import_tasks', 'resolve_media_link'],
  },
  {
    pluginId: 'highlight-clipper',
    label: 'Highlight clipper',
    labelZh: '高光拆条',
    // Only find_highlights belongs to this plugin. inspect_timeline_strip,
    // audit_cuts and detect_silence are core FFmpeg/review work and must stay
    // available when the clipper is switched off.
    tools: ['find_highlights'],
  },
  {
    pluginId: 'voice-clone-dubbing',
    label: 'Voice dubbing',
    labelZh: '配音工坊',
    tools: ['generate_voiceover', 'translate_captions'],
  },
  {
    pluginId: 'rembg-matting',
    label: 'AI matting (rembg)',
    labelZh: 'AI 抠像 (rembg)',
    tools: ['rembg_status', 'rembg_cutout'],
  },
];

const TOOL_TO_PLUGIN = new Map<string, string>();
for (const group of PLUGIN_TOOL_GROUPS) {
  for (const tool of group.tools) TOOL_TO_PLUGIN.set(tool, group.pluginId);
}

/** The plugin that owns a tool, or undefined for shared core tools. */
export function pluginIdForTool(toolName: string): string | undefined {
  return TOOL_TO_PLUGIN.get(toolName);
}

export function toolsForPlugin(pluginId: string): string[] {
  return PLUGIN_TOOL_GROUPS.find((g) => g.pluginId === pluginId)?.tools ?? [];
}

/**
 * Set by the plugin manager: returns whether a plugin is currently enabled.
 * Kept as a hook so the MCP layer does not have to import the plugin manager
 * (and to avoid a circular dependency).
 */
let pluginEnabledResolver: (pluginId: string) => boolean = (pluginId) => getPluginEnabledState(pluginId, true);

export function setPluginEnabledResolver(resolver: (pluginId: string) => boolean): void {
  pluginEnabledResolver = resolver;
}

export function isPluginEnabled(pluginId: string): boolean {
  try {
    return pluginEnabledResolver(pluginId);
  } catch {
    // Fail CLOSED: if the plugin state cannot be determined, the plugin's
    // tools must not be granted. The shared editing core is never gated.
    return false;
  }
}

/** True when the tool may be offered to an agent right now. */
export function isToolAvailable(toolName: string): boolean {
  const pluginId = pluginIdForTool(toolName);
  if (!pluginId) return true;
  return isPluginEnabled(pluginId);
}

/** The tools that are hidden because their plugin is switched off. */
export function disabledPluginTools(): string[] {
  const out: string[] = [];
  for (const group of PLUGIN_TOOL_GROUPS) {
    if (isPluginEnabled(group.pluginId)) continue;
    out.push(...group.tools);
  }
  return out;
}
