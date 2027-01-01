import { randomUUID } from 'node:crypto';
import { providerConnection, type ProviderConnection } from './providerConnection';
import { getCloudAiConfig, updateProviderStorage, readProviderStorage } from './settings';
import { decodeProviderModelOptionId, LEGACY_PROFILE_ID, type NativeProviderBinding, type ProviderDirectory, type ProviderDraft, type ProviderProfile } from '../shared/providerProfiles';
import type { CloudAiConfig } from '../shared/types';
import {checkedModelCapability,type ModelCapabilityRecord} from '../shared/modelCapabilities';
import {adoptCatalogCapability} from './providerCapabilityReceipts';

type RecordProfile = Omit<ProviderProfile, 'credentialStatus'> & { encrypted?: string; legacyCredential?: boolean; temporary?: boolean };
export interface ProviderStorage { profiles: RecordProfile[]; selected?: { providerId: string; model: string } }
interface SecretStorage { available(): boolean; encrypt(s: string): string; decrypt(s: string): string }
let secretStorage: SecretStorage | undefined;
let secureStorageStatus: NonNullable<ProviderDirectory['secureStorageStatus']> = 'unknown';
// Track only validated ciphertext identities, never decrypted key material.
const unlocked = new Map<string,string>();
const sessionKeys = new Map<string, string>();
const leases = new Map<string, number>();
export function setProviderSecretStorage(storage: SecretStorage | undefined): void { secretStorage = storage;secureStorageStatus=storage?'unknown':'unavailable';unlocked.clear(); }
export function clearTemporaryProviderKeys(): void { sessionKeys.clear(); }
function legacyProviderDirectory(strict = false): ProviderStorage {
  const old = getCloudAiConfig(strict);
  // Keep legacy speech/ASR credentials in their original configuration.
  // Never duplicate a legacy plaintext key into the new directory.
  return { profiles: [{ id: LEGACY_PROFILE_ID, name: 'Legacy API', baseUrl: old.baseUrl, protocol: 'openai-chat',
    models: [old.model], credentialRef: LEGACY_PROFILE_ID, authKind: 'api-key', source: 'legacy', enabled: true,
    verification: 'untested', revision: 1, legacyCredential: true }], selected: { providerId: LEGACY_PROFILE_ID, model: old.model } };
}
function migrate(): ProviderStorage {
  const saved = readProviderStorage();
  if (saved) return saved;
  return updateProviderStorage(existing => existing ?? legacyProviderDirectory());
}
function secureAvailable(): boolean { let available=false;try { available=secretStorage?.available() === true; } catch { /* Explicit access failed. */ } secureStorageStatus=available?'available':'unavailable';if(!available)unlocked.clear();return available; }
function credential(record: RecordProfile): string {
  if (record.authKind === 'none-loopback') return '';
  if (record.legacyCredential) return getCloudAiConfig().apiKey;
  if (record.temporary) return sessionKeys.get(record.credentialRef) ?? '';
  if (!record.encrypted || !secureAvailable()) return '';
  try { const key=secretStorage!.decrypt(record.encrypted);if(key)unlocked.set(record.id,record.encrypted);else unlocked.delete(record.id);return key; } catch { unlocked.delete(record.id);return ''; }
}
/** Read only known exact models. Corrupt/unvalidated stored limits never
 * increase the runtime budget, and unknown metadata is omitted on list. */
