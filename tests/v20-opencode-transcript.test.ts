import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {OpenCodeTextEvents} from '../src/main/magic/opencodeEvents';
import {OpencodeCliAdapter} from '../src/main/magic/opencodeAdapter';
import {AgentMessageMarkdown} from '../src/renderer/components/AgentMessageMarkdown';
import {ProjectStore} from '../src/main/state';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {getCacheDir} from '../src/main/engine/ffmpeg';

const id='ses_fixture';
const mkPart=(msg:string,prt:string,text:string,extra:object={})=>({id:prt,messageID:msg,sessionID:id,type:'text',text,...extra});
const mkInfo=(msg:string,role='assistant',extra:object={})=>({id:msg,sessionID:id,role,...extra});
const greeting=mkPart('msg_hello','prt_hello','哈喽！');
const summary=mkPart('msg_summary','prt_summary','## Objective\n内部上下文秘密摘要\n## Work State');
const continuation=mkPart('msg_continue','prt_continue','Continue if you have next steps',{synthetic:true,metadata:{compaction_continue:true}});
const legitimate=mkPart('msg_answer','prt_answer','## Objective\n- 真正正文\n**粗体**');
const historical=mkPart('msg_history','prt_history','OLD_HISTORY_MUST_NOT_REPLAY');
const data={info:{id},messages:[
  {info:mkInfo('msg_history'),parts:[historical]},
  {info:mkInfo('msg_hello'),parts:[greeting]},
  {info:mkInfo('msg_summary','assistant',{summary:true,mode:'compaction'}),parts:[summary]},
  {info:mkInfo('msg_continue','user'),parts:[continuation]},
  {info:mkInfo('msg_answer'),parts:[legitimate]},
]};
const callbacks=()=>({onAssistantDelta:vi.fn(),onExternalSessionId:vi.fn(),requestApproval:async()=> 'declined' as const});
describe('OpenCode authoritative transcript ownership',()=>{
 it('buffers v1 unmarked text, uses same-session exact role+part metadata to exclude summary and synthetic continuation, preserves legitimate Objective',()=>{
  const cb=callbacks(),p=new OpenCodeTextEvents(cb);
  for(const part of [greeting,summary,continuation,legitimate,legitimate]){
    expect(p.acceptSession({sessionID:id,part})).toBe(true);p.observeText(part);
  }
  expect(cb.onAssistantDelta).not.toHaveBeenCalled();
  expect(p.needsVerification()).toBe(true);
  expect(p.verifyExport(JSON.stringify(data))).toBe(true);
  expect(p.assistantText).toBe('哈喽！\n\n## Objective\n- 真正正文\n**粗体**');
  expect(p.assistantText).not.toMatch(/内部上下文|Continue if|OLD_HISTORY/);
 });
 it('keeps authoritative assistant stream cumulative, excludes user/summary, rejects mismatched sessions, accepts legitimate markdown headings',()=>{
  const cb=callbacks(),p=new OpenCodeTextEvents(cb,id);
  p.observeOwner(mkInfo('msg_answer'));p.observeOwner(mkInfo('msg_summary','assistant',{summary:true}));
  p.observeText({...legitimate,text:'## Obj'});p.observeText(legitimate);p.observeText(legitimate);p.observeText(summary);
  expect(p.acceptSession({sessionID:id,part:{...greeting,sessionID:'ses_other'}})).toBe(false);
  expect(p.assistantText).toBe(legitimate.text);
  expect(cb.onAssistantDelta).toHaveBeenCalledTimes(2);
 });
 it('unverifiable and mismatched export is not displayed; unrelated history is never imported',()=>{
  const p=new OpenCodeTextEvents(callbacks(),id);
  p.observeText(summary);
  expect(p.verifyExport(JSON.stringify({...data,info:{id:'ses_other'}}))).toBe(false);
  expect(p.verifyExport(JSON.stringify({...data,messages:[]}))).toBe(false);
  expect(p.assistantText).toBe('');
 });
 it('renders common Markdown without HTML execution, preserves heading names and unclosed streaming syntax',()=>{
  const html=renderToStaticMarkup(React.createElement(AgentMessageMarkdown,{text:'## Objective\n- **合法内容**\n- <img src=x onerror=evil()>\n\n`literal`\n\n**partial',streaming:true}));
  expect(html).toContain('<h2');expect(html).toContain('<ul');expect(html).toContain('<strong>合法内容</strong>');
  expect(html).toContain('&lt;img');expect(html).not.toContain('<img');expect(html).toContain('**partial');
  expect(html).toContain('animate-pulse');expect(html).toContain('Objective');
 });
});

