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
    ['DeepSeek-V4.1-Flash', 'deepseek'],
    ['DeepSeek‑V4.1‐Flash', 'deepseek'],
    ['Hy3', 'hunyuan'],
    ['HY-Vision-2.0-instruct','hunyuan'],
    ['Tencent-Hunyuan-Large','hunyuan'],
    ['dispatch-myhy3',undefined],
    ['小米-MiMo-V2-Flash','mimo'],
    ['XiaomiMiMo','mimo'],
    ['SenseNova-5','sensenova'],
    ['SenseChat-V6','sensenova'],
    ['商汤日日新','sensenova'],
    ['BYTEDANCE/Seed-2.0','doubao'],
    ['doubao-seed-1-8','doubao'],
    ['Seedream-4.0','doubao'],
    ['foo-seed-generator',undefined],
    [providerModelOptionId('gpt-source', 'DeepSeek-V3'), 'deepseek'],
  ])('maps %s to %s', (id, brand) => expect(resolveModelBrand(id)).toBe(brand));
  it('uses actual model labels only as a fallback, never the source/account suffix',()=>{
    expect(resolveModelBrand('opaque-xyz','DeepSeek-V4.1-Flash · AStudio')).toBe('deepseek');
    expect(resolveModelBrand('opaque-xyz','Hy3 · 腾讯 Marvis TENCENT')).toBe('hunyuan');
    expect(resolveModelBrand('opaque-xyz','HY-Vision-2.0-instruct · 腾讯')).toBe('hunyuan');
    expect(resolveModelBrand('opaque-xyz','Custom model · DeepSeek')).toBeUndefined();
    expect(resolveModelBrand('opaque-xyz','Custom model / DeepSeek')).toBeUndefined();
    expect(resolveModelBrand('opaque-xyz','AStudio / DeepSeek-V4.1-Flash','AStudio')).toBe('deepseek');
    expect(resolveModelBrand('Qwen3.5','DeepSeek-V4.1-Flash · AStudio')).toBe('qwen');
    expect(resolveModelBrand('fake-gpt-6','DeepSeek-V4.1-Flash · AStudio')).toBeUndefined();
    expect(resolveModelBrand(providerModelOptionId('deepseek-account','opaque-xyz'),'Unknown model · DeepSeek')).toBeUndefined();
  });
});
