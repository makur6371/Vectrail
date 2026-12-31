import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdapterTurnCallbacks, AdapterTurnRequest } from '../src/main/magic/cliAdapters';

const mock = vi.hoisted(() => ({ child: undefined as unknown as EventEmitter & {
  stdout: PassThrough; stderr: PassThrough; kill: ReturnType<typeof vi.fn>;
} }));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: vi.fn(() => mock.child) };
});
vi.mock('../src/main/magic/agentResolver', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/main/magic/agentResolver')>();
  return { ...actual, resolveRuntimeBinary: () => process.execPath };
});

import { PiCliAdapter } from '../src/main/magic/piAdapter';
import { AgentSessionManager, isLegacyPiTranscript } from '../src/main/magic/agentSessionManager';
import { ProjectStore } from '../src/main/state';
import { MCPServer } from '../src/main/mcp/server';
import type { AgentSession } from '../src/shared/agentTypes';

const assistant = (text: string, stopReason?: string) => ({
  role: 'assistant', provider: 'test', model: 'mock', stopReason,
  content: [{ type: 'text', text }],
});
const user = (text: string) => ({ role: 'user', content: [{ type: 'text', text }] });
const toolResult = (text: string) => ({ role: 'toolResult', toolCallId: 'call1', toolName: 'mcp_test', content: [{ type: 'text', text }] });
const ev = (type: string, message: unknown) => ({ type, message });
const legacyPrompt = (actual: string) => [
  'You are editing inside Vectrail for Windows via the vectrail MCP server.',
  'Live project snapshot is provided below — act directly with Vectrail MCP tools (`run_mcp_batch`, `apply_template`, `add_clip`, `set_grade`, `add_title`, `split_clip`, `get_frame`, `audit_cuts`).',
  'Project snapshot: {"sequence":{"width":1920},"assets":[],"clips":[]}',
  'User request: ' + actual,
].join('\n');

