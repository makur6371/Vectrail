import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { AppUpdateInfo, CloudAiConfig } from '../shared/types';
import type { DjiPluginSettings } from '../shared/djiTypes';
import type { MediaImportPluginSettings } from '../shared/mediaImportTypes';
import { getDurableDataDir,activeDataProfile } from './engine/ffmpeg';

import type { ProviderStorage } from './providerProfiles';

interface PersistedSettings {
  providerDirectory?: ProviderStorage;
  nativeAgentRuntime?: 'minimal'|'full-sdk';
  cloudAi?: Partial<CloudAiConfig>;
  autoSave?: boolean;
  magicAnimated?: boolean;
  recentProjects?: string[];
  workspaceProjects?: string[];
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
  return path.join(getDurableDataDir('Config'), 'settings.json');
}

/** Read defaults for compatibility when storage is unavailable. Every mutation
 * uses strict mode and refuses to replace the existing unreadable file. */
let warnedSettingsRead = false;
let settingsReadFailed = false;
function readSettingsFile(strict = false): PersistedSettings {
  try {
    const file = settingsFilePath();
    let raw: string;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') { settingsReadFailed = false; warnedSettingsRead = false; return {}; } throw err; }
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid settings object');
    const data = value as Record<string, unknown>;
    // Only validate known containers, not unknown keys or legacy model names.
    // We preserve unknown fields rather than migrating by destructive normalization.
    for (const key of ['cloudAi','providerDirectory','pluginsEnabled','djiImport','mediaImport'])
      if (data[key] !== undefined && (!data[key] || typeof data[key] !== 'object' || Array.isArray(data[key]))) throw new Error('Invalid settings container');
    if (data.providerDirectory !== undefined && !Array.isArray((data.providerDirectory as Record<string,unknown>).profiles)) throw new Error('Invalid provider directory');
    for (const key of ['recentProjects','workspaceProjects'])
      if (data[key] !== undefined && !Array.isArray(data[key])) throw new Error('Invalid project index');
    warnedSettingsRead = false;
    settingsReadFailed = false;
    return value as PersistedSettings;
  } catch {
    settingsReadFailed = true;
    const message = 'Vectrail settings are unreadable. Check permissions or restore a known-good backup. Existing settings were not overwritten.';
    if (strict) throw new Error(message);
    if (!warnedSettingsRead) { console.warn(message); warnedSettingsRead = true; }
    return {};
  }
}

