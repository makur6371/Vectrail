import type {MediaJobLedger,MediaJobRecord} from './broker';
import {readDurableJson,writeDurableJson,isRecord} from '../storage/durableJson';
import fs from 'node:fs';
const states=['submitting','submit-unknown','running','verified','failed','cancelled-local','imported','artifact-missing'];
const uuid=/^[a-f0-9-]{36}$/i,sha=/^[0-9a-f]{64}$/;
const str=(x:unknown,max=512)=>typeof x==='string'&&x.length>0&&x.length<=max;
const integer=(x:unknown,max:number)=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&x<=max;
function valid(value:unknown):value is {version:1;jobs:MediaJobRecord[]}{
 if(!isRecord(value)||value.version!==1||!Array.isArray(value.jobs)||value.jobs.length>128)return false;
 const ids=new Set<string>();
 for(const j of value.jobs){
   if(!isRecord(j)||!str(j.id,36)||!uuid.test(j.id as string)||ids.has(j.id as string)||!states.includes(j.state as string)||typeof j.requestDigest!=='string'||!sha.test(j.requestDigest)||!integer(j.approvedAt,Number.MAX_SAFE_INTEGER)||j.reason!==undefined&&!['submission-uncertain','invalid-artifact','remote-failed','status-retry','local-stopped','poll-limit'].includes(j.reason as string)||!integer(j.polls,120)||!integer(j.nextPoll,Number.MAX_SAFE_INTEGER)||!isRecord(j.scope)||!str(j.scope.workspaceId)||!str(j.scope.sessionId)||!str(j.scope.revision)||!isRecord(j.capability))return false;ids.add(j.id as string);
   const c=j.capability;if(!str(c.id,128)||!isRecord(c.binding)||!str(c.binding.providerId)||!str(c.binding.model)||!integer(c.binding.revision,Number.MAX_SAFE_INTEGER)||!['image.generate','video.text','video.image'].includes(c.operation as string)||!['configured','verified'].includes(c.verification as string)||!['openai-gpt-image-b64','new-api-image-b64','new-api-v0-video','new-api-openai-video'].includes(c.adapter as string)||!Array.isArray(c.sizes)||c.sizes.length>64||!c.sizes.every(s=>typeof s==='string'&&/^\d{2,4}x\d{2,4}$/.test(s))||!str(c.priceLabel,512))return false;
   if(c.durations!==undefined&&(!Array.isArray(c.durations)||c.durations.length>30||!c.durations.every(s=>integer(s,30))))return false;
   if(c.downloadOrigins!==undefined&&(!Array.isArray(c.downloadOrigins)||c.downloadOrigins.length>16||!c.downloadOrigins.every(s=>str(s,512)&&/^https:\/\/[^/?#@]+$/.test(s))))return false;
   if(j.providerTaskId!==undefined&&(typeof j.providerTaskId!=='string'||!/^[a-zA-Z0-9_-]{1,180}$/.test(j.providerTaskId)))return false;
   if(j.state==='running'&&!j.providerTaskId)return false;
   if(j.receipt!==undefined){const r=j.receipt;if(!isRecord(r)||r.id!==j.id||typeof r.sha256!=='string'||!sha.test(r.sha256)||!['image','video'].includes(r.kind as string)||!integer(r.width,4096)||!integer(r.height,4096)||!integer(r.bytes,200*1024*1024)||r.bytes===0||r.width===0||r.height===0||r.assetId!==undefined&&!str(r.assetId,512)||![`Temp/${j.id}.${r.kind==='image'?'png':'mp4'}`,`Assets/.media-staging/${j.id}.${r.kind==='image'?'png':'mp4'}`].includes(j.temp as string))return false;}
   if(['verified','imported','artifact-missing'].includes(j.state as string)&&!j.receipt)return false;
   if(j.state==='imported'&&!(j.receipt as Record<string,unknown>).assetId)return false;
 }
 return true
}
// Host-only, path supplied from current profile. Must run inside trusted writer admission; singleton main process.
export class DurableMediaLedger implements MediaJobLedger{
 constructor(private file:string){}
 load(){try{const s=fs.lstatSync(this.file);if(s.size>1024*1024)throw Error('Media ledger too large')}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}return readDurableJson(this.file,{version:1,jobs:[]},valid,'media jobs').jobs}
 save(records:MediaJobRecord[]){const value={version:1,jobs:records};if(!valid(value))throw Error('Invalid media ledger transition');writeDurableJson(this.file,value)}
}
