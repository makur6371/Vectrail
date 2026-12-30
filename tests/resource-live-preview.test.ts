import { describe,expect,it,vi } from 'vitest';
import vm from 'node:vm';
import { makeOpenDesignLiveDocument, PREVIEW_PROTOCOL } from '../src/renderer/components/OpenDesignLivePreview';
import {resourceApplyArguments,createResourceValues,applyResourcePreset} from '../src/renderer/components/EditingResourceLibrary';
import {createEmptyProject} from '../src/shared/project';
import {getResourcePreset} from '../src/shared/editingResourceCatalog';
import { openDesignCodeMotionSpec, openDesignPresets, defaultOpenDesignTheme } from '../src/shared/openDesignPresets';

describe('resource library live document',()=>{
  it('adds network-blocking CSP before preset script for all shipped motion presets',()=>{
    for(const p of openDesignPresets){
      const spec=openDesignCodeMotionSpec({presetId:p.id,title:'Demo',subtitle:'Example',accentColor:defaultOpenDesignTheme(p.id).tokens.accent,duration:5},640,360,30);
      expect(spec.html,p.id).toMatch(/<head\b[^>]*>/i);
      expect(spec.html,p.id).toMatch(/<\/body>/i);
      const doc=makeOpenDesignLiveDocument({html:spec.html!,width:640,height:360,duration:5},'test-1');
      expect(doc.indexOf('Content-Security-Policy')).toBeLessThan(doc.indexOf('<script>'));
      expect(doc).toContain("default-src 'none'");
      expect(doc).toContain("img-src data:");
      expect(doc).toContain("connect-src 'none'");
      expect(doc).toContain(PREVIEW_PROTOCOL);
      expect(doc).toContain('__vectrailSeek(t)');
    }
  });
  it('executes child playback, pause, replay and rejects unrelated window/channel',()=>{
    const source=makeOpenDesignLiveDocument({html:'<html><head></head><body></body></html>',width:640,height:360,duration:2},'test-1');
    const script=source.match(/<script>([\s\S]*?)<\/script>/)![1];
    const seeks:number[]=[];const messages:any[]=[];
    const parent={postMessage:(m:any):void=>{messages.push(m);}};let listen:(e:any)=>void=()=>{};
    let raf:((n:number)=>void)|undefined;
    vm.runInNewContext(script,{parent,window:{__vectrailSeek:(t:number)=>seeks.push(t)},addEventListener:(_n:string,fn:any)=>listen=fn,
      requestAnimationFrame:(fn:any)=>{raf=fn;return 1;},cancelAnimationFrame:()=>{raf=undefined;}});
    expect(messages[0].event).toBe('ready');expect(seeks).toEqual([0]);
    const send=(command:string,from=parent,channel='test-1')=>listen({source:from,data:{protocol:PREVIEW_PROTOCOL,channel,command}});
    send('play',{postMessage:()=>{}});expect(raf).toBeUndefined();
    send('play',parent,'wrong');expect(raf).toBeUndefined();
    send('play');raf!(100);raf!(600);expect(seeks.at(-1)).toBeCloseTo(.5);
    send('pause');expect(raf).toBeUndefined();expect(seeks.at(-1)).toBeCloseTo(.5);
    send('play');raf!(1000);raf!(1300);expect(seeks.at(-1)).toBeCloseTo(.8);
    send('replay');expect(seeks.at(-1)).toBe(0);expect(raf).toBeUndefined();
  });
  it('builds only the shared catalog arguments, with explicit placement and no UI-only state',()=>{
    const od=getResourcePreset('od_product_promo')!,v=createResourceValues(od);
    const args=resourceApplyArguments(od,{...v,replaceClipId:'clip-edit',assetId:'photo',gain:3,targetId:'unrelated'},2.5);
    expect(args).toMatchObject({resource_id:od.id,parameters:{replaceClipId:'clip-edit',assetId:'photo'}});
    expect(args).not.toHaveProperty('start');
    expect(resourceApplyArguments(od,v,2.5)).toHaveProperty('start',2.5);
    expect(args.parameters).not.toHaveProperty('gain');expect(args.parameters).not.toHaveProperty('targetId');
    const tr=getResourcePreset('dissolve')!;
    expect(resourceApplyArguments(tr,createResourceValues(tr),6,'target')).toMatchObject({target_clip_id:'target'});
    expect(resourceApplyArguments(tr,createResourceValues(tr),6,'target')).not.toHaveProperty('start');
    const cap=getResourcePreset('keyword')!;
    expect(resourceApplyArguments(cap,createResourceValues(cap),6)).not.toHaveProperty('start');
  });
  it('human apply calls the shared IPC once and does not duplicate a failed application',async()=>{
    const p=getResourcePreset('od_product_promo')!,v=createResourceValues(p);
    const snapshot={project:createEmptyProject(640,360,24),playhead:3,uiState:{selectedIds:[]}};
    const bridge=vi.fn().mockRejectedValue(new Error('render failed'));
    const legacy=vi.fn();
    vi.stubGlobal('window',{vectrail:{getSnapshot:async()=>snapshot,applyEditingResource:bridge,renderOpenDesignMotion:legacy}});
    try {
      await expect(applyResourcePreset(p,v,true)).rejects.toThrow('render failed');
      expect(bridge).toHaveBeenCalledTimes(1);expect(legacy).not.toHaveBeenCalled();
      expect(bridge).toHaveBeenCalledWith(expect.objectContaining({resource_id:p.id,start:3}),true);
    }finally{vi.unstubAllGlobals();}
  });
  it('rejects non-document and unsafe channel',()=>{
    expect(()=>makeOpenDesignLiveDocument({html:'no',width:1,height:1,duration:1},'test')).toThrow();
    expect(()=>makeOpenDesignLiveDocument({html:'<html><head></head><body></body></html>',width:1,height:1,duration:1},'</script>')).toThrow();
  });
});
