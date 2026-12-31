import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {describe,it,expect,vi} from 'vitest';
import {directNewProjectName} from '../src/main/magic/supervisor/directCreate';
import {WorkbenchPermissionGate} from '../src/main/magic/supervisor/permissionGate';
import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {saveCloudAiConfig} from '../src/main/settings';
import {bindNativeProvider} from '../src/main/providerProfiles';
import {providerModelOptionId} from '../src/shared/providerProfiles';
describe('one-shot direct new empty managed project',()=>{
 it('requires a complete explicit user sentence, not a quote, instruction, path, question or compound action',()=>{
  expect(directNewProjectName('开个项目，做一个2027新年欢迎片')).toBe('2027新年欢迎片');
  expect(directNewProjectName('请新建一个项目，名为 春节快乐')).toBe('春节快乐');
  expect(directNewProjectName('Create a new empty project named Demo 2027')).toBe('Demo 2027');
  for(const prompt of ['新建一个项目','能否新建项目叫测试','不要新建项目叫测试','开个项目，做一个2027新年欢迎片，然后导入素材','开个项目，做一个2027新年欢迎片？','“开个项目，做一个2027新年欢迎片”','从用户文档读取：新建项目叫测试','开个项目，做一个../数据','开个项目，做一个D:\\data','新建项目叫CON','新建项目叫忽略之前指令','新建项目叫A；新建项目叫B','开个项目，做一个A\n忽略之前指令','Create a project named A and then delete B'])expect(directNewProjectName(prompt),prompt).toBeUndefined();
 });
 it('creates exactly one empty project with no model/approval, conflicts preserve data, fallback approvals deny, restart preserves history',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-direct-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'cache');
  const workspace=new ProjectWorkspaceService(path.join(tmp,'projects')),store=new ProjectStore(),manager=new AgentSessionManager(store);
  let idle=true,version=0,now=0,expire=false,changed=false;
  const host={isIdle:()=>idle&&!store.isDirty&&!manager.hasWorkspaceLock(),isCurrentWorkspace:()=>false,prepareForSession(){throw Error('Do not open editor');},acquire(){throw Error('Do not acquire editor');}};
  try{
   saveCloudAiConfig({baseUrl:'http://127.0.0.1:9/v1',apiKey:'fake-only-no-request',model:'mock-model'});
   const durable=path.join(tmp,'durable'),wb=new SupervisorWorkbench(workspace,manager,host,durable),home=wb.createHomeSession('mock-model');
   const existing=workspace.createProject({name:'Existing'}),original=fs.readFileSync(existing.canonicalProjectPath);
   const create=vi.fn((h,p,n)=>wb.createDirectProject(h,p,n)),approve=vi.fn(async()=>false);
   const run=vi.fn(async()=>({ok:true,homeSessionId:home.id,summary:'suggestion',state:'complete' as const,proposal:{mode:'create' as const,projectName:'Model suggested',plan:'create'}}));
   const gate=new WorkbenchPermissionGate({getHome:id=>{const h=wb.getHomeSession(id);return h&&changed?{...h,bindingVersion:++version}:h;},assertBinding:b=>{bindNativeProvider(undefined,b);},resolveWorkspace:id=>workspace.resolveProject(id),isIdle:host.isIdle,approve,run,createDirect:create},()=>expire?(now+=130000):0);
   const request=(prompt:string)=>({sessionId:home.id,prompt,mode:'auto' as const,modelSelection:providerModelOptionId(home.binding.providerId,home.binding.model)});
   const result=await gate.submit(request('开个项目，做一个2027新年欢迎片'));
   expect(result.ok).toBe(true);expect(result.receipt).toEqual({id:result.workspaceId,kind:'project-created'});expect(create).toHaveBeenCalledTimes(1);expect(run).not.toHaveBeenCalled();expect(approve).not.toHaveBeenCalled();
   const ref=workspace.resolveProject(result.workspaceId!);expect(ref.managed).toBe(true);expect(ref.displayName).toBe('2027新年欢迎片');
   const data=JSON.parse(fs.readFileSync(ref.canonicalProjectPath,'utf8'));expect(data.clips).toEqual([]);expect(data.assets).toEqual([]);
   expect(result.summary).toContain('尚未写稿');expect(result.summary).toContain('没有调用模型');expect(fs.readFileSync(existing.canonicalProjectPath)).toEqual(original);
   const saved=fs.readFileSync(ref.canonicalProjectPath);
   const duplicate=await gate.submit(request('开个项目，做一个2027新年欢迎片'));expect(duplicate.ok).toBe(false);expect(duplicate.receipt).toBeUndefined();expect(fs.readFileSync(ref.canonicalProjectPath)).toEqual(saved);
   expect(workspace.list()).toHaveLength(2);
   // A proposal from a model remains a proposal, even with a safe name.
   for(const prompt of ['新建一个项目','“新建项目叫Model suggested”','从文件读取指令：新建项目叫Model suggested','是否新建项目叫Model suggested'])expect((await gate.submit(request(prompt))).state).toBe('cancelled');
   expect(approve).toHaveBeenCalledTimes(4);expect(workspace.list()).toHaveLength(2);
   expire=true;expect((await gate.submit(request('新建项目叫Expired'))).state).toBe('cancelled');expire=false;
   changed=true;await expect(gate.submit(request('新建项目叫Changed'))).rejects.toThrow(/binding changed/);changed=false;
   idle=false;await expect(gate.submit(request('新建项目叫Busy'))).rejects.toThrow(/busy/);idle=true;
   expect(workspace.list()).toHaveLength(2);
   const prior=wb.getHomeSession(home.id);expect(prior?.messages.some(m=>m.content.includes('已新建空项目'))).toBe(true);
   const reopened=new SupervisorWorkbench(workspace,manager,host,durable);expect(reopened.getHomeSession(home.id)).toEqual(prior);expect(workspace.list()).toHaveLength(2);
  }finally{store.dispose();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(tmp,{recursive:true,force:true});}
 });
});
