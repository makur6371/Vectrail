import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {describe,it,expect} from 'vitest';
import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';
import {WorkbenchPermissionGate} from '../src/main/magic/supervisor/permissionGate';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {saveCloudAiConfig,setFullPiSdkEnabled} from '../src/main/settings';
import {providerModelOptionId,LEGACY_PROFILE_ID} from '../src/shared/providerProfiles';
import {bindNativeProvider,inspectModelInventory,saveProvider,markProviderVerification,setProviderSecretStorage,clearTemporaryProviderKeys,listProviders} from '../src/main/providerProfiles';
import {nativeAgentRuntime} from '../src/main/magic/nativeAgent';
import {getDurableDataDir} from '../src/main/engine/ffmpeg';

describe('Home provider/model metadata inventory',()=>{
 it('does not migrate a fresh legacy settings file; reports corrupted directory as unavailable, not zero',()=>{
   const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-provider-inventory-fresh-')),old=process.env.VECTRAIL_CACHE_DIR;
   process.env.VECTRAIL_CACHE_DIR=tmp;
   try {
     const file=path.join(getDurableDataDir('Config'),'settings.json');
     expect(fs.existsSync(file)).toBe(false);
     const result=inspectModelInventory({});
     expect(result).toMatchObject({ok:true,persisted_directory:false,totals:{declared_provider_count:1,configured_provider_count:0,declared_model_entries:1,configured_model_entries:0,ready_by_metadata_model_entries:0}});
     expect(fs.existsSync(file)).toBe(false);
     fs.writeFileSync(file,'{broken settings');
     expect(inspectModelInventory({})).toMatchObject({ok:false,status:'inventory_unavailable'});
     expect(inspectModelInventory({})).not.toHaveProperty('totals');
     expect(fs.readFileSync(file,'utf8')).toBe('{broken settings');
   }finally{if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(tmp,{recursive:true,force:true});}
 });
 it('same saved directory counts, redacted paginated model metadata, actual Home gate/wire count request without unrelated status',async()=>{
   expect(nativeAgentRuntime()).toBeTruthy();
   const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-home-model-inventory-')),old=process.env.VECTRAIL_CACHE_DIR;
   process.env.VECTRAIL_CACHE_DIR=tmp;
   setProviderSecretStorage(undefined);clearTemporaryProviderKeys();
   const workspace=new ProjectWorkspaceService(path.join(tmp,'projects')),store=new ProjectStore(),manager=new AgentSessionManager(store);
   const project=workspace.createProject({name:'Fixture project, prior unrelated issue'});
   const projectBefore=fs.readFileSync(project.canonicalProjectPath,'utf8');
   let dispatch=0,approval=0,probes=0,decrypts=0,requestCount=0,problem:unknown,actualInventory:any;
   let phase:'prior'|'count'='prior';const events:string[]=[],providerCalls:string[]=[];
   const host={isIdle:()=>true,prepareForSession:()=>{dispatch++;throw Error('not authorized');},acquire:()=>{dispatch++;throw Error('not authorized');}};
   const chunk=(res:http.ServerResponse,delta:unknown,finish:string|null)=>res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason:finish}]})+'\n\n');
   const server=http.createServer(async(req,res)=>{
     try{
       let raw='';for await(const b of req)raw+=String(b);const data=JSON.parse(raw);requestCount++;providerCalls.push(req.url??'');
       expect(req.url).toBe('/v1/chat/completions');
       expect(req.headers.authorization).toBe('Bearer loopback-test-key');
       const names=(data.tools??[]).map((t:any)=>t.function.name);
       expect(names).toContain('inspect_model_inventory');expect(names).not.toContain('workspace_create');expect(names).not.toContain('workspace_handoff');expect(names).not.toContain('download_media');
       const system=data.messages.filter((m:any)=>m.role==='system').map((m:any)=>JSON.stringify(m.content)).join('\n');
       expect(system).toContain('CURRENT user request');expect(system).toContain('Do not volunteer unrelated project/task histories');
       res.writeHead(200,{'Content-Type':'text/event-stream'});
       const answer=(text:string)=>{chunk(res,{role:'assistant',content:text},null);chunk(res,{},'stop');res.end('data: [DONE]\n\n');};
       if(phase==='prior')return answer('Historical fixture message mentions an unrelated project failure; do not treat it as current status.');
       const last=data.messages.at(-1);
       if(last?.role==='tool'){
         actualInventory=JSON.parse(typeof last.content==='string'?last.content:last.content.map((x:any)=>x.text).join(''));
         return answer('配置 '+actualInventory.totals.configured_provider_count+' 个供应商、'+actualInventory.totals.configured_model_entries+' 个模型条目；实时可用性未测试。');
       }
       // This is a deterministic fixture, not a claims test of a real model.
       // It verifies the exact requested relevant read tool, not a status lookup.
       expect(data.messages.some((m:any)=>JSON.stringify(m.content).includes('unrelated project failure'))).toBe(true);
       chunk(res,{role:'assistant',tool_calls:[{index:0,id:'inventory_count',type:'function',function:{name:'inspect_model_inventory',arguments:'{}'}}]},null);
       chunk(res,{},'tool_calls');res.end('data: [DONE]\n\n');
     }catch(e){problem=e;if(!res.headersSent)res.writeHead(500);res.end();}
   });
   await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
   try{
     setFullPiSdkEnabled(false);
     saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',apiKey:'loopback-test-key',model:'mock-model'});
     setProviderSecretStorage({available:()=>true,encrypt:s=>Buffer.from(s).toString('base64'),decrypt:s=>Buffer.from(s,'base64').toString()});
     const a=saveProvider({name:'Provider A',baseUrl:'https://example.invalid/private-api-path/v1',apiKey:'private-fixture-key-a',protocol:'openai-chat',authKind:'api-key',source:'manual',enabled:true,models:['same/model','test-model','https://bad-label.invalid/private?token=hidden']});
     const b=saveProvider({name:'https://bad-provider-label.invalid/private?secret=hidden2',baseUrl:'https://example.invalid/another-private-path/v1',apiKey:'private-fixture-key-b',protocol:'openai-chat',authKind:'gateway-key',source:'manual',enabled:false,models:['same/model','other-model']});
     markProviderVerification(bindNativeProvider(providerModelOptionId(a.id,'same/model')),true);
     markProviderVerification(bindNativeProvider(providerModelOptionId(a.id,'test-model')),false);
     // Stored credentials remain configured but the process has not unlocked
     // them since start. Inventory must not prompt/attempt vault access.
     setProviderSecretStorage({available:()=>{probes++;throw Error('PRIVATE_OS_VAULT_ERROR');},encrypt:()=>{throw Error('must not encrypt');},decrypt:()=>{decrypts++;throw Error('must not decrypt');}});
     const saved=listProviders();
     const settings=path.join(getDurableDataDir('Config'),'settings.json'),settingsBefore=fs.readFileSync(settings,'utf8');
     const count=inspectModelInventory({});
     expect(count).toMatchObject({ok:true,persisted_directory:true,live_availability:'not_checked',totals:{
       declared_provider_count:saved.profiles.length,configured_provider_count:3,enabled_provider_count:2,ready_by_metadata_provider_count:1,
       declared_model_entries:6,distinct_declared_model_ids:5,configured_model_entries:6,enabled_model_entries:4,ready_by_metadata_model_entries:1,
       previously_verified_model_entries:1,previous_test_failed_model_entries:1}});
     expect(inspectModelInventory({view:'models',provider_id:a.id,limit:2})).toMatchObject({ok:true,total:3,next_offset:2,rows:[{model_id:'same/model',verification:'previously_verified'},{model_id:'test-model',verification:'previous_test_failed'}]});
     expect(inspectModelInventory({view:'models',provider_id:a.id,offset:2,limit:2})).toMatchObject({ok:true,total:3,next_offset:null,rows:[{model_id:'[Redacted model ID]'}]});
     expect(inspectModelInventory({view:'providers',provider_id:b.id})).toMatchObject({rows:[{label:'[Redacted provider label]',enabled:false,ready_by_metadata:false}]});
     expect(()=>inspectModelInventory({view:'models',limit:31})).toThrow();expect(()=>inspectModelInventory({provider_id:'https://test.invalid/'})).toThrow();
     expect(()=>inspectModelInventory({api_key:'private'})).toThrow();expect(inspectModelInventory({provider_id:'0'.repeat(36)})).toMatchObject({ok:false});
     const wb=new SupervisorWorkbench(workspace,manager,host,path.join(tmp,'workbench')),home=wb.createHomeSession('mock-model');
     wb.onEvent(e=>events.push(e.phase));
     const gate=new WorkbenchPermissionGate({getHome:id=>wb.getHomeSession(id),assertBinding:b=>{bindNativeProvider(undefined,b);},resolveWorkspace:id=>workspace.resolveProject(id),statusReply:(id,text)=>wb.answerTaskStatus(id,text),isIdle:()=>!wb.isBusy(),approve:async()=>{approval++;return false;},run:i=>wb.run(i)});
     const submit=(prompt:string)=>gate.submit({sessionId:home.id,prompt,mode:'auto',modelSelection:providerModelOptionId(home.binding.providerId,home.binding.model)});
     expect((await submit('早先的项目有一个失败背景，这是独立历史。')).state).toBe('complete');
     phase='count';const start=requestCount;const result=await submit('你看看配置了几个模型');
     expect(problem).toBeUndefined();expect(result.state,JSON.stringify(result)).toBe('complete');
     expect(result.summary).toBe('配置 3 个供应商、6 个模型条目；实时可用性未测试。');
     expect(requestCount-start).toBe(2);
     expect(actualInventory).toEqual(count);expect(actualInventory.default_new_conversation).toEqual({provider_id:LEGACY_PROFILE_ID,model_id:'mock-model'});
     expect(events.filter(x=>x.startsWith('tool-completed:'))).toEqual(['tool-completed:inspect_model_inventory']);
     expect(approval).toBe(0);expect(dispatch).toBe(0);expect(probes).toBe(0);expect(decrypts).toBe(0);
     expect(store.filePath).toBeFalsy();expect(wb.getActive()).toBeUndefined();expect(workspace.list()).toHaveLength(1);
     expect(fs.readFileSync(project.canonicalProjectPath,'utf8')).toBe(projectBefore);expect(fs.readFileSync(settings,'utf8')).toBe(settingsBefore);
     const serialized=JSON.stringify([actualInventory,inspectModelInventory({view:'models',limit:30})]);
     for(const secret of ['loopback-test-key','private-fixture-key-a','private-fixture-key-b','private-api-path','another-private-path','hidden2','token=hidden','PRIVATE_OS_VAULT_ERROR','baseUrl','credentialRef','authKind','encrypted','session-only'])expect(serialized).not.toContain(secret);
     expect(providerCalls.every(x=>x==='/v1/chat/completions')).toBe(true);
   }finally{
     setProviderSecretStorage(undefined);clearTemporaryProviderKeys();store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));
     if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(tmp,{recursive:true,force:true});
   }
 },60000);
});
