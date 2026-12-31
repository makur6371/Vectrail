import http from 'node:http';
import crypto from 'node:crypto';
import os from 'node:os';
import { isDraftToolAvailable } from './draftSafety';
import fs from 'node:fs';
import path from 'node:path';
import { AddressInfo } from 'node:net';
import { ProjectStore } from '../state';
import { getDurableDataDir } from '../engine/ffmpeg';
import { writeDurableJson } from '../storage/durableJson';
import { getVectrailVersion } from '../version';
import { ExternalMcpActivityEvent } from '../../shared/types';
import { callMCPTool, MCP_INSTRUCTIONS, MCP_TOOL_DEFINITIONS } from './tools';
import { isToolAvailable, pluginIdForTool } from './pluginToolGate';
import { readMcpBatchFailure } from './batchOutcome';

export const MCP_DEFAULT_PORT = 47920;

function runtimeDirectory():string {
  const dir=getDurableDataDir('Runtime'),meta=fs.lstatSync(dir);
  if(!meta.isDirectory()||meta.isSymbolicLink())throw Error('Vectrail Runtime directory is unavailable or linked.');
  return dir;
}
export function runtimePortFile(): string {return path.join(runtimeDirectory(),'mcp-port.json');}

export function findBridgeScript(): string {
  const candidates = [
    path.resolve(__dirname, './bridge.js'),
    path.resolve(__dirname, '../mcp/bridge.js'),
    path.resolve(__dirname, '../../../dist-electron/main/mcp/bridge.js'),
    path.resolve(process.cwd(), 'dist-electron/main/mcp/bridge.js'),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
}

export function ensureRuntimeBridgeScript(): string {
  const src=findBridgeScript(),dest=path.join(runtimeDirectory(),'vectrail-mcp-bridge.js');
  let compiled:Buffer;
  if(fs.existsSync(src))compiled=fs.readFileSync(src);
  else {
    // Development/tests transpile the same standalone source; never return an
    // old copy or an application-internal bridge with a different Runtime.
    const tsSrc=[path.resolve(__dirname,'./bridge.ts'),path.resolve(process.cwd(),'src/main/mcp/bridge.ts')].find(p=>fs.existsSync(p));
    if(!tsSrc)throw Error('Vectrail MCP bridge source is unavailable.');
    const ts=require('typescript') as typeof import('typescript');
    compiled=Buffer.from(ts.transpileModule(fs.readFileSync(tsSrc,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,'utf8');
  }
  try{const old=fs.lstatSync(dest);if(!old.isFile()||old.isSymbolicLink())throw Error('Vectrail MCP bridge path is unsafe.');if(fs.readFileSync(dest).equals(compiled))return dest;}
  catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  const temp=dest+'.tmp-'+process.pid+'-'+crypto.randomBytes(8).toString('hex');let fd:number|undefined;
  try{fd=fs.openSync(temp,'wx',0o600);fs.writeFileSync(fd,compiled);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.renameSync(temp,dest);return dest;}
  finally{if(fd!==undefined)fs.closeSync(fd);try{fs.unlinkSync(temp);}catch{/* only own temporary copy */}}
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface McpDraftCapability {
  readonly token: string;
  /** Only this path goes into child configurations; never the token itself. */
  readonly capabilityFile: string;
}
interface ScopedDraft extends McpDraftCapability {
  store: ProjectStore;
  inFlight: number;
  authenticated: boolean;
  onTool?: (name: string, args: Record<string, unknown>, store: ProjectStore, resultText: string, isError: boolean) => void;
}

export interface MCPClientInfo {
  id: string;
  name: string;
  lastSeen: number;
}

export class MCPServer {
  private enterDataWrite?:()=>()=>void;
  setDataWriteAdmission(enter:()=>()=>void):void {this.enterDataWrite=enter;}
  private pendingListenerStartups=0;
  hasPendingDataWrites():boolean{return Boolean(this.magicDraft||this.liveInFlight||this.pendingListenerStartups);}
  private server?: http.Server;
  private store: ProjectStore;
  private onStatusChange?: () => void;
  private onExternalTool?: (ev: ExternalMcpActivityEvent) => void;
  private magicDraft?: ScopedDraft;
  private liveInFlight = 0;
  private runtimeId?:string;
  running = false;
  listeningPort?: number;
  problem?: string;
  clients = new Map<string, MCPClientInfo>();
  enabled = true;

  constructor(store: ProjectStore, onStatusChange?: () => void) {
    this.store = store;
    this.onStatusChange = onStatusChange;
  }

  setMagicDraft(draftStore: ProjectStore, onTool?: ScopedDraft['onTool']): McpDraftCapability {
    const releaseAdmission=this.enterDataWrite?.();
    try {
    if (!draftStore.isDraft) throw new Error('External Agent edits require an isolated draft store.');
    if (this.magicDraft || this.liveInFlight > 0) throw new Error('Another MCP editing operation is active. Wait for it to finish.');
    const token = crypto.randomBytes(32).toString('hex');
    // The temporary directory is private on POSIX and under the current
    // user's temp directory on Windows. The child only sees the file path.
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-mcp-run-'));
    const capabilityFile = path.join(directory, 'capability');
    try {
      fs.writeFileSync(capabilityFile, token, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    } catch {
      try { fs.rmdirSync(directory); } catch { /* best effort */ }
      throw new Error('Could not prepare the private MCP editing capability.');
    }
    this.magicDraft = { token, capabilityFile, store: draftStore, onTool, inFlight: 0, authenticated: false };
    return { token, capabilityFile };
    } finally {releaseAdmission?.();}
  }

  /** Closing one exact scope cannot accidentally close a later editing turn. */
  closeMagicDraft(token: string): { closed: boolean; inFlight: number; authenticated: boolean } {
    const active = this.magicDraft;
    if (!active || active.token !== token) return { closed: false, inFlight: 0, authenticated: false };
    this.magicDraft = undefined;
    try {
      if (fs.existsSync(active.capabilityFile)) fs.unlinkSync(active.capabilityFile);
      fs.rmdirSync(path.dirname(active.capabilityFile));
    } catch { /* In-memory revocation is authoritative even if cleanup fails. */ }
    return { closed: true, inFlight: active.inFlight, authenticated: active.authenticated };
  }

  setExternalToolListener(cb?: (ev: ExternalMcpActivityEvent) => void): void {
    this.onExternalTool = cb;
  }

  get endpoint(): string {
    return `http://127.0.0.1:${this.listeningPort ?? MCP_DEFAULT_PORT}/mcp`;
  }

  start(port = MCP_DEFAULT_PORT): void {
    if (this.server || !this.enabled) return;
    try{ensureRuntimeBridgeScript();}catch(e){this.problem=e instanceof Error?e.message:String(e);this.onStatusChange?.();return;}
    const srv = http.createServer((req, res) => {
      void this.handleHttp(req, res);
    });
    this.pendingListenerStartups++;
    let startupDone=false;const finishStartup=()=>{if(!startupDone){startupDone=true;this.pendingListenerStartups--;}};
    srv.once('close',finishStartup);
    srv.on('error', (err: NodeJS.ErrnoException) => {
      finishStartup();
      if (err.code === 'EADDRINUSE' && port !== 0) {
        this.server = undefined;
        this.problem = 'Another copy of Vectrail is using port 47920; running on dynamic port.';
        this.start(0);
      } else {
        this.running = false;
        this.problem = err.message;
        this.onStatusChange?.();
      }
    });
    try { srv.listen(port, '127.0.0.1', () => {
      try {
      if(this.server!==srv)return;
      const addr = srv.address() as AddressInfo | null;
      this.listeningPort = addr?.port ?? port;
      this.running = true;
      this.runtimeId=crypto.randomBytes(16).toString('hex');
      if (port === MCP_DEFAULT_PORT) this.problem = undefined;
      try {
        ensureRuntimeBridgeScript();
        writeDurableJson(runtimePortFile(),{port:this.listeningPort,pid:process.pid,runtimeId:this.runtimeId});
      } catch {this.problem='MCP Runtime discovery could not be written safely.';}
      this.onStatusChange?.();
      } finally {finishStartup();}
    }); } catch(e){finishStartup();throw e;}
    this.server = srv;
  }

  stop(): void {
    if (this.magicDraft) this.closeMagicDraft(this.magicDraft.token);
    if (!this.server) return;
    this.server.close();
    this.server = undefined;
    this.running = false;
    this.listeningPort = undefined;
    const stoppedRuntimeId=this.runtimeId;this.runtimeId=undefined;
    try {
      const pf = runtimePortFile();
      if (fs.existsSync(pf)) {
        const meta=fs.lstatSync(pf);if(!meta.isFile()||meta.isSymbolicLink())throw Error('Unsafe Runtime record');
        const data = JSON.parse(fs.readFileSync(pf, 'utf8')) as { pid?: number;runtimeId?:string };
        if (stoppedRuntimeId&&data.pid===process.pid&&data.runtimeId===stoppedRuntimeId) fs.unlinkSync(pf);
      }
    } catch {
      // ignore cleanup error
    }
    this.onStatusChange?.();
  }

  setEnabled(val: boolean): void {
    this.enabled = val;
    if (val) this.start();
    else this.stop();
  }

  private async handleHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    res.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Mcp-Session-Id, X-Vectrail-Client, X-Editroom-Client, X-Vectrail-Draft-Token, X-Vectrail-Runtime-Id');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    const route=req.headers['x-vectrail-runtime-id'];
    if(route!==undefined&&(!this.runtimeId||route!==this.runtimeId)){res.writeHead(409,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'MCP Runtime identity mismatch'}));return;}
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, port: this.listeningPort, runtimeId:this.runtimeId, tools: MCP_TOOL_DEFINITIONS.length }));
      return;
    }
    if (req.method !== 'POST' || !req.url?.startsWith('/mcp')) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    let rpc: JsonRpcRequest;
    try {
      rpc = JSON.parse(raw) as JsonRpcRequest;
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
      return;
    }

    const rawHeader = req.headers['x-vectrail-client'] ?? req.headers['x-editroom-client'];
    const clientHeader = typeof rawHeader === 'string' && rawHeader.trim() ? rawHeader.trim() : '';
    const rawToken = req.headers['x-vectrail-draft-token'];
    // A duplicated/empty malformed header must never become an ordinary
    // tokenless call. Pass an invalid sentinel to the same fail-closed check.
    const token = rawToken === undefined ? undefined : typeof rawToken === 'string' ? rawToken : '';
    const response = await this.handleRpc(rpc, clientHeader, token);
    if (response === null) {
      res.writeHead(202);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(response));
  }

  async handleRpc(rpc: JsonRpcRequest, fallbackClient = '', draftToken?: string): Promise<Record<string, unknown> | null> {
    const id = rpc.id ?? null;
    const method = rpc.method ?? '';
    const params = rpc.params ?? {};
    const active = this.magicDraft;
    const denied = (message: string) => ({ jsonrpc: '2.0', id, error: { code: -32001, message } });
    // Revoked, wrong or malformed capabilities are rejected before any method
    // can inspect/mutate a project. Never fall back to the ordinary live store.
    if (draftToken !== undefined && (!active || !/^[0-9a-f]{64}$/.test(draftToken) ||
        !crypto.timingSafeEqual(Buffer.from(draftToken), Buffer.from(active.token)))) {
      return denied('The editing session capability is invalid or expired.');
    }
    const scopedDraft = draftToken === undefined ? undefined : active;
    if (scopedDraft) scopedDraft.authenticated = true;

    if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
      return null;
    }

    if (method === 'initialize') {
      const clientInfo = (params.clientInfo as { name?: string } | undefined)?.name ?? (fallbackClient || 'Agent');
      const normalized = clientInfo.toLowerCase().includes('claude')
        ? 'Claude'
        : clientInfo.toLowerCase().includes('codex') || clientInfo.toLowerCase().includes('chatgpt')
        ? 'Codex'
        : clientInfo;
      this.clients.set(normalized, { id: normalized, name: normalized, lastSeen: Date.now() });
      this.onStatusChange?.();
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'vectrail', version: getVectrailVersion() },
          instructions: MCP_INSTRUCTIONS,
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        // Both plugin permission and the current transaction capability constrain the tool palette.
        result: { tools: MCP_TOOL_DEFINITIONS.filter((tool) => isToolAvailable(tool.name) && (!scopedDraft || isDraftToolAvailable(tool.name))) },
      };
    }

    if (method === 'tools/call') {
      if (active && !scopedDraft) return denied('An editing transaction is active. Ordinary MCP calls are paused until it ends.');
      if (scopedDraft && scopedDraft.inFlight > 0) return denied('Another tool is executing in this editing transaction. Wait and retry.');
      const name = String(params.name ?? '');
      const args = (params.arguments as Record<string, unknown> | undefined) ?? {};
      // Real enforcement: a disabled plugin's tool cannot be executed at all.
      if (!isToolAvailable(name)) {
        const owner = pluginIdForTool(name);
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32601,
            message: `The "${name}" tool is unavailable because the "${owner}" plugin is disabled. Enable it in the plugin center first.`,
          },
        };
      }
      const clientName = fallbackClient || [...this.clients.values()].pop()?.name || 'Agent';
      this.clients.set(clientName, { id: clientName, name: clientName, lastSeen: Date.now() });
      this.onStatusChange?.();
      let releaseAdmission:(()=>void)|undefined;
      try {releaseAdmission=this.enterDataWrite?.();} catch(e){return denied(e instanceof Error?e.message:String(e));}
      const activeStore = scopedDraft?.store ?? this.store;
      if (scopedDraft) scopedDraft.inFlight++;
      else this.liveInFlight++;
      try {
        const content = await callMCPTool(name, args, activeStore, clientName);
        const resultText = content
          .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
          .map((c) => c.text)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (scopedDraft && this.magicDraft !== scopedDraft) return denied('The editing session has ended.');
        const batchFailure = readMcpBatchFailure(name, resultText);
        const isError = batchFailure !== null;
        if (scopedDraft) {
          scopedDraft.onTool?.(name, args, activeStore, batchFailure ?? resultText, isError);
        } else {
          this.onExternalTool?.({
            id: `ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            timestamp: Date.now(),
            clientName,
            toolName: name,
            detail: (batchFailure ?? resultText).slice(0, 140) || undefined,
            status: isError ? 'error' : 'done',
          });
        }
        return { jsonrpc: '2.0', id, result: { content, isError } };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (scopedDraft && this.magicDraft !== scopedDraft) return denied('The editing session has ended.');
        if (scopedDraft) {
          scopedDraft.onTool?.(name, args, scopedDraft.store, msg, true);
        } else {
          this.onExternalTool?.({
            id: `ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            timestamp: Date.now(),
            clientName,
            toolName: name,
            detail: msg.slice(0, 140),
            status: 'error',
          });
        }
        return {
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: msg }], isError: true },
        };
      } finally {
        if (scopedDraft) scopedDraft.inFlight--;
        else this.liveInFlight--;
        releaseAdmission?.();
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }
}
