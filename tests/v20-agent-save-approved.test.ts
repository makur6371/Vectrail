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
import type {AgentSessionEvent} from '../src/shared/agentTypes';
const fixtureSteps=[
 {tool:'add_solid',args:{color:'#112233',track:'V1',start:0,duration:1}},
 {tool:'add_title',args:{text:'PRIVATE_TITLE_SENTINEL',track:'V2',start:0,duration:2}},
 {tool:'move_clip',args:{clip_id:'$steps.0.id',start:2}},
 {tool:'get_project',args:{}}
];
async function setup(unknownRecipient=false){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-external-batch-presence-')),old=process.env.VECTRAIL_CACHE_DIR;
 process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
 const workspaces=new ProjectWorkspaceService(path.join(root,'projects')),ref=workspaces.createProject({name:'Synthetic external cursor'});
 const store=new ProjectStore();store.openFromFile(ref.canonicalProjectPath);
 const initial=structuredClone(store.project),saved=fs.readFileSync(ref.canonicalProjectPath);
 const mcp=new MCPServer(store),connector=new AgentConnectorPlugin();await connector.init();
 const manager=new AgentSessionManager(store,mcp,connector),events:AgentSessionEvent[]=[];manager.onEvent(e=>events.push(structuredClone(e)));
 const binding:ExternalWorkbenchBinding={runtimeId:'codex',executableIdentity:'fixture',version:'fixture',providerModel:'fixture-model',configGeneration:1,bindingId:'fixture-binding',candidateId:'fixture-candidate',recipientFingerprint:'fixture-recipient',resumeVerified:!unknownRecipient,binaryPath:'/fixture/agent',resolvedLaunchTarget:{binaryPath:'/fixture/agent',argsPrefix:[]}};
 let continuationApprovals=0,continuationAllowed=true,actualCalls=0;const sentPrompts:string[]=[];
 let fixtureRun:((req:BoundWorkbenchRequest)=>Promise<AdapterTurnResult>)|undefined;
 manager.setExternalRuntime({activeBinding:()=>binding,validateBinding:async()=>true,approveContinuation:async scope=>{expect(scope.logicalSessionId).toBe(session.id);expect(scope.role).toBe('director');continuationApprovals++;return continuationAllowed;},runBoundTurn:async(b,req)=>{actualCalls++;sentPrompts.push(req.prompt);if(req.externalSessionId&&unknownRecipient)expect(req.resumeApproved).toBe(true);expect(b).toEqual(binding);expect(req.scope.logicalSessionId).toEqual(req.externalScopeId);return fixtureRun!(req);},mcp});
 const session=manager.createSession('codex','fixture-model');
 const send=async(steps=fixtureSteps,stop=true,fail=false,prompt='Create a synthetic draft')=>{
  let response:Record<string,unknown>|null=null;
  fixtureRun=async(req)=>{
    const token=fs.readFileSync(req.mcpDraftCapabilityFile!,'utf8');
    response=await mcp.handleRpc({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'run_mcp_batch',arguments:{steps,stop_on_error:stop}}},'fixture',token);
    if(fail)return {ok:false,summary:'fixture failure'};
    if(req.signal.aborted)return {ok:false,cancelled:true,summary:'stopped'};
    req.callbacks.onExternalSessionId('fixture-external-thread');
    return {ok:true,summary:'Synthetically invoked local edit tools only.',externalSessionId:'fixture-external-thread'};
   };
  const turn=await manager.sendTurn({sessionId:session.id,provider:'codex',prompt,selectedClipIds:[],reviewBeforeCommit:true,autoApprove:false});
  return {turn,response};
 };
 const cleanup=async()=>{mcp.stop();store.dispose();await connector.dispose();vi.restoreAllMocks();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});};
 return {root,ref,store,initial,saved,mcp,manager,events,session,send,cleanup,counts:()=>({continuationApprovals,actualCalls}),denyContinuation:()=>{continuationAllowed=false;},sentPrompts};
}

