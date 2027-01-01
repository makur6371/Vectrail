import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {describe,it,expect} from 'vitest';
import {DetachedSavedProjectViews} from '../src/main/magic/supervisor/detachedProjectView';
import {DETACHED_MEDIA_PREFIX} from '../src/shared/detachedProjectView';
import {WorkMemoryRuntime} from '../src/main/magic/workMemoryRuntime';
import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {nativeAgentRuntime} from '../src/main/magic/nativeAgent';
import {setFullPiWorkerForTest} from '../src/main/magic/fullPiSession';
import {getDurableDataDir} from '../src/main/engine/ffmpeg';
import {saveCloudAiConfig,setFullPiSdkEnabled,getFullPiSdkEnabled} from '../src/main/settings';
import type {ProjectWorkspaceRef} from '../src/shared/projectWorkspace';

describe('Real full official Pi SDK worker + project workspace + manager workbench, loopback mock inference only',()=>{
  it('real Full Pi A director continues actual draft while entering and closing saved B media view',async()=>{
    const runtime=nativeAgentRuntime()!;expect(runtime).toBeTruthy();setFullPiWorkerForTest({node:runtime.node,worker:path.resolve('native-agent-full/full-session-worker.mjs')});
    const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-workbench-'));
    const old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'cache');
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
    let reached!:()=>void,release!:()=>void;
    const reviewingRun=new Promise<void>(r=>reached=r),waitDirector=new Promise<void>(r=>release=r);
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
          if(homeCalls===1)return tool(res,'get_skill',{id:'code-visual-design'});
          if(homeCalls===2){expect(JSON.stringify(data.messages)).toContain('code-visual-design');expect(JSON.stringify(data.messages)).toContain('builtin');return tool(res,'workspace_create',{name:'Tech Vlog'});}
          const target=workspace.list().find(p=>p.title==='Tech Vlog')!;
          if(homeCalls===3)return tool(res,'workspace_write_brief',{workspace_id:target.workspaceId,brief:'# Opening\nShow the product clearly.'});
          if(homeCalls===4)return tool(res,'workspace_handoff',{workspace_id:target.workspaceId,instruction:'Add title Episode 01'});
          return answer(res,'Created project and brief; requested editing.');
        }
        const target=workspace.list().find(p=>p.title==='Tech Vlog')!;
        if(data.messages.at(-1)?.role==='tool')return answer(res,'Requested next edit.');
        return tool(res,'workspace_handoff',{workspace_id:target.workspaceId,instruction:'Change title Episode 02'});
      }
      projectCalls++;
      if(projectCalls===2){reached();await waitDirector;}
      badScope ||= names.includes('workspace_create')||names.includes('download_media');
      if(data.messages.at(-1)?.role==='tool')return answer(res,'Project edit ready for review.');
      if(turn===1)return tool(res,'add_title',{text:'Episode 01',start:0,duration:3,track:'V1'});
      historySeen=data.messages.some((m:any)=>m.role==='user'&&JSON.stringify(m.content).includes('Add title Episode 01'));
      return tool(res,'set_title_style',{clip_id:store.project.clips[0].id,text:'Episode 02'});
    });
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    try{
      const url='http://127.0.0.1:'+(server.address() as {port:number}).port+'/v1';
      saveCloudAiConfig({baseUrl:url,model:'mock-model',apiKey:'fake-local-test-only'});expect(getFullPiSdkEnabled()).toBe(false);setFullPiSdkEnabled(true);
      const durable=path.join(tmp,'workbench');
      let wb=new SupervisorWorkbench(workspace,manager,host,durable,undefined,memory);
      store.onProjectPersisted(()=>{if(store.filePath)wb.publishSavedNotices(workspace.resolveProject(store.filePath).workspaceId);});
      const home=wb.createHomeSession('mock-model');expect(store.filePath).toBeFalsy();
      const notices:string[]=[],persistedBeforePublish:boolean[]=[];let settled=false,runningBeforeSettled=false;wb.onEvent(e=>{if(e.notice){notices.push(e.notice.kind);persistedBeforePublish.push(!!wb.getHomeSession(home.id)?.notices?.some(n=>n.id===e.notice?.id));if(e.notice.kind==='running')runningBeforeSettled=!settled;}});

      // B is an independently saved real project with image bytes. Fixture setup
      // uses a separate store before A's director starts; the preview never uses it.
      const b=workspace.createProject({name:'Other Project'}),bStore=new ProjectStore();bStore.openFromFile(b.canonicalProjectPath);
      const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAYCAIAAAAUMWhjAAAAJklEQVR4nGP8KqnLQEvARFPTRy0YtWDUglELRi0YtWDUglELqAYAEuYBa4e863oAAAAASUVORK5CYII=','base64');
      const image=path.join(path.dirname(b.canonicalProjectPath),'Input','fixture.png');fs.writeFileSync(image,png);
      bStore.mutate(p=>{p.assets.push({id:'b-asset',kind:'image',path:image,name:'fixture.png',duration:2,width:32,height:24,fps:30,hasAudio:false});p.clips.push({id:'b-clip',trackID:p.videoTracks[0].id,kind:'image',assetID:'b-asset',start:0,duration:2});});
      bStore.saveToFile();bStore.dispose();const refB=workspace.resolveProject(b.workspaceId),originalB=fs.readFileSync(refB.canonicalProjectPath);
      const gateway=new DetachedSavedProjectViews(workspace,(homeId,workspaceId)=>{const h=wb.getHomeSession(homeId);return h&&homeId===home.id?{linked:!!h.workspaceSessions[workspaceId]}:undefined;});
      let replaces=0,draft:string|undefined;store.onProjectReplacing(()=>{replaces++;});
      manager.onEvent(e=>{if(e.type==='draft_preview'&&e.draftProject)draft=JSON.stringify(e.draftProject);});
      const run=wb.run({sessionId:home.id,prompt:'Create a technology vlog project, brief and title',allowCreate:true,allowBrief:true,allowHandoff:true});
      try{
        await Promise.race([reviewingRun,run.then(r=>{throw Error('Director not reached: '+r.summary);})]);
        const before={replaces,active:wb.getActive(),path:store.filePath,project:JSON.stringify(store.project),draft,calls:[homeCalls,projectCalls]};
        expect(before.draft).toContain('Episode 01');expect(locked).toBe(true);expect(manager.hasWorkspaceLock()).toBe(true);
        expect(()=>gateway.open({homeId:'wrong-home',workspaceId:refB.workspaceId,revision:refB.revision})).toThrow();
        expect(()=>gateway.open({homeId:home.id,workspaceId:refB.workspaceId,revision:'0'.repeat(64)})).toThrow();
        const view=gateway.open({homeId:home.id,workspaceId:refB.workspaceId,revision:refB.revision});
        expect(view).toMatchObject({kind:'saved',workspaceId:refB.workspaceId,revision:refB.revision,title:'Other Project',director:{linked:false}});
        expect(view.project.clips).toHaveLength(1);expect(view.project.clips[0].id).toBe('b-clip');expect(JSON.stringify(view)).not.toContain(image);expect(JSON.stringify(view)).not.toContain('Episode 01');
        const token=view.project.assets[0].path;expect(token.startsWith(DETACHED_MEDIA_PREFIX)).toBe(true);
        const range=gateway.serve(new Request('http://localhost',{headers:{Range:'bytes=0-7'}}),token);
        expect(range.status).toBe(206);expect(Buffer.from(await range.arrayBuffer())).toEqual(png.subarray(0,8));
        const full=gateway.serve(new Request('http://localhost'),token);expect(full.status).toBe(200);expect(Buffer.from(await full.arrayBuffer())).toEqual(png);
        expect(gateway.serve(new Request('http://localhost'),image).status).toBe(404);
        expect(gateway.serve(new Request('http://localhost'),token.replace(view.viewId,'0'.repeat(36))).status).toBe(404);
        // Reopen creates a new per-view identity; the old media token dies.
        const next=gateway.open({homeId:home.id,workspaceId:refB.workspaceId,revision:refB.revision});
        expect(gateway.serve(new Request('http://localhost'),token).status).toBe(404);
        // A changed fixture media file cannot reuse a previously authorized FD pin.
        fs.writeFileSync(image,Buffer.concat([png,Buffer.from('changed')]));
        expect(gateway.serve(new Request('http://localhost'),next.project.assets[0].path).status).toBe(404);
        fs.writeFileSync(image,png);
        expect(gateway.close('wrong-home',next.viewId)).toBe(false);expect(gateway.close(home.id,next.viewId)).toBe(true);
        expect(gateway.serve(new Request('http://localhost'),next.project.assets[0].path).status).toBe(404);
        expect({replaces,active:wb.getActive(),path:store.filePath,project:JSON.stringify(store.project),draft,calls:[homeCalls,projectCalls]}).toEqual(before);
        expect(fs.readFileSync(refB.canonicalProjectPath)).toEqual(originalB);
      }finally{gateway.closeCurrent();release();}
      const result=await run;

      settled=true;expect(result.state,JSON.stringify(result)).toBe('review');expect(notices).toEqual(['queued','running','review']);expect(runningBeforeSettled).toBe(true);expect(persistedBeforePublish.every(Boolean)).toBe(true);
      expect(homeCalls).toBe(5);expect(projectCalls).toBe(2);expect(locked).toBe(true);
      expect(store.project.clips).toHaveLength(0);
      expect(wb.getTaskStatuses(home.id,result.taskId!)[0]?.status).toBe('review');expect(wb.answerTaskStatus(home.id,'开始了吗')?.summary).toContain('等待审阅');expect(()=>wb.getTaskStatuses('other-home',result.taskId!)).toThrow();expect(wb.getActive()?.phase).toBe('review');expect(wb.getDraftPreview(result.taskId!)?.clips[0].text?.string).toBe('Episode 01');expect(wb.getDraftPreview('wrong-task')).toBeUndefined();
      expect(workspace.listProjectArtifacts(result.workspaceId!).files.some(f=>f.kind==='scripts'&&f.path.includes('Brief-'))).toBe(true);
      expect(wb.review(result.taskId!,'commit').state).toBe('succeeded');expect(wb.getTaskStatuses(home.id,result.taskId!)[0]?.status).toBe('committed-unsaved');expect(notices).toContain('committed-unsaved');
      expect(locked).toBe(false);expect(wb.getActive()).toBeUndefined();expect(wb.getDraftPreview(result.taskId!)).toBeUndefined();expect(store.project.clips[0].text?.string).toBe('Episode 01');store.saveToFile();expect(wb.getTaskStatuses(home.id,result.taskId!)[0]?.status).toBe('saved');expect(notices.filter(n=>n==='saved')).toHaveLength(1);wb.publishSavedNotices(result.workspaceId!);wb.publishSavedNotices(result.workspaceId!);expect(notices.filter(n=>n==='saved')).toHaveLength(1);
      const firstId=result.projectSessionId;
      // Legacy index changes do not erase new authoritative session pages.
      const legacy=path.join(tmp,'cache','AgentSessions','sessions.json');
      fs.writeFileSync(legacy,'[]');manager=new AgentSessionManager(store);manager.setWorkMemory(memory);
      expect(manager.getSession(firstId!)?.id).toBe(firstId);
      wb=new SupervisorWorkbench(workspace,manager,host,durable,undefined,memory);expect(wb.getTaskStatuses(home.id,result.taskId!)[0]?.status).toBe('saved');expect(wb.getHomeSession(home.id)?.notices?.filter(n=>n.kind==='saved')).toHaveLength(1);turn=2;
      const second=await wb.run({sessionId:home.id,prompt:'Continue same project, edit the title',selectedWorkspaceId:result.workspaceId,allowCreate:false,allowBrief:false,allowHandoff:true});
      expect(second.state,JSON.stringify(second)).toBe('review');expect(second.projectSessionId).toBe(firstId);
      expect(historySeen).toBe(true);expect(badScope).toBe(false);
      wb.review(second.taskId!,'commit');expect(store.project.clips[0].text?.string).toBe('Episode 02');
      expect(wb.getHomeSession(home.id)?.messages).toHaveLength(6);
      const sdkRoot=getDurableDataDir('FullPiSessions');const scopes=fs.readdirSync(sdkRoot);expect(scopes.filter(x=>x.startsWith('home-'))).toHaveLength(1);expect(scopes.filter(x=>x.startsWith('director-'))).toHaveLength(1);
      for(const id of scopes){const dir=path.join(sdkRoot,id),manifest=JSON.parse(fs.readFileSync(path.join(dir,'session-binding.json'),'utf8'));expect(fs.existsSync(path.join(dir,'run-intent.json'))).toBe(false);const raw=fs.readFileSync(path.join(dir,'sessions',manifest.file),'utf8');expect(raw).toContain('mock-model');expect(raw).not.toContain('fake-local-test-only');}
      expect(wb.getHomeSession(home.id)?.messages.at(-1)?.content).toContain('User committed');
    } finally{
      setFullPiWorkerForTest(undefined);store.dispose();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));
      if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;
      fs.rmSync(tmp,{force:true,recursive:true,maxRetries:5});
    }
  },60000);
});
