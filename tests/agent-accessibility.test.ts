import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MCPServer } from '../src/main/mcp/server';
import { MCP_INSTRUCTIONS, MCP_TOOL_DEFINITIONS } from '../src/main/mcp/tools';
import { ProjectStore } from '../src/main/state';
import { buildMcpSetupPrompt } from '../src/shared/mcpPrompt';
import { DEFAULT_SHORTCUTS } from '../src/shared/shortcuts';
import type { EditorUiCommand } from '../src/shared/types';

describe('Computer Use, UIA/AXTree & MCP UI Bridge Ergonomics', () => {
  it('synchronizes live UI state and dispatches typed UI commands via get_ui_state and ui_action', async () => {
    const store = new ProjectStore();
    const server = new MCPServer(store);
    const receivedCommands: EditorUiCommand[] = [];
    const unsub = store.onUiCommand((cmd) => receivedCommands.push(cmd));

    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const res = await server.handleRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      const payload = res?.result as {
        isError?: boolean;
        content: Array<{ type: string; text?: string }>;
      };
      if (payload.isError) throw new Error(payload.content[0]?.text ?? 'MCP tool error');
      return JSON.parse(payload.content[0]?.text ?? '{}') as Record<string, unknown>;
    };

    const solidRes = await call('add_solid', { color: '#102030', start: 0, duration: 3, track: 'V1' });
    const clipId = String(solidRes.id ?? '');
    expect(clipId).not.toBe('');

    await call('ui_action', { action: 'select_clips', clip_ids: [clipId] });
    await call('ui_action', { action: 'set_inspector_tab', tab: 'sequence' });
    await call('ui_action', { action: 'open_modal', modal: 'rembg' });
    await call('ui_action', { action: 'toggle_magic', open: true, tab: 'templates' });
    await call('ui_action', { action: 'toggle_command_palette', open: true });
    await call('ui_action', { action: 'set_tool', tool: 'cut' });
    await call('ui_action', {
      action: 'set_timeline_flags',
      snapping: false,
      sticky: true,
      skim: true,
      zoom_px: 120,
    });
    await call('ui_action', { action: 'focus_time', time: 1.5 });

    const state = (await call('get_ui_state')) as {
      ui_state: {
        selectedIds: string[];
        inspectorTab: string;
        activeModal: string | null;
        magicOpen: boolean;
        magicTab: string;
        commandPaletteOpen: boolean;
        tool: string;
        snapping: boolean;
        sticky: boolean;
        skim: boolean;
        zoomPx: number;
      };
      playback: { playhead: number };
      selected_clips: Array<{ id: string }>;
      shortcuts: { command_palette: string };
    };

    expect(state.ui_state.selectedIds).toEqual([clipId]);
    expect(state.selected_clips.map((c) => c.id)).toEqual([clipId]);
    expect(state.ui_state.inspectorTab).toBe('sequence');
    expect(state.ui_state.activeModal).toBe('rembg');
    expect(state.ui_state.magicOpen).toBe(true);
    expect(state.ui_state.magicTab).toBe('templates');
    expect(state.ui_state.commandPaletteOpen).toBe(true);
    expect(state.ui_state.tool).toBe('cut');
    expect(state.ui_state.snapping).toBe(false);
    expect(state.ui_state.sticky).toBe(true);
    expect(state.ui_state.skim).toBe(true);
    expect(state.ui_state.zoomPx).toBe(120);
    expect(state.playback.playhead).toBeCloseTo(1.5, 2);
    expect(state.shortcuts.command_palette).toBe('Ctrl+Shift+P');
    expect(receivedCommands.map((c) => c.type)).toEqual([
      'select_clips',
      'set_inspector_tab',
      'open_modal',
      'toggle_magic',
      'toggle_command_palette',
      'set_tool',
      'set_timeline_flags',
      'focus_time',
    ]);

    await call('ui_action', { action: 'close_modal' });
    await call('ui_action', { action: 'clear_selection' });
    const afterClose = (await call('get_ui_state')) as typeof state;
    expect(afterClose.ui_state.activeModal).toBeNull();
    expect(afterClose.ui_state.selectedIds).toEqual([]);

    // Compound UI speed helpers: select_and_focus + open_template_studio + timeline_clips summary
    await call('ui_action', { action: 'select_and_focus', clip_id: clipId });
    await call('ui_action', { action: 'open_template_studio' });
    const focusedState = (await call('get_ui_state')) as typeof state & {
      timeline_clips: Array<{ id: string; track: string; kind: string }>;
    };
    expect(focusedState.ui_state.selectedIds).toEqual([clipId]);
    expect(focusedState.ui_state.inspectorTab).toBe('clip');
    expect(focusedState.ui_state.magicOpen).toBe(true);
    expect(focusedState.ui_state.magicTab).toBe('templates');
    expect(focusedState.timeline_clips.some((c) => c.id === clipId && c.track === 'V1')).toBe(true);

    await expect(call('ui_action', { action: 'select_clips', clip_ids: ['nonexistent-clip'] })).rejects.toThrow();
    unsub();
  });

  it('registers commandPalette shortcut, MCP UI tool schemas, and agent setup instructions', () => {
    const paletteShortcut = DEFAULT_SHORTCUTS.find((s) => s.id === 'commandPalette');
    expect(paletteShortcut?.combo).toBe('Ctrl+Shift+P');

    const toolNames = new Set(MCP_TOOL_DEFINITIONS.map((t) => t.name));
    expect(toolNames.has('get_ui_state')).toBe(true);
    expect(toolNames.has('ui_action')).toBe(true);
    expect(toolNames.has('run_mcp_batch')).toBe(true);
    expect(toolNames.has('list_templates')).toBe(true);
    expect(toolNames.has('get_template')).toBe(true);
    expect(toolNames.has('apply_template')).toBe(true);
    expect(MCP_INSTRUCTIONS).toContain('get_ui_state');
    expect(MCP_INSTRUCTIONS).toContain('ui_action');
    expect(MCP_INSTRUCTIONS).toContain('run_mcp_batch');
    expect(MCP_INSTRUCTIONS).toContain('apply_template');
    expect(MCP_INSTRUCTIONS).toContain('Ctrl+Shift+P');

    const prompt = buildMcpSetupPrompt();
    expect(prompt).toContain('get_ui_state');
    expect(prompt).toContain('Ctrl+Shift+P');
  });

  it('ensures Electron shell accessibility support and core UI ARIA/UIA landmarks remain present', () => {
    const root = path.resolve(__dirname, '..');
    const mainSrc = fs.readFileSync(path.join(root, 'src/main/index.ts'), 'utf8');
    expect(mainSrc).toContain('force-renderer-accessibility');
    expect(mainSrc).toContain('app.setAccessibilitySupportEnabled(true)');
    expect(mainSrc).toContain('VECTRAIL_CDP_PORT');

    const timelineSrc = fs.readFileSync(path.join(root, 'src/renderer/components/TimelinePanel.tsx'), 'utf8');
    expect(timelineSrc).toContain('data-testid="timeline-a11y-overlay"');
    expect(timelineSrc).toContain('data-testid="timeline-playhead-slider"');
    expect(timelineSrc).toContain('aria-pressed={snapping}');

    const inspectorSrc = fs.readFileSync(path.join(root, 'src/renderer/components/InspectorView.tsx'), 'utf8');
    expect(inspectorSrc).toContain('role="tablist"');
    expect(inspectorSrc).toContain('role="tab"');
    expect(inspectorSrc).toContain('aria-valuetext={display}');
    expect(inspectorSrc).toContain('aria-expanded={!collapsed}');

    const titleBarSrc = fs.readFileSync(path.join(root, 'src/renderer/components/TitleBar.tsx'), 'utf8');
    expect(titleBarSrc).toContain('role="banner"');
    expect(titleBarSrc).toContain('data-testid="btn-command-palette"');

    const commandPaletteSrc = fs.readFileSync(
      path.join(root, 'src/renderer/components/CommandPaletteModal.tsx'),
      'utf8'
    );
    expect(commandPaletteSrc).toContain('role="dialog"');
    expect(commandPaletteSrc).toContain('role="combobox"');
    expect(commandPaletteSrc).toContain('role="listbox"');
  });
});
