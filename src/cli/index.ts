#!/usr/bin/env node
import fs from 'node:fs';
import {hasPendingMcpDataWrites} from '../main/mcp/tools';
import {openProfileWriter} from '../main/storage/profileWriterAdmission';
import type {BackupWriteLease} from '../main/storage/backupWriteLease';
let cliWriter:BackupWriteLease|undefined;
let daemonOwnsWriter=false;
let cliStore:ProjectStore|undefined;
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ProjectStore } from '../main/state';
import {
  DaemonState,
  isPidAlive,
  readDaemonState,
  resolveCliRuntimeDir,
  VectrailReviewDaemon,
} from './daemon';
import { executeCliCommand } from './executor';
import { parseJsonFlag, stripJsonBom } from './jsonFlags';

interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

function parseArgv(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    if (raw === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (raw === '-h' || raw === '--help') {
      flags.help = true;
      continue;
    }
    if (raw.startsWith('--')) {
      const eqIdx = raw.indexOf('=');
      if (eqIdx > 2) {
        const k = raw.slice(2, eqIdx);
        const v = raw.slice(eqIdx + 1);
        flags[k] = v;
        continue;
      }
      const k = raw.slice(2);
      if (k.startsWith('no-')) {
        flags[k.slice(3)] = false;
        continue;
      }
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        flags[k] = next;
        i++;
      } else {
        flags[k] = true;
      }
      continue;
    }
    positionals.push(raw);
  }
  return { positionals, flags };
}

function flagStr(flags: Record<string, string | boolean>, ...names: string[]): string | undefined {
  for (const n of names) {
    const v = flags[n];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return undefined;
}

function flagNum(flags: Record<string, string | boolean>, ...names: string[]): number | undefined {
  for (const n of names) {
    const v = flags[n];
    if (typeof v === 'string') {
      const num = Number(v);
      if (Number.isFinite(num)) return num;
    }
  }
  return undefined;
}

function flagBool(flags: Record<string, string | boolean>, ...names: string[]): boolean | undefined {
  for (const n of names) {
    const v = flags[n];
    if (typeof v === 'boolean') return v;
    if (typeof v === 'string') {
      if (v === 'true' || v === '1') return true;
      if (v === 'false' || v === '0') return false;
    }
  }
  return undefined;
}

function httpJsonRequest(
  port: number,
  method: 'GET' | 'POST',
  reqPath: string,
  adminToken?: string,
  body?: unknown
): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : undefined;
    const headers: Record<string, string | number> = {
      Host: `127.0.0.1:${port}`,
    };
    if (adminToken) headers['X-Vectrail-Admin-Token'] = adminToken;
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.byteLength;
    }
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          try {
            const parsed = JSON.parse(stripJsonBom(raw)) as Record<string, unknown>;
            resolve({ status: res.statusCode ?? 500, json: parsed });
          } catch {
            resolve({ status: res.statusCode ?? 500, json: { ok: false, error: raw || 'Invalid daemon response' } });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function printJson(obj: unknown, exitCode = 0): never {
  // Only the foreground daemon may release its own long-lived admission.
  if(cliWriter&&!daemonOwnsWriter){
    cliStore?.dispose();
    if(!cliStore?.hasPendingStorageWrites()&&!hasPendingMcpDataWrites())try{cliWriter.close();}catch{/* leave interrupted record, fail closed */}
  }
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
  process.exit(exitCode);
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function runForegroundDaemon(
  flags: Record<string, string | boolean>,
  redactTokenInLog = false
): Promise<void> {
  const runtimeDir = resolveCliRuntimeDir(flagStr(flags, 'runtime-dir'));
  daemonOwnsWriter=true;
  const daemon = new VectrailReviewDaemon({ runtimeDir, dataWriter:cliWriter });
  const state = await daemon.start({
    port: flagNum(flags, 'port') ?? 0,
    runtimeDir,
    projectPath: flagStr(flags, 'project'),
    createProjectPath: flagStr(flags, 'create'),
    width: flagNum(flags, 'width'),
    height: flagNum(flags, 'height'),
    fps: flagNum(flags, 'fps'),
  });
  const printedUrl = redactTokenInLog ? `http://127.0.0.1:${state.port}/?token=<redacted>` : state.url;
  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        pid: state.pid,
        port: state.port,
        url: printedUrl,
        reviewUrl: printedUrl,
        projectPath: state.projectPath ?? null,
        runtimeDir: state.runtimeDir,
      },
      null,
      2
    )}\n`
  );
  const shutdown = async () => {
    await daemon.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

async function startDetachedDaemon(flags: Record<string, string | boolean>): Promise<Record<string, unknown>> {
  const runtimeDir = resolveCliRuntimeDir(flagStr(flags, 'runtime-dir'));
  const existing = readDaemonState(runtimeDir);
  if (existing) {
    try {
      const statusRes = await httpJsonRequest(existing.port, 'GET', '/api/cli/status', existing.adminToken);
      if (statusRes.status === 200 && statusRes.json.ok) {
        const requestedProject = flagStr(flags, 'project', 'create');
        if (
          requestedProject &&
          existing.projectPath &&
          path.resolve(requestedProject) !== path.resolve(existing.projectPath)
        ) {
          throw new Error(
            `A Vectrail daemon (pid ${existing.pid}) is already running on "${existing.projectPath}". Run \`vectrail stop\` first or use \`vectrail open\`.`
          );
        }
        return {
          ok: true,
          alreadyRunning: true,
          pid: existing.pid,
          port: existing.port,
          url: existing.url,
          reviewUrl: existing.url,
          projectPath: statusRes.json.projectPath ?? existing.projectPath ?? null,
          revision: statusRes.json.revision ?? 1,
          runtimeDir,
        };
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('already running on')) throw err;
    }
  }

  const logPath = path.join(runtimeDir, 'daemon.log');
  fs.mkdirSync(runtimeDir, { recursive: true });
  const logFd = fs.openSync(logPath, 'w');
  const childArgs = [__filename, 'daemon', '--runtime-dir', runtimeDir];
  const port = flagNum(flags, 'port');
  if (port !== undefined) childArgs.push('--port', String(port));
  const proj = flagStr(flags, 'project');
  if (proj) childArgs.push('--project', path.resolve(proj));
  const create = flagStr(flags, 'create');
  if (create) childArgs.push('--create', path.resolve(create));
  const width = flagNum(flags, 'width');
  if (width !== undefined) childArgs.push('--width', String(width));
  const height = flagNum(flags, 'height');
  if (height !== undefined) childArgs.push('--height', String(height));
  const fps = flagNum(flags, 'fps');
  if (fps !== undefined) childArgs.push('--fps', String(fps));

  const child = spawn(process.execPath, childArgs, {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', logFd, logFd],
    env: { ...process.env },
  });
  child.unref();
  fs.closeSync(logFd);

  let state: DaemonState | undefined;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const candidate = readDaemonState(runtimeDir);
    if (candidate && candidate.pid === child.pid) {
      try {
        const h = await httpJsonRequest(candidate.port, 'GET', '/health');
        if (h.status === 200 && h.json.ok) {
          state = candidate;
          break;
        }
      } catch {
        // keep polling until listening
      }
    }
    if (child.pid && !isPidAlive(child.pid)) {
      const errLog = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').trim() : '';
      throw new Error(errLog || `Daemon exited unexpectedly (pid ${child.pid})`);
    }
    await sleepMs(80);
  }
  if (!state) {
    throw new Error(`Timed out waiting for Vectrail CLI daemon to start. See ${logPath}`);
  }
  return {
    ok: true,
    pid: state.pid,
    port: state.port,
    url: state.url,
    reviewUrl: state.url,
    projectPath: state.projectPath ?? null,
    runtimeDir,
    logPath,
  };
}