describe('Pi transcript role and event routing', () => {
  let dir: string;
  let prev: string | undefined;
  let ctrl: AbortController;
  let callbacks: AdapterTurnCallbacks;
  let req: AdapterTurnRequest;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-pi-transcript-test-'));
    prev = process.env.VECTRAIL_CACHE_DIR;
    process.env.VECTRAIL_CACHE_DIR = dir;
    const tokenFile = path.join(dir, 'synthetic-token');
    fs.writeFileSync(tokenFile, 'a'.repeat(64));
    mock.child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
    ctrl = new AbortController();
    callbacks = { onAssistantDelta: vi.fn(), onToolEvent: vi.fn(), onExternalSessionId: vi.fn(), requestApproval: vi.fn() };
    req = { prompt: legacyPrompt('请剪辑'), mcpPort: 12345, mcpDraftCapabilityFile: tokenFile, signal: ctrl.signal, callbacks };
  });
  afterEach(() => {
    if (prev === undefined) delete process.env.VECTRAIL_CACHE_DIR;
    else process.env.VECTRAIL_CACHE_DIR = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const write = (events: unknown[], finalNewline = false) => {
    const raw = events.map(e => JSON.stringify(e)).join('\n') + (finalNewline ? '\n' : '');
    // Deliberately fragment UTF-8 across chunk and newline boundaries.
    const buf = Buffer.from(raw);
    for (let i = 0; i < buf.length; i += 11) mock.child.stdout.write(buf.subarray(i, i + 11));
  };
  const text = () => vi.mocked(callbacks.onAssistantDelta).mock.calls.map(c => c[0]).join('');
  it('emits only assistant deltas and actual tool state across duplicated cumulative snapshots and fragmented JSONL', async () => {
    const result = new PiCliAdapter({ projectRoot: dir }).runTurn(req);
    const request = user(req.prompt);
    const rawResult = toolResult('Script completed. Output: RAW TOOL PAYLOAD / config=secret');
    const first = assistant('我先检查素材。', 'toolUse');
    const last = assistant('已完成剪辑。', 'stop');
    write([
      { type:'session', id:'test-session' }, ev('message_start', request), ev('message_end', request), { type:'turn_start' },
      ev('message_start', assistant('')),
      { type:'message_update', message:assistant('我先'), assistantMessageEvent:{type:'text_delta',delta:'我先'} },
      { type:'message_update', message:assistant('我先检查素材。'), assistantMessageEvent:{type:'text_delta',delta:'检查素材。'} },
      { type:'message_update', message:assistant('我先检查素材。'), assistantMessageEvent:{type:'text_delta',delta:'检查素材。'} },
      ev('message_end', first),
      { type: 'tool_execution_start', toolCallId:'call1',toolName:'mcp_test', args:{secret:'DO_NOT_SURFACE'} },
      { type: 'tool_execution_update', toolCallId:'call1',toolName:'mcp_test', partialResult:'partial raw' },
      ev('message_start', rawResult), ev('message_end', rawResult),
      { type:'tool_execution_end', toolCallId:'call1',toolName:'mcp_test', result:rawResult, isError:false,durationMs:7 },
      ev('turn_end', first), { type:'turn_start' },
      ev('message_start', assistant('')),
      { type:'message_update', message:assistant('已完成'),assistantMessageEvent:{type:'text_delta',delta:'已完成'} },
      ev('message_end', last),ev('turn_end',last),
      {type:'agent_end', messages:{malformed:true}}, {type:'agent_end', messages:[request, first, rawResult,last]},
    ]);
    mock.child.emit('close',0);
    expect(await result).toMatchObject({ok:true, summary:'我先检查素材。\n\n已完成剪辑。',externalSessionId:'test-session',resolvedModel:'test/mock'});
    expect(text()).toBe('我先检查素材。\n\n已完成剪辑。');
    expect(vi.mocked(callbacks.onToolEvent!).mock.calls.map(c => c[0])).toEqual([
      {id:'call1',toolName:'mcp_test',status:'running'},
      {id:'call1',toolName:'mcp_test',status:'done',durationMs:7},
    ]);
  });
  it('accepts final assistant snapshots when no text_delta is present and never filters legitimate assistant text', async () => {
    const intendedText = req.prompt + '\n' + req.prompt; // legitimate quotation; no heuristic for fresh chat
    const result = new PiCliAdapter({ projectRoot: dir }).runTurn(req);
    write([{type:'turn_start'},ev('message_start',assistant('')),ev('message_end',assistant(intendedText,'stop')),ev('turn_end',assistant(intendedText,'stop'))]);
    mock.child.emit('close',0);
    expect((await result).ok).toBe(true);
    expect(text()).toBe(intendedText);
  });
  it('reports structured final errors, settles running tools, and does not echo stdout/stderr', async () => {
    const result = new PiCliAdapter({ projectRoot: dir }).runTurn(req);
    mock.child.stderr.write(req.prompt + '\nsecret TOKEN'); // regression: no raw failure transcript
    write([{type:'turn_start'},ev('message_start',assistant('Preparing.')),
      {type:'tool_execution_start',toolCallId:'call1',toolName:'test_tool'}, 
      ev('message_end',{...assistant('Preparing.','error'),errorMessage:'Model quota reached'}),
      ev('turn_end',{...assistant('Preparing.','error'),errorMessage:'Model quota reached'})], true);
    mock.child.emit('close',1);
    expect(await result).toMatchObject({ok:false,error:'Model quota reached'});
    expect(text()).toBe('Preparing.');
    expect(vi.mocked(callbacks.onToolEvent!).mock.calls.at(-1)?.[0]).toMatchObject({id:'call1',status:'error'});
  });
  it('settles running tool status on cancellation; ignores late data', async () => {
    const result = new PiCliAdapter({ projectRoot: dir }).runTurn(req);
    write([{type:'tool_execution_start',toolCallId:'call1',toolName:'test_tool'}], true);
    ctrl.abort();
    write([ev('message_end',assistant('late','stop'))],true);
    mock.child.emit('close',0);
    expect(await result).toMatchObject({ok:false,cancelled:true});
    expect(text()).toBe('');
    expect(mock.child.kill).toHaveBeenCalled();
    expect(vi.mocked(callbacks.onToolEvent!).mock.calls.at(-1)?.[0]).toMatchObject({status:'error',resultSummary:'Tool interrupted by cancellation.'});
  });
  it('requires exactly duplicated full generated legacy prompt, preserves old logs when reloaded and never folds new tagged chat', () => {
    const actual = '请剪辑';
    const prompt = legacyPrompt(actual);
    expect(isLegacyPiTranscript(prompt+prompt+'Script completed.',actual)).toBe(true);
    expect(isLegacyPiTranscript(prompt+' single quote only',actual)).toBe(false);
    expect(isLegacyPiTranscript(prompt+prompt,'different request')).toBe(false);
    const store = new ProjectStore();
    fs.mkdirSync(path.join(dir,'AgentSessions'),{recursive:true});
    const sess:AgentSession={id:'legacy-pi-session',title:'old',provider:'pi',projectKey:store.sessionProjectKey,createdAt:1,updatedAt:2,status:'idle',items:[],draft:{status:'none',summary:'',changedClips:0,changedAssets:0}};
    const old:AgentSession = {...sess,status:'running',items:[
      {kind:'user',id:'u',timestamp:1,text:actual}, 
      {kind:'assistant',id:'a',timestamp:2,text:prompt+prompt+'Script completed.',streaming:true},
      {kind:'tool',id:'t',timestamp:3,toolName:'old tool',status:'running'},
      {kind:'progress',id:'p',timestamp:4,stage:'editing',statusText:'Running',done:false},
      {kind:'user',id:'u2',timestamp:5,text:actual},
      {kind:'assistant',id:'a2',timestamp:6,text:prompt+prompt,transcriptFormat:'chat'}
    ]};
    fs.writeFileSync(path.join(dir,'AgentSessions','sessions.json'),JSON.stringify([old]));
    const reloaded = new AgentSessionManager(store,new MCPServer(store)).listSessions(false)[0];
    expect(reloaded.status).toBe('idle');
    expect(reloaded.items[0]).toMatchObject({text:actual});
    expect(reloaded.items[1]).toMatchObject({text:prompt+prompt+'Script completed.',transcriptFormat:'legacy-pi-diagnostics',streaming:false});
    expect(reloaded.items[2]).toMatchObject({status:'unknown'});
    expect(reloaded.items[3]).toMatchObject({done:true,statusText:'Interrupted'});
    expect(reloaded.items[5]).toMatchObject({text:prompt+prompt,transcriptFormat:'chat'});
    store.dispose();
  });
});
