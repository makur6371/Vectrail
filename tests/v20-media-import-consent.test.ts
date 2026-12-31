import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe,it,expect,beforeEach,afterEach,vi} from 'vitest';
import {ProjectStore} from '../src/main/state';
import {MediaImportService} from '../src/main/plugins/media-import/service';
import {BugPkAdapter,DtkNativeAdapter,YtDlpAdapter} from '../src/main/plugins/media-import/adapters';
import {getMediaImportSettings,saveMediaImportSettings} from '../src/main/settings';
describe('media route checks and URL forwarding consent',()=>{
 let root:string;let prev:string|undefined;
 beforeEach(()=>{prev=process.env.VECTRAIL_CACHE_DIR;root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-media-privacy-'));process.env.VECTRAIL_CACHE_DIR=root;});
 afterEach(()=>{vi.restoreAllMocks();if(prev)process.env.VECTRAIL_CACHE_DIR=prev;else delete process.env.VECTRAIL_CACHE_DIR;fs.rmSync(root,{recursive:true,force:true});});
 function oldProfile(saved:any){fs.mkdirSync(path.join(root,'Config'),{recursive:true});fs.writeFileSync(path.join(root,'Config','settings.json'),JSON.stringify({mediaImport:saved}));}
 it('fresh and legacy default-on require explicit opt-in; existing BugPk preference is respected',()=>{
  expect(getMediaImportSettings()).toMatchObject({enablePublicFallback:false,publicFallbackConsent:'denied'});
  oldProfile({enablePublicFallback:true,preferredEngine:'auto'});
  expect(getMediaImportSettings()).toMatchObject({enablePublicFallback:false,publicFallbackConsent:'legacy_pending'});
  saveMediaImportSettings({concurrentDownloads:2});
  expect(getMediaImportSettings()).toMatchObject({enablePublicFallback:false,publicFallbackConsent:'legacy_pending'});
  saveMediaImportSettings({enablePublicFallback:true});
  expect(getMediaImportSettings().enablePublicFallback).toBe(false);
  saveMediaImportSettings({enablePublicFallback:true,publicFallbackConsent:'granted'});
  expect(getMediaImportSettings().enablePublicFallback).toBe(true);
  saveMediaImportSettings({enablePublicFallback:false});
  expect(getMediaImportSettings()).toMatchObject({enablePublicFallback:false,publicFallbackConsent:'denied'});
  oldProfile({enablePublicFallback:true,preferredEngine:'bugpk'});
  expect(getMediaImportSettings()).toMatchObject({enablePublicFallback:true,publicFallbackConsent:'granted'});
 });
 it('init performs zero engine probes; explicit check reports local routes and does not contact public API',async()=>{
  const dt=vi.spyOn(DtkNativeAdapter.prototype,'healthCheck').mockResolvedValue({id:'dtk-native',available:true});
  const yt=vi.spyOn(YtDlpAdapter.prototype,'healthCheck').mockResolvedValue({id:'yt-dlp',available:false,binary:'yt-dlp',error:'missing'});
  const bg=vi.spyOn(BugPkAdapter.prototype,'healthCheck');
  const svc=new MediaImportService(new ProjectStore());await svc.init();
  expect(dt).not.toHaveBeenCalled();expect(yt).not.toHaveBeenCalled();expect(bg).not.toHaveBeenCalled();
  expect(svc.getHealth().state).toBe('unverified');
  const report=await svc.healthCheck();
  expect(dt).toHaveBeenCalledOnce();expect(yt).toHaveBeenCalledOnce();expect(bg).not.toHaveBeenCalled();
  expect(report.routes.map(r=>r.state)).toEqual(['available','unavailable','consent_required']);
  expect(svc.getHealth().state).toBe('ready');
  await svc.dispose();await svc.healthCheck();expect(dt).toHaveBeenCalledOnce();
 });
 it('rejects public adapter directly without consent and forwards only after opt-in, via mocked route',async()=>{
  const adapter=new BugPkAdapter();
  const url='https://www.kuaishou.com/short-video/synthetic';
  expect(adapter.supports('kuaishou',url,{...getMediaImportSettings(),enablePublicFallback:true})).toBe(false);
  await expect(adapter.resolve(url,{rawInput:url,platform:'kuaishou',settings:getMediaImportSettings()})).rejects.toThrow(/consent/);
  const publicResolver=vi.spyOn(BugPkAdapter.prototype,'resolve').mockResolvedValue({engine:'bugpk',sourceUrl:url,platform:'kuaishou',title:'mock',formats:[],gallery:[]} as any);
  const svc=new MediaImportService(new ProjectStore());await svc.init();
  await expect(svc.resolveLink(url)).rejects.toThrow(/explicitly allow/);
  expect(publicResolver).not.toHaveBeenCalled();
  saveMediaImportSettings({enablePublicFallback:true,publicFallbackConsent:'granted'});
  expect((await svc.resolveLink(url)).engine).toBe('bugpk');
  expect(publicResolver).toHaveBeenCalledOnce();
  saveMediaImportSettings({enablePublicFallback:false});
  await expect(svc.resolveLink(url)).rejects.toThrow(/explicitly allow/);
  expect(publicResolver).toHaveBeenCalledOnce();
 });
 it('revoking public consent aborts a pending authorized mock without falling back or recording a fake success',async()=>{
  const url='https://www.kuaishou.com/short-video/synthetic';
  saveMediaImportSettings({enablePublicFallback:true,publicFallbackConsent:'granted'});
  let begin!:()=>void;const started=new Promise<void>(resolve=>begin=resolve);
  vi.spyOn(BugPkAdapter.prototype,'resolve').mockImplementation(async(_url,context)=>new Promise((_resolve,reject)=>{
    context.signal!.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});begin();
  }));
  const svc=new MediaImportService(new ProjectStore());await svc.init();
  const pending=svc.resolveLink(url);const checked=expect(pending).rejects.toThrow(/cancelled/i);
  await started;svc.saveSettings({enablePublicFallback:false});
  await checked;
 });

});
