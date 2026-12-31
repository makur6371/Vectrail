/** Native Agent model accounts, not external Agent runtimes. */
export interface ProviderProfile {
  id: string;
  name: string;
  baseUrl: string;
  protocol: 'openai-chat';
  models: string[];
  credentialRef: string;
  authKind: 'api-key' | 'gateway-key';
  source: string;
  enabled: boolean;
  verification: 'untested' | 'verified' | 'failed';
  modelVerification?: Record<string, 'verified' | 'failed'>;
  revision: number;
  credentialStatus: 'configured' | 'session-only' | 'missing';
}
export interface ProviderDraft {
  id?: string;
  name: string;
  baseUrl: string;
  protocol: 'openai-chat';
  models: string[];
  apiKey?: string;
  authKind: 'api-key' | 'gateway-key';
  source: string;
  enabled?: boolean;
}
export interface ProviderDirectory {
  profiles: ProviderProfile[];
  selected?: { providerId: string; model: string };
  secureStorageAvailable: boolean;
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
