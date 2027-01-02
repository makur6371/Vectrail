import {createHmac, randomBytes} from 'node:crypto';
import type { ProviderConnection } from './providerConnection';
import type { ProviderDraft, ProviderModelCatalogResult, ProviderProtocol } from '../shared/providerProfiles';
import {checkedModelCapability,validContextWindow,validOutputLimit,type ModelCapabilityRecord} from '../shared/modelCapabilities';

/** Provider-specific field names only. No model-name heuristics; no arbitrary
 * max_tokens defaults or token strings treated as verified limits. A conflict
 * between explicit aliases stays unknown. Gemini inputTokenLimit is a
 * conservative context budget (output reserved separately). */
export function extractCatalogCapability(entry:Record<string,unknown>,protocol:ProviderProtocol,now=Date.now()):ModelCapabilityRecord|undefined {
 const nested=entry.top_provider&&typeof entry.top_provider==='object'&&!Array.isArray(entry.top_provider)?entry.top_provider as Record<string,unknown>:{};
 const same=(values:unknown[],valid:(v:unknown)=>v is number)=>{const provided=values.filter(v=>v!==undefined&&v!==null);return provided.length&&provided.every(valid)&&provided.every(v=>v===provided[0])?provided[0] as number:undefined;};
 let contextWindow:number|undefined,maxOutputTokens:number|undefined;
 if(protocol==='gemini-native'){
  contextWindow=same([entry.inputTokenLimit],validContextWindow);
  maxOutputTokens=same([entry.outputTokenLimit],validOutputLimit);
 }else{
  contextWindow=same([entry.context_window,entry.context_length,entry.contextWindow,entry.contextLength,entry.context_window_tokens,entry.max_context_tokens,entry.maxContextTokens,nested.context_length,nested.context_window,nested.contextWindow],validContextWindow);
  // An explicitly declared input-only limit is a conservative local context
  // budget, not a larger total-capacity claim. Conflicting aliases fail closed.
  const inputFields=[entry.max_input_tokens,entry.maxInputTokens,entry.input_token_limit,entry.inputTokenLimit,nested.max_input_tokens];
  const inputLimit=same(inputFields,validContextWindow);
  const totalFields=[entry.context_window,entry.context_length,entry.contextWindow,entry.contextLength,entry.context_window_tokens,entry.max_context_tokens,entry.maxContextTokens,nested.context_length,nested.context_window,nested.contextWindow];
  if(inputFields.some(v=>v!==undefined&&v!==null)){
   if(inputLimit===undefined)contextWindow=undefined;
   else if(contextWindow!==undefined)contextWindow=Math.min(contextWindow,inputLimit);
   else if(!totalFields.some(v=>v!==undefined&&v!==null))contextWindow=inputLimit;
  }
  maxOutputTokens=same([entry.max_output_tokens,entry.max_completion_tokens,entry.maxOutputTokens,entry.maxCompletionTokens,entry.output_token_limit,entry.outputTokenLimit,nested.max_completion_tokens,nested.max_output_tokens],validOutputLimit);
 }
 if(contextWindow!==undefined&&maxOutputTokens!==undefined&&maxOutputTokens>=contextWindow)return;
 return checkedModelCapability({contextWindow,maxOutputTokens,source:'provider-declared',observedAt:now});
}
type Identity={connection:ProviderConnection;accountId?:string;revision?:number;draftCredential?:string};
type Receipt={identity:string;expires:number;rows:Map<string,ModelCapabilityRecord>};
const salt=randomBytes(32),receipts=new Map<string,Receipt>();
const ttl=10*60*1000,limit=12;
export function forgetCatalogCapabilities(requestId:string){receipts.delete(requestId);}
function identity(x:Identity){
 // Never store the raw credential, URL, or sensitive connection fields in
 // the receipt. Process-local HMAC ties proposed key edits to this account.
 return createHmac('sha256',salt).update(JSON.stringify([x.connection.baseUrl,x.connection.protocol,x.connection.authKind,x.accountId??null,x.revision??null,x.connection.authKind==='none-loopback'?null:x.draftCredential===undefined?null:x.draftCredential.trim()])).digest('hex');
}
export function rememberCatalogCapabilities(requestId:string,draft:ProviderDraft,connection:ProviderConnection,revision:number|undefined,rows:ProviderModelCatalogResult['models']){
 const now=Date.now();
 for(const [key,r] of receipts)if(r.expires<=now)receipts.delete(key);
 receipts.delete(requestId);
 const caps=new Map(rows.flatMap(r=>r.capability?[[r.id,r.capability] as const]:[]));
 if(!caps.size)return;
 while(receipts.size>=limit)receipts.delete(receipts.keys().next().value!);
 receipts.set(requestId,{identity:identity({connection,accountId:draft.id,revision,draftCredential:draft.apiKey}),expires:now+ttl,rows:caps});
}
export function adoptCatalogCapability(requestId:string,draft:ProviderDraft,connection:ProviderConnection,revision:number|undefined,model:string):ModelCapabilityRecord{
 const receipt=receipts.get(requestId);
 if(!receipt||receipt.expires<Date.now()||receipt.identity!==identity({connection,accountId:draft.id,revision,draftCredential:draft.apiKey}))throw Error('Model limit discovery expired or account changed. Reload the model catalog before applying its declared limits.');
 const cap=checkedModelCapability(receipt.rows.get(model));
 if(!cap||cap.source!=='provider-declared')throw Error('No valid model limits were declared by this API for the selected model.');
 return cap;
}
