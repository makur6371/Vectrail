import { describe, expect, it, afterEach } from 'vitest';
import { ProjectStore } from '../src/main/state';
import { MCPServer } from '../src/main/mcp/server';
import { setPluginEnabledResolver } from '../src/main/mcp/pluginToolGate';

// End-to-end check that the permission switch is enforced where an agent
// actually reaches the tools: the MCP server (tools/list and tools/call).
describe('Vectrail 2.0 plugin gate over the real MCP server', () => {
  afterEach(() => {
    setPluginEnabledResolver(() => true);
  });

  it('removes a disabled plugin tool from tools/list and refuses the call', async () => {
    setPluginEnabledResolver((id) => id !== 'rembg-matting');
    const store = new ProjectStore();
    const server = new MCPServer(store);
    server.start(0);
    try {
      const list = await server.handleRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {},
      });
      const names = (list!.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
      expect(names).toContain('add_solid');
      expect(names).not.toContain('rembg_cutout');
      expect(names).not.toContain('rembg_status');

      const call = await server.handleRpc({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'rembg_status', arguments: {} },
      });
      expect(call!.error).toBeTruthy();
      expect(String((call!.error as { message?: string }).message ?? '')).toMatch(/rembg-matting/);
    } finally {
      server.stop();
    }
  }, 30000);

  it('offers the tool again once the plugin is enabled', async () => {
    setPluginEnabledResolver((id) => id === 'rembg-matting');
    const store = new ProjectStore();
    const server = new MCPServer(store);
    server.start(0);
    try {
      const list = await server.handleRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {},
      });
      const names = (list!.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
      expect(names).toContain('rembg_cutout');
    } finally {
      server.stop();
    }
  }, 30000);
});
