import { decodeProviderModelOptionId } from './providerProfiles';

export type ModelBrand = 'deepseek' | 'qwen' | 'glm' | 'kimi' | 'moonshot' | 'claude' | 'openai' | 'gemini' | 'grok' | 'minimax'
  | 'hunyuan' | 'doubao' | 'sensenova' | 'mimo';
const patterns: [ModelBrand, RegExp][] = [
  ['deepseek', /^deepseek(?:v?\d.*|r\d.*)?$/],
  ['qwen', /^qwen(?:\d.*)?$/],
  ['glm', /^(?:chatglm|glm|zhipu)(?:\d.*)?$/],
  ['kimi', /^kimi(?:k?\d.*)?$/],
  ['moonshot', /^moonshot(?:v?\d.*)?$/],
  ['claude', /^claude(?:\d.*)?$/],
  ['openai', /^(?:gpt(?:\d.*)?|o[134](?:\d.*)?)$/],
  ['gemini', /^gemini(?:\d.*)?$/],
  ['grok', /^grok(?:\d.*)?$/],
  ['minimax', /^minimax(?:m?\d.*)?$/],
  ['hunyuan', /^(?:hunyuan(?:v?\d.*)?|hy\d+|hyvision(?:\d.*)?|混元|腾讯混元)$/],
  ['doubao', /^(?:doubao(?:v?\d.*)?|seed(?:ream|ance|edit)(?:\d.*)?|seed\d.*|豆包)$/],
  ['sensenova', /^(?:sensenova|sensechat)(?:v?\d.*)?$|^(?:商汤日日新|日日新)$/],
  ['mimo', /^(?:mimo|xiaomimimo|小米mimo)(?:v?\d.*)?$/],
];
function tokenized(value:string) {
  // The label suffix after a middle dot is the account/source, never the model.
  const modelPart=value.normalize('NFKC').toLowerCase().split(/\s*[·•]\s*/u)[0];
  const leaf=modelPart.split(/[/\\]/).pop()??'';
  return {leaf,tokens:leaf.split(/[\s._:\p{Pd}-]+/u).filter(Boolean)};
}
function spoofed(tokens:string[]) {return tokens.some(token=>/^(?:fake|spoof|not|unofficial)$/.test(token));}
function identify(value: string): ModelBrand | undefined {
  const {leaf,tokens}=tokenized(value);
  if(spoofed(tokens))return undefined;
  // Prefer the most specific real model token to any reseller/source prefix.
  for(let i=tokens.length-1;i>=0;i--) {
    const token=tokens[i],next=tokens[i+1];
    if(token==='hy'&&next&&(/^(?:vision(?:\d.*)?|\d+)$/.test(next)))return 'hunyuan';
    if(token==='seed'&&(leaf==='seed'||!!next&&/^v?\d/.test(next)))return 'doubao';
    const found=patterns.find(([,re])=>re.test(token));
    if(found)return found[0];
  }
  return leaf==='openai'?'openai':undefined;
}
/** Labels may be supplied only by an actual model entry, not by a provider/profile name. */
export function resolveModelBrand(modelId:string, displayName?:string, group?:string):ModelBrand|undefined {
  let id=modelId.trim();
  try{id=decodeProviderModelOptionId(id)?.model??id;}catch{return undefined;}
  if(spoofed(tokenized(id).tokens))return undefined;
  const byId=identify(id);
  if(byId||!displayName)return byId;
  let label=displayName.trim();
  // Built-in rows use "group / model". Strip only the explicitly known group.
  // An ambiguous slash-separated display label without a known group is not a brand source.
  if(group&&label.startsWith(group+' / '))label=label.slice(group.length+3);
  else if(label.includes(' / '))return undefined;
  return identify(label);
}
