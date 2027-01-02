import type {ExternalWorkbenchBinding,BoundWorkbenchRequest} from '../src/main/magic/externalWorkbenchRuntime';
import type {AdapterTurnResult} from '../src/main/magic/cliAdapters';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe,it,expect,vi} from 'vitest';
import {ProjectStore} from '../src/main/state';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {MCPServer} from '../src/main/mcp/server';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {AgentConnectorPlugin} from '../src/main/plugins/agent-connector/service';
import {cursorMatchesProject} from '../src/shared/editorToolPresence';
import type {AgentSessionEvent} from '../src/shared/agentTypes';
const fixtureSteps=[
 {tool:'add_solid',args:{color:'#112233',track:'V1',start:0,duration:1}},
 {tool:'add_title',args:{text:'PRIVATE_TITLE_SENTINEL',track:'V2',start:0,duration:2}},
 {tool:'move_clip',args:{clip_id:'$steps.0.id',start:2}},
 {tool:'get_project',args:{}}
];
async function setup(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-external-batch-presence-')),old=process.env.VECTRAIL_CACHE_DIR;
 process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
 const workspaces=new ProjectWorkspaceService(path.join(root,'projects')),ref=workspaces.createProject({name:'Synthetic external cursor'});
 const store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);
 const initial=structuredClone(store.project),saved=fs.readFileSync(ref.canonicalProjectPath);
 const mcp=new MCPServer(store),connector=new AgentConnectorPlugin();await connector.init();
 const manager=new AgentSessionManager(store,mcp,connector),events:AgentSessionEvent[]=[];manager.onEvent(e=>events.push(structuredClone(e)));
 const binding:ExternalWorkbenchBinding={runtimeId:'codex',executableIdentity:'fixture',version:'fixture',providerModel:'fixture-model',configGeneration:1,bindingId:'fixture-binding',candidateId:'fixture-candidate',recipientFingerprint:'fixture-recipient',resumeVerified:true,binaryPath:'/fixture/agent',resolvedLaunchTarget:{binaryPath:'/fixture/agent',argsPrefix:[]}};
 let fixtureRun:((req:BoundWorkbenchRequest)=>Promise<AdapterTurnResult>)|undefined;
 manager.setExternalRuntime({activeBinding:()=>binding,validateBinding:async()=>true,runBoundTurn:async(b,req)=>{expect(b).toEqual(binding);expect(req.scope.logicalSessionId).toEqual(req.externalScopeId);return fixtureRun!(req);},mcp});
 const session=manager.createSession('codex','fixture-model');
 const send=async(steps=fixtureSteps,stop=true)=>{
  let response:Record<string,unknown>|null=null;
  fixtureRun=async(req)=>{
    const token=fs.readFileSync(req.mcpDraftCapabilityFile!,'utf8');
    response=await mcp.handleRpc({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'run_mcp_batch',arguments:{steps,stop_on_error:stop}}},'fixture',token);
    if(req.signal.aborted)return {ok:false,cancelled:true,summary:'stopped'};
    req.callbacks.onExternalSessionId('fixture-external-thread');
    return {ok:true,summary:'Synthetically invoked local edit tools only.',externalSessionId:'fixture-external-thread'};
   };
  const turn=await manager.sendTurn({sessionId:session.id,provider:'codex',prompt:'Create a synthetic draft',selectedClipIds:[],reviewBeforeCommit:true,autoApprove:false});
  return {turn,response};
 };
 const cleanup=async()=>{mcp.stop();store.dispose();await connector.dispose();vi.restoreAllMocks();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});};
 return {root,ref,store,initial,saved,mcp,manager,events,session,send,cleanup};
}
describe('real external host batch cursor path, synthetic CLI only',()=>{
 it('observes three real children, exact draft targets, id correlation, intermediate previews and no duplicate aggregate cursor',async()=>{
  const f=await setup();
  try{
   // Duplicate every host observation, as if a late integration observer
   // delivered the same event twice. It must not duplicate editor animation.
   const original=f.mcp.setMagicDraft.bind(f.mcp);
   vi.spyOn(f.mcp,'setMagicDraft').mockImplementation((draft,onTool,batch)=>original(draft,onTool,batch?{
    isCurrent:batch.isCurrent,onStep(event,store){batch.onStep(event,store);batch.onStep(event,store);}
   }:undefined));
   const {turn,response}=await f.send();
   expect((response as any).result.isError).toBe(false);
   expect(turn.draft.status,JSON.stringify(turn.items)).toBe('previewing');
   const cursors=f.events.filter(e=>e.type==='cursor_presence'&&e.cursor).map(e=>e.cursor!);
   expect(cursors.map(c=>[c.toolName,c.phase])).toEqual([['add_solid','done'],['add_title','done'],['move_clip','running'],['move_clip','done']]);
   expect(cursors.every(c=>c.scope==='draft'&&c.workspaceId===f.ref.workspaceId&&c.sessionId===f.session.id&&c.operationId&&c.toolCallId)).toBe(true);
   expect(cursors[0].clipID).toBe(cursors[2].clipID);expect(cursors[2].clipID).toBe(cursors[3].clipID);
   expect(cursors[0].time).toBe(0);expect(cursors[3].time).toBe(2);
   expect(cursors[2].toolCallId).toBe(cursors[3].toolCallId);expect(new Set(cursors.map(c=>c.toolCallId)).size).toBe(3);
   const snapshots=f.events.filter(e=>e.type==='draft_preview'&&e.draftProject).map(e=>e.draftProject!);
   expect(snapshots.some(p=>p.clips.length===1&&cursorMatchesProject(cursors[0],p))).toBe(true);
   expect(snapshots.some(p=>p.clips.length===2&&cursorMatchesProject(cursors[1],p))).toBe(true);
   expect(snapshots.some(p=>cursorMatchesProject(cursors[3],p))).toBe(true);
   expect(JSON.stringify(cursors)).not.toContain('PRIVATE_TITLE_SENTINEL');
   expect(turn.items.filter(i=>i.kind==='tool'&&i.toolName==='run_mcp_batch')).toHaveLength(1);
   expect(f.events.filter(e=>e.type==='cursor_presence').at(-1)?.cursor).toBeUndefined();
   expect(f.store.project).toEqual(f.initial);expect(fs.readFileSync(f.ref.canonicalProjectPath)).toEqual(f.saved);
   console.log('EXTERNAL_BATCH_CURSOR_PROOF',JSON.stringify({realChildren:3,cursorEvents:cursors.length,uniqueChildIds:new Set(cursors.map(c=>c.toolCallId)).size,exactDraftTargets:true,aggregateReceipt:1,liveBytesUnchanged:true,externalModelCalls:0}));
  }finally{await f.cleanup();}
 },15000);
 it('scope revocation during a batch stops later child mutations/facts even with stop_on_error false',async()=>{
  const f=await setup();
  try{
   const observed:string[]=[];
   const original=f.mcp.setMagicDraft.bind(f.mcp);
   vi.spyOn(f.mcp,'setMagicDraft').mockImplementation((draft,onTool,batch)=>original(draft,onTool,batch?{
    isCurrent:batch.isCurrent,onStep(event,store){observed.push(event.toolName+':'+event.phase);batch.onStep(event,store);}
   }:undefined));
   f.manager.onEvent(e=>{if(e.cursor?.toolName==='add_solid'&&e.cursor.phase==='done')f.manager.cancelActiveRun(f.session.id);});
   const {turn,response}=await f.send(fixtureSteps,false);
   expect(turn.items.some(i=>i.kind==='cancelled')).toBe(true);
   expect((response as any).error.code).toBe(-32001);
   expect(observed).toEqual(['add_solid:running','add_solid:done']);
   expect(f.events.filter(e=>e.cursor).map(e=>e.cursor!.toolName)).toEqual(['add_solid']);
   expect(f.store.project).toEqual(f.initial);expect(fs.readFileSync(f.ref.canonicalProjectPath)).toEqual(f.saved);
  }finally{await f.cleanup();}
 },15000);
 it('invalid target does not fabricate coordinates or success; a later actual child still emits with stop_on_error false',async()=>{
  const f=await setup();
  try{
   const {turn,response}=await f.send([fixtureSteps[0],{tool:'move_clip',args:{clip_id:'missing-clip-id',start:3}},fixtureSteps[1]],false);
   expect((response as any).result.isError).toBe(true);
   const cursors=f.events.filter(e=>e.cursor).map(e=>e.cursor!);
   expect(cursors.map(c=>c.toolName)).toEqual(['add_solid','add_title']);
   expect(cursors.some(c=>c.clipID==='missing-clip-id')).toBe(false);
   expect(turn.items.some(i=>i.kind==='tool'&&i.toolName==='run_mcp_batch'&&i.status==='error')).toBe(true);
   expect(f.store.project).toEqual(f.initial);expect(fs.readFileSync(f.ref.canonicalProjectPath)).toEqual(f.saved);
  }finally{await f.cleanup();}
 },15000);
});