describe.skipIf(process.platform==='win32')('actual synthetic OpenCode subprocess and persisted Vectrail session',()=>{
 let root:string,oldPath:string|undefined,oldCache:string|undefined,log:string,mode:string;
 beforeEach(()=>{
  root=fs.mkdtempSync(path.join(os.tmpdir(),'oc-transcript-'));log=path.join(root,'calls');mode=path.join(root,'mode');
  oldPath=process.env.PATH;oldCache=process.env.VECTRAIL_CACHE_DIR;
  const bin=path.join(root,'opencode');process.env.PATH=root+path.delimiter+(oldPath||'');process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
  const fixtureScript=`#!/usr/bin/env node
const fs=require('fs'), http=require('http');const args=process.argv.slice(2),fixture=${JSON.stringify(data)},mode=fs.existsSync(${JSON.stringify(mode)})?fs.readFileSync(${JSON.stringify(mode)},'utf8'):'success';
fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(args.slice(0,3))+'\\n');
if(args[0]==='export'||args[0]==='session'){
 if(fs.existsSync(require('path').join(process.cwd(),'opencode.json'))||JSON.parse(process.env.OPENCODE_CONFIG_CONTENT).mcp.vectrail.enabled!==false)throw Error('Exporter received editing capability');
 if(mode==='bad-export'){console.log('not JSON');process.exit(1)}
 if(mode==='cancel-export'){setInterval(()=>{},1000);return}
 console.log(JSON.stringify(fixture));process.exit(0);
}
if(args[0]==='--version'){console.log('opencode 1.18.30');process.exit(0)}
if(args[0]==='models'){console.log('fixture/model');process.exit(0)}
const emit=o=>process.stdout.write(JSON.stringify(o)+'\\n');
(async()=>{
 if(mode==='manager'){
  // Use the exact private MCP token file scoped to this turn; no external server exists.
  const config=JSON.parse(process.env.OPENCODE_CONFIG_CONTENT);
  const env=config.mcp.vectrail.environment, token=fs.readFileSync(env.VECTRAIL_MCP_DRAFT_CAPABILITY_FILE,'utf8').trim();
  await new Promise((r,j)=>{const body=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{}});const req=http.request({hostname:'127.0.0.1',port:Number(env.VECTRAIL_MCP_PORT),path:'/mcp',method:'POST',headers:{'Content-Type':'application/json','X-Vectrail-Draft-Token':token}},res=>{res.resume();res.on('end',()=>res.statusCode===200?r():j(Error('bridge '+res.statusCode)))});req.on('error',j);req.end(body);});
 }
 for(const part of fixture.messages.slice(1).flatMap(m=>m.parts)){
  const chunk=Buffer.from(JSON.stringify({type:'text',sessionID:fixture.info.id,part})+'\\n');
  let split=chunk.findIndex(b=>b>=0xe0);if(split<0)split=5;else split++;
  process.stdout.write(chunk.subarray(0,split));await new Promise(r=>setTimeout(r,10));process.stdout.write(chunk.subarray(split));
 }
 emit({type:'tool_use',sessionID:fixture.info.id,part:{id:'prt_tool',type:'tool',callID:'call1',tool:'get_project',state:{status:'completed',input:{},output:'RAW_TOOL_DATA'}}});
 if(mode==='error'){emit({type:'error',sessionID:fixture.info.id,error:{data:{message:'Synthetic runtime error'}}});process.exitCode=1;}
})().catch(e=>{console.error(e.message);process.exitCode=1});`;
  fs.writeFileSync(bin,fixtureScript,{mode:0o700});
 });
 afterEach(()=>{if(oldPath===undefined)delete process.env.PATH;else process.env.PATH=oldPath;if(oldCache===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=oldCache;fs.rmSync(root,{recursive:true,force:true});});
 const request=(signal=new AbortController().signal)=>{
  const capability=path.join(root,'capability');fs.writeFileSync(capability,'a'.repeat(64));
  const cb={...callbacks(),onToolEvent:vi.fn(),onStage:vi.fn()};
  return {cb,req:{prompt:'synthetic hello',mcpPort:47999,mcpDraftCapabilityFile:capability,signal,callbacks:cb}};
 };
 it('old CLI fragmented Chinese events plus completed tool, export verified exactly once, safe final summary',async()=>{
  const a=new OpencodeCliAdapter({mode:'isolated',projectRoot:path.join(root,'projects')});
  const {cb,req}=request();const res=await a.runTurn(req);
  expect(res.ok,JSON.stringify(res)).toBe(true);
  expect(res.summary).toBe('哈喽！\n\n'+legitimate.text);
  expect(cb.onAssistantDelta.mock.calls.map(c=>c[0]).join('')).toBe(res.summary);
  expect(cb.onToolEvent).toHaveBeenCalledWith(expect.objectContaining({id:'call1',status:'done'}));
  expect(cb.onToolEvent.mock.calls.flat().some(c=>JSON.stringify(c).includes('RAW_TOOL_DATA'))).toBe(false);
  expect(fs.readFileSync(log,'utf8')).toContain('["export","ses_fixture"]');
 },20000);
 it('export failure and runtime failure never emit raw summary; cancellation during local verification sends no late text',async()=>{
  const a=new OpencodeCliAdapter({mode:'isolated',projectRoot:path.join(root,'projects')});
  for(const state of ['bad-export','error']){
   fs.writeFileSync(mode,state);const {cb,req}=request(),res=await a.runTurn(req);
   expect(res.ok).toBe(false);expect(cb.onAssistantDelta).not.toHaveBeenCalled();
   expect(res.summary).not.toContain('内部上下文');
   expect(res.summary).toContain(state==='error'?'Synthetic runtime error':'Could not verify');
  }
  fs.writeFileSync(mode,'cancel-export');const ac=new AbortController();const {cb,req}=request(ac.signal);const pending=a.runTurn(req);
  await vi.waitFor(()=>expect(cb.onStage).toHaveBeenCalledWith('thinking','Checking OpenCode reply ownership (local session metadata)'));
  ac.abort();expect((await pending).cancelled).toBe(true);expect(cb.onAssistantDelta).not.toHaveBeenCalled();
 },20000);
 it('does not rewrite old persisted assistant transcript without source metadata',()=>{
  const store=new ProjectStore();const old={id:'prior-oc',title:'old',provider:'opencode',projectKey:store.sessionProjectKey,createdAt:1,updatedAt:2,status:'idle',items:[{id:'old-msg',kind:'assistant',timestamp:1,text:'## Objective\nA legitimate or legacy unknown text',streaming:false}],draft:{status:'none',summary:'',changedClips:0,changedAssets:0}};
  const fp=path.join(getCacheDir('AgentSessions'),'sessions.json');fs.mkdirSync(path.dirname(fp),{recursive:true});fs.writeFileSync(fp,JSON.stringify([old]));
  const before=fs.readFileSync(fp,'utf8');const manager=new AgentSessionManager(store);
  expect(manager.getSession(old.id)?.items[0]).toEqual(old.items[0]);expect(fs.readFileSync(fp,'utf8')).toBe(before);store.dispose();
 });
});
