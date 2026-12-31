import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {describe,it,expect} from 'vitest';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {ProjectStore} from '../src/main/state';
import {saveCloudAiConfig} from '../src/main/settings';
import {bindNativeProvider} from '../src/main/providerProfiles';
import type {AgentSession} from '../src/shared/agentTypes';
function fixture(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-durable-session-')),old=process.env.VECTRAIL_CACHE_DIR;
 process.env.VECTRAIL_CACHE_DIR=root;
 const dir=path.join(root,'AgentSessions'),legacy=path.join(dir,'sessions.json');
 fs.mkdirSync(dir,{recursive:true});
 const store=new ProjectStore();
 const mk=(i:number):AgentSession=>({id:'old-'+i,title:'Legacy '+i,provider:'pi',projectKey:i%2===0?store.sessionProjectKey:'another-project',status:'idle',createdAt:i+1,updatedAt:i+2,items:[{id:'u'+i,kind:'user',timestamp:i,text:'Original history '+i}],draft:{status:'none',summary:'',changedClips:0,changedAssets:0}});
 function close(){store.dispose();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
 return {root,dir,legacy,store,mk,close};
}
describe('Durable ordinary project conversation pages',()=>{
 it('migrates all 48 legacy sessions, preserves exact rollback file, pages without disk eviction and survives restart',()=>{
  const f=fixture();try{
   const old=Array.from({length:48},(_,i)=>f.mk(i)),raw=JSON.stringify(old,null,2);fs.writeFileSync(f.legacy,raw);
   const m=new AgentSessionManager(f.store);expect(m.listSessions(false)).toHaveLength(48);expect(m.listSessions(true)).toHaveLength(24);
   const pages=[...m.listSessions(false,0,20),...m.listSessions(false,20,20),...m.listSessions(false,40,20)];expect(new Set(pages.map(x=>x.id)).size).toBe(48);
   expect((m as any).sessions.size).toBeLessThanOrEqual(40);expect(m.getSession('old-0')?.items[0]).toMatchObject({text:'Original history 0'});
   const created=m.createSession('pi');expect(m.listSessions(false)).toHaveLength(49);expect(fs.readFileSync(f.legacy,'utf8')).toBe(raw);
   const next=new AgentSessionManager(f.store);expect(next.getSession(created.id)?.id).toBe(created.id);expect(next.listSessions(false)).toHaveLength(49);
   expect(next.deleteSession('old-1')).toBe(true);const again=new AgentSessionManager(f.store);expect(again.getSession('old-1')).toBeUndefined();expect(again.listSessions(false)).toHaveLength(48);
   expect(fs.readFileSync(f.legacy,'utf8')).toBe(raw);expect(fs.readdirSync(path.join(f.dir,'durable-v1','pages')).filter(x=>x.endsWith('.json'))).toHaveLength(48);
  }finally{f.close();}
 });
 it('corrupt legacy or corrupt durable record fails closed, never silently creates empty replacement',()=>{
  const f=fixture();try{
   fs.writeFileSync(f.legacy,'{broken history');const m=new AgentSessionManager(f.store);
   expect(()=>m.listSessions(false)).toThrow(/history cannot be opened/);expect(()=>m.createSession('pi')).toThrow();expect(fs.readFileSync(f.legacy,'utf8')).toBe('{broken history');
   fs.writeFileSync(f.legacy,JSON.stringify([f.mk(0)]));const repaired=new AgentSessionManager(f.store);expect(repaired.listSessions(false)).toHaveLength(1);
   const pages=path.join(f.dir,'durable-v1','pages'),file=path.join(pages,fs.readdirSync(pages)[0]);fs.writeFileSync(file,'{broken page');
   const again=new AgentSessionManager(f.store);expect(()=>again.createSession('pi')).toThrow(/history cannot be opened/);expect(fs.readFileSync(file,'utf8')).toBe('{broken page');
   expect(JSON.parse(fs.readFileSync(f.legacy,'utf8'))).toHaveLength(1);
  }finally{f.close();}
 });
 it('permission failure and missing indexed page are not treated as an empty history',()=>{
  const f=fixture();try{
   fs.writeFileSync(f.legacy,JSON.stringify([f.mk(0)]));const m=new AgentSessionManager(f.store);expect(m.listSessions(false)).toHaveLength(1);
   const pages=path.join(f.dir,'durable-v1','pages'),file=path.join(pages,fs.readdirSync(pages)[0]),before=fs.readFileSync(file,'utf8');
   // Unix non-root regression uses an actual write-denied directory; Windows
   // chmod does not express directory ACLs, so the missing-page guard runs there.
   if(process.platform!=='win32'&&process.getuid?.()!==0){
    fs.chmodSync(pages,0o500);try{expect(()=>m.createSession('pi')).toThrow(/could not be saved safely/);}finally{fs.chmodSync(pages,0o700);}
   }
   expect(fs.readFileSync(file,'utf8')).toBe(before);expect(new AgentSessionManager(f.store).listSessions(false)).toHaveLength(1);
   const index=path.join(f.dir,'durable-v1','index.json'),indexBefore=fs.readFileSync(index,'utf8');fs.unlinkSync(file);
   const failed=new AgentSessionManager(f.store);expect(()=>failed.listSessions(false)).toThrow(/cannot be opened safely/);expect(fs.readFileSync(index,'utf8')).toBe(indexBefore);
  }finally{f.close();}
 });
 it('interrupted running/approval and uncommitted preview retain history and never replay draft',async()=>{
  const f=fixture();try{
   const old=f.mk(0);old.status='waiting_approval';old.activeRunId='previous-run';
   old.draft={status:'previewing',summary:'Actual earlier preview',changedClips:1,changedAssets:0,runId:'preview1'};
   old.items.push({id:'tool',timestamp:1,kind:'tool',toolName:'old',status:'running'},{id:'approval',timestamp:2,kind:'approval',approval:{requestId:'r',kind:'permission',title:'old permission',status:'pending'}},{id:'draft',timestamp:3,kind:'draft',draft:old.draft});
   fs.writeFileSync(f.legacy,JSON.stringify([old]));const m=new AgentSessionManager(f.store),s=m.getSession(old.id)!;
   expect(s.status).toBe('idle');expect(s.activeRunId).toBeUndefined();expect(s.items).toContainEqual(expect.objectContaining({kind:'cancelled'}));
   expect(s.items.find(x=>x.kind==='approval')).toMatchObject({approval:{status:'declined'}});expect(s.items.find(x=>x.kind==='tool')).toMatchObject({status:'unknown'});
   expect(s.draft).toMatchObject({status:'discarded',summary:'Actual earlier preview'});expect(m.hasWorkspaceLock()).toBe(false);expect(m.commitDraft(s.id).ok).toBe(false);
   expect(f.store.project.clips).toHaveLength(0);await expect(m.sendTurn({sessionId:'missing-old',provider:'cloud',prompt:'no silent new conversation',selectedClipIds:[]})).rejects.toThrow(/missing/);
  }finally{f.close();}
 });
 it('actual existing native Pi session after migration resumes oldest context on explicit request; cancellation preserves history',async()=>{
  const f=fixture();let requests=0,seen=false,hold=false;const server=http.createServer(async(req,res)=>{let raw='';for await(const b of req)raw+=String(b);requests++;const body=JSON.parse(raw);seen||=body.messages.some((m:any)=>m.role==='user'&&JSON.stringify(m.content).includes('Original history 0'));
   res.writeHead(200,{'Content-Type':'text/event-stream'});if(hold)return;
   for(const [delta,finish] of [[{role:'assistant',content:'Continued mock'},null],[{},'stop']] as const)res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason:finish}]})+'\n\n');res.end('data: [DONE]\n\n');
  });await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  try{
   saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',apiKey:'fake-local-test-only',model:'mock-model'});
   const old=Array.from({length:48},(_,i)=>f.mk(i));old[0]={...old[0],provider:'cloud',model:'mock-model',nativeBinding:bindNativeProvider('mock-model')};
   fs.writeFileSync(f.legacy,JSON.stringify(old));let m=new AgentSessionManager(f.store);
   expect(m.listSessions(false)).toHaveLength(48);expect(requests).toBe(0);
   const result=await m.sendTurn({sessionId:'old-0',provider:'cloud',prompt:'Continue explicit task',selectedClipIds:[]});
   expect(result.id).toBe('old-0');expect(seen).toBe(true);expect(requests).toBe(1);expect(result.items.some(x=>x.kind==='assistant'&&x.text.includes('Continued mock'))).toBe(true);
   m=new AgentSessionManager(f.store);expect(m.getSession('old-0')?.items.some(x=>x.kind==='assistant'&&x.text.includes('Continued mock'))).toBe(true);expect(requests).toBe(1);
   hold=true;const pending=m.sendTurn({sessionId:'old-0',provider:'cloud',prompt:'Stop next request',selectedClipIds:[]});
   for(let i=0;i<100&&requests<2;i++)await new Promise(r=>setTimeout(r,25));expect(requests).toBe(2);expect(m.cancelActiveRun('old-0')).toBe(true);await pending;
   const restarted=new AgentSessionManager(f.store);expect(restarted.listSessions(false)).toHaveLength(48);expect(restarted.getSession('old-0')?.items.some(x=>x.kind==='cancelled')).toBe(true);expect(requests).toBe(2);
  }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));f.close();}
 },30000);
});
