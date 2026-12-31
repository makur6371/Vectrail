import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {HomeNotificationLedger} from '../src/main/magic/supervisor/homeNotifications';
describe('independent durable host notices',()=>{
 it('stable delivery IDs, no duplicates, same-home read only, independent reload and invalid-state preservation',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-notices-'));
  try{
   const store=new HomeNotificationLedger(tmp,()=>1234);
   const first=store.append('home-A','request-A','received',1)!;expect(first.sequence).toBe(1);
   expect(store.append('home-A','request-A','received',2)).toBeUndefined();
   const running=store.append('home-A','task-A','running',2)!;
   expect(running.id).not.toBe(first.id);
   store.append('home-B','task-A','running',1);
   const resumed=new HomeNotificationLedger(tmp,()=>1240);
   expect(resumed.list('home-A').map(n=>n.kind)).toEqual(['received','running']);
   expect(resumed.list('home-B')).toHaveLength(1);expect(resumed.append('home-A','task-A','running',2)).toBeUndefined();
   expect(resumed.append('home-A','task-A','review',3)?.sequence).toBe(4);
   expect(()=>resumed.append('home-A','../x','review',3)).toThrow();
   const file=path.join(tmp,'home-notifications.json');fs.writeFileSync(file,'corrupt original');expect(()=>resumed.append('home-A','task-A','saved',4)).toThrow();expect(fs.readFileSync(file,'utf8')).toBe('corrupt original');
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
 });
 it('does not silently evict history at the hard cap',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-notices-cap-'));
  try{
   const rows=Array.from({length:4000},(_,i)=>{const homeId='home-A',scopeId='request-'+i,kind='received';return {id:createHash('sha256').update(JSON.stringify([homeId,scopeId,kind])).digest('hex'),homeId,scopeId,kind,sequence:i+1,createdAt:1234,afterMessages:i+1};});
   const file=path.join(tmp,'home-notifications.json'),original=JSON.stringify({version:1,rows});fs.writeFileSync(file,original);
   const store=new HomeNotificationLedger(tmp);
   expect(store.list('home-A')).toHaveLength(4000);expect(()=>store.append('home-A','request-new','received',4001)).toThrow(/limit/);expect(fs.readFileSync(file,'utf8')).toBe(original);
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
 });
});
