import { ChildProcess, spawn, execFile } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentProviderStatus } from '../../shared/agentTypes';
import { getRuntimeDescriptor } from '../../shared/agentRuntimes';
import {
  getMcpStdioTarget,
  resolveWinCliCommand,
} from './agentConnect';
import { resolveRuntimeBinary } from './agentResolver';
import { probeRuntime } from './agentRegistry';
import type { AdapterTurnRequest, AdapterTurnResult, CliRuntimeAdapter } from './cliAdapters';
import { OpenCodeTextEvents } from './opencodeEvents';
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

    const runtimeEnv:NodeJS.ProcessEnv={
      ...process.env, OPENCODE_CONFIG_CONTENT:configJson,
      ...(isolated ? { XDG_DATA_HOME:xdgDir('data'), XDG_STATE_HOME:xdgDir('state'), XDG_CACHE_HOME:xdgDir('cache'), XDG_CONFIG_HOME:xdgDir('config') } : {}),
    };
    return new Promise<AdapterTurnResult>((resolve) => {
      const resolved = resolveWinCliCommand(cli, args, 'claude');
      const proc: ChildProcess = spawn(resolved.bin, resolved.args, {
        cwd: workDir,
        windowsHide: true,
        shell: resolved.shell,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: runtimeEnv,
      });

      const decoder=new StringDecoder('utf8');
      let lineBuf = '';
      let resolvedModel = req.model;
      const events=new OpenCodeTextEvents(req.callbacks,req.externalSessionId);
      let closing=false;
      let outputTooLarge=false;
      let explainedVerification=false;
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
        finish({ ok: false, cancelled: true, externalSessionId: events.sessionID, resolvedModel, summary: 'Stopped.' });
      };

      if (req.signal.aborted) {
        onAbort();
        return;
      }
      req.signal.addEventListener('abort', onAbort, { once: true });

      const handleObj = (obj: Record<string, unknown>) => {
        if (settled || req.signal.aborted || !obj || typeof obj!=='object') return;
        // A structured runtime error may omit a session ID on startup.
        if (obj.type==='error' && !obj.sessionID) {
          const error=(obj.error??{}) as Record<string,unknown>;
          lastError=String((error.data as Record<string,unknown>|undefined)?.message||error.message||error.name||'OpenCode error').slice(0,400);
          return;
        }
        if(!events.acceptSession(obj))return;
        const properties=(obj.properties??{}) as Record<string,unknown>;
        const part=(obj.part??properties.part??{}) as Record<string,unknown>;
        if(obj.type==='message.updated'){
          events.observeOwner((properties.info??obj.info??{}) as Record<string,unknown>);
          return;
        }
        if(obj.type==='text'||obj.type==='message.part.updated'&&part.type==='text'){
          const message=(obj.message??{}) as Record<string,unknown>;
          events.observeText(part,(obj.info??message.info) as Record<string,unknown>|undefined);
          if(!explainedVerification&&events.needsVerification()){
            explainedVerification=true;
            req.callbacks.onStage?.('thinking','Receiving OpenCode reply; checking message ownership before display');
          }
          return;
        }
        if(obj.type==='message.part.delta'&&properties.field==='text'){
          events.observeDelta(properties.partID,properties.messageID,properties.delta);return;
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
          lastError = String(data.message || errObj.message || errObj.name || 'OpenCode error').slice(0,400);
        }
      };

      const handleLine=(l:string)=>{
        if(!l.trim()||settled)return;
        try{handleObj(JSON.parse(l) as Record<string,unknown>)}catch{/* runtime chatter is not a reply */}
      };
      proc.stdout?.on('data', (chunk: Buffer) => {
        if(settled||outputTooLarge)return;
        lineBuf+=decoder.write(chunk);
        const lines=lineBuf.split(/\r?\n/);
        lineBuf=lines.pop()??'';
        if(lineBuf.length>2*1024*1024||lines.some(l=>l.length>2*1024*1024)){
          outputTooLarge=true;proc.kill();return;
        }
        for(const l of lines)handleLine(l);
      });
      // Drain stderr without copying arbitrary provider diagnostics or prompt
      // wrappers into the assistant transcript.
      proc.stderr?.on('data',()=>undefined);
      const verifySession=async():Promise<boolean>=>{
        if(!events.sessionID||req.signal.aborted)return false;
        // V1 and V2 document different export spellings. Only query this
        // turn's exact bound session, same local profile, with no prompt.
        // Never persist the exported raw data or copy unrelated messages.
        const exportEnv:NodeJS.ProcessEnv={...runtimeEnv,OPENCODE_CONFIG_CONTENT:JSON.stringify({mcp:{vectrail:{enabled:false}}})};
        delete exportEnv.VECTRAIL_MCP_DRAFT_CAPABILITY_FILE;
        delete exportEnv.VECTRAIL_MCP_PORT;
        // The exporter has the same OpenCode profile but a fresh empty cwd,
        // never the editing run directory that holds its private bridge config.
        let exportDir:string|undefined;
        try{
          exportDir=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-opencode-metadata-'));
          for(const args of [['export',events.sessionID],['session','export',events.sessionID]]){
            if(req.signal.aborted)return false;
            const target=resolveWinCliCommand(cli,args,'claude');
            const output=await new Promise<string|undefined>(r=>{
              try{
                const child=execFile(target.bin,target.args,{cwd:exportDir,env:exportEnv,windowsHide:true,shell:target.shell,timeout:6000,maxBuffer:8*1024*1024,signal:req.signal},(err,stdout)=>r(err?undefined:stdout));
                child.stdin?.end();
              }catch{r(undefined)}
            });
            if(output&&!req.signal.aborted&&events.verifyExport(output))return true;
          }
          return false;
        }catch{return false;}
        finally{if(exportDir)try{fs.rmSync(exportDir,{recursive:true,force:true});}catch{/* non-fatal isolated temporary directory */}}

      };
      proc.on('error', (err) =>
        finish({ ok: false, externalSessionId: events.sessionID, resolvedModel, summary: err.message, error: err.message })
      );
      proc.on('close', async (code) => {
        if(settled||closing)return;closing=true;
        lineBuf+=decoder.end();
        if(lineBuf.trim()&&!outputTooLarge)handleLine(lineBuf);
        if(req.signal.aborted){onAbort();return;}
        if(outputTooLarge||!events.isValid()){
          finish({ok:false,externalSessionId:events.sessionID,resolvedModel,summary:'OpenCode reply metadata or output was invalid. Original session was preserved; no unverified text was shown.'});return;
        }
        if(code!==0||lastError){
          const message=lastError||`OpenCode exited with code ${code??'unknown'}.`;
          finish({ok:false,externalSessionId:events.sessionID,resolvedModel,summary:message,error:message});return;
        }
        if(events.needsVerification()){
          req.callbacks.onStage?.('thinking','Checking OpenCode reply ownership (local session metadata)');
          if(!await verifySession()){
            if(req.signal.aborted){onAbort();return;}
            finish({ok:false,externalSessionId:events.sessionID,resolvedModel,summary:'Could not verify OpenCode reply ownership. Original session was preserved; no unverified text was shown.'});return;
          }
        }
        if(req.signal.aborted){onAbort();return;}
        finish({ok:true,externalSessionId:events.sessionID,resolvedModel,summary:events.assistantText.trim()});
      });
    });
  }
}
