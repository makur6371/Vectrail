import type { AdapterTurnCallbacks } from './cliAdapters';

type PiMessage = {
  role?: string;
  stopReason?: string;
  errorMessage?: string;
  provider?: string;
  model?: string;
  content?: Array<{ type?: string; text?: string }>;
};

type PiEvent = {
  type?: string;
  id?: string;
  message?: PiMessage;
  messages?: PiMessage[];
  assistantMessageEvent?: { type?: string; delta?: string; partial?: PiMessage };
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  durationMs?: number;
  aborted?: boolean;
};

/** Parse the Pi JSONL agent event stream, not a transcript of every message.
 * A message_update includes a cumulative assistant snapshot; message_end and
 * turn_end repeat it, and agent_end contains the entire run (including the
 * synthetic user prompt and tool results). Only assistant-role content can
 * enter the chat. Pi's own session retains full diagnostics.
 */
export class PiTurnEvents {
  assistantText = '';
  resolvedSessionId?: string;
  resolvedModel?: string;
  finalStopReason = '';
  lastError = '';
  private activeAssistant = false;
  private currentText = '';
  private tools = new Map<string, { name: string; done: boolean }>();

  constructor(private callbacks: AdapterTurnCallbacks, sessionId?: string, model?: string) {
    this.resolvedSessionId = sessionId;
    this.resolvedModel = model;
  }

  private observeAssistant(message?: PiMessage, incremental = '') {
    if (message?.role !== 'assistant') return;
    if (message.model) this.resolvedModel = message.provider ? `${message.provider}/${message.model}` : message.model;
    if (!this.activeAssistant) {
      this.activeAssistant = true;
      this.currentText = '';
    }
    const snapshot = Array.isArray(message.content)
      ? message.content.filter((part) => part?.type === 'text' && typeof part.text === 'string').map((part) => part.text).join('')
      : undefined;
    // Prefer the cumulative assistant snapshot, so repeated/fragmented
    // stream events cannot append the same text twice. A delta is a fallback
    // only when the runtime did not include a snapshot.
    const nextText = snapshot ?? this.currentText + incremental;
    if (!nextText.startsWith(this.currentText)) return; // malformed/regressive snapshot
    const delta = nextText.slice(this.currentText.length);
    if (!delta) return;
    const separator = !this.currentText && this.assistantText ? '\n\n' : '';
    this.currentText = nextText;
    this.assistantText += separator + delta;
    this.callbacks.onAssistantDelta(separator + delta);
  }

  private observeStop(message?: PiMessage) {
    if (message?.role !== 'assistant') return;
    if (message.stopReason) this.finalStopReason = message.stopReason;
    if (message.errorMessage) this.lastError = message.errorMessage;
  }

  private toolEvent(event: PiEvent) {
    if (typeof event.toolCallId !== 'string' || !event.toolCallId) return;
    const known = this.tools.get(event.toolCallId);
    if (known?.done) return;
    const name = typeof event.toolName === 'string' && event.toolName ? event.toolName : known?.name;
    if (!name) return;
    const done = event.type === 'tool_execution_end';
    if (!done && known) return; // updates aren't new calls
    this.tools.set(event.toolCallId, { name, done });
    this.callbacks.onToolEvent?.({
      id: event.toolCallId,
      toolName: name,
      status: !done ? 'running' : event.isError ? 'error' : 'done',
      ...(done && event.isError ? { resultSummary: 'Pi reported a tool error. See its session diagnostics for details.' } : {}),
      ...(done && typeof event.durationMs === 'number' && Number.isFinite(event.durationMs) ? { durationMs: event.durationMs } : {}),
    });
    // Do not place raw tool args/results in chat; they may contain project
    // data, command output or config. Vectrail MCP independently adds result
    // references and bounded summaries for its authorized editing calls.
  }

  acceptLine(line: string): void {
    let ev: PiEvent;
    try { ev = JSON.parse(line) as PiEvent; } catch { return; }
    if (!ev || typeof ev !== 'object') return;

    if (ev.type === 'session' && typeof ev.id === 'string' && ev.id) {
      this.resolvedSessionId = ev.id;
      this.callbacks.onExternalSessionId(ev.id);
    } else if (ev.type === 'turn_start') {
      this.activeAssistant = false;
      this.currentText = '';
    } else if (ev.type === 'message_start' && ev.message?.role === 'assistant') {
      this.observeAssistant(ev.message);
    } else if (ev.type === 'message_update') {
      const part = ev.assistantMessageEvent;
      if (part?.type === 'text_delta') {
        this.observeAssistant(Array.isArray(ev.message?.content) ? ev.message : part.partial ?? ev.message, typeof part.delta === 'string' ? part.delta : '');
      }
    } else if (ev.type === 'message_end' || ev.type === 'turn_end') {
      this.observeAssistant(ev.message);
      this.observeStop(ev.message);
    } else if (ev.type === 'tool_execution_start' || ev.type === 'tool_execution_update' || ev.type === 'tool_execution_end') {
      this.toolEvent(ev);
    } else if (ev.type === 'agent_end') {
      // Agent end is a history snapshot, not new text. Only use the last
      // assistant's stop reason to confirm completion/error if available.
      if (Array.isArray(ev.messages)) this.observeStop(ev.messages.slice().reverse().find((m) => m?.role === 'assistant'));
    } else if (ev.type === 'agent_settled' && ev.aborted) {
      this.lastError ||= 'Pi aborted the turn.';
    }
  }

  finishPendingTools(cancelled = false): void {
    for (const [id, tool] of this.tools) {
      if (tool.done) continue;
      tool.done = true;
      this.callbacks.onToolEvent?.({
        id, toolName: tool.name, status: 'error',
        resultSummary: cancelled ? 'Tool interrupted by cancellation.' : 'Pi exited before reporting this tool result.',
      });
    }
  }
}
