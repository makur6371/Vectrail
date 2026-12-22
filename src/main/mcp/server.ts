import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { AddressInfo } from 'node:net';
import { ProjectStore } from '../state';
import { getCacheDir } from '../engine/ffmpeg';
import { getVectrailVersion } from '../version';
import { ExternalMcpActivityEvent } from '../../shared/types';
import { callMCPTool, MCP_INSTRUCTIONS, MCP_TOOL_DEFINITIONS } from './tools';
import { readMcpBatchFailure } from './batchOutcome';

export const MCP_DEFAULT_PORT = 47920;

export function runtimePortFile(): string {
  return path.join(getCacheDir('Runtime'), 'mcp-port.json');
}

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
  const src = findBridgeScript();
  const dest = path.join(getCacheDir('Runtime'), 'vectrail-mcp-bridge.js');
  try {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, dest);
      return dest;
    }
    // In unbuilt test/dev runs (before `npm run build`), transpile bridge.ts into the Runtime bridge path.
    const tsCandidates = [
      path.resolve(__dirname, './bridge.ts'),
      path.resolve(process.cwd(), 'src/main/mcp/bridge.ts'),
    ];
    const tsSrc = tsCandidates.find((p) => fs.existsSync(p));
    if (tsSrc) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const ts = require('typescript') as typeof import('typescript');
      const raw = fs.readFileSync(tsSrc, 'utf8');
      const compiled = ts.transpileModule(raw, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          esModuleInterop: true,
        },
      });
      fs.writeFileSync(dest, compiled.outputText, 'utf8');
      return dest;
    }
  } catch {
    // fall back to source path if copy fails
  }
  return fs.existsSync(dest) ? dest : src;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface MCPClientInfo {
  id: string;
  name: string;
  lastSeen: number;
}

export class MCPServer {
  private server?: http.Server;
  private store: ProjectStore;
  private onStatusChange?: () => void;
  private onExternalTool?: (ev: ExternalMcpActivityEvent) => void;
  private magicDraft?: {
    store: ProjectStore;
    onTool?: (
      name: string,
      args: Record<string, unknown>,
      draftStore: ProjectStore,
      resultText: string,
      isError: boolean
    ) => void;
  };
  running = false;
  listeningPort?: number;
  problem?: string;
  clients = new Map<string, MCPClientInfo>();
  enabled = true;

  constructor(store: ProjectStore, onStatusChange?: () => void) {
    this.store = store;
    this.onStatusChange = onStatusChange;
  }

  setMagicDraft(
    draftStore?: ProjectStore,
    onTool?: (
      name: string,
      args: Record<string, unknown>,
      draftStore: ProjectStore,
      resultText: string,
      isError: boolean
    ) => void
  ): void {
    this.magicDraft = draftStore ? { store: draftStore, onTool } : undefined;
  }

  setExternalToolListener(cb?: (ev: ExternalMcpActivityEvent) => void): void {
    this.onExternalTool = cb;
  }

  get endpoint(): string {
    return `http://127.0.0.1:${this.listeningPort ?? MCP_DEFAULT_PORT}/mcp`;
  }

  start(port = MCP_DEFAULT_PORT): void {
    if (this.server || !this.enabled) return;
    ensureRuntimeBridgeScript();
    const srv = http.createServer((req, res) => {
      void this.handleHttp(req, res);
    });
    srv.on('error', (err: NodeJS.ErrnoException) => {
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
    srv.listen(port, '127.0.0.1', () => {
      const addr = srv.address() as AddressInfo | null;
      this.listeningPort = addr?.port ?? port;
      this.running = true;
      if (port === MCP_DEFAULT_PORT) this.problem = undefined;
      ensureRuntimeBridgeScript();
      try {
        fs.writeFileSync(
          runtimePortFile(),
          JSON.stringify({ port: this.listeningPort, pid: process.pid }),
          'utf8'
        );
      } catch {
        // ignore runtime file write errors
      }
      this.onStatusChange?.();
    });
    this.server = srv;
  }

  stop(): void {
    if (!this.server) return;
    this.server.close();
    this.server = undefined;
    this.running = false;
    this.listeningPort = undefined;
    try {
      const pf = runtimePortFile();
      if (fs.existsSync(pf)) {
        const data = JSON.parse(fs.readFileSync(pf, 'utf8')) as { pid?: number };
        if (data.pid === process.pid) fs.unlinkSync(pf);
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
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Mcp-Session-Id, X-Vectrail-Client, X-Editroom-Client');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, port: this.listeningPort, tools: MCP_TOOL_DEFINITIONS.length }));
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
    const response = await this.handleRpc(rpc, clientHeader);
    if (response === null) {
      res.writeHead(202);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(response));
  }

  async handleRpc(rpc: JsonRpcRequest, fallbackClient = ''): Promise<Record<string, unknown> | null> {
    const id = rpc.id ?? null;
    const method = rpc.method ?? '';
    const params = rpc.params ?? {};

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
        result: { tools: MCP_TOOL_DEFINITIONS },
      };
    }

    if (method === 'tools/call') {
      const name = String(params.name ?? '');
      const args = (params.arguments as Record<string, unknown> | undefined) ?? {};
      const clientName = fallbackClient || [...this.clients.values()].pop()?.name || 'Agent';
      this.clients.set(clientName, { id: clientName, name: clientName, lastSeen: Date.now() });
      this.onStatusChange?.();
      try {
        const activeStore = this.magicDraft?.store ?? this.store;
        const content = await callMCPTool(name, args, activeStore, clientName);
        const resultText = content
          .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
          .map((c) => c.text)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        const batchFailure = readMcpBatchFailure(name, resultText);
        const isError = batchFailure !== null;
        if (this.magicDraft) {
          this.magicDraft.onTool?.(name, args, activeStore, batchFailure ?? resultText, isError);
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
        if (this.magicDraft) {
          this.magicDraft.onTool?.(name, args, this.magicDraft.store, msg, true);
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
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }
}
