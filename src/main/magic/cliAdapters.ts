import { ChildProcess, execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import {
  AgentApprovalDecision,
  AgentApprovalItem,
  AgentModelOption,
  AgentProviderStatus,
} from '../../shared/agentTypes';
import { getVectrailVersion } from '../version';
import {
  extractCliError,
  getMcpStdioTarget,
  resolveWinCliCommand,
} from './agentConnect';
import { resolveRuntimeBinary } from './agentResolver';
import { hasScopedMcpCapability, SCOPED_MCP_UNAVAILABLE } from './scopedMcp';

export interface AdapterToolEvent {
  id: string;
  toolName: string;
  argsSummary?: string;
  resultSummary?: string;
  status: 'running' | 'done' | 'error';
  durationMs?: number;
}

export interface AdapterTurnCallbacks {
  onExternalSessionId: (externalId: string) => void;
  onResolvedModel?: (model: string) => void;
  onStage?: (stage: 'looking' | 'analyzing' | 'thinking' | 'editing', statusText: string) => void;
  onAssistantDelta: (delta: string) => void;
  onReasoningDelta?: (delta: string) => void;
  onToolEvent?: (ev: AdapterToolEvent) => void;
  requestApproval: (approval: AgentApprovalItem) => Promise<AgentApprovalDecision>;
}

export interface AdapterTurnRequest {
  prompt: string;
  externalSessionId?: string;
  model?: string;
  effort?: string;
  mcpPort?: number;
  /** Private per-turn file; never put the contained token in logs or arguments. */
  mcpDraftCapabilityFile?: string;
  /**
   * Explicit opt-in for the runtime's own "auto approve" mode. Never enabled
   * by default: it bypasses the agent CLI's permission prompts, so the user
   * has to ask for it.
   */
  autoApprove?: boolean;
  signal: AbortSignal;
  callbacks: AdapterTurnCallbacks;
}

export interface AdapterTurnResult {
  ok: boolean;
  cancelled?: boolean;
  externalSessionId?: string;
  resolvedModel?: string;
  summary: string;
  error?: string;
}

export interface CliRuntimeAdapter {
  readonly id: 'codex' | 'claude' | 'opencode' | 'pi';
  discoverStatus(): Promise<AgentProviderStatus>;
  runTurn(req: AdapterTurnRequest): Promise<AdapterTurnResult>;
}

function runShortCli(
  cli: string,
  args: string[],
  backend: 'codex' | 'claude',
  timeoutMs = 7000
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    const resolved = resolveWinCliCommand(cli, args, backend);
    execFile(
      resolved.bin,
      resolved.args,
      {
        cwd: os.tmpdir(),
        windowsHide: true,
        shell: resolved.shell,
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (err && typeof (err as NodeJS.ErrnoException).code === 'string' && !stdout && !stderr) {
          reject(err);
          return;
        }
        const exitCode = typeof err?.code === 'number' ? err.code : err ? 1 : 0;
        resolve({ stdout: stdout ?? '', stderr: stderr ?? '', code: exitCode });
      }
    );
  });
}

function buildCodexMcpConfigArgs(mcpPort?: number, capabilityFile?: string): string[] {
  const target = getMcpStdioTarget();
  const args: string[] = [
    '-c',
    `mcp_servers.vectrail.command=${JSON.stringify(target.stdioCommand)}`,
    '-c',
    `mcp_servers.vectrail.args=[${target.stdioArgs.map((s) => JSON.stringify(s)).join(', ')}]`,
  ];
  const envPairs: string[] = [];
  if (mcpPort && mcpPort > 0) {
    envPairs.push(`VECTRAIL_MCP_PORT = ${JSON.stringify(String(mcpPort))}`);
  }
  if (process.env.VECTRAIL_CACHE_DIR) {
    envPairs.push(`VECTRAIL_CACHE_DIR = ${JSON.stringify(process.env.VECTRAIL_CACHE_DIR)}`);
  }
  envPairs.push(`VECTRAIL_MCP_CLIENT = "Codex"`);
  if (capabilityFile) envPairs.push(`VECTRAIL_MCP_DRAFT_CAPABILITY_FILE = ${JSON.stringify(capabilityFile)}`);
  if (target.stdioEnv) {
    for (const [k, v] of Object.entries(target.stdioEnv)) {
      envPairs.push(`${k} = ${JSON.stringify(v)}`);
    }
  }
  if (envPairs.length > 0) {
    args.push('-c', `mcp_servers.vectrail.env={ ${envPairs.join(', ')} }`);
  }
  return args;
}

