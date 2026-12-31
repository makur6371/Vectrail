import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import type { AgentProviderStatus } from '../../shared/agentTypes';
import { getRuntimeDescriptor } from '../../shared/agentRuntimes';
import { getMcpStdioTarget, resolveWinCliCommand } from './agentConnect';
import { resolveRuntimeBinary } from './agentResolver';
import { probeRuntime } from './agentRegistry';
import type { AdapterTurnRequest, AdapterTurnResult, CliRuntimeAdapter } from './cliAdapters';
import { hasScopedMcpCapability, SCOPED_MCP_UNAVAILABLE } from './scopedMcp';

export interface PiAdapterOptions {
  mode?: 'production' | 'isolated';
  projectRoot?: string;
}

interface PiEvent {
  type?: string;
  id?: string;
  message?: {
    role?: string;
    stopReason?: string;
    errorMessage?: string;
    provider?: string;
    model?: string;
    content?: Array<{ type?: string; text?: string; name?: string }>;
  };
  messages?: Array<{ role?: string; content?: Array<{ type?: string; text?: string; name?: string }> }>;
  aborted?: boolean;
}

// Real multi-turn adapter for Pi (`pi --mode json -p`).
//
// The Vectrail MCP bridge is registered as a PROJECT-LOCAL MCP server in
// `<workdir>/.pi/mcp.json`; the global `~/.pi/agent` settings, model catalog
// and provider configuration are reused as they are and never modified.
export class PiCliAdapter implements CliRuntimeAdapter {
  readonly id = 'pi' as const;
  private readonly options: PiAdapterOptions;
  private knownModels: string[] = [];

  constructor(options: PiAdapterOptions = {}) {
    this.options = options;
  }

  async discoverStatus(): Promise<AgentProviderStatus> {
    const status = await probeRuntime(getRuntimeDescriptor('pi')!);
    this.knownModels = status.models.map((m) => m.id);
    return status;
  }

