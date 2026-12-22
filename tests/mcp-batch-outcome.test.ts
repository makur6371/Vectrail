import { afterEach, describe, expect, it, vi } from 'vitest';
import { runMagicPrompt } from '../src/main/magic/agentConnect';
import { MCPServer } from '../src/main/mcp/server';
import * as settings from '../src/main/settings';
import { ProjectStore } from '../src/main/state';

const solid = { tool: 'add_solid', args: { color: '#123456', start: 0, duration: 1, track: 'V1' } };
const unknown = { tool: 'not_a_valid_tool' };
const addSecond = { ...solid, args: { ...solid.args, start: 1 } };

async function batch(server: MCPServer, steps: unknown[], stopOnError = true) {
  const rpc = await server.handleRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'run_mcp_batch', arguments: { steps, stop_on_error: stopOnError } },
  });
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
    const store = new ProjectStore();
    const server = new MCPServer(new ProjectStore());
    const listener = vi.fn();
    server.setMagicDraft(store, listener);
    const failed = await batch(server, [solid, {}, addSecond], false);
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

  it('returns partial draft to review and marks the Cloud Magic step failed', async () => {
    vi.spyOn(settings, 'getCloudAiConfig').mockReturnValue({
      baseUrl: 'https://example.invalid/v1', apiKey: 'test-only', model: 'mock-planner',
    });
    const plan = { summary: 'All done', steps: [
      { tool: 'run_mcp_batch', args: { steps: [solid, unknown] } }, addSecond,
    ] };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(plan) } }],
    })));
    vi.stubGlobal('fetch', fetchMock);
    const store = new ProjectStore();
    const onProgress = vi.fn();

    const result = await runMagicPrompt('Add two color cards', 'cloud', store, [], { onProgress });
    expect(result).toMatchObject({ ok: false, changed: true, summary: expect.stringContaining('1/2 steps completed') });
    expect(result.processSteps).toContainEqual(expect.objectContaining({ toolName: 'run_mcp_batch', status: 'error' }));
    expect(result.afterProject?.clips).toHaveLength(1);
    expect(store.project.clips).toHaveLength(0); // isolated draft, explicit review/commit unchanged
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

