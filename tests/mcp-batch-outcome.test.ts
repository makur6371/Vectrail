import { afterEach, describe, expect, it, vi } from 'vitest';
import { runMagicPrompt } from '../src/main/magic/agentConnect';
import { MCPServer } from '../src/main/mcp/server';
import * as settings from '../src/main/settings';
import * as nativeAgent from '../src/main/magic/nativeAgent';
import { callMCPTool } from '../src/main/mcp/tools';
import { ProjectStore } from '../src/main/state';

const solid = { tool: 'add_solid', args: { color: '#123456', start: 0, duration: 1, track: 'V1' } };
const unknown = { tool: 'not_a_valid_tool' };
const addSecond = { ...solid, args: { ...solid.args, start: 1 } };

async function batch(server: MCPServer, steps: unknown[], stopOnError = true, token?: string) {
  const rpc = await server.handleRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'run_mcp_batch', arguments: { steps, stop_on_error: stopOnError } },
  }, 'mock', token);
  const result = rpc?.result as { isError: boolean; content: Array<{ text: string }> };
  return { isError: result.isError, report: JSON.parse(result.content[0].text) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Agent MCP editing batch reporting', () => {
  it('returns a protocol tool error and partial step reports, keeping completed work undoable', async () => {
    const store = new ProjectStore();
    const server = new MCPServer(store);
    const listener = vi.fn();
    server.setExternalToolListener(listener);

    const failed = await batch(server, [solid, unknown, addSecond]);
    expect(failed.isError).toBe(true);
    expect(failed.report).toMatchObject({
      ok: false, completed_steps: 1, total_steps: 3,
      results: [{ index: 0, ok: true }, { index: 1, ok: false }],
    });
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({
      status: 'error', detail: expect.stringContaining('1/3 steps completed'),
    }));
    expect(store.project.clips).toHaveLength(1);
    expect(store.undo()).toBe(true);
    expect(store.project.clips).toHaveLength(0);
  });

  it('flags a malformed step through the Magic progress hook and continues when requested', async () => {
    const store = new ProjectStore().createDraftClone();
    const server = new MCPServer(new ProjectStore());
    const listener = vi.fn();
    const capability = server.setMagicDraft(store, listener);
    const failed = await batch(server, [solid, {}, addSecond], false, capability.token);
    server.closeMagicDraft(capability.token);
    expect(failed.isError).toBe(true);
    expect(failed.report).toMatchObject({
      ok: false, completed_steps: 2, total_steps: 3,
      results: [{ ok: true }, { ok: false, error: 'Step 1 is missing tool name.' }, { ok: true }],
    });
    expect(listener).toHaveBeenCalledWith(
      'run_mcp_batch', expect.anything(), store, expect.stringContaining('2/3 steps completed'), true,
    );
    expect(store.project.clips).toHaveLength(2);
  });

  it('keeps protocol success for fully successful batches', async () => {
    const store = new ProjectStore();
    const ok = await batch(new MCPServer(store), [solid, addSecond]);
    expect(ok.isError).toBe(false);
    expect(ok.report).toMatchObject({ ok: true, completed_steps: 2, total_steps: 2 });
    expect(store.project.clips).toHaveLength(2);
  });

  it('rejects an incomplete native Cloud Magic run without exposing partial edits for commit', async () => {
    vi.spyOn(settings, 'getCloudAiConfig').mockReturnValue({
      baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'test-only', model: 'mock-planner',
    });
    const run = vi.spyOn(nativeAgent, 'runNativeAgent').mockImplementation(async (input) => {
      await callMCPTool('add_solid', solid.args, input.draft, 'mock-native-agent');
      input.onTool?.({ id: 'first', name: 'add_solid', args: solid.args, status: 'done' });
      input.onTool?.({ id: 'second', name: 'unavailable_tool', args: {}, status: 'error', text: 'Tool unavailable' });
      return { ok: false, summary: 'Tool unavailable. Draft discarded.' };
    });
    const store = new ProjectStore();
    const onProgress = vi.fn();
    const result = await runMagicPrompt('Add two color cards', 'cloud', store, [], { onProgress });
    expect(result).toMatchObject({ ok: false, changed: false, summary: expect.stringContaining('Draft discarded') });
    expect(result.processSteps).toContainEqual(expect.objectContaining({ toolName: 'unavailable_tool', status: 'error' }));
    expect(result.afterProject).toBeUndefined();
    expect(store.project.clips).toHaveLength(0);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

