/** Ordinary editor sessions reuse the Workbench page store. Stable namespace
 * is independent of project path changes. Legacy sessions.json stays intact. */
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import type {AgentSession} from '../../shared/agentTypes';
import {SessionHistoryArchive,validateSessionArchivePage} from './supervisor/sessionArchive';
const namespace='ordinary-agent-session-v1';
type Meta={id:string;projectKey:string;updatedAt:number;provider?:AgentSession['provider'];hasExecutionReceipt?:boolean};
const maxLegacy=256*1024*1024;
const page=(s:AgentSession)=>validateSessionArchivePage({workspaceId:namespace,sessionId:s.id,payload:s as unknown as Record<string,unknown>});
function checked(s:unknown):AgentSession{
 const x=s as AgentSession;
 if(!x||typeof x.id!=='string'||!x.id||typeof x.projectKey!=='string'||typeof x.title!=='string'||!Number.isFinite(x.updatedAt)||!Number.isFinite(x.createdAt)||!Array.isArray(x.items)||!['idle','running','waiting_approval','error'].includes(x.status)||typeof x.provider!=='string')throw Error('Malformed session record');
 if(x.nativeBindingVersion!==undefined&&(!Number.isSafeInteger(x.nativeBindingVersion)||x.nativeBindingVersion<0))throw Error('Malformed native model epoch');
 if(x.nativeRecoveryEpoch!==undefined&&(!Number.isSafeInteger(x.nativeRecoveryEpoch)||x.nativeRecoveryEpoch<0))throw Error('Malformed native recovery epoch');
 page(x);return x;
}
function readIfPresent(file:string,max:number):string|undefined{
 let stat:fs.Stats;try{stat=fs.lstatSync(file);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw e;}
 if(!stat.isFile()||stat.isSymbolicLink()||stat.size>max)throw Error('Unsafe or oversized session storage');
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
 try{return fs.readFileSync(fd,'utf8');}finally{fs.closeSync(fd);}
}
function atomic(file:string,data:string){
 const dir=path.dirname(file);if(fs.realpathSync(dir)!==dir)throw Error('Unsafe session storage directory');
 const tmp=file+'.'+randomUUID()+'.tmp';
 try{const fd=fs.openSync(tmp,'wx',0o600);try{fs.writeFileSync(fd,data);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(tmp,file);try{const d=fs.openSync(dir,'r');try{fs.fsyncSync(d);}finally{fs.closeSync(d);}}catch{}}
 finally{try{fs.unlinkSync(tmp);}catch{}}
}
export class OrdinarySessionArchive{
 private readonly archive:SessionHistoryArchive;
 private readonly metadata=new Map<string,Meta>();
 private readonly dir:string;
 constructor(root:string,normalize:(s:AgentSession)=>AgentSession){
  this.dir=path.resolve(root,'durable-v1');
  fs.mkdirSync(this.dir,{recursive:true,mode:0o700});
  if(fs.realpathSync(this.dir)!==this.dir)throw Error('Unsafe session store');
  const marker=path.join(this.dir,'migration-complete.json');
  const state=readIfPresent(marker,4096);
  if(state!==undefined&&JSON.parse(state).version!==1)throw Error('Invalid migration marker');
  this.archive=new SessionHistoryArchive(path.join(this.dir,'pages'));
  // Scan one authoritative page at a time. A corrupt page stops the opening
  // entirely; never interpret corruption as deletion or overwrite it.
  for(const p of this.archive.scan(namespace)){const s=checked(p.payload);this.remember(s);}
  const savedIndex=readIfPresent(path.join(this.dir,'index.json'),32*1024*1024);
  if(savedIndex!==undefined){
   if(state===undefined)throw Error('Migration marker missing; do not reimport rollback history');
   const parsed=JSON.parse(savedIndex);
   if(parsed.version!==1||!Array.isArray(parsed.records)||new Set(parsed.records.map((m:Meta)=>m.id)).size!==parsed.records.length||
    parsed.records.some((m:Meta)=>!m||typeof m.id!=='string'||typeof m.projectKey!=='string'||!Number.isFinite(m.updatedAt)||!this.metadata.has(m.id)))throw Error('Session index damaged or page missing');
   // Extra pages are legitimate after a crash between page and index write.
   // They are included in the rebuilt index; a missing indexed page is not.
  }
  if(state===undefined){
   const old=readIfPresent(path.join(root,'sessions.json'),maxLegacy);
   if(old!==undefined){
    const parsed=JSON.parse(old);if(!Array.isArray(parsed))throw Error('Legacy session file is not an array');
    const all=parsed.map(checked);if(new Set(all.map(x=>x.id)).size!==all.length)throw Error('Duplicate legacy session identity');
    // Validate all source records before touching pages. The old file is the
    // rollback copy, never renamed, overwritten, removed or truncated.
    for(const s of all)if(!this.metadata.has(s.id)){const clean=normalize(s);this.archive.save(page(clean));this.remember(clean);}
   }
   atomic(marker,JSON.stringify({version:1}));
  }
  this.writeIndex();
 }
 private remember(s:AgentSession){this.metadata.set(s.id,{id:s.id,projectKey:s.projectKey,updatedAt:s.updatedAt,provider:s.provider,hasExecutionReceipt:!!s.lastExecutionReceipt});}
 private writeIndex(){atomic(path.join(this.dir,'index.json'),JSON.stringify({version:1,records:[...this.metadata.values()].map(({id,projectKey,updatedAt})=>({id,projectKey,updatedAt}))}));}
 list(projectKey?:string){return [...this.metadata.values()].filter(s=>projectKey===undefined||s.projectKey===projectKey).sort((a,b)=>b.updatedAt-a.updatedAt);}
 load(id:string):AgentSession|undefined{
  if(!this.metadata.has(id))return undefined;
  const p=this.archive.load(namespace,id,this.archive.historyRef(namespace,id));if(!p)throw Error('Session page missing; restore from backup');
  return checked(p.payload);
 }
 save(s:AgentSession){
  checked(s);
  // Existing page must remain valid; never overwrite externally corrupted data.
  if(this.metadata.has(s.id))this.load(s.id);
  this.archive.save(page(s));this.remember(s);this.writeIndex();
 }
 delete(id:string){
  if(!this.metadata.has(id))return false;
  if(!this.archive.remove(namespace,id))throw Error('Session page missing; restore from backup');
  this.metadata.delete(id);this.writeIndex();return true;
 }
}
