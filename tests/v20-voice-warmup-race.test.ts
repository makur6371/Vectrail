import {describe,it,expect,vi,beforeEach,afterEach} from 'vitest';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {execFileSync} from 'node:child_process';
import {ProjectStore} from '../src/main/state';import {VoiceDubbingService} from '../src/main/plugins/voice-dubbing/service';
import {getCloudAiConfig,saveCloudAiConfig} from '../src/main/settings';import {makeClipsForAsset} from '../src/shared/project';import {buildCaptionBlocks,defaultCaptionStyle} from '../src/shared/captions';
import * as ffmpeg from '../src/main/engine/ffmpeg';import * as analyzer from '../src/main/engine/analyzer';
import type {MediaAsset} from '../src/shared/types';
function deferred<T=void>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>resolve=r);return {promise,resolve};}
describe('voice result guard and trusted warmup race',()=>{
 let root:string,previous:string|undefined,previousCfg:ReturnType<typeof getCloudAiConfig>,store:ProjectStore,svc:VoiceDubbingService,source:MediaAsset,proxy:string,mp3:Buffer;
 beforeEach(()=>{
  root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-voice-warm-race-'));previous=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');previousCfg=getCloudAiConfig();saveCloudAiConfig({baseUrl:'https://voice-fixture.invalid/v1',apiKey:'synthetic-fixture'});
  const src=path.join(root,'source.mp4'),audio=path.join(root,'synthetic.mp3');proxy=path.join(root,'proxy.mp4');
  execFileSync(ffmpeg.FFMPEG_BIN,['-v','error','-f','lavfi','-i','color=c=blue:s=64x64:r=24','-t','1','-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-an',src]);
  fs.copyFileSync(src,proxy);
  execFileSync(ffmpeg.FFMPEG_BIN,['-v','error','-f','lavfi','-i','sine=frequency=440:duration=1','-c:a','libmp3lame','-threads','1',audio]);mp3=fs.readFileSync(audio);
  store=new ProjectStore();source={id:'source',path:src,name:'source.mp4',kind:'video',duration:1,width:64,height:64,fps:24,hasAudio:false};store.project.assets.push(source);store.project.clips.push(...makeClipsForAsset(store.project,source,0,'V1','A1'));
  vi.spyOn(ffmpeg,'extractThumbnailStrip').mockResolvedValue([]);vi.spyOn(analyzer,'analyzeVisualAsset').mockResolvedValue(undefined as any);vi.spyOn(analyzer,'getCachedTranscript').mockReturnValue(undefined);vi.spyOn(store.scrubCache,'enqueue').mockImplementation(()=>{});
  svc=new VoiceDubbingService(store,async()=>true);svc.init();
 });
 afterEach(async()=>{await svc.dispose();await store.waitForIdle();store.dispose();vi.restoreAllMocks();vi.unstubAllGlobals();saveCloudAiConfig(previousCfg);if(previous===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=previous;fs.rmSync(root,{recursive:true,force:true});});
 const response=()=>({ok:true,arrayBuffer:async()=>Uint8Array.from(mp3).buffer});
 it('delayed real warmup proxy during one authorized synthetic TTS call must not reject or discard verified speech',async()=>{
  const proxyStarted=deferred(),proxyGate=deferred<string>(),ttsStarted=deferred(),ttsGate=deferred();
  vi.spyOn(ffmpeg,'probeHasAlpha').mockResolvedValue(false);vi.spyOn(ffmpeg,'ensurePlayableProxy').mockImplementation(async()=>{proxyStarted.resolve();return proxyGate.promise;});
  const warm=store.warmAsset(source);await proxyStarted.promise;
  const fetcher=vi.fn().mockImplementation(async()=>{ttsStarted.resolve();await ttsGate.promise;return response()});vi.stubGlobal('fetch',fetcher);
  const job=svc.generateVoiceover({text:'synthetic request',start:0});const settled=job.then(v=>({ok:true as const,v}),e=>({ok:false as const,e}));
  await ttsStarted.promise;proxyGate.resolve(proxy);await warm;expect(store.project.assets[0].playablePath).toBe(proxy);ttsGate.resolve();
  const result=await settled;expect(result.ok,result.ok?'':String(result.e)).toBe(true);if(!result.ok)throw result.e;
  expect(fetcher).toHaveBeenCalledOnce();expect(fs.existsSync(result.v.filePath)).toBe(true);expect(store.project.assets.find(a=>a.id==='source')?.playablePath).toBe(proxy);expect(store.project.assets.some(a=>a.id===result.v.assetID)).toBe(true);
 },30000);
 it('translation draft cloned before TTS merges trusted alpha probe and removes obsolete proxy without losing captions',async()=>{
  source.playablePath=proxy;store.project.clips.forEach(c=>c.captioned=true);store.project.captions=defaultCaptionStyle();store.transcripts.source={duration:1,words:[{text:'hello.',start:0,end:.6}]};
  const alphaStarted=deferred(),alphaGate=deferred<boolean>(),ttsStarted=deferred(),ttsGate=deferred();
  vi.spyOn(ffmpeg,'probeHasAlpha').mockImplementation(async()=>{alphaStarted.resolve();return alphaGate.promise;});vi.spyOn(ffmpeg,'ensurePlayableProxy').mockResolvedValue(undefined);
  const warm=store.warmAsset(source);await alphaStarted.promise;
  const fetcher=vi.fn().mockImplementation(async(url:unknown)=>{if(String(url).endsWith('/chat/completions'))return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({items:buildCaptionBlocks(store.project,store.transcripts).map((_,idx)=>({idx,translation:'translated'}))})}}]})};ttsStarted.resolve();await ttsGate.promise;return response();});vi.stubGlobal('fetch',fetcher);
  const job=svc.translateProjectCaptions({targetLanguage:'Chinese',alsoGenerateDubbing:true});const settled=job.then(v=>({ok:true as const,v}),e=>({ok:false as const,e}));
  await ttsStarted.promise;alphaGate.resolve(true);await warm;expect(source.hasAlpha).toBe(true);expect(source.playablePath).toBeUndefined();ttsGate.resolve();
  const result=await settled;expect(result.ok,result.ok?'':String(result.e)).toBe(true);if(!result.ok)throw result.e;
  expect(fetcher).toHaveBeenCalledTimes(2);expect(result.v.dubbing).toBeTruthy();expect(store.project.assets.find(a=>a.id==='source')?.hasAlpha).toBe(true);expect(store.project.assets.find(a=>a.id==='source')?.playablePath).toBeUndefined();expect(store.project.captionFixes?.source?.[0]?.text).toContain('translated');
 },30000);
 async function editDuringTts(change:()=>void,expected:RegExp){
  const start=deferred(),gate=deferred();const fetcher=vi.fn().mockImplementation(async()=>{start.resolve();await gate.promise;return response()});vi.stubGlobal('fetch',fetcher);
  const job=svc.generateVoiceover({text:'synthetic one-shot',start:0});const settled=job.then(v=>({ok:true as const,v}),e=>({ok:false as const,e}));
  await start.promise;change();gate.resolve();const result=await settled;expect(result.ok).toBe(false);if(result.ok)throw Error('unexpected commit');expect(String(result.e)).toMatch(expected);expect(String(result.e)).toContain('Validated generated audio retained');expect(fetcher).toHaveBeenCalledOnce();
  const voices=fs.readdirSync(ffmpeg.getDurableDataDir('Voiceovers')).filter(n=>n.endsWith('.mp3'));expect(voices).toHaveLength(1);expect(fs.readFileSync(path.join(ffmpeg.getDurableDataDir('Voiceovers'),voices[0]))).toEqual(mp3);
  expect(store.project.assets.some(a=>a.id!=='source')).toBe(false);
 }
 it('real timeline mutation during paid TTS aborts commit, retains exactly one validated audio response',async()=>{
  await editDuringTts(()=>store.mutate(p=>{p.width=1280}),/Project changed/);expect(store.project.width).toBe(1280);
 });
 it('manual cache field mutation without host warmup provenance is not exempted',async()=>{
  await editDuringTts(()=>{source.playablePath=proxy},/Project changed/);expect(source.playablePath).toBe(proxy);
 });
 it('original media file fingerprint change without project JSON change still aborts commit',async()=>{
  await editDuringTts(()=>fs.appendFileSync(source.path,Buffer.from('changed')),/Project changed/);
 });
 it('provider configuration changes after approved request do not redirect or commit result',async()=>{
  await editDuringTts(()=>saveCloudAiConfig({baseUrl:'https://different-fixture.invalid/v1'}),/Provider configuration changed/);
 });
 it('project replacement after authorized request cannot import into the new project',async()=>{
  await editDuringTts(()=>store.newProject(),/Project changed/);expect(store.project.assets).toHaveLength(0);
 });

});
