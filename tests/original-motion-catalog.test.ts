import {describe,it,expect} from 'vitest';
import {createResourceValues,getResourcePreset,resourcePresets} from '../src/shared/editingResourceCatalog';
import {getOpenDesignPreset,openDesignPresets,openDesignCodeMotionSpec} from '../src/shared/openDesignPresets';
import {ORIGINAL_MOTION_INPUTS} from '../src/shared/originalMotionInputs';
import {getVideoStyleCard} from '../src/shared/videoStyleCards';
import {getVideoDirectorMethod} from '../src/shared/videoDirectorMethods';
import {discoverEditingResources} from '../src/main/mcp/resourceTools';

describe('Original reference-inspired motion library',()=>{
 it('registers every actual original effect exactly once with both renderer and MCP schemas',()=>{
   const entries=Object.entries(ORIGINAL_MOTION_INPUTS);
   expect(entries.length).toBe(31);
   expect(resourcePresets.length).toBe(58+openDesignPresets.length);
   expect(new Set(resourcePresets.map(x=>x.id)).size).toBe(resourcePresets.length);
   for(const [id,input] of entries){
     expect(getOpenDesignPreset(id),id).toBeDefined();
     const preset=getResourcePreset(id)!;
     expect(preset).toMatchObject({id,category:'graphic',route:'renderOpenDesignMotion',previewFidelity:'rendered',mcpReady:true,applyMode:'timeline-content'});
     expect(preset.parameters.find(x=>x.key==='subtitle')?.description).toContain(input.subtitleEn);
     expect(createResourceValues(preset)).toMatchObject({title:input.title,subtitle:input.subtitle,themeId:input.theme,duration:input.duration});
     expect(preset.visualIntents.length,id).toBeGreaterThan(0);
     const html=openDesignCodeMotionSpec({presetId:id,title:input.title,subtitle:input.subtitle,accentColor:'',themeId:input.theme,duration:input.duration},640,360,12).html!;
     expect(html,id).toContain('__vectrailSeek');
   }
 });
 it('discovers relevant native choices by semantic intent and keeps actual evidence separate',()=>{
   const q=discoverEditingResources({intent:'comparison',style_id:'data-editorial',director_method_id:'graphic-information'});
   expect(q.resources.map(x=>x.id)).toEqual(expect.arrayContaining(['od_vibe_time_compression','od_adu_spatial_data_city','od_adu_decision_balance']));
   const process=discoverEditingResources({intent:'process',style_id:'tech-opinion',director_method_id:'process-reveal'});
   expect(process.resources.map(x=>x.id)).toEqual(expect.arrayContaining(['od_vibe_prompt_composer','od_adu_card_assembly','od_vibe_chapter_ruler','od_vibe_cascade_steps']));
   const evidence=discoverEditingResources({intent:'evidence',style_id:'tech-opinion',director_method_id:'evidence-first'});
   expect(evidence.resources[0].id).toBe('recording_focus');
   expect(evidence.resources.map(x=>x.id)).not.toContain('od_vibe_prompt_composer');
   expect(evidence.resources.map(x=>x.id)).not.toContain('od_vibe_document_evidence');
   expect(getVideoStyleCard('concept-explainer')?.uses.flatMap(x=>x.resourceIds)).toContain('od_vibe_relation_topology');
   expect(getVideoDirectorMethod('editorial-metaphor')?.resourceCandidates.map(x=>x.id)).toContain('od_adu_card_assembly');
 });
});
