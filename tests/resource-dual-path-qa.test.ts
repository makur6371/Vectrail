import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MCPServer } from '../src/main/mcp/server';
import { ProjectStore } from '../src/main/state';
import { callMCPTool, MCP_TOOL_DEFINITIONS } from '../src/main/mcp/tools';
import { resourcePresets, resourceCategories, createResourceValues } from '../src/shared/editingResourceCatalog';
import { resourcePresets as uiCatalog } from '../src/renderer/components/resourceCatalog';
import { createEmptyProject, makeClipsForAsset } from '../src/shared/project';
import { encodeRgbaPng } from '../src/main/engine/boardGenerator';
import { openDesignPreviewDocument, projectOpenDesignSpec, previewOpenDesignMotion } from '../src/main/engine/openDesignPlacement';
import { FFPROBE_BIN, FFMPEG_BIN } from '../src/main/engine/ffmpeg';
import { transformAt } from '../src/shared/zoomMove';
const exec=promisify(execFile);
const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-dual-path-qa-'));
const cache=process.env.VECTRAIL_CACHE_DIR;
const key=(p:ProjectStore)=>JSON.stringify(p.project);
async function call(name:string,args:Record<string,unknown>,store:ProjectStore){
 const blocks=await callMCPTool(name,args,store);
 const b=blocks.find(c=>c.type==='text');
 if(!b||b.type!=='text')throw Error('Missing MCP JSON: '+name);
 return {blocks,json:JSON.parse(b.text)};
}
let imagePath:string;
const makeStore=()=>{
 const store=new ProjectStore(), p=createEmptyProject(320,180,12);
 const image={id:'a',path:imagePath,name:'Fixture',duration:6,width:64,height:64,fps:12,kind:'image' as const,hasAudio:false};
 p.assets.push(image);
 const a=makeClipsForAsset(p,image,0,p.videoTracks[0].id,p.audioTracks[0].id,0,2)[0];
 const b=makeClipsForAsset(p,image,2,p.videoTracks[0].id,p.audioTracks[0].id,0,2)[0];
 p.clips.push(a,b);
 store.replaceProject(p,false);store.setPlayhead(1);
 return {store,a:structuredClone(store.project.clips.find(c=>c.id===a.id)!),b:structuredClone(store.project.clips.find(c=>c.id===b.id)!)};
};
beforeAll(()=>{
 process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
 imagePath=path.join(root,'image.png');const rgba=Buffer.alloc(64*64*4);
 for(let i=0;i<rgba.length;i+=4){rgba[i]=i%256;rgba[i+1]=95;rgba[i+2]=210;rgba[i+3]=255;}
 fs.writeFileSync(imagePath,encodeRgbaPng(64,64,rgba));
});
afterAll(()=>{if(cache===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=cache;});
describe('Independent dual-path QA',()=>{
 it('same seven visible categories, same IDs/defaults, MCP discovery is readonly',async()=>{
  expect(resourceCategories).toHaveLength(7);
  expect(uiCatalog.map(p=>p.id)).toEqual(resourcePresets.map(p=>p.id));
  const {store}=makeStore(),before=key(store);
  const ids=MCP_TOOL_DEFINITIONS.map(t=>t.name);
  for(const name of ['list_editing_resources','get_editing_resource','preview_editing_resource','apply_editing_resource'])expect(ids).toContain(name);
  const result=await call('list_editing_resources',{},store);
  const payload=result.json;
  const entries=Array.isArray(payload)?payload:payload.resources??payload.items??payload.presets??payload.entries;
  expect(Array.isArray(entries)).toBe(true);
  const ready=resourcePresets.filter(p=>p.mcpReady);
  const listed=entries.map((p:any)=>p.id??p.resource_id);
  expect(new Set(listed).size).toBe(listed.length);
  for(const p of ready)expect(listed).toContain(p.id);
  for(const id of ['od_product_promo','dissolve','circle','classic','solid','click','fade_up']){
   const {json}=await call('get_editing_resource',{resource_id:id},store);
   const entry=json.resource??json.preset??json;
   expect(entry.id??entry.resource_id).toBe(id);
   expect(resourcePresets.find(p=>p.id===id)).toBeDefined();
  }
  const search=await call('list_editing_resources',{category:'transition',query:'dissolve'},store);
  const found=Array.isArray(search.json)?search.json:search.json.resources??search.json.items??search.json.presets??search.json.entries;
  expect(found.map((x:any)=>x.id??x.resource_id)).toEqual(['dissolve']);
  expect(key(store)).toBe(before);expect(store.undo()).toBe(false);
 });
 it('same actual OpenDesign document, parameter change effects, preview read-only',async()=>{
  const {store}=makeStore(),before=key(store);
  const settings={presetId:'od_product_promo',title:'One <script>alert(1)</script>',subtitle:'Edited & checked',duration:1.5,accentColor:'#3798d2',themeId:'paper-editorial',imageAssetId:'a'};
  const doc=openDesignPreviewDocument(store,settings);
  const spec=projectOpenDesignSpec(store,settings,doc.width,doc.height,store.project.fps);
  expect(doc.html).toBe(spec.html);expect(doc.html).toContain('__vectrailSeek');
  expect(doc.html).not.toContain('<script>alert(1)</script>');
  const sameGroup=openDesignPreviewDocument(store,{...settings,presetId:'od_product_light_leak'});
  expect(sameGroup.html).not.toBe(doc.html);
  const otherTheme=openDesignPreviewDocument(store,{...settings,themeId:'night-cinema'});
  expect(otherTheme.html).not.toBe(doc.html);
  expect(()=>openDesignPreviewDocument(store,{...settings,imageAssetId:'https://example.test/image.png'})).toThrow();
  expect(key(store)).toBe(before);
  const direct=await previewOpenDesignMotion(store,settings,[.4,1.2]);
  expect(direct.base64.length).toBeGreaterThan(500);
  const {blocks}=await call('preview_editing_resource',{resource_id:settings.presetId,start:1,parameters:{title:settings.title,subtitle:settings.subtitle,duration:settings.duration,primary:settings.accentColor,themeId:settings.themeId,assetId:settings.imageAssetId}},store);
  expect(blocks.some(x=>x.type==='image'&&x.data.length>500)).toBe(true);
  expect(key(store)).toBe(before);expect(store.undo()).toBe(false);
 },120000);
 it('all seven resource categories actually apply one undo and no unexpected changes',async()=>{
  const cases=[
   {id:'click',args:{start:1,parameters:{gain:-18}},check:(s:ProjectStore)=>expect(s.project.clips.some(c=>c.kind==='audio'&&c.gainDB===-18)).toBe(true)},
   {id:'solid',args:{start:1,parameters:{primary:'#8a3d61',duration:2}},check:(s:ProjectStore)=>expect(s.project.clips.some(c=>c.kind==='solid'&&c.start===1)).toBe(true)},
   {id:'classic',args:{parameters:{size:46}},check:(s:ProjectStore)=>expect(s.project.captions?.preset).toBe('classic')},
   {id:'dissolve',args:{parameters:{duration:.3}},check:(s:ProjectStore,b:string)=>expect(s.project.clips.find(c=>c.id===b)?.transitionIn?.kind).toBe('dissolve')},
   {id:'circle',args:{start:1,parameters:{assetId:'a',duration:1.5}},check:(s:ProjectStore)=>expect(s.project.clips.some(c=>c.mask?.shape==='circle'&&c.start===1)).toBe(true)},
   {id:'fade_up',args:{parameters:{duration:.5}},check:(s:ProjectStore,b:string)=>{const t=s.project.clips.find(c=>c.id===b)?.transform;expect(t?.keyframes).toHaveLength(2);expect(transformAt(t,0).opacity).toBe(0);expect(transformAt(t,.5).opacity).toBeGreaterThan(.9);}},
   {id:'od_product_promo',args:{start:1,parameters:{title:'QA motion',duration:1.5,themeId:'paper-editorial',assetId:'a'}},check:(s:ProjectStore)=>expect(s.project.clips.some(c=>c.openDesignMotion?.title==='QA motion')).toBe(true)}
  ];
  for(const c of cases){
   const {store,a,b}=makeStore();if(c.id==='classic')store.project.clips.find(x=>x.id===b.id)!.captioned=true;const before=key(store);
   const preset=resourcePresets.find(p=>p.id===c.id)!;
   expect(preset.mcpReady,c.id).toBe(true);
   expect(createResourceValues(preset)).toBeTruthy();
   const result=await call('apply_editing_resource',{resource_id:c.id,...c.args,...(['dissolve','fade_up'].includes(c.id)?{target_clip_id:b.id}:{})},store);
   expect(result.json.ok,c.id).toBe(true);
   expect(key(store),c.id).not.toBe(before);
   c.check(store,b.id);
   expect(store.project.clips.find(x=>x.id===a.id)).toEqual(a);
   expect(store.undo(),c.id).toBe(true);
   expect(key(store),c.id+' one undo').toBe(before);
   expect(store.undo(),c.id+' no hidden undo').toBe(false);
   await store.waitForIdle();
  }
 },180000);
 it('invalid target, locked track, unknown resource and unsupported parameters leave no partial mutation',async()=>{
  const {store,a,b}=makeStore();const before=key(store);
  const invalid=[
   {resource_id:'dissolve',target_clip_id:a.id,parameters:{duration:.3}},
   {resource_id:'fade_up',target_clip_id:'wrong',parameters:{duration:.3}},
   {resource_id:'circle',start:1,parameters:{assetId:'missing'}},
   {resource_id:'nonexistent',start:1},
  ];
  for(const args of invalid){
   let accepted=false;try{const r=await call('apply_editing_resource',args,store);accepted=r.json.ok===true;}catch(_){/* failed tool may throw */}expect(accepted).toBe(false);
   expect(key(store)).toBe(before);expect(store.undo()).toBe(false);
  }
  store.project.videoTracks[0].locked=true;const lockedBefore=key(store);
  let acceptedLocked=false;try{const r=await call('apply_editing_resource',{resource_id:'fade_up',target_clip_id:b.id},store);acceptedLocked=r.json.ok===true;}catch(_){/* failed tool may throw */}expect(acceptedLocked).toBe(false);
  expect(key(store)).toBe(lockedBefore);expect(store.undo()).toBe(false);
 });
 it('actual OD render provides dynamic first/last frames and keeps native placement metadata',async()=>{
  const {store}=makeStore();
  const r=await call('apply_editing_resource',{resource_id:'od_product_promo',start:1,parameters:{title:'Fixture render',duration:1.5,themeId:'paper-editorial'}},store);
  expect(r.json.ok).toBe(true);
  const clip=store.project.clips.find(c=>c.openDesignMotion?.title==='Fixture render')!;
  expect(clip.start).toBe(1);expect(clip.duration).toBeCloseTo(1.5,1);
  const asset=store.project.assets.find(a=>a.id===clip.assetID)!;
  expect(fs.existsSync(asset.path)).toBe(true);
  const probe=JSON.parse((await exec(FFPROBE_BIN,['-v','error','-show_entries','stream=width,height,nb_frames','-of','json',asset.path],{windowsHide:true})).stdout);
  expect(probe.streams[0]).toMatchObject({width:320,height:180});expect(Number(probe.streams[0].nb_frames)).toBeGreaterThan(10);
  const frame=async(t:number)=>(await exec(FFMPEG_BIN,['-v','error','-ss',String(t),'-i',asset.path,'-frames:v','1','-vf','scale=32:32','-f','rawvideo','-pix_fmt','rgb24','-'],{encoding:'buffer',windowsHide:true})).stdout;
  const [early,late]=await Promise.all([frame(.15),frame(1.2)]);
  expect(Buffer.from(early).length).toBe(3072);expect(Buffer.from(late).length).toBe(3072);
  expect(Buffer.from(early).equals(Buffer.from(late))).toBe(false);
  console.log('DUAL_PATH_QA_MP4',asset.path,probe.streams[0]);
 },120000);
 it('replaces same original OpenDesign clip with local image, then undo and reject wrong target',async()=>{
  const {store,a}=makeStore();
  const initial=await call('apply_editing_resource',{resource_id:'od_product_promo',start:1,parameters:{title:'Original picture',duration:1,assetId:'a'}},store);
  const id=initial.json.clip_id; expect(id).toBeTruthy();
  const before=key(store),count=store.project.clips.length,n=store.undoStack.length;
  const changed=await call('apply_editing_resource',{resource_id:'od_product_promo',parameters:{replaceClipId:id,title:'Retitled picture',duration:1.5,assetId:'a'}},store);
  expect(changed.json.clip_id).toBe(id);expect(store.project.clips.length).toBe(count);
  expect(store.project.clips.find(c=>c.id===id)).toMatchObject({id,start:1,openDesignMotion:{title:'Retitled picture',imageAssetId:'a'}});
  expect(store.undoStack.length).toBe(n+1);expect(store.undo()).toBe(true);expect(key(store)).toBe(before);
  await expect(call('apply_editing_resource',{resource_id:'od_product_promo',parameters:{replaceClipId:a.id}},store)).rejects.toThrow();
  expect(key(store)).toBe(before);expect(store.undoStack.length).toBe(n);
  await store.waitForIdle();
 },120000);
 it('batch resource failure is protocol failure and later stages stop, previous valid stage has single undo',async()=>{
  const {store}=makeStore();const server=new MCPServer(store),before=key(store);
  const response=await server.handleRpc({id:1,jsonrpc:'2.0',method:'tools/call',params:{name:'run_mcp_batch',arguments:{steps:[
    {tool:'apply_editing_resource',args:{resource_id:'comparison',start:1,parameters:{duration:1.5}}},
    {tool:'apply_editing_resource',args:{resource_id:'circle',start:1,parameters:{assetId:'missing'}}},
    {tool:'apply_editing_resource',args:{resource_id:'click',start:2}}
  ]}}});
  const result=response?.result as {isError:boolean;content:Array<{type:string;text:string}>};
  expect(result.isError).toBe(true);
  expect(JSON.parse(result.content[0].text)).toMatchObject({ok:false,completed_steps:1,total_steps:3});
  expect(store.project.clips.some(c=>c.kind==='audio')).toBe(false);
  expect(store.project.clips.length).toBeGreaterThan(2);
  expect(store.undoStack).toHaveLength(1);
  expect(store.undo()).toBe(true);expect(key(store)).toBe(before);
 });

});
