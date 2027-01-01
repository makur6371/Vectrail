import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { testCloudAiConnection } from '../src/main/magic/agentConnect';
import { AgentSessionManager } from '../src/main/magic/agentSessionManager';
import { nativeAgentRuntime, nativeAgentTools } from '../src/main/magic/nativeAgent';
import { ProjectStore } from '../src/main/state';
import { setFullPiWorkerForTest } from '../src/main/magic/fullPiSession';
import { saveCloudAiConfig, setFullPiSdkEnabled } from '../src/main/settings';
import type { AgentSessionEvent } from '../src/shared/agentTypes';

type Request = { messages: Array<{ role: string; content?: string | unknown[] }>; tools?: Array<{ function?: { name: string } }> };
function chunk(res: http.ServerResponse, delta: unknown, reason: string | null = null) {
  res.write(`data: ${JSON.stringify({ id: 'test-id', object: 'chat.completion.chunk', created: 1, model: 'mock-model', choices: [{ index: 0, delta, finish_reason: reason }] })}\n\n`);
}
function tool(res: http.ServerResponse, name: string, args: object) {
  chunk(res, { role: 'assistant', tool_calls: [{ index: 0, id: 'call_mock_' + Date.now(), type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
  chunk(res, {}, 'tool_calls');
  res.end('data: [DONE]\n\n');
}
function answer(res: http.ServerResponse, content: string) {
  chunk(res, { role: 'assistant', content }); chunk(res, {}, 'stop'); res.end('data: [DONE]\n\n');
}
function mockServer(handle: (request: Request, res: http.ServerResponse) => void) {
  return new Promise<{ url: string; server: http.Server }>((resolve) => {
    const server = http.createServer(async (req, res) => {
      let raw = '';
      for await (const data of req) raw += String(data);
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404).end(); return; }
      const request = JSON.parse(raw) as Request;
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      handle(request, res);
    });
    server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, server }));
  });
}

