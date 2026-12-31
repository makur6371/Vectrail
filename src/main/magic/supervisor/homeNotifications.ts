import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readDurableJson,writeDurableJson,isRecord} from '../../storage/durableJson';
import {HOME_NOTICE_KINDS,type HomeNoticeKind,type HomeNotice} from '../../../shared/homeNotifications';
type State={version:1;rows:HomeNotice[]};
const validId=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,200}$/.test(v);
const idFor=(homeId:string,scopeId:string,kind:HomeNoticeKind)=>createHash('sha256').update(JSON.stringify([homeId,scopeId,kind])).digest('hex');
const valid=(v:unknown):v is State=>{
 if(!isRecord(v)||v.version!==1||!Array.isArray(v.rows)||v.rows.length>4000)return false;
 const ids=new Set<string>();let sequence=0;
 for(const row of v.rows){
  if(!isRecord(row)||!validId(row.homeId)||!validId(row.scopeId)||!HOME_NOTICE_KINDS.includes(row.kind as HomeNoticeKind)||row.id!==idFor(row.homeId,row.scopeId,row.kind as HomeNoticeKind)||typeof row.id!=='string'||ids.has(row.id)||!Number.isSafeInteger(row.sequence)||Number(row.sequence)<=sequence||!Number.isSafeInteger(row.createdAt)||Number(row.createdAt)<0||!Number.isSafeInteger(row.afterMessages)||Number(row.afterMessages)<0||Number(row.afterMessages)>100000)return false;
  ids.add(row.id);sequence=Number(row.sequence);
 }
 return true;
};
/** App-owned durable single writer, under the existing profile write lease.
 * Store before publish. Stable identity de-duplicates duplicate transport
 * events and restarts; a storage failure never becomes a delivered notice. */
export class HomeNotificationLedger{
 private readonly file:string;
 constructor(dir:string,private readonly now=Date.now){this.file=path.join(dir,'home-notifications.json');}
 private read():State{
  try{if(fs.lstatSync(this.file).size>4*1024*1024)throw Error('Home notifications size exceeded');}
  catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  return readDurableJson(this.file,{version:1,rows:[]},valid,'home notifications');
 }
 list(homeId:string):HomeNotice[]{if(!validId(homeId))throw Error('Invalid notification scope');return this.read().rows.filter(x=>x.homeId===homeId);}
 append(homeId:string,scopeId:string,kind:HomeNoticeKind,afterMessages:number):HomeNotice|undefined{
  if(!validId(homeId)||!validId(scopeId)||!HOME_NOTICE_KINDS.includes(kind)||!Number.isSafeInteger(afterMessages)||afterMessages<0||afterMessages>100000)throw Error('Invalid notification transition');
  const state=this.read(),id=idFor(homeId,scopeId,kind);
  if(state.rows.some(x=>x.id===id))return;
  if(state.rows.length>=4000)throw Error('Home notification limit reached; preserve existing history.');
  const row:HomeNotice={id,homeId,scopeId,kind,afterMessages,sequence:(state.rows.at(-1)?.sequence??0)+1,createdAt:this.now()};
  const next:State={version:1,rows:[...state.rows,row]};if(!valid(next))throw Error('Invalid notification state');
  writeDurableJson(this.file,next);
  return structuredClone(row);
 }
}
