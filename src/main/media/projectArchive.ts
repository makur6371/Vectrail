import type {MediaJobLedger,MediaJobRecord,MediaScope} from './broker';
import {collect,mirror,load,write,artifactPath,checkedBytes,type ArchiveJob,type ArchiveReceipt} from '../backup/mediaArchive.cjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';
const exec=promisify(execFile);
/** A single trusted director owns the active ledger lease. The project archive
 * is non-executable and portable; restoration never recreates payment grants. */
export class ProjectMediaLedger implements MediaJobLedger {
 private migrated=false;
 constructor(private live:MediaJobLedger,readonly root:string,readonly workspaceId:string){}
 load(){
   const records=this.live.load();
   if(!this.migrated){
     const result=collect(this.root,this.workspaceId,records,{migrate:true});
     let changed=false;
     for(const j of records){if(j.scope.workspaceId!==this.workspaceId||!j.receipt)continue;
       const archived=result.doc.jobs.find(a=>a.id===j.id);
       if(archived?.artifactState==='available'&&j.temp!==artifactPath(j.id,j.receipt.kind)){j.temp=artifactPath(j.id,j.receipt.kind);changed=true}
       if(archived?.artifactState==='missing'&&j.state==='verified'){j.state='artifact-missing';changed=true}
     }
     if(changed)this.live.save(records);this.migrated=true;
   }
   return records
 }
 save(records:MediaJobRecord[]){
   this.live.save(records);
   // Global receipt is written before portable projection; a backup can still
   // recover that receipt if the second write fails. Never delete paid bytes.
   mirror(this.root,this.workspaceId,records);
 }
 archive(){return collect(this.root,this.workspaceId,[],{}).doc.jobs}
 markImported(id:string,assetId:string){
   const doc=load(this.root,this.workspaceId),j=doc.jobs.find(j=>j.id===id);
   if(!j?.receipt)return;j.receipt.assetId=assetId;j.state='imported';write(this.root,doc)
 }
 bytes(id:string):{job:ArchiveJob;bytes:Buffer}{
   const result=collect(this.root,this.workspaceId,[],{});
   const j=result.doc.jobs.find(j=>j.id===id);if(!j||!j.receipt)throw Error('No matching project media receipt');
   const source=result.sources.get(id);if(!source)throw Error('Paid media staging is missing or changed; no request will be repeated');
   const bytes=checkedBytes(this.root,source,j.receipt);if(!bytes)throw Error('Paid media staging changed');return {job:j,bytes}
 }
}
const digest=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
/** Materialize recovered bytes for draft only, using the existing formal asset
 * destination scheme. No result is committed or saved by this function. */
export async function recoverArchivedAsset(archive:ProjectMediaLedger,scope:MediaScope,id:string,host:{assertScope(s:MediaScope):void;resolvePath(s:MediaScope,p:string):string;approveRecovery(s:MediaScope,r:ArchiveReceipt):Promise<boolean>;ffmpeg:string;ffprobe:string;importAsset(s:MediaScope,p:string):Promise<{id:string}>},signal:AbortSignal){
 host.assertScope(scope);signal.throwIfAborted();if(scope.workspaceId!==archive.workspaceId)throw Error('Wrong media workspace');
 const first=archive.bytes(id);if(!await host.approveRecovery(scope,first.job.receipt!))throw Error('Media recovery not approved');host.assertScope(scope);signal.throwIfAborted();
 const item=archive.bytes(id),r=item.job.receipt!;if(r.sha256!==first.job.receipt!.sha256||r.bytes!==first.job.receipt!.bytes)throw Error('Media archive changed after approval');
 const rel='Assets/'+r.sha256+'.'+(r.kind==='image'?'png':'mp4'),dest=host.resolvePath(scope,rel),tmp=host.resolvePath(scope,'Assets/.media-recover-'+randomUUID()+'.tmp');
 let fd:number|undefined,owned=false;try{fd=fs.openSync(tmp,'wx',0o600);owned=true;fs.writeFileSync(fd,item.bytes);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
  // A backup digest only proves consistency, not provenance or decoder safety.
  // Re-decode restored data under the same bounded media format constraints.
  const format=r.kind==='image'?['-f','png_pipe']:['-f','mov','-enable_drefs','0','-use_absolute_path','0'];
  const info=JSON.parse((await exec(host.ffprobe,['-v','error','-max_alloc','134217728','-protocol_whitelist','file,pipe',...format,'-show_format','-show_streams','-of','json',tmp],{timeout:10_000,maxBuffer:128*1024,signal})).stdout);
  const tracks=info.streams??[],v=tracks.find((s:{codec_type:string})=>s.codec_type==='video');
  const rate=typeof v?.avg_frame_rate==='string'&&/^\d+\/\d+$/.test(v.avg_frame_rate)?v.avg_frame_rate.split('/').map(Number):[];
  if(!v||v.width!==r.width||v.height!==r.height||r.width>4096||r.height>4096||r.kind==='image'&&(v.codec_name!=='png'||tracks.length!==1)||r.kind==='video'&&(!['h264','hevc','av1'].includes(v.codec_name)||!Number.isFinite(Number(info.format?.duration))||Number(info.format.duration)<=0||Number(info.format.duration)>31||tracks.length>2||tracks.filter((s:{codec_type:string})=>s.codec_type==='video').length!==1||tracks.some((s:{codec_type:string})=>!['video','audio'].includes(s.codec_type))||!rate.length||!Number.isFinite(rate[0]/rate[1])||rate[0]/rate[1]<=0||rate[0]/rate[1]>120))throw Error('Unsupported or changed archived media');
  await exec(host.ffmpeg,['-v','error','-xerror','-max_alloc','134217728','-protocol_whitelist','file,pipe',...format,'-threads','1','-i',tmp,'-threads','1','-f','null','-'],{timeout:30_000,maxBuffer:128*1024,signal});
  host.assertScope(scope);signal.throwIfAborted();if(digest(fs.readFileSync(tmp))!==r.sha256)throw Error('Recovery staging changed');host.resolvePath(scope,rel);
  try{fs.linkSync(tmp,dest)}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;const stat=fs.lstatSync(dest);if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==r.bytes||digest(fs.readFileSync(dest))!==r.sha256)throw Error('Existing asset conflicts with receipt')}
 }finally{if(fd!==undefined)fs.closeSync(fd);if(owned)try{fs.unlinkSync(tmp)}catch{/* only own temp */}}
 host.assertScope(scope);signal.throwIfAborted();const asset=await host.importAsset(scope,path.resolve(dest));if(!asset.id)throw Error('Draft recovery did not return an asset');return {jobId:id,receipt:r,draftOnly:true,draftAssetId:asset.id,state:'referenced-in-draft-only',charged:false}
}
