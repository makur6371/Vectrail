import { decodeProviderModelOptionId } from './providerProfiles';

export type ModelBrand = 'deepseek' | 'qwen' | 'glm' | 'kimi' | 'moonshot' | 'claude' | 'openai' | 'gemini' | 'grok' | 'minimax';
const patterns: [ModelBrand, RegExp][] = [
  ['deepseek', /^deepseek(?:v?\d.*|r\d.*)?$/],
  ['qwen', /^qwen(?:\d.*)?$/],
  ['glm', /^(?:chatglm|glm|zhipu)(?:\d.*)?$/],
  ['kimi', /^kimi(?:k?\d.*)?$/],
  ['moonshot', /^moonshot(?:v?\d.*)?$/],
  ['claude', /^claude(?:\d.*)?$/],
  ['openai', /^(?:gpt(?:\d.*)?|o[134](?:\d.*)?)$/],
  ['gemini', /^gemini(?:\d.*)?$/],
  ['grok', /^grok(?:\d.*)?$/],
  ['minimax', /^minimax(?:m?\d.*)?$/],
];
export function resolveModelBrand(modelId: string): ModelBrand | undefined {
  let id = modelId.trim();
  try { id = decodeProviderModelOptionId(id)?.model ?? id; } catch { return undefined; }
  const leaf = id.normalize('NFKC').toLowerCase().split(/[/\\]/).pop() ?? '';
  const tokens = leaf.split(/[\s._:-]+/).filter(Boolean);
  if (tokens.some(token => /^(?:fake|spoof|not|unofficial)$/.test(token))) return undefined;
  // The most specific model-family token wins over a reseller/source prefix.
  for (const token of tokens.slice().reverse()) {
    const found = patterns.find(([, re]) => re.test(token));
    if (found) return found[0];
  }
  return leaf === 'openai' ? 'openai' : undefined;
}
