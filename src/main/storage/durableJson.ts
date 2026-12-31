import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';

/** Preserve existing unreadable records. No fallback to another directory, no
 * raw user content in errors and no auto-recovery by overwriting bad data. */
export function readDurableJson<T>(file:string,missing:T,validate:(value:unknown)=>value is T,label:string):T {
  try {
    let text:string;
    try{const meta=fs.lstatSync(file);if(!meta.isFile()||meta.isSymbolicLink())throw Error('Unsafe record');text=fs.readFileSync(file,'utf8');}
    catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return missing;throw e;}
    const value:unknown=JSON.parse(text);
    if(!validate(value))throw Error('Invalid record');
    return value;
  }catch{throw Error('Vectrail '+label+' data is unreadable. Check permissions or restore a known-good backup; the original was not overwritten.');}
}
export function writeDurableJson(file:string,value:unknown):void {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const tmp=file+'.tmp-'+process.pid+'-'+randomBytes(8).toString('hex');
  let fd:number|undefined;
  try{const existing=fs.lstatSync(file);if(!existing.isFile()||existing.isSymbolicLink())throw Error('Unsafe existing record');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  try{fd=fs.openSync(tmp,'wx',0o600);fs.writeFileSync(fd,JSON.stringify(value,null,2),'utf8');fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.renameSync(tmp,file);}
  finally{if(fd!==undefined)fs.closeSync(fd);try{fs.unlinkSync(tmp);}catch{/* temp only, original is untouched */}}
}
export function isRecord(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
