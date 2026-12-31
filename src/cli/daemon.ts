import {hasPendingMcpDataWrites} from '../main/mcp/tools';
import type {BackupWriteLease} from '../main/storage/backupWriteLease';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import path from 'node:path';
import { getFfmpegStatus, getCacheDir, type FfmpegStatus } from '../main/engine/ffmpeg';
import { ProjectStore } from '../main/state';
import type { ReviewActivityEntry, ReviewEnvelope } from '../shared/reviewTypes';
import { executeCliCommand, inspectRuntimeEnvironment, resolveDistDir } from './executor';
import { MediaWhitelist, serveNodeRangeFile } from './mediaWhitelist';

export interface DaemonState {
  pid: number;
  host: '127.0.0.1';
  port: number;
  viewToken: string;
  adminToken: string;
  url: string;
  projectPath?: string;
  runtimeDir: string;
  startedAt: number;
}

export interface DaemonStartOptions {
  port?: number;
  runtimeDir?: string;
  projectPath?: string;
  createProjectPath?: string;
  width?: number;
  height?: number;
  fps?: number;
  distDir?: string;
}

const STATIC_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

export function resolveCliRuntimeDir(explicitDir?: string): string {
  if (explicitDir && explicitDir.trim()) {
    const resolved = path.resolve(explicitDir.trim());
    fs.mkdirSync(resolved, { recursive: true });
    return resolved;
  }
  const envDir = process.env.VECTRAIL_CLI_RUNTIME_DIR?.trim();
  if (envDir) {
    const resolved = path.resolve(envDir);
    fs.mkdirSync(resolved, { recursive: true });
    return resolved;
  }
  return getCacheDir('CliRuntime');
}

