import type { ProviderAuthKind, ProviderProtocol } from '../shared/providerProfiles';
const PROTOCOLS: readonly ProviderProtocol[] = ['openai-chat','openai-responses','anthropic-messages','gemini-native'];
const AUTH: readonly ProviderAuthKind[] = ['api-key','gateway-key','bearer-token','none-loopback'];
export interface ProviderConnection { baseUrl: string; protocol: ProviderProtocol; authKind: ProviderAuthKind }
export function providerConnection(baseUrl: string, protocol: ProviderProtocol = 'openai-chat', authKind: ProviderAuthKind = 'api-key'): ProviderConnection {
  if (!PROTOCOLS.includes(protocol) || !AUTH.includes(authKind)) throw new Error('Unsupported API protocol or authentication type.');
  if (authKind === 'bearer-token' && protocol !== 'openai-chat' && protocol !== 'openai-responses') throw new Error('Bearer-token mode is only supported for OpenAI-compatible protocols in this build.');
  const raw = typeof baseUrl === 'string' ? baseUrl.trim() : '';
  let url: URL; try { url = new URL(raw); } catch { throw new Error('Enter a valid API base URL.'); }
  const host = /^https?:\/\/(\[[^\]]+\]|[^:/?#]+)(?::[0-9]+)?(?:[/?#]|$)/i.exec(raw)?.[1]?.toLowerCase();
  const local = host !== undefined && ['localhost','127.0.0.1','[::1]'].includes(host) && url.hostname === host;
  if (url.username || url.password || url.search || url.hash || raw.includes('\\') || (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))) throw new Error('Use HTTPS or a literal loopback HTTP API, with no credentials, query or fragment in the URL.');
  if (authKind === 'none-loopback' && !local) throw new Error('No-key mode is only permitted for localhost, 127.0.0.1 or [::1].');
  const value = url.toString().replace(/\/+$/, '');
  // A provider is an API root, never a model-specific completion URL.
  if (/\/(?:chat\/completions|responses|messages|models)(?:\/|$)/i.test(url.pathname)) throw new Error('Enter the API base address, not a model or completion endpoint.');
  return { baseUrl:value, protocol, authKind };
}
export function sdkBaseUrl(c: ProviderConnection): string {
  return c.protocol === 'anthropic-messages' ? c.baseUrl.replace(/\/v1$/i,'') : c.baseUrl;
}
export function modelDirectoryUrl(c: ProviderConnection): URL {
  return new URL(sdkBaseUrl(c) + (c.protocol === 'anthropic-messages' ? '/v1/models' : '/models'));
}
export function providerHeaders(c: ProviderConnection,key: string): Record<string,string> {
  const headers: Record<string,string> = { accept:'application/json' };
  if (c.protocol === 'anthropic-messages') headers['anthropic-version']='2023-06-01';
  if(c.authKind==='none-loopback')return headers;
  if(!key)throw new Error('Enter an authorized API key or access token.');
  if(c.protocol==='anthropic-messages') headers['x-api-key']=key;
  else if(c.protocol==='gemini-native') headers['x-goog-api-key']=key;
  else headers.authorization='Bearer '+key;
  return headers;
}
