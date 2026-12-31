import {describe,it,expect,vi,beforeEach,afterEach} from 'vitest';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {ProjectStore} from '../src/main/state';
import {IosImportPlugin} from '../src/main/plugins/ios-import/service';
import {NekoDropWatcher} from '../src/main/plugins/ios-import/nekodrop';
import {iosUsbService} from '../src/main/plugins/ios-import/usbService';
import * as wireless from '../src/main/plugins/ios-import/wireless';
describe('iPhone channel readiness and folder watcher stop',()=>{
 let root:string;
 beforeEach(()=>{root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-ios-route-'))});
 afterEach(()=>{vi.restoreAllMocks();fs.rmSync(root,{recursive:true,force:true});});
 it('does not probe hardware in init/health; platform limits and external app status are truthful',async()=>{
  const usb=vi.spyOn(iosUsbService,'listDevices');const lane=vi.spyOn(wireless,'getLocalSendInterfaceStatus').mockReturnValue({interfaces:[{name:'mock',address:'192.168.1.5',netmask:'255.255.255.0'}]});
  const plugin=new IosImportPlugin(new ProjectStore(),root);plugin.init();expect(plugin.getHealth().state).toBe('unverified');
  expect(usb).not.toHaveBeenCalled();expect(lane).not.toHaveBeenCalled();
  const s=plugin.openDialog();expect(s.routes.usb).toBe(process.platform==='win32'?'unchecked':'unsupported');expect(s.routes.wifi).toBe('available');expect(s.routes.nekodrop).toBe('external_unverified');
  await plugin.dispose();const stopped=plugin.snapshot();
  expect(stopped.routes.wifi).toBe('disabled');expect(stopped.routes.nekodrop).toBe('disabled');expect(stopped.wifi.running).toBe(false);
  expect(usb).not.toHaveBeenCalled();
 });
 it('closing immediately after start cannot leave a hidden NekoDrop watcher or timer',async()=>{
  const ev=vi.fn();const watcher=new NekoDropWatcher(ev);
  const starting=watcher.start(path.join(root,'inbox'),path.join(root,'staging'),10);
  await watcher.stop();await starting;
  expect(watcher.isWatching()).toBe(false);
  await new Promise(resolve=>setTimeout(resolve,35));expect(ev).not.toHaveBeenCalled();await watcher.stop();
 });
 it('folder listening is not equivalent to an AirDrop/device connection; closing clears listeners',async()=>{
  vi.spyOn(wireless,'getLocalSendInterfaceStatus').mockReturnValue({interfaces:[]});
  const plugin=new IosImportPlugin(new ProjectStore(),root);plugin.init();plugin.openDialog();
  const state=await plugin.startNekodrop(path.join(root,'inbox'));
  expect(state.routes.nekodrop).toBe('listening');expect(state.routes.wifi).toBe('blocked');expect(plugin.getHealth().state).toBe('busy');
  const closed=await plugin.closeDialog();expect(closed.routes.nekodrop).toBe('external_unverified');expect(closed.nekodrop?.watching).toBe(false);expect(plugin.getHealth().state).toBe('unverified');
 });
});
