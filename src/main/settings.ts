import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { AppUpdateInfo, CloudAiConfig } from '../shared/types';
import type { DjiPluginSettings } from '../shared/djiTypes';
import type { MediaImportPluginSettings } from '../shared/mediaImportTypes';
import { getCacheDir } from './engine/ffmpeg';

interface PersistedSettings {
  cloudAi?: Partial<CloudAiConfig>;
  autoSave?: boolean;
  magicAnimated?: boolean;
  recentProjects?: string[];
  pluginsEnabled?: Record<string, boolean>;
  djiImport?: Partial<DjiPluginSettings>;
  mediaImport?: Partial<MediaImportPluginSettings>;
}

const DEFAULT_CLOUD_AI: CloudAiConfig = {
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
};

function settingsFilePath(): string {
  return path.join(getCacheDir('Config'), 'settings.json');
}

function readSettingsFile(): PersistedSettings {
  const file = settingsFilePath();
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as PersistedSettings;
  } catch {
    return {};
  }
}

function writeSettingsFile(data: PersistedSettings): void {
  const file = settingsFilePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

export function getCloudAiConfig(): CloudAiConfig {
  const saved = readSettingsFile().cloudAi;
  return {
    baseUrl: (saved?.baseUrl ?? DEFAULT_CLOUD_AI.baseUrl).trim() || DEFAULT_CLOUD_AI.baseUrl,
    apiKey: saved?.apiKey ?? '',
    model: (saved?.model ?? DEFAULT_CLOUD_AI.model).trim() || DEFAULT_CLOUD_AI.model,
    asrProvider: saved?.asrProvider === 'elevenlabs' ? 'elevenlabs' : 'openai',
    asrBaseUrl: (saved?.asrBaseUrl ?? '').trim(),
    asrApiKey: (saved?.asrApiKey ?? '').trim(),
    asrModel: (saved?.asrModel ?? '').trim(),
  };
}

export function saveCloudAiConfig(config: Partial<CloudAiConfig>): CloudAiConfig {
  const current = readSettingsFile();
  const next: CloudAiConfig = {
    baseUrl: (config.baseUrl ?? current.cloudAi?.baseUrl ?? DEFAULT_CLOUD_AI.baseUrl).trim() || DEFAULT_CLOUD_AI.baseUrl,
    apiKey: (config.apiKey ?? current.cloudAi?.apiKey ?? '').trim(),
    model: (config.model ?? current.cloudAi?.model ?? DEFAULT_CLOUD_AI.model).trim() || DEFAULT_CLOUD_AI.model,
    asrProvider: (config.asrProvider ?? current.cloudAi?.asrProvider) === 'elevenlabs' ? 'elevenlabs' : 'openai',
    asrBaseUrl: (config.asrBaseUrl ?? current.cloudAi?.asrBaseUrl ?? '').trim(),
    asrApiKey: (config.asrApiKey ?? current.cloudAi?.asrApiKey ?? '').trim(),
    asrModel: (config.asrModel ?? current.cloudAi?.asrModel ?? '').trim(),
  };
  writeSettingsFile({ ...current, cloudAi: next });
  return next;
}

export function resolveCloudAsrConfig(cfg = getCloudAiConfig()): {
  provider: 'openai' | 'elevenlabs';
  baseUrl: string;
  apiKey: string;
  model: string;
} {
  const provider = cfg.asrProvider === 'elevenlabs' ? 'elevenlabs' : 'openai';
  const apiKey = (cfg.asrApiKey || cfg.apiKey || '').trim();
  const baseUrl = (
    cfg.asrBaseUrl ||
    (provider === 'elevenlabs' ? 'https://api.elevenlabs.io' : cfg.baseUrl)
  )
    .trim()
    .replace(/\/+$/, '');
  const model = (cfg.asrModel || (provider === 'elevenlabs' ? 'scribe_v1' : 'whisper-1')).trim();
  return { provider, baseUrl, apiKey, model };
}

export function getAutoSaveEnabled(): boolean {
  return readSettingsFile().autoSave ?? true;
}

export function setAutoSaveEnabled(enabled: boolean): boolean {
  const current = readSettingsFile();
  writeSettingsFile({ ...current, autoSave: enabled });
  return enabled;
}

export function getMagicAnimated(): boolean {
  return readSettingsFile().magicAnimated ?? true;
}

export function setMagicAnimated(enabled: boolean): boolean {
  const current = readSettingsFile();
  writeSettingsFile({ ...current, magicAnimated: enabled });
  return enabled;
}

export function getPluginEnabledState(pluginId: string, defaultEnabled = true): boolean {
  const map = readSettingsFile().pluginsEnabled;
  if (!map || typeof map[pluginId] !== 'boolean') return defaultEnabled;
  return map[pluginId];
}

export function setPluginEnabledState(pluginId: string, enabled: boolean): boolean {
  const current = readSettingsFile();
  const nextMap = { ...(current.pluginsEnabled ?? {}), [pluginId]: enabled };
  writeSettingsFile({ ...current, pluginsEnabled: nextMap });
  return enabled;
}

export function defaultDjiDownloadDir(): string {
  return path.join(os.homedir(), 'Videos', 'Vectrail DJI Imports');
}

export function getDjiPluginSettings(): DjiPluginSettings {
  const saved = readSettingsFile().djiImport;
  return {
    downloadDir: (saved?.downloadDir ?? '').trim() || defaultDjiDownloadDir(),
    autoImportToProject: saved?.autoImportToProject ?? true,
    concurrency: saved?.concurrency === 2 ? 2 : 1,
    restoreWifiOnDisconnect: saved?.restoreWifiOnDisconnect ?? true,
    rememberedCameras: Array.isArray(saved?.rememberedCameras) ? saved.rememberedCameras.slice(0, 8) : [],
  };
}

export function saveDjiPluginSettings(patch: Partial<DjiPluginSettings>): DjiPluginSettings {
  const current = readSettingsFile();
  const merged = {
    ...getDjiPluginSettings(),
    ...patch,
  };
  const next: DjiPluginSettings = {
    downloadDir: merged.downloadDir.trim() || defaultDjiDownloadDir(),
    autoImportToProject: Boolean(merged.autoImportToProject),
    concurrency: merged.concurrency === 2 ? 2 : 1,
    restoreWifiOnDisconnect: Boolean(merged.restoreWifiOnDisconnect),
    rememberedCameras: Array.isArray(merged.rememberedCameras) ? merged.rememberedCameras.slice(0, 8) : [],
  };
  writeSettingsFile({ ...current, djiImport: next });
  return next;
}

export function defaultMediaImportDir(): string {
  return path.join(os.homedir(), 'Videos', 'Vectrail', 'WebImport');
}

export function getMediaImportSettings(): MediaImportPluginSettings {
  const saved = readSettingsFile().mediaImport;
  const preferred = saved?.preferredEngine;
  const validPreferred =
    preferred === 'dtk-native' || preferred === 'yt-dlp' || preferred === 'bugpk' ? preferred : 'auto';
  const maxH = typeof saved?.preferredMaxHeight === 'number' && saved.preferredMaxHeight >= 0 ? saved.preferredMaxHeight : 1080;
  return {
    downloadDir: (saved?.downloadDir ?? '').trim() || defaultMediaImportDir(),
    cookiesFilePath: (saved?.cookiesFilePath ?? '').trim(),
    enablePublicFallback: saved?.enablePublicFallback ?? true,
    preferredEngine: validPreferred,
    preferredMaxHeight: maxH,
    autoImportToProject: saved?.autoImportToProject ?? true,
    concurrentDownloads: saved?.concurrentDownloads === 2 ? 2 : 1,
  };
}

export function saveMediaImportSettings(patch: Partial<MediaImportPluginSettings>): MediaImportPluginSettings {
  const current = readSettingsFile();
  const merged = {
    ...getMediaImportSettings(),
    ...patch,
  };
  const preferred = merged.preferredEngine;
  const next: MediaImportPluginSettings = {
    downloadDir: (merged.downloadDir ?? '').trim() || defaultMediaImportDir(),
    cookiesFilePath: (merged.cookiesFilePath ?? '').trim(),
    enablePublicFallback: Boolean(merged.enablePublicFallback),
    preferredEngine:
      preferred === 'dtk-native' || preferred === 'yt-dlp' || preferred === 'bugpk' ? preferred : 'auto',
    preferredMaxHeight:
      typeof merged.preferredMaxHeight === 'number' && merged.preferredMaxHeight >= 0
        ? merged.preferredMaxHeight
        : 1080,
    autoImportToProject: Boolean(merged.autoImportToProject),
    concurrentDownloads: merged.concurrentDownloads === 2 ? 2 : 1,
  };
  writeSettingsFile({ ...current, mediaImport: next });
  return next;
}

export function getRecentProjects(): string[] {
  const list = readSettingsFile().recentProjects ?? [];
  return list.filter((p) => typeof p === 'string' && fs.existsSync(p));
}

export function addRecentProject(filePath: string): string[] {
  const resolved = path.resolve(filePath);
  const current = readSettingsFile();
  const next = [resolved, ...(current.recentProjects ?? []).filter((p) => p !== resolved)].slice(0, 8);
  writeSettingsFile({ ...current, recentProjects: next });
  return next;
}

export function clearRecentProjects(): string[] {
  const current = readSettingsFile();
  writeSettingsFile({ ...current, recentProjects: [] });
  return [];
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da - db;
  }
  return 0;
}

