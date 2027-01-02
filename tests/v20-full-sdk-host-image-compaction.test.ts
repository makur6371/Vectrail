import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';
import {it,expect} from 'vitest';
import {configuredFullPiScope,setFullPiWorkerForTest,type FullPiSessionScope} from '../src/main/magic/fullPiSession';
import {nativeAgentRuntime,runNativeAgentScope} from '../src/main/magic/nativeAgent';
import {setFullPiSdkEnabled} from '../src/main/settings';
import type {NativeProviderBinding} from '../src/shared/providerProfiles';
const image='iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGP8KqnLQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYAEuYBa4e863oAAAAASUVORK5CYII=';
it('host opt-in full SDK actually transfers authorized tool image, compacts only on explicit approval, rebinds and stops',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-full-host-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=root;
 const runtime=nativeAgentRuntime()!;setFullPiWorkerForTest({node:runtime.node,worker:path.resolve('native-agent-full/full-session-worker.mjs')});
 setFullPiSdkEnabled(true);
 let requests=0,visionReceived=false,compacting=false,arrived:(()=>void)|undefined,hold=false;
 const server=http.createServer(async(req,res)=>{
  let raw='';for await(const b of req)raw+=String(b);const p=JSON.parse(raw);requests++;if(hold){arrived?.();return;}
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const chunk=(delta:unknown,finish_reason:string|null=null,usage?:unknown)=>res.write('data: '+JSON.stringify({id:'mock-'+requests,object:'chat.completion.chunk',created:1,model:p.model,choices:[{index:0,delta,finish_reason}],...(usage?{usage}:{})})+'\n\n');
  const last=p.messages.at(-1),joined=JSON.stringify(p.messages);
  if(compacting){expect(joined).not.toContain(image);expect(joined).not.toContain('data:image/png;base64,');chunk({role:'assistant',content:'Retain EARLY_CONTEXT and actual host receipts'});}
  else if(last.role==='user'&&JSON.stringify(last).includes('LOOK_AT_MEDIA')){chunk({role:'assistant',tool_calls:[{index:0,id:'t'+requests,type:'function',function:{name:'look_at_media',arguments:JSON.stringify({asset_id:'synthetic'})}}]});chunk({},'tool_calls',{prompt_tokens:700,completion_tokens:200,total_tokens:900});return res.end('data: [DONE]\n\n');}
  else if(joined.includes('data:image/png;base64,'+image)){visionReceived=true;chunk({role:'assistant',content:'Actual synthetic picture was delivered.'});}
  else if(p.model==='mock-b')chunk({role:'assistant',content:'New model confirmed'});
  else chunk({role:'assistant',content:'EARLY_CONTEXT '+ 'bounded fixture context '.repeat(100)});
  chunk({},'stop',{prompt_tokens:700,completion_tokens:200,total_tokens:900});res.end('data: [DONE]\n\n');
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1';
 const b:NativeProviderBinding={providerId:'fixture-a',model:'mock-a',revision:1};
 const baseScope=configuredFullPiScope('home','host-image',b)!;
 const approved:FullPiSessionScope={...baseScope,vision:{providerKey:baseScope.providerKey,model:b.model,revision:b.revision,bindingVersion:0,verified:true,toolImageGrant:true}};
 const tool={name:'look_at_media',title:'Look at approved local media',description:'Synthetic media inspection',annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},inputSchema:{type:'object' as const,properties:{asset_id:{type:'string'}},required:['asset_id']}};
 const run=(prompt:string,scope:FullPiSessionScope,signal=new AbortController().signal)=>runNativeAgentScope({config:{baseUrl:base,apiKey:'fake-local-full-host',model:scope.model},prompt,systemPrompt:'Use only the scoped test tools. Do not claim unverified edits.',fullSession:scope,signal,isCurrentProject:()=>true,tools:[tool],callTool:async(name,args)=>{expect(name).toBe('look_at_media');expect(args.asset_id).toBe('synthetic');return [{type:'text',text:'Local authorized image preview'},{type:'image',mimeType:'image/png',data:image}];}});
 try{
  const visible=await run('LOOK_AT_MEDIA',approved);expect(visible.ok,visible.summary).toBe(true);expect(visionReceived).toBe(true);expect(requests).toBe(2);
  const before=requests,withheld=configuredFullPiScope('home','withheld-image',b)!;const denied=await run('LOOK_AT_MEDIA',withheld);expect(denied.ok).toBe(false);expect(requests-before).toBe(1);
  // New turns retain real SDK session state, no repeated old image transfer.
  for(let i=0;i<5;i++)expect((await run('EARLY_CONTEXT '+i+' '+ 'timestamp '.repeat(90),baseScope)).ok).toBe(true);
  const prior=requests;compacting=true;const compact=await run('',{...baseScope,compactionGrant:true});compacting=false;expect(compact.ok,compact.summary).toBe(true);expect(requests-prior).toBeGreaterThan(0);expect(requests-prior).toBeLessThanOrEqual(2);
  const dir=path.join(baseScope.root,baseScope.id),manifest=JSON.parse(fs.readFileSync(path.join(dir,'session-binding.json'),'utf8')),raw=fs.readFileSync(path.join(dir,'sessions',manifest.file),'utf8');expect(raw).toContain('compaction');expect(raw).not.toContain('fake-local-full-host');
  const next=configuredFullPiScope('home','host-image',{providerId:'fixture-b',model:'mock-b',revision:1},1)!;
  const oldRequests=requests;expect((await run('Wrong version switch',{...next,bindingVersion:0})).ok).toBe(false);expect(requests).toBe(oldRequests);
  const switched=await run('Switch safely',next);expect(switched.ok,switched.summary).toBe(true);const updated=JSON.parse(fs.readFileSync(path.join(dir,'session-binding.json'),'utf8'));expect(updated.sessionId).toBe(manifest.sessionId);
  hold=true;const abort=new AbortController();const started=new Promise<void>(r=>arrived=r);const inFlight=run('Stop synthetic turn',next,abort.signal);await started;abort.abort();const stopped=await inFlight;expect(stopped.cancelled).toBe(true);expect(stopped.ok).toBe(false);expect(fs.existsSync(path.join(dir,'run-intent.json'))).toBe(false);
 }finally{setFullPiWorkerForTest(undefined);server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
},60000);
