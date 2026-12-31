import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const MCP_DEFAULT_PORT = 47920;

function resolveRuntimeDir(): string {
  const override = process.env.VECTRAIL_CACHE_DIR ?? process.env.EDITROOM_CACHE_DIR;
  if (override) return path.join(override, 'Runtime');
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'Vectrail', 'Runtime');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Vectrail', 'Runtime');
  }
  const xdgData = process.env.XDG_DATA_HOME?.trim() || path.join(os.homedir(), '.local', 'share');
  return path.join(xdgData, 'Vectrail', 'Runtime');
}

function resolveActivePort(explicitPort?: number): number {
  if (explicitPort && explicitPort > 0) return explicitPort;
  const envPort = Number.parseInt(process.env.VECTRAIL_MCP_PORT || process.env.EDITROOM_MCP_PORT || '', 10);
  if (envPort > 0) return envPort;
  try {
    const pf = path.join(resolveRuntimeDir(), 'mcp-port.json');
    if (fs.existsSync(pf)) {
      const info = JSON.parse(fs.readFileSync(pf, 'utf8')) as { port?: number };
      if (info.port && info.port > 0) return info.port;
    }
  } catch {
    // fall back to default
  }
  return MCP_DEFAULT_PORT;
}

function readDraftToken(): string | undefined {
  const file = process.env.VECTRAIL_MCP_DRAFT_CAPABILITY_FILE;
  if (file === undefined) return undefined;
  // Stale or unreadable scoped configuration must never send a tokenless
  // request. The file carries the secret, not CLI flags or global settings.
  try {
    const token = fs.readFileSync(file, 'utf8').trim();
    if (!/^[0-9a-f]{64}$/.test(token)) throw new Error('invalid');
    return token;
  } catch {
    throw new Error('The Vectrail editing session has ended or is unavailable.');
  }
}

function forwardToServer(line: string, port: number): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const token = readDraftToken();
    const data = Buffer.from(line, 'utf8');
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/mcp',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': data.byteLength,
          'X-Vectrail-Client': process.env.VECTRAIL_MCP_CLIENT || process.env.EDITROOM_MCP_CLIENT || 'Codex',
          ...(token ? { 'X-Vectrail-Draft-Token': token } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          if (res.statusCode === 202) resolve(undefined);
          else resolve(Buffer.concat(chunks).toString('utf8'));
        });
      }
    );
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

export function runStdioMcpBridge(port?: number): void {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  let inFlight = 0;
  let stdinClosed = false;
  const maybeExit = () => {
    if (stdinClosed && inFlight === 0) process.exit(0);
  };
  rl.on('close', () => {
    stdinClosed = true;
    maybeExit();
  });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    inFlight++;
    try {
      const reply = await forwardToServer(trimmed, resolveActivePort(port));
      if (reply) process.stdout.write(`${reply}\n`);
    } catch {
      let id: unknown = null;
      try {
        id = (JSON.parse(trimmed) as { id?: unknown }).id ?? null;
      } catch {
        id = null;
      }
      if (id !== null) {
        process.stdout.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            error: {
              code: -32000,
              message: process.env.VECTRAIL_MCP_DRAFT_CAPABILITY_FILE === undefined
                ? 'Vectrail is not running. Launch Vectrail and open a project first.'
                : 'The Vectrail editing session has ended or is unavailable.',
            },
          }) + '\n'
        );
      }
    } finally {
      inFlight--;
      maybeExit();
    }
  });
}

if (require.main === module) {
  const portArg = Number.parseInt(process.env.VECTRAIL_MCP_PORT || process.env.EDITROOM_MCP_PORT || '', 10) || undefined;
  runStdioMcpBridge(portArg);
}
