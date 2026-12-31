/** Main-process-only, no MCP/renderer grant endpoint. An integration host must supply
 * its own trusted native confirmation and stable live workspace identity.
 * Only already-staged iOS import may execute. Other adapters observe user-started
 * tasks: older network and DJI queues do not yet guarantee scoped atomic commit. */
import { randomUUID } from 'node:crypto';
import type { IosImportPlugin } from './ios-import/service';
import type { MediaImportService } from './media-import/service';
import type { DjiWirelessImportService } from './dji-wireless-import/service';

export interface LiveWorkspace {
  workspaceId:string; revision:string; assetIds:readonly string[];
}
export interface ImportOwner {
  sessionId:string; workspaceId:string; revision:string;
}
type Intent='ios_commit_staged'|'observe_link'|'observe_dji_download'|'observe_dji_usb';
export interface ImportAuthorizationRequest extends ImportOwner {
  requestId:string; intent:Intent; selectedIds:readonly string[];
}
export type ImportReceiptState='authorized'|'running'|'committing'|'queued'|'observing'|'imported'|'copied_only'|'failed'|'cancelled'|'stale'|'receipt_unverified';
export interface ImportReceipt {
  operationId:string; state:ImportReceiptState; importedAssetIds:string[];
  serviceState?:string; processedBytes?:number; totalBytes?:number;
  errorCode?:'authorization_expired'|'project_changed'|'service_failed'|'task_missing'|'invalid_receipt';
}
type Observation = { status:string; importedAssetIds?:readonly string[]; processedBytes?:number; totalBytes?:number|null };
interface Services {
  commitIos: (ids:readonly string[],beforeCommit:()=>boolean)=>Promise<readonly string[]>;
  observe: (intent:Exclude<Intent,'ios_commit_staged'>,id:string)=>Observation|undefined;
}
interface RecordInternal {
  owner:ImportOwner; intent:Intent; ids:readonly string[]; requestId:string; expiresAt:number; receipt:ImportReceipt;
  start?:Promise<ImportReceipt>; cancelled:boolean; committed:boolean;
}
const intents=new Set<Intent>(['ios_commit_staged','observe_link','observe_dji_download','observe_dji_usb']);
const terminal=new Set<ImportReceiptState>(['imported','copied_only','failed','cancelled','stale','receipt_unverified']);
const allowedServiceStates=new Set(['resolving','downloading','merging','queued','verifying','importing','copying','done','failed','cancelled']);
const safeId=(value:unknown):value is string=>typeof value==='string'&&value.length>0&&value.length<=256&&!/[\r\n\u0000]/.test(value);
const bytes=(x:number|null|undefined):number|undefined=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0?x:undefined;
const copyReceipt=(r:ImportReceipt):ImportReceipt=>({...r,importedAssetIds:[...r.importedAssetIds]});
/** Never construct this from web/Agent messages without binding current owner and
 * genuine trusted UI consent. Status is limited to one owned operation. */