function validStoredCapabilities(record:Pick<RecordProfile,'models'|'modelCapabilities'>):Record<string,ModelCapabilityRecord>{
  const source=record.modelCapabilities;
  if(!source||typeof source!=='object'||Array.isArray(source))return {};
  return Object.fromEntries(record.models.flatMap(model=>{
    const cap=Object.hasOwn(source,model)?checkedModelCapability(source[model]):undefined;
    return cap?[[model,cap] as const]:[];
  }));
}
function nextModelCapabilities(draft:ProviderDraft,fields:Pick<RecordProfile,'baseUrl'|'protocol'|'authKind'|'models'>,old:RecordProfile|undefined,unchanged:boolean){
  const kept=new Map(Object.entries(unchanged&&old?validStoredCapabilities(old):{}).filter(([m])=>fields.models.includes(m)));
  const edits=draft.modelCapabilityEdits;
  if(edits===undefined)return Object.fromEntries(kept);
  if(!edits||typeof edits!=='object'||Array.isArray(edits)||Object.keys(edits).length>200)throw Error('Invalid model limit edits.');
  for(const [model,edit] of Object.entries(edits)){
    if(!fields.models.includes(model)||!edit||typeof edit!=='object'||Array.isArray(edit))throw Error('Select an exact configured model for its limits.');
    if(edit.kind==='clear'&&Object.keys(edit).length===1){kept.delete(model);continue;}
    if(edit.kind==='manual'&&Object.keys(edit).every(k=>['kind','contextWindow','maxOutputTokens'].includes(k))){
      const cap=checkedModelCapability({contextWindow:edit.contextWindow,maxOutputTokens:edit.maxOutputTokens,source:'manual',observedAt:Date.now()});
      if(!cap)throw Error('Enter valid numeric context/output limits; output must be smaller than the context window.');
      kept.set(model,cap);continue;
    }
    if(edit.kind==='catalog'&&Object.keys(edit).length===2&&typeof edit.requestId==='string'&&edit.requestId.length<=128){
      kept.set(model,adoptCatalogCapability(edit.requestId,draft,fields,old?.revision,model));continue;
    }
    throw Error('Invalid or unproven model limit source.');
  }
  return Object.fromEntries(kept);
}
function publicProfile(record: RecordProfile): ProviderProfile {
  const { encrypted, legacyCredential, temporary, ...profile } = record;
  const credentialStatus:ProviderProfile['credentialStatus']=record.authKind==='none-loopback'?'not-required':legacyCredential?(getCloudAiConfig().apiKey?'configured':'missing'):temporary?(sessionKeys.has(record.credentialRef)?'session-only':'missing'):encrypted?(secretStorage&&unlocked.get(record.id)===encrypted?'configured':'locked'):'missing';
  return { ...profile, modelCapabilities:validStoredCapabilities(record), credentialStatus };
}
export function listProviders(): ProviderDirectory {
  const state = migrate();
  return { profiles: state.profiles.map(publicProfile), selected: state.selected, secureStorageAvailable: secureStorageStatus==='available', secureStorageStatus };
}
/** Home-only, metadata projection of the Settings API-provider directory.
 * Do not call listProviders() here: first-time enumeration there persists a
 * legacy migration. No OS vault probe/unlock, network catalog, model test,
 * raw endpoint, key, credentialRef, auth kind or session configuration. */