interface JsonRpcLineMsg {
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string };
}

class CodexAppServerClient {
  private proc: ChildProcess;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();
  private stderrBuf = '';
  private buffer = '';
  private closed = false;

  constructor(
    cli: string,
    extraArgs: string[],
    private readonly onNotification: (method: string, params: Record<string, unknown>) => void,
    private readonly onServerRequest: (id: string | number, method: string, params: Record<string, unknown>) => void
  ) {
    const resolved = resolveWinCliCommand(cli, [...extraArgs, 'app-server', '--listen', 'stdio://'], 'codex');
    this.proc = spawn(resolved.bin, resolved.args, {
      cwd: os.tmpdir(),
      windowsHide: true,
      shell: resolved.shell,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc.stdout?.on('data', (chunk: Buffer) => this.handleStdout(chunk.toString('utf8')));
    this.proc.stderr?.on('data', (chunk: Buffer) => {
      this.stderrBuf += chunk.toString('utf8');
    });
    this.proc.on('error', (err) => this.failAll(err));
    this.proc.on('close', (code) => {
      this.closed = true;
      if (this.pending.size > 0) {
        const msg = extractCliError(this.stderrBuf, '', 'Codex app-server', code);
        this.failAll(new Error(msg));
      }
    });
  }

  private failAll(err: Error): void {
    for (const [, waiter] of this.pending) waiter.reject(err);
    this.pending.clear();
  }

  private handleStdout(chunk: string): void {
    this.buffer += chunk;
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let msg: JsonRpcLineMsg;
      try {
        msg = JSON.parse(trimmed) as JsonRpcLineMsg;
      } catch {
        continue;
      }
      if (msg.method && msg.id !== undefined) {
        this.onServerRequest(msg.id, msg.method, msg.params ?? {});
        continue;
      }
      if (msg.method) {
        this.onNotification(msg.method, msg.params ?? {});
        continue;
      }
      if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
        const waiter = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) {
          waiter.reject(new Error(msg.error.message || `Codex RPC error ${msg.error.code ?? ''}`));
        } else {
          waiter.resolve(msg.result ?? {});
        }
      }
    }
  }

  request(method: string, params?: Record<string, unknown>, timeoutMs = 12000): Promise<Record<string, unknown>> {
    if (this.closed || !this.proc.stdin?.writable) {
      return Promise.reject(new Error('Codex app-server is not connected.'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`Codex ${method} timed out after ${Math.round(timeoutMs / 1000)}s.`));
        }
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.proc.stdin!.write(JSON.stringify({ id, method, ...(params !== undefined ? { params } : {}) }) + '\n');
    });
  }

  notify(method: string, params?: Record<string, unknown>): void {
    if (this.closed || !this.proc.stdin?.writable) return;
    this.proc.stdin.write(JSON.stringify({ method, ...(params !== undefined ? { params } : {}) }) + '\n');
  }

  respond(id: string | number, result: Record<string, unknown>): void {
    if (this.closed || !this.proc.stdin?.writable) return;
    this.proc.stdin.write(JSON.stringify({ id, result }) + '\n');
  }

  close(): void {
    this.closed = true;
    try {
      this.proc.stdin?.end();
    } catch {
      // ignore
    }
    try {
      this.proc.kill();
    } catch {
      // ignore
    }
  }
}

export class CodexAppServerAdapter implements CliRuntimeAdapter {
  readonly id = 'codex' as const;

  async discoverStatus(): Promise<AgentProviderStatus> {
    const checkedAt = Date.now();
    const cli = resolveRuntimeBinary('codex');
    if (!cli) {
      return {
        provider: 'codex',
        installed: false,
        loggedIn: false,
        models: [],
        discoveryStatus: 'error',
        discoveryError: 'Codex CLI was not found on PATH.',
        checkedAt,
      };
    }

    let version: string | undefined;
    try {
      const ver = await runShortCli(cli, ['--version'], 'codex', 4000);
      version = ver.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('WARNING:'))
        .pop();
    } catch {
      // non-fatal
    }

