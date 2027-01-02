import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AgentInstallDir } from '../../shared/agentRuntimes';
import { getRuntimeDescriptor } from '../../shared/agentRuntimes';
import type { AgentRuntimeId } from '../../shared/agentTypes';

/**
 * One resolver for agent CLIs, used by BOTH the discovery probe and the
 * execution path.
 *
 * Why one resolver: probing `codex` from PATH and then executing a different
 * `codex` found elsewhere is a real failure mode (it already happened with
 * Magpie: the installed app may be in a custom Program Files folder while PATH
 * pointed at a different copy). The resolved path that the probe validated is
 * the path that gets executed.
 *
 * The search order follows the practical reality of how these CLIs are
 * installed on Windows (npm/pnpm/NVM/Volta/Scoop/fnm plus per-agent install
 * directories), and the machine-wide user/system PATH entries are read from
 * the environment block, not only from the current process PATH.
 */

export type ExecutableOrigin =
  | 'process-path'
  | 'windows-user-path'
  | 'windows-system-path'
  | 'npm-global'
  | 'pnpm'
  | 'nvm'
  | 'volta'
  | 'scoop'
  | 'fnm'
  | 'official';

export interface ResolvedExecutable {
  /** Absolute path to execute. */
  path: string;
  /** Where the entry was found. */
  origin: ExecutableOrigin;
  /** Dedup key - the realpath when resolvable, else the normalized path. */
  realKey: string;
  /**
   * True when the entry is a Windows App Execution Alias stub (a zero-length
   * reparse point in the WindowsApps folder). Aliases open the Store app and
 * are not a usable CLI, so they are skipped instead of being "found".
   */
  isAliasStub: boolean;
}

export interface ResolveExecutableOptions {
  /** Command name without extension. */
  cmd: string;
  /** Extra directories to search first (per-agent official install dirs). */
  extraDirs?: string[];
  /** Allow WindowsApps alias stubs through (default false). */
  allowAliasStub?: boolean;
}

const IS_WINDOWS = process.platform === 'win32';
const execFileAsync = promisify(execFile);

function windowsExeNames(cmd: string): string[] {
  return IS_WINDOWS ? [`${cmd}.exe`, `${cmd}.cmd`, `${cmd}.bat`, cmd] : [cmd];
}

function isWindowsAppsDir(dir: string): boolean {
  const norm = dir.replace(/[\\/]+$/, '').toLowerCase();
  return norm.endsWith('\\microsoft\\windowsapps') || norm.endsWith('/microsoft/windowsapps');
}

function statSafe(p: string): fs.Stats | undefined {
  try {
    return fs.statSync(p);
  } catch {
    return undefined;
  }
}

/** WindowsApps entries are 0-byte reparse points that launch a Store app. */
function isAliasStub(file: string): boolean {
  if (!IS_WINDOWS) return false;
  if (!isWindowsAppsDir(path.dirname(file))) return false;
  const st = statSafe(file);
  if (!st) return false;
  return st.size === 0;
}

function realKeyOf(file: string): string {
  try {
    return fs.realpathSync.native
      ? (IS_WINDOWS ? fs.realpathSync.native(file).toLowerCase() : fs.realpathSync.native(file))
      : (IS_WINDOWS ? fs.realpathSync(file).toLowerCase() : fs.realpathSync(file));
  } catch {
    try {
      return IS_WINDOWS ? path.resolve(file).toLowerCase() : path.resolve(file);
    } catch {
      return IS_WINDOWS ? file.toLowerCase() : file;
    }
  }
}

let windowsPathCache: { user: string[]; system: string[]; at: number } | undefined;

