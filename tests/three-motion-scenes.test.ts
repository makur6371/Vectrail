import { describe, expect, it } from 'vitest';
import { buildCodeMotionHtml, CodeMotionTemplateId } from '../src/shared/codeMotionTemplates';

/**
 * Code Motion scenes ship as HTML strings that are evaluated inside an offscreen Electron window.
 * A single stray parenthesis therefore turns the whole scene into a blank frame — and nothing in the
 * TypeScript build would catch it. These tests parse every generated scene so the failure shows up
 * in CI instead of in the rendered output.
 */

function sceneScript(html: string): string {
  const start = html.indexOf('<script>');
  const end = html.lastIndexOf('</script>');
  expect(start, 'scene must contain a script block').toBeGreaterThan(-1);
  expect(end, 'scene must close its script block').toBeGreaterThan(start);
  return html.slice(start + '<script>'.length, end);
}

function expectParses(html: string, label: string): void {
  const js = sceneScript(html);
  // eslint-disable-next-line no-new-func
  expect(() => new Function(js), `${label} must produce syntactically valid JavaScript`).not.toThrow();
}

const THREE_TEMPLATES: CodeMotionTemplateId[] = ['holo_3d', 'depth_cards_3d', 'macro_3d'];

describe('Three.js Code Motion scenes', () => {
  it('emits syntactically valid scripts for every real-3D template', () => {
    for (const template of THREE_TEMPLATES) {
      const html = buildCodeMotionHtml({
        template,
        width: 1920,
        height: 1080,
        transparent: false,
        dark: true,
        accentColor: '#22D3EE',
        title: 'Headline',
        subtitle: 'Sub',
        highlightTag: 'TAG',
        lines: [
          { text: '第一行内容' },
          { text: '第二行内容' },
          { text: '第三行内容' },
        ],
        duration: 4,
        fps: 30,
      });
      expectParses(html, template);
    }
  });

  it('renders a real Three.js stage that is driven purely by playback time', () => {
    const html = buildCodeMotionHtml({
      template: 'holo_3d',
      width: 1920,
      height: 1080,
      transparent: false,
      dark: true,
      accentColor: '#22D3EE',
      duration: 4,
      fps: 30,
    });
    // The scene must build real WebGL geometry, not CSS fakes.
    expect(html).toContain('new T.Mesh');
    expect(html).toContain('IcosahedronGeometry');
    expect(html).toContain('DirectionalLight');
    expect(html).toContain('window.__vectrailThree.createStage');
    // And it must expose the deterministic seek entry point Code Motion renders with.
    expect(html).toContain('window.__vectrailSeek');
    expect(html).toContain('stage.render(t)');
    // Real copy has to be carried on the geometry, otherwise the 3D plates render empty.
    expect(html).toContain('vt3MakeTextTexture');
  });

  it('keeps every scene free of wall-clock animation loops', () => {
    for (const template of THREE_TEMPLATES) {
      const html = buildCodeMotionHtml({
        template,
        width: 1920,
        height: 1080,
        transparent: false,
        dark: true,
        accentColor: '#22D3EE',
        lines: [{ text: 'A' }],
        duration: 4,
        fps: 30,
      });
      const js = sceneScript(html);
      expect(js, `${template} must not use rAF loops`).not.toMatch(/requestAnimationFrame\s*\(/);
      expect(js, `${template} must not read the wall clock`).not.toMatch(/performance\.now\s*\(/);
    }
  });
});
