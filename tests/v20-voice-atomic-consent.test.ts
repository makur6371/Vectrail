import {describe,it,expect,vi,beforeEach,afterEach} from 'vitest';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {ProjectStore} from '../src/main/state';
import {VoiceDubbingService} from '../src/main/plugins/voice-dubbing/service';
import {saveCloudAiConfig} from '../src/main/settings';
import {makeClipsForAsset} from '../src/shared/project';
import {buildCaptionBlocks,defaultCaptionStyle} from '../src/shared/captions';
import * as ffmpeg from '../src/main/engine/ffmpeg';
describe('cloud voice boundaries and atomic project result',()=>{
 let root:string;let previous:string|undefined;
 beforeEach(()=>{root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-voice-atomic-'));previous=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=root;});
 afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();if(previous)process.env.VECTRAIL_CACHE_DIR=previous;else delete process.env.VECTRAIL_CACHE_DIR;fs.rmSync(root,{recursive:true,force:true});});
 function source(){
  const store=new ProjectStore();vi.spyOn(store,'warmAsset').mockResolvedValue(undefined);
  const asset={id:'input',name:'input.mp3',path:path.join(root,'source.mp3'),kind:'audio',duration:10,hasAudio:true} as any;
  store.project.assets.push(asset);const clips=makeClipsForAsset(store.project,asset,0,'V1','A1');clips.forEach(c=>c.captioned=true);store.project.clips.push(...clips);store.project.captions=defaultCaptionStyle();
  store.transcripts.input={duration:10,words:[{text:'first',start:0,end:1},{text:'sentence.',start:1,end:2},{text:'second',start:3,end:4},{text:'sentence.',start:4,end:5}]};
  return store;
 }
 function cfg(){saveCloudAiConfig({baseUrl:'https://openai.invalid/v1',apiKey:'fake-general-key'});}
 function audioMock(){vi.spyOn(ffmpeg,'probeMediaAsset').mockImplementation(async file=>({id:'generated',name:'generated.mp3',path:file,kind:'audio',duration:4,hasAudio:true}) as any);}
 function jsonTranslation(store:ProjectStore){return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({items:buildCaptionBlocks(store.project,store.transcripts).map((_,idx)=>({idx,translation:'translated '+idx}))})}}]})}}
 const ttsSuccess=()=>({ok:true,arrayBuffer:async()=>new Uint8Array([1,2,3,4]).buffer});
 it('headless and declined requests cannot send any text',async()=>{
  cfg();const spy=vi.fn();vi.stubGlobal('fetch',spy);const store=source();
  const headless=new VoiceDubbingService(store);headless.init();
  await expect(headless.generateVoiceover({text:'secret text'})).rejects.toThrow(/explicit user confirmation/);
  const declined=new VoiceDubbingService(store,async()=>false);declined.init();
  await expect(declined.generateVoiceover({text:'secret text'})).rejects.toThrow(/declined/);expect(spy).not.toHaveBeenCalled();
 });
 it('ElevenLabs requires its dedicated config and uses only that key',async()=>{
  cfg();audioMock();const fetcher=vi.fn().mockResolvedValue(ttsSuccess());vi.stubGlobal('fetch',fetcher);
  const authorizer=vi.fn().mockResolvedValue(true);const svc=new VoiceDubbingService(source(),authorizer);svc.init();
  saveCloudAiConfig({asrProvider:'elevenlabs',asrApiKey:''});
  await expect(svc.generateVoiceover({text:'text',provider:'elevenlabs'})).rejects.toThrow(/dedicated ElevenLabs/);
  expect(fetcher).not.toHaveBeenCalled();expect(authorizer).not.toHaveBeenCalled();
  saveCloudAiConfig({asrProvider:'elevenlabs',asrApiKey:'dedicated-fake'});
  expect(svc.getStatus().routes.find(r=>r.id==='elevenlabs')).toMatchObject({configured:true,verified:false});
  await svc.generateVoiceover({text:'text',provider:'elevenlabs'});
  expect(fetcher.mock.calls[0][0]).toContain('api.elevenlabs.io');
  expect(fetcher.mock.calls[0][1].headers['xi-api-key']).toBe('dedicated-fake');
  expect(JSON.stringify(authorizer.mock.calls)).not.toContain('dedicated-fake');
  expect(svc.getStatus().routes.find(r=>r.id==='elevenlabs')).toMatchObject({configured:true,verified:true});
 });
 it('if TTS fails after translation, no partial captions/assets/track are committed',async()=>{
  cfg();const store=source();const before=JSON.stringify(store.project);const svc=new VoiceDubbingService(store,async()=>true);svc.init();
  vi.stubGlobal('fetch',vi.fn().mockImplementation(async url=>String(url).endsWith('/chat/completions')?jsonTranslation(store):{ok:false,status:503}));
  await expect(svc.translateProjectCaptions({targetLanguage:'English',alsoGenerateDubbing:true})).rejects.toThrow(/503/);
  expect(JSON.stringify(store.project)).toBe(before);expect(store.undo()).toBe(false);
 });
 it('successful combined translation/TTS stages validated audio and commits both with a single undo',async()=>{
  cfg();audioMock();const store=source();const before=JSON.stringify(store.project);const authorize=vi.fn().mockResolvedValue(true);const svc=new VoiceDubbingService(store,authorize);svc.init();
  vi.stubGlobal('fetch',vi.fn().mockImplementation(async url=>String(url).endsWith('/chat/completions')?jsonTranslation(store):ttsSuccess()));
  const result=await svc.translateProjectCaptions({targetLanguage:'English',alsoGenerateDubbing:true});
  expect(result.blocksTranslated).toBeGreaterThan(0);expect(result.dubbing).toBeTruthy();expect(fs.existsSync(result.dubbing!.filePath)).toBe(true);
  expect(store.project.assets).toHaveLength(2);expect(Object.keys(store.project.captionFixes??{})).toContain('input');
  expect(authorize).toHaveBeenCalledOnce();expect(authorize.mock.calls[0][0].recipients).toHaveLength(2);
  expect(store.undo()).toBe(true);expect(JSON.stringify(store.project)).toBe(before);expect(store.undo()).toBe(false);
 });
 it('disable aborts pending request and prevents late project writes',async()=>{
  cfg();const store=source();const before=JSON.stringify(store.project);const svc=new VoiceDubbingService(store,async()=>true);svc.init();
  let begin!:()=>void;const started=new Promise<void>(resolve=>begin=resolve);
  vi.stubGlobal('fetch',vi.fn().mockImplementation((_url,options)=>new Promise((_resolve,reject)=>{options.signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});begin();})));
  const pending=svc.generateVoiceover({text:'text'});const checked=expect(pending).rejects.toThrow(/cancelled/);await started;expect(svc.getHealth().state).toBe('busy');await svc.dispose();await checked;
  expect(JSON.stringify(store.project)).toBe(before);expect(svc.getStatus().busy).toBe(false);
 });
 it('provider changes during confirmation block sending to a different destination',async()=>{
  cfg();const mock=vi.fn();vi.stubGlobal('fetch',mock);
  const svc=new VoiceDubbingService(source(),async()=>{saveCloudAiConfig({baseUrl:'https://other.invalid/v1'});return true;});svc.init();
  await expect(svc.generateVoiceover({text:'text'})).rejects.toThrow(/configuration changed/);expect(mock).not.toHaveBeenCalled();
 });
});