function buildCommandPayload(positionals: string[], flags: Record<string, string | boolean>): {
  command: string;
  params: Record<string, unknown>;
} {
  const command = (positionals[0] ?? 'help').toLowerCase();
  if (flags.help || command === 'help') {
    return { command: 'help', params: {} };
  }
  if (command === 'env') {
    return { command: 'env', params: {} };
  }
  if (command === 'doctor') {
    return {
      command: 'doctor',
      params: {
        probe: flagBool(flags, 'probe') ?? false,
      },
    };
  }
  if (command === 'deps') {
    return {
      command: 'deps',
      params: {
        action: positionals[1] ?? flagStr(flags, 'action') ?? 'list',
        source: flagStr(flags, 'source') ?? positionals[2],
        path: flagStr(flags, 'path') ?? positionals[2],
      },
    };
  }
  if (command === 'recover') {
    return {
      command: 'recover',
      params: {
        action: positionals[1] ?? flagStr(flags, 'action') ?? 'status',
      },
    };
  }
  if (command === 'relink') {
    const searchDir = flagStr(flags, 'search-dir', 'dir');
    return {
      command: 'relink',
      params: {
        assetId: flagStr(flags, 'asset', 'asset-id', 'id'),
        path: flagStr(flags, 'path'),
        searchDirs: searchDir ? searchDir.split(',').map((s) => s.trim()).filter(Boolean) : positionals.slice(1),
      },
    };
  }
  if (command === 'pack') {
    return {
      command: 'pack',
      params: {
        out: flagStr(flags, 'out') ?? positionals[1],
        name: flagStr(flags, 'name'),
      },
    };
  }
  if (command === 'new') {
    return {
      command: 'new',
      params: {
        path: flagStr(flags, 'path') ?? positionals[1],
        width: flagNum(flags, 'width'),
        height: flagNum(flags, 'height'),
        fps: flagNum(flags, 'fps'),
      },
    };
  }
  if (command === 'open') {
    return {
      command: 'open',
      params: {
        path: flagStr(flags, 'path') ?? positionals[1],
      },
    };
  }
  if (command === 'list') {
    return {
      command: 'list',
      params: {
        target: positionals[1] ?? flagStr(flags, 'target') ?? 'tools',
        id: positionals[2] ?? flagStr(flags, 'id', 'resource-id'),
        category: flagStr(flags, 'category'),
        query: flagStr(flags, 'query'),
        mcpReady: flagBool(flags, 'mcp-ready'),
        readOnly: flagBool(flags, 'read-only'),
      },
    };
  }
  if (command === 'inspect') {
    return {
      command: 'inspect',
      params: {
        target: positionals[1] ?? flagStr(flags, 'target') ?? 'project',
        id: flagStr(flags, 'id', 'clip-id') ?? positionals[2],
        time: flagNum(flags, 'time', 'at'),
        width: flagNum(flags, 'width'),
        start: flagNum(flags, 'start'),
        end: flagNum(flags, 'end'),
        steps: flagNum(flags, 'steps'),
        out: flagStr(flags, 'out'),
        includeBase64: flagBool(flags, 'include-base64') ?? false,
      },
    };
  }
  if (command === 'import') {
    const paths = [...positionals.slice(1)];
    const pFlag = flagStr(flags, 'path');
    if (pFlag) paths.push(pFlag);
    return {
      command: 'import',
      params: {
        paths,
        waitWarmup: flagBool(flags, 'wait-warmup') ?? true,
      },
    };
  }
  if (command === 'cut') {
    return {
      command: 'cut',
      params: {
        clipId: flagStr(flags, 'clip', 'clip-id') ?? positionals[1],
        time: flagNum(flags, 'time', 'at') ?? (positionals[2] ? Number(positionals[2]) : undefined),
      },
    };
  }
  if (command === 'apply') {
    const sub = (positionals[1] ?? '').toLowerCase();
    if (sub === 'resource') {
      return {
        command: 'apply',
        params: {
          mode: 'resource',
          resourceId: positionals[2] ?? flagStr(flags, 'resource', 'resource-id', 'id'),
          parameters: parseJsonFlag(flags, 'params', 'params-file') ?? parseJsonFlag(flags, 'args', 'args-file') ?? {},
          start: flagNum(flags, 'start', 'at'),
          targetClipId: flagStr(flags, 'target-clip', 'clip', 'clip-id'),
          track: flagStr(flags, 'track'),
          waitWarmup: flagBool(flags, 'wait-warmup') ?? true,
        },
      };
    }
    if (sub === 'tool') {
      return {
        command: 'apply',
        params: {
          mode: 'tool',
          tool: positionals[2] ?? flagStr(flags, 'tool'),
          args: parseJsonFlag(flags, 'args', 'args-file') ?? {},
          out: flagStr(flags, 'out'),
          waitWarmup: flagBool(flags, 'wait-warmup') ?? true,
        },
      };
    }
    // Shorthand: `vectrail apply <toolName> --args '{...}'`
    return {
      command: 'apply',
      params: {
        mode: flagStr(flags, 'resource-id') ? 'resource' : 'tool',
        tool: positionals[1] ?? flagStr(flags, 'tool'),
        resourceId: flagStr(flags, 'resource-id'),
        args: parseJsonFlag(flags, 'args', 'args-file') ?? {},
        parameters: parseJsonFlag(flags, 'params', 'params-file'),
        start: flagNum(flags, 'start', 'at'),
        targetClipId: flagStr(flags, 'target-clip', 'clip', 'clip-id'),
        track: flagStr(flags, 'track'),
        out: flagStr(flags, 'out'),
        waitWarmup: flagBool(flags, 'wait-warmup') ?? true,
      },
    };
  }
  if (command === 'undo' || command === 'redo') {
    return {
      command,
      params: {
        steps: flagNum(flags, 'steps') ?? (positionals[1] ? Number(positionals[1]) : 1),
        toIndex: flagNum(flags, 'to'),
      },
    };
  }
  if (command === 'save') {
    return {
      command: 'save',
      params: {
        path: flagStr(flags, 'path') ?? positionals[1],
      },
    };
  }
  if (command === 'export') {
    return {
      command: 'export',
      params: {
        format: flagStr(flags, 'format') ?? 'video',
        out: flagStr(flags, 'out') ?? positionals[1],
        name: flagStr(flags, 'name'),
        shape: flagStr(flags, 'shape'),
        height: flagNum(flags, 'height'),
        codec: flagStr(flags, 'codec'),
        quality: flagStr(flags, 'quality'),
        includeAudio: flagBool(flags, 'audio') ?? true,
        loudness: flagNum(flags, 'loudness'),
        rangeOnly: flagBool(flags, 'range-only') ?? false,
        enhanceDetail: flagBool(flags, 'enhance-detail') ?? false,
        wait: flagBool(flags, 'async') ? false : (flagBool(flags, 'wait') ?? true),
      },
    };
  }
  throw new Error(`Unknown command: ${command}`);
}

