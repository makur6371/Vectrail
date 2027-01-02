import {enableFullPiNativeQa,clearFullPiNativeQa} from './fullPiNativeQaFixture';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {describe,it,expect} from 'vitest';
import {WorkMemoryRuntime} from '../src/main/magic/workMemoryRuntime';
import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {saveCloudAiConfig} from '../src/main/settings';
import type {ProjectWorkspaceRef} from '../src/shared/projectWorkspace';

describe('Real Pi worker + project workspace + manager workbench, loopback mock inference only',()=>{
  it('home asks tools to create project and brief, hands off, previews actual title, keeps same session across reopening',async()=>{

    const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-workbench-'));
    const old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'cache');enableFullPiNativeQa();
    const workspace=new ProjectWorkspaceService(path.join(tmp,'projects'));
    const store=new ProjectStore();
    let manager=new AgentSessionManager(store);const memory=new WorkMemoryRuntime(store,workspace);manager.setWorkMemory(memory);store.onProjectPersisted(()=>memory.reconcileSaved());
    let locked=false;
    const host={
      isIdle:()=>!locked&&!store.isDirty&&!manager.hasWorkspaceLock(),
      prepareForSession:(target:ProjectWorkspaceRef)=>{if(!host.isIdle())throw Error('busy');if(store.filePath!==target.canonicalProjectPath)store.openFromFile(target.canonicalProjectPath);},
      acquire:(target:{workspaceId:string;revision:string;canonicalProjectPath:string})=>{
        if(!host.isIdle())throw Error('busy');
        if(workspace.resolveProject(target.workspaceId).revision!==target.revision||store.filePath!==target.canonicalProjectPath)throw Error('wrong target');
        locked=true;
        return {assertCurrent:()=>{
          if(!locked||store.isDirty||store.filePath!==target.canonicalProjectPath||workspace.resolveProject(target.workspaceId).revision!==target.revision)throw Error('changed');
        },release:()=>{locked=false;}};
      }
    };
    let homeCalls=0,projectCalls=0,turn=1,historySeen=false;
    let badScope=false,seq=0;
    function chunk(res:http.ServerResponse,delta:unknown,finish:string|null=null){
      res.write('data: '+JSON.stringify({id:'mock',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason:finish}]})+'\n\n');
    }
    function tool(res:http.ServerResponse,name:string,args:object){
      chunk(res,{role:'assistant',tool_calls:[{index:0,id:'mock_call_'+(++seq),type:'function',function:{name,arguments:JSON.stringify(args)}}]});
      chunk(res,{},'tool_calls');res.end('data: [DONE]\n\n');
    }
    function answer(res:http.ServerResponse,text:string){chunk(res,{role:'assistant',content:text});chunk(res,{},'stop');res.end('data: [DONE]\n\n');}
    const server=http.createServer(async(req,res)=>{
      let raw='';for await(const b of req)raw+=String(b);
      if(req.method!=='POST'||req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
      const data=JSON.parse(raw),names=(data.tools??[]).map((t:any)=>t.function.name);
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
      if(names.includes('workspace_list')){
        homeCalls++;
        badScope ||= names.includes('add_title')||names.includes('download_media');
        if(turn===1){
          if(homeCalls===1)return tool(res,'workspace_create',{name:'Tech Vlog'});
          const target=workspace.list().find(p=>p.title==='Tech Vlog')!;
          if(homeCalls===2)return tool(res,'workspace_write_brief',{workspace_id:target.workspaceId,brief:'# Opening\nShow the product clearly.'});
          if(homeCalls===3)return tool(res,'workspace_handoff',{workspace_id:target.workspaceId,instruction:'Add title Episode 01'});
          return answer(res,'Created project and brief; requested editing.');
        }
        const target=workspace.list().find(p=>p.title==='Tech Vlog')!;
        if(data.messages.at(-1)?.role==='tool')return answer(res,'Requested next edit.');
        return tool(res,'workspace_handoff',{workspace_id:target.workspaceId,instruction:'Change title Episode 02'});
      }
      projectCalls++;
      badScope ||= names.includes('workspace_create')||names.includes('download_media');
      if(data.messages.at(-1)?.role==='tool')return answer(res,'Project edit ready for review.');
      if(turn===1)return tool(res,'add_title',{text:'Episode 01',start:0,duration:3,track:'V1'});
      historySeen=data.messages.some((m:any)=>m.role==='user'&&JSON.stringify(m.content).includes('Add title Episode 01'));
      return tool(res,'set_title_style',{clip_id:store.project.clips[0].id,text:'Episode 02'});
    });
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    try{
      const url='http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1';
      saveCloudAiConfig({baseUrl:url,model:'mock-model',apiKey:'fake-local-test-only'});
      const durable=path.join(tmp,'workbench');
      let wb=new SupervisorWorkbench(workspace,manager,host,durable,undefined,memory);
      store.onProjectPersisted(()=>{if(store.filePath)wb.publishSavedNotices(workspace.resolveProject(store.filePath).workspaceId);});
      const home=wb.createHomeSession('mock-model');expect(store.filePath).toBeFalsy();
      const notices:string[]=[],persistedBeforePublish:boolean[]=[];let settled=false,runningBeforeSettled=false;wb.onEvent(e=>{if(e.notice){notices.push(e.notice.kind);persistedBeforePublish.push(!!wb.getHomeSession(home.id)?.notices?.some(n=>n.id===e.notice?.id));if(e.notice.kind==='running')runningBeforeSettled=!settled;}});
      const result=await wb.run({sessionId:home.id,prompt:'Create a technology vlog project, brief and title',allowCreate:true,allowBrief:true,allowHandoff:true});
      settled=true;expect(result.state,JSON.stringify(result)).toBe('review');expect(notices).toEqual(['queued','running','review']);expect(runningBeforeSettled).toBe(true);expect(persistedBeforePublish.every(Boolean)).toBe(true);
      expect(homeCalls).toBe(4);expect(projectCalls).toBe(2);expect(locked).toBe(true);
      expect(store.project.clips).toHaveLength(0);
      expect(wb.getTaskStatuses(home.id,result.taskId!)[0]?.status).toBe('review');expect(wb.answerTaskStatus(home.id,'开始了吗')?.summary).toContain('等待审阅');expect(()=>wb.getTaskStatuses('other-home',result.taskId!)).toThrow();expect(wb.getActive()?.phase).toBe('review');expect(wb.getDraftPreview(result.taskId!)?.clips[0].text?.string).toBe('Episode 01');expect(wb.getDraftPreview('wrong-task')).toBeUndefined();
      expect(workspace.listProjectArtifacts(result.workspaceId!).files.some(f=>f.kind==='scripts'&&f.path.includes('Brief-'))).toBe(true);
      expect(wb.review(result.taskId!,'commit')).toMatchObject({state:'succeeded',reviewOutcome:'committed-unsaved'});expect(wb.getTaskStatuses(home.id,result.taskId!)[0]?.status).toBe('committed-unsaved');expect(notices).toContain('committed-unsaved');
      expect(locked).toBe(false);expect(wb.getActive()).toBeUndefined();expect(wb.getDraftPreview(result.taskId!)).toBeUndefined();expect(store.project.clips[0].text?.string).toBe('Episode 01');store.saveToFile();expect(wb.getTaskStatuses(home.id,result.taskId!)[0]?.status).toBe('saved');expect(wb.getTask(result.taskId!)?.reviewOutcome).toBe('saved');expect(notices.filter(n=>n==='saved')).toHaveLength(1);wb.publishSavedNotices(result.workspaceId!);wb.publishSavedNotices(result.workspaceId!);expect(notices.filter(n=>n==='saved')).toHaveLength(1);
      const firstId=result.projectSessionId;
      // Legacy index changes do not erase new authoritative session pages.
      const legacy=path.join(tmp,'cache','AgentSessions','sessions.json');
      fs.writeFileSync(legacy,'[]');manager=new AgentSessionManager(store);manager.setWorkMemory(memory);
      expect(manager.getSession(firstId!)?.id).toBe(firstId);
      wb=new SupervisorWorkbench(workspace,manager,host,durable,undefined,memory);expect(wb.getTaskStatuses(home.id,result.taskId!)[0]?.status).toBe('saved');expect(wb.getTask(result.taskId!)?.reviewOutcome).toBe('saved');expect(wb.getHomeSession(home.id)?.notices?.filter(n=>n.kind==='saved')).toHaveLength(1);turn=2;
      const second=await wb.run({sessionId:home.id,prompt:'Continue same project, edit the title',selectedWorkspaceId:result.workspaceId,allowCreate:false,allowBrief:false,allowHandoff:true});
      expect(second.state,JSON.stringify(second)).toBe('review');expect(second.projectSessionId).toBe(firstId);
      expect(historySeen).toBe(true);expect(badScope).toBe(false);
      wb.review(second.taskId!,'commit');expect(store.project.clips[0].text?.string).toBe('Episode 02');
      expect(wb.getHomeSession(home.id)?.messages).toHaveLength(6);
      expect(wb.getHomeSession(home.id)?.messages.at(-1)?.content).toContain('User committed');
    } finally{
      store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));
      clearFullPiNativeQa();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;
      fs.rmSync(tmp,{force:true,recursive:true,maxRetries:5});
    }
  },60000);
  it('stop home worker cancels before any project dispatch, retaining already authorized created project only',async()=>{
    const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-workbench-stop-'));
    const old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'cache');enableFullPiNativeQa();
    const workspace=new ProjectWorkspaceService(path.join(tmp,'projects')),store=new ProjectStore(),manager=new AgentSessionManager(store);
    let created=false,projectCalls=0,count=0;let notifyCreated!:()=>void;const createdSignal=new Promise<void>(r=>{notifyCreated=r;});
    const server=http.createServer(async(req,res)=>{
      let raw='';for await(const b of req)raw+=String(b);
      if(req.method!=='POST'||req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
      const data=JSON.parse(raw);const names=(data.tools||[]).map((t:any)=>t.function.name);
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      if(!names.includes('workspace_list'))projectCalls++;
      if(++count===1){
        const chunk=(delta:unknown,finish:string|null)=>res.write('data: '+JSON.stringify({id:'test',object:'chat.completion.chunk',created:1,model:'mock-model',choices:[{index:0,delta,finish_reason:finish}]})+'\n\n');
        chunk({role:'assistant',tool_calls:[{index:0,id:'create_1',type:'function',function:{name:'workspace_create',arguments:JSON.stringify({name:'Stop Case'})}}]},null);
        chunk({},'tool_calls');res.end('data: [DONE]\n\n');
      }else{created=true;notifyCreated();} // Hold return; actual bundled worker must be canceled.
    });
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    try{
      saveCloudAiConfig({baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1',model:'mock-model',apiKey:'fake-local-cancel'});
      const wb=new SupervisorWorkbench(workspace,manager,{
        isIdle:()=>true,
        prepareForSession:()=>{throw Error('should not prepare after cancel');},
        acquire:()=>{throw Error('should not dispatch after cancel');}
      },path.join(tmp,'workbench'));
      const home=wb.createHomeSession('mock-model');
      const running=wb.run({sessionId:home.id,prompt:'Create one project then stop',allowCreate:true,allowBrief:false,allowHandoff:true});
      let startupTimer:ReturnType<typeof setTimeout>|undefined;
      const reached=await Promise.race([createdSignal.then(()=>true),running.then(()=>false),new Promise<boolean>(r=>{startupTimer=setTimeout(()=>r(false),12000);})]).finally(()=>{if(startupTimer)clearTimeout(startupTimer);});
      if(!reached){wb.stop(home.id);await running;}
      expect(reached).toBe(true);
      expect(created).toBe(true);expect(wb.stop(home.id)).toBe(true);
      const result=await running;expect(result.state).toBe('cancelled');expect(projectCalls).toBe(0);
      expect(workspace.list().some(p=>p.title==='Stop Case')).toBe(true);expect(store.filePath).toBeFalsy();
      expect(wb.getHomeSession(home.id)?.messages).toHaveLength(2);
    }finally{store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));clearFullPiNativeQa();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5});}
  },30000);
});
