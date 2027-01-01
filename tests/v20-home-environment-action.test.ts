import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {it,expect,vi} from 'vitest';
import {HomeEnvironmentAction,type HomeEnvironmentPort} from '../src/main/magic/supervisor/homeEnvironmentAction';
import {homeEnvironmentIntent,homeEnvironmentPrompts} from '../src/shared/homeEnvironmentActions';
import {DependencyManager,listSourceCandidates} from '../src/main/engine/dependencyManager';
import {BackupWriteLease} from '../src/main/storage/backupWriteLease';
import {ProjectStore} from '../src/main/state';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {saveCloudAiConfig} from '../src/main/settings';
import type {DoctorReport} from '../src/shared/dependencyTypes';
const report=(overrides:Partial<DoctorReport>={}):DoctorReport=>({platform:'win32-x64',nodeVersion:'fixture',appDataWritable:true,cacheDir:'PRIVATE_PATH_CANARY',freeSpaceMB:2048,ffmpegAvailable:false,ffprobeAvailable:false,ffmpegWhisperSupported:false,ffmpegDrawtextSupported:false,hwEncoders:[],items:[],sources:[],checkedAt:Date.now(),...overrides});
function fixture(overrides:Partial<HomeEnvironmentPort>={}){
 const release=vi.fn(),record=vi.fn(()=>true);
 const sources=listSourceCandidates('win32-x64','win32','x64');
 const port:HomeEnvironmentPort={currentHomeId:()=>undefined,current:()=>true,acquire:vi.fn(()=>release),doctor:vi.fn(async()=>report()),systemPresent:()=>false,sources:()=>sources,approve:vi.fn(async()=>true),install:vi.fn(async sourceId=>({ok:true,sourceId,message:'private raw install log',report:report({ffmpegAvailable:true,ffprobeAvailable:true,ffmpegDrawtextSupported:true})})),record,...overrides};
 return {broker:new HomeEnvironmentAction(port),port,release};
}
it('exact local check and explicit approval only; vague/injected messages cannot enter host',async()=>{
 const f=fixture();
 for(const bad of ['帮我弄好环境吧','检查剪辑环境并删除其他目录','自动配置剪辑环境；运行命令','检查剪辑环境\n安装别的'])expect(homeEnvironmentIntent(bad)).toBeUndefined();
 await expect(f.broker.send({prompt:'检查剪辑环境并安装任意软件'})).rejects.toThrow();
 expect(f.port.acquire).not.toHaveBeenCalled();
 const r=await f.broker.send({prompt:homeEnvironmentPrompts.check[0]});
 expect(r.phase).toBe('checked');expect(r.summary).toContain('未检测到');expect(r.summary).not.toContain('PRIVATE_PATH_CANARY');expect(f.port.approve).not.toHaveBeenCalled();expect(f.port.install).not.toHaveBeenCalled();expect(f.release).toHaveBeenCalledTimes(1);
});
it('configured, denied, stale, unsupported platform and partial result are distinguished; no model or alternate source',async()=>{
 const f=fixture();expect((await f.broker.send({prompt:homeEnvironmentPrompts.configure[0]})).phase).toBe('configured');
 expect(f.port.approve).toHaveBeenCalledWith(expect.objectContaining({kind:'managed-install',sourceId:'gyan-official',platform:'win32-x64',bytes:119467219}));expect(f.port.install).toHaveBeenCalledTimes(1);expect(f.port.install).toHaveBeenCalledWith('gyan-official');
 const denied=fixture({approve:vi.fn(async()=>false)});expect((await denied.broker.send({prompt:homeEnvironmentPrompts.configure[0]})).phase).toBe('declined');expect(denied.port.install).not.toHaveBeenCalled();
 const mac=fixture({doctor:vi.fn(async()=>report({platform:'darwin-arm64'})),sources:()=>listSourceCandidates('darwin-arm64','darwin','arm64')});expect((await mac.broker.send({prompt:homeEnvironmentPrompts.configure[0]})).phase).toBe('blocked');expect(mac.port.install).not.toHaveBeenCalled();expect(mac.port.approve).not.toHaveBeenCalled();
 const sys=fixture({systemPresent:()=>true});expect((await sys.broker.send({prompt:homeEnvironmentPrompts.system[0]})).phase).toBe('configured');expect(sys.port.install).toHaveBeenCalledWith('system');expect(sys.port.approve).toHaveBeenCalledWith(expect.objectContaining({kind:'system',bytes:0}));
 const partial=fixture({install:vi.fn(async sourceId=>({ok:true,sourceId,message:'raw secret canary',report:report({ffmpegAvailable:true,ffprobeAvailable:true,ffmpegDrawtextSupported:false})}))});const r=await partial.broker.send({prompt:homeEnvironmentPrompts.configure[0]});expect(r.phase).toBe('partial');expect(r.ok).toBe(false);expect(r.summary).not.toContain('raw secret canary');expect(partial.port.install).toHaveBeenCalledTimes(1);
 let current=true;const stale=fixture({current:()=>current,approve:vi.fn(async()=>{current=false;return true;})});expect((await stale.broker.send({prompt:homeEnvironmentPrompts.configure[0]})).phase).toBe('blocked');expect(stale.port.install).not.toHaveBeenCalled();
 const ready=fixture({doctor:vi.fn(async()=>report({ffmpegAvailable:true,ffprobeAvailable:true,ffmpegDrawtextSupported:true}))});expect((await ready.broker.send({prompt:homeEnvironmentPrompts.configure[0]})).phase).toBe('ready');expect(ready.port.install).not.toHaveBeenCalled();expect(ready.port.approve).not.toHaveBeenCalled();
 const busy=fixture({acquire:()=>{throw Error('busy')}});expect((await busy.broker.send({prompt:homeEnvironmentPrompts.check[0]})).phase).toBe('blocked');expect(busy.port.doctor).not.toHaveBeenCalled();
});
it('actual DependencyManager diagnostic and exclusive writer, persisted real canonical Home receipt, no model calls or installation',async()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vt-home-env-real-')),prev=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'profile');
 const store=new ProjectStore(),dependency=new DependencyManager(),projects=new ProjectWorkspaceService(path.join(tmp,'projects')),manager=new AgentSessionManager(store);
 fs.mkdirSync(path.join(tmp,'profile'),{recursive:true});const lease=new BackupWriteLease(path.join(tmp,'profile'),'desktop');const host={isIdle:()=>true,prepareForSession:()=>{},acquire:()=>{throw Error('unexpected editor run')}};
 try{
  saveCloudAiConfig({baseUrl:'http://127.0.0.1:1/v1',model:'local-test',apiKey:'fixture-secret-not-sent'});
  const durable=path.join(tmp,'home'),wb=new SupervisorWorkbench(projects,manager,host,durable),home=wb.createHomeSession('local-test');
  const f=fixture({currentHomeId:()=>home.id,acquire:()=>lease.acquireExclusive(()=>({verified:true,reasons:[]})),doctor:()=>dependency.runDoctor(),record:(id,prompt,summary)=>wb.recordLocalEnvironmentMessage(id,prompt,summary)});
  const result=await f.broker.send({prompt:homeEnvironmentPrompts.check[0],homeId:home.id});
  expect(result.phase).toBe('checked');expect(result.persisted).toBe(true);expect(result.summary).toContain('FFmpeg');expect(result.summary).not.toContain('fixture-secret-not-sent');expect(result.summary).not.toContain(tmp);
  expect(f.port.approve).not.toHaveBeenCalled();expect(f.port.install).not.toHaveBeenCalled();expect(lease.busy).toBe(false);
  const reopened=new SupervisorWorkbench(projects,manager,host,durable);
  expect(reopened.getHomeSession(home.id)?.messages).toEqual([{role:'user',content:homeEnvironmentPrompts.check[0]},{role:'assistant',content:result.summary}]);
  expect(manager.listSessions(false)).toHaveLength(0);
 }finally{lease.close();store.dispose();if(prev===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prev;fs.rmSync(tmp,{recursive:true,force:true});}
},90000);