async function main(): Promise<void> {
  const { positionals, flags } = parseArgv(process.argv.slice(2));
  const first = (positionals[0] ?? 'help').toLowerCase();
  // Before resolving runtime directories, active profile or creating a store.
  cliWriter=openProfileWriter('cli');
  const runtimeDir = resolveCliRuntimeDir(flagStr(flags, 'runtime-dir'));

  if (first === 'daemon') {
    await runForegroundDaemon(flags, true);
    return;
  }

  if (first === 'serve' || (first === 'daemon' && positionals[1] === 'start')) {
    if (flagBool(flags, 'foreground')) {
      await runForegroundDaemon(flags, false);
      return;
    }
    const started = await startDetachedDaemon(flags);
    printJson(started, 0);
  }

  if (first === 'status') {
    const state = readDaemonState(runtimeDir);
    if (!state) {
      const envRes = await executeCliCommand({ store: (cliStore=new ProjectStore()), getRevision: () => 0 }, 'env', {});
      printJson({ ok: true, running: false, runtimeDir, env: envRes.data }, 0);
    }
    try {
      const res = await httpJsonRequest(state.port, 'GET', '/api/cli/status', state.adminToken);
      printJson(res.json, res.status === 200 ? 0 : 1);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      printJson({ ok: false, running: false, error: msg, runtimeDir }, 1);
    }
  }

  if (first === 'stop') {
    const state = readDaemonState(runtimeDir);
    if (!state) {
      printJson({ ok: true, running: false, message: 'No active Vectrail CLI daemon.' }, 0);
    }
    try {
      await httpJsonRequest(state.port, 'POST', '/api/cli/shutdown', state.adminToken, {});
    } catch {
      // ignore socket reset if shutdown closed fast
    }
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline && isPidAlive(state.pid)) {
      await sleepMs(60);
    }
    if (isPidAlive(state.pid)) {
      try {
        process.kill(state.pid, 'SIGTERM');
      } catch {
        // ignore kill failure
      }
      await sleepMs(250);
    }
    printJson(
      {
        ok: !isPidAlive(state.pid),
        stoppedPid: state.pid,
        alive: isPidAlive(state.pid),
      },
      isPidAlive(state.pid) ? 1 : 0
    );
  }

  const { command, params } = buildCommandPayload(positionals, flags);
  const isStatelessCatalog =
    command === 'help' ||
    command === 'env' ||
    command === 'doctor' ||
    command === 'deps' ||
    (command === 'list' &&
      ['tools', 'resources', 'resource', 'templates', 'looks', 'skills'].includes(String(params.target)));

  if (isStatelessCatalog) {
    const store = (cliStore=new ProjectStore());
    const res = await cliWriter.run(()=>executeCliCommand({ store, getRevision: () => 0 }, command, params));
    await store.waitForIdle();
    printJson({ ok: true, ...res.data }, 0);
  }

  const useStandalone = flagBool(flags, 'standalone') === true;
  const daemon = !useStandalone ? readDaemonState(runtimeDir) : undefined;
  if (daemon) {
    const res = await httpJsonRequest(daemon.port, 'POST', '/api/cli/exec', daemon.adminToken, {
      command,
      params,
    });
    printJson(res.json, res.status === 200 && res.json.ok !== false ? 0 : 1);
  }

  const standaloneProj = flagStr(flags, 'project');
  if (!useStandalone && !standaloneProj) {
    throw new Error(
      'No Vectrail CLI daemon is running in this runtime directory. Run `vectrail serve` first (or pass --standalone --project <file>).'
    );
  }

  const store = (cliStore=new ProjectStore());
  if (standaloneProj) {
    const resolved = path.resolve(standaloneProj);
    if (fs.existsSync(resolved)) {
      store.openFromFile(resolved);
      await store.waitForIdle();
    }
  }
  const res = await cliWriter.run(()=>executeCliCommand({ store, getRevision: () => 1 }, command, params));
  await store.waitForIdle();
  printJson({ ok: true, standalone: true, ...res.data }, 0);
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  printJson({ ok: false, error: msg }, 1);
});