function writeSettingsFile(data: PersistedSettings): void {
  const file = settingsFilePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(8).toString('hex')}`;
  let fd: number | undefined;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify(data, null, 2), 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmp, file);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    try { fs.unlinkSync(tmp); } catch { /* already renamed or never created */ }
  }
}

/** Serialize read-modify-write across Desktop and CLI so independent settings
 * patches cannot overwrite one another. A live lock is never stolen. */
function withSettingsLock<T>(run: () => T): T {
  const lock = `${settingsFilePath()}.lock`;
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const deadline = Date.now() + 2500;
  const wait = new Int32Array(new SharedArrayBuffer(4));
  let fd: number;
  while (true) {
    try { fd = fs.openSync(lock, 'wx', 0o600); break; } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      try {
        const stat = fs.statSync(lock);
        // Only recover a sufficiently old lock whose recorded process exited.
        if (Date.now() - stat.mtimeMs > 30000) {
          // Only one contender may reclaim an abandoned lock; recheck the
          // current owner after acquiring the recovery guard.
          const guard = `${lock}.recover`;
          let recoveryFd: number | undefined;
          try {
            recoveryFd = fs.openSync(guard, 'wx', 0o600);
            if (Date.now() - fs.statSync(lock).mtimeMs > 30000) {
              const owner = Number(fs.readFileSync(lock, 'utf8'));
              if (Number.isInteger(owner) && owner > 0) {
                try { process.kill(owner, 0); } catch (e) {
                  if ((e as NodeJS.ErrnoException).code === 'ESRCH') fs.unlinkSync(lock);
                }
              }
            }
          } catch { /* another recovery or normal release */ } finally {
            if (recoveryFd !== undefined) {
              fs.closeSync(recoveryFd);
              fs.unlinkSync(guard);
            }
          }
        }
      } catch { /* owner may have released it already */ }
      if (Date.now() >= deadline) throw new Error('Settings are busy in another Vectrail process. Try again.');
      Atomics.wait(wait, 0, 0, 20);
    }
  }
  try {
    fs.writeFileSync(fd, String(process.pid), 'utf8');
    return run();
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(lock);
  }
}

export function readProviderStorage(strict = false): ProviderStorage | undefined {
  return readSettingsFile(strict).providerDirectory;
}
export function updateProviderStorage(update: (state?: ProviderStorage) => ProviderStorage): ProviderStorage {
  return withSettingsLock(() => {
    const current = readSettingsFile(true);
    const next = update(current.providerDirectory);
    writeSettingsFile({ ...current, providerDirectory: next });
    return next;
  });
}

export function getCloudAiConfig(strict = false): CloudAiConfig {
  const saved = readSettingsFile(strict).cloudAi;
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
  return withSettingsLock(() => {
    const current = readSettingsFile(true);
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
  });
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

// Experimental full SDK requires explicit host opt-in; no silent migration
// of user profiles, and missing runtime reports unavailable rather than fallback.
/** Read legacy storage without downgrading a damaged or unknown Full choice. */
export function getFullPiRuntimeSelection():'minimal'|'full-sdk' {
 const stored=readSettingsFile().nativeAgentRuntime;
 if(settingsReadFailed||stored!==undefined&&stored!=='minimal'&&stored!=='full-sdk')throw Error('Internal Agent selection cannot be confirmed');
 return stored==='full-sdk'?'full-sdk':'minimal';
}
export function getFullPiSdkEnabled():boolean{try{return getFullPiRuntimeSelection()==='full-sdk';}catch{return false;}}
export function setFullPiSdkEnabled(enabled:boolean):boolean{
 if(typeof enabled!=='boolean')throw Error('Invalid runtime selection.');
 return withSettingsLock(()=>{const current=readSettingsFile(true);writeSettingsFile({...current,nativeAgentRuntime:enabled?'full-sdk':'minimal'});return enabled;});
}

export function getAutoSaveEnabled(): boolean {
  const value = readSettingsFile().autoSave;
  return settingsReadFailed ? false : value ?? true;
}

export function setAutoSaveEnabled(enabled: boolean): boolean {
  return withSettingsLock(() => {
    const current = readSettingsFile(true);
    writeSettingsFile({ ...current, autoSave: enabled });
    return enabled;
  });
}

export function getMagicAnimated(): boolean {
  return readSettingsFile().magicAnimated ?? true;
}

export function setMagicAnimated(enabled: boolean): boolean {
  return withSettingsLock(() => {
    const current = readSettingsFile(true);
    writeSettingsFile({ ...current, magicAnimated: enabled });
    return enabled;
  });
}

export function getPluginEnabledState(pluginId: string, defaultEnabled = true): boolean {
  const map = readSettingsFile().pluginsEnabled;
  if (settingsReadFailed) return false;
  if (!map || typeof map[pluginId] !== 'boolean') return activeDataProfile().mode==='restored'?false:defaultEnabled;
  return map[pluginId];
}

export function setPluginEnabledState(pluginId: string, enabled: boolean): boolean {
  return withSettingsLock(() => {
    const current = readSettingsFile(true);
    const nextMap = { ...(current.pluginsEnabled ?? {}), [pluginId]: enabled };
    writeSettingsFile({ ...current, pluginsEnabled: nextMap });
    return enabled;
  });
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
  return withSettingsLock(() => {
    const current = readSettingsFile(true);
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
  });
}

export function defaultMediaImportDir(): string {
  return path.join(os.homedir(), 'Videos', 'Vectrail', 'WebImport');
}

export function getMediaImportSettings(): MediaImportPluginSettings {
  const saved = readSettingsFile().mediaImport;
  const preferred = saved?.preferredEngine;
  const validPreferred =
    preferred === 'dtk-native' || preferred === 'yt-dlp' || preferred === 'bugpk' ? preferred : 'auto';
  // Old versions wrote true even when only a directory was changed. Preserve
  // explicit legacy BugPk preference, but require a new clear opt-in otherwise.
  const consent = saved?.publicFallbackConsent ?? (saved?.enablePublicFallback === true ? (preferred === 'bugpk' ? 'granted' : 'legacy_pending') : 'denied');
  const maxH = typeof saved?.preferredMaxHeight === 'number' && saved.preferredMaxHeight >= 0 ? saved.preferredMaxHeight : 1080;
  return {
    downloadDir: (saved?.downloadDir ?? '').trim() || defaultMediaImportDir(),
    cookiesFilePath: (saved?.cookiesFilePath ?? '').trim(),
    enablePublicFallback: consent === 'granted' && saved?.enablePublicFallback === true,
    publicFallbackConsent: consent,
    preferredEngine: validPreferred,
    preferredMaxHeight: maxH,
    autoImportToProject: saved?.autoImportToProject ?? true,
    concurrentDownloads: saved?.concurrentDownloads === 2 ? 2 : 1,
  };
}

export function saveMediaImportSettings(patch: Partial<MediaImportPluginSettings>): MediaImportPluginSettings {
  return withSettingsLock(() => {
    const current = readSettingsFile(true);
    const merged = {
      ...getMediaImportSettings(),
      ...patch,
    };
    const preferred = merged.preferredEngine;
    const consent = patch.enablePublicFallback === false ? 'denied' :
      patch.enablePublicFallback === true && patch.publicFallbackConsent === 'granted' ? 'granted' : getMediaImportSettings().publicFallbackConsent ?? 'denied';
    const next: MediaImportPluginSettings = {
      downloadDir: (merged.downloadDir ?? '').trim() || defaultMediaImportDir(),
      cookiesFilePath: (merged.cookiesFilePath ?? '').trim(),
      enablePublicFallback: consent === 'granted' && Boolean(merged.enablePublicFallback),
      publicFallbackConsent: consent,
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
  });
}

/** Persistent project index, distinct from the bounded recent history. No disk scan. */
export function getWorkspaceProjectPaths(): string[] {
  const current = readSettingsFile();
  return [...new Set([...(Array.isArray(current.recentProjects)?current.recentProjects:[]), ...(Array.isArray(current.workspaceProjects)?current.workspaceProjects:[])].filter(p=>typeof p === 'string' && path.isAbsolute(p)).map(p=>path.resolve(p)))];
}

export function getRecentProjects(): string[] {
  const list = readSettingsFile().recentProjects ?? [];
  return list.filter((p) => typeof p === 'string' && fs.existsSync(p));
}

export function addRecentProject(filePath: string): string[] {
  return withSettingsLock(() => {
    const resolved = path.resolve(filePath);
    const current = readSettingsFile(true);
    const next = [resolved, ...(current.recentProjects ?? []).filter((p) => p !== resolved)].slice(0, 8);
    const workspaceProjects = [...new Set([resolved, ...(current.workspaceProjects ?? []), ...(current.recentProjects ?? [])].filter(p=>typeof p==='string'&&path.isAbsolute(p)))];
    writeSettingsFile({ ...current, recentProjects: next, workspaceProjects });
    return next;
  });
}

export function clearRecentProjects(): string[] {
  return withSettingsLock(() => {
    const current = readSettingsFile(true);
    const workspaceProjects = [...new Set([...(current.workspaceProjects ?? []), ...(current.recentProjects ?? [])].filter(p=>typeof p==='string'&&path.isAbsolute(p)))];
    writeSettingsFile({ ...current, recentProjects: [], workspaceProjects });
    return [];
  });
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
