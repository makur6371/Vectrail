/** Host-side Workbench tool adapter. Never expose the approval callback or
 * operation authorization API to a model/renderer-provided function.
 * Compose with an active authenticated home turn; never use in project drafts. */
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import type {MCPContentBlock,MCPToolDefinition} from '../../mcp/tools';
import type {ProjectWorkspaceService} from '../../projectWorkspace';
import type {ProjectWorkspaceRef} from '../../../shared/projectWorkspace';
import type {ProjectStore} from '../../state';
import type {MediaImportService} from '../../plugins/media-import/service';
import type {IosImportPlugin} from '../../plugins/ios-import/service';
import type {WorkspaceGuard,WorkspaceLeasePort} from './dispatchBridge';
import type {HomeSession} from './workbench';
import {capabilityFor} from './capabilities';
import {ImportCapabilityBridge,type ImportReceipt,type ImportOwner} from '../../plugins/importCapabilityBridge';
import {exactHttpsUrl,type ScopedLinkImportService,type ScopedLinkWorkspace,type ScopedLinkStatus,type LinkApproval} from '../../plugins/media-import/scopedLinkImport';

export type ImportApprovalCard =
 {kind:'reference-resolve'|'reference-download';request:Readonly<LinkApproval>;projectName:string;requiresSave:true}
 | {kind:'phone-staged-import';operationId:string;sessionId:string;workspaceId:string;projectName:string;selectedIds:readonly string[];requiresSave:true};
export interface ActiveWorkbenchImportScope {
  role:'supervisor'|'project';home:Pick<HomeSession,'id'>;workspaceId:string;signal:AbortSignal;isCurrent:()=>boolean;
  /** URLs explicitly supplied by user in same home turn; not invented/extracted by model. */
  userSourceUrls:readonly string[];
  /** Already copied IDs from trusted device UI selection, never from model args. */
  selectedPhoneIds:readonly string[];
}
export interface ImportCapabilityHost extends WorkspaceLeasePort {
  isIdle():boolean;
  /** Must show actual card and wait for real user selection. Approval must NOT be
   * inferred from model output or existing generic Run Workbench confirmation. */
  approve(card:Readonly<ImportApprovalCard>):Promise<boolean>;
  progress?(event:{homeSessionId:string;workspaceId:string;phase:'plugin-import';status:ScopedLinkStatus|ImportReceipt}):void;
}
interface LinkFactory {create(getWorkspace:()=>ScopedLinkWorkspace|undefined,approve:(a:Readonly<LinkApproval>)=>Promise<boolean>,assertCommit:()=>void):ScopedLinkImportService;release(service:ScopedLinkImportService):void}
export function mediaImportLinkFactory(media:Pick<MediaImportService,'createScopedLinkImport'|'releaseScopedLinkImport'>):LinkFactory{
  return {create:(live,approve,assertCommit)=>media.createScopedLinkImport(live,approve,assertCommit),release:service=>media.releaseScopedLinkImport(service)};
}
const referenceTool:MCPToolDefinition={name:'workspace_import_reference',title:'Import authorized reference video',description:'Request an explicitly user-supplied HTTPS reference video in the authorized project. Exact URL and selected resolver require fresh native user confirmation; no protected or unauthorized content.',inputSchema:{type:'object',properties:{url:{type:'string'},route:{type:'string',enum:['direct_https','bugpk']}},required:['url','route'],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:true}};
const phoneTool:MCPToolDefinition={name:'workspace_import_phone_staged',title:'Import already-selected phone originals',description:'Request import of files the user already copied and selected in the trusted phone import UI. No device scan, receiver startup, or new file selection.',inputSchema:{type:'object',properties:{},required:[],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}};
/** Map existing role/risk catalog, not an independent privilege escalation.
 * material.import-link is already a sensitive supervisor/network capability;
 * staged-phone action uses an explicit host-only supervisor boundary and native consent;
 * the shared catalog should add a distinct private-media capability on integration. */
