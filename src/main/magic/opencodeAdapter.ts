import { ChildProcess, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentProviderStatus } from '../../shared/agentTypes';
import { getRuntimeDescriptor } from '../../shared/agentRuntimes';
import {
  extractCliError,
  getMcpStdioTarget,
  resolveWinCliCommand,
} from './agentConnect';
import { resolveRuntimeBinary } from './agentResolver';
import { probeRuntime } from './agentRegistry';
import type { AdapterTurnRequest, AdapterTurnResult, CliRuntimeAdapter } from './cliAdapters';
import { hasScopedMcpCapability, SCOPED_MCP_UNAVAILABLE } from './scopedMcp';

export interface OpencodeAdapterOptions {
  /**
   * `production` (default) reuses the user's own authorised OpenCode
   * configuration and providers, and only isolates the *project* directory.
   * `isolated` keeps a private XDG profile so automated tests never touch the
   * user's real OpenCode state.
   */
  mode?: 'production' | 'isolated';
  /** Base directory for isolated project folders. */
  projectRoot?: string;
  /** Pre-known model ids, used to block a turn on a model that does not exist. */
  knownModels?: string[];
}

/**
 * Real multi-turn adapter for OpenCode (`opencode run --format json`).
 * It wires the Vectrail MCP stdio bridge into an isolated per-turn project config
 * (never touches the user's global OpenCode config), runs a headless turn with the
 * chosen model, parses the NDJSON event stream for text/tool/session info, and
 * resumes the same OpenCode session on later turns via `--session`.
 */
export class OpencodeCliAdapter implements CliRuntimeAdapter {
  readonly id = 'opencode' as const;
  private readonly options: OpencodeAdapterOptions;
  private knownModels: string[];

  constructor(options: OpencodeAdapterOptions = {}) {
    this.options = options;
    this.knownModels = options.knownModels ?? [];
  }

  async discoverStatus(): Promise<AgentProviderStatus> {
    const status = await probeRuntime(getRuntimeDescriptor('opencode')!);
    this.knownModels = status.models.map((m) => m.id);
    return status;
  }