    const client = new CodexAppServerClient(cli, [], () => {}, () => {});
    try {
      await client.request('initialize', {
        clientInfo: { name: 'vectrail', title: 'Vectrail', version: getVectrailVersion() },
        capabilities: { experimentalApi: true },
      });
      client.notify('initialized');

      const [accountRes, configRes, modelRes] = await Promise.all([
        client.request('account/read', { refreshToken: false }),
        client.request('config/read', { excludeOrigins: true }),
        client.request('model/list', { includeHidden: false }),
      ]);

      const account = accountRes.account as { type?: string; email?: string; planType?: string } | null | undefined;
      const requiresAuth = Boolean(accountRes.requiresOpenaiAuth);
      const loggedIn = Boolean(account) || !requiresAuth;
      const authSummary = account
        ? [account.type === 'chatgpt' ? 'ChatGPT' : account.type, account.planType].filter(Boolean).join(' · ')
        : loggedIn
        ? 'Local provider configured'
        : 'Not signed in';

      const cfg = (configRes.config ?? {}) as { model?: string | null; model_reasoning_effort?: string | null };
      const currentModel = cfg.model ?? undefined;
      const currentEffort = cfg.model_reasoning_effort ?? undefined;

      const rawModels = Array.isArray(modelRes.data)
        ? (modelRes.data as Array<{
            id?: string;
            model?: string;
            displayName?: string;
            description?: string;
            isDefault?: boolean;
            supportedReasoningEfforts?: Array<{ reasoningEffort?: string }>;
            defaultReasoningEffort?: string;
          }>)
        : [];

      const models: AgentModelOption[] = rawModels
        .filter((m) => m.model || m.id)
        .map((m) => ({
          id: String(m.model || m.id),
          displayName: String(m.displayName || m.model || m.id),
          description: m.description || undefined,
          isDefault: Boolean(m.isDefault || (currentModel && (m.model === currentModel || m.id === currentModel))),
          supportedEfforts: Array.isArray(m.supportedReasoningEfforts)
            ? m.supportedReasoningEfforts.map((e) => String(e.reasoningEffort || '')).filter(Boolean)
            : undefined,
          defaultEffort: m.defaultReasoningEffort || undefined,
          source: 'discovered' as const,
        }));

      const resolvedDefault = currentModel || models.find((m) => m.isDefault)?.id || models[0]?.id;
      if (!loggedIn) {
        return {
          provider: 'codex',
          installed: true,
          binaryPath: cli,
          version,
          loggedIn: false,
          authSummary,
          currentModel: resolvedDefault,
          currentEffort,
          models,
          discoveryStatus: 'error',
          discoveryError: 'Codex CLI is not signed in. Run `codex login` first.',
          checkedAt,
        };
      }
      return {
        provider: 'codex',
        installed: true,
        binaryPath: cli,
        version,
        loggedIn: true,
        authSummary,
        currentModel: resolvedDefault,
        currentEffort,
        models,
        discoveryStatus: 'ready',
        checkedAt,
      };
    } catch (err) {
      return {
        provider: 'codex',
        installed: true,
        binaryPath: cli,
        version,
        loggedIn: false,
        models: [],
        discoveryStatus: 'error',
        discoveryError: err instanceof Error ? err.message : String(err),
        checkedAt,
      };
    } finally {
      client.close();
    }
  }

  async runTurn(req: AdapterTurnRequest): Promise<AdapterTurnResult> {
    if (!hasScopedMcpCapability(req)) return { ok: false, summary: SCOPED_MCP_UNAVAILABLE, error: SCOPED_MCP_UNAVAILABLE };
    const cli = resolveRuntimeBinary('codex');
    if (!cli) {
      return { ok: false, summary: 'Codex CLI was not found on PATH.', error: 'Codex CLI was not found on PATH.' };
    }

    let threadId = req.externalSessionId;
    let activeTurnId: string | undefined;
    let resolvedModel = req.model;
    let assistantText = '';
    let lastErrorDetail = '';
    let turnResolved = false;

    return new Promise<AdapterTurnResult>((resolve) => {
      const finish = (res: AdapterTurnResult) => {
        if (turnResolved) return;
        turnResolved = true;
        clearAbort();
        client.close();
        resolve(res);
      };

      const client = new CodexAppServerClient(
        cli,
        buildCodexMcpConfigArgs(req.mcpPort, req.mcpDraftCapabilityFile),
        (method, params) => {
          if (method === 'item/agentMessage/delta') {
            const delta = typeof params.delta === 'string' ? params.delta : '';
            if (delta) {
              assistantText += delta;
              req.callbacks.onAssistantDelta(delta);
            }
            return;
          }
          if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
            const delta = typeof params.delta === 'string' ? params.delta : '';
            if (delta) req.callbacks.onReasoningDelta?.(delta);
            return;
          }
          if (method === 'item/started') {
            const item = (params.item ?? {}) as Record<string, unknown>;
            const itemType = String(item.type ?? '');
            const id = String(item.id ?? `item-${Date.now()}`);
            if (itemType === 'mcpToolCall') {
              const toolName = String(item.tool ?? 'mcp_tool');
              req.callbacks.onStage?.('editing', `Running ${toolName}`);
              req.callbacks.onToolEvent?.({
                id,
                toolName,
                argsSummary: item.arguments ? JSON.stringify(item.arguments).slice(0, 120) : undefined,
                status: 'running',
              });
            } else if (itemType === 'commandExecution') {
              req.callbacks.onToolEvent?.({
                id,
                toolName: 'shell',
                argsSummary: typeof item.command === 'string' ? item.command : undefined,
                status: 'running',
              });
            }
            return;
          }
          if (method === 'item/completed') {
            const item = (params.item ?? {}) as Record<string, unknown>;
            const itemType = String(item.type ?? '');
            const id = String(item.id ?? `item-${Date.now()}`);
            if (itemType === 'agentMessage' && typeof item.text === 'string' && !assistantText) {
              assistantText = item.text;
              req.callbacks.onAssistantDelta(item.text);
            } else if (itemType === 'mcpToolCall') {
              const errObj = item.error as { message?: string } | null | undefined;
              const isError = Boolean(errObj || item.status === 'failed');
              req.callbacks.onToolEvent?.({
                id,
                toolName: String(item.tool ?? 'mcp_tool'),
                status: isError ? 'error' : 'done',
                durationMs: typeof item.durationMs === 'number' ? item.durationMs : undefined,
                resultSummary: errObj?.message || undefined,
              });
            } else if (itemType === 'commandExecution') {
              const exitCode = typeof item.exitCode === 'number' ? item.exitCode : 0;
              req.callbacks.onToolEvent?.({
                id,
                toolName: 'shell',
                status: exitCode === 0 ? 'done' : 'error',
                durationMs: typeof item.durationMs === 'number' ? item.durationMs : undefined,
                resultSummary: typeof item.aggregatedOutput === 'string' ? item.aggregatedOutput.slice(0, 140) : undefined,
              });
            }
            return;
          }
          if (method === 'error') {
            const errObj = (params.error ?? {}) as { message?: string; additionalDetails?: string | null };
            const detail = String(errObj.additionalDetails || errObj.message || 'Codex error');
            lastErrorDetail = detail;
            if (params.willRetry === false) {
              finish({
                ok: false,
                externalSessionId: threadId,
                resolvedModel,
                summary: detail,
                error: detail,
              });
            } else {
              req.callbacks.onStage?.('thinking', detail.slice(0, 140));
            }
            return;
          }
          if (method === 'turn/completed') {
            const turn = (params.turn ?? {}) as { status?: string; error?: { message?: string; additionalDetails?: string | null } | null };
            if (turn.status === 'interrupted' || req.signal.aborted) {
              finish({
                ok: false,
                cancelled: true,
                externalSessionId: threadId,
                resolvedModel,
                summary: 'Cancelled.',
              });
            } else if (turn.status === 'failed') {
              const msg = turn.error?.additionalDetails || turn.error?.message || lastErrorDetail || 'Codex turn failed.';
              finish({
                ok: false,
                externalSessionId: threadId,
                resolvedModel,
                summary: msg,
                error: msg,
              });
            } else {
              finish({
                ok: true,
                externalSessionId: threadId,
                resolvedModel,
                summary: assistantText.trim() || 'Codex edit complete.',
              });
            }
          }
        },
        (rpcId, method, params) => {
          void (async () => {
            try {
              if (method === 'item/commandExecution/requestApproval') {
                const decision = await req.callbacks.requestApproval({
                  requestId: String(rpcId),
                  kind: 'command',
                  title: 'Approve Codex command execution',
                  command: typeof params.command === 'string' ? params.command : undefined,
                  detail: typeof params.reason === 'string' ? params.reason : undefined,
                  status: 'pending',
                });
                const mapped =
                  decision === 'approved_session' ? 'acceptForSession' : decision === 'approved' ? 'accept' : 'decline';
                client.respond(rpcId, { decision: mapped });
              } else if (method === 'item/fileChange/requestApproval') {
                const decision = await req.callbacks.requestApproval({
                  requestId: String(rpcId),
                  kind: 'file_change',
                  title: 'Approve Codex file change',
                  detail: typeof params.reason === 'string' ? params.reason : typeof params.grantRoot === 'string' ? params.grantRoot : undefined,
                  status: 'pending',
                });
                const mapped =
                  decision === 'approved_session' ? 'acceptForSession' : decision === 'approved' ? 'accept' : 'decline';
                client.respond(rpcId, { decision: mapped });
              } else if (method === 'item/tool/requestUserInput') {
                await req.callbacks.requestApproval({
                  requestId: String(rpcId),
                  kind: 'user_input',
                  title: 'Codex requested confirmation',
                  detail: JSON.stringify(params.questions ?? []).slice(0, 200),
                  status: 'pending',
                });
                client.respond(rpcId, { answers: {} });
              } else {
                client.respond(rpcId, { decision: 'decline' });
              }
            } catch {
              client.respond(rpcId, { decision: 'decline' });
            }
          })();
        }
      );

      const onAbort = () => {
        if (threadId && activeTurnId) {
          void client.request('turn/interrupt', { threadId, turnId: activeTurnId }, 2000).catch(() => {});
        }
        setTimeout(() => {
          finish({
            ok: false,
            cancelled: true,
            externalSessionId: threadId,
            resolvedModel,
            summary: 'Stopped.',
          });
        }, 250);
      };

      const clearAbort = () => req.signal.removeEventListener('abort', onAbort);
      if (req.signal.aborted) {
        onAbort();
        return;
      }
      req.signal.addEventListener('abort', onAbort, { once: true });

      void (async () => {
        try {
          req.callbacks.onStage?.('thinking', 'Connecting to Codex session');
          await client.request('initialize', {
            clientInfo: { name: 'vectrail', title: 'Vectrail', version: getVectrailVersion() },
            capabilities: { experimentalApi: true },
          });
          client.notify('initialized');

          if (threadId) {
            const resumed = await client.request('thread/resume', {
              threadId,
              ...(req.model ? { model: req.model } : {}),
              cwd: os.tmpdir(),
              approvalPolicy: 'on-request',
              sandbox: 'workspace-write',
              excludeTurns: true,
            });
            const th = (resumed.thread ?? {}) as { id?: string };
            threadId = th.id || threadId;
            if (typeof resumed.model === 'string') resolvedModel = resumed.model;
          } else {
            const started = await client.request('thread/start', {
              ...(req.model ? { model: req.model } : {}),
              cwd: os.tmpdir(),
              approvalPolicy: 'on-request',
              sandbox: 'workspace-write',
            });
            const th = (started.thread ?? {}) as { id?: string };
            if (!th.id) throw new Error('Codex did not return a thread id.');
            threadId = th.id;
            if (typeof started.model === 'string') resolvedModel = started.model;
          }

          req.callbacks.onExternalSessionId(threadId);
          if (resolvedModel) req.callbacks.onResolvedModel?.(resolvedModel);

          req.callbacks.onStage?.('thinking', 'Codex is thinking');
          const turnRes = await client.request(
            'turn/start',
            {
              threadId,
              input: [{ type: 'text', text: req.prompt, text_elements: [] }],
              ...(req.model ? { model: req.model } : {}),
              ...(req.effort ? { effort: req.effort } : {}),
            },
            120_000
          );
          const turn = (turnRes.turn ?? {}) as { id?: string };
          activeTurnId = turn.id;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          finish({
            ok: false,
            externalSessionId: threadId,
            resolvedModel,
            summary: msg,
            error: msg,
          });
        }
      })();
    });
  }
}

