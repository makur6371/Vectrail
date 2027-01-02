import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AgentAvailability,
  AgentModelOption,
  AgentProviderId,
  AgentProviderStatus,
  AgentRuntimeId,
} from '../../shared/agentTypes';
import type { AgentRuntimeDescriptor } from '../../shared/agentRuntimes';
import { getRuntimeDescriptor } from '../../shared/agentRuntimes';
import { expandInstallDirs, resolveAgentExecutable, warmExecutableSearchCache } from './agentResolver';

export interface ProbeExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
  timedOut?: boolean;
}

export type ProbeRunner = (bin: string, args: string[], timeoutMs: number) => Promise<ProbeExecResult>;
export type ProbeFindBin = (name: string) => string | undefined;

export interface RegistryProbeDeps {
  findBin?: ProbeFindBin;
  runner?: ProbeRunner;
  now?: () => number;
  /** Per-subprobe timeout. Each directive (version/auth/models) is bounded individually. */
  probeTimeoutMs?: number;
}

/** Default lookup: the shared resolver, so the binary the probe validates is
 *  the binary that later gets executed. */
export const defaultFindBin: ProbeFindBin = (cmd: string) =>
  resolveAgentExecutable({ cmd })?.path;

/** Resolve a Windows npm `.cmd`/`.bat` shim to its real executable (or a node script),
 *  so we can exec it without `shell:true` (avoids arg-injection & DEP0190). */
export function resolveWindowsShim(bin: string): { bin: string; prefixArgs: string[]; shell: boolean } {
  if (process.platform !== 'win32' || !/\.(cmd|bat)$/i.test(bin)) {
    return { bin, prefixArgs: [], shell: false };
  }
  try {
    const dir = path.dirname(bin);
    const text = fs.readFileSync(bin, 'utf8');
    const quoted = [...text.matchAll(/"([^"]+)"/g)].map((m) =>
      m[1].replace(/%~?dp0%?/gi, `${dir}${path.sep}`).replace(/[\\/]+/g, path.sep)
    );
    const exe = quoted.find((t) => t.toLowerCase().endsWith('.exe') && fs.existsSync(t));
    if (exe) return { bin: exe, prefixArgs: [], shell: false };
    const js = quoted.find((t) => /\.(m?js|cjs)$/i.test(t) && fs.existsSync(t));
    if (js) {
      const nodeBin = defaultFindBin('node') ?? (process.versions.electron ? process.execPath : undefined);
      if (nodeBin) return { bin: nodeBin, prefixArgs: [js], shell: false };
    }
  } catch {
    // fall through to shell fallback
  }
  throw new Error('Unsupported Windows CLI launcher; use the verified executable.');
}

/** Default subprocess runner. Never rejects: spawn/exit errors are folded into the result
 *  so a single broken runtime cannot tear down a full discovery sweep. */
export const defaultProbeRunner: ProbeRunner = (bin, args, timeoutMs) =>
  new Promise((resolve) => {
    let settled = false;
    const done = (res: ProbeExecResult) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };
    try {
      const target = resolveWindowsShim(bin);
      const child = execFile(
        target.bin,
        [...target.prefixArgs, ...args],
        { cwd: os.tmpdir(), windowsHide: true, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024, shell: false },
        (err, stdout, stderr) => {
          const code =
            err && typeof (err as NodeJS.ErrnoException).code === 'number'
              ? ((err as unknown as { code: number }).code as number)
              : err
              ? 1
              : 0;
          done({
            stdout: stdout ?? '',
            stderr: stderr ?? '',
            code,
            timedOut: Boolean((err as { killed?: boolean } | null)?.killed),
          });
        }
      );
      child.on('error', () => done({ stdout: '', stderr: '', code: null }));
    } catch {
      done({ stdout: '', stderr: '', code: null });
    }
  });

function firstMeaningfulLine(text: string): string | undefined {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !/^warning/i.test(l) && !l.startsWith('<'));
}

function shortErr(res: ProbeExecResult): string {
  const raw = (res.stderr || res.stdout || '').replace(/\s+/g, ' ').trim();
  if (!raw) return res.timedOut ? 'probe timed out' : `exited with code ${res.code ?? 'unknown'}`;
  return raw.length > 220 ? `${raw.slice(0, 217)}…` : raw;
}

