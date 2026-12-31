import { providerConnection } from '../providerConnection';
import { boundedWorkHistory } from './workContext';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import readline from 'node:readline';
import { MCP_TOOL_DEFINITIONS, callMCPTool, type MCPToolDefinition, type MCPContentBlock } from '../mcp/tools';
import { ProjectStore } from '../state';
import { isToolAvailable } from '../mcp/pluginToolGate';
import { CloudAiConfig } from '../../shared/types';

// Explicit first-release capability boundary: project-local inspection and
// reversible timeline edits only. No arbitrary file path, external downloads,
// raw HTML execution, shell, project save/export, global UI or paid plugin calls.
const SAFE_TOOL_NAMES = new Set([
  'discover_import_capability','list_plugins','inspect_ffmpeg','get_workspace_preferences',
  'get_project', 'list_media', 'list_looks', 'get_transcript', 'search_media', 'list_skills', 'get_skill',
  'analyze_media', 'detect_silence', 'apply_speech_rhythm', 'plan_talking_head_packaging', 'multicam_switch',
  'list_editing_resources', 'get_editing_resource', 'list_templates', 'get_template', 'audit_cuts',
  'add_clip', 'add_title', 'add_solid', 'set_solid_color', 'move_clip', 'trim_clip', 'split_clip',
  'delete_clips', 'duplicate_clip', 'set_speed', 'set_speed_ramp', 'reverse_clip', 'freeze_frame',
  'detach_audio', 'set_grade', 'set_audio', 'set_transition', 'set_transform', 'set_mask', 'place_broll',
  'place_pip', 'j_cut', 'set_chroma_key', 'set_luma_key', 'set_stabilize', 'set_zoom', 'set_title_style',
  'set_sequence', 'add_track', 'set_track', 'set_marker', 'delete_markers', 'set_in_out', 'set_captions',
  'set_clip_effects', 'apply_editing_resource', 'add_explainer_board', 'add_sfx',
]);
export const nativeAgentTools = () => MCP_TOOL_DEFINITIONS.filter((tool) => SAFE_TOOL_NAMES.has(tool.name) && isToolAvailable(tool.name));

export interface NativeAgentTurn {
  config: CloudAiConfig;
  prompt: string;
  systemPrompt: string;
  allowedNames?: readonly string[];
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  draft: ProjectStore;
  signal: AbortSignal;
  isCurrentProject: () => boolean;
  onDelta?: (text: string) => void;
  onTool?: (event: { id: string; name: string; args: Record<string, unknown>; text?: string; status: 'running' | 'done' | 'error' }) => void;
}
export interface NativeAgentOutcome { ok: boolean; summary: string; cancelled?: boolean }

function runtimeDir(): string {
  const resourcePath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const packaged = resourcePath ? path.join(resourcePath, 'native-agent') : '';
  if (packaged && fs.existsSync(path.join(packaged, 'runtime.json'))) return packaged;
  return path.resolve(__dirname, '../../../resources/native-agent');
}
export function nativeAgentRuntime(): { node: string; worker: string } | undefined {
  const dir = runtimeDir();
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'runtime.json'), 'utf8')) as { platform: string; arch: string; node: string; bundled?: boolean; coreVersion?: string; workerHash?: string; noticeHash?: string };
    const node = path.join(dir, process.platform === 'win32' ? 'node.exe' : 'node');
    const worker = path.join(dir, 'worker.mjs');
    if (meta.platform !== process.platform || meta.arch !== process.arch || !fs.existsSync(node) || !fs.existsSync(worker) ||
        !meta.bundled || meta.coreVersion !== '1.12.0' || !meta.workerHash || createHash('sha256').update(fs.readFileSync(worker)).digest('hex') !== meta.workerHash ||
        !meta.noticeHash || createHash('sha256').update(fs.readFileSync(path.join(dir, 'THIRD_PARTY_NOTICES.txt'))).digest('hex') !== meta.noticeHash) return undefined;
    return { node, worker };
  } catch { return undefined; }
}

