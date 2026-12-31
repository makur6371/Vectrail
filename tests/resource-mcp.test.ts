import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {describe,it,expect} from 'vitest';
import {MCPServer} from '../src/main/mcp/server';
import {ProjectStore} from '../src/main/state';
import {createEmptyProject} from '../src/shared/project';
import {FFMPEG_BIN} from '../src/main/engine/ffmpeg';

describe('direct MCP editing resources',()=>{
  it('discovers all categories, performs atomic placements, effect/caption changes and previews without UI',async()=>{
    const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-resource-mcp-')), previous=process.env.VECTRAIL_CACHE_DIR;
    process.env.VECTRAIL_CACHE_DIR=tmp;
    const store=new ProjectStore();
    try{
      store.replaceProject(createEmptyProject(640,360,30),false);
      store.playhead=9;
      const server=new MCPServer(store);
      async function raw(name:string,args:Record<string,unknown>={}){
        const out=await server.handleRpc({id:1,jsonrpc:'2.0',method:'tools/call',params:{name,arguments:args}});
        return out?.result as {isError:boolean;content:Array<{type:string;text?:string;data?:string}>};
      }
      async function call(name:string,args:Record<string,unknown>={}){
        const r=await raw(name,args);if(r.isError)throw Error(r.content[0].text);
        return JSON.parse(r.content.find(x=>x.type==='text')!.text!);
      }
      const list=await call('list_editing_resources');
      expect(list.count).toBe(124);
      expect(list.visual_intents).toHaveLength(7);
      const ranked=await call('list_editing_resources',{intent:'comparison'});expect(ranked.resources[0].id).toBe('comparison');
      expect(ranked.guidance).toContain('comparable');
      expect((await raw('list_editing_resources',{intent:'unknown'})).isError).toBe(true);
      expect(new Set(list.resources.map((r:any)=>r.category)).size).toBe(7);
      expect((await call('list_editing_resources',{category:'sound',query:'whoosh'})).resources[0].id).toBe('whoosh');
      expect((await call('get_editing_resource',{resource_id:'keyword'})).resource.parameters).toEqual(expect.arrayContaining([expect.objectContaining({key:'title',required:true})]));
      expect((await raw('apply_editing_resource',{resource_id:'keyword',parameters:{title:'test'}})).isError).toBe(true);
      const beforeCaption=await call('apply_editing_resource',{resource_id:'classic',parameters:{size:35}});
      expect(beforeCaption.project_changed).toBe(true);expect(store.project.captions?.size).toBe(35);
      const before=JSON.stringify(store.project), undo=store.undoStack.length;
      expect((await raw('apply_editing_resource',{resource_id:'solid',parameters:{primary:'#ff0000'}})).isError).toBe(true);
      expect((await raw('apply_editing_resource',{resource_id:'solid',start:1,parameters:{primary:'url(x)'}})).isError).toBe(true);
      expect(JSON.stringify(store.project)).toBe(before);expect(store.undoStack.length).toBe(undo);
      const solid=await call('apply_editing_resource',{resource_id:'solid',start:1,track:'new-bottom',parameters:{primary:'#ff0000',duration:3}});
      expect(solid.ok).toBe(true);expect(solid.affected_clips[0]).toMatchObject({clip_id:solid.clip_id,start:1,duration:3,kind:'solid'});
      expect(store.undoStack.length).toBe(undo+1);expect(store.playhead).toBe(9);
      const sound=await call('apply_editing_resource',{resource_id:'ding',start:2,track:'new-audio',parameters:{gain:-9}});
      expect(store.project.clips.find(c=>c.id===sound.clip_id)?.gainDB).toBe(-9);
      expect(store.undoStack.length).toBe(undo+2);
      const unchanged=JSON.stringify(store.project);
      const pv=await raw('preview_editing_resource',{resource_id:'solid',start:0,parameters:{primary:'#00ff00',duration:1}});
      expect(pv.isError).toBe(false);expect(pv.content.find(c=>c.type==='image')?.data?.length).toBeGreaterThan(1000);
      expect(JSON.stringify(store.project)).toBe(unchanged);expect(store.undoStack.length).toBe(undo+2);
      expect((await raw('preview_editing_resource',{resource_id:'classic'})).isError).toBe(true);
      await call('set_captions',{clip_ids:[sound.clip_id]});
      const caption=await call('apply_editing_resource',{resource_id:'classic',parameters:{size:42}});
      expect(caption.placement).toBe('project-style');expect(store.project.captions?.size).toBe(42);
      const badge=await call('apply_editing_resource',{resource_id:'data_explainer',start:4,parameters:{title:'test',subtitle:'A',unit:'B',leftValue:3,rightValue:9},evidence_refs:[{kind:'user_statement',ref:'Synthetic fixture explicitly uses A=3 and B=9'}]});
      expect(badge.affected_clips.length).toBeGreaterThan(5);
      const first=store.project.clips.find(c=>c.id===solid.clip_id)!;
      store.mutate(p=>{p.clips.push({...first,id:'adjacent-solid',start:first.start+first.duration,duration:2});});
      let n=store.undoStack.length;
      const effect=await call('apply_editing_resource',{resource_id:'dissolve',target_clip_id:'adjacent-solid',track:first.trackID,parameters:{duration:.2}});
      expect(effect.clip_id).toBe('adjacent-solid');expect(store.project.clips.find(c=>c.id==='adjacent-solid')?.transitionIn?.kind).toBe('dissolve');
      expect(store.undoStack.length).toBe(n+1);
      const file=path.join(tmp,'image.png');
      await promisify(execFile)(FFMPEG_BIN,['-v','error','-f','lavfi','-i','color=blue:s=120x80','-frames:v','1','-threads','1',file],{windowsHide:true});
      const [asset]=await store.importFiles([file]);
      const pip=await call('apply_editing_resource',{resource_id:'circle',start:7,track:'new-top',parameters:{assetId:asset.id,duration:1}});
      expect(store.project.clips.find(c=>c.id===pip.clip_id)?.mask?.shape).toBe('circle');
      const motion=await call('apply_editing_resource',{resource_id:'fade_up',target_clip_id:pip.clip_id});
      expect(store.project.clips.find(c=>c.id===motion.clip_id)?.transform?.keyframes?.length).toBe(2);
      const frozen=JSON.stringify(store.project),lastUndo=store.undoStack.length;
      const failed=await raw('apply_editing_resource',{resource_id:'fade_up',target_clip_id:pip.clip_id});
      expect(failed.isError).toBe(true);expect(JSON.stringify(store.project)).toBe(frozen);expect(store.undoStack.length).toBe(lastUndo);
      // Remaining distinct native routes: real static grid, background, chapter, cards, title and pointer.
      for(const [id,parameters] of [
        ['diandian-flat-scroll',{duration:1,speed:0}],
        ['warm_room',{duration:1}],
        ['chapter',{duration:3,title:'One|Two|Three'}],
        ['jack_flow',{duration:2,title:'Plan',secondAssetId:'Review'}],
        ['pika_browser_gallery',{duration:1}],
        ['paragraph',{duration:1}],
        ['pointer',{duration:2,title:'Fixture metric',subtitle:'3 samples'}],
        ['version',{duration:1,title:'V2'}],
        ['recording_focus',{duration:1,assetId:asset.id}],
      ] as Array<[string,Record<string,unknown>]>){
        const applied=await call('apply_editing_resource',{resource_id:id,start:11,parameters,...(id==='pointer'?{evidence_refs:[{kind:'user_statement',ref:'Synthetic fixture displays 3 samples'}]}:{})});
        expect(applied.ok,id).toBe(true);expect(applied.affected_clips.length,id).toBeGreaterThan(0);
      }
      const od=list.resources.find((r:any)=>r.route==='renderOpenDesignMotion');
      const theme=od.parameters.find((p:any)=>p.key==='themeId').options.find((id:string)=>id!=='neutral');
      const generated=await call('apply_editing_resource',{resource_id:od.id,start:20,parameters:{duration:.5,title:'First',themeId:theme}});
      const rendered=store.project.clips.find(c=>c.id===generated.clip_id)!;
      expect(rendered.openDesignMotion?.themeId).toBe(theme);
      const sameId=await call('apply_editing_resource',{resource_id:od.id,parameters:{duration:.5,title:'Second',replaceClipId:generated.clip_id}});
      expect(sameId.clip_id).toBe(generated.clip_id);expect(store.project.clips.find(c=>c.id===generated.clip_id)?.start).toBe(20);
      expect(store.project.clips.find(c=>c.id===generated.clip_id)?.openDesignMotion?.title).toBe('Second');
      const successful=await call('run_mcp_batch',{steps:[{tool:'apply_editing_resource',args:{resource_id:'solid',start:0}},{tool:'apply_editing_resource',args:{resource_id:'ding',start:1}}]});
      expect(successful).toMatchObject({ok:true,completed_steps:2});
      expect((await raw('preview_editing_resource',{resource_id:od.id,preview_time:1})).isError).toBe(true);
      const batch=await raw('run_mcp_batch',{steps:[
        {tool:'apply_editing_resource',args:{resource_id:'solid',start:0}},
        {tool:'apply_editing_resource',args:{resource_id:'bad-id',start:0}},
        {tool:'apply_editing_resource',args:{resource_id:'solid',start:0}},
      ]});
      expect(batch.isError).toBe(true);
      expect(JSON.parse(batch.content[0].text!)).toMatchObject({ok:false,completed_steps:1});
      expect(store.playhead).toBe(9);
    }finally{
      await store.waitForIdle();if(previous===undefined)delete process.env.VECTRAIL_CACHE_DIR;else process.env.VECTRAIL_CACHE_DIR=previous;
      fs.rmSync(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
    }
  },120000);
});
