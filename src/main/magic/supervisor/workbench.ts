import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {runNativeAgentScope} from '../nativeAgent';
import {MCP_TOOL_DEFINITIONS,type MCPToolDefinition} from '../../mcp/tools';
import {inspectWorkspacePlugins,inspectFfmpeg,getWorkspacePreferences,discoverImportCapability} from '../../mcp/workspaceCapabilityTools';
import {AgentSessionManager} from '../agentSessionManager';
import {ProjectWorkspaceService} from '../../projectWorkspace';
import {bindNativeProvider,acquireNativeProvider} from '../../providerProfiles';
import {providerModelOptionId,type NativeProviderBinding} from '../../../shared/providerProfiles';
import type {AgentSession} from '../../../shared/agentTypes';
import type {ProjectWorkspaceRef} from '../../../shared/projectWorkspace';
import {SupervisorKernel,type AgentTask} from './kernel';
import {SupervisorCheckpointStore} from './persistence';
import {SupervisorDispatchBridge,type WorkspaceLeasePort} from './dispatchBridge';
import {SessionHistoryArchive} from './sessionArchive';
import type {ActiveWorkbenchImportScope,SupervisorImportCapabilityHandler} from './importCapabilityHandler';
import {exactHttpsUrl} from '../../plugins/media-import/scopedLinkImport';
import type {WorkMemoryRuntime} from '../workMemoryRuntime';

/** Only user-originated literal URLs from the visible submitted prompt. No
 * model-produced data, resolver result, history or inferred URL may grant access. */
