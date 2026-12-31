import { describe, expect, it } from 'vitest';
import { getFfmpegFilterNames, hasFfmpegFilter, resetFfmpegFilterCache } from '../src/main/engine/ffmpeg';
import { DependencyManager, listSourceCandidates } from '../src/main/engine/dependencyManager';
import { formatFfmpegFailure } from '../src/main/engine/exporter';

describe('FFmpeg capability probing', () => {
  it('probes the live binary for filter availability', async () => {
    resetFfmpegFilterCache();
    const names = await getFfmpegFilterNames();
    expect(names.size).toBeGreaterThan(0);
    // overlay is in every FFmpeg build; a made-up filter is in none.
    expect(await hasFfmpegFilter('overlay')).toBe(true);
    expect(await hasFfmpegFilter('definitely_not_a_real_filter_xyz')).toBe(false);
  }, 60000);

  it('reports the drawtext capability in the doctor report', async () => {
    resetFfmpegFilterCache();
    const report = await new DependencyManager().runDoctor();
    const item = report.items.find((i) => i.id === 'ffmpeg');
    expect(item).toBeDefined();
    expect(typeof report.ffmpegDrawtextSupported).toBe('boolean');
    expect(report.ffmpegDrawtextSupported).toBe(await hasFfmpegFilter('drawtext'));
    if (!report.ffmpegDrawtextSupported) {
      expect(item!.missingCapabilities).toContain('drawtext filter');
    } else {
      expect(item!.capabilities).toContain('drawtext-filter');
    }
  }, 60000);

  it('marks the verified linux-x64 legacy build as lacking drawtext', () => {
    const linux = listSourceCandidates('linux-x64');
    for (const id of ['npmmirror-611', 'github-b611']) {
      const candidate = linux.find((c) => c.id === id);
      expect(candidate).toBeDefined();
      expect(candidate!.missingCapabilities).toContain('drawtext filter');
      expect(candidate!.missingCapabilities).toContain('whisper filter');
    }
  });

  it('does not claim the drawtext gap for the windows legacy build (it has drawtext)', () => {
    const win = listSourceCandidates('win32-x64');
    const candidate = win.find((c) => c.id === 'npmmirror-611');
    expect(candidate).toBeDefined();
    expect(candidate!.missingCapabilities).toContain('whisper filter');
    expect(candidate!.missingCapabilities).not.toContain('drawtext filter');
  });

  it('turns a missing-filter failure into a short actionable message', () => {
    // Reproduces the real linux-x64 failure: FFmpeg echoes the whole filter
    // graph into stderr, which used to be dumped verbatim into the error.
    const graph = 'color=c=black:s=1280x720:r=30:d=3.0000,drawtext=text=\'Vectrail 2.0 CLI\':fontfile=\'/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf\':fontsize=73[x];[y][x]overlay';
    const stderr = [
      `[AVFilterGraph @ 0x1] No such filter: 'drawtext'`,
      `Failed to set value '${graph}' for option 'filter_complex': Filter not found`,
      `Error parsing global options: Filter not found`,
    ].join('\n');
    const message = formatFfmpegFailure(stderr, 1);
    expect(message).toContain('drawtext');
    expect(message).toContain('freetype');
    // The multi-kilobyte filter graph must not be echoed back.
    expect(message.length).toBeLessThan(400);
  });

  it('still reports ordinary ffmpeg failures with diagnostics', () => {
    const stderr = ['[vost#0] Invalid data found when processing input', 'Conversion failed!'].join('\n');
    const message = formatFfmpegFailure(stderr, 1);
    expect(message).toContain('Invalid data found');
  });
});
