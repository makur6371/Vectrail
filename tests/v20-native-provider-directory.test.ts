import {enableFullPiNativeQa,clearFullPiNativeQa} from './fullPiNativeQaFixture';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listProviders, saveProvider, selectProvider, deleteProvider, bindNativeProvider, acquireNativeProvider, clearTemporaryProviderKeys, setProviderSecretStorage, markProviderVerification, unlockNativeProvider, hasNativeProviderCredential } from '../src/main/providerProfiles';
import { getCloudAiConfig, resolveCloudAsrConfig, saveCloudAiConfig } from '../src/main/settings';
import { providerModelOptionId, LEGACY_PROFILE_ID, type ProviderDraft } from '../src/shared/providerProfiles';
import { AgentSessionManager } from '../src/main/magic/agentSessionManager';
import { ProjectStore } from '../src/main/state';

let cache: string;
let oldCache: string|undefined;
const servers: http.Server[] = [];
const draft = (name:string, baseUrl='https://example.invalid/v1', apiKey='fake-test-only'): ProviderDraft => ({
  name, baseUrl, apiKey, protocol: 'openai-chat', authKind: 'api-key', source: 'manual', models: ['same/model','alternate'],
});
beforeEach(() => {
  oldCache=process.env.VECTRAIL_CACHE_DIR;
  cache=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-provider-test-'));
  process.env.VECTRAIL_CACHE_DIR=cache;
  setProviderSecretStorage(undefined);clearTemporaryProviderKeys();
});
afterEach(async () => {
  for (const s of servers.splice(0)){s.closeAllConnections(); await new Promise<void>(r=>s.close(()=>r()));}
  clearTemporaryProviderKeys();setProviderSecretStorage(undefined);
  clearFullPiNativeQa();if(oldCache===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=oldCache;
  fs.rmSync(cache,{recursive:true,force:true});
});
function encryptedStore() {
  // Fake test vault only. Production uses OS-backed Electron safeStorage.
  setProviderSecretStorage({available:()=>true,encrypt:s=>Buffer.from(s).toString('base64'),decrypt:s=>Buffer.from(s,'base64').toString()});
}
function mockServer(key:string,fails=false) {
  return new Promise<{url:string;calls:Array<{model:string;auth?:string}>}>(resolve => {
    const calls:Array<{model:string;auth?:string}>=[];
    const server=http.createServer(async(req,res) => {
      let raw='';for await(const data of req)raw+=String(data);
      const json=JSON.parse(raw);calls.push({model:json.model,auth:req.headers.authorization});
      if(fails || req.headers.authorization !== 'Bearer '+key){res.writeHead(401).end('unauthorized');return;}
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      const chunk=(delta:object,finish_reason:null|string)=>res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:json.model,choices:[{index:0,delta,finish_reason}]})+'\n\n');
      chunk({role:'assistant',content:'Mock answer'},null);chunk({},'stop');res.end('data: [DONE]\n\n');
    });servers.push(server);
    server.listen(0,'127.0.0.1',()=>resolve({url:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',calls}));
  });
}
describe('Native provider directory and session binding',()=>{
  it('background enumeration, selection and binding never touch the OS store; only explicit access unlocks',()=>{
    encryptedStore();const original=saveProvider(draft('Saved'));const id=original.id;const disk=fs.readFileSync(path.join(cache,'Config','settings.json'),'utf8');
    let probes=0,decrypts=0;let allow=false;
    setProviderSecretStorage({available:()=>{probes++;if(!allow)throw Error('Fixture denied');return true},encrypt:s=>Buffer.from(s).toString('base64'),decrypt:s=>{decrypts++;return Buffer.from(s,'base64').toString()}});
    expect(listProviders()).toMatchObject({secureStorageStatus:'unknown',secureStorageAvailable:false});
    expect(listProviders().profiles.find(p=>p.id===id)?.credentialStatus).toBe('locked');
    selectProvider(id,'same/model');const binding=bindNativeProvider();expect(hasNativeProviderCredential(binding)).toBe(true);expect(probes).toBe(0);expect(decrypts).toBe(0);
    expect(()=>acquireNativeProvider(binding)).toThrow(/could not be unlocked/);expect(probes).toBe(1);expect(decrypts).toBe(0);
    const beforeReplace=fs.readFileSync(path.join(cache,'Config','settings.json'),'utf8');expect(()=>saveProvider({...draft('Saved'),id})).toThrow(/retained/);expect(fs.readFileSync(path.join(cache,'Config','settings.json'),'utf8')).toBe(beforeReplace);expect(beforeReplace).not.toContain('fake-test-only');
    allow=true;expect(unlockNativeProvider(id).profiles.find(p=>p.id===id)?.credentialStatus).toBe('configured');expect(decrypts).toBe(1);const n=probes;listProviders();hasNativeProviderCredential(binding);expect(probes).toBe(n);expect(decrypts).toBe(1);
    const lease=acquireNativeProvider(binding);expect(lease.config.apiKey).toBe('fake-test-only');lease.release();expect(decrypts).toBe(2);expect(disk).not.toContain('fake-test-only');
  });
  it('migrates the original API account once, without changing speech/ASR or exposing the key',()=>{
    saveCloudAiConfig({baseUrl:'https://legacy.invalid/v1',apiKey:'legacy-fake-secret',model:'legacy-model',asrProvider:'openai'});
    const original=getCloudAiConfig(), originalSpeech=resolveCloudAsrConfig();
    const legacy=listProviders().profiles[0];
    expect(legacy.id).toBe(LEGACY_PROFILE_ID);
    expect(legacy.credentialStatus).toBe('configured');
    expect(JSON.stringify(listProviders())).not.toContain('legacy-fake-secret');
    encryptedStore();
    const p=saveProvider(draft('Other'));
    selectProvider(p.id,'same/model');
    expect(getCloudAiConfig()).toEqual(original);
    expect(resolveCloudAsrConfig()).toEqual(originalSpeech);
    deleteProvider(legacy.id);
    expect(listProviders().profiles.map(p=>p.id)).toEqual([p.id]);
    expect(resolveCloudAsrConfig()).toEqual(originalSpeech);
  });
  it('stores multiple accounts, distinct same-named model ids, updates and deletion; no raw new key in settings',()=>{
    encryptedStore();
    const a=saveProvider(draft('A')),b=saveProvider(draft('B','https://example.invalid/v1','second-fake-secret'));
    expect(a.id).not.toBe(b.id);
    expect(providerModelOptionId(a.id,'same/model')).not.toBe(providerModelOptionId(b.id,'same/model'));
    expect(()=>saveProvider(draft('A'))).toThrow(/unique/);
    const bound=bindNativeProvider(providerModelOptionId(a.id,'same/model'));
    markProviderVerification(bound,true);
    expect(listProviders().profiles.find(p=>p.id===a.id)?.modelVerification?.['alternate']).toBeUndefined();
    expect(listProviders().profiles.find(p=>p.id===a.id)?.modelVerification?.['same/model']).toBe('verified');
    const key=acquireNativeProvider(bound);
    expect(key.config.apiKey).toBe('fake-test-only');
    expect(()=>deleteProvider(a.id)).toThrow(/in use/);
    expect(()=>saveProvider({...draft('A'),id:a.id})).toThrow(/in use/);
    key.release();
    expect(()=>saveProvider({...draft('A','https://new.invalid/v1'),id:a.id,apiKey:undefined})).toThrow(/Endpoint, protocol or authentication changed/);
    const edited=saveProvider({...draft('A'),id:a.id,apiKey:undefined,models:['same/model','new']});
    expect(edited.models).toEqual(['same/model','new']);
    expect(JSON.stringify(listProviders())).not.toContain('fake-test-only');
    const disk=fs.readFileSync(path.join(cache,'Config','settings.json'),'utf8');
    expect(disk).not.toContain('fake-test-only');expect(disk).not.toContain('second-fake-secret');
    clearTemporaryProviderKeys();
    expect(listProviders().profiles.find(p=>p.id===b.id)?.credentialStatus).toBe('configured');
    selectProvider(b.id,'same/model');
    deleteProvider(b.id);
    expect(listProviders().selected).toBeUndefined();
    expect(()=>bindNativeProvider()).toThrow(/Select/);
  });
  it('uses session-only key when secure storage is absent, with no plaintext persistence and honest reconnect state',()=>{
    const a=saveProvider(draft('Temporary'));
    expect(a.credentialStatus).toBe('session-only');
    expect(fs.readFileSync(path.join(cache,'Config','settings.json'),'utf8')).not.toContain('fake-test-only');
    selectProvider(a.id,'same/model');
    const binding=bindNativeProvider();
    clearTemporaryProviderKeys();
    expect(listProviders().profiles.find(p=>p.id===a.id)?.credentialStatus).toBe('missing');
    expect(()=>acquireNativeProvider(binding)).toThrow(/no available API key/);
  });
  it('keeps both account additions and independent ASR updates during concurrent queued writes', async () => {
    encryptedStore();
    await Promise.all([
      Promise.resolve().then(() => saveProvider(draft('First'))),
      Promise.resolve().then(() => saveProvider(draft('Second'))),
      Promise.resolve().then(() => saveCloudAiConfig({asrModel:'independent-model'})),
    ]);
    expect(listProviders().profiles.map(p=>p.name)).toEqual(expect.arrayContaining(['First','Second']));
    expect(resolveCloudAsrConfig().model).toBe('independent-model');
  });
  it('rejects unsupported protocol, insecure remote URLs and missing keys without network use',()=>{
    expect(()=>saveProvider({...draft('HTTPS'),'baseUrl':'http://example.invalid/v1'})).toThrow(/HTTPS/);
    expect(()=>saveProvider({...draft('No Key'),apiKey:undefined})).toThrow(/authorized API key/);
    expect(()=>saveProvider({...draft('Unsupported'),protocol:'unsupported' as never})).toThrow(/Unsupported API protocol/);
  });
  it('routes each real complete Pi SDK turn to selected mock provider, preserves resumed account after selection, never falls back on failure', async()=>{
    enableFullPiNativeQa();
    encryptedStore();
    const [sa,sb,sc]=await Promise.all([mockServer('a-key'),mockServer('b-key'),mockServer('c-key',true)]);
    const a=saveProvider(draft('A',sa.url,'a-key')),b=saveProvider(draft('B',sb.url,'b-key')),c=saveProvider(draft('C',sc.url,'c-key'));
    const store=new ProjectStore();
    const manager=new AgentSessionManager(store);
    selectProvider(a.id,'same/model');
    const one=await manager.sendTurn({provider:'cloud',prompt:'First',selectedClipIds:[]});
    expect(one.status,JSON.stringify(one.items)).toBe('idle');
    selectProvider(b.id,'same/model');
    // A new manager reads the persisted session/binding, as after an app restart.
    const restartedManager=new AgentSessionManager(store);
    const resumed=await restartedManager.sendTurn({sessionId:one.id,provider:'cloud',prompt:'Continue',selectedClipIds:[]});
    expect(resumed.status,JSON.stringify(resumed.items)).toBe('idle');
    expect(resumed.nativeBinding?.providerId).toBe(a.id);
    const two=await manager.sendTurn({provider:'cloud',prompt:'Second',selectedClipIds:[]});
    expect(two.status).toBe('idle');
    expect(two.nativeBinding?.providerId).toBe(b.id);
    expect(sa.calls.map(c=>c.auth)).toEqual(['Bearer a-key','Bearer a-key']);
    expect(sb.calls.map(c=>c.auth)).toEqual(['Bearer b-key']);
    expect(sa.calls.map(c=>c.model)).toEqual(['same/model','same/model']);
    selectProvider(c.id,'same/model');
    const failed=await manager.sendTurn({provider:'cloud',prompt:'Failure',selectedClipIds:[]});
    expect(failed.status).toBe('error');
    expect(sc.calls.length).toBeGreaterThan(0);
    expect(sa.calls.length).toBe(2);expect(sb.calls.length).toBe(1);
    await expect(manager.sendTurn({sessionId:one.id,provider:'cloud',model:providerModelOptionId(b.id,'same/model'),prompt:'Wrong account',selectedClipIds:[]})).rejects.toThrow(/bound/);
    deleteProvider(a.id);
    await expect(manager.sendTurn({sessionId:one.id,provider:'cloud',prompt:'Deleted',selectedClipIds:[]})).rejects.toThrow(/unavailable/);
    expect(sb.calls.length).toBe(1);
  },30000);
});
