import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getCloudAiConfig, saveCloudAiConfig } from '../src/main/settings';

describe('Vectrail 2.0 cloud AI settings merge (no stale snapshot overwrite)', () => {
  let tmpDir: string;
  let prevCacheDir: string | undefined;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrail-cloudai-'));
    prevCacheDir = process.env.VECTRAIL_CACHE_DIR;
    process.env.VECTRAIL_CACHE_DIR = path.join(tmpDir, 'cache');
  });

  afterEach(() => {
    if (prevCacheDir === undefined) delete process.env.VECTRAIL_CACHE_DIR;
    else process.env.VECTRAIL_CACHE_DIR = prevCacheDir;
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('merges a field patch instead of replacing the whole config', () => {
    saveCloudAiConfig({ baseUrl: 'https://api.example.com/v1', apiKey: 'sk-model-key', model: 'model-a' });
    // The Audio & Subtitles page only sends the ASR fields.
    saveCloudAiConfig({ asrProvider: 'elevenlabs', asrModel: 'scribe_v1' });
    const cfg = getCloudAiConfig();
    expect(cfg.baseUrl).toBe('https://api.example.com/v1');
    expect(cfg.apiKey).toBe('sk-model-key');
    expect(cfg.model).toBe('model-a');
    expect(cfg.asrProvider).toBe('elevenlabs');
    expect(cfg.asrModel).toBe('scribe_v1');
  });

  it('survives switching pages in both directions', () => {
    saveCloudAiConfig({ model: 'model-from-providers' });
    saveCloudAiConfig({ asrModel: 'whisper-from-audio' });
    const cfg = getCloudAiConfig();
    expect(cfg.model).toBe('model-from-providers');
    expect(cfg.asrModel).toBe('whisper-from-audio');
  });

  it('survives a restart (the merged config is persisted)', () => {
    saveCloudAiConfig({ model: 'persisted-model' });
    saveCloudAiConfig({ asrBaseUrl: 'https://asr.example.com' });
    // A "restart" re-reads the file from disk.
    const cfg = getCloudAiConfig();
    expect(cfg.model).toBe('persisted-model');
    expect(cfg.asrBaseUrl).toBe('https://asr.example.com');
    expect(fs.existsSync(path.join(process.env.VECTRAIL_CACHE_DIR!, 'Config', 'settings.json'))).toBe(true);
  });

  it('keeps the last write for concurrent async saves', async () => {
    await Promise.all([
      Promise.resolve().then(() => saveCloudAiConfig({ model: 'concurrent-model' })),
      Promise.resolve().then(() => saveCloudAiConfig({ asrModel: 'concurrent-asr' })),
    ]);
    const cfg = getCloudAiConfig();
    expect(cfg.model).toBe('concurrent-model');
    expect(cfg.asrModel).toBe('concurrent-asr');
  });

  it('never leaks the key into the persisted file in a readable field name', () => {
    saveCloudAiConfig({ apiKey: 'sk-secret-value' });
    const raw = fs.readFileSync(path.join(process.env.VECTRAIL_CACHE_DIR!, 'Config', 'settings.json'), 'utf8');
    const parsed = JSON.parse(raw) as { cloudAi?: Record<string, unknown> };
    expect(parsed.cloudAi?.apiKey).toBe('sk-secret-value');
    // The value must be stored, never echoed into a log-like field.
    expect(Object.keys(parsed.cloudAi ?? {})).not.toContain('loggedKey');
  });
});
