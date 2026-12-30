import {describe,it,expect} from 'vitest';
import {resourcePresets,resourceCategories,searchResourcePresets,getResourcePreset,listResourcePresets,createResourceValues} from '../src/shared/editingResourceCatalog';
import * as compatibility from '../src/renderer/components/resourceCatalog';
import {openDesignPresets, supportsOpenDesignImage} from '../src/shared/openDesignPresets';
import {TALKING_HEAD_LAYOUTS} from '../src/shared/talkingHeadLayoutPresets';

const originalIds = [
  'whoosh','flashback','ding','pop','click','typing','impact','radio',
  'diandian-flat-scroll','diandian-perspective-floor-revised','diandian-mirrored-revised','warm_room','checker','dark_repeat','comic_radial','solid',
  'classic','viralPill','varietyYellow','neonGlow','editorialMix','layeredSerif','keyword',
  'dissolve','dipToBlack','wipe','slideLeft','slideUp','zoomIn','whipPan','flashWhite','circleIris','zoomOut',
  'circle','rect','comparison','fade_up','fade_in','slide_in','pointer','recording_focus',
  'data_explainer','jack_split_bars','jack_flow','pika_browser_gallery','proof_board','paragraph','chapter','version','price','short'
];
describe('shared editing resource discovery contract',()=>{
  it('retains original resource IDs, plus current OpenDesign presets, with renderer identity',()=>{
    expect(resourceCategories).toHaveLength(7);
    expect(originalIds).toHaveLength(51);
    expect(resourcePresets.map(p=>p.id)).toEqual([...TALKING_HEAD_LAYOUTS.map(p=>p.id),...openDesignPresets.map(p=>p.id),...originalIds]);
    expect(new Set(resourcePresets.map(p=>p.id)).size).toBe(51+TALKING_HEAD_LAYOUTS.length+openDesignPresets.length);
    expect(compatibility.resourcePresets).toBe(resourcePresets);
    expect(compatibility.createResourceValues).toBe(createResourceValues);
  });
  it('lists by category, finds bilingual terms and resolves exact ID without mutating',()=>{
    const snapshot=JSON.stringify(resourcePresets);
    expect(searchResourcePresets('background','grid 网格').map(p=>p.id)).toEqual(originalIds.slice(8,11));
    expect(listResourcePresets({category:'sound',query:'whoosh'}).map(p=>p.id)).toEqual(['whoosh']);
    expect(listResourcePresets({category:'graphic',query:'OpenDesign'})).toHaveLength(openDesignPresets.length);
    expect(listResourcePresets({category:'transition'})).toHaveLength(10);
    expect(getResourcePreset('DISSOLVE')).toBeUndefined();
    expect(getResourcePreset('dissolve')?.route).toBe('applyReferenceTool.transition');
    expect(listResourcePresets({mcpReady:true})).toHaveLength(resourcePresets.length);
    expect(JSON.stringify(resourcePresets)).toBe(snapshot);
  });
  it('maps seven visual intents to existing resources, ranks candidates and supports category intersection',()=>{
    const compare=listResourcePresets({intent:'comparison'});expect(compare[0].id).toBe('comparison');expect(compare.every(x=>x.visualIntents.includes('comparison'))).toBe(true);
    expect(listResourcePresets({intent:'comparison',category:'pip'}).map(x=>x.id)).toEqual(['comparison']);
    expect(listResourcePresets({intent:'process'}).map(x=>x.id)).toContain('od_editorial_review_pins');
    expect(listResourcePresets({query:'展示证据'}).map(x=>x.id)).toContain('recording_focus');
  });
  it('publishes accurate parameter keys, constraints, and route distinctions',()=>{
    const all=resourcePresets;
    for (const p of all) {
      expect(p.mcpTool).toBe('apply_editing_resource');
      expect(p.route.length).toBeGreaterThan(0);
      expect(p.useCases.length).toBeGreaterThan(0);
      expect(new Set(p.parameters.map(v=>v.key)).size).toBe(p.parameters.length);
      const defaults=createResourceValues(p);
      for(const parm of p.parameters){
        expect(parm.description).toBeTruthy();
        if(parm.defaultValue!==undefined&&parm.type==='number'){
          expect(typeof parm.defaultValue).toBe('number');
          if(parm.min!==undefined) expect(parm.defaultValue as number).toBeGreaterThanOrEqual(parm.min);
          if(parm.max!==undefined) expect(parm.defaultValue as number).toBeLessThanOrEqual(parm.max);
        }
        // Optional numeric engine defaults may not exist on the old UI object.
        expect(parm.key in defaults || ['leftValue','rightValue','replaceClipId'].includes(parm.key)).toBe(true);
      }
    }
    const p=getResourcePreset('keyword')!;
    expect(p.applyMode).toBe('project-style');
    expect(p.parameters.find(x=>x.key==='title')?.required).toBe(true);
    expect(p.requires.join(' ')).toContain('word-timed');
    expect(getResourcePreset('circle')?.parameters.find(x=>x.key==='assetId')?.required).toBe(true);
    expect(getResourcePreset('fade_up')?.parameters.find(x=>x.key==='targetId')?.required).toBe(true);
    expect(getResourcePreset('jack_flow')?.parameters.find(x=>x.key==='secondAssetId')?.type).toBe('string');
    expect(createResourceValues(getResourcePreset('pika_browser_gallery')!).unit).toBe('camera');
    expect(createResourceValues(getResourcePreset('data_explainer')!)).toMatchObject({leftValue:36,rightValue:62});
    expect(createResourceValues(getResourcePreset('jack_split_bars')!)).toMatchObject({leftValue:64,rightValue:88});
    expect(getResourcePreset('comparison')!.requires.join(' ')).toContain('placeholders');
    expect(getResourcePreset('classic')!.requires.join(' ')).toContain('before enabling captions');
    expect(getResourcePreset('whoosh')?.previewFidelity).toBe('audio');
    expect(getResourcePreset('diandian-flat-scroll')?.previewFidelity).toBe('rendered');
    expect(getResourcePreset('dissolve')?.previewFidelity).toBe('illustrative');
    for(const p of all.filter(x=>x.route==='renderOpenDesignMotion')){
      expect(p.previewFidelity).toBe('rendered');
      expect(p.parameters.some(x=>x.key==='themeId')).toBe(true);
      expect(p.parameters.some(x=>x.key==='assetId')).toBe(supportsOpenDesignImage(p.id));
    }
  });
});
