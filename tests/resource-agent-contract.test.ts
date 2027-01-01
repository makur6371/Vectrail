import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe,it,expect } from 'vitest';
import { ProjectStore } from '../src/main/state';
import { callMCPTool } from '../src/main/mcp/tools';
import { resourcePresets,resourceCategories } from '../src/shared/editingResourceCatalog';
import { createEmptyProject } from '../src/shared/project';
import { encodeRgbaPng } from '../src/main/engine/boardGenerator';
import { nativeAgentTools } from '../src/main/magic/nativeAgent';
function makeCall(store:ProjectStore){return async(name:string,args:Record<string,unknown>={})=>{
 const out=await callMCPTool(name,args,store,'contract-test');const t=out.find(b=>b.type==='text');if(t?.type!=='text')throw Error('No text result');return JSON.parse(t.text);
};}
describe('Agent catalog contract: candidate is not evidence or rendered result',()=>{
 it('all 124 unique IDs have machine state, actual route, constraints, and bounded paginated discovery',async()=>{
 const store=new ProjectStore();const call=makeCall(store),ids:string[]=[];
 try{
 const before=JSON.stringify(store.project),offsets:number[]=[];let offset:number|null=0;
 while(offset!==null){const page=await call('list_editing_resources',{for_agent:true,offset,limit:8});expect(page.count).toBe(124);expect(JSON.stringify(page).length).toBeLessThan(16000);expect(page.resources.length).toBeLessThanOrEqual(8);
 offsets.push(offset);for(const p of page.resources){ids.push(p.id);expect(p.machine.state).toMatch(/ready_to_configure|needs_input|needs_evidence|illustrative_only|unavailable/);expect(p.machine.render_verified).toBe(false);expect(p.machine.pacing).toBeTruthy();expect(p.machine.route_discovered).toBe(true);}
 offset=page.next_offset;}
 expect(new Set(ids).size).toBe(124);expect([...ids].sort()).toEqual(resourcePresets.map(p=>p.id).sort());expect(offsets).toHaveLength(16);
 const routes=new Set<string>(),states:Record<string,number>={};
 for(const id of ids){const {resource,machine}=await call('get_editing_resource',{resource_id:id});expect(resource.id).toBe(id);expect(resource.parameters.every((x:any)=>!!x.description)).toBe(true);expect(resource.route).toBeTruthy();expect(resource.useCases.length).toBeGreaterThan(0);expect(machine.required_parameters.every((k:string)=>resource.parameters.some((p:any)=>p.key===k))).toBe(true);routes.add(resource.route);states[machine.state]=(states[machine.state]??0)+1;}
 expect(routes.size).toBeGreaterThan(10);expect(states.illustrative_only).toBe(1);expect(states.needs_evidence).toBeGreaterThan(7);expect(states.needs_input).toBeGreaterThan(12);expect(JSON.stringify(store.project)).toBe(before);
 const results=await call('list_editing_resources',{for_agent:true,intent:'evidence',style_id:'tech-opinion',director_method_id:'evidence-first'});
 expect(results.resources[0].match_reasons.length).toBeGreaterThan(0);
 expect(nativeAgentTools().map(t=>t.name)).toEqual(expect.arrayContaining(['list_editing_resources','get_editing_resource','apply_editing_resource']));
 console.log('CATALOG',ids.length,'routes',routes.size,'empty project states',states,'page chars',JSON.stringify(results).length);
 }finally{store.dispose();}
 });
 it('accepts canonical IDs and official display names without weakening filters; strict external MCP errors remain',async()=>{
 const store=new ProjectStore(),call=makeCall(store);
 try{
   const before=JSON.stringify(store.project);
   for(const [id,zh,en] of resourceCategories){
     const canonical=await call('list_editing_resources',{category:id,for_agent:true,limit:12});
     for(const category of [zh,en,' '+en.toUpperCase()+' ']){
       const aliased=await call('list_editing_resources',{category,for_agent:true,limit:12});
       expect(aliased).toEqual(canonical);
     }
     expect(canonical.resources.every((r:any)=>r.category===id)).toBe(true);
   }
   const empty=await call('list_editing_resources',{category:'backgrounds',query:'textured paper grid graphite minimal',for_agent:true});
   expect(empty.count).toBe(0);expect(empty.guidance).toContain('one or two');
   for(const args of [{category:'invented'},{category:'__proto__'},{intent:'invented'},{limit:99},{offset:-1},{query:'x'.repeat(501)},{mcp_ready:'true'},{unsupported:'x'}]){
     await expect(call('list_editing_resources',args)).rejects.toThrow();
   }
   await expect(call('get_editing_resource',{resource_id:'missing'})).rejects.toThrow();
   await expect(call('apply_editing_resource',{resource_id:'missing',start:0})).rejects.toThrow();
   expect(JSON.stringify(store.project)).toBe(before);
 }finally{store.dispose();}
 });
 it('rejects ungrounded examples, malformed factual fields, and fake evidence before mutation; honest exact numeric apply works',async()=>{
 const store=new ProjectStore();const call=makeCall(store);
 try{
 const before=JSON.stringify(store.project),undo=store.undoStack.length;
 const invalid=[
 {resource_id:'data_explainer',start:0},
 {resource_id:'data_explainer',start:0,evidence_refs:[{kind:'user_statement',ref:'fixture: 3 and 9 samples'}],parameters:{title:'Samples',leftValue:3,rightValue:9}},
 {resource_id:'od_edu_editorial_chart',start:0,evidence_refs:[{kind:'asset',ref:'missing'}],parameters:{title:'Trend',subtitle:'A:2|B:3'}},
 {resource_id:'od_edu_editorial_chart',start:0,evidence_refs:[{kind:'user_statement',ref:'fixture data A:2|B:3'}],parameters:{title:'Trend',subtitle:'A|B'}},
 {resource_id:'od_adu_spatial_data_city',start:0,evidence_refs:[{kind:'user_statement',ref:'fixture data A 2 B 3'}],parameters:{title:'Trend',subtitle:''}},
 {resource_id:'od_edu_stat',start:0,evidence_refs:[{kind:'user_statement',ref:'fixture percent'}],parameters:{title:'Metric',subtitle:'150%|rate'}},
 {resource_id:'od_vibe_time_compression',start:0,evidence_refs:[{kind:'user_statement',ref:'fixture duration'}],parameters:{title:'Time',subtitle:'oops'}},
 {resource_id:'od_vibe_document_evidence',start:0,evidence_refs:[{kind:'user_statement',ref:'fixture excerpt'}],parameters:{title:'Quote',subtitle:'no source'}},
 {resource_id:'comparison',start:0,evidence_refs:[{kind:'user_statement',ref:'fixture comparison'}],parameters:{title:'Compare'}},
 {resource_id:'proof_board',start:0},
 {resource_id:'pointer',start:0,evidence_refs:[{kind:'user_statement',ref:'fixture metric'}],parameters:{title:'Value'}},
 {resource_id:'price',start:0},
 {resource_id:'od_editorial_metric_wall',start:0},
 {resource_id:'od_vibe_prompt_composer',start:0,intent:'evidence'},
 ];
 for(const args of invalid){await expect(call('apply_editing_resource',args),args.resource_id).rejects.toThrow();expect(JSON.stringify(store.project)).toBe(before);expect(store.undoStack.length).toBe(undo);}
 const applied=await call('apply_editing_resource',{resource_id:'data_explainer',start:0,parameters:{title:'Fixture samples',subtitle:'Group A',unit:'Group B',leftValue:3,rightValue:9},evidence_refs:[{kind:'user_statement',ref:'Synthetic fixture supplied values: Group A 3 samples, Group B 9 samples.'}]});
 expect(applied.ok).toBe(true);expect(applied.affected_clips.length).toBeGreaterThan(5);expect(applied.evidence_status).toContain('not independently verified');expect(applied.applied_parameters).toMatchObject({leftValue:3,rightValue:9});
 expect(store.undo()).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
 // Preview is still explicitly illustrative via manual/preview route. No real fact committed.
 const preview=await callMCPTool('preview_editing_resource',{resource_id:'data_explainer',start:0,preview_time:1},store);
 expect(preview.some(b=>b.type==='image')).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
 console.log('FACTS',invalid.length,'unsafe calls refused before edit; genuine labelled fixture data applied and undone');
 }finally{store.dispose();}
 });
 it('real two-asset comparison requires distinct verified IDs; assets are located not fact-checked',async()=>{
 const store=new ProjectStore();const call=makeCall(store),temp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-resource-proof-'));
 try{
 store.replaceProject(createEmptyProject(360,640,24),false);
 const pics=[0,1].map(i=>{const file=path.join(temp,'fixture-'+i+'.png'),rgba=Buffer.alloc(16*16*4);for(let j=0;j<rgba.length;j+=4){rgba[j]=i?230:20;rgba[j+2]=i?20:230;rgba[j+3]=255;}fs.writeFileSync(file,encodeRgbaPng(16,16,rgba));return file;});
 const [a,b]=await store.importFiles(pics);await store.waitForIdle();const before=JSON.stringify(store.project);
 const args={resource_id:'proof_board',start:0,parameters:{title:'Synthetic source comparison',assetId:a.id,secondAssetId:b.id,duration:1.5}};
 await expect(call('apply_editing_resource',{...args,evidence_refs:[{kind:'asset',ref:a.id}]})).rejects.toThrow('each required');
 await expect(call('apply_editing_resource',{...args,parameters:{...args.parameters,secondAssetId:a.id},evidence_refs:[{kind:'asset',ref:a.id}]})).rejects.toThrow('distinct');
 expect(JSON.stringify(store.project)).toBe(before);
 const result=await call('apply_editing_resource',{...args,evidence_refs:[{kind:'asset',ref:a.id},{kind:'asset',ref:b.id}]});
 expect(result.project_changed).toBe(true);expect(store.project.clips.filter(x=>x.assetID).map(x=>x.assetID)).toEqual(expect.arrayContaining([a.id,b.id]));expect(result.evidence_status).toContain('not independently verified');
 }finally{store.dispose();fs.rmSync(temp,{recursive:true,force:true});}
 },30000);
 it('ordinary talking-head planning is read-only by default; no numeric chart recommendation for emphasis',async()=>{
 const store=new ProjectStore();const call=makeCall(store);
 try{
 const vidTrack=store.project.videoTracks[0].id;
 store.mutate(p=>{p.clips.push({id:'speaker',kind:'video',trackID:vidTrack,assetID:'synthetic-transcript',start:0,duration:3,sourceStart:0} as any);});
 store.transcripts['synthetic-transcript']={duration:3,words:[{start:.3,end:.8,text:'important'}]};
 const before=JSON.stringify(store.project),undo=store.undoStack.length;
 const result=await call('plan_talking_head_packaging',{clip_id:'speaker'});
 expect(JSON.stringify(store.project)).toBe(before);expect(store.undoStack.length).toBe(undo);
 expect(result.segments.find((s:any)=>s.category==='emphasis_word').suggestedTemplate).toBe('talk_pack_frame');
 await call('plan_talking_head_packaging',{clip_id:'speaker',apply_emphasis:true});
 expect(store.project.captions?.emphasisWords).toContain('important');expect(store.project.clips.find(x=>x.id==='speaker')?.captioned).toBe(true);
 }finally{store.dispose();}
 });
});
