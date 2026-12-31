import path from 'node:path';
import {createHash} from 'node:crypto';
import {getDurableDataDir} from '../engine/ffmpeg';
import {readDurableJson,writeDurableJson,isRecord} from '../storage/durableJson';
import type {WebSearchProvider} from './publicWeb';
export type PublicSearchStatus={enabled:boolean;configured:boolean;secureStorage:boolean;temporary:boolean;secureStorageStatus?:'unknown'|'available'|'unavailable'};
type Stored={version:1;enabled:boolean;encrypted?:string};
interface SecureStore{available():boolean;encrypt(key:string):string;decrypt(blob:string):string}
const valid=(v:unknown):v is Stored=>isRecord(v)&&v.version===1&&typeof v.enabled==='boolean'&&(v.encrypted===undefined||typeof v.encrypted==='string'&&v.encrypted.length<=8192);
const checkKey=(s:string)=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=2048&&!/[\u0000-\u0020\u007f]/.test(s);
export class PublicSearchSettings{
 private temporary?:string;
 private revision=0;
 private secureStorageStatus: 'unknown'|'available'|'unavailable'='unknown';
 private available(){let ok=false;try{ok=this.secure.available()}catch{/* explicit access denied */}this.secureStorageStatus=ok?'available':'unavailable';return ok;}
 constructor(private readonly secure:SecureStore,private readonly root=()=>getDurableDataDir('Config')){}
 private read(){return readDurableJson(path.join(this.root(),'public-web-search.json'),{version:1,enabled:false} as Stored,valid,'public search configuration');}
 status():PublicSearchStatus{const s=this.read();const secureStorage=this.secureStorageStatus==='available',configured=!!(this.temporary||s.encrypted);return {enabled:s.enabled&&configured,configured,secureStorage,secureStorageStatus:this.secureStorageStatus,temporary:!!this.temporary};}
 save(input:{enabled:boolean;key?:string;clear?:boolean;temporary?:boolean}):PublicSearchStatus{
  if(!input||typeof input.enabled!=='boolean'||Object.keys(input).some(k=>!['enabled','key','clear','temporary'].includes(k))||input.key!==undefined&&(!checkKey(input.key)||input.clear)||input.temporary!==undefined&&typeof input.temporary!=='boolean')throw Error('Invalid public search configuration');
  const old=this.read(),next={...old,enabled:input.enabled};let ephemeral=this.temporary;
  if(input.clear){delete next.encrypted;ephemeral=undefined;next.enabled=false;}
  if(input.key){if(input.temporary===true){delete next.encrypted;ephemeral=input.key;}else{if(!this.available())throw Error('Secure key storage unavailable. Choose temporary use explicitly.');next.encrypted=this.secure.encrypt(input.key);ephemeral=undefined;}}
  if(next.enabled&&!next.encrypted&&!ephemeral)throw Error('Enter your own Brave Search key first.');
  writeDurableJson(path.join(this.root(),'public-web-search.json'),next);this.temporary=ephemeral;this.revision++;return this.status();
 }
 /** Opaque metadata identity for approval; does not acquire or expose a key. */
 providerRef():string|undefined{const s=this.read();if(!s.enabled||!this.temporary&&!s.encrypted)return;return createHash('sha256').update(JSON.stringify([s,this.revision,!!this.temporary])).digest('hex');}
 provider():WebSearchProvider|undefined{const s=this.read();if(!s.enabled)return;let key:string|undefined;try{key=this.temporary??(s.encrypted&&this.available()?this.secure.decrypt(s.encrypted):undefined)}catch{return;}if(!key||!checkKey(key))return;return {kind:'brave',enabled:true,apiKey:key};}
}
