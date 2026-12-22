import { describe, expect, it } from 'vitest';
import { buildCodeMotionHtml, CODE_MOTION_PRESETS } from '../src/shared/codeMotionTemplates';
import { buildBarCompareScene, buildHeadlineUnderlineScene } from '../src/shared/motionComponents';

/**
 * The three components modelled on the "小Lin说" breakdown must render as complete, frame-time
 * driven scenes — not as stubs — and they must survive the preset editor round trip.
 */
describe('Motion components (bar_compare / headline_underline / launch_3d)', () => {
  it('renders the bar comparison with animated columns, counting numbers and a delta badge', () => {
    const html = buildBarCompareScene(
      {
        width: 1080,
        height: 1920,
        transparent: false,
        dark: true,
        accent: '#FFB020',
        title: '同一条素材 两种节奏',
      },
      [
        { label: '原片', value: 5.2, display: '5.2', unit: '秒', caption: 'Raw', color: '#3C4BC7' },
        { label: '成片', value: 12.4, display: '12.4', unit: '秒', caption: 'Cut', color: '#1F7A5C' },
      ],
      '拉长 2.4 倍'
    );

    // Both series are present, each with its own stack of segments.
    expect(html).toContain('data-col="0"');
    expect(html).toContain('data-col="1"');
    expect((html.match(/class="bc-seg"/g) ?? []).length).toBe(18);
    // The delta badge sits between the two columns.
    expect(html.indexOf('bcDelta')).toBeGreaterThan(html.indexOf('bc-col" data-col="0"'));
    expect(html.indexOf('bcDelta')).toBeLessThan(html.indexOf('bc-col" data-col="1"'));
    expect(html).toContain('拉长 2.4 倍');
    // The numbers count up towards the configured values.
    expect(html).toContain('[5.2,12.4]');
    expect(html).toContain('__vectrailSeek');
    expect(html).toContain('scaleY(');
  });

  it('renders the editorial headline card with a rule that draws itself in', () => {
    const html = buildHeadlineUnderlineScene({
      width: 1080,
      height: 1920,
      transparent: false,
      dark: false,
      accent: '#E23B2E',
      title: '同一段口播  剪法不一样',
      subtitle: '4 个组件  1 条片子',
      tag: 'Vectrail · 竖版成片',
    });

    expect(html).toContain('同一段口播');
    expect(html).toContain('剪法不一样');
    expect(html).toContain('hu-rule');
    expect(html).toContain('scaleX(');
    expect(html).toContain('__vectrailSeek');
    // The headline must be broken over two lines.
    expect((html.match(/class="hu-line"/g) ?? []).length).toBe(2);
  });

  it('exposes the three components as renderable presets', () => {
    const ids = CODE_MOTION_PRESETS.map((p) => p.id);
    expect(ids).toContain('bar_compare');
    expect(ids).toContain('headline_underline');
    expect(ids).toContain('launch_3d');

    for (const id of ['bar_compare', 'headline_underline', 'launch_3d'] as const) {
      const preset = CODE_MOTION_PRESETS.find((p) => p.id === id)!;
      const html = buildCodeMotionHtml(preset.defaultSpec);
      expect(html.length).toBeGreaterThan(500);
      expect(html).toContain('__vectrailSeek');
    }
  });

  it('renders the launch scene as real Three.js geometry', () => {
    const html = buildCodeMotionHtml({
      template: 'launch_3d',
      width: 1080,
      height: 1920,
      duration: 5,
      fps: 24,
      transparent: false,
      dark: true,
      accentColor: '#FF6B35',
      title: '素材到成片 三步',
      tiers: [
        { label: '素材', badge: 'RAW', size: 0.62 },
        { label: '粗剪', badge: 'CUT', size: 0.92 },
        { label: '成片', badge: 'FINAL', size: 1.25 },
      ],
      altitudes: ['0 s', '1.5 s', '3.8 s'],
    });

    expect(html).toContain('window.THREE');
    expect(html).toContain('SphereGeometry');
    expect(html).toContain('ConeGeometry');
    expect(html).toContain('__vectrailSeek');
    expect(html).toContain('素材');
    expect(html).toContain('0 s');
  });
});
