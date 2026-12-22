import { describe, expect, it } from 'vitest';
import { resourceCategories, resourcePresets, searchResourcePresets } from '../src/renderer/components/resourceCatalog';
import { createResourceValues } from '../src/renderer/components/EditingResourceLibrary';

describe('editing resource catalog', () => {
  it('exposes seven populated categories with unique ids and bilingual names', () => {
    expect(resourceCategories).toHaveLength(7);
    expect(new Set(resourcePresets.map(p => p.id)).size).toBe(resourcePresets.length);
    for (const [category] of resourceCategories) {
      expect(searchResourcePresets(category, '').length).toBeGreaterThan(0);
    }
    expect(resourcePresets.every(p => Boolean(p.titleZh && p.titleEn))).toBe(true);
  });

  it('finds only the most recent versions of the three grid silhouettes', () => {
    const result = searchResourcePresets('background', '网格 grid');
    expect(result.map(p => p.id)).toEqual(['diandian-flat-scroll', 'diandian-perspective-floor-revised', 'diandian-mirrored-revised']);
    expect(result.every(p => createResourceValues(p).speed > 0)).toBe(true);
    expect(searchResourcePresets('sound', 'grid')).toEqual([]);
  });

  it('uses short defaults for transition/timed keyframes and does not preselect media', () => {
    expect(createResourceValues(searchResourcePresets('transition', 'dissolve')[0]).duration).toBe(.22);
    expect(createResourceValues(searchResourcePresets('motion', 'fade_in')[0]).duration).toBe(.3);
    expect(createResourceValues(searchResourcePresets('pip', 'circle')[0]).assetId).toBe('');
    expect(createResourceValues(searchResourcePresets('caption', 'keyword')[0]).title).toBe('');
  });
});
