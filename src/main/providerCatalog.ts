import type { ProviderDraft, ProviderModelCatalogResult } from '../shared/providerProfiles';
import { getProviderCatalogConnection } from './providerProfiles';
import { readProviderStorage } from './settings';
import { extractCatalogCapability,rememberCatalogCapabilities,forgetCatalogCapabilities } from './providerCapabilityReceipts';
import { modelDirectoryUrl, providerHeaders } from './providerConnection';
const active=new Map<string,AbortController>();
const MAX_PAGES=8, MAX_MODELS=1000, MAX_BYTES=2*1024*1024;
type Row=ProviderModelCatalogResult['models'][number];
const valid=(v:unknown):v is string=>typeof v==='string' && v.length>0 && v.length<=300 && ![...v].some(c=>c.charCodeAt(0)<32);
async function boundedJson(response:Response):Promise<any>{
  if(!response.body)throw Error('Empty model catalog.');
  const reader=response.body.getReader();let size=0;const chunks:Uint8Array[]=[];
  try {for(;;){const next=await reader.read();if(next.done)break;size+=next.value.byteLength;if(size>MAX_BYTES)throw Error('Model catalog response exceeds 2 MB.');chunks.push(next.value);}}
  finally{await reader.cancel().catch(()=>undefined);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('Invalid model catalog JSON.');}
}
export async function listProviderModels(draft:ProviderDraft,requestId:string):Promise<ProviderModelCatalogResult>{
  if(typeof requestId!=='string'||!requestId||requestId.length>128||active.has(requestId)||active.size>=3) return {requestId,models:[],error:'Model catalog request busy or invalid.'};
  forgetCatalogCapabilities(requestId);const controller=new AbortController();active.set(requestId,controller);
  let timedOut=false;const timer=setTimeout(()=>{timedOut=true;controller.abort()},12000);
  try{
    const connection=getProviderCatalogConnection(draft);
    const revision=draft.id?readProviderStorage()?.profiles.find(p=>p.id===draft.id)?.revision:undefined;
    const base=modelDirectoryUrl(connection),headers=providerHeaders(connection,connection.apiKey);
    const rows=new Map<string,Row>(), cursors=new Set<string>();let cursor:string|undefined;
    const finish=(truncated=false)=>{const models=[...rows.values()];rememberCatalogCapabilities(requestId,draft,connection,revision,models);return {requestId,models,...(truncated?{truncated:true}:{})};};
    for(let page=0;page<MAX_PAGES;page++){
      const url=new URL(base);
      if(cursor)url.searchParams.set(connection.protocol==='anthropic-messages'?'after_id':connection.protocol==='gemini-native'?'pageToken':'after',cursor);
      const response=await fetch(url,{method:'GET',headers,signal:controller.signal,redirect:'error',credentials:'omit'});
      if(!response.ok){await response.body?.cancel().catch(()=>undefined);return {requestId,models:[],error:'Model catalog HTTP '+response.status+'. Check the API base address and authorization.'};}
      const value=await boundedJson(response);
      const gemini=connection.protocol==='gemini-native';
      const data=gemini?value?.models:value?.data;
      if(!Array.isArray(data))throw Error('Unexpected model catalog response format.');
      let recognized=0;
      for(const entry of data){
        if(!entry||typeof entry!=='object')continue;
        let id=gemini?entry.name:entry.id;
        if(gemini){
          if(!valid(id)||!id.startsWith('models/'))continue;
          if(!Array.isArray(entry.supportedGenerationMethods))continue;
          recognized++;
          if(!entry.supportedGenerationMethods.includes('generateContent')&&!entry.supportedGenerationMethods.includes('streamGenerateContent'))continue;
          id=id.slice('models/'.length);
        }else if(valid(id))recognized++;
        if(!valid(id)|| (connection.apiKey && id.includes(connection.apiKey))) continue;
        const display=gemini?entry.displayName:entry.display_name;
        const displayName=valid(display)&&(!connection.apiKey||!display.includes(connection.apiKey))?display:undefined;
        const capability=extractCatalogCapability(entry,connection.protocol);
        if(!rows.has(id))rows.set(id,{id,displayName,...(capability?{capability}:{})});
        else{
          const prior=rows.get(id)!;
          // Contradictory declarations across pages do not pick the larger
          // limit. Duplicate ids stay listed but capability remains unknown.
          if(prior.capability?.contextWindow!==capability?.contextWindow||prior.capability?.maxOutputTokens!==capability?.maxOutputTokens){delete prior.capability;}
        }
        if(rows.size>=MAX_MODELS)return finish(true);
      }
      if(data.length&&!recognized)throw Error('Unexpected model catalog entries.');
      let next:unknown;
      if(gemini)next=value.nextPageToken;
      else if(value.has_more===true)next=value.last_id;
      else return finish();
      if(gemini&&!next)return finish();
      if(!valid(next)||cursors.has(next)||(connection.apiKey&&next.includes(connection.apiKey)))throw Error('Invalid model catalog pagination.');
      cursors.add(next);cursor=next;
    }
    return finish(true);
  }catch(err){
    if(controller.signal.aborted)return {requestId,models:[],...(timedOut?{error:'Model catalog request timed out.'}:{cancelled:true})};
    // No response body, URL or credential from untrusted server/SDK is sent to the renderer.
    const safe=['Unsupported API protocol or authentication type.','Bearer-token mode is only supported for OpenAI-compatible protocols in this build.','Enter a valid API base URL.','Use HTTPS or a literal loopback HTTP API, with no credentials, query or fragment in the URL.','No-key mode is only permitted for localhost, 127.0.0.1 or [::1].','Enter the API base address, not a model or completion endpoint.','No-key mode must not contain a key.','Enter a key authorized for the updated endpoint/protocol.','Enter an authorized API key or access token.','Invalid API credential.','Model catalog response exceeds 2 MB.','Invalid model catalog JSON.','Unexpected model catalog response format.','Unexpected model catalog entries.','Invalid model catalog pagination.'];
    const message=err instanceof Error?err.message:'';
    return {requestId,models:[],error:safe.includes(message)?message:'Model catalog unavailable. Redirects, invalid server connections and network errors are refused.'};
  }finally{clearTimeout(timer);active.delete(requestId)}
}
export function cancelProviderModels(requestId:string):boolean{
  const controller=active.get(requestId);if(!controller)return false;controller.abort();return true;
}