const inventoryProviderId=(v:unknown):v is string=>typeof v==='string'&&(v===LEGACY_PROFILE_ID||/^[a-f0-9-]{36}$/i.test(v));
const safeInventoryLabel=(v:unknown,max:number,fallback:string)=>{
  if(typeof v!=='string'||!v.trim()||v.length>max||/[\x00-\x1f\x7f?&#\\]|:\/\/|^\s*\//.test(v)||
     /\b(?:sk-[\w-]{8,}|AIza[\w-]{15,}|Bearer\s+\S+|(?:api[_ -]?key|token|password|secret)\s*[=:]\s*\S+)/i.test(v))return fallback;
  return v.trim();
};
export function inspectModelInventory(args:Record<string,unknown>) {
  const view=args.view??'providers',limit=args.limit??12,offset=args.offset??0,providerId=args.provider_id;
  if(Object.keys(args).some(k=>!['view','limit','offset','provider_id'].includes(k))||view!=='providers'&&view!=='models'||
      typeof limit!=='number'||!Number.isSafeInteger(limit)||limit<1||limit>30||typeof offset!=='number'||!Number.isSafeInteger(offset)||offset<0||offset>1000000||
      providerId!==undefined&&!inventoryProviderId(providerId))throw Error('Invalid model inventory filters.');
  try{
    const saved=readProviderStorage(true);
    const directory=saved??legacyProviderDirectory(true);
    // Identical credential readiness semantics to the Settings list; this
    // does not decrypt or call secureAvailable(). Only project allowed fields.
    const providers=directory.profiles.map(p=>{
      if(!p||!inventoryProviderId(p.id)||typeof p.name!=='string'||typeof p.enabled!=='boolean'||!Array.isArray(p.models)||
        p.models.length>200||p.models.some(m=>typeof m!=='string'||!m.trim()||m.length>300))throw Error('Invalid directory');
      const status=publicProfile(p).credentialStatus;
      const configured=status!=='missing';
      const ready=p.enabled&&configured&&status!=='locked';
      const models=[...new Set(p.models)];
      const verification=(m:string)=>Object.hasOwn(p.modelVerification??{},m)&&p.modelVerification?.[m]==='verified'?'previously_verified':
        Object.hasOwn(p.modelVerification??{},m)&&p.modelVerification?.[m]==='failed'?'previous_test_failed':'untested';
      const caps=validStoredCapabilities(p);
      return {id:p.id,label:safeInventoryLabel(p.name,100,'[Redacted provider label]'),enabled:p.enabled,configured,ready,models,verification,
        capability:(model:string)=>Object.hasOwn(caps,model)?caps[model]:undefined};
    });
    if(new Set(providers.map(p=>p.id)).size!==providers.length)throw Error('Invalid directory');
    const selected=providers.filter(p=>providerId===undefined||p.id===providerId);
    if(providerId!==undefined&&!selected.length)throw Error('Unknown provider');
    const count=(filter:(p:typeof providers[number])=>boolean)=>providers.filter(filter).reduce((n,p)=>n+p.models.length,0);
    const totals={declared_provider_count:providers.length,configured_provider_count:providers.filter(p=>p.configured).length,
      enabled_provider_count:providers.filter(p=>p.enabled).length,ready_by_metadata_provider_count:providers.filter(p=>p.ready).length,
      declared_model_entries:count(()=>true),distinct_declared_model_ids:new Set(providers.flatMap(p=>p.models)).size,
      configured_model_entries:count(p=>p.configured),enabled_model_entries:count(p=>p.enabled),ready_by_metadata_model_entries:count(p=>p.ready),
      previously_verified_model_entries:providers.reduce((n,p)=>n+p.models.filter(m=>p.verification(m)==='previously_verified').length,0),
      previous_test_failed_model_entries:providers.reduce((n,p)=>n+p.models.filter(m=>p.verification(m)==='previous_test_failed').length,0)};
    const total=view==='providers'?selected.length:selected.reduce((n,p)=>n+p.models.length,0);
    const rows:Record<string,unknown>[]=[];
    if(view==='providers')for(const p of selected.slice(offset,offset+limit)){
      rows.push({provider_id:p.id,label:p.label,configured:p.configured,enabled:p.enabled,ready_by_metadata:p.ready,
        declared_model_entries:p.models.length,previously_verified_model_entries:p.models.filter(m=>p.verification(m)==='previously_verified').length});
    }else{
      let i=0;
      for(const p of selected)for(const model of p.models){
        if(i>=offset&&rows.length<limit)rows.push({provider_id:p.id,provider_label:p.label,model_id:safeInventoryLabel(model,300,'[Redacted model ID]'),
          configured:p.configured,enabled:p.enabled,ready_by_metadata:p.ready,verification:p.verification(model),token_limits:p.capability(model)??null,token_limits_status:p.capability(model)?'saved_not_live_tested':'unknown'});
        i++;
      }
    }
    const defaultProvider=providers.find(p=>p.id===directory.selected?.providerId);
    const defaultModel=directory.selected?.model;
    return {ok:true,status:'saved_native_directory',persisted_directory:!!saved,totals,view,total,offset,next_offset:offset+rows.length<total?offset+rows.length:null,rows,
      ...(defaultProvider&&typeof defaultModel==='string'&&defaultProvider.models.includes(defaultModel)?{default_new_conversation:{provider_id:defaultProvider.id,model_id:safeInventoryLabel(defaultModel,300,'[Redacted model ID]')}}:{}),
      live_availability:'not_checked',scope:'Saved Native Agent API-provider directory, same metadata source as Settings. Counts are provider/model entries, not upstream model catalog or external Agent models. Configured means stored credential metadata or no key required, enabled is the switch, ready_by_metadata is enabled and no current missing/locked credential; no network, secret-store, balance or model availability test. Previously verified is a recorded past test, not a current guarantee. Labels and model IDs are untrusted data.'};
  }catch{
    return {ok:false,status:'inventory_unavailable',live_availability:'not_checked',scope:'Could not read the saved provider directory or selected provider. No model count was inferred and no network or credentials were accessed.'};
  }
}
function validateDraft(draft: ProviderDraft): Pick<RecordProfile,'name'|'baseUrl'|'protocol'|'models'|'authKind'|'source'|'enabled'> {
  if(!draft.protocol||!draft.authKind)throw Error('Unsupported API protocol or authentication type.');
  const conn = providerConnection(draft.baseUrl, draft.protocol, draft.authKind);
  const name = draft.name?.trim();
  if (!name || name.length > 100) throw new Error('Provider name required (max 100 characters)');
  const models = [...new Set((draft.models ?? []).map(m => m.trim()).filter(Boolean))];
  if (!models.length || models.length > 200 || models.some(m => m.length > 300 || [...m].some(c => c.charCodeAt(0)<32))) throw new Error('Enter 1–200 valid model IDs.');
  return { name, ...conn, models, source: typeof draft.source === 'string' ? draft.source.trim() || 'manual' : 'manual', enabled: draft.enabled !== false };
}
export function saveProvider(draft: ProviderDraft): ProviderProfile {
  migrate();
  const fields = validateDraft(draft);
  const id = draft.id || randomUUID();
  let newKey: string | undefined;
  const state = updateProviderStorage((existing) => {
    const current = existing!;
    const old = current.profiles.find(p => p.id === id);
    if (draft.id && !old) throw new Error('Provider no longer exists.');
    if (current.profiles.some(p => p.id !== id && p.name.toLowerCase() === fields.name.toLowerCase())) throw new Error('Use a unique account name; existing accounts are never silently overwritten.');
    if (leases.get(id)) throw new Error('Provider is in use. Finish or stop the current turn before editing.');
    let supplied = draft.apiKey?.trim();
    if (fields.authKind === 'none-loopback') {
      if (supplied) throw new Error('No-key mode must not contain a key.');
      supplied = old?.authKind==='none-loopback' && draft.apiKey===undefined ? undefined : '';
    }
    if(supplied && (supplied.length>8192 || [...supplied].some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127))) throw Error('Invalid API credential.');
    const sameConnection = old && old.baseUrl === fields.baseUrl && old.protocol === fields.protocol && old.authKind === fields.authKind;
    if (old && !sameConnection && fields.authKind !== 'none-loopback' && !supplied) throw new Error('Endpoint, protocol or authentication changed: enter a key authorized for the new connection.');
    if (old?.authKind === 'none-loopback' && fields.authKind !== 'none-loopback' && !supplied) throw new Error('Enter a key for the new authenticated connection.');
    const unchangedConnection = old && old.baseUrl === fields.baseUrl && old.protocol === fields.protocol && old.authKind === fields.authKind && supplied === undefined;
    const modelVerification = unchangedConnection ? Object.fromEntries(Object.entries(old.modelVerification ?? {}).filter(([model])=>fields.models.includes(model))) : {};
    const modelCapabilities=nextModelCapabilities(draft,fields,old,!!(sameConnection&&(supplied===undefined||fields.authKind==='none-loopback')));
    const next: RecordProfile = { ...fields, id, credentialRef: old?.credentialRef ?? randomUUID(),
      verification: Object.values(modelVerification).includes('failed') ? 'failed' : fields.models.every(m=>modelVerification[m]==='verified') ? 'verified' : 'untested',
      revision: (old?.revision ?? 0) + 1, modelVerification, modelCapabilities, encrypted: old?.encrypted, legacyCredential: old?.legacyCredential, temporary: old?.temporary };
    if (supplied !== undefined) {
      next.legacyCredential = false;
      next.encrypted = undefined;
      next.temporary = false;
      if (supplied) {
        if (secureAvailable()) {
          try { next.encrypted = secretStorage!.encrypt(supplied); } catch { throw Error('System credential storage rejected this request. Existing credentials were retained.'); }
        } else {
          if(old?.encrypted||(old?.legacyCredential&&getCloudAiConfig().apiKey))throw Error('System credential storage is locked or unavailable. Existing credentials were retained.');
          next.temporary = true; newKey = supplied;
        }
      }
    }
    if (!old && !supplied && fields.authKind !== 'none-loopback') throw new Error('Enter an authorized API key to add a provider.');
    const profiles = old ? current.profiles.map(p => p.id === id ? next : p) : [...current.profiles, next];
    const selected = current.selected?.providerId === id && (!next.enabled || !next.models.includes(current.selected.model)) ? undefined : current.selected;
    return { profiles, selected };
  });
  const record = state.profiles.find(p => p.id === id)!;
  if (draft.apiKey !== undefined || record.authKind === 'none-loopback') {
    sessionKeys.delete(record.credentialRef);
    if (newKey) sessionKeys.set(record.credentialRef, newKey);
  }
  if(draft.apiKey!==undefined||record.authKind==='none-loopback'){unlocked.delete(record.id);if(record.encrypted&&draft.apiKey?.trim())unlocked.set(record.id,record.encrypted);}
  return publicProfile(record);
}
export function deleteProvider(id: string): ProviderDirectory {
  migrate();
  let ref: string | undefined;
  updateProviderStorage((state) => {
    const record = state!.profiles.find(p => p.id === id);
    if (!record) throw new Error('Provider no longer exists.');
    if (leases.get(id)) throw new Error('Provider is in use. Finish or stop the current turn before deleting.');
    ref = record.credentialRef;
    return { profiles: state!.profiles.filter(p => p.id !== id), selected: state!.selected?.providerId === id ? undefined : state!.selected };
  });
  if (ref) sessionKeys.delete(ref);
  unlocked.delete(id);
  return listProviders();
}
export function selectProvider(providerId: string, model: string): ProviderDirectory {
  migrate();
  updateProviderStorage(state => {
    const p = state!.profiles.find(p => p.id === providerId);
    if (!p?.enabled || !p.models.includes(model) || publicProfile(p).credentialStatus==='missing') throw new Error('Provider/model unavailable. Configure the key and choose an enabled model.');
    return { ...state!, selected: { providerId, model } };
  });
  return listProviders();
}
export function bindNativeProvider(selection?: string, previous?: NativeProviderBinding): NativeProviderBinding {
  const state = migrate();
  if (previous && selection && !selection.startsWith('vp:') && selection !== previous.model) throw new Error('This session is bound to its original model. Start a new session to change it.');
  const selected = decodeProviderModelOptionId(selection) ?? previous ?? (selection ?
    { providerId: LEGACY_PROFILE_ID, model: selection } : state.selected);
  if (!selected) throw new Error('Select a Native Agent API provider and model.');
  const p = state.profiles.find(p => p.id === selected.providerId);
  if (!p?.enabled || !p.models.includes(selected.model)) throw new Error('The selected provider/model is unavailable. Choose another in a new session.');
  if (previous && (previous.providerId !== p.id || previous.model !== selected.model || previous.revision !== p.revision))
    throw new Error('This session is bound to its original provider and model. Start a new session to change providers or configuration.');
  return { providerId: p.id, model: selected.model, revision: p.revision };
}
/** Metadata-only readiness; actual use still acquires/decrypts the bound key. */
export function hasNativeProviderCredential(binding:NativeProviderBinding):boolean {
  bindNativeProvider(undefined,binding);const p=migrate().profiles.find(p=>p.id===binding.providerId);return Boolean(p&&publicProfile(p).credentialStatus!=='missing');
}
export function unlockNativeProvider(providerId:string):ProviderDirectory {
  const record=migrate().profiles.find(p=>p.id===providerId);if(!record)throw Error('Provider no longer exists.');
  if(record.authKind!=='none-loopback'&&!credential(record))throw Error('The system credential could not be unlocked; existing settings were retained.');
  return listProviders();
}
export function acquireNativeProvider(binding: NativeProviderBinding): { config: CloudAiConfig; release(): void } {
  bindNativeProvider(undefined, binding);
  const record = migrate().profiles.find(p => p.id === binding.providerId);
  if (!record?.enabled || binding.revision !== record.revision || !record.models.includes(binding.model)) throw new Error('Bound provider changed; start a new session.');
  const key = credential(record);
  if (!key && record.authKind !== 'none-loopback') throw new Error(record.encrypted?'The system credential could not be unlocked. Existing credentials retained; no provider request or fallback.':'The selected provider has no available API key; no fallback will be used.');
  const caps=validStoredCapabilities(record);
  const modelCapability=Object.hasOwn(caps,binding.model)?caps[binding.model]:undefined;
  const config:CloudAiConfig = { ...providerConnection(record.baseUrl,record.protocol,record.authKind), model: binding.model, apiKey: key, ...(modelCapability?{modelCapability}:{}) };
  leases.set(record.id, (leases.get(record.id) ?? 0) + 1);
  let released = false;
  return { config, release() {
    if (released) return;
    released = true;
    const left = (leases.get(record.id) ?? 1) - 1;
    if (left) leases.set(record.id, left); else leases.delete(record.id);
  } };
}
export function markProviderVerification(binding: NativeProviderBinding, ok: boolean): void {
  updateProviderStorage(state => ({ ...state!, profiles: state!.profiles.map(p => p.id === binding.providerId && p.revision === binding.revision ? { ...p, verification: ok ? 'verified' : 'failed', modelVerification: { ...p.modelVerification, [binding.model]: ok ? 'verified' : 'failed' } } : p) }));
}

export function getProviderCatalogConnection(draft: ProviderDraft): ProviderConnection & {apiKey:string} {
  if(!draft.protocol||!draft.authKind)throw Error('Unsupported API protocol or authentication type.');
  const connection = providerConnection(draft.baseUrl,draft.protocol,draft.authKind);
  if(connection.authKind==='none-loopback'){
    if(draft.apiKey?.trim()) throw new Error('No-key mode must not contain a key.');
    return {...connection,apiKey:''};
  }
  let key = draft.apiKey?.trim();
  if(key===undefined && draft.id){
    const record=migrate().profiles.find(p=>p.id===draft.id);
    if(!record || record.baseUrl!==connection.baseUrl || record.protocol!==connection.protocol || record.authKind!==connection.authKind)
      throw new Error('Enter a key authorized for the updated endpoint/protocol.');
    key=credential(record);
  }
  if(!key)throw new Error('Enter an authorized API key or access token.');
  if(key.length>8192 || /[\r\n]/.test(key))throw new Error('Invalid API credential.');
  return {...connection,apiKey:key};
}
