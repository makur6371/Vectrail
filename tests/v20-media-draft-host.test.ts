import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import http from 'node:http';
import {it,expect} from 'vitest';import {ProjectStore} from '../src/main/state';import {ProjectWorkspaceService} from '../src/main/projectWorkspace';import {AgentSessionManager} from '../src/main/magic/agentSessionManager';import {saveProvider,acquireNativeProvider} from '../src/main/providerProfiles';import {providerModelOptionId} from '../src/shared/providerProfiles';import {MediaCapabilitySettings} from '../src/main/media/capabilitySettings';import {createDraftMediaHost} from '../src/main/media/draftMediaHost';import {DurableMediaLedger} from '../src/main/media/ledger';
const png='iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGP8KqnLQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYAEuYBa4e863oAAAAASUVORK5CYII=';
it('actual native director uses configured loopback image capability, separate explicit fee approval, verified generated asset only enters reviewed draft and live commit',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-draft-media-')),beforeEnv=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
 const workspace=new ProjectWorkspaceService(path.join(root,'projects')),ref=workspace.createProject({name:'Generated Media Fixture'}),store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);
 let modelCalls=0,generations=0,approvals=0,capId='',verifiedDraftId='',approved=true;
 const server=http.createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c;const p=JSON.parse(raw);if(req.url==='/v1/images/generations'){generations++;expect(p.model).toBe('image-test');expect(p.prompt).toBe('Synthetic image source');res.setHeader('content-type','application/json');res.end(JSON.stringify({data:[{b64_json:png}]}));return;}
 if(req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
 modelCalls++;const messages=p.messages,joined=JSON.stringify(messages),last=messages.findLast((m:any)=>m.role==='tool');
 res.writeHead(200,{'Content-Type':'text/event-stream'});const packet=(delta:unknown,finish_reason:string|null=null)=>res.write('data: '+JSON.stringify({id:'qa',object:'chat.completion.chunk',created:1,model:p.model,choices:[{index:0,delta,finish_reason}]})+'\n\n');
 const tool=(name:string,args:object)=>{packet({role:'assistant',tool_calls:[{index:0,id:'t'+modelCalls,type:'function',function:{name,arguments:JSON.stringify(args)}}]});packet({},'tool_calls');res.end('data: [DONE]\n\n');};
 expect(p.tools.some((t:any)=>t.function.name==='media_generate')).toBe(true);expect(p.tools.some((t:any)=>t.function.name==='media_script')).toBe(false);
 if(!last||messages.at(-1).role!=='tool')return tool('media_generate',{capabilityId:capId,prompt:'Synthetic image source',size:'32x24'});
 const result=JSON.parse(last.content);
 if(result.jobId&&result.state==='verified'&&!result.draftOnly)return tool('media_import',{jobId:result.jobId});
 if(result.draftOnly){expect(result.status).toBe('referenced-in-draft-only; not live or saved');verifiedDraftId=result.draftAssetId;return tool('add_clip',{asset_id:verifiedDraftId,start:0,duration:1,track:'V1'});}
 expect(joined).toContain(verifiedDraftId);packet({role:'assistant',content:'Draft uses generated image; no saved edit yet.'});packet({},'stop');res.end('data: [DONE]\n\n');
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 try{
 const profile=saveProvider({name:'Synthetic local media',baseUrl:'http://127.0.0.1:'+(server.address() as any).port+'/v1',models:['director-test','image-test'],protocol:'openai-chat',authKind:'none-loopback',source:'manual',enabled:true});
 const settings=new MediaCapabilitySettings(()=>{const dir=path.join(root,'media-config');fs.mkdirSync(dir,{recursive:true});return dir;});expect(settings.list()).toHaveLength(0);
 capId=settings.save({modelSelection:providerModelOptionId(profile.id,'image-test'),operation:'image.generate',adapter:'openai-gpt-image-b64',sizes:['32x24'],priceLabel:'Unknown, synthetic local only'})[0].id;
 const ledger=new DurableMediaLedger(path.join(root,'jobs.json')),manager=new AgentSessionManager(store);
 manager.setMediaFactory((session,draft,signal,isCurrent)=>{
  const current=workspace.resolveProject(ref.workspaceId),scope={workspaceId:ref.workspaceId,sessionId:session.id,revision:current.revision};
  return createDraftMediaHost({capabilities:()=>settings.active(),acquire:acquireNativeProvider,assertScope:s=>{expect(s).toEqual(scope);if(signal.aborted||!isCurrent()||store.isDirty)throw Error('stale');},resolvePath:(s,r)=>{expect(s).toEqual(scope);return workspace.resolveProjectPath(s.workspaceId,r);},approve:async()=>{approvals++;return approved;},ffmpeg:'ffmpeg',ffprobe:'ffprobe'},ledger,scope,draft,store,signal);
 });
 const session=manager.createSession('cloud',providerModelOptionId(profile.id,'director-test'));
 const savedBytes=fs.readFileSync(ref.canonicalProjectPath),run=()=>manager.sendTurn({sessionId:session.id,provider:'cloud',prompt:'Generate a real image and use it in the draft.',selectedClipIds:[],reviewBeforeCommit:false,autoApprove:false});
 const first=await run();expect(first.draft.status,JSON.stringify(first.items)).toBe('previewing');expect(generations).toBe(1);expect(approvals).toBe(1);expect(store.project.assets).toHaveLength(0);expect(store.project.clips).toHaveLength(0);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(savedBytes);
 expect(ledger.load()[0].state).toBe('verified');expect(ledger.load()[0].receipt?.assetId).toBeUndefined();
 const preview=manager.getWorkbenchDraftPreview(session.id)!;expect(preview.assets.some(a=>a.id===verifiedDraftId)).toBe(true);expect(preview.clips.some(c=>c.assetID===verifiedDraftId)).toBe(true);
 expect(manager.discardDraft(session.id).ok).toBe(true);expect(store.project.assets).toHaveLength(0);expect(ledger.load()[0].state).toBe('verified');
 approved=false;const denied=await run();expect(denied.status).toBe('error');expect(generations).toBe(1);expect(approvals).toBe(2);expect(store.project.assets).toHaveLength(0);
 approved=true;const next=await run();expect(next.draft.status,JSON.stringify(next.items)).toBe('previewing');expect(generations).toBe(2);expect(manager.commitDraft(session.id).ok).toBe(true);expect(store.project.assets.some(a=>a.id===verifiedDraftId)).toBe(true);expect(store.project.clips.some(c=>c.assetID===verifiedDraftId)).toBe(true);expect(store.isDirty).toBe(true);expect(ledger.load().filter(j=>j.state==='imported')).toHaveLength(1);expect(ledger.load().find(j=>j.state==='imported')?.receipt?.assetId).toBe(verifiedDraftId);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(savedBytes);store.saveToFile();expect(JSON.parse(fs.readFileSync(ref.canonicalProjectPath,'utf8')).assets.some((a:any)=>a.id===verifiedDraftId)).toBe(true);
 }finally{store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));if(beforeEnv===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=beforeEnv;fs.rmSync(root,{recursive:true,force:true});}
},90000);
