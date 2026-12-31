/** Per-session paging for new Vectrail-owned sessions. Not a migration of the
 * AgentSessionManager's existing 40-entry store. A future main-owned adapter
 * must export/rehydrate the real Manager session, preserving identity. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID,createHash } from 'node:crypto';
export type SessionArchivePage={workspaceId:string;sessionId:string;payload:Record<string,unknown>};
const MAX=16*1024*1024;
const tops=new Set(['id','title','provider','externalSessionId','nativeBinding','projectKey','model','effort','reviewBeforeCommit','status','createdAt','updatedAt','activeRunId','items','draft']);
const notCredentialFields=/^(?:apiKey|api_key|secret|password|token|accessToken|refreshToken|authorization|credentialRef)$/i;
function textId(s:unknown){if(typeof s!=='string'||!s.trim()||s.length>200)throw Error('Invalid archive identity');return s;}
function validate(page:SessionArchivePage):SessionArchivePage{
  const workspaceId=textId(page.workspaceId),sessionId=textId(page.sessionId);
  const p=page.payload;
  if(!p||typeof p!=='object'||Array.isArray(p)||p.id!==sessionId||typeof p.projectKey!=='string'||typeof p.provider!=='string'||
    !Array.isArray(p.items)||Object.keys(p).some(k=>!tops.has(k)))throw Error('Invalid manager session snapshot');
  // Never archive raw credential fields. Existing message strings may be
  // private user content, so pages stay app-owned and are never exported.
  let count=0;
  function walk(value:unknown,depth=0){
    if(++count>300000||depth>20)throw Error('Session snapshot too complex');
    if(value&&typeof value==='object'){
      if(Array.isArray(value))value.forEach(v=>walk(v,depth+1));
      else for(const [key,val] of Object.entries(value)){if(notCredentialFields.test(key))throw Error('Credential field is forbidden');walk(val,depth+1);}
    }else if(value!==null&&value!==undefined&&!['boolean','number','string'].includes(typeof value))throw Error('Invalid snapshot value');
  }
  walk(p);
  return {workspaceId,sessionId,payload:structuredClone(p)};
}
export class SessionHistoryArchive {
  private readonly dir:string;
  constructor(appOwnedDir:string){
    fs.mkdirSync(appOwnedDir,{mode:0o700,recursive:true});this.dir=path.resolve(appOwnedDir);
    if(fs.realpathSync(this.dir)!==this.dir||!fs.lstatSync(this.dir).isDirectory())throw Error('Unsafe archive directory');
  }
  historyRef(workspaceId:string,sessionId:string){
    return 'session-page-'+createHash('sha256').update(JSON.stringify([textId(workspaceId),textId(sessionId)])).digest('hex');
  }
  private file(workspaceId:string,sessionId:string){return path.join(this.dir,this.historyRef(workspaceId,sessionId)+'.json');}
  save(page:SessionArchivePage):string{
    const clean=validate(page),filename=this.file(clean.workspaceId,clean.sessionId),text=JSON.stringify({version:1,...clean});
    if(Buffer.byteLength(text)>MAX)throw Error('Session exceeds archive limit; must retain existing page');
    if(fs.realpathSync(this.dir)!==this.dir)throw Error('Archive directory changed');
    try{const meta=fs.lstatSync(filename);if(!meta.isFile()||meta.isSymbolicLink())throw Error('Unsafe page target');}
    catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
    const tmp=path.join(this.dir,'tmp-'+randomUUID());
    try{
      const fd=fs.openSync(tmp,'wx',0o600);try{fs.writeFileSync(fd,text);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
      fs.renameSync(tmp,filename);
      try{const d=fs.openSync(this.dir,'r');try{fs.fsyncSync(d);}finally{fs.closeSync(d);}}catch{/* Windows */}
    }finally{try{fs.unlinkSync(tmp);}catch{/* gone */}}
    return this.historyRef(clean.workspaceId,clean.sessionId);
  }
  load(workspaceId:string,sessionId:string,historyRef:string):SessionArchivePage|undefined{
    if(historyRef!==this.historyRef(workspaceId,sessionId))throw Error('History reference does not belong to this workspace/session');
    const f=this.file(workspaceId,sessionId);let fd:number;
    try{const meta=fs.lstatSync(f);if(!meta.isFile()||meta.isSymbolicLink())throw Error('Unsafe page');fd=fs.openSync(f,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));}
    catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw Error('Archive page unreadable');}
    try{
      const st=fs.fstatSync(fd);if(!st.isFile()||st.size>MAX)throw Error('Invalid archive page size');
      const buf=Buffer.alloc(st.size+1);const n=fs.readSync(fd,buf,0,buf.length,0);if(n!==st.size)throw Error('Archive changed');
      const data=JSON.parse(buf.subarray(0,n).toString('utf8'));
      if(data.version!==1||data.workspaceId!==workspaceId||data.sessionId!==sessionId)throw Error('Archive identity mismatch');
      return validate(data);
    }finally{fs.closeSync(fd);}
  }
}