export class ImportCapabilityBridge {
  private records=new Map<string,RecordInternal>();
  private pending=new Set<string>();
  constructor(private workspace:()=>LiveWorkspace|undefined,private services:Services,
    private approve:(request:Readonly<ImportAuthorizationRequest>)=>Promise<boolean>,
    private now:()=>number=Date.now) {}
  private matches(owner:ImportOwner,revision=true):boolean {
    const live=this.workspace();
    return !!live&&live.workspaceId===owner.workspaceId&&(!revision||live.revision===owner.revision);
  }
  private key(r:ImportAuthorizationRequest):string {return JSON.stringify([r.sessionId,r.workspaceId,r.requestId]);}
  private sameOwner(a:ImportOwner,b:ImportOwner):boolean {return a.sessionId===b.sessionId&&a.workspaceId===b.workspaceId&&a.revision===b.revision;}
  async authorize(input:ImportAuthorizationRequest):Promise<ImportReceipt> {
    // Copy before awaiting: caller cannot alter approved selection during confirmation.
    if(Object.keys(input).some(k=>!['sessionId','workspaceId','revision','requestId','intent','selectedIds'].includes(k))||!safeId(input.sessionId)||!safeId(input.workspaceId)||!safeId(input.revision)||!safeId(input.requestId)||!intents.has(input.intent)||
      !Array.isArray(input.selectedIds)||!input.selectedIds.length||input.selectedIds.length>100||!input.selectedIds.every(safeId)||
      new Set(input.selectedIds).size!==input.selectedIds.length||(input.intent!=='ios_commit_staged'&&input.selectedIds.length!==1))
      throw new Error('Invalid import authorization request.');
    const request=Object.freeze({...input,selectedIds:Object.freeze([...input.selectedIds])});
    const key=this.key(request);
    for(const rec of this.records.values())if(this.key({...rec.owner,requestId:rec.requestId,intent:rec.intent,selectedIds:rec.ids})===key){
      if(!this.sameOwner(rec.owner,request)||rec.intent!==request.intent||JSON.stringify(rec.ids)!==JSON.stringify(request.selectedIds))throw new Error('Conflicting import request ID.');
      return copyReceipt(rec.receipt);
    }
    if(this.records.size+this.pending.size>=128)throw new Error('Import operation limit reached; start a new supervisor session.');
    if(this.pending.has(key))throw new Error('Approval already pending for this request.');
    if(!this.matches(request))throw new Error('Project changed before approval.');
    this.pending.add(key);
    try{
      if(!await this.approve(request)||!this.matches(request))throw new Error('Import approval denied or project changed.');
      const operationId=randomUUID(), receipt:ImportReceipt={operationId,state:'authorized',importedAssetIds:[]};
      this.records.set(operationId,{owner:{sessionId:request.sessionId,workspaceId:request.workspaceId,revision:request.revision},intent:request.intent,ids:request.selectedIds,
        requestId:request.requestId,expiresAt:this.now()+120000,receipt,cancelled:false,committed:false});
      return copyReceipt(receipt);
    } finally {this.pending.delete(key);}
  }
  private owned(owner:ImportOwner,id:string):RecordInternal {
    const rec=this.records.get(id);
    if(!rec||!this.sameOwner(owner,rec.owner))throw new Error('Unknown import operation for this session/project.');
    return rec;
  }
  private finish(rec:RecordInternal,state:ImportReceiptState,errorCode?:ImportReceipt['errorCode']):ImportReceipt {
    rec.receipt={...rec.receipt,state,importedAssetIds:[],...(errorCode?{errorCode}:{})};
    return copyReceipt(rec.receipt);
  }
  private verified(rec:RecordInternal,ids:readonly string[]|undefined):ImportReceipt {
    if(!this.matches(rec.owner,false))return this.finish(rec,'stale','project_changed');
    if(!ids?.length)return this.finish(rec,'copied_only');
    const unique=[...new Set(ids)],live=this.workspace();
    if(!unique.every(id=>safeId(id)&&live?.assetIds.includes(id)))return this.finish(rec,'receipt_unverified','invalid_receipt');
    rec.receipt={...rec.receipt,state:'imported',importedAssetIds:unique};return copyReceipt(rec.receipt);
  }
  execute(owner:ImportOwner,operationId:string):Promise<ImportReceipt> {
    const rec=this.owned(owner,operationId);
    if(!this.matches(rec.owner,false))return Promise.resolve(this.finish(rec,'stale','project_changed'));
    if(rec.start)return rec.start;
    if(terminal.has(rec.receipt.state))return Promise.resolve(copyReceipt(rec.receipt));
    if(this.now()>=rec.expiresAt)return Promise.resolve(this.finish(rec,'failed','authorization_expired'));
    if(!this.matches(rec.owner))return Promise.resolve(this.finish(rec,'stale','project_changed'));
    if(rec.intent!=='ios_commit_staged'){
      // Observation is not starting/importing/cancelling an old global service.
      rec.receipt.state='observing';
      return Promise.resolve(this.status(owner,operationId));
    }
    rec.receipt.state='running';
    rec.start=(async()=>{
      try{
        const ids=await this.services.commitIos(rec.ids,()=>{
          if(rec.cancelled||terminal.has(rec.receipt.state)||!this.matches(rec.owner)||this.now()>=rec.expiresAt)return false;
          // Existing iOS service checks this immediately before its atomic commit.
          rec.committed=true;rec.receipt.state='committing';return true;
        });
        if(rec.cancelled)return this.finish(rec,'cancelled');
        if(rec.receipt.state==='stale')return copyReceipt(rec.receipt);
        if(!rec.committed)return this.finish(rec,'receipt_unverified','invalid_receipt');
        const receipt=this.verified(rec,ids);
        // The selected iOS staged transaction must actually report assets.
        return receipt.state==='copied_only'?this.finish(rec,'receipt_unverified','invalid_receipt'):receipt;
      }catch{
        if(rec.receipt.state==='stale')return copyReceipt(rec.receipt);
        return rec.cancelled?this.finish(rec,'cancelled'):!this.matches(rec.owner,false)?this.finish(rec,'stale','project_changed'):this.finish(rec,'failed','service_failed');
      }
    })();
    return rec.start;
  }
  status(owner:ImportOwner,operationId:string):ImportReceipt {
    const rec=this.owned(owner,operationId);
    if(!this.matches(rec.owner,false))return this.finish(rec,'stale','project_changed');
    if(terminal.has(rec.receipt.state)||rec.intent==='ios_commit_staged'||rec.receipt.state==='authorized')return copyReceipt(rec.receipt);
    let task:Observation|undefined;
    try{task=this.services.observe(rec.intent,rec.ids[0]);}catch{return this.finish(rec,'receipt_unverified','service_failed');}
    if(!task)return this.finish(rec,'receipt_unverified','task_missing');
    if(!allowedServiceStates.has(task.status))return this.finish(rec,'receipt_unverified','invalid_receipt');
    rec.receipt={...rec.receipt,serviceState:task.status,processedBytes:bytes(task.processedBytes),totalBytes:bytes(task.totalBytes)};
    if(task.status==='done')return this.verified(rec,task.importedAssetIds);
    if(task.status==='failed'||task.status==='cancelled')return this.finish(rec,task.status);
    rec.receipt.state=task.status==='queued'?'queued':'observing';return copyReceipt(rec.receipt);
  }
  cancel(owner:ImportOwner,id:string):ImportReceipt {
    const rec=this.owned(owner,id);
    if(!this.matches(rec.owner,false))return this.finish(rec,'stale','project_changed');
    if(rec.committed||terminal.has(rec.receipt.state))return copyReceipt(rec.receipt);
    // Cancel own authorization or staged commit only. Observing someone else's
    // device/network task must not secretly cancel the original task.
    rec.cancelled=true;return this.finish(rec,'cancelled');
  }

}
/** Uses actual service interfaces. Must be wired by a trusted supervisor; no
 * legacy task initiation or download/USB/Wi-Fi command is reachable here. */
