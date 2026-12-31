import { describe, expect, it, afterEach } from 'vitest';
import { ProjectStore } from '../src/main/state';
import { callMCPTool } from '../src/main/mcp/tools';
import {
  PLUGIN_TOOL_GROUPS,
  disabledPluginTools,
  isPluginEnabled,
  isToolAvailable,
  pluginIdForTool,
  setPluginEnabledResolver,
  toolsForPlugin,
} from '../src/main/mcp/pluginToolGate';

describe('Vectrail 2.0 plugin permission enforcement', () => {
  afterEach(() => {
    setPluginEnabledResolver(() => true);
  });

  it('maps only tools that really exist to real plugin ids', () => {
    for (const group of PLUGIN_TOOL_GROUPS) {
      expect(group.pluginId).not.toBe('voice-dubbing');
      expect(group.pluginId).not.toBe('ios-import');
    }
    expect(pluginIdForTool('rembg_cutout')).toBe('rembg-matting');
    expect(pluginIdForTool('generate_voiceover')).toBe('voice-clone-dubbing');
    expect(pluginIdForTool('import_media_link')).toBe('media-link-import');
    expect(pluginIdForTool('find_highlights')).toBe('highlight-clipper');
    expect(pluginIdForTool('add_solid')).toBeUndefined();
    expect(pluginIdForTool('add_title')).toBeUndefined();
    expect(pluginIdForTool('split_clip')).toBeUndefined();
  });

  it('keeps the shared core available regardless of plugin state', () => {
    setPluginEnabledResolver(() => false);
    expect(isToolAvailable('add_solid')).toBe(true);
    expect(isToolAvailable('add_title')).toBe(true);
    expect(isToolAvailable('split_clip')).toBe(true);
  });

  it('hides and blocks the tools of a disabled plugin', async () => {
    setPluginEnabledResolver((id) => id !== 'rembg-matting');
    expect(isToolAvailable('rembg_cutout')).toBe(false);
    expect(isToolAvailable('rembg_status')).toBe(false);
    expect(disabledPluginTools()).toContain('rembg_cutout');

    const store = new ProjectStore();
    await expect(callMCPTool('rembg_status', {}, store, 'Test')).rejects.toThrow(/rembg-matting/);
  });

  it('fails closed when the plugin state cannot be determined', () => {
    setPluginEnabledResolver(() => {
      throw new Error('plugin state unavailable');
    });
    expect(isPluginEnabled('rembg-matting')).toBe(false);
    expect(isToolAvailable('rembg_cutout')).toBe(false);
    expect(isToolAvailable('add_solid')).toBe(true);
  });

  it('allows the tools again when the plugin is switched back on', async () => {
    setPluginEnabledResolver((id) => id === 'rembg-matting');
    expect(isToolAvailable('rembg_cutout')).toBe(true);
    const store = new ProjectStore();
    const blocks = await callMCPTool('rembg_status', {}, store, 'Test');
    expect(blocks.length).toBeGreaterThan(0);
    // rembg_status probes the local environment, which takes a few seconds.
  }, 30000);

  it('exposes the tool list per plugin so the UI can explain what a switch removes', () => {
    expect(toolsForPlugin('rembg-matting')).toEqual(['rembg_status', 'rembg_cutout']);
    // Core review/FFmpeg work is not owned by the clipper plugin.
    expect(toolsForPlugin('highlight-clipper')).toEqual(['find_highlights']);
    expect(pluginIdForTool('inspect_timeline_strip')).toBeUndefined();
    expect(pluginIdForTool('audit_cuts')).toBeUndefined();
    expect(pluginIdForTool('detect_silence')).toBeUndefined();
    expect(toolsForPlugin('does-not-exist')).toEqual([]);
  });
});
