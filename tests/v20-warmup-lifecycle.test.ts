import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { MediaAsset, ScrubStripInfo } from '../src/shared/types';
import { createEmptyProject } from '../src/shared/project';
import { ProjectStore } from '../src/main/state';
import { ScrubCacheManager } from '../src/main/engine/scrubCache';
import * as ffmpeg from '../src/main/engine/ffmpeg';
import * as analyzer from '../src/main/engine/analyzer';

vi.mock('../src/main/engine/ffmpeg', async importOriginal => ({
  ...await importOriginal<typeof ffmpeg>(),
  extractThumbnailStrip: vi.fn(),
  extractWaveform: vi.fn(),
  probeHasAlpha: vi.fn(async()=>false),
  ensurePlayableProxy: vi.fn(async()=>undefined),
  probeMediaAsset: vi.fn(),
}));
vi.mock('../src/main/engine/analyzer', async importOriginal => ({
  ...await importOriginal<typeof analyzer>(),
  analyzeVisualAsset: vi.fn(async()=>({duration:1,samples:[]})),
  analyzeMusicAsset: vi.fn(async()=>undefined),
  computeClipSceneTags: vi.fn(()=>['synthetic']),
  getCachedTranscript: vi.fn(()=>undefined),
}));

function deferred<T>() { let resolve!: (v:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return {promise,resolve}; }
let tmp:string; let prior:string|undefined;
function asset(id:string, name=id,kind:MediaAsset['kind']='image'):MediaAsset {
  const p=path.join(tmp,name+'.test');fs.writeFileSync(p,'synthetic');
  return {id,name,path:p,kind,duration:1,width:32,height:32,fps:24,hasAudio:kind==='audio'};
}
beforeEach(()=>{
  tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-warm-qa-'));
  prior=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=tmp;
  vi.clearAllMocks();
  vi.mocked(ffmpeg.extractThumbnailStrip).mockImplementation(async a=>[a.name]);
  vi.mocked(ffmpeg.extractWaveform).mockImplementation(async()=>({peaksPerSecond:120,peaks:[0.1]}));
});
afterEach(()=>{if(prior===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=prior;fs.rmSync(tmp,{recursive:true,force:true});});

describe('bounded background warmup project lifecycle',()=>{
 it('serializes a batch (including duplicate) and waits until all complete', async()=>{
   const store=new ProjectStore();const all=Array.from({length:12},(_,i)=>asset(String(i)));
   store.project.assets=all;
   let active=0,peak=0;const gates=all.map(()=>deferred<string[]>());
   vi.mocked(ffmpeg.extractThumbnailStrip).mockImplementation(async a=>{active++;peak=Math.max(active,peak);const x=await gates[Number(a.id)].promise;active--;return x});
   const tasks=all.map(a=>store.warmAsset(a));tasks.push(store.warmAsset(all[0]));
   expect(ffmpeg.extractThumbnailStrip).toHaveBeenCalledTimes(1);
   for(let i=0;i<all.length;i++){
     gates[i].resolve([all[i].name]);await vi.waitFor(()=>expect(ffmpeg.extractThumbnailStrip).toHaveBeenCalledTimes(Math.min(i+2,all.length)));
   }
   await Promise.all(tasks);await store.waitForIdle();
   expect(peak).toBe(1);expect(Object.keys(store.thumbs)).toHaveLength(12);expect(Object.keys(store.clipAnalyses)).toHaveLength(12);
   store.dispose();
 });
 it('new/open clear stale derived maps, cancel queued jobs and prevent late writes even for same ID; valid reopen rewarms',async()=>{
   const store=new ProjectStore();const old=asset('shared','old'),queued=asset('queued'),next=asset('shared','new');
   store.project.assets=[old,queued];
   store.waveforms.prior={peaksPerSecond:120,peaks:[1]};store.thumbs.prior=['old'];
   store.musicAnalyses.prior={} as any;store.clipAnalyses.prior={} as any;store.sceneTags.prior=['old'];store.transcripts.prior={} as any;
   const hold=deferred<string[]>();let signal:AbortSignal|undefined;
   vi.mocked(ffmpeg.extractThumbnailStrip).mockImplementation(async(a,_count,s)=>{if(a.name==='old'){signal=s;return hold.promise;}return [a.name]});
   const oldTask=store.warmAsset(old);const oldQueued=store.warmAsset(queued);
   expect(signal?.aborted).toBe(false);
   const project=createEmptyProject();project.assets=[next];const fp=path.join(tmp,'reopen.vectrail');fs.writeFileSync(fp,JSON.stringify(project));
   store.openFromFile(fp);
   expect(signal?.aborted).toBe(true);expect(store.thumbs).toEqual({});expect(store.waveforms).toEqual({});expect(store.musicAnalyses).toEqual({});expect(store.clipAnalyses).toEqual({});expect(store.sceneTags).toEqual({});expect(store.transcripts).toEqual({});
   await oldQueued;expect(ffmpeg.extractThumbnailStrip).toHaveBeenCalledTimes(1);
   hold.resolve(['stale']);await oldTask;await store.waitForIdle();
   expect(store.thumbs).toEqual({shared:['new']});expect(ffmpeg.extractThumbnailStrip).toHaveBeenCalledTimes(2);
   expect(store.project.assets[0].path).toBe(next.path);expect(store.clipAnalyses.shared).toBeDefined();
   store.newProject();expect(store.thumbs).toEqual({});expect(store.clipAnalyses).toEqual({});
   store.openFromFile(fp);await store.waitForIdle();expect(store.thumbs).toEqual({shared:['new']});expect(fs.existsSync(next.path)).toBe(true);
   expect(fs.existsSync(old.path)).toBe(true);store.dispose();
 });
 it('disposal cancels a running waveform signal and resolves pending cancelled work',async()=>{
   const store=new ProjectStore();const a=asset('a','a','audio'),b=asset('b','b','audio');store.project.assets=[a,b];
   let signal:AbortSignal|undefined;vi.mocked(ffmpeg.extractWaveform).mockImplementation(async(_p,_r,s)=>{
     signal=s;return new Promise((_,reject)=>s?.addEventListener('abort',()=>reject(new Error('cancelled')),{once:true}));
   });
   const first=store.warmAsset(a),second=store.warmAsset(b);store.dispose();
   expect(signal?.aborted).toBe(true);await Promise.all([first,second]);await store.waitForIdle();
   expect(ffmpeg.extractWaveform).toHaveBeenCalledTimes(1);expect(store.waveforms).toEqual({});
 });
 it('scrub abort/reset suppresses late same-ID completions and allows new strip after old worker closes',async()=>{
   const ready=vi.fn();const m=new ScrubCacheManager(ready);
   const old=asset('same','old','video'),next=asset('same','next','video');const hold=deferred<ScrubStripInfo>();
   let signal:AbortSignal|undefined;
   const spy=vi.spyOn(m as unknown as {buildStrip(a:MediaAsset,s:AbortSignal):Promise<ScrubStripInfo|undefined>},'buildStrip').mockImplementation(async(a,s)=>{if(a.name==='old'){signal=s;return hold.promise;}return {rate:8,files:['fresh']};});
   m.enqueue(old);m.reset();expect(signal?.aborted).toBe(true);m.enqueue(next);expect(spy).toHaveBeenCalledTimes(1);
   hold.resolve({rate:8,files:['stale']});await m.waitForIdle();
   expect(m.get('same')).toEqual({rate:8,files:['fresh']});expect(ready).toHaveBeenCalledTimes(1);expect(ready).toHaveBeenCalledWith('same',{rate:8,files:['fresh']});
 });
});