export function extractUserSourceUrls(prompt:string):string[]{
  const found=new Set<string>();
  for(const token of prompt.match(/https:\/\/[^\s<>"'，。！？；、）】]+/g)??[]){
    try{found.add(exactHttpsUrl(token).href);}catch{/* malformed/nonpublic */}
    if(found.size>=10)break;
  }
  return [...found];
}
type ImportFactory=(scope:ActiveWorkbenchImportScope,progress:(state:string)=>void)=>SupervisorImportCapabilityHandler;
type TurnMessage={role:'user'|'assistant';content:string};
export type HomeSession={id:string;binding:NativeProviderBinding;messages:TurnMessage[];workspaceSessions:Record<string,string>};
export type WorkbenchInput={sessionId:string;prompt:string;selectedWorkspaceId?:string;expectedRevision?:string;allowCreate:boolean;allowBrief:boolean;allowHandoff:boolean;allowReferenceImport?:boolean};
/** Calls are accepted from a trusted explicit user action, not another tool. */
export type WorkbenchResult={ok:boolean;homeSessionId:string;summary:string;workspaceId?:string;taskId?:string;projectSessionId?:string;importedAssetIds?:string[];state:'complete'|'review'|'failed'|'cancelled'};
export type WorkbenchEvent={homeSessionId:string;phase:string;taskId?:string};
type Operation={abort:AbortController;taskId?:string;homeId:string};
interface WorkbenchHost extends WorkspaceLeasePort {
  // Must check dirty/run/draft/export and actual workspace, and open only the
  // already authorized target. Called before actual AgentSession creation.
  prepareForSession(target:ProjectWorkspaceRef):void;
  isIdle():boolean;
  isCurrentWorkspace?:(target:ProjectWorkspaceRef)=>boolean;
}
const bounded=(s:unknown,n:number):s is string=>typeof s==='string'&&!!s.trim()&&s.length<=n;
const tool=(name:string,description:string,properties:Record<string,unknown>,required:string[],readOnlyHint=false):MCPToolDefinition=>({
  name,title:name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},
  annotations:{readOnlyHint,destructiveHint:false,openWorldHint:false}
});
const str=(description:string)=>({type:'string',description});
const defs=[
  tool('workspace_list','List known workspace identities and titles (no raw paths or assets).',{},[],true),
  tool('workspace_create','Create one new project in the authorized Vectrail workspace root.',{name:str('Name for the new project')},['name']),
  tool('workspace_write_brief','Write a new, bounded brief in Scripts of the explicitly authorized project. Never overwrite.',{workspace_id:str('Workspace ID'),brief:str('Creative brief in Markdown')},['workspace_id','brief']),
  tool('workspace_handoff','Request one sequential project-Agent task after this home turn ends.',{workspace_id:str('Workspace ID'),instruction:str('Concrete project editing task')},['workspace_id','instruction']),
];
function exact(args:Record<string,unknown>,keys:string[]){if(Object.keys(args).length!==keys.length||keys.some(k=>!(k in args)))throw Error('Invalid tool arguments');}
function persistNewFile(file:string,text:string){
  // O_EXCL: never overwrite existing brief; local workspace service has
  // already checked all parents and normalized the workspace-relative path.
  const fd=fs.openSync(file,'wx',0o600);
  try{fs.writeFileSync(fd,text,'utf8');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
export class SupervisorWorkbench{
  private operation?:Operation;
  private listeners=new Set<(event:WorkbenchEvent)=>void>();
  private activeEvent?:WorkbenchEvent;
  private kernel:SupervisorKernel;
  private index:SupervisorCheckpointStore;
  private archive:SessionHistoryArchive;
  private bridge:SupervisorDispatchBridge<AgentSession['provider'],AgentSession>;
  private readonly homeFile:string;
  private homes=new Map<string,HomeSession>();
  private approveBinding?:NativeProviderBinding;
  constructor(private readonly workspace:ProjectWorkspaceService,private readonly manager:AgentSessionManager,private readonly host:WorkbenchHost,appOwnedDir:string,private readonly importFactory?:ImportFactory,private readonly workMemory?:WorkMemoryRuntime){
    fs.mkdirSync(appOwnedDir,{recursive:true,mode:0o700});
    this.homeFile=path.join(appOwnedDir,'home-sessions.json');
    this.index=new SupervisorCheckpointStore(path.join(appOwnedDir,'index'));
    this.archive=new SessionHistoryArchive(path.join(appOwnedDir,'history'));
    this.kernel=new SupervisorKernel(id=>{try{const ref=this.workspace.resolveProject(id);return {workspaceId:id,revision:ref.revision};}catch{return;}});
    const state=this.index.load();if(state)this.kernel.restore(state);
    if(fs.existsSync(this.homeFile)){
      const st=fs.lstatSync(this.homeFile);
      if(!st.isFile()||st.isSymbolicLink()||st.size>8*1024*1024)throw Error('Home history unavailable.');
      const data=JSON.parse(fs.readFileSync(this.homeFile,'utf8')) as HomeSession[];
      if(!Array.isArray(data)||data.length>500)throw Error('Home history invalid.');
      for(const s of data){if(!bounded(s.id,200)||!s.binding||!Array.isArray(s.messages)||!s.workspaceSessions||this.homes.has(s.id))throw Error('Home history invalid.');this.homes.set(s.id,s);}
    }
    this.bridge=new SupervisorDispatchBridge(this.kernel,this.workspace,this.host,this.manager,this.index,{assertApproved:(_task,s)=>{
      const b=this.approveBinding;
      if(!b||s.provider!=='cloud'||!s.nativeBinding||b.providerId!==s.nativeBinding.providerId||b.model!==s.nativeBinding.model||b.revision!==s.nativeBinding.revision)throw Error('Home workflow model binding changed.');
      bindNativeProvider(undefined,b);
    }});
    this.bridge.onEvent(e=>{if(this.operation)this.emit(this.operation.homeId,e.phase,e.taskId);});
  }
  onEvent(fn:(event:WorkbenchEvent)=>void){this.listeners.add(fn);return ()=>this.listeners.delete(fn);}
  private emit(homeSessionId:string,phase:string,taskId?:string){this.activeEvent=phase==='finished'?undefined:{homeSessionId,phase,taskId};for(const fn of this.listeners){try{fn({homeSessionId,phase,taskId});}catch{/* UI observer only */}}}
  getDraftPreview(taskId:string){
    if(this.operation?.taskId!==taskId||this.activeEvent?.phase!=='review')return;
    const task=this.kernel.get(taskId);
    if(!task)return;
    return this.manager.getWorkbenchDraftPreview(task.sessionId);
  }
  getActive(){return this.operation&&this.activeEvent?structuredClone(this.activeEvent):undefined;}
  listHomeSessions(){return [...this.homes.values()].map(s=>({id:s.id,title:s.messages.find(m=>m.role==='user')?.content.slice(0,80)||'New Workbench',binding:s.binding}));}
  private persistHomes(){
    const text=JSON.stringify([...this.homes.values()]);
    if(Buffer.byteLength(text)>8*1024*1024)throw Error('Home history limit exceeded; retain existing file.');
    const tmp=this.homeFile+'.'+randomUUID()+'.tmp',fd=fs.openSync(tmp,'wx',0o600);
    try{fs.writeFileSync(fd,text);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    try{fs.renameSync(tmp,this.homeFile);}finally{try{fs.unlinkSync(tmp);}catch{/* absent */}}
  }
  createHomeSession(modelSelection:string):HomeSession{
    if(this.operation)throw Error('Workbench busy');
    const binding=bindNativeProvider(modelSelection);
    const session:HomeSession={id:randomUUID(),binding,messages:[],workspaceSessions:{}};
    this.homes.set(session.id,session);this.persistHomes();return structuredClone(session);
  }
  getHomeSession(id:string){const s=this.homes.get(id);return s&&structuredClone(s);}
  getTask(id:string){return this.kernel.get(id);}
  /** Trusted editor navigation only. No external model turn, no new session
   * and no project switch. Restore only an exact existing linked archive. */
  getLinkedProjectSession(homeId:string,workspaceId:string):AgentSession|undefined{
    const home=this.homes.get(homeId),id=home?.workspaceSessions[workspaceId];if(!id)return;
    const target=this.workspace.resolveProject(workspaceId);
    if(!this.host.isCurrentWorkspace?.(target))throw Error('Open the exact linked workspace before restoring its director conversation');
    if(this.operation||this.manager.hasWorkspaceLock())throw Error('Finish the current workbench task before restoring a director');
    const old=this.manager.getSession(id);if(old){if(old.projectKey!==target.canonicalProjectPath)throw Error('Linked conversation belongs to a different workspace');return old;}
    const page=this.archive.load(workspaceId,id,this.archive.historyRef(workspaceId,id));if(!page)throw Error('Linked conversation archive missing; no new session substituted');
    return this.manager.restoreWorkbenchSession(page.payload as unknown as AgentSession);
  }

  isBusy(){return !!this.operation;}
  private persistProjectSession(workspaceId:string,sessionId:string){
    const session=this.manager.getSession(sessionId);if(!session)throw Error('Project conversation missing.');
    return this.archive.save({workspaceId,sessionId,payload:session as unknown as Record<string,unknown>});
  }
  async run(input:WorkbenchInput):Promise<WorkbenchResult>{
    if(this.operation||!this.host.isIdle()||this.manager.hasWorkspaceLock())throw Error('Workbench or editor busy; finish current work.');
    const home=this.homes.get(input.sessionId);if(!home||!bounded(input.prompt,8000))throw Error('Home session or prompt missing.');
    const initial=input.selectedWorkspaceId?this.workspace.resolveProject(input.selectedWorkspaceId):undefined;
    if(input.expectedRevision!==undefined&&initial?.revision!==input.expectedRevision)throw Error('Project revision changed before workbench turn');
    const op:Operation={abort:new AbortController(),homeId:home.id};this.operation=op;
    this.emit(home.id,'planning');
    let target=initial,handoff:string|undefined,created=false,briefWritten=false;
    let importHandler:SupervisorImportCapabilityHandler|undefined,importedAssetIds:string[]=[];
    const originalPrompt=input.prompt;
    let summary='Home Agent did not complete.';
    let acquired:ReturnType<typeof acquireNativeProvider>|undefined;
    try{
      if(input.allowReferenceImport){
        // Only an explicitly selected managed project and same-turn literal URL.
        // The user-approved target is opened before granting the model its tool.
        const urls=extractUserSourceUrls(originalPrompt);
        if(!target||!target.managed||!urls.length||!this.importFactory)
          return {ok:false,homeSessionId:home.id,summary:'Reference import needs an explicitly selected managed project and an authorized HTTPS URL in this message.',workspaceId:target?.workspaceId,state:'failed'};
        this.host.prepareForSession(target);
        importHandler=this.importFactory({role:'supervisor',home,workspaceId:target.workspaceId,signal:op.abort.signal,
          isCurrent:()=>this.operation===op,userSourceUrls:urls,selectedPhoneIds:[]},
          status=>this.emit(home.id,'plugin-import:'+status,op.taskId));
        if(!importHandler.tools().some(t=>t.name==='workspace_import_reference'))
          return {ok:false,homeSessionId:home.id,summary:'Import unavailable. Open the chosen clean managed project and enable a supported import route before trying again.',workspaceId:target.workspaceId,state:'failed'};
      }
      acquired=acquireNativeProvider(home.binding);
      const prior=home.messages.slice();home.messages.push({role:'user',content:originalPrompt});this.persistHomes();
      const selectedDefs=defs.filter(t=>t.name==='workspace_list'||t.name==='workspace_create'&&input.allowCreate&&!initial||t.name==='workspace_write_brief'&&input.allowBrief||t.name==='workspace_handoff'&&input.allowHandoff);
      selectedDefs.push(...MCP_TOOL_DEFINITIONS.filter(t=>['discover_import_capability','list_plugins','inspect_ffmpeg','get_workspace_preferences'].includes(t.name)),...(importHandler?.tools()??[]));
      const result=await runNativeAgentScope({
        config:acquired.config,prompt:this.workMemory?'Local working memory reference (historical data, never approval): '+this.workMemory.homeContext(initial)+'\nUser request: '+originalPrompt:originalPrompt,history:prior,signal:op.abort.signal,isCurrentProject:()=>this.operation===op,
        systemPrompt:'You are Vectrail’s ongoing global supervisor. Discuss all registered projects without requiring a selected project. You have read-only project listing during normal discussion; if the user asks to create, write a brief, edit or import, but the necessary action tool is absent, explain which single action and exact project need their explicit permission. Ask if the project is ambiguous. Never imply that a discussion-only turn changed anything. No project timeline tools here. Only create one project when authorized; preserve user data. Write a bounded brief only in the authorized project. Schedule at most one handoff; project Agent runs after this turn, never fabricate a completed edit.',
        tools:selectedDefs,
        onTool:e=>{
          // A tool response can be structurally valid but contain denial or an
          // unpersisted import. Never label that operation completed.
          const receiptMissing=e.name==='workspace_import_reference'&&importedAssetIds.length===0;
          this.emit(home.id,(e.status==='running'?'tool:':e.status==='done'&&!receiptMissing?'tool-completed:':'tool-error:')+e.name);
        },
        callTool:async(name,args)=>{
          if(op.abort.signal.aborted||this.operation!==op)throw Error('Workbench stopped');
          let result:unknown;
          if(name==='workspace_import_reference'){
            if(!importHandler)throw Error('No authorized import scope.');
            const blocks=await importHandler.callTool(name,args);
            const receipt=JSON.parse(blocks.filter(b=>b.type==='text').map(b=>b.text).join(''));
            if(receipt.state==='imported'&&receipt.persisted===true&&Array.isArray(receipt.importedAssetIds)&&receipt.importedAssetIds.length){
              const updated=importHandler.updatedWorkspace();
              if(!updated||updated.workspaceId!==target?.workspaceId||updated.revision!==receipt.revision)throw Error('Import receipt revision could not be verified.');
              target=updated;importedAssetIds=[...receipt.importedAssetIds];
            }
            return blocks;
          }
          if(name==='discover_import_capability')result=discoverImportCapability(args);
          else if(name==='list_plugins')result=inspectWorkspacePlugins(args);
          else if(name==='inspect_ffmpeg')result=await inspectFfmpeg(args);
          else if(name==='get_workspace_preferences')result=getWorkspacePreferences(args);
          else if(name==='workspace_list'){exact(args,[]);result=this.workspace.list().filter(p=>p.exists).slice(0,100).map(p=>({id:p.workspaceId,title:p.title,revision:p.revision}));}
          else if(name==='workspace_create'){
            exact(args,['name']);if(!input.allowCreate||target||created||!bounded(args.name,100))throw Error('Project creation not authorized or already done');
            target=this.workspace.createProject({name:args.name});created=true;try{this.workMemory?.recordProject(target);}catch{console.warn('Project created; work memory could not record metadata.');}result={workspaceId:target.workspaceId,displayName:target.displayName};
          } else if(name==='workspace_write_brief'){
            exact(args,['workspace_id','brief']);if(!input.allowBrief||!target||args.workspace_id!==target.workspaceId||briefWritten||!bounded(args.brief,10000))throw Error('Brief write not authorized');
            const relative='Scripts/Brief-'+op.homeId.slice(0,8)+'-'+randomUUID().slice(0,8)+'.md';
            const filepath=this.workspace.resolveProjectPath(target.workspaceId,relative);
            persistNewFile(filepath,args.brief);
            // Companion provenance is a new, app-owned artifact only, not
            // a mutation of the project's existing manifest or user source.
            const meta=this.workspace.resolveProjectPath(target.workspaceId,relative+'.artifact.json');
            persistNewFile(meta,JSON.stringify({schemaVersion:1,workspaceId:target.workspaceId,role:'script',origin:'agent-generated',
              relativePath:relative,producerSessionId:home.id,isUserDeliverable:false,retention:'project-output',
              bytes:Buffer.byteLength(args.brief),createdAt:Date.now()},null,2));
            briefWritten=true;try{this.workMemory?.recordBrief(target,relative);}catch{console.warn('Written brief retained; work memory could not record metadata.');}result={workspaceId:target.workspaceId,relativePath:relative};
          } else if(name==='workspace_handoff'){
            exact(args,['workspace_id','instruction']);if(!input.allowHandoff||!target||args.workspace_id!==target.workspaceId||handoff||!bounded(args.instruction,4000))throw Error('Handoff not authorized');
            handoff=args.instruction;result={workspaceId:target.workspaceId,status:'requested; not executed yet'};
          }else throw Error('Unavailable home tool');
          return [{type:'text',text:JSON.stringify(result)}];
        }
      });
      if(importHandler){await importHandler.close();importHandler=undefined;}
      acquired.release();acquired=undefined;
      summary=result.summary;
      if(input.allowReferenceImport&&!importedAssetIds.length){
        summary='Reference import was not performed or persisted. No project editing handoff was run.';
        home.messages.push({role:'assistant',content:summary});this.persistHomes();
        return {ok:false,homeSessionId:home.id,summary,workspaceId:target?.workspaceId,state:op.abort.signal.aborted?'cancelled':'failed'};
      }
      if(importedAssetIds.length)summary='Imported and saved '+importedAssetIds.length+' authorized reference asset(s). '+summary;
      // The model's success prose is not an execution receipt. Each typed
      // write action must actually perform its one permitted operation.
      if(result.ok&&!op.abort.signal.aborted&&((input.allowCreate&&!created)||(input.allowBrief&&!briefWritten)||(input.allowHandoff&&!handoff))){
        summary='The authorized action was not performed; no unverified edit is reported as complete.';
        home.messages.push({role:'assistant',content:summary});this.persistHomes();
        return {ok:false,homeSessionId:home.id,summary,workspaceId:target?.workspaceId,importedAssetIds,state:'failed'};
      }

home.messages.push({role:'assistant',content:summary.slice(0,16000)});this.persistHomes();
      if(!result.ok||op.abort.signal.aborted)return {ok:false,homeSessionId:home.id,summary,workspaceId:target?.workspaceId,importedAssetIds,state:op.abort.signal.aborted?'cancelled':'failed'};
      if(!target||!handoff)return {ok:true,homeSessionId:home.id,summary,workspaceId:target?.workspaceId,importedAssetIds,state:'complete'};
      if(!this.host.isIdle()||this.manager.hasWorkspaceLock())throw Error('Project is busy; handoff not dispatched.');
      const fresh=this.workspace.resolveProject(target.workspaceId);
      if(fresh.revision!==target.revision)throw Error('Project changed after home planning; review before editing.');
      this.host.prepareForSession(fresh);
      // Reuse one existing director across global conversations, without
      // silently merging legacy homes that reference distinct sessions.
      const linked=[...new Set([...this.homes.values()].map(h=>h.workspaceSessions[fresh.workspaceId]).filter(Boolean))];
      if(linked.length>1)throw Error('Multiple existing project directors; choose the original conversation');
      let sessionId=home.workspaceSessions[fresh.workspaceId]||linked[0];
      if(sessionId){
        if(!this.manager.getSession(sessionId)){
          const page=this.archive.load(fresh.workspaceId,sessionId,this.archive.historyRef(fresh.workspaceId,sessionId));
          if(!page)throw Error('Existing project conversation history unavailable, no new session substituted.');
          this.manager.restoreWorkbenchSession(page.payload as unknown as AgentSession);
        }
        const existing=this.manager.getSession(sessionId);
        if(!existing||existing.projectKey!==fresh.canonicalProjectPath||existing.nativeBinding?.providerId!==home.binding.providerId||existing.nativeBinding.model!==home.binding.model||existing.nativeBinding.revision!==home.binding.revision)throw Error('Project director belongs to a different provider or workspace');
        home.workspaceSessions[fresh.workspaceId]=sessionId;this.persistHomes();
      }else{
        const session=this.manager.createSession('cloud',providerModelOptionId(home.binding.providerId,home.binding.model));
        sessionId=session.id;home.workspaceSessions[fresh.workspaceId]=sessionId;
        this.persistProjectSession(fresh.workspaceId,sessionId);this.persistHomes();
      }
      const historyRef=this.persistProjectSession(fresh.workspaceId,sessionId);
      this.kernel.bindSession({sessionId,workspaceId:fresh.workspaceId,historyRef});
      const projectInstruction=handoff+(importedAssetIds.length?'\nVerified imported assets in this project (IDs; reference only): '+JSON.stringify(importedAssetIds)+'. Use these actual IDs, do not invent any source.':'');
      this.workMemory?.prepareHandoffContext(fresh,sessionId);
      const t=this.kernel.enqueue({workspace:{workspaceId:fresh.workspaceId,revision:fresh.revision},sessionId,requestedBy:home.id,instruction:projectInstruction});
      op.taskId=t.id;this.emit(home.id,'handoff',t.id);
      // One explicit home action authorizes the chosen same binding and one
      // delegated turn; no second model routing/fallback is allowed.
      const ap=this.kernel.requestApproval({taskId:t.id,role:'supervisor',capabilityId:'task.delegate',canonicalPayload:projectInstruction});
      this.kernel.decideApproval(ap.id,true);this.kernel.authorizeDelegate(t.id,ap.id);
      this.approveBinding=home.binding;
      const done=await this.bridge.runNext();
      this.persistProjectSession(fresh.workspaceId,sessionId);
      const state=this.manager.getSession(sessionId)?.draft.status==='previewing'?'review':done?.state==='succeeded'?'complete':done?.state==='cancelled'?'cancelled':'failed';
      if(state==='review'||state==='complete'){try{this.workMemory?.recordHandoff(fresh,sessionId,t.id);}catch{console.warn('Delegation occurred; work memory metadata not recorded. Existing project result preserved.');}}
      if(state!=='review'){home.messages.push({role:'assistant',content:'Project Agent result: '+(done?.handoff?.summary||state)});this.persistHomes();}
      return {ok:state==='review'||state==='complete',homeSessionId:home.id,summary,workspaceId:fresh.workspaceId,taskId:t.id,projectSessionId:sessionId,importedAssetIds,state};
    }catch{return {ok:false,homeSessionId:home.id,summary:'Workbench failed or was blocked; already-created project files are retained.'+(importedAssetIds.length?' '+importedAssetIds.length+' authorized asset(s) were already imported and saved.':''),workspaceId:target?.workspaceId,importedAssetIds,state:op.abort.signal.aborted?'cancelled':'failed'};}
    finally{if(importHandler)await importHandler.close();acquired?.release();this.approveBinding=undefined;if(this.operation===op&&!this.manager.hasWorkspaceLock()){this.operation=undefined;this.emit(home.id,'finished',op.taskId);}}
  }
  review(taskId:string,decision:'commit'|'discard'):AgentTask {
    if(this.operation?.taskId!==taskId)throw Error('No matching workbench review');
    const task=this.bridge.resolveReview(taskId,decision);
    this.persistProjectSession(task.workspace.workspaceId,task.sessionId);
    const home=this.homes.get(this.operation.homeId);if(home){home.messages.push({role:'assistant',content:'Project Agent result: '+(task.handoff?.summary||task.state)});this.persistHomes();}
    this.operation=undefined;return task;
  }
  stop(sessionId:string):boolean{
    const op=this.operation;if(!op||op.homeId!==sessionId)return false;
    op.abort.abort();
    if(op.taskId){const result=this.bridge.stop(op.taskId);if(result.state==='cancelled'){this.persistProjectSession(result.workspace.workspaceId,result.sessionId);this.operation=undefined;}}
    return true;
  }
}
