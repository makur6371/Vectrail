import { Agent } from '@earendil-works/pi-agent-core';
import { streamSimple } from '@earendil-works/pi-ai/api/openai-completions';
import readline from 'node:readline';

// One isolated worker per run. Only the host executes project tools; the worker
// has no filesystem, terminal, or external Agent tool in its tool catalog.
const rl = readline.createInterface({ input: process.stdin });
const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const pending = new Map();
let currentAgent;
let started = false;
let shuttingDown = false;
let secret = '';
function redact(value) {
  let safe = String(value ?? 'Agent failed');
  if (secret) safe = safe.split(secret).join('[REDACTED]');
  return safe.slice(0, 600);
}
function cancel() {
  currentAgent?.abort();
  for (const waiter of pending.values()) waiter.reject(new Error('Cancelled'));
  pending.clear();
}
async function run(input) {
  const { config, tools, prompt, systemPrompt, history } = input;
  secret = config.apiKey;
  const model = {
    id: config.model, name: config.model, api: 'openai-completions', provider: 'vectrail-custom',
    baseUrl: config.baseUrl, reasoning: false, input: ['text'], contextWindow: 32000,
    maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    compat: { supportsDeveloperRole: false, supportsStore: false, supportsReasoningEffort: false,
      supportsUsageInStreaming: false, maxTokensField: 'max_tokens' },
  };
  let rounds = 0;
  let calls = 0;
  let failure;
  let summary = '';
  const agent = new Agent({
    streamFn: (m, context, options) => streamSimple(m, context, { ...options, apiKey: secret, maxTokens: 4096 }),
    identity: { attribution: null },
    getApiKey: () => secret,
    toolExecution: 'sequential',
    initialState: {
      model, thinkingLevel: 'off', systemPrompt,
      tools: tools.map((tool) => ({
        name: tool.name, label: tool.title, description: tool.description, parameters: tool.inputSchema,
        executionMode: 'sequential',
        execute: async (id, args, signal) => {
          if (signal?.aborted || shuttingDown) throw new Error('Cancelled');
          if (++calls > 48) { failure = 'Native Agent tool budget exceeded.'; throw new Error(failure); }
          if (failure) throw new Error('Earlier tool failed; no further edits are allowed.');
          return await new Promise((resolve, reject) => {
            pending.set(id, { resolve, reject });
            send({ type: 'tool', id, name: tool.name, args });
          });
        },
      })),
    },
    prepareRequest: () => {
      if (++rounds > 12) throw new Error('Native Agent request budget exceeded.');
    },
    missingToolError: (call) => "Tool " + call.name + " isn't available in the embedded Agent. Use the appropriate app action for external effects.",
    finishTurn: () => failure ? { action: 'end' } : undefined,
    afterToolCall: ({ isError, result }) => {
      if (isError) failure ??= redact(result.content?.[0]?.text || 'A tool failed.');
    },
  });
  currentAgent = agent;
  agent.subscribe((ev) => {
    // Missing/invalid tool names do not run afterToolCall, so inspect the
    // finalized core event too. Never treat a model's false success as real.
    if (ev.type === 'tool_execution_end' && ev.isError) {
      failure ??= redact(ev.result?.content?.[0]?.text || `Unavailable or invalid tool: ${ev.toolName}`);
      send({ type: 'tool_error', id: ev.toolCallId, name: ev.toolName, text: failure });
    }
    if (ev.type === 'message_update' && ev.assistantMessageEvent?.type === 'text_delta') {
      const delta = ev.assistantMessageEvent.delta;
      summary += delta;
      send({ type: 'delta', text: delta });
    }
  });
  // Rehydrate text-only public turn history; the current project snapshot is
  // refreshed by the host and remains the source of truth for clip IDs.
  const messages = (history ?? []).slice(-16).map((message) => message.role === 'assistant'
    ? { role: 'assistant', content: [{ type: 'text', text: message.content }], api: model.api, provider: model.provider,
      model: model.id, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: 'stop', timestamp: Date.now() }
    : { role: 'user', content: [{ type: 'text', text: message.content }], timestamp: Date.now() });
  await agent.prompt([...messages, { role: 'user', content: [{ type: 'text', text: prompt }], timestamp: Date.now() }]);
  const last = agent.state.messages.findLast((m) => m.role === 'assistant');
  if (shuttingDown || agent.signal?.aborted || last?.stopReason === 'aborted') {
    send({ type: 'done', ok: false, cancelled: true, summary: 'Stopped.' });
  } else if (failure || agent.state.errorMessage || !last || last.stopReason === 'error' || last.stopReason === 'length') {
    send({ type: 'done', ok: false, summary: redact(failure || agent.state.errorMessage || last?.errorMessage || 'Incomplete model response.') });
  } else {
    send({ type: 'done', ok: true, summary: summary || 'Agent completed its requested tools.' });
  }
}
rl.on('line', (line) => {
  try {
    const input = JSON.parse(line);
    if (input.type === 'run' && !started) {
      started = true;
      void run(input).catch((err) => send({ type: 'done', ok: false, summary: redact(err?.message) })).finally(() => {
        secret = '';
        rl.close();
        process.stdin.pause();
      });
    } else if (input.type === 'result') {
      const waiter = pending.get(input.id);
      if (waiter) {
        pending.delete(input.id);
        if (input.ok) waiter.resolve({ content: [{ type: 'text', text: input.text }], details: {} });
        else { waiter.reject(new Error(redact(input.text))); }
      }
    } else if (input.type === 'cancel') {
      shuttingDown = true;
      cancel();
    }
  } catch (error) {
    send({ type: 'done', ok: false, summary: redact(error?.message) });
    shuttingDown = true;
    cancel();
  }
});
rl.on('close', () => { if (pending.size) cancel(); });
