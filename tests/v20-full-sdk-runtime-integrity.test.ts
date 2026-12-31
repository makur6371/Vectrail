import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {afterEach,describe,expect,it} from 'vitest';
import {validateFullPiRuntimeDirectory} from '../src/main/magic/fullPiSession';
const roots:string[]=[];
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
function fixture(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'full-pi-integrity-'));roots.push(root);
 const contents={'full-session-worker.mjs':'// fixture only','package-lock.json':'{}','THIRD_PARTY_NOTICES.txt':'fixture notices','node_modules/fixture/index.js':'// test dependency'};
 const meta={sdkVersion:'1.12.0',platform:String(process.platform),arch:process.arch,files:Object.entries(contents).map(([path,text])=>({path,sha256:hash(text)}))};
 for(const [name,text] of Object.entries(contents)){const p=path.join(root,name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,text);}
 function write(){fs.writeFileSync(path.join(root,'runtime.json'),JSON.stringify(meta));}write();return {root,meta,write};
}
afterEach(()=>{for(const r of roots.splice(0))fs.rmSync(r,{recursive:true,force:true});});
describe('strict full SDK runtime inventory, synthetic only',()=>{
 it('accepts exact runtime then rejects changed dependency or extra file',()=>{const {root}=fixture();expect(validateFullPiRuntimeDirectory(root)).toBe(path.join(root,'full-session-worker.mjs'));fs.writeFileSync(path.join(root,'node_modules/fixture/index.js'),'modified');expect(validateFullPiRuntimeDirectory(root)).toBeUndefined();fs.writeFileSync(path.join(root,'node_modules/fixture/index.js'),'// test dependency');fs.writeFileSync(path.join(root,'extra.js'),'!');expect(validateFullPiRuntimeDirectory(root)).toBeUndefined();});
 it('rejects missing license, traversal and duplicate records',()=>{const {root,meta,write}=fixture();meta.files.push({...meta.files[0]});write();expect(validateFullPiRuntimeDirectory(root)).toBeUndefined();meta.files.pop();meta.files.push({path:'../escape',sha256:hash('')});write();expect(validateFullPiRuntimeDirectory(root)).toBeUndefined();meta.files.pop();meta.files=meta.files.filter(x=>x.path!=='THIRD_PARTY_NOTICES.txt');fs.unlinkSync(path.join(root,'THIRD_PARTY_NOTICES.txt'));write();expect(validateFullPiRuntimeDirectory(root)).toBeUndefined();});
 it('rejects wrong target, missing file, and symlink',()=>{const {root,meta,write}=fixture();const platform=meta.platform;meta.platform='not-a-platform';write();expect(validateFullPiRuntimeDirectory(root)).toBeUndefined();meta.platform=platform;write();const dep=path.join(root,'node_modules/fixture/index.js');fs.unlinkSync(dep);expect(validateFullPiRuntimeDirectory(root)).toBeUndefined();if(process.platform!=='win32'){fs.symlinkSync(path.join(root,'full-session-worker.mjs'),dep);expect(validateFullPiRuntimeDirectory(root)).toBeUndefined();}});
});
