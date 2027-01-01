import { Agent } from '@earendil-works/pi-agent-core';
import { streamSimple as streamChat } from '@earendil-works/pi-ai/api/openai-completions';
import { streamSimple as streamResponses } from '@earendil-works/pi-ai/api/openai-responses';
import { streamSimple as streamAnthropic } from '@earendil-works/pi-ai/api/anthropic-messages';
import { streamSimple as streamGemini } from '@earendil-works/pi-ai/api/google-generative-ai';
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
  const protocol=config.protocol??'openai-chat', authKind=config.authKind??'api-key';
  const routes={
    'openai-chat': {api:'openai-completions',stream:streamChat, suffix:'/chat/completions'},
    'openai-responses': {api:'openai-responses',stream:streamResponses, suffix:'/responses'},
    'anthropic-messages': {api:'anthropic-messages',stream:streamAnthropic, suffix:'/v1/messages'},
    'gemini-native': {api:'google-generative-ai',stream:streamGemini},
  };
  const route=routes[protocol];
  if(!route)throw Error('Unsupported API protocol.');
  const base=protocol==='anthropic-messages'?config.baseUrl.replace(/\/v1$/i,''):config.baseUrl;
  const origin=new URL(base).origin;
  const local=['localhost','127.0.0.1','[::1]'].includes(new URL(base).hostname);
  if(authKind==='none-loopback'&&(!local||secret))throw Error('Invalid no-key loopback configuration.');
  // The SDK requires a non-empty internal value. It is never transmitted.
  // Our scoped fetch owns the one authorized header, verifies route+origin and denies all redirects or retry attempts.
  const internalSdkValue='vectrail-internal-auth-placeholder';
  // Observe only the actual, successful OpenAI Chat SSE wire. Forward every
  // byte unchanged to Pi; never parse a provider error or model prose as a
  // recovery grant. A bounded malformed/ambiguous frame disables recovery.
  let lastWire;
  const observeChatWire=(response,wire)=>{
    if(protocol!=='openai-chat'||!response.ok||!response.body||!/^text\/event-stream(?:;|$)/i.test(response.headers.get('content-type')??''))return response;
    wire.valid=true;let buffered='';const decoder=new TextDecoder('utf-8',{fatal:true});
    const line=value=>{
      if(wire.invalid||!value||value.startsWith(':'))return;
      if(!value.startsWith('data:')){wire.invalid=true;return;}
      const text=value.slice(5).trim();if(text==='[DONE]'){wire.doneSentinel=true;return;}
      if(wire.doneSentinel){wire.invalid=true;return;}
      try{const packet=JSON.parse(text);if(!packet||packet.error||!Array.isArray(packet.choices)||packet.choices.length>1){wire.invalid=true;return;}
        for(const c of packet.choices){if(c?.index!==0||!c.delta||typeof c.delta!=='object'){wire.invalid=true;return;}wire.sawChoice=true;
          if(c.delta.tool_calls!==undefined||c.delta.function_call!==undefined)wire.toolDelta=true;
          if(c.finish_reason!==null&&c.finish_reason!==undefined){if(typeof c.finish_reason!=='string'||(wire.finish&&wire.finish!==c.finish_reason)){wire.invalid=true;return;}wire.finish=c.finish_reason;}
        }
      }catch{wire.invalid=true;}
    };
    const inspect=text=>{if(wire.invalid)return;buffered+=text;let n;while((n=buffered.indexOf('\n'))>=0){const v=buffered.slice(0,n).replace(/\r$/,'');buffered=buffered.slice(n+1);if(v.length>256*1024){wire.invalid=true;break;}line(v);}if(buffered.length>256*1024){wire.invalid=true;buffered='';}};
    const body=response.body.pipeThrough(new TransformStream({transform(chunk,controller){try{inspect(decoder.decode(chunk,{stream:true}));}catch{wire.invalid=true;}controller.enqueue(chunk);},flush(){try{inspect(decoder.decode());if(buffered.trim())wire.invalid=true;}catch{wire.invalid=true;}wire.eof=true;}}));
    return new Response(body,{status:response.status,statusText:response.statusText,headers:response.headers});
  };
  const makeScopedFetch=()=>{
    const wire={valid:false,invalid:false,sawChoice:false,toolDelta:false,finish:undefined,eof:false,doneSentinel:false};lastWire=wire;
    let issued=false;
    return async(input,init)=>{
      if(issued)throw Error('Automatic model request retries are disabled.');
      const req=new Request(input,init), url=new URL(req.url);
      const validPath=route.suffix
        ? url.pathname===new URL(base+route.suffix).pathname
        : url.pathname.startsWith(new URL(base+'/models/').pathname)&&url.pathname.endsWith(':streamGenerateContent');
      if(url.origin!==origin||req.method!=='POST'||!validPath||url.username||url.password)throw Error('Refused unexpected model request route.');
      // Only the Gemini streaming format query is permitted; SDK-generated placeholder key is removed.
      if(protocol==='gemini-native')url.searchParams.delete('key');
      for(const [k,v] of url.searchParams)if(!((protocol==='gemini-native'&&k==='alt'&&v==='sse')||(protocol==='anthropic-messages'&&k==='beta'&&v==='true')))throw Error('Refused unexpected model request query.');
      const headers=new Headers(req.headers);
      for(const h of ['authorization','x-api-key','x-goog-api-key','api-key','proxy-authorization','cookie','cf-aig-authorization'])headers.delete(h);
      if(authKind!=='none-loopback'){
        if(protocol==='anthropic-messages')headers.set('x-api-key',secret);
        else if(protocol==='gemini-native')headers.set('x-goog-api-key',secret);
        else headers.set('authorization','Bearer '+secret);
      }
      issued=true;
      // Preserve SDK body, method and abort signal, but not embedded auth or redirects.
      const secured=new Request(url,{method:req.method,headers,body:req.body,duplex:'half',signal:req.signal,redirect:'error',credentials:'omit'});
      return observeChatWire(await fetch(secured),wire);
    };
  };
  const model = {
    id: config.model, name: config.model, api: route.api, provider: 'vectrail-custom',
    baseUrl: base, reasoning: false, input: ['text'], contextWindow: 32000,
    maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    compat: { supportsDeveloperRole: false, supportsStore: false, supportsReasoningEffort: false,
      supportsUsageInStreaming: false, maxTokensField: 'max_tokens', supportsMessageThreads: false },
  };
  let rounds = 0;
  let calls = 0;
  let completedTools=0;
  let failure;
  let summary = '';
  const agent = new Agent({
    streamFn: (m, context, options) => route.stream(m, context, { ...options, apiKey: internalSdkValue, fetch:makeScopedFetch(), maxRetries:0, maxTokens: 4096 }),
    identity: { attribution: null },
    getApiKey: () => internalSdkValue,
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
    if(ev.type==='tool_execution_end'&&!ev.isError)completedTools++;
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
    const wire=lastWire,cleanTools=!failure&&pending.size===0&&calls>0&&completedTools===calls&&!last?.content?.some(b=>b.type==='toolCall');
    // No guessing by error-message text. Explicit provider output limit is a
    // separate typed interruption; EOF must be the last valid SSE stream with
    // no semantic finish_reason and no incomplete tool delta. Other protocols,
    // arbitrary errors/content filters/malformed packets remain failures.
    const interruption=cleanTools&&wire?.valid&&!wire.invalid&&wire.sawChoice&&!wire.toolDelta
      ? last?.stopReason==='length'&&last.rawStopReason==='length'&&wire.finish==='length'?'model-output-limit'
        :last?.stopReason==='error'&&wire.eof&&!wire.finish?'model-stream-incomplete':undefined
      :undefined;
    send({ type: 'done', ok: false, summary: redact(failure || agent.state.errorMessage || last?.errorMessage || 'Incomplete model response.'), ...(interruption?{interruption,completedTools}: {}) });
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
