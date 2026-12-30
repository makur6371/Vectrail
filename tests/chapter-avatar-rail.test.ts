import {describe,it,expect} from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {appendChapterAvatarRail,chapterRailAnchors} from '../src/shared/referenceChapterRail';
import {createEmptyProject} from '../src/shared/project';
import {getResourcePreset} from '../src/shared/editingResourceCatalog';
import {ProjectStore} from '../src/main/state';
import {callMCPTool} from '../src/main/mcp/tools';
import {encodeRgbaPng} from '../src/main/engine/boardGenerator';
describe('Native chapter avatar rail',()=>{
 it('validates actual timings and does not modify source project',()=>{
   expect(()=>chapterRailAnchors('A|B','0|0',10,30)).toThrow();
   expect(()=>chapterRailAnchors('A|B','0|15',10,30)).toThrow();
   expect(()=>chapterRailAnchors('A|B','0|bad',10,30)).toThrow();
   expect(()=>chapterRailAnchors('A|B|C','0|8',10,30)).toThrow();
   expect(chapterRailAnchors('A|B|C','0|1.2|4',9,30).times).toEqual([0,1.2,4]);
   const p=createEmptyProject(360,640,30),before=JSON.stringify(p),r=appendChapterAvatarRail(p,{title:'A|B|C',starts:'0|1.2|4',duration:9,start:2});
   expect(JSON.stringify(p)).toBe(before);expect(r.project.clips.every(c=>c.kind!=='audio')).toBe(true);
   expect(r.project.clips.some(c=>c.start===6&&c.text?.string==='C')).toBe(true);
   expect(r.project.clips.find(c=>c.transform?.keyframes)?.transform?.keyframes?.length).toBe(5);
   expect(getResourcePreset('chapter')?.parameters.map(x=>x.key)).toContain('subtitle');
 });
 it('MCP renders timeline frame and applies real image avatar, one undo, both orientations',async()=>{
   const dir=fs.mkdtempSync(path.join(os.tmpdir(),'chapter-rail-qa-'));
   const file=path.join(dir,'avatar.png');fs.writeFileSync(file,encodeRgbaPng(64,64,new Uint8Array(64*64*4).fill(255)));
   for(const [w,h] of [[360,640],[640,360]]){
    const store=new ProjectStore();store.replaceProject(createEmptyProject(w,h,30),false);
    const [asset]=await store.importFiles([file]);const before=JSON.stringify(store.project);
    const args={resource_id:'chapter',start:0,parameters:{title:'开场|验证|结论',subtitle:'0|1.2|4',duration:7,assetId:asset.id}};
    for(const t of [.5,2.5,5]){const p=await callMCPTool('preview_editing_resource',{...args,preview_time:t},store);const im=p.find(x=>x.type==='image');expect(im?.type).toBe('image');if(im?.type==='image')fs.writeFileSync(path.join(dir,w+'x'+h+'-'+t+'.jpg'),Buffer.from(im.data,'base64'));expect(JSON.stringify(store.project)).toBe(before);}
    const out=await callMCPTool('apply_editing_resource',args,store);const msg=out.find(x=>x.type==='text');expect(msg?.type==='text'&&JSON.parse(msg.text).ok).toBe(true);
    const marker=store.project.clips.find(c=>c.assetID===asset.id)!;expect(marker.mask?.shape).toBe('circle');expect(marker.transform?.keyframes?.length).toBe(5);expect(marker.duration).toBe(7);
    expect(store.undo()).toBe(true);expect(JSON.stringify(store.project)).toBe(before);
   }
   console.log('CHAPTER_RAIL_QA_DIR',dir);
 },60000);
});