export function bindImportCapabilityServices(ios:Pick<IosImportPlugin,'importSelectedWithReceipt'>,media:Pick<MediaImportService,'listTasks'>,dji:Pick<DjiWirelessImportService,'snapshot'>):Services {
  return {
    commitIos:async (ids,beforeCommit)=>(await ios.importSelectedWithReceipt([...ids],beforeCommit)).importedAssetIds,
    observe:(intent,id)=>{
      if(intent==='observe_link'){
        const task=media.listTasks().find(t=>t.id===id);
        return task&&{status:task.status,processedBytes:task.downloadedBytes,totalBytes:task.totalBytes,importedAssetIds:task.importedAssetIds};
      }
      // snapshot() uses cached state; call only for approved selected task, and
      // never return the raw snapshot (SSID, device name, file path, settings).
      const snap=dji.snapshot();
      if(intent==='observe_dji_usb'){
        const task=snap.usbTasks.find(t=>t.id===id);
        return task&&{status:task.status,processedBytes:task.copiedBytes,totalBytes:task.size,importedAssetIds:task.importedAssetIds};
      }
      const task=snap.tasks.find(t=>t.id===id);
      return task&&{status:task.status,processedBytes:task.downloadedBytes,totalBytes:task.size,importedAssetIds:task.importedAssetIds};
    },
  };
}
