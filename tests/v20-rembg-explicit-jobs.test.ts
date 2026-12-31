import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe,it,expect,beforeEach,afterEach,vi } from 'vitest';
import { ProjectStore } from '../src/main/state';
import { RembgMattingService, runCommandStreaming } from '../src/main/plugins/rembg-matting/service';

describe('rembg explicit preparation and cancellation',()=>{
 let root:string; let prevCache:string|undefined; let prevHome:string|undefined;
 beforeEach(()=>{root=fs.mkdtempSync(path.join(os.tmpdir(),'vt-rembg-jobs-'));prevCache=process.env.VECTRAIL_CACHE_DIR;prevHome=process.env.U2NET_HOME;process.env.VECTRAIL_CACHE_DIR=root;process.env.U2NET_HOME=path.join(root,'models');});
 afterEach(()=>{if(prevCache)process.env.VECTRAIL_CACHE_DIR=prevCache;else delete process.env.VECTRAIL_CACHE_DIR;if(prevHome)process.env.U2NET_HOME=prevHome;else delete process.env.U2NET_HOME;vi.restoreAllMocks();fs.rmSync(root,{recursive:true,force:true});});
 function fixture(){
  const store=new ProjectStore(); const file=path.join(root,'source.png'); fs.writeFileSync(file,'mock source');
  const asset={id:'source',kind:'image',name:'source.png',path:file,duration:5,width:64,height:64} as any;
  store.project.assets.push(asset);
  return {store,svc:new RembgMattingService(store)};
 }
 it('never installs runtime or prepares model through cutout API',async()=>{
  const {svc}=fixture();
  const install=vi.spyOn(svc,'installRuntime');const prepare=vi.spyOn(svc,'prepareModel');
  vi.spyOn(svc,'resolvePythonPath').mockResolvedValue(undefined);
  await expect(svc.removeBackground({assetId:'source'})).rejects.toThrow(/Install Runtime explicitly/);
  vi.spyOn(svc,'resolvePythonPath').mockResolvedValue(process.execPath);
  await expect(svc.removeBackground({assetId:'source'})).rejects.toThrow(/explicitly Prepare Model/);
  expect(install).not.toHaveBeenCalled();expect(prepare).not.toHaveBeenCalled();
 });
 it('runs an already cached model path with synthetic worker and no model install',async()=>{
  const {store,svc}=fixture();
  fs.mkdirSync(process.env.U2NET_HOME!,{recursive:true});fs.writeFileSync(path.join(process.env.U2NET_HOME!,'u2net_human_seg.onnx'),'synthetic weights');
  // Fake executable writes the requested PNG path; no Python package/model/network.
  const worker=path.join(root,'worker.js');
  fs.writeFileSync(worker,'#!/usr/bin/env node\nconst fs=require("fs");const c=JSON.parse(fs.readFileSync(process.argv[3],"utf8"));fs.writeFileSync(c.output_path,Buffer.alloc(200,1));\n',{mode:0o755});
  vi.spyOn(svc,'resolvePythonPath').mockResolvedValue(worker);
  vi.spyOn(store,'importFiles').mockImplementation(async files=>[{id:'output',kind:'image',name:'output',path:files[0],duration:4,width:64,height:64}] as any);
  const result=await svc.removeBackground({assetId:'source'});
  expect(fs.existsSync(result.outputPath)).toBe(true);
  expect(fs.statSync(result.outputPath).size).toBe(200);
  expect(svc.cancel()).toBe(false);
 });
 it('kills cancellable worker and rejects without reporting completion',async()=>{
   const ac=new AbortController();
   const child=runCommandStreaming(process.execPath,['-e','setInterval(()=>{},1000)'],undefined,ac.signal);
   const checked=expect(child).rejects.toThrow(/Cancelled/);
   setTimeout(()=>ac.abort(),50);
   await checked;
 });
});
