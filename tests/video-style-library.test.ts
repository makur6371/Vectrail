import {describe,it,expect} from 'vitest';
import {VIDEO_STYLE_CARDS} from '../src/shared/videoStyleCards';
import {VIDEO_DIRECTOR_METHODS} from '../src/shared/videoDirectorMethods';
import {getResourcePreset,resourcePresets} from '../src/shared/editingResourceCatalog';
import {openDesignMotionThemes} from '../src/shared/openDesignMotionThemes';
import {getVisualIntent} from '../src/shared/visualIntentCatalog';
import {findBuiltinSkill,listBuiltinSkills} from '../src/shared/skillsRegistry';
import {VIDEO_STYLE_AGENT_GUIDANCE} from '../src/shared/videoStyleLibrary';
import {MCP_INSTRUCTIONS} from '../src/main/mcp/tools';
import {MCPServer} from '../src/main/mcp/server';
import {ProjectStore} from '../src/main/state';
import {createEmptyProject} from '../src/shared/project';

describe('Video style library: semantic choice, live resource query and reproducible editing',()=>{
  it('has unique discoverable style/decision cards tied to actual MCP resources and themes',()=>{
    expect(VIDEO_STYLE_CARDS.length).toBeGreaterThanOrEqual(13);
    expect(VIDEO_DIRECTOR_METHODS.length).toBeGreaterThanOrEqual(11);
    const builtin=listBuiltinSkills();
    expect(new Set(builtin.map(x=>x.id)).size).toBe(builtin.length);
    expect(MCP_INSTRUCTIONS).toContain(VIDEO_STYLE_AGENT_GUIDANCE);
    const master=findBuiltinSkill('video-style-library')!;
    for(const item of ['style_id','director_method_id','asset_plan','options','get_frame','fallback']) {
      expect(master.content).toContain(item);
    }
    for(const style of VIDEO_STYLE_CARDS){
      expect(findBuiltinSkill('video-style-'+style.id)?.content.length).toBeGreaterThan(700);
      expect(style.qa.length).toBeGreaterThanOrEqual(3);
      expect(style.uses.length).toBeGreaterThanOrEqual(2);
      expect(style.pacing.shotSeconds[0]).toBeLessThanOrEqual(style.pacing.shotSeconds[1]);
      for(const theme of style.themeIds)expect(openDesignMotionThemes.some(t=>t.id===theme),theme).toBe(true);
      for(const use of style.uses){
        expect(getVisualIntent(use.intent)).toBeDefined();
        expect(use.fallback).toBeTruthy();
        for(const id of use.resourceIds) expect(getResourcePreset(id)?.mcpReady,id).toBe(true);
      }
    }
    for(const method of VIDEO_DIRECTOR_METHODS){
      expect(findBuiltinSkill('director-method-'+method.id)?.content.length).toBeGreaterThan(500);
      expect(method.alternatives.length).toBeGreaterThanOrEqual(2);
      expect(method.qa.length).toBeGreaterThanOrEqual(3);
      for(const intent of method.intents)expect(getVisualIntent(intent)).toBeDefined();
      for(const c of method.resourceCandidates)expect(getResourcePreset(c.id)?.mcpReady,c.id).toBe(true);
    }
    expect(resourcePresets).toHaveLength(124); // knowledge cards are not falsely counted as executable effects
  });

  it('serves filtered skills, differently ranks the same intent, preserves baseline and applies a verified choice',async()=>{
    const store=new ProjectStore();
    store.replaceProject(createEmptyProject(640,360,30),false);
    const server=new MCPServer(store);
    async function raw(name:string,args:Record<string,unknown>={}){
      const out=await server.handleRpc({id:1,jsonrpc:'2.0',method:'tools/call',params:{name,arguments:args}});
      return out?.result as {isError:boolean;content:Array<{type:string;text?:string;data?:string}>};
    }
    async function call(name:string,args:Record<string,unknown>={}){
      const r=await raw(name,args); if(r.isError)throw Error(r.content[0].text);
      return JSON.parse(r.content.find(x=>x.type==='text')!.text!);
    }
    const projectBefore=JSON.stringify(store.project), undoBefore=store.undoStack.length;
    const visualDesign=await call('get_skill',{id:'code-visual-design'});
    for(const criterion of ['彩色左边线','文件、存储、备份','不在弹窗内再套弹窗','宽高比','骨架屏','真实画面','明确要求']) {
      expect(visualDesign.content).toContain(criterion);
    }
    for(const criterion of ['纯黑细网格','多巴胺纯色','深绿背景叠浅绿卡片','真实代码排版','纯示意必须明确']){
      expect(visualDesign.content).toContain(criterion);
    }
    const masterEditorial=await call('get_skill',{id:'video-style-library'});
    for(const criterion of ['真人三种布局','荧光描边抠像','小摄像框','真实素材','旧资源和新资源','候选 ID','动效连续性','最终导出黑帧','不承诺爆款','经真实审片认可的科技实证组合','黑色细网格板','白色细描边真人圆窗']){
      expect(masterEditorial.content).toContain(criterion);
    }
    expect(MCP_INSTRUCTIONS).toContain('compare older and newer resources by intent');
    const motionSkills=await call('list_skills',{category:'motion'});
    expect(motionSkills.skills.map((x:any)=>x.id)).toContain('code-visual-design');
    for(const skillId of ['video-style-library','open-design-code-motion','code-motion-ae']){
      expect((await call('get_skill',{id:skillId})).content).toContain('code-visual-design');
    }
    expect(MCP_INSTRUCTIONS).toContain('code-visual-design');
    const skillList=await call('list_skills',{category:'video-style'});
    expect(skillList.skills).toHaveLength(VIDEO_STYLE_CARDS.length);
    const methods=await call('list_skills',{category:'director-method'});
    expect(methods.skills).toHaveLength(VIDEO_DIRECTOR_METHODS.length);
    expect((await call('get_skill',{id:'video-style-tech-opinion'})).content).toContain('真实');
    expect((await call('get_skill',{id:'director-method-evidence-first'})).content).toContain('recording_focus');
    const vibeStyle=await call('get_skill',{id:'video-style-tech-vibe-motion'});
    for (const word of ['真人全屏','共享','真实录屏','连续场景']) expect(vibeStyle.content).toContain(word);
    const continuous=await call('get_skill',{id:'director-method-continuous-motion-world'});
    for (const word of ['scene_world_id','persistent_object_ids','carry_in/carry_out','首帧','recording_focus']) expect(continuous.content).toContain(word);
    expect(MCP_INSTRUCTIONS).toContain('video-style-tech-vibe-motion');
    const candidates=await call('list_editing_resources',{intent:'process',style_id:'tech-vibe-motion',director_method_id:'continuous-motion-world'});
    expect(candidates.method_preferences.some((x:any)=>x.id==='od_vibe_cascade_steps')).toBe(true);
    expect(candidates.style_preferences.some((x:any)=>x.fallback)).toBe(true);
    const showByDoing=await call('get_skill',{id:'director-method-demonstrate-as-explain'});
    expect(showByDoing.content).toContain('comparison');
    expect(showByDoing.content).toContain('示意');
    const baseline=await call('list_editing_resources',{intent:'evidence'});
    expect(baseline.resources[0].id).toBe('recording_focus');
    const a=await call('list_editing_resources',{intent:'evidence',style_id:'video-style-tech-opinion',director_method_id:'director-method-evidence-first'});
    const b=await call('list_editing_resources',{intent:'evidence',style_id:'data-editorial',director_method_id:'graphic-information'});
    expect(a.resources[0].id).toBe('recording_focus');
    expect(b.resources[0].id).not.toBe(a.resources[0].id);
    expect(b.resources.map((x:any)=>x.id)).toContain('od_edu_stat');
    expect(a.style_preferences[0].fallback).toBeTruthy();
    expect(a.method_preferences[0].reason).toBeTruthy();
    const fromMethod=await call('list_editing_resources',{intent:'evidence',director_method_id:'evidence-first'});
    expect(fromMethod.resources.map((x:any)=>x.id)).toContain('comparison');
    expect(fromMethod.method_preferences.map((x:any)=>x.id)).toContain('comparison');
    const constrained=await call('list_editing_resources',{intent:'evidence',category:'pip',style_id:'tech-opinion'});
    expect(constrained.resources.every((x:any)=>x.category==='pip')).toBe(true);
    expect((await raw('list_editing_resources',{style_id:'imaginary'})).isError).toBe(true);
    expect((await raw('list_editing_resources',{director_method_id:'imaginary'})).isError).toBe(true);
    expect(JSON.stringify(store.project)).toBe(projectBefore);
    expect(store.undoStack.length).toBe(undoBefore);
    const comparison=await call('list_editing_resources',{intent:'comparison',style_id:'data-editorial',director_method_id:'graphic-information'});
    expect(comparison.resources[0].id).toBe('data_explainer');
    const choice=await call('get_editing_resource',{resource_id:comparison.resources[0].id});
    expect(choice.resource.parameters.map((x:any)=>x.key)).toEqual(expect.arrayContaining(['leftValue','rightValue','subtitle','unit']));
    const params={title:'资源数量',subtitle:'音效',unit:'转场',leftValue:8,rightValue:10,duration:3};
    const preview=await raw('preview_editing_resource',{resource_id:'data_explainer',start:0,parameters:params,preview_time:1.8});
    expect(preview.isError,JSON.stringify(preview.content[0])).toBe(false);
    expect(preview.content.some(x=>x.type==='image' && (x.data?.length??0)>1000)).toBe(true);
    expect(JSON.stringify(store.project)).toBe(projectBefore);
    const result=await call('apply_editing_resource',{resource_id:'data_explainer',start:0,parameters:params,evidence_refs:[{kind:'user_statement',ref:'Fixture catalog: 音效 8, 转场 10'}]});
    expect(result.project_changed).toBe(true);
    expect(store.project.clips.length).toBeGreaterThan(1);
    const rendered=await raw('get_frame',{time:1.8});
    expect(rendered.isError).toBe(false);
    expect(rendered.content.some(x=>x.type==='image' && (x.data?.length??0)>1000)).toBe(true);
    expect(store.undoStack.length).toBe(undoBefore+1);
  },60000);
});