export class ClaudeCliAdapter implements CliRuntimeAdapter {
  readonly id = 'claude' as const;

  async discoverStatus(): Promise<AgentProviderStatus> {
    const checkedAt = Date.now();
    const cli = resolveRuntimeBinary('claude');
    if (!cli) {
      return {
        provider: 'claude',
        installed: false,
        loggedIn: false,
        models: [],
        discoveryStatus: 'error',
        discoveryError: 'Claude Code CLI was not found on PATH.',
        checkedAt,
      };
    }

    let version: string | undefined;
    try {
      const ver = await runShortCli(cli, ['--version'], 'claude', 4000);
      version = ver.stdout.trim().split(/\r?\n/)[0];
    } catch {
      // non-fatal
    }

    try {
      const authRes = await runShortCli(cli, ['auth', 'status', '--json'], 'claude', 6000);
      const parsed = JSON.parse(authRes.stdout || '{}') as {
        loggedIn?: boolean;
        authMethod?: string;
        apiProvider?: string;
      };
      const loggedIn = Boolean(parsed.loggedIn);
      const authSummary = loggedIn
        ? [parsed.authMethod || 'authenticated', parsed.apiProvider].filter(Boolean).join(' · ')
        : 'Not signed in';

      if (!loggedIn) {
        return {
          provider: 'claude',
          installed: true,
          binaryPath: cli,
          version,
          loggedIn: false,
          authSummary,
          models: [],
          discoveryStatus: 'error',
          discoveryError: 'Claude Code CLI is not signed in. Run `claude auth login` first.',
          checkedAt,
        };
      }

      const models: AgentModelOption[] = [
        {
          id: '',
          displayName: 'CLI Default (Active Profile)',
          description: 'Uses your active Claude Code default model',
          isDefault: true,
          supportedEfforts: ['low', 'medium', 'high', 'max'],
          source: 'cli-config',
        },
        {
          id: 'sonnet',
          displayName: 'Claude Sonnet (alias)',
          supportedEfforts: ['low', 'medium', 'high', 'max'],
          source: 'cli-config',
        },
        {
          id: 'opus',
          displayName: 'Claude Opus (alias)',
          supportedEfforts: ['low', 'medium', 'high', 'max'],
          source: 'cli-config',
        },
        {
          id: 'haiku',
          displayName: 'Claude Haiku (alias)',
          supportedEfforts: ['low', 'medium', 'high'],
          source: 'cli-config',
        },
      ];

      return {
        provider: 'claude',
        installed: true,
        binaryPath: cli,
        version,
        loggedIn: true,
        authSummary,
        models,
        discoveryStatus: 'ready',
        checkedAt,
      };
    } catch (err) {
      return {
        provider: 'claude',
        installed: true,
        binaryPath: cli,
        version,
        loggedIn: false,
        models: [],
        discoveryStatus: 'error',
        discoveryError: err instanceof Error ? err.message : String(err),
        checkedAt,
      };
    }
  }

