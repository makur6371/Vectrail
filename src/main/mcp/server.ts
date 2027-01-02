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
import { callMCPTool, MCP_INSTRUCTIONS, MCP_TOOL_DEFINITIONS,type ScopedBatchStepEvent,type MCPToolDefinition,type MCPContentBlock } from './tools';
import { isToolAvailable, pluginIdForTool } from './pluginToolGate';
import { readMcpBatchFailure } from './batchOutcome';
import {RoleMcpBroker,type RoleMcpRequest,type RoleMcpCapability,type RoleMcpReceipt} from '../magic/roleMcp';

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
interface DraftBatchObservation {
  isCurrent:()=>boolean;
  onStep:(event:ScopedBatchStepEvent,store:ProjectStore)=>void;
}
interface ScopedDraftExtension {definition:MCPToolDefinition;call(args:Record<string,unknown>):Promise<MCPContentBlock[]>}
interface ScopedDraft extends McpDraftCapability {
  extension?:ScopedDraftExtension;
  batch?:DraftBatchObservation;
  store: ProjectStore;
  inFlight: number;
  authenticated: boolean;
  initialized:boolean;
  listedNames?:readonly string[];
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
  private readonly roleBroker=new RoleMcpBroker(()=>this.enterDataWrite?.());
  hasPendingDataWrites():boolean{return Boolean(this.magicDraft||this.roleBroker.hasPending()||this.liveInFlight||this.pendingListenerStartups);}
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

  setMagicDraft(draftStore: ProjectStore, onTool?: ScopedDraft['onTool'],batch?:DraftBatchObservation,extension?:ScopedDraftExtension): McpDraftCapability {
    const releaseAdmission=this.enterDataWrite?.();
    try {
    if (!draftStore.isDraft) throw new Error('External Agent edits require an isolated draft store.');
    if (this.magicDraft || this.roleBroker.hasPending() || this.liveInFlight > 0) throw new Error('Another MCP editing operation is active. Wait for it to finish.');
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
    this.magicDraft = { token, capabilityFile, store: draftStore, onTool,batch,extension, inFlight: 0, authenticated: false,initialized:false };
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

  /** Main-only role grants. User/model callers never have an IPC for this.
   * Specialists may consult while the existing director draft remains its
   * sole writer; Home cannot overlap a draft or an ordinary live edit. */
  openRoleScope(request:RoleMcpRequest):RoleMcpCapability{
    if(!this.running||!this.listeningPort||this.liveInFlight>0||
       (request.scope.role==='home'&&(this.magicDraft||this.roleBroker.hasPending())))
      throw Error('The private role connection is unavailable or another editing operation is active.');
    return this.roleBroker.open(request);
  }
  closeRoleScope(token:string,cancelled=false):Promise<RoleMcpReceipt>{return this.roleBroker.close(token,cancelled);}
  /** Observe an actual vendor session's current private MCP handshake. No
   * probing with that token here: a host preflight would fabricate readiness.
   * Only a host-held capability filename is accepted; never read arbitrary paths. */
  currentDraftToolNames(capabilityFile:string):readonly string[]{
    const draft=this.magicDraft;if(!draft||draft.capabilityFile!==capabilityFile||draft.batch&&!draft.batch.isCurrent())throw Error('Current draft capability unavailable');
    return [...MCP_TOOL_DEFINITIONS.filter(t=>isToolAvailable(t.name)&&isDraftToolAvailable(t.name)).map(t=>t.name),...(draft.extension?[draft.extension.definition.name]:[])];
  }
  async verifyScopedMcp(capabilityFile:string,signal:AbortSignal,expectedTools?:readonly string[]):Promise<boolean>{
    const limit=Date.now()+8000;
    const same=(a:readonly string[],b:readonly string[])=>a.length===b.length&&a.every(x=>b.includes(x));
    while(!signal.aborted&&Date.now()<limit){
      const draft=this.magicDraft;
      if(draft?.capabilityFile===capabilityFile){
        if(!this.running||!this.listeningPort||draft.batch&&!draft.batch.isCurrent())return false;
        const current=this.currentDraftToolNames(draft.capabilityFile);
        if(expectedTools&&!same(expectedTools,current))return false;
        if(draft.initialized&&draft.listedNames&&same(draft.listedNames,current))return true;
      }else{
        const role=this.roleBroker.handshake(capabilityFile,expectedTools);
        if(role==='invalid'||!this.running||!this.listeningPort)return false;
        if(role==='ready')return true;
      }
      await new Promise<void>(r=>setTimeout(r,25));
    }
    return false;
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
    this.roleBroker.revokeAll();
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
    const scopedHeader=req.headers['x-vectrail-draft-token'];
    const boundedRole=typeof scopedHeader==='string'&&this.roleBroker.hasToken(scopedHeader);
    let bodyBytes=0;
    for await(const c of req){
      bodyBytes+=(c as Buffer).length;
      if(boundedRole&&bodyBytes>128*1024){
        res.writeHead(413,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'Scoped role request too large'}));return;
      }
      chunks.push(c as Buffer);
    }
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
    // A known role capability is routed before draft or global tools. A
    // revoked role remains denied until drained; unknown token never falls
    // back to public tools (the existing draft check rejects it).
    if(draftToken!==undefined&&this.roleBroker.hasToken(draftToken)){
      const role=await this.roleBroker.route(rpc,draftToken);
      if(role.handled)return role.reply;
    }
    const active = this.magicDraft;
    const denied = (message: string) => ({ jsonrpc: '2.0', id, error: { code: -32001, message } });
    // Revoked, wrong or malformed capabilities are rejected before any method
    // can inspect/mutate a project. Never fall back to the ordinary live store.
    if (draftToken !== undefined && (!active || !/^[0-9a-f]{64}$/.test(draftToken) ||
        !crypto.timingSafeEqual(Buffer.from(draftToken), Buffer.from(active.token)))) {
      return denied('The editing session capability is invalid or expired.');
    }
    const scopedDraft = draftToken === undefined ? undefined : active;
    if(scopedDraft?.batch&&!scopedDraft.batch.isCurrent())return denied('The editing session scope changed.');
    if (scopedDraft) scopedDraft.authenticated = true;

    if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
      return null;
    }

