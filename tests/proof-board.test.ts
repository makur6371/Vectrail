import {describe,it,expect} from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {appendProofBoard,PROOF_BOARD_ID,proofBoardLayout} from '../src/shared/referenceProofBoard';
import {createEmptyProject} from '../src/shared/project';
import {getResourcePreset,createResourceValues} from '../src/shared/editingResourceCatalog';
import {ProjectStore} from '../src/main/state';
import {callMCPTool} from '../src/main/mcp/tools';
import {execFileSync} from 'node:child_process';
import {FFMPEG_BIN} from '../src/main/engine/ffmpeg';
import {encodeRgbaPng} from '../src/main/engine/boardGenerator';
describe('Native editable proof board',()=>{
 it('retains three editable media slots, safe placeholders, discoverability and two layouts',()=>{
   const r=getResourcePreset(PROOF_BOARD_ID)!;expect(r.route).toBe('appendProofBoard');expect(r.visualIntents).toContain('comparison');
   expect(r.parameters.filter(x=>x.type==='asset-id').map(x=>x.key)).toEqual(['assetId','secondAssetId','thirdAssetId']);
   for(const [w,h] of [[360,640],[640,360]]){
     const p=createEmptyProject(w,h,30),before=JSON.stringify(p),after=appendProofBoard(p,{start:1,duration:3},true);
     expect(JSON.stringify(p)).toBe(before);expect(after.project.clips.some(c=>c.text?.string.includes('布局示意'))).toBe(true);
     expect(after.project.clips.some(c=>c.kind==='audio')).toBe(false);
     const g=proofBoardLayout(w,h);
     expect(g.left.x+g.left.w/2).toBeLessThan(g.right.x-g.right.w/2);
     expect(g.right.y+g.right.h/2).toBeLessThan(g.timeline.y-g.timeline.h/2);
   }
 });
 it('actual MCP preview and apply bind three genuine input assets; sibling clips unchanged and one undo',async()=>{
   const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-proof-board-'));
   for(const [i,[r,g,b]] of [[240,70,40],[40,200,150],[40,75,180]].entries()){
     const w=i===2?180:90,h=i===2?70:160,bytes=Buffer.alloc(w*h*4);
     for(let j=0;j<w*h;j++){bytes[4*j]=r;bytes[4*j+1]=g;bytes[4*j+2]=b;bytes[4*j+3]=255;}
     fs.writeFileSync(path.join(temp,'fixture-'+i+'.png'),encodeRgbaPng(w,h,bytes));
   }
   for(const [w,h] of [[360,640],[640,360]]){
     const store=new ProjectStore();store.replaceProject(createEmptyProject(w,h,15),false);
     const assets=await store.importFiles([0,1,2].map(i=>path.join(temp,'fixture-'+i+'.png')));
     expect(assets.length).toBe(3);const before=JSON.stringify(store.project),defaults=createResourceValues(getResourcePreset(PROOF_BOARD_ID)!);
     const args={resource_id:PROOF_BOARD_ID,start:0,parameters:{title:'对照布局测试',duration:2,primary:defaults.primary,assetId:assets[0].id,secondAssetId:assets[1].id,thirdAssetId:assets[2].id}};
     const preview=await callMCPTool('preview_editing_resource',args,store);
     const img=preview.find(x=>x.type==='image');expect(img?.type).toBe('image');if(img?.type==='image')fs.writeFileSync(path.join(temp,w+'x'+h+'.jpg'),Buffer.from(img.data,'base64'));
     expect(JSON.stringify(store.project)).toBe(before);
     const result=await callMCPTool('apply_editing_resource',{...args,evidence_refs:[{kind:'asset',ref:args.parameters.assetId},{kind:'asset',ref:args.parameters.secondAssetId},{kind:'asset',ref:args.parameters.thirdAssetId}]},store);
     const txt=result.find(x=>x.type==='text');if(txt?.type!=='text')throw Error('Missing result');
     expect(JSON.parse(txt.text).ok).toBe(true);
     expect(store.project.clips.filter(c=>c.assetID).map(c=>c.assetID)).toEqual(assets.map(a=>a.id));
     expect(store.project.clips.filter(c=>c.kind==='audio')).toHaveLength(0);
     expect(store.project.clips.every(c=>(c.transform?.cornerRadius??0)<=.05)).toBe(true);
     expect(store.project.clips.some(c=>/素材同步|SYNC TO BE VERIFIED/i.test(c.text?.string??''))).toBe(true);
     expect(store.undo()).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
   }
   // Actual short source with diagnostic non-musical audio: preserve video, never duplicate source audio or freeze a proof frame.
   const vid=path.join(temp,'short-source.mp4');
   execFileSync(FFMPEG_BIN,['-v','error','-f','lavfi','-i','color=c=orange:s=90x160:r=15:d=1','-f','lavfi','-i','sine=frequency=440:duration=1','-shortest','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',vid],{windowsHide:true});
   const store=new ProjectStore();store.replaceProject(createEmptyProject(360,640,15),false);
   const [v,after,tl]=await store.importFiles([vid,path.join(temp,'fixture-1.png'),path.join(temp,'fixture-2.png')]);
   const args={resource_id:PROOF_BOARD_ID,start:0,parameters:{title:'真实素材对齐测试',duration:2,assetId:v.id,secondAssetId:after.id,thirdAssetId:tl.id}};
   const out=await callMCPTool('apply_editing_resource',{...args,evidence_refs:[{kind:'asset',ref:args.parameters.assetId},{kind:'asset',ref:args.parameters.secondAssetId},{kind:'asset',ref:args.parameters.thirdAssetId}]},store);
   expect(out.find(x=>x.type==='text')?.type).toBe('text');
   const clip=store.project.clips.find(c=>c.assetID===v.id)!;
   expect(clip).toMatchObject({kind:'video',start:0});expect(clip.duration).toBeGreaterThan(.8);expect(clip.duration).toBeLessThanOrEqual(v.duration+1e-6);
   expect(clip.freeze).toBeUndefined();expect(store.project.clips.some(c=>c.kind==='audio')).toBe(false);
   expect(store.project.clips.some(c=>/素材已结束|Source ended/.test(c.text?.string??'')&&Math.abs(c.start-clip.duration)<1e-6)).toBe(true);
   console.log('PROOF_BOARD_QA',temp);
 },90000);
});