  async runTurn(req: AdapterTurnRequest): Promise<AdapterTurnResult> {
    if (!hasScopedMcpCapability(req)) return { ok: false, summary: SCOPED_MCP_UNAVAILABLE, error: SCOPED_MCP_UNAVAILABLE };
    const cli = resolveRuntimeBinary('claude');
    if (!cli) {
      return { ok: false, summary: 'Claude Code CLI was not found on PATH.', error: 'Claude Code CLI was not found on PATH.' };
    }

    const stdio = getMcpStdioTarget();
    const mcpConfigJson = JSON.stringify({
      mcpServers: {
        vectrail: {
          command: stdio.stdioCommand,
          args: stdio.stdioArgs,
          env: {
            ...(stdio.stdioEnv ?? {}),
            ...(req.mcpPort && req.mcpPort > 0 ? { VECTRAIL_MCP_PORT: String(req.mcpPort) } : {}),
            ...(process.env.VECTRAIL_CACHE_DIR ? { VECTRAIL_CACHE_DIR: process.env.VECTRAIL_CACHE_DIR } : {}),
            VECTRAIL_MCP_CLIENT: 'Claude',
            VECTRAIL_MCP_DRAFT_CAPABILITY_FILE: req.mcpDraftCapabilityFile,
          },
        },
      },
    });

    const sessionId = req.externalSessionId || crypto.randomUUID();
    const args: string[] = [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--mcp-config',
      mcpConfigJson,
      '--strict-mcp-config',
      '--allowedTools',
      'mcp__vectrail__*',
      ...(req.externalSessionId ? ['--resume', req.externalSessionId] : ['--session-id', sessionId]),
      ...(req.model ? ['--model', req.model] : []),
      ...(req.effort ? ['--effort', req.effort] : []),
    ];

    req.callbacks.onStage?.('thinking', 'Claude is thinking');

    return new Promise<AdapterTurnResult>((resolve) => {
      const resolved = resolveWinCliCommand(cli, args, 'claude');
      const proc: ChildProcess = spawn(resolved.bin, resolved.args, {
        cwd: os.tmpdir(),
        windowsHide: true,
        shell: resolved.shell,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      let rawOut = '';
      let rawErr = '';
      let lineBuf = '';
      let resolvedSessionId = req.externalSessionId || sessionId;
      let resolvedModel = req.model;
      let streamedText = '';
      let finalResultText = '';
      let resultError = false;
      let settled = false;

      const finish = (res: AdapterTurnResult) => {
        if (settled) return;
        settled = true;
        req.signal.removeEventListener('abort', onAbort);
        resolve(res);
      };

      const onAbort = () => {
        try {
          proc.kill();
        } catch {
          // ignore
        }
        finish({
          ok: false,
          cancelled: true,
          externalSessionId: resolvedSessionId,
          resolvedModel,
          summary: 'Stopped.',
        });
      };

      if (req.signal.aborted) {
        onAbort();
        return;
      }
      req.signal.addEventListener('abort', onAbort, { once: true });

      const handleLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let ev: Record<string, unknown>;
        try {
          ev = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          return;
        }
        const type = String(ev.type ?? '');
        if (typeof ev.session_id === 'string' && ev.session_id) {
          resolvedSessionId = ev.session_id;
          req.callbacks.onExternalSessionId(resolvedSessionId);
        }
        if (type === 'system' && ev.subtype === 'init') {
          if (typeof ev.model === 'string' && ev.model) {
            resolvedModel = ev.model;
            req.callbacks.onResolvedModel?.(ev.model);
          }
          return;
        }
        if (type === 'stream_event') {
          const inner = (ev.event ?? {}) as Record<string, unknown>;
          if (inner.type === 'content_block_delta') {
            const delta = (inner.delta ?? {}) as Record<string, unknown>;
            if (delta.type === 'text_delta' && typeof delta.text === 'string') {
              streamedText += delta.text;
              req.callbacks.onAssistantDelta(delta.text);
            } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
              req.callbacks.onReasoningDelta?.(delta.thinking);
            }
          }
          return;
        }
        if (type === 'assistant') {
          const msg = (ev.message ?? {}) as { content?: Array<{ type?: string; text?: string }> };
          if (Array.isArray(msg.content) && !streamedText) {
            const txt = msg.content.filter((c) => c.type === 'text' && c.text).map((c) => c.text!).join('');
            if (txt) {
              streamedText = txt;
              req.callbacks.onAssistantDelta(txt);
            }
          }
          return;
        }
        if (type === 'result') {
          resultError = Boolean(ev.is_error);
          if (typeof ev.result === 'string') finalResultText = ev.result;
        }
      };

      proc.stdout?.on('data', (chunk: Buffer) => {
        const s = chunk.toString('utf8');
        rawOut += s;
        lineBuf += s;
        const lines = lineBuf.split(/\r?\n/);
        lineBuf = lines.pop() ?? '';
        for (const l of lines) handleLine(l);
      });
      proc.stderr?.on('data', (chunk: Buffer) => {
        rawErr += chunk.toString('utf8');
      });
      proc.on('error', (err) => {
        finish({
          ok: false,
          externalSessionId: resolvedSessionId,
          resolvedModel,
          summary: err.message,
          error: err.message,
        });
      });
      proc.on('close', (code) => {
        if (lineBuf.trim()) handleLine(lineBuf);
        if (req.signal.aborted) {
          finish({
            ok: false,
            cancelled: true,
            externalSessionId: resolvedSessionId,
            resolvedModel,
            summary: 'Stopped.',
          });
          return;
        }
        if (code === 0 && !resultError) {
          const summary = (finalResultText || streamedText).trim() || 'Claude edit complete.';
          if (!streamedText && summary) req.callbacks.onAssistantDelta(summary);
          finish({
            ok: true,
            externalSessionId: resolvedSessionId,
            resolvedModel,
            summary,
          });
        } else {
          const errMsg = finalResultText.trim() || extractCliError(rawErr, rawOut, 'Claude', code);
          finish({
            ok: false,
            externalSessionId: resolvedSessionId,
            resolvedModel,
            summary: errMsg,
            error: errMsg,
          });
        }
      });

      proc.stdin?.write(req.prompt);
      proc.stdin?.end();
    });
  }
}
