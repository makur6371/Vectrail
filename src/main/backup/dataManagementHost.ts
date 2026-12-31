import {app,dialog,ipcMain,shell,type BrowserWindow,type IpcMainInvokeEvent} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {BACKUP_IPC,registerBackupIpc} from './backupIpc';
import type {BackupHost} from './userDataBackup.cjs';
import type {BackupOperationResult,BackupProgress,DataLocationId} from '../../shared/userDataBackup';
import {getUserDataDirectoryPolicy} from '../storage/userDataPolicy';
import type {EditorSnapshot} from '../state';

/** Main composition only. No caller-selected filesystem paths are accepted.
 * The injected acquire must be the cross-process exclusive writer gate. */
export interface ManagementHost extends BackupHost {
 window:()=>BrowserWindow|undefined|null;
 defaultProjectRoot:string;
 electronPreferencesRoot:()=>string;
 recoveryAvailable:()=>boolean;
 openProject:(file:string)=>EditorSnapshot;
}
function directory(p:string):string{
 const absolute=path.resolve(p);const parts=absolute.slice(path.parse(absolute).root.length).split(path.sep).filter(Boolean);let cursor=path.parse(absolute).root;
 for(const part of parts){cursor=path.join(cursor,part);const st=fs.lstatSync(cursor);if(st.isSymbolicLink()||!st.isDirectory())throw Error('Invalid data directory or symbolic link');}
 return fs.realpathSync(absolute);
}
function formatBytes(n:number){return n<1024?`${n} bytes`:n<1024**2?`${(n/1024).toFixed(1)} KiB`:n<1024**3?`${(n/1024**2).toFixed(1)} MiB`:`${(n/1024**3).toFixed(2)} GiB`;}
function within(root:string,file:string){const r=path.relative(root,file);return !!r&&r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r);}
export function registerDataManagementHost(host:ManagementHost){
 const completed=new Map<string,{kind:'backup'|'restore';result:BackupOperationResult}>();
 const win=()=>{const w=host.window();if(!w||w.isDestroyed()||!w.isVisible())throw Error('Only the active editor window may manage data');return w;};
 const trust=(event:unknown)=>{const e=event as IpcMainInvokeEvent,w=win();if(e.sender!==w.webContents||e.senderFrame!==w.webContents.mainFrame)throw Error('Only the trusted editor may manage data');};
 const handle=(channel:string,fn:(event:unknown,...args:any[])=>unknown)=>ipcMain.handle(channel,async(event,...args)=>{
   const r=await fn(event,...args);
   if((channel===BACKUP_IPC.runBackup||channel===BACKUP_IPC.runRestore)&&typeof r==='object'&&r){const result=r as BackupOperationResult;
     if(result.status==='completed'&&result.operationId===args[0]&&typeof result.directory==='string'){
       const root=directory(result.directory);const paths=(result.projectPaths??[]).map(file=>{const canonical=path.resolve(file);if(!within(root,canonical)||!fs.lstatSync(canonical).isFile())throw Error('Invalid returned project path');return canonical;});
       completed.set(result.operationId,{kind:channel===BACKUP_IPC.runRestore?'restore':'backup',result:{...result,directory:root,projectPaths:paths}});
       while(completed.size>16)completed.delete(completed.keys().next().value!);
     }
   }
   return r;
 });
 const guarded=(name:string,fn:(...args:any[])=>unknown)=>handle(name,(event,...args)=>{trust(event);return fn(...args);});
 let lastProgress=0,lastOperation='';
 const progress=(p:BackupProgress)=>{const at=Date.now();if(p.operationId!==lastOperation||['completed','cancelled','failed','verifying'].includes(p.phase)||at-lastProgress>=100){lastProgress=at;lastOperation=p.operationId;const w=host.window();if(w&&!w.isDestroyed())w.webContents.send('vectrail:backup-progress',p);}};
 const service=registerBackupIpc({dataRoot:host.dataRoot,appVersion:app.getVersion(),resolveProject:host.resolveProject,readPreferences:host.readPreferences,registeredPlugins:host.registeredPlugins,isIdle:host.isIdle,acquire:host.acquire,progress,defaultProjectRoot:host.defaultProjectRoot,electronPreferencesRoot:host.electronPreferencesRoot(),recoveryAvailable:host.recoveryAvailable,
   assertTrustedSender:trust,handle,
   pickDirectory:async(kind)=>{const result=await dialog.showOpenDialog(win(),{title:kind==='destination'?'Choose backup or restoration destination':kind==='bundle'?'Choose Vectrail backup folder':'Choose restored archive directory',properties:['openDirectory']});return result.canceled?undefined:result.filePaths[0];},
   pickExternalFiles:async()=>{const result=await dialog.showOpenDialog(win(),{title:'Authorize exact external project media to include',properties:['openFile','multiSelections']});return result.canceled?undefined:result.filePaths;},
   confirm:async(kind,plan)=>{const lines=[`Destination: ${plan.destinationDisplay??'(selected directory)'}`, ...(plan.sourceDisplay?[`Backup: ${plan.sourceDisplay}`]:[]),`${plan.files} files · ${formatBytes(plan.bytes)}`,...(plan.restoreBytes!==undefined?[`Restored size: ${formatBytes(plan.restoreBytes)}`]:[]),`Destination free space: ${formatBytes(plan.destinationFreeBytes)}`,'API credentials are excluded. Reauthorize them on a restored profile.','Existing projects and current settings are not overwritten.',...plan.issues.slice(0,8).map(i=>`${i.severity}: ${i.message}`)];
     const result=await dialog.showMessageBox(win(),{type:'warning',title:kind==='backup'?'Authorize data backup':'Authorize restoration to new folder',message:kind==='backup'?'Create verified backup of the selected data?':'Restore only into a new directory?',detail:lines.join('\n'),buttons:['Cancel',kind==='backup'?'Back up':'Restore'],cancelId:0,defaultId:0});return result.response===1;
   }
 });
 guarded('vectrail:data-policy',()=>getUserDataDirectoryPolicy());
 guarded('vectrail:data-open-location',async(id:DataLocationId)=>{const locations:Record<DataLocationId,string>={data:host.dataRoot,projects:host.defaultProjectRoot,preferences:host.electronPreferencesRoot()};if(!Object.hasOwn(locations,id))throw Error('Unknown data location');const e=await shell.openPath(directory(locations[id]));if(e)throw Error(e);});
 guarded('vectrail:backup-open-result',async(id:string)=>{const r=completed.get(id)?.result;if(!r?.directory)throw Error('No verified backup receipt for this session');const e=await shell.openPath(directory(r.directory));if(e)throw Error(e);});
 guarded('vectrail:backup-open-restored-project',(id:string,index:number)=>{const entry=completed.get(id);if(entry?.kind!=='restore'||!Number.isInteger(index)||index<0)throw Error('No verified restoration project');const selected=entry.result.projectPaths?.[index];if(!selected||!entry.result.directory||!within(directory(entry.result.directory),selected))throw Error('Invalid restored project selection');return host.openProject(selected);});
 return {service,completed};
}
