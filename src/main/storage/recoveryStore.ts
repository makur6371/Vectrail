/** Per-project crash recovery. Keep the legacy latest-file alias for older builds
 * and migrate its valid content non-destructively before replacing it. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import type {Project} from '../../shared/types';
import {getDurableDataDir} from '../engine/ffmpeg';
import {readDurableJson,writeDurableJson,isRecord} from './durableJson';

export interface RecoveryRecord {filePath?:string;title:string;savedAt:number;project:Project;recoveryKey?:string}
const validRecord=(v:unknown):v is RecoveryRecord=>isRecord(v)&&isRecord(v.project)&&Array.isArray(v.project.clips)&&Array.isArray(v.project.assets)&&
 typeof v.title==='string'&&typeof v.savedAt==='number'&&Number.isFinite(v.savedAt)&&(v.filePath===undefined||typeof v.filePath==='string')&&(v.recoveryKey===undefined||typeof v.recoveryKey==='string');
const validOrMissing=(v:unknown):v is RecoveryRecord|undefined=>validRecord(v)||v===undefined;
function read(file:string):RecoveryRecord|undefined{return readDurableJson(file,undefined,validOrMissing,'project recovery');}
function normalizedPath(p:string):string{return process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p);}
export function recoveryRecordKey(record:RecoveryRecord):string{
 return record.recoveryKey??(record.project.workspace?.id?'workspace:'+record.project.workspace.id:record.filePath?'path:'+normalizedPath(record.filePath):'legacy-untitled');
}
export function recoveryKeyFor(project:Project,filePath:string|undefined,untitledToken:string):string{
 return project.workspace?.id?'workspace:'+project.workspace.id:filePath?'path:'+normalizedPath(filePath):'untitled:'+untitledToken;
}
function dir():string{return getDurableDataDir('Recovery');}
function legacy():string{return path.join(dir(),'autosave-recovery.json');}
function perKey(key:string):string{return path.join(dir(),'recovery-'+createHash('sha256').update(key).digest('hex')+'.json');}
function store(record:RecoveryRecord):void{
 const key=recoveryRecordKey(record),file=perKey(key);const old=read(file);
 if(old&&recoveryRecordKey(old)!==key)throw Error('Recovery identity mismatch; old recovery preserved.');
 if(!old||old.savedAt<record.savedAt)writeDurableJson(file,{...record,recoveryKey:key});
}
export function saveRecoveryRecord(record:RecoveryRecord):void{
 if(!validRecord(record))throw Error('Invalid recovery data');
 // Preserve previous legacy snapshot before replacing the latest alias.
 // A corrupted legacy file is never overwritten; a new per-project record
 // remains available in the new format and the caller receives an alert.
 let old:RecoveryRecord|undefined,legacyUnreadable=false;
 try{old=read(legacy());}catch{legacyUnreadable=true;}
 if(old)store(old);
 store(record);
 if(legacyUnreadable)throw Error('Previous recovery file unreadable; it was retained. New recovery was saved separately.');
 writeDurableJson(legacy(),{...record,recoveryKey:recoveryRecordKey(record)});
}
export function newestRecoveryRecord():RecoveryRecord|undefined{
 // One latest valid record is exposed to existing UI. No contents scan on idle:
 // enumerate on explicit initial/recovery UI query only, then parse by mtime.
 const root=dir(),files=fs.readdirSync(root).filter(f=>f==='autosave-recovery.json'||/^recovery-[a-f0-9]{64}\.json$/.test(f));
 const sorted=files.flatMap(file=>{try{const fp=path.join(root,file),st=fs.lstatSync(fp);return st.isFile()&&!st.isSymbolicLink()?[{fp,time:st.mtimeMs}]:[];}catch{return [];}}).sort((a,b)=>b.time-a.time);
 let unreadable=false;
 for(const item of sorted){
   try{const record=read(item.fp);if(record)return record;}
   catch{unreadable=true;}
 }
 if(unreadable)throw Error('Recovery records are unreadable; original files were retained.');
 return undefined;
}
export function clearRecoveryRecord(key:string):void{
 for(const file of [perKey(key),legacy()]){
   // Never delete corrupted/unreadable records or unrelated projects.
   try{const record=read(file);if(record&&recoveryRecordKey(record)===key)fs.unlinkSync(file);}catch{/* retain for manual recovery */}
 }
}
