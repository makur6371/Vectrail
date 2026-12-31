import { execFile } from 'node:child_process';
import os from 'node:os';
import type { AgentModelOption, AgentProviderStatus } from '../../shared/agentTypes';
import { getRuntimeDescriptor } from '../../shared/agentRuntimes';
import { probeRuntime, type ProbeExecResult, type RegistryProbeDeps } from './agentRegistry';

const MAX_OUTPUT = 128 * 1024;
const TIMEOUT = 8_000;
type AgyRunner = (bin: string, args: string[], timeout: number, signal?: AbortSignal) => Promise<ProbeExecResult>;
type Quota = { group: 'Gemini' | 'Claude/GPT' | 'Other'; window: 'weekly' | '5h'; remaining?: number; disabled: boolean; reset?: string };

export const runAgyReadOnly: AgyRunner = (bin, args, timeout, signal) => new Promise(resolve => {
  if (signal?.aborted || ![['--version'], ['models'], ['usage', '--json']].some(allowed => JSON.stringify(allowed) === JSON.stringify(args))) {
    resolve({ stdout:'', stderr:'', code:null }); return;
  }
  // Only run the actual binary, not a shell wrapper. Never feed a prompt/credentials.
  try {
    const child = execFile(bin, args, { cwd: os.tmpdir(), windowsHide: true, shell: false,
      timeout: Math.min(timeout, TIMEOUT), maxBuffer: MAX_OUTPUT, signal }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === 'number' ? error.code : null) : 0;
      resolve({ stdout: stdout || '', stderr: stderr || '', code, timedOut: Boolean((error as { killed?: boolean } | null)?.killed) });
    });
    child.stdin?.end(); // Never answer login questions or launch an interactive workflow.
  } catch { resolve({ stdout:'', stderr:'', code:null }); }
});

function outputWithinLimit(res: ProbeExecResult) {
  return Buffer.byteLength(res.stdout, 'utf8') + Buffer.byteLength(res.stderr, 'utf8') <= MAX_OUTPUT;
}

/** Only retain valid rows of the official ID<TAB>display-name directory.
 * Skip progress messages and all data that could be an account identifier. */
export function parseAgyModels(stdout: string): AgentModelOption[] {
  const seen = new Set<string>(), out: AgentModelOption[] = [];
  if (Buffer.byteLength(stdout, 'utf8') > MAX_OUTPUT) return out;
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9][A-Za-z0-9._-]{0,95})\t([A-Za-z0-9][A-Za-z0-9 ._()+-]{0,95})$/.exec(line.trim());
    if (!match || seen.has(match[1])) continue;
    // Only known vendor/model IDs from this CLI's documented model directory.
    if (!/^(?:gemini|claude|gpt|o[1-9]|deepseek|kimi|glm|minimax|qwen|grok)[-_.]/i.test(match[1])) continue;
    if (!/^(?:Gemini|Claude|GPT|OpenAI|DeepSeek|Kimi|GLM|MiniMax|Qwen|Grok)\b/i.test(match[2])) continue;
    seen.add(match[1]);
    out.push({ id: match[1], displayName: match[2], source:'discovered' });
    if (out.length >= 128) break;
  }
  return out;
}

/** The documented quota CLI has JSON output; group/bucket shape is also
 * corroborated by first-hand public CLI fixtures. Never serialize the original
 * response, description, account labels or any unknown JSON fields. */
export function parseAgyQuota(stdout: string): { recognized: boolean; rows: Quota[] } {
  if (Buffer.byteLength(stdout, 'utf8') > MAX_OUTPUT) return {recognized:false, rows:[]};
  try {
    const json = JSON.parse(stdout) as any;
    if (json?.status !== 'SUCCESS' || json.command?.name !== 'usage' || !Array.isArray(json.command?.data?.groups)) return {recognized:false, rows:[]};
    const rows: Quota[] = [];
    for (const group of json.command.data.groups.slice(0, 12)) {
      if (!group || !Array.isArray(group.buckets)) continue;
      for (const b of group.buckets.slice(0, 12)) {
        if (!b || (b.window !== '5h' && b.window !== 'weekly')) continue;
        const fraction = typeof b.remaining_fraction === 'number' && Number.isFinite(b.remaining_fraction) && b.remaining_fraction >= 0
          ? Math.min(100, b.remaining_fraction === 0 ? 0 : Math.max(0.1, Math.round(b.remaining_fraction * 1000) / 10)) : undefined;
        const disabled = b.disabled === true;
        if (fraction === undefined && !disabled) continue;
        const reset = typeof b.reset_time === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(b.reset_time) && Number.isFinite(Date.parse(b.reset_time)) ? b.reset_time : undefined;
        const safeGroup = /^gemini models$/i.test(group.name || '') ? 'Gemini' : /^claude and gpt models$/i.test(group.name || '') ? 'Claude/GPT' : 'Other';
        if (rows.length < 12) rows.push({group:safeGroup, window:b.window, remaining: disabled ? 0 : fraction, disabled, reset});
      }
    }
    return {recognized:true,rows};
  } catch { return {recognized:false,rows:[]}; }
}

