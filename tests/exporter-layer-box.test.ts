import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildConstantZoomOps, resolveLayerBox } from '../src/main/engine/exporter';
import { FFMPEG_BIN, FFPROBE_BIN } from '../src/main/engine/ffmpeg';
import { MCPServer } from '../src/main/mcp/server';
import { ProjectStore } from '../src/main/state';

const execFileAsync = promisify(execFile);

interface ExportedFrame {
  width: number;
  height: number;
  flatRowRatio: number;
}

async function readFrameFlatness(file: string, atSeconds: number): Promise<ExportedFrame> {
  const { stdout: probeOut } = await execFileAsync(
    FFPROBE_BIN,
    ['-v', 'quiet', '-print_format', 'json', '-show_streams', '-select_streams', 'v:0', file],
    { windowsHide: true, encoding: 'buffer', maxBuffer: 1024 * 1024 * 32 }
  );
  const stream = (JSON.parse(probeOut.toString('utf8')).streams as Array<{ width: number; height: number }>)[0];
  const raw = await execFileAsync(
    FFMPEG_BIN,
    [
      '-v',
      'error',
      '-ss',
      String(atSeconds),
      '-i',
      file,
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-',
    ],
    { windowsHide: true, encoding: 'buffer', maxBuffer: 1024 * 1024 * 64 }
  );
  const bytes = raw.stdout;
  expect(bytes.length).toBe(stream.width * stream.height * 3);

  // A correctly composited frame of a colourful pattern has virtually no flat rows; the broken
  // alphamerge produced exactly those (one flat stripe per broken band).
  let flatRows = 0;
  const rowStart = Math.floor(stream.height * 0.2);
  const rowEnd = Math.ceil(stream.height * 0.8);
  for (let y = rowStart; y < rowEnd; y++) {
    const base = y * stream.width * 3;
    let sum = 0;
    let sumSq = 0;
    for (let x = 0; x < stream.width; x++) {
      const idx = base + x * 3;
      const lum = 0.299 * bytes[idx] + 0.587 * bytes[idx + 1] + 0.114 * bytes[idx + 2];
      sum += lum;
      sumSq += lum * lum;
    }
    const n = stream.width;
    const mean = sum / n;
    const stdDev = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
    if (stdDev < 4) flatRows++;
  }
  return { width: stream.width, height: stream.height, flatRowRatio: flatRows / (rowEnd - rowStart) };
}

/**
 * Regression guard for the "horizontal banding" export defect.
 *
 * The alpha mask and the sticker border are rasterised at the pixel size the clip layer has when
 * it reaches the mask stage. When that size and the layer size were derived from two different
 * formulas, FFmpeg's `alphamerge` rejected the pair and the layer degraded into horizontal
 * stripes. These tests pin both halves of the contract:
 *   1. the animated-zoom chain always ends on a constant output size, and
 *   2. a masked clip with a scale keyframe exports without the alphamerge size mismatch.
 */
