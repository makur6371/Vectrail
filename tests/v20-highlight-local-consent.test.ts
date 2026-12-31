import {describe,it,expect,vi,beforeEach,afterEach} from 'vitest';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {ProjectStore} from '../src/main/state';
import {HighlightClipperService} from '../src/main/plugins/highlight-clipper/service';
import {saveCloudAiConfig} from '../src/main/settings';
import * as analyzer from '../src/main/engine/analyzer';
describe('highlight local default and explicit cloud semantics',()=>{
 let root:string;let previous:string|undefined;
 beforeEach(()=>{ previous=process.env.VECTRAIL_CACHE_DIR;root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-highlight-local-'));process.env.VECTRAIL_CACHE_DIR=root;});
 afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();if(previous)process.env.VECTRAIL_CACHE_DIR=previous;else delete process.env.VECTRAIL_CACHE_DIR;fs.rmSync(root,{recursive:true,force:true});});
 function fixture(){
  const store=new ProjectStore();
  const asset={id:'source',name:'synthetic.mp4',path:path.join(root,'synthetic.mp4'),kind:'video',duration:30,hasAudio:true,width:640,height:360} as any;
  fs.writeFileSync(asset.path,'synthetic'); store.project.assets.push(asset);
  store.transcripts.source={duration:30,words:Array.from({length:30},(_,i)=>({start:i,end:i+.9,text:i%6===5?'重点。':'内容'}))};
  const svc=new HighlightClipperService(store);svc.init();return {store,svc,asset};
 }
 it('configured cloud key never automatically sends a transcript; explicit cloud path succeeds using mocked fetch',async()=>{
  saveCloudAiConfig({baseUrl:'https://example.invalid/v1',apiKey:'synthetic'});
  const fake=vi.fn().mockResolvedValue({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({highlights:[{title:'mock',start:0,end:12,hookScore:90}]})}}]})});
  vi.stubGlobal('fetch',fake);
  const {svc}=fixture();
  const local=await svc.extractHighlightsCloudFirst('source',{minDuration:4,maxDuration:16,maxClips:2});
  expect(local.every(x=>x.source==='local')).toBe(true);expect(fake).not.toHaveBeenCalled();
  const cloud=await svc.extractHighlightsCloudFirst('source',{preferCloud:true,minDuration:4,maxDuration:16});
  expect(cloud[0].source).toBe('cloud');expect(fake).toHaveBeenCalledOnce();
 });
 it('explicit cloud failure is reported; no automatic local substitute is claimed',async()=>{
  saveCloudAiConfig({baseUrl:'https://example.invalid/v1',apiKey:'synthetic'});
  vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('synthetic failure')));
  const {svc}=fixture();
  await expect(svc.extractHighlightsCloudFirst('source',{preferCloud:true})).rejects.toThrow(/synthetic failure/);
 });
 it('stopping enabled highlight plugin aborts a mocked running semantic request',async()=>{
  saveCloudAiConfig({baseUrl:'https://example.invalid/v1',apiKey:'synthetic'});
  let begin!:()=>void;const started=new Promise<void>(resolve=>begin=resolve);
  vi.stubGlobal('fetch',vi.fn().mockImplementation((_url, options)=>new Promise((_resolve,reject)=>{options.signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});begin();})));
  const {svc}=fixture();const pending=svc.extractHighlightsCloudFirst('source',{preferCloud:true});const checked=expect(pending).rejects.toThrow(/cancelled/);
  await started;expect(svc.getHealth().state).toBe('busy');svc.dispose();await checked;expect(svc.cancelCloud()).toBe(false);
 });
 it('local-only ProjectStore transcription passes neither cloud nor model-download permission',async()=>{
  const {store}=fixture();const stub=vi.spyOn(analyzer,'transcribeMediaAsset').mockResolvedValue({duration:30,words:[]});
  await store.transcribeAsset('source','auto',{localOnly:true});
  expect(stub).toHaveBeenCalledWith(expect.objectContaining({id:'source'}),'auto',expect.objectContaining({allowCloud:false,allowModelDownload:false}));
 });
 it('cloud ASR uses the same cancellation boundary before returning text to the work area',async()=>{
  const {svc,store}=fixture();let begin!:()=>void;const started=new Promise<void>(resolve=>begin=resolve);
  vi.spyOn(store,'transcribeAsset').mockImplementation((_asset,_language,options)=>new Promise((_resolve,reject)=>{
   expect(options).toMatchObject({cloudOnly:true});
   options!.cancellation!.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});begin();
  }));
  const pending=svc.transcribeCloud('source');const checked=expect(pending).rejects.toThrow(/cancelled/i);
  await started;expect(svc.cancelCloud()).toBe(true);
  await checked;
 });

});
