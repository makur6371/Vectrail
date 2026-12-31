import { describe, it, expect } from 'vitest';
import { resolveModelBrand } from '../src/shared/modelBrand';
import { providerModelOptionId } from '../src/shared/providerProfiles';
describe('offline model brand identification', () => {
  it.each([
    ['workbuddy-DeepSeek-1024-free', 'deepseek'],
    ['openrouter/deepseek/deepseek-r1', 'deepseek'],
    ['vendor-QWEN3.5', 'qwen'],
    ['z-ai/GLM-5.3', 'glm'],
    ['anthropic/claude-sonnet', 'claude'],
    ['openai/gpt-6', 'openai'],
    ['google/Gemini-4', 'gemini'],
    ['moonshotai/kimi-k2', 'kimi'],
    ['minimax/MiniMax-M2', 'minimax'],
    ['xAI/grok-4', 'grok'],
    ['openai/unmapped-model', undefined],
    ['notdeepseek', undefined],
    ['fake-gpt-6', undefined],
    ['workbuddy-unknown', undefined],
    [providerModelOptionId('gpt-source', 'DeepSeek-V3'), 'deepseek'],
  ])('maps %s to %s', (id, brand) => expect(resolveModelBrand(id)).toBe(brand));
});
