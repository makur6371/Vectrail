import type {BackupSelection,BackupPlanSummary} from '../../shared/userDataBackup';
import {UserDataBackupService,inspectDataOverview,listRestoredHistory,readRestoredHistory,type BackupHost} from './userDataBackup.cjs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
/**
 * Main-only IPC bridge. Inject the actual Electron native dialogs and trusted
 * sender guard at app composition. No MCP/Agent tool registration. Lease is
 * required by UserDataBackupService; host must prevent ALL project/data writes.
 * Grants are short-lived opaque ids: paths from renderer are never accepted.
 */
export const BACKUP_IPC={
 overview:'vectrail:data-overview',pickDestination:'vectrail:backup-pick-destination',pickBundle:'vectrail:backup-pick-bundle',
 pickExternal:'vectrail:backup-pick-external',pickRestored:'vectrail:backup-pick-restored',
 planBackup:'vectrail:backup-plan',runBackup:'vectrail:backup-run',planRestore:'vectrail:restore-plan',runRestore:'vectrail:restore-run',
 cancelPlan:'vectrail:backup-cancel-plan',cancel:'vectrail:backup-cancel',historyList:'vectrail:backup-history-list',historyRead:'vectrail:backup-history-read'
} as const;
type Kind='destination'|'bundle'|'external'|'restored';
interface Host extends BackupHost{
 defaultProjectRoot:string;electronPreferencesRoot:string;recoveryAvailable?:()=>boolean|Promise<boolean>;
 /** Native user-facing dialogs, called only after verified renderer input. */
 pickDirectory:(kind:Exclude<Kind,'external'>)=>Promise<string|undefined>;
 pickExternalFiles:()=>Promise<string[]|undefined>;
 /** Check event.senderFrame belongs to actual privileged local Vectrail UI. */
 assertTrustedSender:(event:unknown)=>void;
 /** Native confirmation after preview, compare selected categories and receipt. */
 confirm:(kind:'backup'|'restore',summary:BackupPlanSummary)=>Promise<boolean>;
 handle:(channel:string,fn:(event:unknown,...args:any[])=>unknown)=>void;
}
export function registerBackupIpc(host:Host){
 const service=new UserDataBackupService(host);
 const grants=new Map<string,{kind:Kind;paths:string[];expires:number}>();
 let prepared:{kind:'backup'|'restore';summary:BackupPlanSummary}|undefined;let state:'idle'|'planning'|'prepared'|'confirming'|'running'='idle';
 function beginPlan(){if(state!=='idle')throw Error('Finish or cancel the current backup/restore preview');state='planning'}
 function finishPlan(kind:'backup'|'restore',summary:BackupPlanSummary){prepared={kind,summary};state='prepared';return summary}
 function guard(channel:string,fn:(...args:any[])=>unknown){host.handle(channel,(event,...args)=>{host.assertTrustedSender(event);return fn(...args)})}
 function grant(kind:Kind,paths:string[]){for(const [id,g]of grants)if(g.expires<Date.now())grants.delete(id);if(grants.size>=64)throw Error('Too many pending selections');const id=randomUUID();grants.set(id,{kind,paths:[...paths],expires:Date.now()+15*60*1000});return{id,count:paths.length,displayName:kind==='external'?paths.slice(0,3).map(f=>path.basename(f)).join(', ')+(paths.length>3?'…':''):paths[0]}}
 function consume(id:string,kind:Kind){const g=grants.get(id);if(!g||g.kind!==kind||g.expires<Date.now())throw Error('Choose files or folders again');grants.delete(id);return g.paths}
 function lookup(id:string,kind:Kind){const g=grants.get(id);if(!g||g.kind!==kind||g.expires<Date.now())throw Error('Choose restored folder again');return g.paths[0]}
 guard(BACKUP_IPC.overview,()=>inspectDataOverview({dataRoot:host.dataRoot,defaultProjectRoot:host.defaultProjectRoot,electronPreferencesRoot:host.electronPreferencesRoot,recoveryAvailable:host.recoveryAvailable}));
 for(const [channel,kind]of [[BACKUP_IPC.pickDestination,'destination'],[BACKUP_IPC.pickBundle,'bundle'],[BACKUP_IPC.pickRestored,'restored']]as const)guard(channel,async()=>{const p=await host.pickDirectory(kind);return p?grant(kind,[p]):undefined});
 guard(BACKUP_IPC.pickExternal,async()=>{const p=await host.pickExternalFiles();return p?.length?grant('external',p):undefined});
 guard(BACKUP_IPC.planBackup,async(selection:BackupSelection,destinationId:string)=>{
  if(!selection||!Array.isArray(selection.projects)||!Array.isArray(selection.categories)||selection.projects.some(x=>typeof x!=='string')||(selection.externalMediaIds&&!Array.isArray(selection.externalMediaIds)))throw Error('Invalid backup scope');
  beginPlan();try{const destinationParent=consume(destinationId,'destination')[0],approvedExternal=(selection.externalMediaIds??[]).flatMap(id=>consume(id,'external'));
  return finishPlan('backup',{...await service.planBackup({selection,destinationParent,approvedExternal}),destinationDisplay:destinationParent});}catch(e){state='idle';throw e}
 });
 guard(BACKUP_IPC.planRestore,async(bundleId:string,destinationId:string)=>{beginPlan();try{const bundle=consume(bundleId,'bundle')[0],destinationParent=consume(destinationId,'destination')[0];return finishPlan('restore',{...await service.planRestore({bundle,destinationParent}),destinationDisplay:destinationParent,sourceDisplay:bundle});}catch(e){state='idle';throw e}});
 async function run(kind:'backup'|'restore',planId:string){
  const p=prepared;if(state!=='prepared'||!p||p.kind!==kind||p.summary.planId!==planId)throw Error('No matching approved preview');prepared=undefined;state='confirming';
  try{if(!await host.confirm(kind,p.summary)){service.cancelPlan(planId);return{operationId:planId,status:'cancelled' as const}}
  state='running';return await (kind==='backup'?service.runBackup(planId):service.runRestore(planId));}catch(e){service.cancelPlan(planId);throw e}finally{state='idle'}
 }
 guard(BACKUP_IPC.runBackup,(planId:string)=>run('backup',planId));guard(BACKUP_IPC.runRestore,(planId:string)=>run('restore',planId));
 guard(BACKUP_IPC.cancelPlan,(planId:string)=>{if(state!=='prepared'||prepared?.summary.planId!==planId)return false;prepared=undefined;state='idle';return service.cancelPlan(planId)});
 guard(BACKUP_IPC.cancel,(operationId:string)=>state==='running'&&service.cancel(operationId));
 guard(BACKUP_IPC.historyList,(restoredId:string)=>listRestoredHistory(lookup(restoredId,'restored')));
 guard(BACKUP_IPC.historyRead,(restoredId:string,name:string)=>readRestoredHistory(lookup(restoredId,'restored'),name));
 return service;
}