  async runTurn(req: AdapterTurnRequest): Promise<AdapterTurnResult> {
    const cli = resolveRuntimeBinary('opencode');
    if (!cli) {
      return { ok: false, summary: 'OpenCode CLI was not found on PATH.', error: 'OpenCode CLI was not found on PATH.' };
    }

    // Block up-front on a model that this runtime cannot actually serve:
    // silently running a turn that will fail later is worse than an honest stop.
    const wanted = req.model?.trim();
    if (wanted && this.knownModels.length > 0 && !this.knownModels.includes(wanted)) {
      const available = this.knownModels.slice(0, 8).join(', ');
      return {
        ok: false,
        summary: `OpenCode does not offer the model "${wanted}".`,
        error: `OpenCode does not offer the model "${wanted}". Available models from this runtime: ${available}.`,
      };
    }

    if (!hasScopedMcpCapability(req)) return { ok: false, summary: SCOPED_MCP_UNAVAILABLE, error: SCOPED_MCP_UNAVAILABLE };

    // The project directory is isolated per invocation. A lingering previous
    // process must never reload a later turn's capability configuration. In `production` mode everything else (providers,
    // credentials, session history) stays in the user's own OpenCode
    // configuration - Vectrail neither reads nor copies it.
    const sessionKey = (req.externalSessionId || crypto.randomUUID()).replace(/[^a-zA-Z0-9._-]/g, '_');
    const projectRoot =
      this.options.projectRoot ?? path.join(os.tmpdir(), 'vectrail-opencode-projects');
    const workDir = path.join(projectRoot, sessionKey + '-run-' + crypto.randomUUID());
    const profileDir = path.join(projectRoot, '.profile');
    try {
      fs.mkdirSync(workDir, { recursive: true });
    } catch (err) {
      return {
        ok: false,
        summary: 'Could not create the isolated OpenCode project directory.',
        error: `Could not create the isolated OpenCode project directory: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    const isolated = this.options.mode === 'isolated';
    const xdgDir = (name: string) => path.join(profileDir, name);
    if (isolated) {
      for (const d of ['data', 'state', 'cache', 'config']) fs.mkdirSync(xdgDir(d), { recursive: true });
    }

    const stdio = getMcpStdioTarget();
    const mcpConfig = {
      $schema: 'https://opencode.ai/config.json',
      mcp: {
        vectrail: {
          type: 'local',
          command: [stdio.stdioCommand, ...stdio.stdioArgs],
          enabled: true,
          environment: {
            ...(stdio.stdioEnv ?? {}),
            ...(req.mcpPort && req.mcpPort > 0 ? { VECTRAIL_MCP_PORT: String(req.mcpPort) } : {}),
            ...(process.env.VECTRAIL_CACHE_DIR ? { VECTRAIL_CACHE_DIR: process.env.VECTRAIL_CACHE_DIR } : {}),
            VECTRAIL_MCP_CLIENT: 'OpenCode',
            VECTRAIL_MCP_DRAFT_CAPABILITY_FILE: req.mcpDraftCapabilityFile,
          },
        },
      },
    };
    // The MCP bridge config is passed per invocation (OPENCODE_CONFIG_CONTENT)
    // and additionally written next to the isolated project as a fallback for
    // OpenCode builds that do not read the env var. If neither can be
    // provided the turn is blocked - a run without the Vectrail tools would
    // silently fail to edit anything.
    const configJson = JSON.stringify(mcpConfig, null, 2);
    let configAttached = false;
    try {
      fs.writeFileSync(path.join(workDir, 'opencode.json'), configJson, 'utf8');
      configAttached = true;
    } catch {
      // The env var below still carries the config for this invocation.
    }
    if (!configAttached && !process.env.OPENCODE_CONFIG_CONTENT) {
      return {
        ok: false,
        summary: 'Could not attach the Vectrail MCP configuration to OpenCode.',
        error:
          'Could not attach the Vectrail MCP configuration to OpenCode, so this turn would run without the editing tools. Aborted instead of running a broken turn.',
      };
    }

    const args: string[] = ['run', '--format', 'json', '--dir', workDir];
    // `--auto` bypasses the runtime's own permission prompts, so it is only
    // used when the caller explicitly opted in (never by default).
    if (req.autoApprove) args.push('--auto');
    if (req.model?.trim()) args.push('-m', req.model.trim());
    if (req.externalSessionId) args.push('--session', req.externalSessionId);
    if (req.effort?.trim()) args.push('--variant', req.effort.trim());
    args.push(req.prompt);

    req.callbacks.onStage?.('thinking', 'OpenCode is planning');

    return new Promise<AdapterTurnResult>((resolve) => {
      const resolved = resolveWinCliCommand(cli, args, 'claude');
      const proc: ChildProcess = spawn(resolved.bin, resolved.args, {
        cwd: workDir,
        windowsHide: true,
        shell: resolved.shell,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          // Per-invocation config (OpenCode reads this instead of a file).
          OPENCODE_CONFIG_CONTENT: configJson,
          ...(isolated
            ? {
                XDG_DATA_HOME: xdgDir('data'),
                XDG_STATE_HOME: xdgDir('state'),
                XDG_CACHE_HOME: xdgDir('cache'),
                XDG_CONFIG_HOME: xdgDir('config'),
              }
            : {}),
        } as NodeJS.ProcessEnv,
      });

      let rawOut = '';
      let rawErr = '';
      let lineBuf = '';
      let resolvedSessionId = req.externalSessionId;
      let resolvedModel = req.model;
      const textByPart = new Map<string, string>();
      const textOrder: string[] = [];
      let lastError = '';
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
        finish({ ok: false, cancelled: true, externalSessionId: resolvedSessionId, resolvedModel, summary: 'Stopped.' });
      };

      if (req.signal.aborted) {
        onAbort();
        return;
      }
      req.signal.addEventListener('abort', onAbort, { once: true });

      const handleObj = (obj: Record<string, unknown>) => {
        if (typeof obj.sessionID === 'string' && obj.sessionID) {
          resolvedSessionId = obj.sessionID;
          req.callbacks.onExternalSessionId(obj.sessionID);
        }
        const part = (obj.part ?? {}) as Record<string, unknown>;
        if (obj.type === 'text' && typeof part.text === 'string') {
          const id = String(part.id ?? `t${textOrder.length}`);
          if (!textByPart.has(id)) textOrder.push(id);
          const prev = textByPart.get(id) ?? '';
          const nextText = part.text;
          textByPart.set(id, nextText);
          const delta = nextText.startsWith(prev) ? nextText.slice(prev.length) : nextText;
          if (delta) req.callbacks.onAssistantDelta(delta);
          return;
        }
        if (
          obj.type === 'tool' ||
          obj.type === 'tool_use' ||
          obj.type === 'tool_call' ||
          part.type === 'tool'
        ) {
          const state = (part.state ?? {}) as Record<string, unknown>;
          const toolName = String(part.tool || part.name || obj.tool || 'tool');
          const status =
            state.status === 'error' ? 'error' : state.status === 'completed' || state.status === 'done' ? 'done' : 'running';
          req.callbacks.onStage?.('editing', `Running ${toolName}`);
          req.callbacks.onToolEvent?.({
            id: String(part.callID || part.id || toolName),
            toolName,
            argsSummary: state.input ? JSON.stringify(state.input).slice(0, 140) : undefined,
            status,
            resultSummary: state.status === 'error' ? String(state.error ?? '').slice(0, 140) : undefined,
          });
          return;
        }
        if (obj.type === 'error') {
          const errObj = (obj.error ?? {}) as Record<string, unknown>;
          const data = (errObj.data ?? {}) as Record<string, unknown>;
          lastError = String(data.message || errObj.message || errObj.name || 'OpenCode error');
        }
      };

      proc.stdout?.on('data', (chunk: Buffer) => {
        const s = chunk.toString('utf8');
        rawOut += s;
        lineBuf += s;
        const lines = lineBuf.split(/\r?\n/);
        lineBuf = lines.pop() ?? '';
        for (const l of lines) {
          const t = l.trim();
          if (!t) continue;
          try {
            handleObj(JSON.parse(t) as Record<string, unknown>);
          } catch {
            // ignore non-JSON log lines
          }
        }
      });
      proc.stderr?.on('data', (chunk: Buffer) => {
        rawErr += chunk.toString('utf8');
      });
      proc.on('error', (err) =>
        finish({ ok: false, externalSessionId: resolvedSessionId, resolvedModel, summary: err.message, error: err.message })
      );
      proc.on('close', (code) => {
        if (lineBuf.trim()) {
          try {
            handleObj(JSON.parse(lineBuf.trim()) as Record<string, unknown>);
          } catch {
            // ignore
          }
        }
        if (req.signal.aborted) {
          finish({ ok: false, cancelled: true, externalSessionId: resolvedSessionId, resolvedModel, summary: 'Stopped.' });
          return;
        }
        const summary = textOrder.map((id) => textByPart.get(id) ?? '').join('').trim();
        if (code === 0 && !lastError) {
          finish({ ok: true, externalSessionId: resolvedSessionId, resolvedModel, summary: summary || 'OpenCode edit complete.' });
        } else {
          const errMsg = lastError || extractCliError(rawErr, rawOut, 'OpenCode', code);
          finish({
            ok: false,
            externalSessionId: resolvedSessionId,
            resolvedModel,
            summary: errMsg || summary || 'OpenCode turn failed.',
            error: errMsg || summary || 'OpenCode turn failed.',
          });
        }
      });
    });
  }
}
