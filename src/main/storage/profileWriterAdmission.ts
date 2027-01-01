import fs from 'node:fs';
import { resolveVectrailAppDataRoot, activeDataProfile, refreshFfmpegBinaries } from '../engine/ffmpeg';
import { BackupWriteLease } from './backupWriteLease';
/** Fixed root BEFORE active profile selection; explicit test overrides are separate. */
export function openProfileWriter(kind:'desktop'|'cli'):BackupWriteLease {
 const root=(process.env.VECTRAIL_CACHE_DIR??process.env.EDITROOM_CACHE_DIR)?.trim()||resolveVectrailAppDataRoot();
 fs.mkdirSync(root,{recursive:true});const writer=new BackupWriteLease(root,kind);
 // Pin the selected profile only after cross-process admission. A damaged
 // active pointer fails closed instead of silently switching to default.
 try{activeDataProfile();refreshFfmpegBinaries();return writer;}catch(e){writer.close();throw e;}
}
/** Default deny every IPC, even reads which may lazily migrate or write caches. */
export const pureViewIpcChannels=new Set(['vectrail:get-snapshot','vectrail:get-ui-state','vectrail:workbench-task-activity-snapshot','vectrail:win-minimize','vectrail:win-maximize','vectrail:win-close']);
export function runGuardedIpc<T>(lease:BackupWriteLease,channel:string,fn:()=>T):T {
 return pureViewIpcChannels.has(channel)?fn():lease.run(fn);
}
