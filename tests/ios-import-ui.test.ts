import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import {ProjectStore} from '../src/main/state';
import {IosImportPlugin,verifyIosTransferFile,importVerifiedIosFiles} from '../src/main/plugins/ios-import/service';
import {iosUsbService} from '../src/main/plugins/ios-import/usbService';
import * as ffmpeg from '../src/main/engine/ffmpeg';
import {PLUGIN_MARKETPLACE_CATALOG} from '../src/shared/pluginMarketplace';

let root:string;
beforeEach(()=>{root=fs.mkdtempSync(path.join(os.tmpdir(),'vr-ios-ui-'));});
afterEach(()=>{vi.restoreAllMocks();fs.rmSync(root,{recursive:true,force:true});});
function sample(dir:string,name='test.mov'){
  const file=path.join(dir,name);fs.writeFileSync(file,Buffer.alloc(44));return {id:name,name,path:file,size:44};
}
function fixture(){
  const store=new ProjectStore();vi.spyOn(store,'warmAsset').mockResolvedValue(undefined);
  vi.spyOn(ffmpeg,'probeMediaAsset').mockImplementation(async p=>({id:path.basename(p),path:p,name:path.basename(p),kind:'video',duration:1,width:640,height:360,fps:24,hasAudio:false}));
  return store;
}
describe('iPhone import UI service',()=>{
  it('is an actionable beta marketplace plugin, not a roadmap promise',()=>{
    const p=PLUGIN_MARKETPLACE_CATALOG.find(x=>x.id==='apple-ios-import');
    expect(p).toMatchObject({runtimePluginId:'apple-ios-import',actionType:'open_ios',status:'installed'});
    expect(p?.version).toMatch(/Beta/i);
    expect(PLUGIN_MARKETPLACE_CATALOG.find(x=>x.id==='digital-human-avatar')?.status).toBe('coming_soon');
  });
  it('checks local path containment and size',()=>{
    const dir=path.join(root,'selected');fs.mkdirSync(dir);
    const f=sample(dir);expect(verifyIosTransferFile(dir,f).size).toBe(44);
    expect(()=>verifyIosTransferFile(dir,{...f,size:43})).toThrow();
    expect(()=>verifyIosTransferFile(dir,sample(root,'outside.mov'))).toThrow();
  });
  it('does not mutate the project on partial unsupported import, only commits all verified files as one undo',async()=>{
    const store=fixture(),f=sample(root),g=sample(root,'second.mov'),invalid=sample(root,'image.heic');
    const before=JSON.stringify(store.project);
    await expect(importVerifiedIosFiles(store,[f,invalid])).rejects.toThrow(/not supported/);
    expect(JSON.stringify(store.project)).toBe(before);
    const original=vi.mocked(ffmpeg.probeMediaAsset).getMockImplementation()!;
    vi.mocked(ffmpeg.probeMediaAsset).mockImplementation(async p=>{if(p===g.path)throw new Error('probe failed');return original(p);});
    await expect(importVerifiedIosFiles(store,[f,g])).rejects.toThrow('probe failed');
    expect(JSON.stringify(store.project)).toBe(before);
    vi.mocked(ffmpeg.probeMediaAsset).mockImplementation(original);
    await importVerifiedIosFiles(store,[f,g]);
    expect(store.project.assets).toHaveLength(2);expect(store.project.clips).toHaveLength(0);
    expect(store.undo()).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
  });
  it('rejects a project change during probing',async()=>{
    const store=fixture(),f=sample(root);
    vi.mocked(ffmpeg.probeMediaAsset).mockImplementationOnce(async p=>{
      store.newProject();
      return {id:'test',name:'test',path:p,kind:'video',duration:1,width:640,height:360,fps:24,hasAudio:false};
    });
    await expect(importVerifiedIosFiles(store,[f])).rejects.toThrow(/Project changed/);
    expect(store.project.assets).toHaveLength(0);
  });
  it('only scans after explicit open and copies enumerated IDs, retains staged files until explicit import',async()=>{
    const store=fixture(),scan=vi.spyOn(iosUsbService,'listDevices').mockResolvedValue({driverAvailable:true,devices:[{id:'device',name:'iPhone',connection:'usb'}]});
    vi.spyOn(iosUsbService,'listMedia').mockResolvedValue([{id:'item',name:'one.mov',kind:'video',size:44}]);
    const copy=vi.spyOn(iosUsbService,'copySelected').mockImplementation(async req=>{const f=sample(req.directory,'one.mov');return {files:[{id:'item',path:f.path,size:44}],errors:[],cancelled:false};});
    const plugin=new IosImportPlugin(store,root);
    expect(plugin.snapshot().wifi.running).toBe(false);plugin.init();
    await expect(plugin.scanUsb()).rejects.toThrow(/Open/);
    expect(scan).not.toHaveBeenCalled();plugin.openDialog();
    await plugin.scanUsb();await plugin.listUsbMedia('device');
    await expect(plugin.copyUsb('device',['unknown'])).rejects.toThrow(/Select/);expect(copy).not.toHaveBeenCalled();
    const copied=await plugin.copyUsb('device',['item']);expect(copied.staged).toHaveLength(1);
    expect(store.project.assets).toHaveLength(0);
    await expect(plugin.importSelectedWithReceipt([copied.staged[0].id],()=>false)).rejects.toThrow(/Project changed/);
    expect(store.project.assets).toHaveLength(0);expect(plugin.snapshot().staged[0].imported).toBe(false);
    const receipt=await plugin.importSelectedWithReceipt([copied.staged[0].id]);expect(store.project.assets).toHaveLength(1);
    expect(receipt.importedAssetIds).toEqual(store.project.assets.map(asset=>asset.id));
    expect(receipt.state.staged[0].imported).toBe(true);
    await plugin.closeDialog();expect(plugin.snapshot().wifi.running).toBe(false);expect(plugin.snapshot().media).toHaveLength(0);
  });
});