/** Start an isolated official Pi Agent Core runtime on the bundled Node. */
export async function runNativeAgent(input: NativeAgentTurn): Promise<NativeAgentOutcome> {
  const tools=nativeAgentTools().filter(tool => !input.allowedNames || input.allowedNames.includes(tool.name));
  return runNativeAgentScope({...input,tools,callTool:async(name,args)=>{
    if(name==='audit_cuts'&&(args.auto_fix||args.auto_fix_fades))throw Error('Automatic cut-wide repair is not allowed; edit the requested clips explicitly.');
    return await callMCPTool(name,name==='list_editing_resources'?{...args,for_agent:true}:args,input.draft,'Vectrail Agent');
  }});
}
/** Main-process-only scoped internal harness. Only trusted domain services may
 * provide tool definitions + handlers, never renderer/model-supplied functions. */
export interface NativeAgentScope extends Omit<NativeAgentTurn,'draft'|'allowedNames'> {
  tools:readonly MCPToolDefinition[];
  callTool:(name:string,args:Record<string,unknown>)=>Promise<MCPContentBlock[]>;
}
export async function runNativeAgentScope(input: NativeAgentScope): Promise<NativeAgentOutcome> {
  const runtime = nativeAgentRuntime();
  if (!runtime) return { ok: false, summary: 'The embedded Agent runtime is missing or built for a different platform. Reinstall the correct Vectrail package.' };
  const key = input.config.apiKey.trim();
  let connection: ReturnType<typeof providerConnection>;
  try { connection=providerConnection(input.config.baseUrl,input.config.protocol,input.config.authKind); }
  catch(err){return {ok:false,summary:err instanceof Error ? err.message:'Invalid API configuration.'};}
  if (!key && connection.authKind!=='none-loopback') return { ok: false, summary: 'Configure the API key in Models & Providers first.' };
  if (key && connection.authKind==='none-loopback') return {ok:false,summary:'No-key mode must not contain a key.'};
  if (key.length>8192 || [...key].some(c=>c.charCodeAt(0)<32 || c.charCodeAt(0)===127)) return {ok:false,summary:'Invalid API credential.'};
  if (input.signal.aborted) return { ok: false, cancelled: true, summary: 'Stopped.' };
  const tools = input.tools;
  const allowed = new Set(tools.map(tool => tool.name));
  const redact = (v: unknown): string => {
    const safe = key ? String(v ?? '').split(key).join('[REDACTED]') : String(v ?? '');
    return safe.length > 16000 ? safe.slice(0, 16000) + '\n[Truncated; request narrower results.]' : safe;
  };
  return await new Promise<NativeAgentOutcome>((resolve) => {
    const env: NodeJS.ProcessEnv = {};
    // Do not inherit unrelated API credentials or Node preload hooks.
    for (const name of ['SystemRoot', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY']) {
      if (process.env[name]) env[name] = process.env[name];
    }
    env.PATH = ''; // Native runtime is fully bundled; no external CLI or global Node lookup.
    const child = spawn(runtime.node, [runtime.worker], { cwd: path.dirname(runtime.worker), windowsHide: true, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const lines = readline.createInterface({ input: child.stdout });
    let finished = false;
    let processing = false;
    let previousFailure: string | undefined;
    let resultChars = 0;
    // A server can deliberately echo a secret across multiple streaming chunks.
    // Hold only a suffix that could be the beginning of the real credential.
    let pendingDelta='';
    const consumeDelta=(chunk:string)=>{
      if(!key){input.onDelta?.(redact(chunk));return;}
      const safe=(pendingDelta+chunk).split(key).join('[REDACTED]');
      let keep=Math.min(key.length-1,safe.length);
      while(keep>0&&!key.startsWith(safe.slice(-keep)))keep--;
      pendingDelta=keep?safe.slice(-keep):'';
      const visible=keep?safe.slice(0,-keep):safe;
      if(visible)input.onDelta?.(redact(visible));
    };
    let timer: NodeJS.Timeout;
    const finish = (out: NativeAgentOutcome) => {
      if (finished) return;
      finished = true;
      if(pendingDelta){input.onDelta?.(redact(pendingDelta));pendingDelta='';}
      clearTimeout(timer);
      input.signal.removeEventListener('abort', abort);
      lines.close();
      child.stdin.end();
      child.kill();
      resolve(out);
    };
    const write = (message: unknown) => {
      if (!finished && !child.stdin.destroyed) child.stdin.write(JSON.stringify(message) + '\n');
    };
    const abort = () => finish({ ok: false, cancelled: true, summary: 'Stopped.' });
    timer = setTimeout(() => finish({ ok: false, summary: 'Native Agent timed out; uncommitted changes were discarded.' }), 5 * 60 * 1000);
    input.signal.addEventListener('abort', abort, { once: true });
    child.on('error', () => finish({ ok: false, summary: 'Embedded Node could not start.' }));
    child.stdin.on('error', () => finish({ ok: false, summary: 'Native Agent worker connection failed.' }));
    child.stderr.resume(); // Never surface raw dependency/provider logs containing credentials.
    child.on('close', () => finish({ ok: false, summary: 'Native Agent exited before completing the request.' }));
    lines.on('line', (line) => {
      if (finished) return;
      let message: { type?: string; id?: string; name?: string; args?: Record<string, unknown>; text?: string; ok?: boolean; summary?: string; cancelled?: boolean };
      try { message = JSON.parse(line); } catch { finish({ ok: false, summary: 'Invalid response from embedded Agent.' }); return; }
      if (message.type === 'delta' && typeof message.text === 'string') consumeDelta(message.text);
      else if (message.type === 'tool_error') {
        if (previousFailure) return;
        previousFailure = redact(message.text);
        input.onTool?.({ id: redact(message.id), name: redact(message.name), args: {}, status: 'error', text: previousFailure });
      } else if (message.type === 'done') {
        if (processing || !input.isCurrentProject()) finish({ ok: false, summary: 'Project changed during Agent turn. Nothing committed.' });
        else finish({ ok: message.ok === true && !previousFailure, summary: previousFailure ?? redact(message.summary), cancelled: message.cancelled });
      } else if (message.type === 'tool') {
        const name = String(message.name ?? ''), id = String(message.id ?? ''), args = message.args ?? {};
        if(key&&(id.includes(key)||name.includes(key)||JSON.stringify(args).includes(key))){
          finish({ok:false,summary:'Provider returned credential material in a tool request. No edit committed.'});return;
        }
        if (processing) { finish({ ok: false, summary: 'Embedded Agent attempted concurrent project mutation.' }); return; }
        processing = true;
        void (async () => {
          let result = '', ok = false;
          input.onTool?.({ id, name, args, status: 'running' });
          try {
            if (previousFailure || input.signal.aborted || !input.isCurrentProject()) throw new Error('Project changed, turn cancelled, or an earlier tool failed.');
            if (!allowed.has(name) || !args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Tool is unavailable in the embedded Agent.');
            const blocks = await input.callTool(name,args);
            if (input.signal.aborted || !input.isCurrentProject()) throw new Error('Project changed or turn cancelled.');
            result = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
            let report: { ok?: boolean; error?: unknown } | undefined;
            try { report = JSON.parse(result); } catch { /* text result */ }
            if (report?.ok === false) throw new Error(String(report.error || 'Tool reported failure.'));
            if (blocks.some((b) => b.type === 'image')) result += '\n[Image bytes omitted: this model route is text-only.]';
            resultChars += Math.min(result.length, 16000);
            if (resultChars > 64000) throw new Error('Native Agent context budget exceeded. Split this edit into smaller requests.');
            ok = true;
          } catch (err) {
            result = redact(err instanceof Error ? err.message : err);
            previousFailure ??= result;
          } finally {
            processing = false;
          }
          if (finished) return;
          const bounded = redact(result);
          input.onTool?.({ id, name, args, text: bounded, status: ok ? 'done' : 'error' });
          write({ type: 'result', id, ok, text: bounded });
        })();
      }
    });
    write({ type: 'run', config: { ...connection, apiKey:key, model: input.config.model }, tools, prompt: input.prompt, history: boundedWorkHistory(input.history ?? []), systemPrompt: input.systemPrompt });
  });
}