describe('explicit apply and save existing project',()=>{
 it('applies a full reviewed draft and writes exact existing file, verifies receipt, retains Undo, rejects replay',async()=>{
  const f=await setup();try{
    const {turn}=await f.send();expect(turn.draft.status).toBe('previewing');expect(f.saved).toEqual(fs.readFileSync(f.ref.canonicalProjectPath));
    let persisted=0;f.store.onProjectPersisted(()=>persisted++);
    expect(f.manager.commitAndSaveDraft(f.session.id)).toMatchObject({ok:true,saved:true});
    expect(f.store.isDirty).toBe(false);expect(persisted).toBe(1);
    expect(JSON.parse(fs.readFileSync(f.ref.canonicalProjectPath,'utf8')).clips).toHaveLength(2);
    expect(f.manager.commitAndSaveDraft(f.session.id)).toMatchObject({ok:false,saved:false});
    expect(persisted).toBe(1);expect(f.store.project.clips).toHaveLength(2);
    f.store.undo();expect(f.store.project.clips).toHaveLength(0);expect(f.store.isDirty).toBe(true);
    console.log('AGENT_APPLY_SAVE_PROOF',JSON.stringify({persisted,verifiedDisk:true,undo:true,replayDenied:true,realModelCalls:0}));
  }finally{await f.cleanup();}
 },15000);
 it('external file changed after review remains untouched and the uncommitted draft retained',async()=>{
  const f=await setup();try{
    const {turn}=await f.send();expect(turn.draft.status).toBe('previewing');
    const changed=Buffer.concat([f.saved,Buffer.from('\n')]);fs.writeFileSync(f.ref.canonicalProjectPath,changed);
    expect(f.manager.commitAndSaveDraft(f.session.id)).toMatchObject({ok:false,saved:false});
    expect(fs.readFileSync(f.ref.canonicalProjectPath)).toEqual(changed);
    expect(f.store.project.clips).toHaveLength(0);expect(f.manager.getSession(f.session.id)?.draft.status).toBe('previewing');
  }finally{await f.cleanup();}
 },15000);
 it('external file changed before the run also not overwritten',async()=>{
  const f=await setup();try{
    const changed=Buffer.concat([f.saved,Buffer.from('\n')]);fs.writeFileSync(f.ref.canonicalProjectPath,changed);
    const {turn}=await f.send();expect(turn.draft.status).toBe('previewing');
    expect(f.manager.commitAndSaveDraft(f.session.id)).toMatchObject({ok:false,saved:false});
    expect(fs.readFileSync(f.ref.canonicalProjectPath)).toEqual(changed);
    expect(f.store.project.clips).toHaveLength(0);
  }finally{await f.cleanup();}
 },15000);
 it('failed atomic save reports applied but not saved and preserves original bytes',async()=>{
  const f=await setup();try{
    const {turn}=await f.send();expect(turn.draft.status).toBe('previewing');
    vi.spyOn(f.store,'saveToFile').mockImplementation(()=>{throw Error('synthetic save failure');});
    expect(f.manager.commitAndSaveDraft(f.session.id)).toMatchObject({ok:true,saved:false});
    expect(fs.readFileSync(f.ref.canonicalProjectPath)).toEqual(f.saved);expect(f.store.isDirty).toBe(true);expect(f.store.project.clips).toHaveLength(2);
  }finally{await f.cleanup();}
 },15000);
});

it('actual Director scope uses the same native session only after one explicit approval; failed turn blocks replay',async()=>{
 const f=await setup(true);try{
  expect((await f.send(fixtureSteps,true,false,'FIRST_TURN_HISTORY_SENTINEL_ONLY')).turn.draft.status).toBe('previewing');
  expect(f.manager.commitAndSaveDraft(f.session.id)).toMatchObject({ok:true,saved:true});
  const before=fs.readFileSync(f.ref.canonicalProjectPath);
  expect((await f.send([{tool:'get_project',args:{}}])).turn.status).toBe('idle');
  expect((await f.send([{tool:'get_project',args:{}}])).turn.status).toBe('idle');
  expect(f.counts()).toEqual({continuationApprovals:1,actualCalls:3});expect(f.sentPrompts.slice(1).join('\n')).not.toContain('FIRST_TURN_HISTORY_SENTINEL_ONLY');
  expect((await f.send([{tool:'get_project',args:{}}],true,true)).turn.status).toBe('error');
  await expect(f.send([{tool:'get_project',args:{}}])).rejects.toThrow('did not finish safely');
  expect(f.counts()).toEqual({continuationApprovals:1,actualCalls:4});
  expect(fs.readFileSync(f.ref.canonicalProjectPath)).toEqual(before);
 }finally{await f.cleanup();}
},15000);

it('rejects declined original-session approval without running the CLI, while verified recipient needs no additional dialog',async()=>{
 for(const unknown of [true,false]){const f=await setup(unknown);try{
  expect((await f.send()).turn.draft.status).toBe('previewing');
  expect(f.manager.commitAndSaveDraft(f.session.id)).toMatchObject({ok:true,saved:true});
  f.denyContinuation();const before=fs.readFileSync(f.ref.canonicalProjectPath);
  const second=await f.send([{tool:'get_project',args:{}}]);
  expect(second.turn.status).toBe(unknown?'error':'idle');
  expect(f.counts()).toEqual({continuationApprovals:unknown?1:0,actualCalls:unknown?1:2});
  expect(fs.readFileSync(f.ref.canonicalProjectPath)).toEqual(before);
 }finally{await f.cleanup();}}
},15000);
