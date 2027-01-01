/** Explicit, harmless UI preference keys. No prompts, transcripts, provider
 * secrets, access tokens, URLs, media paths, or arbitrary localStorage backup. */
const enums:Record<string,readonly string[]> = {
 'vectrail.locale.v1':['zh','en'],
 'vectrail.agentSetup.v1':['dismissed','completed'],
 'vectrail.theme.v1':['dark','grey','amber','light'],
 'vectrail.lastDarkTheme.v1':['dark','grey','amber'],
 'vectrail.workspaceMode.v1':['home','edit','agent'],
 'vectrail.agentPreviewLeft':['0','1'],
 'vectrail.mediaLayout.v1':['list','grid'],
 'vectrail.magicTab.v1':['claude','codex','cloud'],
 'vectrail.magicCliEffort.v2':['','low','medium','high','xhigh','max'],
};
const mapKeys=['vectrail.agentModel.byProvider','vectrail.agentEffort.byProvider','vectrail.magicCliModels.v2'];
export const UI_PREFERENCE_KEYS=[...Object.keys(enums),...mapKeys,'vectrail.layout.v1','vectrail.agentChatWidth','vectrail.agentProvider.v1','vectrail.workbench.session.v1','vectrail.marketplace.wishlist.v1'] as const;
export type UiPreferenceValues=Record<string,string|null>;
export type UiPreferenceSnapshot={ok:true;values:UiPreferenceValues}|{ok:false;message:string};
// Keep legacy enum values readable for upgrades and restoration; all writes
// use canonical values. Do not reinterpret invalid strings or unrelated keys.
export function normalizeUiPreference(k:string,v:string|null):string|null{
 if((k==='vectrail.theme.v1'||k==='vectrail.lastDarkTheme.v1')&&(v==='grey'||v==='amber'))return 'dark';
 return v;
}
export function normalizeUiPreferenceValues(v:UiPreferenceValues):UiPreferenceValues{
 return Object.fromEntries(Object.entries(v).map(([k,val])=>[k,normalizeUiPreference(k,val)]));
}
export function isUiPreferenceKey(k:string):boolean{return UI_PREFERENCE_KEYS.includes(k);}
const safeText=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
export function validUiPreference(k:string,v:unknown):v is string|null{
 if(!isUiPreferenceKey(k))return false;if(v===null)return true;
 if(!safeText(v,16000))return false;
 if(enums[k])return enums[k].includes(v);
 if(k==='vectrail.agentChatWidth')return v.trim()!==''&&Number.isFinite(Number(v))&&Number(v)>=290&&Number(v)<=480;
 if(k==='vectrail.agentProvider.v1'||k==='vectrail.workbench.session.v1')return safeText(v,200)&&/^[A-Za-z0-9_.:-]+$/.test(v);
 try{
  const value=JSON.parse(v);
  if(k==='vectrail.marketplace.wishlist.v1')return Array.isArray(value)&&value.length<=200&&value.every(x=>safeText(x,100)&&/^[A-Za-z0-9_.:-]+$/.test(x));
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  if(k==='vectrail.layout.v1')return Object.keys(value).length<=4&&Object.entries(value).every(([key,n])=>['libraryW','inspectorW','magicW','timelineH'].includes(key)&&typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=10000);
  if(mapKeys.includes(k))return Object.keys(value).length<=25&&Object.entries(value).every(([key,val])=>/^[A-Za-z0-9_.:-]{1,80}$/.test(key)&&safeText(val,300));
 }catch{/* invalid supplied JSON */}
 return false;
}
export function validUiPreferenceValues(v:unknown):v is UiPreferenceValues{
 return !!v&&typeof v==='object'&&!Array.isArray(v)&&Object.entries(v).every(([k,val])=>validUiPreference(k,val));
}
