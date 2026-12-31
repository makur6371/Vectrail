/** Fixed disk-backed benign preferences, with one-time migration from legacy
 * localStorage. Unlisted keys stay in legacy localStorage (never copied to disk
 * preferences). Batch writes during layout drag; flush on renderer exit. */
import {isUiPreferenceKey,validUiPreference,normalizeUiPreference,type UiPreferenceValues} from '../shared/uiPreferences';
let values:UiPreferenceValues|undefined,error:string|undefined,pending:UiPreferenceValues={}, timer:number|undefined,activeWrite:Promise<unknown>|undefined;
let registered=false;
const info=(message:string)=>{error=message;try{window.dispatchEvent(new CustomEvent('vectrail-preference-error',{detail:message}));}catch{}};
export function getUiPreferenceError():string|undefined{return error;}
function bridge(){return window.vectrail&&typeof window.vectrail.readUiPreferences==='function'?window.vectrail:undefined;}
function handleFailure(message:string){info(message);}
function load(){
 const api=bridge();if(!api)return;
 if(!values){
   const snapshot=api.readUiPreferences();values=snapshot.ok?snapshot.values:{};
   if(!snapshot.ok)handleFailure(snapshot.message);
 }
 if(!registered){registered=true;window.addEventListener('beforeunload',()=>{
   if(timer!==undefined)window.clearTimeout(timer);
   if(Object.keys(pending).length&&api.flushUiPreferences){const receipt=api.flushUiPreferences(pending);if(!receipt.ok)handleFailure(receipt.message);else pending={};}
 });}
}
function flush(){
 const api=bridge();if(!api||!Object.keys(pending).length||activeWrite)return;
 const patch=pending;pending={};
 activeWrite=api.patchUiPreferences(patch).then(result=>{
   if(!result.ok)handleFailure(result.message);
   else{
     // Keep harmless legacy keys synchronized for downgrade compatibility.
     for(const [key,val] of Object.entries(patch)){try{if(val===null)window.localStorage.removeItem(key);else window.localStorage.setItem(key,val);}catch{}}
   }
 }).catch(()=>handleFailure('Vectrail UI preferences could not be saved.')).finally(()=>{activeWrite=undefined;if(Object.keys(pending).length)flush();});
}
function stage(key:string,value:string|null){
 if(!validUiPreference(key,value))return;
 value=normalizeUiPreference(key,value);
 if(values![key]===value)return;
 values![key]=value;pending={...pending,[key]:value};
 if(timer!==undefined)window.clearTimeout(timer);
 timer=window.setTimeout(()=>{timer=undefined;flush();},200);
}
export const durableLocalStorage={
 getItem(key:string):string|null{
  if(!isUiPreferenceKey(key)||!bridge()){
   const raw=window.localStorage.getItem(key),normalized=normalizeUiPreference(key,raw);
   if(normalized!==raw&&normalized!==null)try{window.localStorage.setItem(key,normalized);}catch{/* read remains usable */}
   return normalized;
  }
  load();
  if(Object.prototype.hasOwnProperty.call(values,key)){
   const raw=values![key]??null,normalized=normalizeUiPreference(key,raw);
   if(normalized!==raw)stage(key,normalized);
   return normalized;
  }
  const old=window.localStorage.getItem(key);
  if(old!==null&&validUiPreference(key,old))stage(key,old);
  return normalizeUiPreference(key,old);
 },
 setItem(key:string,val:string):void{
  if(!isUiPreferenceKey(key)||!bridge()){window.localStorage.setItem(key,normalizeUiPreference(key,val)!);return;}
  load();stage(key,val);
 },
 removeItem(key:string):void{
  if(!isUiPreferenceKey(key)||!bridge()){window.localStorage.removeItem(key);return;}
  load();stage(key,null);
 }
};
