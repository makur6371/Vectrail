import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {expect,it} from 'vitest';
import {ProjectStore} from '../src/main/state';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {saveCloudAiConfig} from '../src/main/settings';
import {nativeAgentRuntime} from '../src/main/magic/nativeAgent';
import {setFullPiWorkerForTest} from '../src/main/magic/fullPiSession';
import {cursorMatchesProject,observedEditorCursor} from '../src/shared/editorToolPresence';
import type {AgentSessionEvent} from '../src/shared/agentTypes';
it.each([false,true])('host tool cursor from real Pi (full=%s), verified draft, exact visible IDs, no live mutation',async(full)=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-presence-')),old=process.env.VECTRAIL_CACHE_DIR;
 process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
 const workspaces=new ProjectWorkspaceService(path.join(root,'projects')),ref=workspaces.createProject({name:'Synthetic tool cursor'});
 const store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);
 const initial=structuredClone(store.project),saved=fs.readFileSync(ref.canonicalProjectPath);
 const runtime=nativeAgentRuntime();expect(runtime).toBeTruthy();
 if(full)setFullPiWorkerForTest({node:runtime!.node,worker:path.resolve('native-agent-full/full-session-worker.mjs')});
 let request=0,clipId='',fixtureFailure:unknown;
 const events:AgentSessionEvent[]=[];
 const server=http.createServer(async(req,res)=>{try{
  let raw='';for await(const c of req)raw+=String(c);const b=JSON.parse(raw);
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const emit=(delta:any,finish:string|null=null)=>res.write('data: '+JSON.stringify({id:'qa',object:'chat.completion.chunk',created:1,model:b.model,choices:[{index:0,delta,finish_reason:finish}]})+'\n\n');
  const tool=(name:string,args:object)=>{emit({role:'assistant',tool_calls:[{index:0,id:'call-'+request,type:'function',function:{name,arguments:JSON.stringify(args)}}]});emit({},'tool_calls');};
  request++;
  if(request===1)tool('get_project',{});
  else if(request===2)tool('add_track',{kind:'video'});
  else if(request===3)tool('add_title',{text:'PRIVATE_TITLE_SENTINEL',track:'V2',start:0,duration:2});
  else if(request===4){const prior=[...events].reverse().find(e=>e.cursor?.toolName==='add_title'&&e.cursor.phase==='done');clipId=prior?.cursor?.clipID??'';expect(clipId).not.toBe('');tool('set_transform',{clip_id:clipId,scale:.7,x:.4,y:.4});}
  else {emit({role:'assistant',content:'Synthetic draft.'});emit({},'stop');}
  res.end('data: [DONE]\n\n');
 }catch(e){fixtureFailure=e;res.end();}});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 try{
  saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as any).port+'/v1',apiKey:'fake-local-presence',model:'mock-model'});
  const manager=new AgentSessionManager(store);manager.onEvent(e=>events.push(e));const s=manager.createSession('cloud','mock-model');
  const run=await manager.sendTurn({sessionId:s.id,provider:'cloud',prompt:'Create a title draft',selectedClipIds:[],reviewBeforeCommit:true,autoApprove:false},false,undefined,true);
  if(fixtureFailure)throw fixtureFailure;
  expect(run.draft.status,JSON.stringify(run.items)).toBe('previewing');
  const cursors=events.filter(e=>e.type==='cursor_presence'&&e.cursor).map(e=>e.cursor!);
  expect(cursors.some(c=>c.toolName==='get_project')).toBe(false);
  expect(cursors.some(c=>c.toolName==='add_track'&&c.targetKind==='track'&&c.phase==='done')).toBe(true);
  expect(cursors.some(c=>c.toolName==='add_title'&&c.clipID===clipId&&c.phase==='done')).toBe(true);
  expect(cursors.some(c=>c.toolName==='set_transform'&&c.phase==='running'&&c.clipID===clipId)).toBe(true);
  expect(cursors.every(c=>c.scope==='draft'&&c.workspaceId===ref.workspaceId&&c.sessionId===s.id&&c.operationId)).toBe(true);
  expect(JSON.stringify(cursors)).not.toContain('PRIVATE_TITLE_SENTINEL');
  const draft=manager.getWorkbenchDraftPreview(s.id)!;
  const title=cursors.find(c=>c.clipID===clipId)!;
  expect(cursorMatchesProject(title,draft)).toBe(true);expect(cursorMatchesProject(title,initial)).toBe(false);
  expect(observedEditorCursor(draft,'get_project',title,'done',{sessionId:s.id,operationId:'fixture'})).toBeUndefined();
  expect(events.filter(e=>e.type==='cursor_presence').at(-1)?.cursor).toBeUndefined();
  expect(store.project).toEqual(initial);expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);
 }finally{setFullPiWorkerForTest(undefined);store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
},90000);
