import {describe,it,expect} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {OpencodeCliAdapter} from '../src/main/magic/opencodeAdapter';
import {OPEN_CODE_VERSION,buildOpenCodeV2Config,parseAuth,parseModels,parseOpenCodeV2Export,verifyOpenCodeV2Reply,executablePath,safePrivateOpenCodeConfig,openCodeV2ProfileEnvironment} from '../src/main/magic/opencodeV2';
import {MCPServer} from '../src/main/mcp/server';
import {ProjectStore} from '../src/main/state';

describe('OpenCode V2 protocol safety',()=>{
 it('requires exact native executable, safe explicit model, and isolated profile credentials',()=>{
   expect(executablePath('opencode')).toBeUndefined();
   expect(executablePath('/path/opencode.cmd')).toBeUndefined();
   expect(()=>buildOpenCodeV2Config('invalid','--unsafe')).toThrow();
   const config=buildOpenCodeV2Config('fixture/model',undefined,{command:['/trusted/node','/trusted/bridge'],environment:{VECTRAIL_MCP_DRAFT_CAPABILITY_FILE:'/private/file'}});
   expect(config.mcp).toEqual({servers:{vectrail:{type:'local',command:['/trusted/node','/trusted/bridge'],environment:{VECTRAIL_MCP_DRAFT_CAPABILITY_FILE:'/private/file'},codemode:false}}});
   expect(config.permissions).toContainEqual({action:'*',resource:'*',effect:'deny'});
   expect(config.policies).toContainEqual({action:'plugin.use',resource:'*',effect:'deny'});
   expect(config.policies).toContainEqual({action:'provider.use',resource:'fixture',effect:'allow'});
   expect(parseAuth(JSON.stringify([{id:'fixture',connections:[{type:'env',name:'FAKE_KEY'}]}]))).toEqual(new Set(['fixture']));
   expect(parseAuth('not JSON')).toBeUndefined();
   expect(safePrivateOpenCodeConfig({plugins:['unverified']})).toBe(false);
   expect(safePrivateOpenCodeConfig({providers:{x:{package:'file:///untrusted.js'}}})).toBe(false);
   expect(safePrivateOpenCodeConfig({providers:{x:{package:'@opencode/ai/providers/openai-compatible'}}})).toBe(true);
   expect(parseModels('fixture/model\nnot a model\nfixture/model')).toEqual(['fixture/model']);
 });
 it('does not display historical, mismatched, stale, incomplete, or internally owned text',()=>{
   const m={providerID:'fixture',id:'model',variant:'default'};
   const base={info:{id:'ses_fixture',location:{directory:'/tmp/fixture'},model:m,outcome:'succeeded'},messages:[
     {id:'msg_old',type:'user',text:'old'},
     {id:'msg_history',type:'assistant',agent:'build',model:m,content:[{type:'text',text:'old private summary'}]},
     {id:'msg_new',type:'user',text:'new'},
     {id:'msg_reply',type:'assistant',agent:'build',model:m,content:[{type:'text',text:'new reply'}]},
   ]};
   const r=parseOpenCodeV2Export(JSON.stringify(base));
   const parts=new Map([['msg_reply',['new reply']]]);
   expect(verifyOpenCodeV2Reply(r,'ses_fixture','/tmp/fixture','fixture/model',undefined,'msg_old','new',parts)).toBe('new reply');
   for(const p of [new Map([['msg_history',['old private summary']]]),new Map([['msg_reply',['wrong text']]])])expect(verifyOpenCodeV2Reply(r,'ses_fixture','/tmp/fixture','fixture/model',undefined,'msg_old','new',p)).toBeUndefined();
   expect(verifyOpenCodeV2Reply(r,'ses_fixture','/tmp/fixture','fixture/model',undefined,'msg_new','new',parts)).toBeUndefined();
   expect(verifyOpenCodeV2Reply(r,'ses_other','/tmp/fixture','fixture/model',undefined,'msg_old','new',parts)).toBeUndefined();
 });
});
const actual=process.env.VECTRAIL_QA_OPENCODE_2_7_BINARY;
describe.skipIf(!actual)('Actual official OpenCode 2.7.0 native fixture',()=>{
 it('discovers, edits isolated draft through native MCP, preserves live bytes, continues exact session; no external model',async()=>{
   const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'oc-v2-'));
   const prior=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'cache');
   const live=new ProjectStore(),draft=live.createDraftClone(),mcp=new MCPServer(live);
   let requests=0;const calls:string[][]=[];
   let hold=false,holdEntered:()=>void=()=>{};const entered=new Promise<void>(r=>holdEntered=r);
   let loop:http.Server|undefined;
   let cap:ReturnType<typeof mcp.setMagicDraft>|undefined;
   try{
     const file=live.saveToFile(path.join(tmp,'original.vectrail')),before=fs.readFileSync(file);
     mcp.start(0);for(let i=0;i<100&&!mcp.running;i++)await new Promise(r=>setTimeout(r,20));expect(mcp.running).toBe(true);
     cap=mcp.setMagicDraft(draft);
     loop=http.createServer((req,res)=>{
       let raw='';req.on('data',c=>raw+=c.toString());req.on('end',()=>{
         if(req.method!=='POST'){res.end(JSON.stringify({data:[{id:'model'}]}));return;}
         const d=JSON.parse(raw);requests++;
         if(hold){holdEntered();return;}
         const names=(d.tools??[]).map((t:any)=>t.function?.name).filter(Boolean);
         calls.push(names);expect(d.model).toBe('model');
         const receivedTool=(d.messages??[]).some((m:any)=>m.role==='tool');
         const tool=names.includes('vectrail_add_solid')&&!receivedTool;
         const delta=tool?{role:'assistant',tool_calls:[{index:0,id:'call_fixture',type:'function',function:{name:'vectrail_add_solid',arguments:JSON.stringify({color:'#123456',start:0,duration:1,track:'V1'})}}]}:{role:'assistant',content:'Synthetic draft response'};
         res.writeHead(200,{'Content-Type':'text/event-stream'});
         for(const c of [{delta,finish_reason:null},{delta:{},finish_reason:tool?'tool_calls':'stop'}])res.write('data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:1,model:'model',choices:[{index:0,...c}]})+'\n\n');
         res.end('data: [DONE]\n\n');
       });
     });
     await new Promise<void>(r=>loop!.listen(0,'127.0.0.1',r));const port=(loop.address() as any).port;
     const profile=path.join(tmp,'profile');
     const env=openCodeV2ProfileEnvironment(profile,{FIXTURE_KEY:'synthetic',NO_PROXY:'127.0.0.1,localhost',no_proxy:'127.0.0.1,localhost'});
     const config=path.join(env.XDG_CONFIG_HOME!,'opencode');fs.mkdirSync(config,{recursive:true});
     fs.writeFileSync(path.join(config,'opencode.json'),JSON.stringify({update:'disable',automations:false,providers:{fixture:{name:'Local fixture',env:['FIXTURE_KEY'],package:'@opencode/ai/providers/openai-compatible',settings:{baseURL:'http://127.0.0.1:'+port+'/v1'},models:{model:{name:'Fixture',limit:{context:128000,output:8000}}}}}}));
     const a=new OpencodeCliAdapter({mode:'isolated',profileRoot:profile,resolveBinary:()=>actual,fixtureEnv:{FIXTURE_KEY:'synthetic',NO_PROXY:'127.0.0.1,localhost',no_proxy:'127.0.0.1,localhost'}});
     const status=await a.discoverStatus();expect(status.version).toBe(OPEN_CODE_VERSION);expect(status.loggedIn).toBe(true);expect(status.models.map(x=>x.id)).toContain('fixture/model');expect(status.readiness).toEqual({stage:'mcp-verified',versionVerified:true,authVerified:true,modelCatalogVerified:true,mcpVerified:true});expect(requests).toBe(0);
     const text:string[]=[],toolNames:string[]=[];let sid='';
     const binding={runtimeId:'opencode' as const,version:OPEN_CODE_VERSION,executableIdentity:status.executableIdentity!,binaryPath:status.binaryPath!,providerModel:'fixture/model',configGeneration:1,candidateId:'fixture-candidate',bindingId:'fixture-binding',recipientFingerprint:'fixture-recipient',resumeVerified:true,resolvedLaunchTarget:{binaryPath:status.binaryPath!,argsPrefix:[] as string[]}};
     const common={model:'fixture/model',externalBinding:binding,externalScopeId:'verified-role-session',mcpPort:mcp.listeningPort,mcpDraftCapabilityFile:cap.capabilityFile,signal:new AbortController().signal,callbacks:{onExternalSessionId:(s:string)=>sid=s,onAssistantDelta:(s:string)=>text.push(s),onToolEvent:(e:any)=>toolNames.push(e.toolName),requestApproval:async()=> 'declined' as const}};
     const first=await a.runTurn({...common,prompt:'Call the scoped add solid editing tool.'});
     expect(first.ok,first.summary).toBe(true);expect(text.join('')).toBe('Synthetic draft response');
     expect(toolNames).toContain('vectrail_add_solid');expect(draft.project.clips).toHaveLength(1);expect(live.project.clips).toHaveLength(0);
     expect(fs.readFileSync(file)).toEqual(before);
     const b=binding;
     const wrong={...common,externalScopeId:'wrong-scope',externalSessionId:sid,externalBinding:b,prompt:'Never send this'};
     const n=requests;expect((await a.runTurn(wrong)).ok).toBe(false);expect(requests).toBe(n);
     const resumed={...common,externalSessionId:sid,externalBinding:b,prompt:'Continue the same synthetic session'};
     const second=await a.runTurn(resumed);
     expect(second.ok,second.summary).toBe(true);expect(second.externalSessionId).toBe(sid);
     expect(calls.flat().every(n=>n.startsWith('vectrail_'))).toBe(true);
     expect(fs.readFileSync(file)).toEqual(before);
     expect(requests).toBeGreaterThanOrEqual(3);
     const ctl=new AbortController();hold=true;
     const pending=a.runTurn({...resumed,prompt:'Cancel the current synthetic request',signal:ctl.signal});
     await Promise.race([entered,new Promise<void>((_,j)=>setTimeout(()=>j(Error('No actual cancellation model request')),25000))]);
     ctl.abort();const stopped=await pending;expect(stopped.cancelled).toBe(true);
     const afterCancel=requests;expect((await a.runTurn({...resumed,prompt:'Never replay the cancelled turn'})).ok).toBe(false);expect(requests).toBe(afterCancel);
     expect(fs.readFileSync(file)).toEqual(before);
   }finally{
     if(cap)mcp.closeMagicDraft(cap.token);
     mcp.stop();draft.dispose();live.dispose();loop?.closeAllConnections();loop?.close();
     if(prior===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prior;
     fs.rmSync(tmp,{recursive:true,force:true});
   }
 },180000);
});
