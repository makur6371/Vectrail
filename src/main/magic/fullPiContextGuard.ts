import fs from 'node:fs';
import path from 'node:path';
import {effectiveModelCapability} from '../../shared/modelCapabilities';
type Scope={id:string;providerKey:string;model:string};
type Binding={scopeId?:unknown;file?:unknown};
const MAX_ARCHIVE=64*1024*1024,TAIL_BYTES=1024*1024;
const count=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=1e9;
/** Only a final SDK assistant message with a genuine length stop and reported
 * usage reaching the current local budget is sufficient evidence to block a
 * repeat. Never infer a provider's real capacity or use names as evidence.
 * A later turn/summary/compaction or unrecognizable record is not a length stop. */
export function terminalLengthStop(lastLine:string,scope:Scope,capability:unknown){
 try{
  const record=JSON.parse(lastLine),m=record?.message,u=m?.usage;
  if(record?.type!=='message'||m?.role!=='assistant'||m.provider!==scope.providerKey||m.model!==scope.model||m.stopReason!=='length'||!count(u?.totalTokens)||!count(u?.output)||u.output>32||u.totalTokens<u.output)return;
  const inputTokens=u.totalTokens-u.output,{contextWindow,contextKnown}=effectiveModelCapability(capability);
  if(inputTokens<contextWindow)return;
  return {inputTokens,contextWindow,contextKnown};
 }catch{return undefined;}
}
/** Read only a bounded tail of the exact app-owned SDK archive. No archive
 * contents or identifiers are emitted; IO/format mismatches defer to the
 * existing binding/integrity guards rather than fabricate token evidence. */
export function archivedLengthStop(dir:string,binding:Binding,scope:Scope,capability:unknown){
 try{
  if(binding.scopeId!==scope.id||typeof binding.file!=='string'||!/^[-a-zA-Z0-9_.:]+\.jsonl$/.test(binding.file)||path.basename(binding.file)!==binding.file||fs.realpathSync(dir)!==dir)return;
  const sessions=path.join(dir,'sessions'),file=path.join(sessions,binding.file);
  if(fs.realpathSync(sessions)!==sessions||fs.realpathSync(file)!==file)return;
  const st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size>MAX_ARCHIVE||!st.size)return;
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try{
   const current=fs.fstatSync(fd);if(!current.isFile()||current.size!==st.size||current.ino!==st.ino||current.dev!==st.dev)return;
   const size=Math.min(st.size,TAIL_BYTES),buf=Buffer.alloc(size);
   if(fs.readSync(fd,buf,0,size,st.size-size)!==size)return;
   const text=buf.toString('utf8').trimEnd(),i=text.lastIndexOf('\n');
   if(i<0&&size<st.size)return;
   return terminalLengthStop(text.slice(i+1),scope,capability);
  }finally{fs.closeSync(fd);}
 }catch{return undefined;}
}