async function readWindowsEnvPath(scope: 'User' | 'Machine'): Promise<string[]> {
  if (!IS_WINDOWS) return [];
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', `[Environment]::GetEnvironmentVariable('Path','${scope}')`],
      { windowsHide: true, timeout: 4000, maxBuffer: 1024 * 1024 }
    );
    return (stdout || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Machine-wide user/system PATH, cached briefly. The values are filled by an
 * async warm-up so the resolver itself can stay synchronous.
 */
function windowsPersistedPaths(): { user: string[]; system: string[] } {
  if (!IS_WINDOWS) return { user: [], system: [] };
  const now = Date.now();
  if (windowsPathCache && now - windowsPathCache.at < 5 * 60 * 1000) {
    return { user: windowsPathCache.user, system: windowsPathCache.system };
  }
  return { user: [], system: [] };
}

/**
 * Read the persisted user/system PATH entries in the background so the
 * synchronous resolver can include them. Safe to call repeatedly.
 */
export async function warmExecutableSearchCache(): Promise<void> {
  if (!IS_WINDOWS) return;
  const now = Date.now();
  if (windowsPathCache && now - windowsPathCache.at < 5 * 60 * 1000) return;
  const [user, system] = await Promise.all([
    readWindowsEnvPath('User'),
    readWindowsEnvPath('Machine'),
  ]);
  windowsPathCache = { user, system, at: now };
}

function home(): string {
  return os.homedir();
}

/** Expand declarative install locations into concrete directories. */
export function expandInstallDirs(dirs: AgentInstallDir[] = []): string[] {
  const out: string[] = [];
  for (const d of dirs) {
    let candidate: string | undefined;
    if (d.home) {
      candidate = path.join(home(), d.home);
    } else {
      const base = d.env ? process.env[d.env] : undefined;
      candidate = base && d.rel ? path.join(base, d.rel) : d.abs;
    }
    if (candidate) out.push(candidate);
  }
  return out;
}

/** Common global install roots for node-based CLIs. */
export function agentSearchDirs(extraDirs: string[] = []): Array<{ dir: string; origin: ExecutableOrigin }> {
  const out: Array<{ dir: string; origin: ExecutableOrigin }> = [];
  const push = (dir: string | undefined, origin: ExecutableOrigin) => {
    if (!dir) return;
    const trimmed = dir.trim();
    if (!trimmed) return;
    if (out.some((e) => e.dir.toLowerCase() === trimmed.toLowerCase())) return;
    out.push({ dir: trimmed, origin });
  };

  for (const d of extraDirs) push(d, 'official');

  const envPath = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const d of envPath) push(d, 'process-path');

  if (IS_WINDOWS) {
    const { user, system } = windowsPersistedPaths();
    for (const d of user) push(d, 'windows-user-path');
    for (const d of system) push(d, 'windows-system-path');

    const appData = process.env.APPDATA ?? path.join(home(), 'AppData', 'Roaming');
    const localAppData = process.env.LOCALAPPDATA ?? path.join(home(), 'AppData', 'Local');
    push(path.join(appData, 'npm'), 'npm-global');
    push(path.join(localAppData, 'pnpm'), 'pnpm');
    push(path.join(home(), '.pnpm-global'), 'pnpm');
    push(path.join(home(), 'AppData', 'Local', 'pnpm'), 'pnpm');
    push(process.env.NVM_HOME, 'nvm');
    push(process.env.NVM_SYMLINK, 'nvm');
    push(path.join(appData, 'nvm'), 'nvm');
    push(process.env.VOLTA_HOME ? path.join(process.env.VOLTA_HOME, 'bin') : undefined, 'volta');
    push(path.join(home(), '.volta', 'bin'), 'volta');
    push(path.join(home(), 'scoop', 'shims'), 'scoop');
    push(path.join(home(), 'scoop', 'apps', 'codex', 'current', 'bin'), 'scoop');
    push(process.env.FNM_DIR ? path.join(process.env.FNM_DIR, 'bin') : undefined, 'fnm');
    push(path.join(appData, 'fnm', 'node-versions', 'installation'), 'fnm');
  } else {
    push('/usr/local/bin', 'official');
    push('/opt/homebrew/bin', 'official');
    push('/usr/bin', 'official');
    push(path.join(home(), '.local', 'bin'), 'official');
    push(path.join(home(), '.npm-global', 'bin'), 'npm-global');
    push(path.join(home(), '.volta', 'bin'), 'volta');
    push(path.join(home(), '.local', 'share', 'pnpm'), 'pnpm');
  }
  return out;
}

/**
 * Resolve a CLI executable. Returns the first real (non-alias) candidate and
 * de-duplicates launcher/target pairs by realpath, so the same program is
 * never reported twice under two different paths.
 */
export function resolveAgentExecutable(opts: ResolveExecutableOptions): ResolvedExecutable | undefined {
  const names = windowsExeNames(opts.cmd);
  const seen = new Set<string>();
  let aliasSeen: ResolvedExecutable | undefined;

  for (const { dir, origin } of agentSearchDirs(opts.extraDirs)) {
    for (const name of names) {
      const full = path.join(dir, name);
      const st = statSafe(full);
      if (!st || !st.isFile()) continue;
      const key = realKeyOf(full);
      if (seen.has(key)) continue;
      const stub = isAliasStub(full);
      if (stub) {
        aliasSeen = aliasSeen ?? { path: full, origin, realKey: key, isAliasStub: true };
        if (!opts.allowAliasStub) continue;
      }
      seen.add(key);
      return { path: full, origin, realKey: key, isAliasStub: stub };
    }
  }
  return undefined;
}

/** Every candidate the resolver saw, including skipped alias stubs. */
export function listAgentExecutableCandidates(opts: ResolveExecutableOptions): ResolvedExecutable[] {
  const names = windowsExeNames(opts.cmd);
  const out: ResolvedExecutable[] = [];
  const seen = new Set<string>();
  for (const { dir, origin } of agentSearchDirs(opts.extraDirs)) {
    for (const name of names) {
      const full = path.join(dir, name);
      const st = statSafe(full);
      if (!st || !st.isFile()) continue;
      const key = realKeyOf(full);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ path: full, origin, realKey: key, isAliasStub: isAliasStub(full) });
    }
  }
  return out;
}

/** True when the path sits inside the WindowsApps alias folder. */
export function isWindowsAppsAlias(candidate: string): boolean {
  return isAliasStub(candidate);
}

/**
 * Resolve the executable for a runtime id, using that runtime's official
 * install locations first. Probe and execution both call this, so the binary
 * that was validated is the binary that runs.
 */
export function resolveRuntimeBinary(runtimeId: AgentRuntimeId): string | undefined {
  const desc = getRuntimeDescriptor(runtimeId);
  if (!desc) return undefined;
  const officialDirs = expandInstallDirs(desc.officialDirs);
  for (const name of desc.binNames) {
    const hit = resolveAgentExecutable({ cmd: name, extraDirs: officialDirs });
    if (hit && !hit.isAliasStub) return hit.path;
  }
  return undefined;
}

// Warm the persisted-PATH cache in the background so the first real discovery
// already sees the machine-wide user/system PATH entries.
void warmExecutableSearchCache();