function failedKind(res: ProbeExecResult): 'timeout' | 'sign-in' | 'quota' | 'unsupported' | 'unavailable' {
  if (res.timedOut) return 'timeout';
  const combined = `${res.stdout}\n${res.stderr}`;
  if (/authentication required|not signed in|not logged in|sign in (?:with|to)|please (?:log|sign) in|unauthenticated|\b401\b/i.test(combined)) return 'sign-in';
  if (/quota (?:exceeded|exhausted)|rate limit exceeded|resource_exhausted/i.test(combined)) return 'quota';
  if (/usage.*not available.*api key|quota.*not supported|does not support.*usage/i.test(combined)) return 'unsupported';
  return 'unavailable';
}
function hint(kind: ReturnType<typeof failedKind>) {
  return kind === 'sign-in' ? 'Sign in using the official Antigravity CLI.'
    : kind === 'quota' ? 'Quota exhausted; editing is not verified.'
    : kind === 'timeout' ? 'Antigravity status query timed out.'
    : kind === 'unsupported' ? 'Account quota is not exposed by this CLI authentication mode.'
    : 'Antigravity status query failed; sign-in status unknown.';
}

export async function probeAntigravityRuntime(deps: RegistryProbeDeps = {}, includeAccount = false, signal?: AbortSignal): Promise<AgentProviderStatus> {
  const run: AgyRunner = deps.runner || runAgyReadOnly;
  const bounded = async (bin:string,args:string[],timeout:number):Promise<ProbeExecResult> => {
    if (signal?.aborted) return {stdout:'',stderr:'',code:null};
    try {
      const res = await run(bin,args,Math.min(timeout,TIMEOUT),signal);
      if (signal?.aborted || !outputWithinLimit(res)) return {stdout:'',stderr:'',code:null};
      return res;
    } catch {return {stdout:'',stderr:'',code:null};}
  };
  const base = await probeRuntime(getRuntimeDescriptor('antigravity')!, {...deps, runner:bounded});
  const status: AgentProviderStatus = {...base,turnSupported:false};
  // Version metadata is never arbitrary CLI output.
  status.version = base.version?.match(/(?:^|\b)\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?(?:$|\b)/)?.[0];
  if (base.identityWarning) status.identityWarning = 'Antigravity executable identity could not be fully verified.';
  if (!status.installed || !status.invocable || !status.binaryPath || !status.version || signal?.aborted) return status;
  if (!includeAccount) return {...status,authSummary:'Antigravity detected. Select Check again to query sign-in, models and quota.'};
  const t = deps.probeTimeoutMs ?? TIMEOUT;
  const modelsRes = await bounded(status.binaryPath,['models'],t);
  if (signal?.aborted) return status;
  const models = modelsRes.code === 0 ? parseAgyModels(modelsRes.stdout) : [];
  const usageRes = await bounded(status.binaryPath,['usage','--json'],t);
  if (signal?.aborted) return status;
  const quota = usageRes.code === 0 ? parseAgyQuota(usageRes.stdout) : {recognized:false,rows:[]};
  const modelsFailure = failedKind(modelsRes);
  const usageFailure = failedKind(usageRes);
  const loggedIn = quota.recognized;
  const authKnown = loggedIn || modelsFailure === 'sign-in' || usageFailure === 'sign-in';
  const exhausted = quota.rows.some(row => row.disabled || row.remaining === 0) || modelsFailure === 'quota' || usageFailure === 'quota';
  const quotaSummary = quota.rows.map(row => `${row.group} ${row.window}: ${row.disabled?'unavailable':row.remaining+'%'}${row.reset?' (reset '+row.reset+')':''}`).join(' · ');
  const authSummary = loggedIn
    ? 'Signed in (official quota query)' + (quotaSummary ? ' · '+quotaSummary : ' · Account quota details unavailable') + (exhausted ? ' · Quota limit reached' : '')
    : authKnown ? hint('sign-in') : hint(usageFailure);
  const modelError = models.length ? undefined : modelsRes.code === 0 ? 'No valid model entries returned.' : hint(modelsFailure);
  return {...status, loggedIn,authKnown,configured: loggedIn && models.length > 0,
    models, modelSource:models.length?'discovered':'none',authSummary,
    currentModel: undefined, // No default model is claimed by agy models.
    availability:exhausted || !loggedIn || !models.length ? 'installed':'available',
    discoveryStatus:models.length ? 'ready':'error',
    discoveryError:modelError ?? (exhausted?'Quota limit reached; editing is not verified.': !loggedIn ? hint(usageFailure):undefined),
    turnSupported:false};
}