  async runTurn(req: AdapterTurnRequest): Promise<AdapterTurnResult> {
    const cli = resolveRuntimeBinary('pi');
    if (!cli) {
      return {
        ok: false,
        summary: 'Pi CLI was not found.',
        error: 'Pi CLI was not found. Install Pi or point Vectrail at the Pi executable.',
      };
    }

    const wanted = req.model?.trim();
    if (wanted && this.knownModels.length > 0 && !this.knownModels.includes(wanted)) {
      return {
        ok: false,
        summary: `Pi does not offer the model "${wanted}".`,
        error: `Pi does not offer the model "${wanted}". Pick one of the models Pi reports.`,
      };
    }

    if (!hasScopedMcpCapability(req)) return { ok: false, summary: SCOPED_MCP_UNAVAILABLE, error: SCOPED_MCP_UNAVAILABLE };

    // Private config directories are per invocation, so a stale Pi process
    // cannot read the next turn's capability. Session files are stored apart.
    const rawKey = req.externalSessionId || `s-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const sessionKey = rawKey.replace(/[^a-zA-Z0-9._-]/g, '_');
    const projectRoot = this.options.projectRoot ?? path.join(os.tmpdir(), 'vectrail-pi-projects');
    const workDir = path.join(projectRoot, sessionKey + '-run-' + crypto.randomUUID());
    const sessionDir = path.join(projectRoot, 'sessions');
    try {
      fs.mkdirSync(path.join(workDir, '.pi'), { recursive: true });
      fs.mkdirSync(sessionDir, { recursive: true });
    } catch (err) {
      return {
        ok: false,
        summary: 'Could not create the isolated Pi project directory.',
        error: `Could not create the isolated Pi project directory: ${
          err instanceof Error ? err.message : String(err)
        }`,
      };
    }

    const stdio = getMcpStdioTarget();
    const mcpConfig = {
      mcpServers: {
        vectrail: {
          command: stdio.stdioCommand,
          args: stdio.stdioArgs,
          env: {
            ...(stdio.stdioEnv ?? {}),
            ...(req.mcpPort && req.mcpPort > 0 ? { VECTRAIL_MCP_PORT: String(req.mcpPort) } : {}),
            ...(process.env.VECTRAIL_CACHE_DIR ? { VECTRAIL_CACHE_DIR: process.env.VECTRAIL_CACHE_DIR } : {}),
            VECTRAIL_MCP_CLIENT: 'Pi',
            VECTRAIL_MCP_DRAFT_CAPABILITY_FILE: req.mcpDraftCapabilityFile,
          },
          cwd: workDir,
        },
      },
    };
    try {
      fs.writeFileSync(path.join(workDir, '.pi', 'mcp.json'), JSON.stringify(mcpConfig, null, 2), 'utf8');
    } catch (err) {
      return {
        ok: false,
        summary: 'Could not register the Vectrail MCP tools with Pi.',
        error: `Could not register the Vectrail MCP tools with Pi, so this turn would run without the editing tools: ${
          err instanceof Error ? err.message : String(err)
        }`,
      };
    }

    const args: string[] = ['--mode', 'json', '-p', '--approve', '--session-dir', sessionDir];
    if (wanted) {
      const slash = wanted.indexOf('/');
      if (slash > 0) {
        args.push('--provider', wanted.slice(0, slash));
        args.push('--model', wanted.slice(slash + 1));
      } else {
        args.push('--model', wanted);
      }
    }
    if (req.externalSessionId) args.push('--session-id', req.externalSessionId);
    if (req.effort?.trim()) args.push('--thinking', req.effort.trim());
    args.push(req.prompt);

    req.callbacks.onStage?.('thinking', 'Pi is planning');

    return new Promise<AdapterTurnResult>((resolve) => {
      const resolved = resolveWinCliCommand(cli, args, 'claude');
      const proc: ChildProcess = spawn(resolved.bin, resolved.args, {
        cwd: workDir,
        windowsHide: true,
        shell: resolved.shell,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env } as NodeJS.ProcessEnv,
      });

      let stdoutBuf = '';
      let stderr = '';
      let resolvedSessionId = req.externalSessionId;
      let resolvedModel = req.model;
      let assistantText = '';
      let toolCount = 0;
      let lastError = '';
      // Pi emits one `turn_end` per assistant turn. A turn that ends with
      // "toolUse" is INTERMEDIATE - Pi executes the tool and keeps going, so
      // only the FINAL turn decides whether the run failed.
      let finalStopReason = '';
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

      const handle = (line: string) => {
        let ev: PiEvent;
        try {
          ev = JSON.parse(line) as PiEvent;
        } catch {
          return;
        }
        if (ev.type === 'session' && typeof ev.id === 'string' && ev.id) {
          resolvedSessionId = ev.id;
          req.callbacks.onExternalSessionId(ev.id);
        }
        if (ev.message?.model) {
          resolvedModel = `${ev.message.provider ?? ''}/${ev.message.model}`;
        }
        const content = ev.message?.content ?? ev.messages?.flatMap((m) => m.content ?? []) ?? [];
        for (const part of content) {
          if (part?.type === 'text' && typeof part.text === 'string' && part.text) {
            assistantText += part.text;
            req.callbacks.onAssistantDelta(part.text);
          } else if (part?.type && part.type !== 'text') {
            toolCount += 1;
            req.callbacks.onToolEvent?.({
              id: `pi-${toolCount}`,
              toolName: part.name || part.type,
              status: 'running',
            });
          }
        }
        if (ev.type === 'turn_end') {
          finalStopReason = ev.message?.stopReason ?? finalStopReason;
          if (ev.message?.errorMessage) lastError = ev.message.errorMessage;
        }
        if (ev.type === 'agent_settled' && ev.aborted) lastError = lastError || 'Pi aborted the turn.';
      };

      proc.stdout?.setEncoding('utf8');
      proc.stdout?.on('data', (chunk: string) => {
        stdoutBuf += chunk;
        let idx = stdoutBuf.indexOf('\n');
        while (idx >= 0) {
          const line = stdoutBuf.slice(0, idx).trim();
          stdoutBuf = stdoutBuf.slice(idx + 1);
          if (line) handle(line);
          idx = stdoutBuf.indexOf('\n');
        }
      });
      proc.stderr?.setEncoding('utf8');
      proc.stderr?.on('data', (chunk: string) => {
        stderr += chunk;
      });

      proc.on('error', (err) => {
        finish({
          ok: false,
          externalSessionId: resolvedSessionId,
          resolvedModel,
          summary: 'Pi failed to start.',
          error: err.message,
        });
      });
      proc.on('close', (code) => {
        if (stdoutBuf.trim()) handle(stdoutBuf.trim());
        // "toolUse" is an intermediate stop reason, not a failure.
        const failedByReason =
          finalStopReason && finalStopReason !== 'stop' && finalStopReason !== 'toolUse';
        if (lastError || failedByReason) {
          finish({
            ok: false,
            externalSessionId: resolvedSessionId,
            resolvedModel,
            summary: 'Pi reported an error.',
            error: lastError || `Pi stopped with "${finalStopReason}"`,
          });
          return;
        }
        if (code !== 0) {
          finish({
            ok: false,
            externalSessionId: resolvedSessionId,
            resolvedModel,
            summary: `Pi exited with code ${code}.`,
            error: (stderr || '').trim().slice(-600) || `Pi exited with code ${code}.`,
          });
          return;
        }
        finish({
          ok: true,
          externalSessionId: resolvedSessionId,
          resolvedModel,
          summary: assistantText.trim().slice(0, 400) || 'Pi completed the turn.',
        });
      });
    });
  }
}
