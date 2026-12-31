import path from 'node:path';import {randomUUID} from 'node:crypto';
import {getDurableDataDir} from '../engine/ffmpeg';
import {readDurableJson,writeDurableJson,isRecord} from '../storage/durableJson';
import {validatePublicWebUrl} from '../magic/publicWeb';
import type {MediaCapability,MediaOperation} from './broker';
import {bindNativeProvider,listProviders} from '../providerProfiles';
export type MediaCapabilityDraft={id?:string;modelSelection:string;operation:MediaOperation;adapter:MediaCapability['adapter'];sizes:string[];durations?:number[];priceLabel:string;downloadOrigins?:string[]};
type Stored={version:1;entries:MediaCapability[]};
const adapters=['openai-gpt-image-b64','new-api-image-b64','new-api-v0-video','new-api-openai-video'];
const ops=['image.generate','video.text','video.image'];
function validRecord(v:unknown):v is MediaCapability{
 if(!isRecord(v)||typeof v.id!=='string'||!/^[-\da-zA-Z]{1,128}$/.test(v.id)||!isRecord(v.binding)||typeof v.binding.providerId!=='string'||typeof v.binding.model!=='string'||!Number.isSafeInteger(v.binding.revision)||!ops.includes(String(v.operation))||!adapters.includes(String(v.adapter))||v.verification!=='configured'||!Array.isArray(v.sizes)||!v.sizes.length||v.sizes.length>16||v.sizes.some(x=>typeof x!=='string'||!/^\d{2,4}x\d{2,4}$/.test(x))||typeof v.priceLabel!=='string'||!v.priceLabel||v.priceLabel.length>150)return false;
 if(v.operation==='image.generate')return (v.adapter==='openai-gpt-image-b64'||v.adapter==='new-api-image-b64')&&v.durations===undefined&&v.downloadOrigins===undefined;
 if(v.operation==='video.image'&&v.adapter!=='new-api-v0-video'||v.adapter!=='new-api-v0-video'&&v.adapter!=='new-api-openai-video')return false;
 if(!Array.isArray(v.durations)||!v.durations.length||v.durations.length>16||v.durations.some(x=>!Number.isSafeInteger(x)||x<1||x>30))return false;
 if(v.adapter==='new-api-v0-video')return Array.isArray(v.downloadOrigins)&&v.downloadOrigins.length>0&&v.downloadOrigins.length<=8&&v.downloadOrigins.every(x=>{try{return typeof x==='string'&&new URL(validatePublicWebUrl(x)).origin===x}catch{return false}});
 return v.downloadOrigins===undefined;
}
const valid=(v:unknown):v is Stored=>isRecord(v)&&v.version===1&&Array.isArray(v.entries)&&v.entries.length<=32&&v.entries.every(validRecord)&&new Set(v.entries.map(x=>x.id)).size===v.entries.length;
export class MediaCapabilitySettings{
 constructor(private root=()=>getDurableDataDir('Config')){}
 private file(){return path.join(this.root(),'media-capabilities.json');}
 list(){return readDurableJson(this.file(),{version:1,entries:[]} as Stored,valid,'media capability configuration').entries;}
 active(){return this.list().filter(c=>{try{const b=bindNativeProvider(undefined,c.binding);return b.revision===c.binding.revision&&listProviders().profiles.some(p=>p.id===b.providerId&&p.enabled&&['openai-chat','openai-responses'].includes(p.protocol)&&new URL(p.baseUrl).pathname.endsWith('/v1'));}catch{return false}});}
 save(d:MediaCapabilityDraft){if(!d||Object.keys(d).some(k=>!['id','modelSelection','operation','adapter','sizes','durations','priceLabel','downloadOrigins'].includes(k)))throw Error('Invalid media capability fields');const binding=bindNativeProvider(d.modelSelection);const profile=listProviders().profiles.find(p=>p.id===binding.providerId);if(!profile?.enabled||!['openai-chat','openai-responses'].includes(profile.protocol)||!new URL(profile.baseUrl).pathname.endsWith('/v1'))throw Error('Choose an enabled OpenAI-compatible /v1 provider.');
 const record:MediaCapability={id:d.id??randomUUID(),binding,operation:d.operation,adapter:d.adapter,verification:'configured',sizes:d.sizes,durations:d.durations,priceLabel:d.priceLabel,downloadOrigins:d.downloadOrigins};if(!validRecord(record))throw Error('Unsupported media capability, size/duration or CDN origin.');
 const list=this.list(),prior=list.find(x=>x.id===record.id);if(d.id&&!prior)throw Error('Media capability not found');const entries=prior?list.map(x=>x.id===record.id?record:x):[...list,record];if(!valid({version:1,entries}))throw Error('Media capability limit');writeDurableJson(this.file(),{version:1,entries});return this.list();
 }
 remove(id:string){const entries=this.list().filter(x=>x.id!==id);writeDurableJson(this.file(),{version:1,entries});return entries;}
}
