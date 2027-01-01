import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {describe,it,expect} from 'vitest';
import {ProjectStore} from '../src/main/state';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';
import {WorkbenchPermissionGate,type WorkbenchApprovalCard} from '../src/main/magic/supervisor/permissionGate';
import {resolveAgreementContext,isBareAgreement} from '../src/main/magic/supervisor/proposalResolution';
import {saveCloudAiConfig,setFullPiSdkEnabled} from '../src/main/settings';
import {bindNativeProvider} from '../src/main/providerProfiles';
import {providerModelOptionId} from '../src/shared/providerProfiles';
import {nativeAgentRuntime} from '../src/main/magic/nativeAgent';
import {setFullPiWorkerForTest} from '../src/main/magic/fullPiSession';
import type {ProjectWorkspaceRef} from '../src/shared/projectWorkspace';

describe('Contextual handoff: fresh local discovery, one explicit approval',()=>{
 it('bare agreement never derives an editing grant from assistant-only claims, vague or duplicate name',()=>{
  const id='12345678-1234-1234-1234-123456789abc',other='12345678-1234-1234-1234-123456789abd',row={id,title:'Vectrail-2027新年欢迎片',revision:'one'};
  expect(isBareAgreement('允许！')).toBe(true);
  expect(resolveAgreementContext([{role:'user',content:'项目 Vectrail-2027新年欢迎片'},{role:'assistant',content:'你想让我做什么'}],[row])).toBeUndefined();
  expect(resolveAgreementContext([{role:'user',content:'Hello'},{role:'assistant',content:'请交给 Vectrail-2027新年欢迎片'}],[row])).toBeUndefined();
  const prior=[{role:'user' as const,content:'请给 Vectrail-2027新年欢迎片 添加片头标题'},{role:'assistant' as const,content:'我会发起交接申请。'}];
  expect(resolveAgreementContext(prior,[row,{...row,id:other}])).toBeUndefined();
  expect(resolveAgreementContext(prior,[row])).toEqual({prompt:prior[0].content,project:row});
  expect(resolveAgreementContext([...prior,{role:'user',content:'允许'}],[row])).toBeUndefined();
  expect(resolveAgreementContext([prior[0],{role:'assistant',content:'项目导演已实际执行本轮操作，真实剪辑草稿已生成。'}],[row])).toBeUndefined();
  expect(resolveAgreementContext([{role:'user',content:prior[0].content+'\u0000hidden'}],[row])).toBeUndefined();
 });
 for(const full of [false,true])it((full?'full official SDK':'lightweight bundled Pi')+' actual native host loopback: contextual approval, correction, stale/ambiguous scope and no fabricated dispatch',async()=>{
  const runtime=nativeAgentRuntime()!;expect(runtime).toBeTruthy();
  if(full){
   expect(fs.existsSync('native-agent-full/node_modules/@earendil-works/pi-coding-agent/package.json')).toBe(true);
   setFullPiWorkerForTest({node:runtime.node,worker:path.resolve('native-agent-full/full-session-worker.mjs')});
  }
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vt-contextual-handoff-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'cache');
  const workspace=new ProjectWorkspaceService(path.join(tmp,'projects')),store=new ProjectStore(),manager=new AgentSessionManager(store);
  const first=workspace.createProject({name:'Vectrail-2027新年欢迎片'}),other=workspace.createProject({name:'另一个项目'});
  const beforeFirst=fs.readFileSync(first.canonicalProjectPath),beforeOther=fs.readFileSync(other.canonicalProjectPath);
  let locked=false,seq=0,homeCalls=0,directorCalls=0,now=1,expire=false,approve=true,scenario:'discuss'|'direct'|'wrong'|'list-recover'|'stale'|'duplicate'|'no-proposal'='discuss',steps=0;
  const cards:WorkbenchApprovalCard[]=[],toolReplies:unknown[]=[],wire:unknown[]=[];
  let problem:unknown;
  const host={
    isIdle:()=>!locked&&!store.isDirty&&!manager.hasWorkspaceLock(),
    prepareForSession:(target:ProjectWorkspaceRef)=>{if(!host.isIdle())throw Error('busy');if(store.filePath!==target.canonicalProjectPath)store.openFromFile(target.canonicalProjectPath);},
    acquire:(target:ProjectWorkspaceRef)=>{if(!host.isIdle()||store.filePath!==target.canonicalProjectPath)throw Error('wrong project');locked=true;return {assertCurrent:()=>{if(!locked||workspace.resolveProject(target.workspaceId).revision!==target.revision)throw Error('changed');},release:()=>{locked=false;}}}
  };
  const server=http.createServer(async(req,res)=>{
   try{
    let raw='';for await(const b of req)raw+=String(b);const data=JSON.parse(raw),names=(data.tools??[]).map((t:any)=>t.function.name),last=data.messages.at(-1);wire.push(data);
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    const chunk=(delta:unknown,finish:string|null)=>res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason:finish}]})+'\n\n');
    const tool=(name:string,args:object)=>{chunk({role:'assistant',tool_calls:[{index:0,id:'ctx_'+(++seq),type:'function',function:{name,arguments:JSON.stringify(args)}}]},null);chunk({},'tool_calls');res.end('data: [DONE]\n\n');};
    const answer=(text:string)=>{chunk({role:'assistant',content:text},null);chunk({},'stop');res.end('data: [DONE]\n\n');};
    if(names.includes('workspace_list')){
     homeCalls++;
     expect(names).not.toContain('add_title');expect(names).not.toContain('workspace_handoff');
     const step=steps++;
     if(last?.role==='tool'){
      try{toolReplies.push(JSON.parse(typeof last.content==='string'?last.content:last.content.map((x:any)=>x.text).join('')));}catch{/* text-only */}
     }
     const proposal=(id:string)=>tool('workspace_propose_action',{mode:'handoff',workspace_id:id,project_name:'',plan:'仅添加一个新年片头标题。'});
     if(scenario==='discuss'){if(step===0)return tool('workspace_list',{});return answer('我会发起一个新的具体交接申请，等待你确认。');}
     if(scenario==='no-proposal')return answer('我已经发起交接申请。');
     if(scenario==='list-recover'){
      if(step===0)return proposal(first.workspaceId);
      if(step===1)return tool('workspace_list',{});
      if(step===2)return proposal(first.workspaceId);
      return answer('准备提交申请。');
     }
     if(scenario==='stale'){
      if(step===0)return tool('workspace_list',{});
      if(step===1){const r=workspace.resolveProject(first.workspaceId);workspace.renameProject({workspaceId:r.workspaceId,name:'已变更项目名称',expectedRevision:r.revision});return proposal(first.workspaceId);}
      return answer('需要重新确认。');
     }
     if(step===0||scenario==='duplicate'&&step===1)return proposal(scenario==='wrong'?other.workspaceId:first.workspaceId);
     return answer('等待新的具体审批。');
    }
    directorCalls++;
    expect(names).not.toContain('workspace_propose_action');
    if(last?.role==='tool')return answer('已生成真实草稿。');
    return tool('add_title',{text:'2027 新年快乐',start:0,duration:1,track:'V1'});
   }catch(e){problem=e;if(!res.headersSent)res.writeHead(500);res.end();}
  });
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  try{
   saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',apiKey:'fake-local-test-only',model:'mock-model'});setFullPiSdkEnabled(full);
   const wb=new SupervisorWorkbench(workspace,manager,host,path.join(tmp,'home'));
   const gate=new WorkbenchPermissionGate({getHome:id=>wb.getHomeSession(id),assertBinding:b=>{bindNativeProvider(undefined,b);},resolveWorkspace:id=>workspace.resolveProject(id),isIdle:()=>host.isIdle()&&!wb.isBusy(),
    approve:async card=>{cards.push(card);if(expire)now+=120001;return approve;},run:i=>wb.run(i)},()=>now);
   let home=wb.createHomeSession('mock-model'),selection=providerModelOptionId(home.binding.providerId,home.binding.model);
   const submit=(prompt:string,mode:'auto'|'discuss'='auto')=>{steps=0;return gate.submit({sessionId:home.id,prompt,mode,modelSelection:selection});};
   const intent='请给 Vectrail-2027新年欢迎片 添加片头标题';
   scenario='discuss';expect((await submit(intent,'discuss')).state).toBe('complete');expect(cards).toHaveLength(0);
   scenario='direct';approve=false;const denied=await submit('允许');expect(denied.state,JSON.stringify(denied)).toBe('cancelled');expect(cards).toHaveLength(1);expect(cards[0]).toMatchObject({scope:'handoff',workspaceId:first.workspaceId,revision:first.revision});expect(cards[0].prompt).toContain(intent);expect(directorCalls).toBe(0);
   // A second naked agreement cannot revive the just declined request.
   const afterDenied=homeCalls;expect((await submit('允许')).summary).toContain('没有调用模型');expect(cards).toHaveLength(1);expect(homeCalls).toBe(afterDenied);
   scenario='discuss';expect((await submit(intent,'discuss')).ok).toBe(true);
   scenario='direct';approve=true;const result=await submit('允许');expect(result.state,JSON.stringify(result)).toBe('review');expect(cards).toHaveLength(2);expect(cards[1].prompt).toContain(intent);
   expect(wb.getDraftPreview(result.taskId!)?.clips[0].text?.string).toBe('2027 新年快乐');expect(store.project.clips).toHaveLength(0);expect(fs.readFileSync(first.canonicalProjectPath)).toEqual(beforeFirst);expect(fs.readFileSync(other.canonicalProjectPath)).toEqual(beforeOther);
   expect(JSON.stringify(wire).includes('Original user request')).toBe(true);expect(JSON.stringify(wire).includes(intent)).toBe(true);wb.review(result.taskId!,'discard');
   // Unknown context in the real screenshot: never call the model or native approval.
   home=wb.createHomeSession('mock-model');scenario='discuss';expect((await submit('项目 Vectrail-2027新年欢迎片','discuss')).ok).toBe(true);const before=homeCalls,directorBefore=directorCalls;expect((await submit('允许')).summary).toContain('没有调用模型');expect(homeCalls).toBe(before);expect(cards).toHaveLength(2);
   // Ambiguous named targets are not collapsed to whichever old id the model suggests.
   scenario='discuss';await submit('请给 Vectrail-2027新年欢迎片 和 另一个项目 添加片头','discuss');const afterAmbiguous=homeCalls;expect((await submit('允许')).summary).toContain('没有调用模型');expect(homeCalls).toBe(afterAmbiguous);
   scenario='discuss';await submit(intent,'auto');scenario='no-proposal';const noProposal=await submit('允许');expect(noProposal.summary).toContain('尚未形成可确认');expect(noProposal.summary).not.toContain('已经发起');expect(directorCalls).toBe(directorBefore);expect(cards).toHaveLength(2);
   scenario='wrong';const wrong=await submit(intent);expect(wrong.ok).toBe(false);expect(wrong.summary).toContain('不一致');expect(cards).toHaveLength(2);expect(directorCalls).toBe(directorBefore);
   // Missing fresh list without literal target: recover within the one normal
   // turn, using a typed no-action receipt rather than sticky worker failure.
   scenario='list-recover';approve=false;const corrected=await submit('交给导演加一个标题');expect(corrected.state,JSON.stringify(corrected)).toBe('cancelled');expect(toolReplies.some((r:any)=>r?.state==='needs-clarification'&&r.noActionPerformed)).toBe(true);expect(cards).toHaveLength(3);expect(directorCalls).toBe(directorBefore);
   // Repeated identical call in one turn produces just one native approval.
   scenario='duplicate';approve=true;expire=true;const expired=await submit(intent);expect(expired.state,JSON.stringify(expired)).toBe('cancelled');expect(cards).toHaveLength(4);expect(directorCalls).toBe(directorBefore);expire=false;
   scenario='stale';const stale=await submit(intent);expect(stale.ok).toBe(false);expect(stale.summary).toContain('版本');expect(cards).toHaveLength(4);expect(directorCalls).toBe(directorBefore);expect(problem).toBeUndefined();expect(fs.readFileSync(other.canonicalProjectPath)).toEqual(beforeOther);expect(wb.getTaskStatuses(result.homeSessionId,result.taskId!)[0]?.status).toBe('discarded');
  }finally{setFullPiWorkerForTest(undefined);store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(tmp,{recursive:true,force:true});}
 },90000);
});