export function parseModelList(stdout: string, desc: AgentRuntimeDescriptor): AgentModelOption[] {
  const parser = desc.probe.modelParser ?? 'lines';
  const seen = new Set<string>();
  const models: AgentModelOption[] = [];
  if (parser === 'pi-table') {
    // `pi --list-models` prints a table:
    //   provider   model   context  max-out  thinking  images
    for (const rawLine of stdout.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^provider\s+model\b/i.test(line)) continue;
      const parts = line.split(/\s{2,}|\t/).map((p) => p.trim()).filter(Boolean);
      if (parts.length < 2) continue;
      const [provider, model] = parts;
      if (!provider || !model) continue;
      if (/^provider$/i.test(provider)) continue;
      const id = `${provider}/${model}`;
      if (seen.has(id)) continue;
      seen.add(id);
      models.push({ id, displayName: model, source: 'discovered' });
    }
    return models;
  }
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^error\b/i.test(line) || /^unknown\b/i.test(line)) continue;
    let id = line;
    let displayName = line;
    if (parser === 'lines-slash') {
      // e.g. "opencode/deepseek-v4.1-flash-free" — keep full id, show model tail.
      const slash = line.indexOf('/');
      if (slash > 0) displayName = line.slice(slash + 1);
    }
    if (seen.has(id)) continue;
    seen.add(id);
    models.push({ id, displayName, source: 'discovered' });
  }
  return models;
}

export function parseAuth(
  parser: string | undefined,
  res: ProbeExecResult
): { loggedIn: boolean; authKnown: boolean; authSummary: string } {
  const combined = `${res.stdout}\n${res.stderr}`;
  if (parser === 'pi-auth-check') {
    // `pi auth check --json` answers {"status":"ready"|"not_ready"|"invalid", ...}
    // without ever printing a credential.
    try {
      const parsed = JSON.parse(res.stdout || '{}') as { status?: string; provider?: string; authType?: string };
      const status = String(parsed.status ?? '').toLowerCase();
      if (status) {
        const ready = status === 'ready';
        return {
          loggedIn: ready,
          authKnown: true,
          authSummary: ready
            ? `${parsed.provider ?? 'provider'} ${parsed.authType ?? 'ready'}`
            : status === 'not_ready'
            ? 'Provider credentials are not ready'
            : `Provider credentials are ${status}`,
        };
      }
    } catch {
      // fall through to the generic handling
    }
    return { loggedIn: false, authKnown: true, authSummary: 'Provider readiness is unknown' };
  }
  if (parser === 'opencode-credentials') {
    const m = combined.match(/(\d+)\s+credentials?/i);
    const count = m ? Number(m[1]) : 0;
    const loggedIn = count > 0;
    return {
      loggedIn,
      authKnown: true,
      authSummary: loggedIn ? `${count} credential(s)` : 'No credentials — free models only',
    };
  }
  // 'exit-code' / default: trust a JSON `loggedIn` flag when present, else exit code.
  try {
    const parsed = JSON.parse(res.stdout || '{}') as { loggedIn?: boolean; authMethod?: string; apiProvider?: string };
    if (typeof parsed.loggedIn === 'boolean') {
      const label = [parsed.authMethod, parsed.apiProvider].filter(Boolean).join(' · ');
      return { loggedIn: parsed.loggedIn, authKnown: true, authSummary: parsed.loggedIn ? label || 'Signed in' : 'Not signed in' };
    }
  } catch {
    // fall through
  }
  const loggedIn = res.code === 0;
  return { loggedIn, authKnown: true, authSummary: loggedIn ? 'Signed in' : 'Not signed in' };
}

function availabilityFor(installed: boolean, loggedIn: boolean, modelCount: number, authKnown: boolean): AgentAvailability {
  if (!installed) return 'missing';
  if (modelCount > 0 || (authKnown && loggedIn)) return 'available';
  return 'installed';
}

/**
 * Probe a single runtime using its declarative descriptor. All subprobes are
 * individually bounded and error-isolated, so this always resolves to a status
 * object instead of throwing.
 */