export async function checkForAppUpdates(currentVersion: string): Promise<AppUpdateInfo> {
  return new Promise((resolve) => {
    const req = https.get(
      'https://api.github.com/repos/makur6371/Vectrail/releases/latest',
      {
        headers: {
          'User-Agent': `Vectrail/${currentVersion}`,
          Accept: 'application/vnd.github+json',
        },
        timeout: 10000,
      },
      (res) => {
        let body = '';
        res.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
        res.on('end', () => {
          if (!res.statusCode || res.statusCode >= 400) {
            resolve({
              currentVersion,
              hasUpdate: false,
              error: `Release check returned HTTP ${res.statusCode ?? 0}`,
            });
            return;
          }
          try {
            const json = JSON.parse(body) as { tag_name?: string; html_url?: string };
            const latest = (json.tag_name ?? '').replace(/^v/i, '');
            const hasUpdate = Boolean(latest && compareSemver(latest, currentVersion) > 0);
            resolve({
              currentVersion,
              latestVersion: latest || currentVersion,
              hasUpdate,
              releaseUrl: json.html_url || 'https://github.com/makur6371/Vectrail/releases',
            });
          } catch {
            resolve({ currentVersion, hasUpdate: false, error: 'Failed to parse release metadata' });
          }
        });
      }
    );
    req.on('error', (err) => resolve({ currentVersion, hasUpdate: false, error: err.message }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ currentVersion, hasUpdate: false, error: 'Update check timed out' });
    });
  });
}
