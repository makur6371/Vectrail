import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseJsonFlag, stripJsonBom } from '../src/cli/jsonFlags';

describe('CLI JSON flag parsing', () => {
  let tmpDir: string;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-cli-jsonflags-'));
  });

  afterAll(() => {
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
        return;
      } catch {
        // Windows may still hold a transient handle; retry before giving up.
      }
    }
  });

  function write(name: string, content: string, withBom: boolean): string {
    const file = path.join(tmpDir, name);
    const body = withBom ? `\uFEFF${content}` : content;
    fs.writeFileSync(file, body, 'utf8');
    return file;
  }

  it('accepts a UTF-8 BOM file, as written by Windows editors', () => {
    const file = write('args-bom.json', '{"asset_id":"abc","start":0}', true);
    expect(parseJsonFlag({ 'args-file': file }, 'args', 'args-file')).toEqual({
      asset_id: 'abc',
      start: 0,
    });
  });

  it('accepts a BOM-free file', () => {
    const file = write('args-plain.json', '{"asset_id":"abc"}', false);
    expect(parseJsonFlag({ 'args-file': file }, 'args', 'args-file')).toEqual({ asset_id: 'abc' });
  });

  it('accepts inline JSON, with or without a BOM', () => {
    expect(parseJsonFlag({ args: '{"a":1}' }, 'args', 'args-file')).toEqual({ a: 1 });
    expect(parseJsonFlag({ args: '\uFEFF{"a":1}' }, 'args', 'args-file')).toEqual({ a: 1 });
  });

  it('rejects a missing file, invalid JSON, and non-object JSON', () => {
    expect(() => parseJsonFlag({ 'args-file': path.join(tmpDir, 'nope.json') }, 'args', 'args-file')).toThrow(
      /JSON file not found/
    );
    const broken = write('broken.json', '{not json}', false);
    expect(() => parseJsonFlag({ 'args-file': broken }, 'args', 'args-file')).toThrow();
    const list = write('list.json', '[1,2,3]', false);
    expect(() => parseJsonFlag({ 'args-file': list }, 'args', 'args-file')).toThrow(/must contain a JSON object/);
  });

  it('returns undefined when neither the file nor the inline flag is present', () => {
    expect(parseJsonFlag({}, 'args', 'args-file')).toBeUndefined();
  });

  it('strips exactly one leading BOM', () => {
    expect(stripJsonBom('\uFEFF{"a":1}')).toBe('{"a":1}');
    expect(stripJsonBom('{"a":1}')).toBe('{"a":1}');
    expect(stripJsonBom('\uFEFF\uFEFF{"a":1}')).toBe('\uFEFF{"a":1}');
  });
});
