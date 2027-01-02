/** Token limits are per exact provider+model, not guessed from a model name.
 * Source describes provenance, not a guarantee of current service capacity. */
export type CapabilitySource='manual'|'provider-declared'|'official'|'measured';
export interface ModelCapabilityRecord {
  contextWindow?:number;
  maxOutputTokens?:number;
  source:CapabilitySource;
  observedAt:number;
}
export type ModelCapabilityEdit = {kind:'manual';contextWindow?:number;maxOutputTokens?:number}|{kind:'catalog';requestId:string}|{kind:'clear'};
export const MODEL_CONTEXT_PRESETS=[128000,200000,1000000] as const;
export const MAX_MODEL_CONTEXT=2000000,MAX_MODEL_OUTPUT=1000000;
export const MIN_MODEL_CONTEXT=256;
export const validContextWindow=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=MIN_MODEL_CONTEXT&&v<=MAX_MODEL_CONTEXT;
export const validOutputLimit=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=1&&v<=MAX_MODEL_OUTPUT;
const sources:CapabilitySource[]=['manual','provider-declared','official','measured'];
/** Strict allowlist protects disk and renderer, without leaking unexpected
 * strings or fields from a provider or damaged profile. */
export function checkedModelCapability(value:unknown):ModelCapabilityRecord|undefined {
  if(!value||typeof value!=='object'||Array.isArray(value))return;
  const v=value as Record<string,unknown>;
  if(Object.keys(v).some(k=>!['contextWindow','maxOutputTokens','source','observedAt'].includes(k))||
    !sources.includes(v.source as CapabilitySource)||typeof v.observedAt!=='number'||!Number.isSafeInteger(v.observedAt)||v.observedAt<=0||
    v.contextWindow!==undefined&&!validContextWindow(v.contextWindow)||v.maxOutputTokens!==undefined&&!validOutputLimit(v.maxOutputTokens)||
    v.contextWindow===undefined&&v.maxOutputTokens===undefined)return;
  const contextWindow=v.contextWindow as number|undefined,maxOutputTokens=v.maxOutputTokens as number|undefined;
  if(contextWindow!==undefined&&maxOutputTokens!==undefined&&maxOutputTokens>=contextWindow)return;
  return { ...(contextWindow!==undefined?{contextWindow}:{}),...(maxOutputTokens!==undefined?{maxOutputTokens}:{}),source:v.source as CapabilitySource,observedAt:v.observedAt };
}
/** Effective local SDK model metadata and ordinary request budget are distinct.
 * Unknown values retain conservative legacy defaults; no capability changes
 * trigger calls or automatically spend the advertised output capacity. */
export function effectiveModelCapability(value:unknown){
 const cap=checkedModelCapability(value);
 const contextWindow=cap?.contextWindow??32000;
 const maxOutputTokens=Math.max(1,Math.min(cap?.maxOutputTokens??4096,contextWindow-1,cap?.contextWindow===undefined?4096:MAX_MODEL_OUTPUT));
 return {contextWindow,maxOutputTokens,ordinaryRequestMaxTokens:Math.min(maxOutputTokens,4096),contextKnown:cap?.contextWindow!==undefined,outputKnown:cap?.maxOutputTokens!==undefined,source:cap?.source??'unknown' as const};
}

/** Explicit bulk adoption uses only exact model rows from the current catalog.
 * Never overwrite even partial saved limits or an explicit pending reset/edit. */
export function catalogEditsForUnknownModels(models:readonly string[],rows:readonly {id:string;capability?:ModelCapabilityRecord}[],requestId:string,existing:(id:string)=>ModelCapabilityRecord|undefined,pending:Record<string,ModelCapabilityEdit>={}):Record<string,ModelCapabilityEdit>{
 const exact=new Map(rows.map(row=>[row.id,checkedModelCapability(row.capability)]));
 return Object.fromEntries(models.flatMap(model=>!Object.hasOwn(pending,model)&&!existing(model)&&exact.get(model)?.source==='provider-declared'?[[model,{kind:'catalog' as const,requestId}]]:[]));
}

/** Controlled manual editor parses only exact bounded decimal token counts.
 * Clearing both fields stages an explicit reset; invalid text must never save. */
export function manualCapabilityEdit(context:string,output:string):ModelCapabilityEdit|undefined{
 const parse=(s:string)=>s.trim()===''?undefined:/^\d+$/.test(s.trim())?Number(s):NaN;
 const contextWindow=parse(context),maxOutputTokens=parse(output);
 if(contextWindow===undefined&&maxOutputTokens===undefined)return {kind:'clear'};
 return checkedModelCapability({contextWindow,maxOutputTokens,source:'manual',observedAt:1})?{kind:'manual',contextWindow,maxOutputTokens}:undefined;
}
