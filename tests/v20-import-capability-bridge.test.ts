import {describe,it,expect,vi} from 'vitest';
import {ImportCapabilityBridge,bindImportCapabilityServices,type LiveWorkspace,type ImportAuthorizationRequest} from '../src/main/plugins/importCapabilityBridge';
import type {IosImportPlugin} from '../src/main/plugins/ios-import/service';
import type {MediaImportService} from '../src/main/plugins/media-import/service';
import type {DjiWirelessImportService} from '../src/main/plugins/dji-wireless-import/service';
import type {VideoImportTask} from '../src/shared/mediaImportTypes';
import type {DjiPluginStateSnapshot} from '../src/shared/djiTypes';
const owner={sessionId:'session',workspaceId:'project-a',revision:'rev1'};
const request=(intent:ImportAuthorizationRequest['intent']='ios_commit_staged',selectedIds=['staged-1']):ImportAuthorizationRequest=>({...owner,requestId:'req',intent,selectedIds});
function fixture(){
 let live:LiveWorkspace={workspaceId:owner.workspaceId,revision:owner.revision,assetIds:[]};
 let time=0;
 const approve=vi.fn(async()=>true),commitIos=vi.fn(async(_ids:readonly string[],check:()=>boolean)=>{if(!check())throw Error('cancelled or stale');live={...live,revision:'rev2',assetIds:['asset']};return ['asset'];}),
   observe=vi.fn((_intent:string,_id:string):{status:string;importedAssetIds?:string[];processedBytes?:number;totalBytes?:number}|undefined=>undefined);
 const bridge=new ImportCapabilityBridge(()=>live,{commitIos,observe},approve,()=>time);
 return {bridge,approve,commitIos,observe,setLive:(x:LiveWorkspace)=>live=x,setTime:(x:number)=>time=x,getLive:()=>live};
}
describe('host-authorized project import bridge',()=>{
 it('denial or malformed request never reaches service',async()=>{
   const f=fixture();f.approve.mockResolvedValueOnce(false);
   await expect(f.bridge.authorize(request())).rejects.toThrow('denied');
   await expect(f.bridge.authorize({...request(),selectedIds:['same','same']})).rejects.toThrow('Invalid');
   expect(f.commitIos).not.toHaveBeenCalled();expect(f.observe).not.toHaveBeenCalled();
 });
 it('binds immutable selected IDs + session + revision, dedupes concurrent action and request',async()=>{
   const f=fixture(),r=request();const permit=await f.bridge.authorize(r);r.selectedIds=['other'];
   await expect(f.bridge.authorize(r)).rejects.toThrow('Conflicting');
   expect((await f.bridge.authorize(request())).operationId).toBe(permit.operationId);
   expect(()=>f.bridge.status({...owner,sessionId:'intruder'},permit.operationId)).toThrow('Unknown');
   const results=await Promise.all([f.bridge.execute(owner,permit.operationId),f.bridge.execute(owner,permit.operationId)]);
   expect(results).toEqual([{operationId:permit.operationId,state:'imported',importedAssetIds:['asset']},{operationId:permit.operationId,state:'imported',importedAssetIds:['asset']}]);
   expect(f.commitIos).toHaveBeenCalledTimes(1);expect(f.commitIos.mock.calls[0][0]).toEqual(['staged-1']);expect(f.approve).toHaveBeenCalledTimes(1);
 });
 it('fails stale and expired grants before invoking service',async()=>{
   const f=fixture(),permit=await f.bridge.authorize(request());f.setTime(120001);
   expect(await f.bridge.execute(owner,permit.operationId)).toMatchObject({state:'failed',errorCode:'authorization_expired'});
   const fresh=fixture(),p=await fresh.bridge.authorize(request());fresh.setLive({...fresh.getLive(),revision:'rev3'});
   expect(await fresh.bridge.execute(owner,p.operationId)).toMatchObject({state:'stale'});
   expect(fresh.commitIos).not.toHaveBeenCalled();
 });
 it('cancel while waiting for staging blocks real atomic commit boundary',async()=>{
   const f=fixture();let resume!:()=>void;
   f.commitIos.mockImplementationOnce(async(_ids,check)=>{await new Promise<void>(r=>resume=r);if(!check())throw Error('cancelled');throw Error('unexpected commit');});
   const permit=await f.bridge.authorize(request()),pending=f.bridge.execute(owner,permit.operationId);
   expect(f.bridge.cancel(owner,permit.operationId).state).toBe('cancelled');resume();
   expect(await pending).toMatchObject({state:'cancelled',importedAssetIds:[]});expect(f.getLive().assetIds).toEqual([]);
 });
 it('project switch during staging aborts commit, never returns stale IDs',async()=>{
   const f=fixture();let resume!:()=>void;
   f.commitIos.mockImplementationOnce(async(_ids,check)=>{await new Promise<void>(r=>resume=r);if(!check())throw Error('stale');throw Error('unexpected commit');});
   const permit=await f.bridge.authorize(request()),pending=f.bridge.execute(owner,permit.operationId);
   f.setLive({workspaceId:'other',revision:'x',assetIds:['old']});resume();
   expect(await pending).toMatchObject({state:'stale',importedAssetIds:[]});
 });
 it('does not fabricate asset IDs when commit adapter gives wrong or empty receipt',async()=>{
   const f=fixture();f.commitIos.mockImplementationOnce(async(_ids,check)=>{check();return ['absent'];});
   const permit=await f.bridge.authorize(request());expect(await f.bridge.execute(owner,permit.operationId)).toMatchObject({state:'receipt_unverified',importedAssetIds:[]});
   const g=fixture();g.commitIos.mockImplementationOnce(async(_ids,check)=>{check();return [];});
   const next=await g.bridge.authorize(request());expect(await g.bridge.execute(owner,next.operationId)).toMatchObject({state:'receipt_unverified',importedAssetIds:[]});
 });
 it('tracks only approved existing link task, done without IDs is copied_only',async()=>{
   const f=fixture(),permit=await f.bridge.authorize(request('observe_link',['job-1']));
   f.observe.mockReturnValue({status:'downloading',processedBytes:42,totalBytes:100});expect(await f.bridge.execute(owner,permit.operationId)).toMatchObject({state:'observing',processedBytes:42,totalBytes:100});
   f.observe.mockReturnValue({status:'done',importedAssetIds:[]});expect(f.bridge.status(owner,permit.operationId)).toMatchObject({state:'copied_only',importedAssetIds:[]});
   expect(f.observe).toHaveBeenCalledWith('observe_link','job-1');expect(f.commitIos).not.toHaveBeenCalled();
 });
 it('observes DJI true asset receipt only in same workspace, cancel observation never cancels hardware',async()=>{
   const f=fixture(),permit=await f.bridge.authorize(request('observe_dji_usb',['task']));
   f.observe.mockReturnValue({status:'copying',processedBytes:20,totalBytes:100});await f.bridge.execute(owner,permit.operationId);
   f.observe.mockReturnValue({status:'done',importedAssetIds:['asset']});f.setLive({...f.getLive(),revision:'r2',assetIds:['asset']});
   expect(f.bridge.status(owner,permit.operationId)).toMatchObject({state:'imported',importedAssetIds:['asset']});
   f.setLive({workspaceId:'new',revision:'x',assetIds:['asset']});expect(f.bridge.status(owner,permit.operationId)).toMatchObject({state:'stale',importedAssetIds:[]});
   const g=fixture(),p=await g.bridge.authorize(request('observe_dji_download',['job']));g.observe.mockReturnValue({status:'queued'});await g.bridge.execute(owner,p.operationId);
   expect(g.bridge.cancel(owner,p.operationId).state).toBe('cancelled');
   expect(g.commitIos).not.toHaveBeenCalled();
 });
 it('binds real service shape with mocks, never exposes sensitive task snapshots',async()=>{
   const ios={importSelectedWithReceipt:vi.fn(async()=>({importedAssetIds:['ios-asset'],state:{private:'path'}}))} as unknown as Pick<IosImportPlugin,'importSelectedWithReceipt'>;
   const media={listTasks:()=>[{id:'m',status:'done',downloadedBytes:20,totalBytes:20,importedAssetIds:['m-asset'],sourceUrl:'private'} as VideoImportTask]};
   const dji={snapshot:()=>({tasks:[{id:'d',status:'done',downloadedBytes:12,size:12,importedAssetIds:['d-asset'],destPath:'private'}],usbTasks:[{id:'u',status:'copying',copiedBytes:4,size:40,sourcePath:'private'}]}) as DjiPluginStateSnapshot};
   const services=bindImportCapabilityServices(ios,media as Pick<MediaImportService,'listTasks'>,dji as Pick<DjiWirelessImportService,'snapshot'>);
   expect(await services.commitIos(['staged'],()=>true)).toEqual(['ios-asset']);
   for(const [intent,id] of [['observe_link','m'],['observe_dji_download','d'],['observe_dji_usb','u']] as const)expect(JSON.stringify(services.observe(intent,id))).not.toContain('private');
   expect(services.observe('observe_link','missing')).toBeUndefined();
 });
});
