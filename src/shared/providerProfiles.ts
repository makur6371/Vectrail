import type { ModelCapabilityRecord, ModelCapabilityEdit } from './modelCapabilities';
export type ProviderProtocol = 'openai-chat' | 'openai-responses' | 'anthropic-messages' | 'gemini-native';
export type ProviderAuthKind = 'api-key' | 'gateway-key' | 'bearer-token' | 'none-loopback';
export interface ProviderModelCatalogResult {
  requestId: string;
  models: Array<{ id: string; displayName?: string; capability?:ModelCapabilityRecord }>;
  cancelled?: boolean;
  truncated?: boolean;
  error?: string;
}
/** Native Agent model accounts, not external Agent runtimes. */
export interface ProviderProfile {
  id: string;
  name: string;
  baseUrl: string;
  protocol: ProviderProtocol;
  models: string[];
  credentialRef: string;
  authKind: ProviderAuthKind;
  source: string;
  enabled: boolean;
  verification: 'untested' | 'verified' | 'failed';
  modelVerification?: Record<string, 'verified' | 'failed'>;
  modelCapabilities?:Record<string,ModelCapabilityRecord>;
  revision: number;
  credentialStatus: 'configured' | 'session-only' | 'missing' | 'not-required' | 'locked';
}
export interface ProviderDraft {
  id?: string;
  name: string;
  baseUrl: string;
  protocol: ProviderProtocol;
  models: string[];
  apiKey?: string;
  authKind: ProviderAuthKind;
  source: string;
  enabled?: boolean;
  /** Explicit sparse edits, never implicit from imported model names. */
  modelCapabilityEdits?:Record<string,ModelCapabilityEdit>;
}
export interface ProviderDirectory {
  profiles: ProviderProfile[];
  selected?: { providerId: string; model: string };
  secureStorageAvailable: boolean;
  /** No system secret-store check is performed during background discovery. */
  secureStorageStatus?: 'unknown' | 'available' | 'unavailable';
}
export const LEGACY_PROFILE_ID = 'legacy-default';
/** Selection is namespaced; model ids remain the vendor's unmodified id on the wire. */
export function providerModelOptionId(providerId: string, model: string): string {
  return 'vp:' + encodeURIComponent(providerId) + ':' + encodeURIComponent(model);
}
export function decodeProviderModelOptionId(value?: string): { providerId: string; model: string } | undefined {
  if (!value?.startsWith('vp:')) return undefined;
  const parts = value.split(':');
  if (parts.length !== 3) throw new Error('Invalid provider/model selection');
  return { providerId: decodeURIComponent(parts[1]), model: decodeURIComponent(parts[2]) };
}
export interface NativeProviderBinding { providerId: string; model: string; revision: number }

const SOURCE_LABELS: Record<string, string> = {
  codex: 'Codex', claude: 'Claude', pi: 'Pi', magpie: 'Magpie', 'cc-switch': 'CC Switch',
  workbuddy: 'WorkBuddy', minimax: 'MiniMax Code', cortex: 'Cortex', antigravity: 'Antigravity', opencode: 'OpenCode', gemini: 'Gemini',
};
export function providerDisplayName(profile: Pick<ProviderProfile,'name'|'source'>): string {
  const label = SOURCE_LABELS[profile.source];
  return !label || profile.name.toLowerCase() === label.toLowerCase() || profile.name.toLowerCase().startsWith(label.toLowerCase()+' /') ? profile.name : label + ' / ' + profile.name;
}
