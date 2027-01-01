import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {describe,it,expect} from 'vitest';
import {resourcePresets,listResourcePresets} from '../src/shared/editingResourceCatalog';
import {discoverEditingResources,getEditingResource,previewAgentEditingResource} from '../src/main/mcp/resourceTools';
import {nativeAgentRuntime,nativeAgentTools,runNativeAgent} from '../src/main/magic/nativeAgent';
import {ProjectStore} from '../src/main/state';import {createEmptyProject} from '../src/shared/project';

describe('Resource discovery: execution family, truthful feature search, and actual scoped Agent',()=>{
 it('discovers actual CodeMotion independent of gallery tab, no new or invented preset',()=>{
  expect(resourcePresets).toHaveLength(124);
  const all=listResourcePresets({family:'code_motion'});expect(all).toHaveLength(66);expect(all.every(r=>r.route==='renderOpenDesignMotion'&&r.category==='graphic')).toBe(true);
  expect(listResourcePresets({family:'code_motion',category:'motion'})).toHaveLength(0);
  expect(listResourcePresets({family:'code_motion',query:'光效'}).map(r=>r.id)).toEqual(expect.arrayContaining(['od_product_light_leak','od_product_liquid','od_vibe_focus_spotlight']));
  expect(listResourcePresets({family:'code_motion',query:'粒子'}).map(r=>r.id)).toEqual(['od_caption_ice_drift']);
  expect(listResourcePresets({family:'code_motion',query:'动态字幕'}).map(r=>r.id)).toEqual(expect.arrayContaining(['od_caption_orbit','od_product_glitch_title']));
  const none=discoverEditingResources({family:'code_motion',query:'倒计时',for_agent:true});expect(none.resources).toHaveLength(0);expect('suggested_queries' in none?none.suggested_queries?.map(q=>q.query):[]).toContain('环形');expect(JSON.stringify(none)).not.toContain('od_');
  const noTheme=discoverEditingResources({family:'code_motion',query:'2027欢迎',for_agent:true});expect(noTheme.count).toBe(0);expect('suggested_queries' in noTheme?noTheme.suggested_queries?.map(q=>q.query):[]).toContain('电影片头');
  const mismatch=discoverEditingResources({family:'code_motion',category:'motion',for_agent:true});expect(mismatch.count).toBe(0);expect(mismatch.guidance).toContain('omit category');
  const page=discoverEditingResources({family:'code_motion',query:'光效',for_agent:true,limit:3});expect(page.resources).toHaveLength(3);expect(page.resources[0]).toMatchObject({execution_family:'code_motion',route:'renderOpenDesignMotion',preview_kind:'rendered',machine:{render_verified:false}});
  const selected=getEditingResource({resource_id:page.resources[0].id});expect(selected.resource.parameters.map(p=>p.key)).toEqual(expect.arrayContaining(['duration','title','themeId']));
  expect(getEditingResource({resource_id:'od_product_light_leak'}).resource.creativeNote).toContain('fixed');
  expect(getEditingResource({resource_id:'od_caption_ice_drift'}).resource.creativeNote).toContain('not word-timed');
  expect(listResourcePresets({query:'od_product_light_leak'})[0].id).toBe('od_product_light_leak');
 });
 it('image-only preview safely refuses audio bytes; no image tools in text-only palette',async()=>{
  const draft=new ProjectStore(true);try{const before=JSON.stringify(draft.project),blocks=await previewAgentEditingResource(draft,{resource_id:'ding'});
   expect(blocks).toHaveLength(1);expect(JSON.parse((blocks[0] as {text:string}).text)).toMatchObject({status:'preview_unavailable',project_changed:false});expect(JSON.stringify(blocks)).not.toContain('audio_base64');expect(JSON.stringify(draft.project)).toBe(before);
   expect(nativeAgentTools().map(t=>t.name)).not.toContain('preview_editing_resource');
  }finally{draft.dispose();}
 });
 it('minimal Pi model selects an actually discovered scene resource and local host renders it, not just title text',async()=>{
  expect(nativeAgentRuntime()).toBeTruthy();const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-resource-reach-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=tmp;
  const draft=new ProjectStore(true);draft.replaceProject(createEmptyProject(320,180,20),false);const before=JSON.stringify(draft.project);
  let n=0,problem:unknown,chosen='',receipt:any;
  const server=http.createServer(async(req,res)=>{try{let raw='';for await(const b of req)raw+=String(b);const message=JSON.parse(raw);const names=message.tools.map((x:any)=>x.function.name);expect(names).not.toContain('preview_editing_resource');expect(names).not.toContain('get_frame');
   res.writeHead(200,{'Content-Type':'text/event-stream'});const chunk=(delta:unknown,finish_reason:string|null)=>res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason}]})+'\n\n');
   const tool=(name:string,args:object)=>{chunk({role:'assistant',tool_calls:[{index:0,id:'resource-'+n,type:'function',function:{name,arguments:JSON.stringify(args)}}]},null);chunk({},'tool_calls');res.end('data: [DONE]\n\n');};
   n++;const last=message.messages.at(-1),payload=last.role==='tool'?JSON.parse(typeof last.content==='string'?last.content:last.content.map((x:any)=>x.text).join('')):undefined;
   if(n===1)return tool('list_editing_resources',{family:'code_motion',query:'电影片头'});
   if(n===2){chosen=payload.resources.find((x:any)=>x.id==='od_product_light_leak').id;expect(payload.resources[0].execution_family).toBe('code_motion');return tool('get_editing_resource',{resource_id:chosen});}
   if(n===3){expect(payload.resource.id).toBe(chosen);expect(JSON.stringify(draft.project)).toBe(before);return tool('apply_editing_resource',{resource_id:chosen,start:0,parameters:{title:'2027',subtitle:'New light',duration:1,themeId:'night-cinema'}});}
   receipt=payload;chunk({role:'assistant',content:'Generated actual scene draft.'},null);chunk({},'stop');res.end('data: [DONE]\n\n');
  }catch(e){problem=e;if(!res.headersSent)res.writeHead(500);res.end();}});
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));try{
   const result=await runNativeAgent({config:{baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',apiKey:'fake-local-test-only',model:'mock-model'},prompt:'Use the movie-opening light resource to make a synthetic 2027 scene.',systemPrompt:'Use exact discovered resource contract.',draft,signal:new AbortController().signal,isCurrentProject:()=>true});
   expect(problem).toBeUndefined();expect(result.ok,result.summary).toBe(true);expect(n).toBe(4);expect(receipt).toMatchObject({ok:true,resource_id:chosen,project_changed:true});
   const clip=draft.project.clips.find(c=>c.id===receipt.clip_id)!;expect(clip.openDesignMotion).toMatchObject({presetId:chosen,title:'2027'});expect(clip.kind).toBe('video');const asset=draft.project.assets.find(a=>a.id===clip.assetID)!;expect(fs.statSync(asset.path).size).toBeGreaterThan(1000);expect(asset.duration).toBeGreaterThan(.8);expect(JSON.stringify(draft.project)).not.toBe(before);
  }finally{await draft.waitForIdle();draft.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(tmp,{recursive:true,force:true});}
 },120000);
});
