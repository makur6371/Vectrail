import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {describe,it,expect} from 'vitest';
import {directWorkspaceRenameIntent} from '../src/main/magic/supervisor/directRename';
import {resolveWorkspaceRenameTarget} from '../src/main/magic/supervisor/workspaceInventory';
import {ProjectWorkspaceService} from '../src/main/projectWorkspace';
import {ProjectStore} from '../src/main/state';
import {AgentSessionManager} from '../src/main/magic/agentSessionManager';
import {SupervisorWorkbench} from '../src/main/magic/supervisor/workbench';
import {WorkbenchPermissionGate,type WorkbenchApprovalCard} from '../src/main/magic/supervisor/permissionGate';
import {saveCloudAiConfig} from '../src/main/settings';import {bindNativeProvider} from '../src/main/providerProfiles';import {providerModelOptionId} from '../src/shared/providerProfiles';

describe('Small V explicit user rename through native approval and real workspace service',()=>{
 it('strictly accepts one complete rename instruction, not quoted/compound/question/traversal',()=>{
  expect(directWorkspaceRenameIntent('把项目科技口播改名为科技口播 V2')).toEqual({oldName:'科技口播',newName:'科技口播 V2'});
  expect(directWorkspaceRenameIntent('please rename project First Cut to Final Cut.')).toEqual({oldName:'First Cut',newName:'Final Cut'});
  for(const prompt of ['“把项目A改名为B”','如果把项目A改名为B','把项目A改名为../B','把项目A改名为B然后删除素材','将项目A改名为CON','把项目A改名为B？','把项目A改名为B\n改另一个','rename project A to B and then delete files'])expect(directWorkspaceRenameIntent(prompt)).toBeUndefined();
 });
 it('native approval is exact, denies/cancels unchanged, stale scope fails, successful name verified and retained in Home history without model or timeline mutation',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-smallv-rename-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(tmp,'profile');
  const workspace=new ProjectWorkspaceService(path.join(tmp,'projects')),store=new ProjectStore(),manager=new AgentSessionManager(store);
  try{
   const source=workspace.createProject({name:'科技口播'}),other=workspace.createProject({name:'Second'}),src=path.join(source.folders!.assets,'shot.mp4');fs.writeFileSync(src,'unchanged media');store.openFromFile(source.canonicalProjectPath);
   saveCloudAiConfig({baseUrl:'http://127.0.0.1:32123/v1',model:'mock-model',apiKey:'fake-local-only'});
   let modelCalls=0,renames=0,dispatch=0,allow=false,mutateDuringApproval=false;const cards:WorkbenchApprovalCard[]=[];
   const host={isIdle:()=>!store.isDirty,prepareForSession:()=>{dispatch++;throw Error('no director');},acquire:()=>{dispatch++;throw Error('no project edit');}};
   const root=path.join(tmp,'wb'),wb=new SupervisorWorkbench(workspace,manager,host,root),home=wb.createHomeSession('mock-model');
   const gate=new WorkbenchPermissionGate({getHome:id=>wb.getHomeSession(id),assertBinding:b=>{bindNativeProvider(undefined,b);},resolveWorkspace:id=>workspace.resolveProject(id),isIdle:()=>!wb.isBusy()&&!store.isDirty,
    resolveRenameTarget:name=>resolveWorkspaceRenameTarget(workspace,name),
    approve:async card=>{cards.push(card);if(mutateDuringApproval){workspace.renameProject({workspaceId:source.workspaceId,name:'外部更名',expectedRevision:source.revision});}return allow;},
    renameDirect:(h,p,g)=>{renames++;return wb.renameDirectProject(h,p,g,()=>{expect(store.isDirty).toBe(false);},ref=>{if(store.filePath===ref.canonicalProjectPath)store.adoptWorkspaceMetadata({id:ref.workspaceId,name:ref.displayName,layoutVersion:1});});},
    run:async()=>{modelCalls++;throw Error('Unexpected model request');}});
   const prompt='把项目科技口播改名为科技口播 V2',input={sessionId:home.id,prompt,mode:'auto' as const,modelSelection:providerModelOptionId(home.binding.providerId,home.binding.model)};
   const original=fs.readFileSync(source.canonicalProjectPath,'utf8'),otherBefore=fs.readFileSync(other.canonicalProjectPath,'utf8');
   const denied=await gate.submit(input);expect(denied.state).toBe('cancelled');expect(renames).toBe(0);expect(fs.readFileSync(source.canonicalProjectPath,'utf8')).toBe(original);
   expect(cards[0]).toMatchObject({scope:'rename',projectName:'科技口播',renameTo:'科技口播 V2',workspaceId:source.workspaceId,revision:source.revision});
   allow=true;mutateDuringApproval=true;
   await expect(gate.submit(input)).rejects.toThrow(/changed before rename approval/);expect(renames).toBe(0);expect(workspace.resolveProject(source.workspaceId).displayName).toBe('外部更名');
   // Restore the fixture to the expected old name by its actual current revision.
   const restored=workspace.renameProject({workspaceId:source.workspaceId,name:'科技口播',expectedRevision:workspace.resolveProject(source.workspaceId).revision});store.adoptWorkspaceMetadata({id:source.workspaceId,name:restored.displayName,layoutVersion:1});
   mutateDuringApproval=false;const result=await gate.submit(input);
   expect(result).toMatchObject({ok:true,state:'complete',workspaceId:source.workspaceId,receipt:{kind:'project-renamed',id:source.workspaceId}});expect(renames).toBe(1);expect(store.title).toBe('科技口播 V2');expect(store.isDirty).toBe(false);
   const verified=workspace.resolveProject(source.workspaceId);expect(verified).toMatchObject({workspaceId:source.workspaceId,displayName:'科技口播 V2',canonicalProjectPath:source.canonicalProjectPath,rootPath:source.rootPath});
   const a=JSON.parse(original),b=JSON.parse(fs.readFileSync(source.canonicalProjectPath,'utf8'));delete a.workspace.name;delete b.workspace.name;expect(b).toEqual(a);
   expect(fs.readFileSync(src,'utf8')).toBe('unchanged media');expect(fs.readFileSync(other.canonicalProjectPath,'utf8')).toBe(otherBefore);expect(dispatch).toBe(0);expect(modelCalls).toBe(0);
   const persisted=new SupervisorWorkbench(workspace,manager,host,root).getHomeSession(home.id);expect(persisted?.messages.at(-1)?.content).toContain('科技口播 V2');
   expect(()=>resolveWorkspaceRenameTarget(workspace,'missing project')).toThrow(/unique/);
  }finally{store.dispose();if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(tmp,{recursive:true,force:true});}
 });
});
