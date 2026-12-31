import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {execFileSync} from 'node:child_process';
import {it,expect} from 'vitest';
import {resolveSceneResource,isMotionRequest,injectMotionRuntime} from '../src/main/engine/codeMotionIsolation';
import {previewCodeMotionFrames,renderCodeMotionVideo} from '../src/main/engine/codeMotion';
import {FFMPEG_BIN,FFPROBE_BIN} from '../src/main/engine/ffmpeg';

it('scoped scene accepts actual local files only, rejects traversal, symlink, URL credentials and sensitive schemes',()=>{
 const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'vt-isolate-policy-'));
 try{
  const scene=path.join(root,'scene');fs.mkdirSync(scene);fs.writeFileSync(path.join(scene,'entry.html'),'<html>fixture</html>');fs.writeFileSync(path.join(root,'outside.js'),'fixture');fs.symlinkSync(path.join(root,'outside.js'),path.join(scene,'alias.js'));
  expect(resolveSceneResource(scene,'vectrail-motion://scene/entry.html')?.file).toBe(path.join(scene,'entry.html'));
  for(const url of ['vectrail-motion://scene/alias.js','vectrail-motion://scene/%2e%2e%2foutside.js','vectrail-motion://scene/..%5coutside.js','vectrail-motion://scene/entry.html?anything=1','vectrail-motion://evil/entry.html','vectrail-motion://user:pass@scene/entry.html','file:///synthetic/outside.js','https://example.invalid/'])expect(resolveSceneResource(scene,url)).toBeUndefined();
  for(const url of ['http://127.0.0.1:9999/','https://example.invalid/','vectrail-media://local?path=/synthetic','vectrail-webimport://preview','file:///synthetic','ws://127.0.0.1:9999/'])expect(isMotionRequest(url)).toBe(false);
  expect(injectMotionRuntime('<!doctype html><html><head><script>test()</script></head></html>','window.boot=1')).toContain('<head><script>window.boot=1</script><script>test()');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

it('actual offscreen browser renders local multi-file scene with no Node/preload bridge or external network, real MP4 and 3D preview',async()=>{
 const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'vt-isolate-render-')),old=process.env.VECTRAIL_CACHE_DIR;process.env.VECTRAIL_CACHE_DIR=path.join(root,'cache');
 const scene=path.join(root,'scene');fs.mkdirSync(scene);
 let external=0;const srv=http.createServer((_req,res)=>{external++;res.end('synthetic only');});
 await new Promise<void>(r=>srv.listen(0,'127.0.0.1',r));const endpoint='http://127.0.0.1:'+(srv.address() as any).port+'/fixture';
 try{
  fs.writeFileSync(path.join(scene,'style.css'),'body{margin:0;background:rgb(200,0,0)}');
  fs.writeFileSync(path.join(scene,'scene.js'),"window.__fixtureJs=true;");
  fs.writeFileSync(path.join(scene,'entry.html'),`<!doctype html><html><head><link rel="stylesheet" href="./style.css"><script src="./scene.js"></script></head><body><script>window.__vectrailSeek=()=>{document.body.style.background=(window.__fixtureJs&&typeof THREE==='object'&&typeof window.__vectrailMotion==='object'&&typeof require==='undefined'&&typeof process==='undefined'&&typeof window.vectrail==='undefined')?'rgb(0,180,0)':'rgb(200,0,0)';};fetch(${JSON.stringify(endpoint)}).catch(()=>{});fetch('vectrail-media://local?path=/synthetic/does-not-exist').catch(()=>{});const image=new Image();image.src=${JSON.stringify(endpoint)};window.open(${JSON.stringify(endpoint)});</script></body></html>`);
  const spec={template:'custom_html' as const,htmlPath:path.join(scene,'entry.html'),width:320,height:180,duration:.5,fps:10};
  const prev=await previewCodeMotionFrames(spec,[.2]);expect(prev.base64.length).toBeGreaterThan(500);
  const pixel=execFileSync(FFMPEG_BIN,['-v','error','-i','pipe:0','-vf','scale=1:1','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'],{input:Buffer.from(prev.base64,'base64'),windowsHide:true});expect(pixel[1]).toBeGreaterThan(140);expect(pixel[0]).toBeLessThan(35);expect(pixel[2]).toBeLessThan(35);
  const movie=await renderCodeMotionVideo(spec);const probe=JSON.parse(execFileSync(FFPROBE_BIN,['-v','error','-show_entries','stream=width,height,codec_name,nb_frames','-of','json',movie.filePath],{encoding:'utf8'}));expect(probe.streams[0]).toMatchObject({width:320,height:180,codec_name:'h264',nb_frames:'5'});
  const three=await previewCodeMotionFrames({template:'holo_3d',width:320,height:180,duration:.5,fps:10,title:'Synthetic Three'},[.1,.3]);expect(three.base64.length).toBeGreaterThan(1000);expect(external).toBe(0);
 }finally{srv.closeAllConnections();await new Promise<void>(r=>srv.close(()=>r()));if(old===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=old;fs.rmSync(root,{recursive:true,force:true});}
},90000);

import {assertDraftToolSafe} from '../src/main/mcp/draftSafety';
import type {ProjectStore} from '../src/main/state';
it('Agent draft accepts only current managed project scene and actual approved image asset, not arbitrary path',()=>{
 const root=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'vt-motion-draft-scope-'));
 try{
  const project=path.join(root,'project');fs.mkdirSync(project);const allowed=path.join(project,'scene.html'),outside=path.join(root,'outside.html'),image=path.join(project,'image.png'),other=path.join(root,'other.png');
  for(const p of [allowed,outside,image,other])fs.writeFileSync(p,'synthetic fixture');
  const store={isDraft:true,filePath:path.join(project,'project.vectrail'),project:{workspace:{id:'synthetic'},assets:[{kind:'image',path:image}]}} as unknown as ProjectStore;
  expect(()=>assertDraftToolSafe(store,'render_code_motion',{html_path:allowed,image_path:image})).not.toThrow();
  expect(()=>assertDraftToolSafe(store,'preview_code_motion',{html_path:outside})).toThrow();
  expect(()=>assertDraftToolSafe(store,'render_code_motion',{image_path:other})).toThrow();
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
