import path from 'node:path';
import {getDurableDataDir} from '../engine/ffmpeg';
import {readDurableJson,writeDurableJson,isRecord} from './durableJson';
import {validUiPreferenceValues,normalizeUiPreferenceValues,type UiPreferenceValues,type UiPreferenceSnapshot} from '../../shared/uiPreferences';
type RecordV1={version:1;values:UiPreferenceValues};
const valid=(v:unknown):v is RecordV1=>isRecord(v)&&v.version===1&&validUiPreferenceValues(v.values);
const file=()=>path.join(getDurableDataDir('Config'),'ui-preferences.json');
export function readUiPreferences():UiPreferenceSnapshot{
 try{return {ok:true,values:readDurableJson(file(),{version:1,values:{}},valid,'UI preferences').values};}
 catch(e){return {ok:false,message:e instanceof Error?e.message:String(e)};}
}
export function patchUiPreferences(patch:unknown):UiPreferenceSnapshot{
 try{
  if(!validUiPreferenceValues(patch))throw Error('Invalid or unsupported UI preference.');
  const target=file(),existing=readDurableJson(target,{version:1,values:{}},valid,'UI preferences');
  const values=normalizeUiPreferenceValues({...existing.values,...patch});
  if(JSON.stringify(values)!==JSON.stringify(existing.values))writeDurableJson(target,{version:1,values});
  return {ok:true,values};
 }catch(e){return {ok:false,message:e instanceof Error?e.message:String(e)};}
}