describe('Exporter layer box / constant-size zoom', () => {
  let tmpDir: string;
  let landscapePath: string;
  let portraitPath: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-layerbox-'));
    process.env.VECTRAIL_CACHE_DIR = path.join(tmpDir, 'cache');
    landscapePath = path.join(tmpDir, 'landscape.mp4');
    portraitPath = path.join(tmpDir, 'portrait.mp4');
    // testsrc2 gives a colourful, high-frequency pattern — a healthy frame has no flat rows.
    await execFileAsync(
      FFMPEG_BIN,
      ['-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=3', '-pix_fmt', 'yuv420p', landscapePath],
      { windowsHide: true }
    );
    // A portrait source is what exposed the defect: fitted to the canvas it becomes 246x432 while
    // the legacy mask estimate produced 206x360 for the very same clip.
    await execFileAsync(
      FFMPEG_BIN,
      ['-y', '-f', 'lavfi', '-i', 'testsrc2=size=768x1344:rate=30:duration=3', '-pix_fmt', 'yuv420p', portraitPath],
      { windowsHide: true }
    );
  });

  afterAll(() => {
    // The export worker can still hold a handle on the temporary folder for a moment.
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // best effort cleanup
    }
  });

  it('keeps the animated-zoom chain on a constant output size', () => {
    const ops = buildConstantZoomOps({
      baseW: 618,
      baseH: 1080,
      zoomExpr: '(0.9+0.3*t/2)',
      zoomMin: 0.9,
      zoomMax: 1.2,
      fps: 30,
    });
    expect(ops).toHaveLength(3);
    expect(ops[0]).toMatch(/^scale=\d+:\d+/);
    expect(ops[1]).toMatch(/^crop=w=/);
    // The chain must end on the base size so every downstream filter sees identical dimensions.
    expect(ops[2]).toBe('scale=618:1080:flags=lanczos+accurate_rnd');

    const canvas = /^scale=(\d+):(\d+)/.exec(ops[0]);
    expect(canvas).not.toBeNull();
    // The canvas must be able to hold the widest crop window (base size at maximum zoom).
    expect(Number(canvas?.[1])).toBeGreaterThanOrEqual(618);
    expect(Number(canvas?.[2])).toBeGreaterThanOrEqual(1080);
  });

  it('resolves the same layer box for the scale op and the alpha mask', () => {
    const common = {
      assetWidth: 768,
      assetHeight: 1344,
      canvasWidth: 1920,
      canvasHeight: 1080,
      scaledWidth: 1920,
      scaledHeight: 1080,
    };
    const dynamic = resolveLayerBox({ ...common, hasDynamicScale: true });
    const staticBox = resolveLayerBox({ ...common, hasDynamicScale: false });
    // A portrait source fitted into a 1920x1080 canvas keeps its aspect ratio.
    expect(dynamic.h).toBe(1080);
    expect(dynamic.w).toBeLessThan(768);
    expect(dynamic.w % 2).toBe(0);
    expect(staticBox.w).toBe(dynamic.w);
    expect(staticBox.h).toBe(dynamic.h);
  });

  it('exports masked clips with scale keyframes without the alphamerge size mismatch', async () => {
    const scenarios: Array<{ label: string; source: string; keyframes: Array<Record<string, unknown>> }> = [
      {
        label: 'portrait-single-keyframe',
        source: portraitPath,
        // A single scale keyframe is the historical trigger: the layer is then rendered at the
        // scaled size while the mask fell back to the canvas-fitted size.
        keyframes: [{ time: 0, scale: 1.2, easing: 'smooth' }],
      },
      {
        label: 'landscape-animated-scale',
        source: landscapePath,
        keyframes: [
          { time: 0, scale: 0.9, easing: 'smooth' },
          { time: 2.6, scale: 1.2, easing: 'smooth' },
        ],
      },
    ];

    for (const scenario of scenarios) {
      const store = new ProjectStore();
      const mcp = new MCPServer(store);

      const imp = await mcp.handleRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'import_media', arguments: { paths: [scenario.source] } },
      });
      const { imported } = JSON.parse(
        ((imp?.result as { content: Array<{ text: string }> }).content[0]).text
      ) as { imported: Array<{ id: string }> };
      expect(imported.length).toBeGreaterThan(0);

      await mcp.handleRpc({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'add_clip', arguments: { asset_id: imported[0].id, start: 0, duration: 3 } },
      });
      const clip = store.project.clips.find((c) => c.kind === 'video');
      expect(clip).toBeDefined();

      // Rounded corners + sticker border + a scale keyframe: the exact combination that used to
      // desynchronise the mask size from the layer size.
      await mcp.handleRpc({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'set_transform',
          arguments: {
            clip_id: clip!.id,
            corner_radius: 0.14,
            border_width: 6,
            border_color: '#FFFFFF',
            keyframes: scenario.keyframes,
          },
        },
      });

      const dumpPath = path.join(tmpDir, `filter-dump-${scenario.label}.txt`);
      const prevDump = process.env.VECTRAIL_DUMP_FILTER;
      process.env.VECTRAIL_DUMP_FILTER = dumpPath;
      let expInfo: { status: string; file: string; error?: string };
      try {
        const expRes = await mcp.handleRpc({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'export',
            arguments: { name: `layer-box-${scenario.label}`, height: 360, quality: 'web', wait: true },
          },
        });
        expInfo = JSON.parse(((expRes?.result as { content: Array<{ text: string }> }).content[0]).text) as {
          status: string;
          file: string;
          error?: string;
        };
      } finally {
        if (prevDump === undefined) delete process.env.VECTRAIL_DUMP_FILTER;
        else process.env.VECTRAIL_DUMP_FILTER = prevDump;
      }

      expect(expInfo.error, scenario.label).toBeUndefined();
      expect(expInfo.status, scenario.label).toBe('done');
      expect(fs.existsSync(expInfo.file), scenario.label).toBe(true);

      const stderrPath = `${dumpPath}.stderr.log`;
      const stderr = fs.existsSync(stderrPath) ? fs.readFileSync(stderrPath, 'utf8') : '';
      expect(stderr, scenario.label).not.toContain('Input frame sizes do not match');
      expect(stderr, scenario.label).not.toContain('Failed to configure output pad');

      const frame = await readFrameFlatness(expInfo.file, 1.2);
      expect(frame.width, scenario.label).toBeGreaterThan(0);
      expect(frame.height, scenario.label).toBeGreaterThan(0);
      expect(frame.flatRowRatio, scenario.label).toBeLessThan(0.2);
    }
  }, 180000);
});