export async function probeRuntime(
  desc: AgentRuntimeDescriptor,
  deps: RegistryProbeDeps = {}
): Promise<AgentProviderStatus> {
  const now = deps.now ?? Date.now;
  const findBin = deps.findBin;
  const runner = deps.runner ?? defaultProbeRunner;
  const checkedAt = now();
  const timeout = deps.probeTimeoutMs ?? 6000;

  // Make sure the machine-wide user/system PATH entries are loaded before we
  // resolve, so the probed binary is the one the user actually installed.
  // Only needed when we do the real lookup - an injected finder (tests) does
  // not depend on PATH at all.
  if (!deps.findBin) {
    await warmExecutableSearchCache();
  }

  let bin: string | undefined;
  try {
    const officialDirs = expandInstallDirs(desc.officialDirs);
    bin = desc.binNames
      .map((n) =>
        findBin
          ? findBin(n)
          : resolveAgentExecutable({ cmd: n, extraDirs: officialDirs })?.path
      )
      .find(Boolean);
  } catch {
    bin = undefined;
  }

  if (!bin) {
    return {
      provider: desc.id,
      runtimeId: desc.id,
      installed: false,
      loggedIn: false,
      models: [],
      discoveryStatus: 'error',
      discoveryError: `${desc.label} CLI not found (looked for ${desc.binNames.join(', ')}). Install with: ${desc.installHint}`,
      checkedAt,
      availability: 'missing',
      invocable: false,
      configured: false,
      modelSource: 'none',
      authKnown: false,
      protocol: desc.protocol,
      modelProvider: desc.modelProvider,
      turnSupported: desc.turnSupport === 'native',
      installHint: desc.installHint,
      docsUrl: desc.docsUrl,
    };
  }

  let version: string | undefined;
  let invocable = false;
  try {
    const ver = await runner(bin, desc.probe.versionArgs ?? ['--version'], Math.min(timeout, 4000));
    version = firstMeaningfulLine(ver.stdout) ?? firstMeaningfulLine(ver.stderr);
    invocable = ver.code === 0;
  } catch {
    // non-fatal
  }

  // Same-name collision guard: a different program that happens to share the
  // command name must be surfaced honestly. This is advisory (it never hides
  // a runtime that really works) - it tells the user that the binary on PATH
  // may not be the agent they think it is.
  let identityWarning: string | undefined;
  if (invocable && version && desc.versionMatch && !desc.versionMatch.test(version)) {
    identityWarning = `"${path.basename(bin)}" reported "${version}", which does not look like ${desc.label}. It may be a different program with the same name.`;
  }
  if (
    invocable &&
    desc.installPathHints?.length &&
    !desc.installPathHints.some((hint) => bin!.toLowerCase().includes(hint.toLowerCase()))
  ) {
    identityWarning = `"${path.basename(bin)}" was found outside a known ${desc.label} install location; it may be a different program with the same name.`;
  }

  let models: AgentModelOption[] = [];
  let modelSource: AgentModelOption['source'] | 'none' = 'none';
  let modelError: string | undefined;
  if (desc.probe.modelsArgs) {
    try {
      const res = await runner(bin, desc.probe.modelsArgs, timeout);
      if (res.code === 0) {
        models = parseModelList(res.stdout, desc);
        if (models.length > 0) modelSource = 'discovered';
      } else {
        modelError = shortErr(res);
      }
    } catch (err) {
      modelError = err instanceof Error ? err.message : String(err);
    }
  }

  let loggedIn = false;
  let authKnown = false;
  let authSummary = `${desc.label} detected — sign-in status not probed`;
  if (desc.probe.authArgs) {
    try {
      const res = await runner(bin, desc.probe.authArgs, timeout);
      const parsed = parseAuth(desc.probe.authParser, res);
      loggedIn = parsed.loggedIn;
      authKnown = parsed.authKnown;
      authSummary = parsed.authSummary;
    } catch (err) {
      authSummary = `Sign-in status unavailable: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  const availability = availabilityFor(true, loggedIn, models.length, authKnown);
  const discoveryError =
    desc.probe.modelsArgs && models.length === 0 && modelError
      ? `Model listing failed: ${modelError}`
      : undefined;

  return {
    provider: desc.id,
    runtimeId: desc.id,
    installed: true,
    binaryPath: bin,
    version,
    invocable,
    configured: loggedIn,
    loggedIn,
    authSummary,
    currentModel: models.find((m) => m.isDefault)?.id ?? undefined,
    models,
    discoveryStatus: 'ready',
    discoveryError,
    checkedAt,
    availability,
    identityWarning,
    modelSource,
    authKnown,
    protocol: desc.protocol,
    modelProvider: desc.modelProvider,
    turnSupported: desc.turnSupport === 'native',
    installHint: desc.installHint,
    docsUrl: desc.docsUrl,
  };
}

/** Backward/robustness helper: a status object for a runtime that could not be
 *  probed at all (isolation fallback in a full sweep). Never throws. */
export function failedProviderStatus(
  provider: AgentProviderId,
  err: unknown,
  checkedAt = Date.now()
): AgentProviderStatus {
  const desc = getRuntimeDescriptor(provider as AgentRuntimeId);
  return {
    provider,
    runtimeId: desc?.id,
    installed: false,
    loggedIn: false,
    models: [],
    discoveryStatus: 'error',
    discoveryError: err instanceof Error ? err.message : String(err),
    checkedAt,
    availability: 'missing',
    modelSource: 'none',
    authKnown: false,
    protocol: desc?.protocol,
    modelProvider: desc?.modelProvider,
    turnSupported: desc ? desc.turnSupport === 'native' : undefined,
    installHint: desc?.installHint,
    docsUrl: desc?.docsUrl,
  };
}
