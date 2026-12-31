import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FFMPEG_BIN, FFPROBE_BIN } from '../src/main/engine/ffmpeg';
import { VectrailReviewDaemon } from '../src/cli/daemon';
import type { ReviewEnvelope } from '../src/shared/reviewTypes';

const execFileAsync = promisify(execFile);

function requestRaw(
  port: number,
  method: string,
  reqPath: string,
  headers: Record<string, string> = {},
  body?: unknown
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : undefined;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: {
          Host: `127.0.0.1:${port}`,
          ...headers,
          ...(payload
            ? {
                'Content-Type': 'application/json',
                'Content-Length': String(payload.byteLength),
              }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 500,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe('Vectrail v1.4 CLI Daemon, Security & Live SSE Review', () => {
  let tmpDir: string;
  let prevCacheDir: string | undefined;
  let sampleVideo: string;
  let projectPath: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-cli-test-'));
    prevCacheDir = process.env.VECTRAIL_CACHE_DIR;
    process.env.VECTRAIL_CACHE_DIR = path.join(tmpDir, 'cache');
    sampleVideo = path.join(tmpDir, 'copyright-free-testsrc.mp4');
    projectPath = path.join(tmpDir, 'demo-project.vectrail');

    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=640x360:rate=24:duration=3',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000:duration=3',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        sampleVideo,
      ],
      { windowsHide: true, timeout: 30000 }
    );
  }, 45000);

  afterAll(() => {
    if (prevCacheDir === undefined) delete process.env.VECTRAIL_CACHE_DIR;
    else process.env.VECTRAIL_CACHE_DIR = prevCacheDir;
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('enforces dual tokens, Origin check, media whitelist, single-writer lock, SSE sync, export, and undo', async () => {
    const runtimeDir = path.join(tmpDir, 'runtime');
    const daemon = new VectrailReviewDaemon({ runtimeDir });
    const state = await daemon.start({ createProjectPath: projectPath, port: 0 });
    expect(state.host).toBe('127.0.0.1');
    expect(state.port).toBeGreaterThan(0);
    expect(state.viewToken).not.toBe(state.adminToken);

    // 1. Security checks: missing/wrong token, Origin block, viewToken cannot call admin CLI routes
    const noToken = await requestRaw(state.port, 'GET', '/api/review/snapshot');
    expect(noToken.status).toBe(403);

    const badHost = await requestRaw(state.port, 'GET', `/api/review/snapshot?token=${state.viewToken}`, {
      Host: 'evil.example.com:80',
    });
    expect(badHost.status).toBe(403);

    const badOrigin = await requestRaw(state.port, 'GET', `/api/review/snapshot?token=${state.viewToken}`, {
      Origin: 'https://evil.example.com',
    });
    expect(badOrigin.status).toBe(403);

    const viewOnAdmin = await requestRaw(
      state.port,
      'POST',
      '/api/cli/exec',
      { 'X-Vectrail-Admin-Token': state.viewToken },
      { command: 'help', params: {} }
    );
    expect(viewOnAdmin.status).toBe(401);

    const arbitraryMedia = await requestRaw(
      state.port,
      'GET',
      `/api/media/..%2F..%2Fpackage.json?token=${state.viewToken}`
    );
    expect(arbitraryMedia.status).toBe(404);

    // 2. Connect SSE stream and collect live snapshots without refreshing
    const sseEvents: ReviewEnvelope[] = [];
    const sseReq = http.request({
      hostname: '127.0.0.1',
      port: state.port,
      path: `/api/review/events?token=${state.viewToken}`,
      method: 'GET',
      headers: { Host: `127.0.0.1:${state.port}` },
    });
    let sseBuf = '';
    const sseConnected = new Promise<void>((resolve) => {
      sseReq.on('response', (res) => {
        expect(res.statusCode).toBe(200);
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          sseBuf += chunk;
          let idx: number;
          while ((idx = sseBuf.indexOf('\n\n')) !== -1) {
            const block = sseBuf.slice(0, idx);
            sseBuf = sseBuf.slice(idx + 2);
            const dataLine = block
              .split('\n')
              .find((l) => l.startsWith('data: '));
            if (dataLine) {
              sseEvents.push(JSON.parse(dataLine.slice(6)) as ReviewEnvelope);
              resolve();
            }
          }
        });
      });
    });
    sseReq.end();
    await sseConnected;
    expect(sseEvents.length).toBeGreaterThanOrEqual(1);

    const execCli = async (command: string, params: Record<string, unknown> = {}) => {
      const r = await requestRaw(
        state.port,
        'POST',
        '/api/cli/exec',
        { 'X-Vectrail-Admin-Token': state.adminToken },
        { command, params }
      );
      const json = JSON.parse(r.body) as Record<string, unknown>;
      expect(r.status, JSON.stringify(json)).toBe(200);
      expect(json.ok).toBe(true);
      return json;
    };

    // 3. Import media & add clip & split clip & apply editing resource
    const imp = await execCli('import', { paths: [sampleVideo] });
    const imported = (imp.result as { imported: Array<{ id: string }> }).imported;
    expect(imported.length).toBe(1);
    const assetId = imported[0].id;

    const placed = await execCli('apply', {
      mode: 'tool',
      tool: 'add_clip',
      args: { asset_id: assetId, start: 0, track: 'V1' },
    });
    const placedClips = (placed.result as { added: Array<{ id: string; kind: string }> }).added;
    const vClipId = placedClips.find((c) => c.kind !== 'audio')!.id;

    await execCli('cut', { clipId: vClipId, time: 1.5 });

    // 2.0 factual resources require actual evidence, including the HTTP daemon.
    const beforeResource = JSON.parse((await requestRaw(state.port, 'GET', `/api/review/snapshot?token=${state.viewToken}`)).body) as ReviewEnvelope;
    const firstHalf = beforeResource.snapshot.project.clips.find(c => c.id === vClipId)!;
    const originalAsset = beforeResource.snapshot.project.assets.find(a => a.id === assetId)!;
    expect(firstHalf.duration).toBeCloseTo(1.5, 1);
    expect(originalAsset.duration).toBeCloseTo(3, 1);
    const percent = Math.round(firstHalf.duration / originalAsset.duration * 100);
    expect(percent).toBe(50);
    const parameters = { title: 'Synthetic split progress', subtitle: `${percent}% | First half of synthetic fixture`, duration: 1.5, themeId: 'telemetry' };
    const rejected = await requestRaw(state.port, 'POST', '/api/cli/exec', { 'X-Vectrail-Admin-Token': state.adminToken },
      { command: 'apply', params: { mode: 'resource', resourceId: 'od_edu_stat', start: 1.5, parameters } });
    expect(rejected.status).toBe(400);
    expect(JSON.parse(rejected.body).error).toMatch(/Evidence required/);
    const afterRejection = JSON.parse((await requestRaw(state.port, 'GET', `/api/review/snapshot?token=${state.viewToken}`)).body) as ReviewEnvelope;
    expect(afterRejection.snapshot.project).toEqual(beforeResource.snapshot.project);
    // The daemon intentionally increments event revision to publish a rejected-command receipt; no edit or undo state changes.
    expect(afterRejection.snapshot.canUndo).toBe(beforeResource.snapshot.canUndo);
    expect(afterRejection.snapshot.canRedo).toBe(beforeResource.snapshot.canRedo);
    expect(afterRejection.activity).toEqual(expect.arrayContaining([expect.objectContaining({command:'error',status:'error',summary:expect.stringMatching(/Evidence required/)})]));
    const refs = [{ kind: 'asset', ref: assetId }, { kind: 'clip', ref: vClipId }];
    const applied = await execCli('apply', { mode: 'tool', tool: 'apply_editing_resource',
      args: { resource_id: 'od_edu_stat', start: 1.5, parameters, evidence_refs: refs } });
    expect(applied.result).toMatchObject({ ok: true, project_changed: true, declared_evidence_refs: refs, evidence_status: expect.stringMatching(/not independently verified/) });

    // Wait briefly for SSE flush
    await new Promise((r) => setTimeout(r, 120));
    const latest = sseEvents[sseEvents.length - 1];
    expect(latest.revision).toBeGreaterThan(sseEvents[0].revision);
    // Browser snapshot sanitizes local file paths into vectrail-asset:// opaque tokens
    expect(latest.snapshot.project.assets[0].path.startsWith('vectrail-asset://')).toBe(true);
    expect(latest.snapshot.filePath).toBe('demo-project.vectrail');

    // Test Range streaming of whitelisted media asset
    const assetUri = latest.snapshot.project.assets[0].path;
    const assetMediaId = assetUri.replace('vectrail-asset://', '');
    const rangeRes = await requestRaw(state.port, 'GET', `/api/media/${assetMediaId}?token=${state.viewToken}`, {
      Range: 'bytes=0-127',
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers['accept-ranges']).toBe('bytes');

    // 4. Verify undo reverts the last edit cleanly
    const beforeUndoClips = latest.snapshot.project.clips.length;
    const undone = await execCli('undo', { steps: 1 });
    expect(undone.clipCount as number).toBeLessThan(beforeUndoClips);

    // 5. Save and export MP4 via FFmpeg, then ffprobe output
    await execCli('save', { path: projectPath });
    expect(fs.existsSync(projectPath)).toBe(true);

    const outMp4 = path.join(tmpDir, 'cli-export.mp4');
    const exp = await execCli('export', { out: outMp4, wait: true, quality: 'web', height: 360 });
    expect(fs.existsSync(outMp4)).toBe(true);
    const probe = exp.probe as { durationSec?: number; streams?: Array<{ type: string }> };
    expect(probe.durationSec).toBeGreaterThan(2);
    expect(probe.streams?.some((s) => s.type === 'video')).toBe(true);

    // Confirm ffprobe directly
    const { stdout: ffprobeOut } = await execFileAsync(FFPROBE_BIN, [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'json',
      outMp4,
    ]);
    expect(Number(JSON.parse(ffprobeOut).format.duration)).toBeGreaterThan(2);

    // 6. Verify single-writer project lock prevents second daemon on same file
    const secondDaemon = new VectrailReviewDaemon({ runtimeDir: path.join(tmpDir, 'runtime2') });
    await expect(secondDaemon.start({ projectPath, port: 0 })).rejects.toThrow(/locked by active Vectrail daemon/i);

    // 7. Switching to a new project invalidates previous project's whitelisted media handles
    await execCli('new', {});
    const staleMediaRes = await requestRaw(state.port, 'GET', `/api/media/${assetMediaId}?token=${state.viewToken}`);
    expect(staleMediaRes.status).toBe(404);

    sseReq.destroy();
    await daemon.stop();
    // Lock should be released after stop
    expect(fs.existsSync(`${projectPath}.lock`)).toBe(false);
  }, 120000);
});
