import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {beforeEach,afterEach,describe,it,expect} from 'vitest';
import {createElement} from 'react';import {renderToStaticMarkup} from 'react-dom/server';
import {ModelCapabilityEditor} from '../src/renderer/components/ModelCapabilityEditor';
import {checkedModelCapability,effectiveModelCapability,manualCapabilityEdit,catalogEditsForUnknownModels} from '../src/shared/modelCapabilities';
import {saveProvider,listProviders,bindNativeProvider,acquireNativeProvider,clearTemporaryProviderKeys,setProviderSecretStorage,inspectModelInventory} from '../src/main/providerProfiles';
import {listProviderModels} from '../src/main/providerCatalog';
import {saveCloudAiConfig} from '../src/main/settings';
import {extractCatalogCapability} from '../src/main/providerCapabilityReceipts';
import {providerModelOptionId,LEGACY_PROFILE_ID,type ProviderDraft} from '../src/shared/providerProfiles';
let cache:string,prior:string|undefined;const servers:http.Server[]=[];
beforeEach(()=>{prior=process.env.VECTRAIL_CACHE_DIR;cache=fs.mkdtempSync(path.join(os.tmpdir(),'vt-capability-'));process.env.VECTRAIL_CACHE_DIR=cache;setProviderSecretStorage(undefined);clearTemporaryProviderKeys();});
afterEach(async()=>{for(const s of servers.splice(0)){s.closeAllConnections();await new Promise<void>(r=>s.close(()=>r()));}clearTemporaryProviderKeys();setProviderSecretStorage(undefined);if(prior===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prior;fs.rmSync(cache,{recursive:true,force:true});});
const draft=(name:string,baseUrl='https://example.invalid/v1',apiKey:string|undefined='local-fixture-key'):ProviderDraft=>({name,baseUrl,protocol:'openai-chat',authKind:'api-key',source:'manual',apiKey,models:['same-model','name-1M']});
const manual={kind:'manual' as const,contextWindow:1000000,maxOutputTokens:32768};
describe('Provider exact model token limits: no live inference',()=>{
 it('validates known and individually unknown values, conservative fallback, ordinary request ceiling and no guessing',()=>{
  expect(effectiveModelCapability(undefined)).toMatchObject({contextWindow:32000,maxOutputTokens:4096,contextKnown:false,outputKnown:false,source:'unknown'});
  expect(effectiveModelCapability({source:'manual',observedAt:1,contextWindow:1000000,maxOutputTokens:65536})).toMatchObject({contextWindow:1000000,maxOutputTokens:65536,ordinaryRequestMaxTokens:4096});
  expect(effectiveModelCapability({source:'manual',observedAt:1,maxOutputTokens:1000000})).toMatchObject({contextWindow:32000,maxOutputTokens:4096,contextKnown:false});
  for(const row of [{contextWindow:'1000000'},{contextWindow:Infinity},{contextWindow:2000001},{contextWindow:1024,maxOutputTokens:1024},{maxOutputTokens:-1},{contextWindow:1},{contextWindow:200000,rawApiKey:'do not expose'}])expect(checkedModelCapability({...row,source:'manual',observedAt:1})).toBeUndefined();
 });
 it('persists manual metadata per account and exact model and passes only that record to trusted leased config',()=>{
  const a=saveProvider({...draft('A'),modelCapabilityEdits:{'same-model':manual}}),b=saveProvider(draft('B'));
  const bound=bindNativeProvider(providerModelOptionId(a.id,'same-model'));
  const lease=acquireNativeProvider(bound);
  expect(lease.config.modelCapability).toMatchObject({source:'manual',contextWindow:1000000,maxOutputTokens:32768});
  expect(()=>saveProvider({...draft('A'),id:a.id,apiKey:undefined,modelCapabilityEdits:{'same-model':{kind:'clear'}}})).toThrow(/in use/);
  lease.release();
  for(const [id,m] of [[a.id,'name-1M'],[b.id,'same-model']]){const c=acquireNativeProvider(bindNativeProvider(providerModelOptionId(id,m)));expect(c.config.modelCapability).toBeUndefined();c.release();}
  expect(listProviders().profiles.find(p=>p.id===a.id)?.modelCapabilities?.['same-model']).toMatchObject({contextWindow:1000000});
  const inventory=inspectModelInventory({view:'models',provider_id:a.id});expect(inventory).toMatchObject({ok:true,rows:[{model_id:'same-model',token_limits:{contextWindow:1000000,source:'manual'},token_limits_status:'saved_not_live_tested'},{model_id:'name-1M',token_limits:null,token_limits_status:'unknown'}]});expect(JSON.stringify(inventory)).not.toContain('local-fixture-key');
  const persisted=fs.readFileSync(path.join(cache,'Config','settings.json'),'utf8');expect(persisted).not.toContain('local-fixture-key');expect(JSON.parse(persisted).providerDirectory.profiles.find((p:any)=>p.id===a.id).modelCapabilities['same-model'].contextWindow).toBe(1000000);
  // Same-account settings save keeps model capabilities, model removal prunes them.
  const edited=saveProvider({...draft('A renamed'),id:a.id,apiKey:undefined});expect(edited.modelCapabilities?.['same-model']).toMatchObject({source:'manual'});
  expect(()=>acquireNativeProvider(bound)).toThrow(/original provider|changed/);
  const pruned=saveProvider({...draft('A renamed'),id:a.id,apiKey:undefined,models:['name-1M']});expect(pruned.modelCapabilities).toEqual({});
 });
 it('rejects forged provenance, invalid unknown values and wrong models; resetting and connection changes clear old metadata',()=>{
  const a=saveProvider({...draft('A'),modelCapabilityEdits:{'same-model':manual}});
  const before=fs.readFileSync(path.join(cache,'Config','settings.json'),'utf8');
  for(const modelCapabilityEdits of [{'same-model':{kind:'manual',source:'measured',contextWindow:1000000}},{'same-model':{kind:'manual',contextWindow:3000000}},{wrong:manual},{'same-model':{kind:'catalog',requestId:'not-a-receipt'}}]){
    expect(()=>saveProvider({...draft('A'),id:a.id,apiKey:undefined,modelCapabilityEdits:modelCapabilityEdits as never})).toThrow();
    expect(fs.readFileSync(path.join(cache,'Config','settings.json'),'utf8')).toBe(before);
  }
  const changed=saveProvider({...draft('A','https://other.invalid/v1','new-fixture-key'),id:a.id});expect(changed.modelCapabilities).toEqual({});
  const override=saveProvider({...draft('A','https://other.invalid/v1'),apiKey:undefined,id:a.id,modelCapabilityEdits:{'same-model':manual}});expect(override.modelCapabilities?.['same-model']).toBeDefined();
  const reset=saveProvider({...draft('A','https://other.invalid/v1'),id:a.id,apiKey:undefined,modelCapabilityEdits:{'same-model':{kind:'clear'}}});expect(reset.modelCapabilities).toEqual({});
 });
 it('actual loopback model catalog declares exact numeric fields without inference; only explicit matching scoped receipt adopts metadata',async()=>{
  const calls:string[]=[];const server=http.createServer((req,res)=>{calls.push(req.method+' '+req.url);res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({data:[{id:'same-model',context_length:1000000,max_output_tokens:65536},{id:'name-1M'},{id:'bad',context_length:200000,context_window:128000,max_output_tokens:'65536'},{id:'secret-local-fixture-key',context_length:1000000}]}));});servers.push(server);await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const url='http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',d=draft('Catalog',url);
  const res=await listProviderModels(d,'cap-receipt');expect(res.models.find(m=>m.id==='same-model')?.capability).toMatchObject({source:'provider-declared',contextWindow:1000000,maxOutputTokens:65536});expect(res.models.find(m=>m.id==='name-1M')?.capability).toBeUndefined();expect(res.models.find(m=>m.id==='bad')?.capability).toBeUndefined();expect(JSON.stringify(res)).not.toContain('local-fixture-key');
  expect(()=>saveProvider({...d,apiKey:'different-key',modelCapabilityEdits:{'same-model':{kind:'catalog',requestId:'cap-receipt'}}})).toThrow(/expired|changed/);
  const a=saveProvider({...d,modelCapabilityEdits:{'same-model':{kind:'catalog',requestId:'cap-receipt'}}});expect(a.modelCapabilities?.['same-model']?.source).toBe('provider-declared');
  expect(calls).toEqual(['GET /v1/models']);
  expect(()=>saveProvider({...d,name:'Other',id:a.id,apiKey:undefined,modelCapabilityEdits:{'same-model':{kind:'catalog',requestId:'cap-receipt'}}})).toThrow(/expired|changed/);
  const unknown=saveProvider({...d,name:'No adopt'});expect(unknown.modelCapabilities).toEqual({});
 });
 it('catalog extraction handles Gemini declared input/output conservatively and ignores ambiguous max_tokens',()=>{
  expect(extractCatalogCapability({inputTokenLimit:1000000,outputTokenLimit:65536},'gemini-native',1)).toEqual({contextWindow:1000000,maxOutputTokens:65536,source:'provider-declared',observedAt:1});
  expect(extractCatalogCapability({id:'gpt-1M',max_tokens:8192},'openai-chat',1)).toBeUndefined();
  expect(extractCatalogCapability({context_length:128000},'openai-chat',1)).toMatchObject({contextWindow:128000});
 });
 it('stages manual presets, validates edits and persists the exact legacy gateway model on save and reopen without silently rebinding',()=>{
  const model='codebuddy/deepseek-v4.1-flash';
  saveCloudAiConfig({baseUrl:'https://example.invalid/v1',model,apiKey:'local-fixture-key'});
  const previous=bindNativeProvider(providerModelOptionId(LEGACY_PROFILE_ID,model));
  const legacy=listProviders().profiles.find(p=>p.id===LEGACY_PROFILE_ID)!;
  const edit=manualCapabilityEdit('1000000','');
  expect(edit).toMatchObject({kind:'manual',contextWindow:1000000});
  expect(manualCapabilityEdit('1000000','1000000')).toBeUndefined();
  expect(manualCapabilityEdit('1M','')).toBeUndefined();
  expect(manualCapabilityEdit('','')).toEqual({kind:'clear'});
  const p=saveProvider({id:legacy.id,name:legacy.name,baseUrl:legacy.baseUrl,protocol:legacy.protocol,authKind:legacy.authKind,source:legacy.source,enabled:legacy.enabled,models:legacy.models,modelCapabilityEdits:{[model]:edit!}});
  const readback=listProviders().profiles.find(p=>p.id===legacy.id)!;
  expect(readback.modelCapabilities?.[model]).toMatchObject({contextWindow:1000000,source:'manual'});
  expect(p.revision).toBe(previous.revision+1);
  expect(()=>acquireNativeProvider(previous)).toThrow();
  const lease=acquireNativeProvider(bindNativeProvider(providerModelOptionId(p.id,model)));
  expect(effectiveModelCapability(lease.config.modelCapability)).toMatchObject({contextWindow:1000000,contextKnown:true,ordinaryRequestMaxTokens:4096});lease.release();
 });
 it('only adopts exact, numeric gateway metadata; previous manual or pending reset wins',()=>{
  const model='codebuddy/deepseek-v4.1-flash',now=1;
  const cap=extractCatalogCapability({contextWindow:1000000,maxOutputTokens:65536},'openai-chat',now)!;
  expect(cap).toMatchObject({contextWindow:1000000,maxOutputTokens:65536});
  expect(extractCatalogCapability({id:model},'openai-chat',now)).toBeUndefined();
  expect(extractCatalogCapability({contextWindow:1000000,context_length:128000},'openai-chat',now)).toBeUndefined();
  expect(extractCatalogCapability({max_input_tokens:128000,contextWindow:1000000},'openai-chat',now)?.contextWindow).toBe(128000);
  const rows=[{id:model,capability:cap},{id:'other/provider-model',capability:cap}];
  expect(catalogEditsForUnknownModels([model,'deepseek-v4.1-flash','other/provider-model'],rows,'req',m=>m===model?{contextWindow:200000,source:'manual',observedAt:1}:undefined)).toEqual({'other/provider-model':{kind:'catalog',requestId:'req'}});
  expect(catalogEditsForUnknownModels([model],rows,'req',()=>undefined,{[model]:{kind:'clear'}})).toEqual({});
 });
 it('real UI component has three presets, manual override, unknown reset, honest no automatic test, and optional adoption',()=>{
  const html=renderToStaticMarkup(createElement(ModelCapabilityEditor,{model:'fixture',onEdit:()=>{},declared:{source:'provider-declared',contextWindow:1000000,observedAt:1},requestId:'r'}));
  for(const id of ['provider-context-preset-128000','provider-context-preset-200000','provider-context-preset-1000000','provider-context-window','provider-max-output-tokens','provider-capability-manual','provider-capability-clear','provider-capability-adopt'])expect(html).toContain(id);
  expect(html).toContain('Unknown');expect(html).toContain('No automatic long-context test');
 });
});