const referenceCapability=capabilityFor('supervisor','material.import-link');
const json=(v:unknown):MCPContentBlock[]=>[{type:'text',text:JSON.stringify(v)}];
function equalIds(a:readonly string[],b:readonly string[]):boolean{return JSON.stringify(a)===JSON.stringify(b);}
export class SupervisorImportCapabilityHandler {
  private readonly homeId:string;private readonly workspaceId:string;private readonly sourceUrls:Set<string>;private readonly phoneIds:readonly string[];
  private active?:Promise<MCPContentBlock[]>;private used=false;private stopped=false;private readonly localAbort=new AbortController();private cancelCurrent?:()=>void;private target?:ProjectWorkspaceRef;
  private readonly stopSignal=()=>{this.stopped=true;this.localAbort.abort();this.cancelCurrent?.();};
  constructor(private readonly scope:ActiveWorkbenchImportScope,private readonly workspaces:ProjectWorkspaceService,
    private readonly store:ProjectStore,private readonly host:ImportCapabilityHost,private readonly links:LinkFactory,
    private readonly ios:Pick<IosImportPlugin,'importSelectedWithReceipt'>){
    this.homeId=scope.home.id;this.workspaceId=scope.workspaceId;
    this.sourceUrls=new Set(scope.userSourceUrls.map(url=>exactHttpsUrl(url).href));
    if(scope.selectedPhoneIds.length>100||new Set(scope.selectedPhoneIds).size!==scope.selectedPhoneIds.length||scope.selectedPhoneIds.some(id=>typeof id!=='string'||!id||id.length>256))throw Error('Invalid trusted phone staging selection');
    this.phoneIds=Object.freeze([...scope.selectedPhoneIds]);
    scope.signal.addEventListener('abort',this.stopSignal,{once:true});
  }
  private current():boolean{return this.scope.role==='supervisor'&&this.scope.home.id===this.homeId&&this.scope.workspaceId===this.workspaceId&&
    !this.stopped&&!this.scope.signal.aborted&&this.scope.isCurrent();}
  /** Explicitly selected *active, managed, clean* project; no model-supplied path.
   * Existing home Workbench should prepare/open the selected target separately. */
  private requireTarget():ProjectWorkspaceRef{
    if(!this.current()||!this.host.isIdle()||this.store.isDraft||this.store.isDirty)throw Error('No idle authorized home workspace.');
    const ref=this.workspaces.resolveProject(this.workspaceId);
    if(!ref.managed||!ref.folders||this.store.filePath!==ref.canonicalProjectPath||this.store.project.workspace?.id!==ref.workspaceId)
      throw Error('Open the explicitly selected managed project before importing.');
    return ref;
  }
  tools():readonly MCPToolDefinition[]{
    if(!this.current()||this.used)return [];
    try{this.requireTarget();}catch{return [];}
    return [...(referenceCapability&&this.sourceUrls.size?[referenceTool]:[]),...(this.phoneIds.length?[phoneTool]:[])];
  }
  callTool(name:string,args:Record<string,unknown>):Promise<MCPContentBlock[]>{
    if(this.active||this.used||!this.tools().some(t=>t.name===name))return Promise.reject(Error('Import action not available in this home scope.'));
    let input:{url:string;route:'direct_https'|'bugpk'}|undefined;
    if(name===referenceTool.name){
      if(Object.keys(args).length!==2||typeof args.url!=='string'||!['direct_https','bugpk'].includes(String(args.route)))return Promise.reject(Error('Invalid reference import parameters.'));
      const url=exactHttpsUrl(args.url).href;
      if(!this.sourceUrls.has(url))return Promise.reject(Error('The exact source URL was not supplied by the user in this turn.'));
      input={url,route:args.route as 'direct_https'|'bugpk'};
    }else if(Object.keys(args).length!==0)return Promise.reject(Error('Phone selection comes only from trusted UI.'));
    this.used=true;
    this.active=this.perform(name,input).finally(()=>{this.active=undefined;this.cancelCurrent=undefined;});
    return this.active;
  }
  private waitApproval(card:ImportApprovalCard):Promise<boolean>{
    if(!this.current()||this.localAbort.signal.aborted)return Promise.resolve(false);
    return new Promise((resolve,reject)=>{
      const stopped=()=>resolve(false);
      this.localAbort.signal.addEventListener('abort',stopped,{once:true});
      Promise.resolve().then(()=>this.current()?this.host.approve(card):false).then(resolve,reject)
        .finally(()=>this.localAbort.signal.removeEventListener('abort',stopped));
    });
  }
  private publish(status:ScopedLinkStatus|ImportReceipt){
    try{this.host.progress?.({homeSessionId:this.homeId,workspaceId:this.workspaceId,phase:'plugin-import',status});}catch{/* UI observer only */}
  }
  private async perform(name:string,input?:{url:string;route:'direct_https'|'bugpk'}):Promise<MCPContentBlock[]>{
    let lease:WorkspaceGuard|undefined,link:ScopedLinkImportService|undefined,poll:NodeJS.Timeout|undefined;
    try{
      const ref=this.requireTarget();
      lease=await this.host.acquire(ref);lease.assertCurrent();
      if(!this.current())throw Error('Home task stopped.');
      const initial=this.store.project,signature=JSON.stringify(initial),stat=fs.statSync(ref.canonicalProjectPath);
      const owner:ImportOwner={sessionId:this.homeId,workspaceId:ref.workspaceId,revision:ref.revision};
      const checkBeforeCommit=()=>{if(!this.current())throw Error('Home import stopped.');lease!.assertCurrent();};
      const live=():ScopedLinkWorkspace|undefined=>{
        // Cheap active poll: no rereading the whole project file per network chunk.
        // The host lease performs full revision and live-signature checks before commit.
        if(!this.current()||this.store.filePath!==ref.canonicalProjectPath||this.store.project.workspace?.id!==ref.workspaceId)return;
        let unchanged=false;
        try{const now=fs.statSync(ref.canonicalProjectPath);unchanged=now.mtimeMs===stat.mtimeMs&&now.size===stat.size&&now.ino===stat.ino&&this.store.project===initial&&!this.store.isDirty;}catch{return;}
        return {workspaceId:ref.workspaceId,revision:unchanged?ref.revision:'changed-live-revision',assetRoot:ref.folders!.assets,store:this.store};
      };
      let status:ScopedLinkStatus|ImportReceipt;
      if(name===referenceTool.name&&input){
        link=this.links.create(live,async a=>{
          checkBeforeCommit();
          if(a.sessionId!==this.homeId||a.workspaceId!==ref.workspaceId)return false;
          const confirmed=await this.waitApproval({kind:a.phase==='resolve'?'reference-resolve':'reference-download',request:a,projectName:ref.displayName,requiresSave:true});
          if(confirmed)checkBeforeCommit();return confirmed;
        },checkBeforeCommit);
        const job=link.start({...owner,requestId:randomUUID(),...input});
        this.cancelCurrent=()=>link!.cancel(owner,job.operationId);
        if(!this.current())this.cancelCurrent();
        this.publish(job);
        poll=setInterval(()=>{try{this.publish(link!.status(owner,job.operationId));}catch{/* cleanup on settle */}},200);poll.unref?.();
        status=await link.wait(owner,job.operationId);
      }else{
        const bridge=new ImportCapabilityBridge(()=>{
          const w=live();return w&&{workspaceId:w.workspaceId,revision:w.revision,assetIds:w.store.project.assets.map(a=>a.id)};
        },{commitIos:async(ids,guard)=>(await this.ios.importSelectedWithReceipt([...ids],()=>{
          try{checkBeforeCommit();return guard();}catch{return false;}
        })).importedAssetIds,observe:()=>undefined},async req=>{
          if(!equalIds(req.selectedIds,this.phoneIds))return false;
          checkBeforeCommit();
          const confirmed=await this.waitApproval({kind:'phone-staged-import',operationId:req.requestId,sessionId:this.homeId,workspaceId:ref.workspaceId,projectName:ref.displayName,selectedIds:this.phoneIds,requiresSave:true});
          if(confirmed)checkBeforeCommit();return confirmed;
        });
        // An awaiting iOS approval is cancel-safe: current() must still be
        // true immediately before bridge authorizes; no selected files read yet.
        const permit=await bridge.authorize({...owner,requestId:randomUUID(),intent:'ios_commit_staged',selectedIds:this.phoneIds});
        this.cancelCurrent=()=>bridge.cancel(owner,permit.operationId);if(!this.current())this.cancelCurrent();
        this.publish(permit);
        poll=setInterval(()=>{try{this.publish(bridge.status(owner,permit.operationId));}catch{/* observer */}},200);poll.unref?.();
        status=await bridge.execute(owner,permit.operationId);
      }
      if((this.stopped||this.scope.signal.aborted)&&status.state!=='imported')status={...status,state:'cancelled',importedAssetIds:[]};
      this.publish(status);
      if(status.state!=='imported'||!status.importedAssetIds.length)return json({...status,persisted:false});
      // Verify current project receipt and unchanged *saved* revision before save.
      // If an outer process modified the disk or the user stopped, retain current
      // unsaved import for explicit review, never substitute or overwrite.
      if(!this.current()||this.store.filePath!==ref.canonicalProjectPath||this.store.project.workspace?.id!==ref.workspaceId||
        !status.importedAssetIds.every(id=>this.store.project.assets.some(a=>a.id===id))||
        this.workspaces.resolveProject(ref.workspaceId).revision!==ref.revision)
        return json({state:'imported_unsaved',importedAssetIds:[],persisted:false});
      if(JSON.stringify(this.store.project)===signature)return json({state:'receipt_unverified',importedAssetIds:[],persisted:false});
      try{this.store.saveToFile();}catch{return json({state:'imported_unsaved',importedAssetIds:[],persisted:false});}
      const updated=this.workspaces.resolveProject(ref.workspaceId);
      if(updated.revision===ref.revision||this.store.isDirty||updated.canonicalProjectPath!==ref.canonicalProjectPath)return json({state:'receipt_unverified',importedAssetIds:[],persisted:false});
      this.target=updated;
      return json({state:'imported',persisted:true,workspaceId:updated.workspaceId,revision:updated.revision,importedAssetIds:status.importedAssetIds});
    }catch{return json({state:this.current()?'failed':'cancelled',persisted:false,importedAssetIds:[]});}
    finally{if(poll)clearInterval(poll);if(link)this.links.release(link);lease?.release();}
  }
  /** Workbench must refresh its handoff target after successful persisted import,
   * not reuse the old disk revision (will be refused by existing dispatch bridge). */
  updatedWorkspace():ProjectWorkspaceRef|undefined{return this.target&&structuredClone(this.target);}
  /** Always await during native scope shutdown before releasing the home task or
   * handing off. runNativeAgentScope can settle on AbortSignal before tool does. */
  async close():Promise<void>{this.stopSignal();try{await this.active;}catch{/* blocked tool */}finally{this.scope.signal.removeEventListener('abort',this.stopSignal);}}
}