export function daemonStatePath(runtimeDir: string): string {
  return path.join(runtimeDir, 'daemon.json');
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

export function readDaemonState(runtimeDir: string): DaemonState | undefined {
  const file = daemonStatePath(runtimeDir);
  if (!fs.existsSync(file)) return undefined;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as DaemonState;
    if (!parsed || typeof parsed.pid !== 'number' || typeof parsed.port !== 'number') {
      return undefined;
    }
    if (!isPidAlive(parsed.pid)) {
      try {
        fs.unlinkSync(file);
      } catch {
        // ignore stale cleanup failure
      }
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
}

function safeTokenEquals(actual: string | undefined, expected: string): boolean {
  if (!actual || actual.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(actual, 'utf8'), Buffer.from(expected, 'utf8'));
  } catch {
    return false;
  }
}

function extractToken(req: http.IncomingMessage, reqUrl: URL, headerName: string, allowQuery: boolean): string | undefined {
  const custom = req.headers[headerName];
  if (typeof custom === 'string' && custom.trim()) return custom.trim();
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  if (allowQuery) {
    const q = reqUrl.searchParams.get('token');
    if (q && q.trim()) return q.trim();
  }
  return undefined;
}

export class VectrailReviewDaemon {
  readonly store = new ProjectStore();
  readonly whitelist = new MediaWhitelist();
  readonly runtimeDir: string;
  readonly instanceId = crypto.randomUUID();
  readonly viewToken = crypto.randomBytes(24).toString('hex');
  readonly adminToken = crypto.randomBytes(32).toString('hex');
  readonly startedAt = Date.now();
  private readonly distDir?: string;
  private server?: http.Server;
  private sseClients = new Set<http.ServerResponse>();
  private heartbeatTimer?: NodeJS.Timeout;
  private broadcastTimer?: NodeJS.Timeout;
  private writeQueue: Promise<unknown> = Promise.resolve();
  private revision = 1;
  private activitySeq = 0;
  private activity: ReviewActivityEntry[] = [];
  private ffmpegStatus: FfmpegStatus = {
    available: false,
    ffmpegPath: 'ffmpeg',
    ffprobePath: 'ffprobe',
    canWinget: false,
  };
  private lockedProjectFile?: string;
  private unsubStore?: () => void;
  private stopped = false;
  port = 0;

  private readonly dataWriter?:BackupWriteLease;
  constructor(options: { runtimeDir?: string; distDir?: string; dataWriter?:BackupWriteLease } = {}) {
    this.dataWriter=options.dataWriter;
    this.runtimeDir = resolveCliRuntimeDir(options.runtimeDir);
    this.distDir = options.distDir ?? resolveDistDir();
  }

  get reviewUrl(): string {
    return `http://127.0.0.1:${this.port}/?token=${this.viewToken}`;
  }

  getRevision(): number {
    return this.revision;
  }

  private acquireProjectLock(projectPath: string): void {
    const resolved = path.resolve(projectPath);
    const lockPath = `${resolved}.lock`;
    if (this.lockedProjectFile && this.lockedProjectFile !== lockPath) {
      this.releaseProjectLock();
    }
    if (fs.existsSync(lockPath)) {
      try {
        const existing = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { pid?: number; instanceId?: string };
        if (
          existing.pid &&
          isPidAlive(existing.pid) &&
          (existing.pid !== process.pid || (existing.instanceId && existing.instanceId !== this.instanceId))
        ) {
          throw new Error(
            `Project "${resolved}" is locked by active Vectrail daemon PID ${existing.pid}. Stop that daemon first.`
          );
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('is locked by active Vectrail daemon')) {
          throw err;
        }
      }
    }
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    fs.writeFileSync(
      lockPath,
      JSON.stringify({ pid: process.pid, instanceId: this.instanceId, port: this.port, startedAt: this.startedAt }, null, 2),
      'utf8'
    );
    this.lockedProjectFile = lockPath;
    this.writeStateFile();
  }

  private releaseProjectLock(): void {
    if (!this.lockedProjectFile) return;
    try {
      if (fs.existsSync(this.lockedProjectFile)) {
        const existing = JSON.parse(fs.readFileSync(this.lockedProjectFile, 'utf8')) as {
          pid?: number;
          instanceId?: string;
        };
        if (existing.pid === process.pid && existing.instanceId === this.instanceId) {
          fs.unlinkSync(this.lockedProjectFile);
        }
      }
    } catch {
      // ignore cleanup error
    }
    this.lockedProjectFile = undefined;
  }

  private writeStateFile(): void {
    if (!this.port || this.stopped) return;
    const state: DaemonState = {
      pid: process.pid,
      host: '127.0.0.1',
      port: this.port,
      viewToken: this.viewToken,
      adminToken: this.adminToken,
      url: this.reviewUrl,
      ...(this.store.filePath ? { projectPath: this.store.filePath } : {}),
      runtimeDir: this.runtimeDir,
      startedAt: this.startedAt,
    };
    fs.mkdirSync(this.runtimeDir, { recursive: true });
    fs.writeFileSync(daemonStatePath(this.runtimeDir), JSON.stringify(state, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
  }

  private removeStateFile(): void {
    const file = daemonStatePath(this.runtimeDir);
    try {
      if (fs.existsSync(file)) {
        const data = JSON.parse(fs.readFileSync(file, 'utf8')) as { pid?: number };
        if (data.pid === process.pid) fs.unlinkSync(file);
      }
    } catch {
      // ignore cleanup error
    }
  }

  buildReviewEnvelope(): ReviewEnvelope {
    const sanitized = this.whitelist.sanitizeSnapshot(this.store.snapshot());
    return {
      revision: this.revision,
      serverTime: Date.now(),
      projectTitle: sanitized.title,
      projectFileName: sanitized.filePath,
      snapshot: sanitized,
      activity: this.activity,
      ffmpeg: this.ffmpegStatus,
    };
  }

  private recordActivity(entry: Omit<ReviewActivityEntry, 'id' | 'revision' | 'timestamp'>): void {
    this.activity = [
      {
        id: `cli-act-${++this.activitySeq}-${Date.now()}`,
        revision: this.revision,
        timestamp: Date.now(),
        ...entry,
      },
      ...this.activity,
    ].slice(0, 60);
  }

  private scheduleBroadcast(): void {
    if (this.stopped || this.sseClients.size === 0) return;
    if (this.broadcastTimer) return;
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = undefined;
      this.flushBroadcast();
    }, 16);
  }

  private flushBroadcast(): void {
    if (this.stopped || this.sseClients.size === 0) return;
    const payload = `event: snapshot\ndata: ${JSON.stringify(this.buildReviewEnvelope())}\n\n`;
    for (const client of [...this.sseClients]) {
      if (client.writableEnded || client.destroyed) {
        this.sseClients.delete(client);
        continue;
      }
      try {
        client.write(payload);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }

  private enqueueWrite<T>(fn: () => Promise<T>): Promise<T> {
    if(this.stopped)return Promise.reject(Error('CLI daemon is shutting down.'));
    const release=this.dataWriter?.enter();
    const next = this.writeQueue.then(fn, fn).finally(()=>release?.());
    this.writeQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async start(options: DaemonStartOptions = {}): Promise<DaemonState> {
    if (this.server) {
      throw new Error('Daemon already started.');
    }
    this.ffmpegStatus = await getFfmpegStatus();

    if (options.projectPath) {
      const resolved = path.resolve(options.projectPath);
      if (!fs.existsSync(resolved)) {
        throw new Error(`Project file not found: ${resolved}`);
      }
      this.acquireProjectLock(resolved);
      this.store.openFromFile(resolved);
      await this.store.waitForIdle();
    } else if (options.createProjectPath) {
      const raw = path.resolve(options.createProjectPath);
      const normalized = raw.toLowerCase().endsWith('.vectrail') ? raw : `${raw}.vectrail`;
      this.acquireProjectLock(normalized);
      if (fs.existsSync(normalized)) {
        this.store.openFromFile(normalized);
        await this.store.waitForIdle();
      } else {
        this.store.newProject();
        const explicitWidth = options.width ? Math.round(options.width) : undefined;
        const explicitHeight = options.height ? Math.round(options.height) : undefined;
        if (explicitWidth) this.store.project.width = explicitWidth;
        if (explicitHeight) this.store.project.height = explicitHeight;
        if (options.fps) this.store.project.fps = options.fps;
        // An explicitly requested sequence size must survive the first media
        // import: ProjectStore auto-fits the canvas to an imported video when
        // settingsLocked is false. Mirror the `set_sequence` MCP semantics so
        // `vectrail serve --create --width/--height` keeps the user's intent.
        if (explicitWidth || explicitHeight || options.fps) {
          this.store.project.settingsLocked = true;
        }
        this.store.saveToFile(normalized);
      }
    }

    this.unsubStore = this.store.onChange(() => {
      this.revision += 1;
      this.scheduleBroadcast();
    });

    const srv = http.createServer((req, res) => {
      void this.handleHttp(req, res);
    });

    const listenPort = options.port ?? 0;
    await new Promise<void>((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(listenPort, '127.0.0.1', () => {
        srv.removeListener('error', reject);
        const addr = srv.address() as AddressInfo | null;
        this.port = addr?.port ?? listenPort;
        resolve();
      });
    });

    this.server = srv;
    if (this.store.filePath) {
      this.acquireProjectLock(this.store.filePath);
    }
    this.writeStateFile();

    this.heartbeatTimer = setInterval(() => {
      for (const client of [...this.sseClients]) {
        if (client.writableEnded || client.destroyed) {
          this.sseClients.delete(client);
          continue;
        }
        try {
          client.write(': ping\n\n');
        } catch {
          this.sseClients.delete(client);
        }
      }
    }, 15000);
    this.heartbeatTimer.unref();

    return {
      pid: process.pid,
      host: '127.0.0.1',
      port: this.port,
      viewToken: this.viewToken,
      adminToken: this.adminToken,
      url: this.reviewUrl,
      ...(this.store.filePath ? { projectPath: this.store.filePath } : {}),
      runtimeDir: this.runtimeDir,
      startedAt: this.startedAt,
    };
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    // Prevent new requests and await every admitted queued command before release.
    await this.writeQueue;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }
    if (this.broadcastTimer) {
      clearTimeout(this.broadcastTimer);
      this.broadcastTimer = undefined;
    }
    this.unsubStore?.();
    this.unsubStore = undefined;

    for (const job of this.store.exports.list()) {
      if (job.status === 'running') {
        this.store.exports.cancel(job.id);
      }
    }
    this.store.dispose();
    await this.store.waitForIdle();
    for (const client of [...this.sseClients]) {
      try {
        client.end();
      } catch {
        // ignore SSE close errors
      }
    }
    this.sseClients.clear();

    this.removeStateFile();
    this.releaseProjectLock();

    const srv = this.server;
    this.server = undefined;
    if (srv) {
      await new Promise<void>((resolve) => {
        srv.close(() => resolve());
        const anySrv = srv as http.Server & { closeAllConnections?: () => void };
        anySrv.closeAllConnections?.();
      });
    }
    if(!this.store.hasPendingStorageWrites()&&!hasPendingMcpDataWrites())this.dataWriter?.close();
    else throw Error('CLI background writer still pending; admission retained.');
  }

  private isAllowedHost(hostHeader: string | undefined): boolean {
    if (!hostHeader) return false;
    const lower = hostHeader.trim().toLowerCase();
    return lower === `127.0.0.1:${this.port}` || lower === `localhost:${this.port}`;
  }

  private isAllowedOrigin(originHeader: string | undefined): boolean {
    if (!originHeader) return true;
    const lower = originHeader.trim().toLowerCase();
    return lower === `http://127.0.0.1:${this.port}` || lower === `http://localhost:${this.port}`;
  }

  private sendJson(res: http.ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify(body));
  }

  private serveStaticFile(res: http.ServerResponse, relPath: string): void {
    if (!this.distDir) {
      this.sendJson(res, 503, {
        ok: false,
        error: 'Web review bundle (dist/index.html) not found. Run npm run build first.',
      });
      return;
    }
    const cleanRel = relPath.replace(/^\/+/, '');
    const resolved = path.resolve(this.distDir, cleanRel);
    const base = path.resolve(this.distDir);
    if (resolved !== base && !resolved.startsWith(`${base}${path.sep}`)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    const mime = STATIC_MIME_TYPES[ext] ?? 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      ...(ext === '.html' ? { 'Cache-Control': 'no-store' } : { 'Cache-Control': 'public, max-age=3600' }),
    });
    fs.createReadStream(resolved).pipe(res);
  }

  private async readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
      const buf = chunk as Buffer;
      total += buf.length;
      if (total > 4 * 1024 * 1024) {
        throw new Error('Request payload too large.');
      }
      chunks.push(buf);
    }
    const raw = Buffer.concat(chunks).toString('utf8').trim();
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, unknown>;
  }

  private async handleHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (!this.isAllowedHost(req.headers.host)) {
      this.sendJson(res, 403, { ok: false, error: 'Forbidden host header' });
      return;
    }
    if (!this.isAllowedOrigin(req.headers.origin)) {
      this.sendJson(res, 403, { ok: false, error: 'Forbidden cross-origin request' });
      return;
    }

    const reqUrl = new URL(req.url ?? '/', `http://127.0.0.1:${this.port}`);
    const pathname = reqUrl.pathname;

    if (req.method === 'GET' && pathname === '/health') {
      this.sendJson(res, 200, {
        ok: true,
        pid: process.pid,
        port: this.port,
        revision: this.revision,
      });
      return;
    }

    if (req.method === 'GET' && pathname.startsWith('/assets/')) {
      this.serveStaticFile(res, pathname);
      return;
    }

    // CLI admin endpoints — never accessible with viewToken
    if (pathname.startsWith('/api/cli/')) {
      const token = extractToken(req, reqUrl, 'x-vectrail-admin-token', false);
      if (!safeTokenEquals(token, this.adminToken)) {
        this.sendJson(res, 401, { ok: false, error: 'Unauthorized CLI admin token' });
        return;
      }
      if (req.method === 'GET' && pathname === '/api/cli/status') {
        const env = await inspectRuntimeEnvironment();
        this.sendJson(res, 200, {
          ok: true,
          running: true,
          pid: process.pid,
          port: this.port,
          url: this.reviewUrl,
          projectPath: this.store.filePath ?? null,
          title: this.store.title,
          isDirty: this.store.isDirty,
          revision: this.revision,
          sseClients: this.sseClients.size,
          env,
        });
        return;
      }
      if (req.method === 'POST' && pathname === '/api/cli/shutdown') {
        this.sendJson(res, 200, { ok: true, stoppingPid: process.pid });
        setTimeout(() => {
          void this.stop().then(()=>process.exit(0),()=>process.exit(1));
        }, 30);
        return;
      }
      if (req.method === 'POST' && pathname === '/api/cli/exec') {
        try {
          const body = await this.readJsonBody(req);
          const command = String(body.command ?? '').trim();
          const params = (body.params && typeof body.params === 'object' ? body.params : {}) as Record<string, unknown>;
          if (!command) {
            this.sendJson(res, 400, { ok: false, error: 'command is required' });
            return;
          }
          const result = await this.enqueueWrite(async () => {
            const resExec = await executeCliCommand(
              {
                store: this.store,
                getRevision: () => this.revision,
                getReviewUrl: () => this.reviewUrl,
                onBeforeBindProject: (targetPath) => {
                  this.whitelist.reset();
                  if (targetPath) this.acquireProjectLock(targetPath);
                },
                onProjectBound: (targetPath) => this.acquireProjectLock(targetPath),
              },
              command,
              params
            );
            if (resExec.activity) {
              this.revision += 1;
              this.recordActivity({
                actor: 'CLI',
                command: resExec.activity.command,
                summary: resExec.activity.summary,
                status: 'done',
                clipId: resExec.activity.clipId,
              });
              this.flushBroadcast();
            }
            return resExec;
          });
          this.sendJson(res, 200, { ok: true, ...result.data });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          this.revision += 1;
          this.recordActivity({
            actor: 'CLI',
            command: 'error',
            summary: message.slice(0, 140),
            status: 'error',
          });
          this.flushBroadcast();
          this.sendJson(res, 400, { ok: false, error: message, revision: this.revision });
        }
        return;
      }
      this.sendJson(res, 404, { ok: false, error: 'Unknown CLI endpoint' });
      return;
    }

    // Browser read-only review endpoints — require viewToken
    const viewToken = extractToken(req, reqUrl, 'x-vectrail-view-token', true);
    if (!safeTokenEquals(viewToken, this.viewToken)) {
      this.sendJson(res, 403, {
        ok: false,
        error: 'Invalid or missing review session token. Open the URL printed by `vectrail serve`.',
      });
      return;
    }

    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      this.serveStaticFile(res, 'index.html');
      return;
    }

    if (req.method === 'GET' && pathname === '/api/review/snapshot') {
      this.sendJson(res, 200, this.buildReviewEnvelope());
      return;
    }

    if (req.method === 'GET' && pathname === '/api/review/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        'X-Content-Type-Options': 'nosniff',
      });
      this.sseClients.add(res);
      res.write(`event: snapshot\ndata: ${JSON.stringify(this.buildReviewEnvelope())}\n\n`);
      req.on('close', () => {
        this.sseClients.delete(res);
      });
      return;
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/api/media/')) {
      const id = pathname.slice('/api/media/'.length);
      const filePath = this.whitelist.resolveMedia(id);
      if (!filePath) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Media not in active project whitelist');
        return;
      }
      serveNodeRangeFile(req, res, filePath);
      return;
    }

    if (req.method === 'GET' && pathname.startsWith('/api/lut/')) {
      const id = pathname.slice('/api/lut/'.length);
      const filePath = this.whitelist.resolveLut(id);
      if (!filePath) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('LUT not in active project whitelist');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'private, max-age=60',
        'X-Content-Type-Options': 'nosniff',
      });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    this.sendJson(res, 404, { ok: false, error: 'Not found' });
  }
}
