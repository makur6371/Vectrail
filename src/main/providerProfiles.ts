import { randomUUID } from 'node:crypto';
import { getCloudAiConfig, updateProviderStorage, readProviderStorage } from './settings';
import { decodeProviderModelOptionId, LEGACY_PROFILE_ID, type NativeProviderBinding, type ProviderDirectory, type ProviderDraft, type ProviderProfile } from '../shared/providerProfiles';
import type { CloudAiConfig } from '../shared/types';

type RecordProfile = Omit<ProviderProfile, 'credentialStatus'> & { encrypted?: string; legacyCredential?: boolean; temporary?: boolean };
export interface ProviderStorage { profiles: RecordProfile[]; selected?: { providerId: string; model: string } }
interface SecretStorage { available(): boolean; encrypt(s: string): string; decrypt(s: string): string }
let secretStorage: SecretStorage | undefined;
const sessionKeys = new Map<string, string>();
const leases = new Map<string, number>();
export function setProviderSecretStorage(storage: SecretStorage | undefined): void { secretStorage = storage; }
export function clearTemporaryProviderKeys(): void { sessionKeys.clear(); }
function migrate(): ProviderStorage {
  const saved = readProviderStorage();
  if (saved) return saved;
  return updateProviderStorage((existing) => {
    if (existing) return existing;
    const old = getCloudAiConfig();
    // Keep legacy speech/ASR credentials in their original configuration.
    // Never duplicate a legacy plaintext key into the new directory.
    return { profiles: [{ id: LEGACY_PROFILE_ID, name: 'Legacy API', baseUrl: old.baseUrl, protocol: 'openai-chat',
      models: [old.model], credentialRef: LEGACY_PROFILE_ID, authKind: 'api-key', source: 'legacy', enabled: true,
      verification: 'untested', revision: 1, legacyCredential: true }], selected: { providerId: LEGACY_PROFILE_ID, model: old.model } };
  });
}
function secureAvailable(): boolean { try { return secretStorage?.available() === true; } catch { return false; } }
function credential(record: RecordProfile): string {
  if (record.legacyCredential) return getCloudAiConfig().apiKey;
  if (record.temporary) return sessionKeys.get(record.credentialRef) ?? '';
  if (!record.encrypted || !secureAvailable()) return '';
  try { return secretStorage!.decrypt(record.encrypted); } catch { return ''; }
}
function publicProfile(record: RecordProfile): ProviderProfile {
  const { encrypted, legacyCredential, temporary, ...profile } = record;
  return { ...profile, credentialStatus: !credential(record) ? 'missing' : temporary ? 'session-only' : 'configured' };
}
export function listProviders(): ProviderDirectory {
  const state = migrate();
  return { profiles: state.profiles.map(publicProfile), selected: state.selected, secureStorageAvailable: secureAvailable() };
}
function validateDraft(draft: ProviderDraft): Pick<RecordProfile,'name'|'baseUrl'|'protocol'|'models'|'authKind'|'source'|'enabled'> {
  if (draft.protocol !== 'openai-chat' || !['api-key', 'gateway-key'].includes(draft.authKind)) throw new Error('Only OpenAI-compatible Chat Completions with an authorized API key is supported.');
  const name = draft.name?.trim();
  if (!name || name.length > 100) throw new Error('Provider name required (max 100 characters)');
  const url = new URL(draft.baseUrl);
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))))
    throw new Error('Use HTTPS or a local loopback HTTP API, without credentials/query in the URL.');
  const models = [...new Set((draft.models ?? []).map(m => m.trim()).filter(Boolean))];
  if (!models.length || models.length > 200 || models.some(m => m.length > 300 || [...m].some(c => c.charCodeAt(0)<32))) throw new Error('Enter 1–200 valid model IDs.');
  return { name, baseUrl: url.toString().replace(/\/+$/, ''), protocol: draft.protocol, models, authKind: draft.authKind, source: draft.source.trim() || 'manual', enabled: draft.enabled !== false };
}
export function saveProvider(draft: ProviderDraft): ProviderProfile {
  migrate();
  const fields = validateDraft(draft);
  const id = draft.id || randomUUID();
  let newKey: string | undefined;
  const state = updateProviderStorage((existing) => {
    const current = existing!;
    const old = current.profiles.find(p => p.id === id);
    if (draft.id && !old) throw new Error('Provider no longer exists.');
    if (current.profiles.some(p => p.id !== id && p.name.toLowerCase() === fields.name.toLowerCase())) throw new Error('Use a unique account name; existing accounts are never silently overwritten.');
    if (leases.get(id)) throw new Error('Provider is in use. Finish or stop the current turn before editing.');
    const supplied = draft.apiKey?.trim();
    if (old && old.baseUrl !== fields.baseUrl && !supplied && credential(old)) throw new Error('Endpoint changed: enter the key authorized for the new endpoint.');
    const unchangedConnection = old && old.baseUrl === fields.baseUrl && old.protocol === fields.protocol && old.authKind === fields.authKind && supplied === undefined;
    const modelVerification = unchangedConnection ? Object.fromEntries(Object.entries(old.modelVerification ?? {}).filter(([model])=>fields.models.includes(model))) : {};
    const next: RecordProfile = { ...fields, id, credentialRef: old?.credentialRef ?? randomUUID(),
      verification: Object.values(modelVerification).includes('failed') ? 'failed' : fields.models.every(m=>modelVerification[m]==='verified') ? 'verified' : 'untested',
      revision: (old?.revision ?? 0) + 1, modelVerification, encrypted: old?.encrypted, legacyCredential: old?.legacyCredential, temporary: old?.temporary };
    if (supplied !== undefined) {
      next.legacyCredential = false;
      next.encrypted = undefined;
      next.temporary = false;
      if (supplied) {
        if (secureAvailable()) next.encrypted = secretStorage!.encrypt(supplied);
        else { next.temporary = true; newKey = supplied; }
      }
    }
    if (!old && !supplied) throw new Error('Enter an authorized API key to add a provider.');
    const profiles = old ? current.profiles.map(p => p.id === id ? next : p) : [...current.profiles, next];
    const selected = current.selected?.providerId === id && (!next.enabled || !next.models.includes(current.selected.model)) ? undefined : current.selected;
    return { profiles, selected };
  });
  const record = state.profiles.find(p => p.id === id)!;
  if (draft.apiKey !== undefined) {
    sessionKeys.delete(record.credentialRef);
    if (newKey) sessionKeys.set(record.credentialRef, newKey);
  }
  return publicProfile(record);
}
export function deleteProvider(id: string): ProviderDirectory {
  migrate();
  let ref: string | undefined;
  updateProviderStorage((state) => {
    const record = state!.profiles.find(p => p.id === id);
    if (!record) throw new Error('Provider no longer exists.');
    if (leases.get(id)) throw new Error('Provider is in use. Finish or stop the current turn before deleting.');
    ref = record.credentialRef;
    return { profiles: state!.profiles.filter(p => p.id !== id), selected: state!.selected?.providerId === id ? undefined : state!.selected };
  });
  if (ref) sessionKeys.delete(ref);
  return listProviders();
}
export function selectProvider(providerId: string, model: string): ProviderDirectory {
  migrate();
  updateProviderStorage(state => {
    const p = state!.profiles.find(p => p.id === providerId);
    if (!p?.enabled || !p.models.includes(model) || !credential(p)) throw new Error('Provider/model unavailable. Configure the key and choose an enabled model.');
    return { ...state!, selected: { providerId, model } };
  });
  return listProviders();
}
export function bindNativeProvider(selection?: string, previous?: NativeProviderBinding): NativeProviderBinding {
  const state = migrate();
  if (previous && selection && !selection.startsWith('vp:') && selection !== previous.model) throw new Error('This session is bound to its original model. Start a new session to change it.');
  const selected = decodeProviderModelOptionId(selection) ?? previous ?? (selection ?
    { providerId: LEGACY_PROFILE_ID, model: selection } : state.selected);
  if (!selected) throw new Error('Select a Native Agent API provider and model.');
  const p = state.profiles.find(p => p.id === selected.providerId);
  if (!p?.enabled || !p.models.includes(selected.model)) throw new Error('The selected provider/model is unavailable. Choose another in a new session.');
  if (previous && (previous.providerId !== p.id || previous.model !== selected.model || previous.revision !== p.revision))
    throw new Error('This session is bound to its original provider and model. Start a new session to change providers or configuration.');
  return { providerId: p.id, model: selected.model, revision: p.revision };
}
export function acquireNativeProvider(binding: NativeProviderBinding): { config: CloudAiConfig; release(): void } {
  bindNativeProvider(undefined, binding);
  const record = migrate().profiles.find(p => p.id === binding.providerId);
  if (!record?.enabled || binding.revision !== record.revision || !record.models.includes(binding.model)) throw new Error('Bound provider changed; start a new session.');
  const key = credential(record);
  if (!key) throw new Error('The selected provider has no available API key; no fallback will be used.');
  const config = { baseUrl: record.baseUrl, model: binding.model, apiKey: key };
  leases.set(record.id, (leases.get(record.id) ?? 0) + 1);
  let released = false;
  return { config, release() {
    if (released) return;
    released = true;
    const left = (leases.get(record.id) ?? 1) - 1;
    if (left) leases.set(record.id, left); else leases.delete(record.id);
  } };
}
export function markProviderVerification(binding: NativeProviderBinding, ok: boolean): void {
  updateProviderStorage(state => ({ ...state!, profiles: state!.profiles.map(p => p.id === binding.providerId && p.revision === binding.revision ? { ...p, verification: ok ? 'verified' : 'failed', modelVerification: { ...p.modelVerification, [binding.model]: ok ? 'verified' : 'failed' } } : p) }));
}