    if (method === 'initialize') {
      if(scopedDraft)scopedDraft.initialized=true;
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
      const tools=[...MCP_TOOL_DEFINITIONS.filter((tool) => isToolAvailable(tool.name) && (!scopedDraft || isDraftToolAvailable(tool.name))),...(scopedDraft?.extension?[scopedDraft.extension.definition]:[])];
      if(scopedDraft?.initialized&&(!scopedDraft.batch||scopedDraft.batch.isCurrent()))scopedDraft.listedNames=tools.map(t=>t.name);
      return {jsonrpc:'2.0',id,result:{tools}};
    }

    if (method === 'tools/call') {
      if ((active || this.roleBroker.hasPending()) && !scopedDraft) return denied('An editing transaction is active. Ordinary MCP calls are paused until it ends.');
      if (scopedDraft && scopedDraft.inFlight > 0) return denied('Another tool is executing in this editing transaction. Wait and retry.');
      const name = String(params.name ?? '');
      const args = (params.arguments as Record<string, unknown> | undefined) ?? {};
      // One host-owned proposal-only extension on this exact director lease.
      // Never register it on the public/live endpoint or inside generic batch.
      if(name==='consult_specialists'){
        if(!scopedDraft?.extension||scopedDraft.extension.definition.name!==name||scopedDraft.batch&&!scopedDraft.batch.isCurrent())return denied('No authorized specialist consultation.');
        scopedDraft.inFlight++;
        try{
          const result=await scopedDraft.extension.call(args);
          if(this.magicDraft!==scopedDraft||scopedDraft.batch&&!scopedDraft.batch.isCurrent())return denied('The editing session has ended.');
          const text=result.filter(b=>b.type==='text').map(b=>(b as {text:string}).text).join('\n');
          scopedDraft.onTool?.(name,args,scopedDraft.store,text,false);
          return {jsonrpc:'2.0',id,result:{content:result,isError:false}};
        }catch{
          if(this.magicDraft===scopedDraft)scopedDraft.onTool?.(name,args,scopedDraft.store,'Specialist consultation refused or unavailable.',true);
          return {jsonrpc:'2.0',id,result:{content:[{type:'text',text:'Specialist consultation not confirmed. No proposal applied.'}],isError:true}};
        }finally{scopedDraft.inFlight--;}
      }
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
        // Exactly one trusted batch ID per admitted private draft invocation.
        // A model cannot submit IDs, targets or events through MCP arguments.
        const batch=name==='run_mcp_batch'&&scopedDraft?{
          batchId:crypto.randomUUID(),
          isCurrent:()=>this.magicDraft===scopedDraft&&(!scopedDraft.batch||scopedDraft.batch.isCurrent()),
          onStep:(event:ScopedBatchStepEvent)=>{
            if(this.magicDraft===scopedDraft&&(!scopedDraft.batch||scopedDraft.batch.isCurrent()))scopedDraft.batch?.onStep(event,activeStore);
          }
        }:undefined;
        const content = await callMCPTool(name, args, activeStore, clientName,batch?{batch}:undefined);
        const resultText = content
          .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
          .map((c) => c.text)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (scopedDraft && (this.magicDraft !== scopedDraft||scopedDraft.batch&&!scopedDraft.batch.isCurrent())) return denied('The editing session has ended.');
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
        if (scopedDraft && (this.magicDraft !== scopedDraft||scopedDraft.batch&&!scopedDraft.batch.isCurrent())) return denied('The editing session has ended.');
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