describe('Actual complete official Pi SDK through real OpenAI SSE and ProjectStore', () => {
  let cache: string;
  let oldCache: string | undefined;
  let mock: Awaited<ReturnType<typeof mockServer>> | undefined;
  beforeEach(() => {
    const runtime=nativeAgentRuntime();
    const worker=path.resolve('native-agent-full/full-session-worker.mjs');
    expect(runtime, 'Actual target Node is required').toBeTruthy();
    expect(fs.existsSync(worker), 'Verified complete official installed SDK worker is required').toBe(true);
    setFullPiWorkerForTest({node:runtime!.node,worker});
    oldCache = process.env.VECTRAIL_CACHE_DIR;
    cache = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-native-agent-test-'));
    process.env.VECTRAIL_CACHE_DIR = cache;
    setFullPiSdkEnabled(true);
  });
  afterEach(async () => {
    setFullPiWorkerForTest(undefined);
    if (mock) { mock.server.closeAllConnections(); await new Promise<void>(resolve => mock!.server.close(() => resolve())); mock = undefined; }
    if (oldCache === undefined) delete process.env.VECTRAIL_CACHE_DIR; else process.env.VECTRAIL_CACHE_DIR = oldCache;
    fs.rmSync(cache, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  });
  it('calls actual native tools, preserves multi-turn history, previews and undoes', async () => {
    const store = new ProjectStore();
    const manager = new AgentSessionManager(store);
    const events: AgentSessionEvent[] = [];
    manager.onEvent(e => events.push(e));
    let firstHistory = false;
    let sawForbidden = false;
    let calls = 0;
    mock = await mockServer((request, res) => {
      calls++;
      sawForbidden ||= (request.tools ?? []).some(t => ['import_media', 'download_media', 'save_project', 'export', 'run_mcp_batch', 'render_code_motion'].includes(t.function?.name ?? ''));
      if (request.messages.at(-1)?.role === 'tool') return answer(res, 'Actual tool completed.');
      if (calls === 1) return tool(res, 'add_title', { text: 'Episode 01', start: 0, duration: 3, track: 'V1' });
      firstHistory = request.messages.some(m => m.role === 'user' && JSON.stringify(m.content).includes('Add Episode 01'));
      return tool(res, 'set_title_style', { clip_id: store.project.clips[0].id, text: 'Episode 02' });
    });
    saveCloudAiConfig({ baseUrl: mock.url, model: 'mock-model', apiKey: 'test-local-only' });
    expect((await manager.discoverProvider('cloud', true)).turnSupported).toBe(true);
    const first = await manager.sendTurn({ provider: 'cloud', prompt: 'Add Episode 01', selectedClipIds: [] });
    expect(first.status, JSON.stringify(first.items)).toBe('idle');
    expect(store.project.clips[0]?.text?.string).toBe('Episode 01');
    const second = await manager.sendTurn({ sessionId: first.id, provider: 'cloud', prompt: 'Change title to Episode 02', selectedClipIds: [], reviewBeforeCommit: true });
    expect(second.status, JSON.stringify(second.items)).toBe('idle');
    expect(second.draft.status).toBe('previewing');
    expect(store.project.clips[0]?.text?.string).toBe('Episode 01');
    expect(firstHistory).toBe(true);
    expect(sawForbidden).toBe(false);
    expect(calls).toBe(4);
    expect(manager.commitDraft(second.id).ok).toBe(true);
    expect(store.project.clips[0]?.text?.string).toBe('Episode 02');
    expect(store.undo()).toBe(true);
    expect(store.project.clips[0]?.text?.string).toBe('Episode 01');
    expect(events.some(e => e.type === 'draft_preview' && e.draftProject?.clips[0]?.text?.string === 'Episode 02')).toBe(true);
    expect(second.items.some(i => i.kind === 'tool' && i.status === 'done' && i.toolName === 'set_title_style')).toBe(true);
  }, 30000);
  it('continues after catalog alias, empty search and typed correction; applies only an actual returned resource', async () => {
    const store = new ProjectStore(), manager = new AgentSessionManager(store);
    let requests=0; const wire:any[]=[]; let problem:unknown;
    mock=await mockServer((request,res)=>{
      try{
        const last=request.messages.at(-1);
        if(last?.role==='tool')wire.push(JSON.parse(typeof last.content==='string'?last.content:(last.content as any[]).map(x=>x.text).join('')));
        switch(requests++){
          case 0:return tool(res,'list_editing_resources',{category:'backgrounds',for_agent:true,limit:12,query:'textured paper grid graphite minimal'});
          case 1:expect(wire[0].count).toBe(0);return tool(res,'list_editing_resources',{category:'invented'});
          case 2:expect(wire[1]).toMatchObject({ok:true,status:'correction_required',field:'category',project_changed:false});return tool(res,'list_editing_resources',{category:'背景',query:'solid'});
          case 3:expect(wire[2].resources[0].id).toBe('solid');return tool(res,'get_editing_resource',{resource_id:'not-a-real-id'});
          case 4:expect(wire[3]).toMatchObject({ok:true,status:'correction_required',field:'resource_id'});return tool(res,'get_editing_resource',{resource_id:'solid'});
          case 5:expect(wire[4].resource.id).toBe('solid');return tool(res,'apply_editing_resource',{resource_id:'solid',start:0,parameters:{primary:'#102030',duration:2}});
          default:expect(wire[5].project_changed).toBe(true);return answer(res,'Applied the actual solid background.');
        }
      }catch(e){problem=e;res.end('data: [DONE]\n\n');}
    });
    try{
      saveCloudAiConfig({baseUrl:mock.url,model:'mock-model',apiKey:'test-local-only'});
      const before=JSON.stringify(store.project);
      const result=await manager.sendTurn({provider:'cloud',prompt:'这个2027迎新片做得还是太简陋了；给我一个背景草稿',selectedClipIds:[],reviewBeforeCommit:true});
      expect(problem).toBeUndefined();expect(requests).toBe(7);
      expect(result.status,JSON.stringify(result.items)).toBe('idle');expect(result.draft.status).toBe('previewing');
      expect(JSON.stringify(store.project)).toBe(before);
      expect(manager.commitDraft(result.id).ok).toBe(true);expect(store.project.clips.some(c=>c.kind==='solid')).toBe(true);
      expect(store.undo()).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
    }finally{store.dispose();}
  },30000);
  it('cancellation after tool mutation leaves timeline unchanged', async () => {
    const store = new ProjectStore();
    const manager = new AgentSessionManager(store);
    let doneTool = false;
    manager.onEvent(e => {
      if (e.type === 'draft_preview' && e.draftProject?.clips.length) doneTool = true;
    });
    mock = await mockServer((req, res) => {
      if (req.messages.at(-1)?.role !== 'tool') return tool(res, 'add_title', { text: 'Uncommitted', start: 0, duration: 2 });
      // Stay open so the host must cancel the worker, not simply ignore success.
    });
    saveCloudAiConfig({ baseUrl: mock.url, model: 'mock-model', apiKey: 'test-local-only' });
    const run = manager.sendTurn({ provider: 'cloud', prompt: 'Add title', selectedClipIds: [] });
    for (let i = 0; i < 100 && !doneTool; i++) await new Promise(resolve => setTimeout(resolve, 50));
    expect(doneTool).toBe(true);
    expect(manager.cancelActiveRun()).toBe(true);
    const result = await run;
    expect(result.items.some(i => i.kind === 'cancelled')).toBe(true);
    expect(store.project.clips).toHaveLength(0);
  }, 30000);
  it('rejects unavailable tools even if a model fabricates a successful answer', async () => {
    const store = new ProjectStore();
    const manager = new AgentSessionManager(store);
    expect(nativeAgentTools().map(t => t.name)).not.toContain('save_project');
    let requests = 0;
    mock = await mockServer((req, res) => {
      requests++;
      if (req.messages.at(-1)?.role === 'tool') return answer(res, 'I saved it successfully.');
      return tool(res, 'save_project', { path: path.join(cache, 'forbidden.vectrail') });
    });
    saveCloudAiConfig({ baseUrl: mock.url, model: 'mock-model', apiKey: 'test-local-only' });
    const result = await manager.sendTurn({ provider: 'cloud', prompt: 'Forbidden tool', selectedClipIds: [] });
    expect(result.status, JSON.stringify(result.items)).toBe('error');
    expect(requests).toBeGreaterThanOrEqual(1);
    expect(fs.existsSync(path.join(cache, 'forbidden.vectrail'))).toBe(false);
    expect(store.project.clips).toHaveLength(0);
  }, 30000);
  it('does not overwrite a newer manual edit while the model is running or at review commit', async () => {
    const store = new ProjectStore();
    const manager = new AgentSessionManager(store);
    let altered = false;
    mock = await mockServer((request, res) => {
      if (request.messages.at(-1)?.role === 'tool') {
        if (!altered) {
          store.mutate(project => { project.exportName = 'Concurrent manual edit'; });
          altered = true;
        }
        return answer(res, 'Draft complete.');
      }
      return tool(res, 'add_title', { text: 'Should not commit', duration: 2 });
    });
    saveCloudAiConfig({ baseUrl: mock.url, model: 'mock-model', apiKey: 'test-local-only' });
    const result = await manager.sendTurn({ provider: 'cloud', prompt: 'Add a title', selectedClipIds: [] });
    expect(result.status).toBe('error');
    expect(store.project.exportName).toBe('Concurrent manual edit');
    expect(store.project.clips).toHaveLength(0);
    const review = await manager.sendTurn({ sessionId: result.id, provider: 'cloud', prompt: 'Try again', selectedClipIds: [], reviewBeforeCommit: true });
    expect(review.status).toBe('idle');
    expect(review.draft.status).toBe('previewing');
    store.mutate(project => { project.exportName = 'Another newer edit'; });
    expect(manager.commitDraft(review.id).ok).toBe(false);
    expect(store.project.exportName).toBe('Another newer edit');
    expect(store.project.clips).toHaveLength(0);
  }, 30000);
  it('connection test verifies real tool support with only an isolated read-only catalog', async () => {
    let count = 0;
    let names: string[] = [];
    mock = await mockServer((request, res) => {
      count++;
      names = (request.tools ?? []).map(t => t.function?.name ?? '');
      if (request.messages.at(-1)?.role === 'tool') return answer(res, 'OK');
      return tool(res, 'get_project', {});
    });
    const outcome = await testCloudAiConnection({ baseUrl: mock.url, model: 'mock-model', apiKey: 'local-test-only' }, {providerId:'qa-full-diagnostic',model:'mock-model',revision:1});
    expect(outcome.ok, outcome.message).toBe(true);
    expect(names).toEqual(['get_project']);
    expect(count).toBe(2);
  }, 30000);
});
