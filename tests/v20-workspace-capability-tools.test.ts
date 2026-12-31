import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFfmpegInspector, inspectWorkspacePlugins, registerWorkspacePluginReader, getWorkspacePreferences, discoverImportCapability } from '../src/main/mcp/workspaceCapabilityTools';
import { MCP_TOOL_DEFINITIONS, callMCPTool } from '../src/main/mcp/tools';
import { nativeAgentTools } from '../src/main/magic/nativeAgent';
import type { PluginSummary } from '../src/shared/djiTypes';
import type { ProjectStore } from '../src/main/state';

vi.mock('../src/main/settings', async importOriginal => ({
  ...await importOriginal<typeof import('../src/main/settings')>(),
  getAutoSaveEnabled: () => false,
  getMagicAnimated: () => true,
}));
const item=(id:string, extra:Partial<PluginSummary>={}):PluginSummary=>({
  id, enabled:true, healthy:true,name:'private name',nameZh:'private name',version:'1',description:'secret',descriptionZh:'secret',
  error:'private token=12345',permissions:['private path'],...extra,
});
afterEach(()=>registerWorkspacePluginReader(undefined));
describe('read-only Agent workspace capabilities',()=>{
  it('reports headless lifecycle unavailable, never claims installed',()=>{
    expect(inspectWorkspacePlugins({})).toMatchObject({ok:false,status:'unavailable_in_this_runtime',plugins:[]});
  });
  it('preserves all seven true registered IDs and filters safely',()=>{
    const ids=['agent-connector','media-link-import','dji-wireless-import','apple-ios-import','highlight-clipper','voice-clone-dubbing','rembg-matting'];
    const reader=vi.fn(()=>ids.map(id=>item(id,{state:'unverified'})));registerWorkspacePluginReader(reader);
    expect(inspectWorkspacePlugins({}).plugins.map(p=>p.id)).toEqual(ids);
    expect(inspectWorkspacePlugins({plugin_id:'apple-ios-import'}).plugins).toMatchObject([{id:'apple-ios-import',state:'unverified'}]);
    expect(reader).toHaveBeenCalledTimes(2);
    expect(()=>inspectWorkspacePlugins({plugin_id:'template-engine'})).toThrow();
    expect(()=>inspectWorkspacePlugins({scan:true})).toThrow();
  });
  it('does not leak raw errors, paths, permissions or secrets; disabled cannot appear ready',()=>{
    registerWorkspacePluginReader(()=>[item('agent-connector',{enabled:false,state:'ready'}),item('rembg-matting',{enabled:true,state:'error'}),item('voice-clone-dubbing',{state:'needs_configuration'}),item('not-a-known-plugin')]);
    const list=inspectWorkspacePlugins({});
    expect(list.plugins).toMatchObject([{state:'disabled'},{state:'error'},{state:'needs_configuration'}]);
    expect(JSON.stringify(list)).not.toMatch(/private|12345|secret|not-a-known/);
  });
  it('handles manager failure without returning raw message',()=>{
    registerWorkspacePluginReader(()=>{throw new Error('secret');});
    expect(inspectWorkspacePlugins({})).toMatchObject({ok:false,status:'read_failed'});
    expect(JSON.stringify(inspectWorkspacePlugins({}))).not.toContain('secret');
  });
  it('only probes fixed local commands, coalesces in-flight checks and verifies filters',async()=>{
    const probe=vi.fn(async (bin:string,args:string[])=>args.includes('-filters')?'Filters:\n T.. drawtext V->V\n ... whisper A->A':bin==='a'?'ffmpeg version 7.1-custom-private-token':'ffprobe version 7.1');
    const check=createFfmpegInspector(probe,()=>({ffmpeg:'a',ffprobe:'b'}));
    const [a,b]=await Promise.all([check({}),check({})]);expect(a).toEqual(b);
    expect(a).toMatchObject({ffmpeg:{available:true,version:'7.1'},ffprobe:{available:true},drawtext:true,whisper:true,status:'available'});
    expect(JSON.stringify(a)).not.toContain('private-token');
    expect(probe.mock.calls).toEqual([['a',['-version']],['b',['-version']],['a',['-hide_banner','-filters']]]);
    expect(()=>check({download:true})).toThrow();
    await check({});expect(probe).toHaveBeenCalledTimes(6);
  });
  it('distinguishes unavailable dependency and unknown filter probe',async()=>{
    const check=createFfmpegInspector(async(bin,args)=>{if(bin==='b')throw new Error('secret path');if(args.includes('-filters'))throw new Error('secret path');return 'ffmpeg version 6.0';},()=>({ffmpeg:'a',ffprobe:'b'}));
    const result=await check({});expect(result).toMatchObject({status:'needs_dependency',ffprobe:{available:false},filter_check:'unknown',drawtext:null,whisper:null});
    expect(JSON.stringify(result)).not.toContain('secret');
  });
  it('reports absent drawtext and whisper explicitly without inferring from version',async()=>{
    const check=createFfmpegInspector(async(_,args)=>args.includes('-filters')?' ... scale V->V':'ffmpeg version 7.1',()=>({ffmpeg:'a',ffprobe:'b'}));
    expect(await check({})).toMatchObject({status:'degraded',filter_check:'checked',drawtext:false,whisper:false});
  });
  it('only exposes allowlisted booleans; no settings writes',()=>{
    expect(getWorkspacePreferences({})).toMatchObject({auto_save:false,agent_animation:true});
    expect(()=>getWorkspacePreferences({apiKey:true})).toThrow();
  });
  it('discovers all three import intentions and never claims access or transfer',()=>{
    registerWorkspacePluginReader(()=>[item('media-link-import',{state:'needs_dependency'}),item('apple-ios-import',{state:'ready'}),item('dji-wireless-import',{enabled:false,state:'disabled'})]);
    expect(discoverImportCapability({intent:'reproduce_reference_video'})).toMatchObject({plugin_id:'media-link-import',readiness:'needs_dependency',action_executed:false,available_shared_tools:['resolve_media_link','import_media_link','list_media_import_tasks']});
    expect(discoverImportCapability({intent:'import_phone_media'})).toMatchObject({plugin_id:'apple-ios-import',readiness:'ready',action_executed:false,operation_progress_available:false,available_shared_tools:[]});
    expect(discoverImportCapability({intent:'import_dji_media'})).toMatchObject({plugin_id:'dji-wireless-import',readiness:'disabled',available_shared_tools:[]});
    expect(()=>discoverImportCapability({intent:'import_phone_media',device_id:'private'})).toThrow();
    expect(()=>discoverImportCapability({intent:'__proto__'})).toThrow();
  });
  it('distinguishes unknown runtime from unregistered plugin',()=>{
    expect(discoverImportCapability({intent:'import_phone_media'}).readiness).toBe('unknown_runtime');
    registerWorkspacePluginReader(()=>[]);
    expect(discoverImportCapability({intent:'import_phone_media'}).readiness).toBe('not_registered');
  });
  it('exposes shared read-only names to Pi and handles actual dispatcher within draft',async()=>{
    const names=['discover_import_capability','list_plugins','inspect_ffmpeg','get_workspace_preferences'];
    for(const name of names) {
      expect(MCP_TOOL_DEFINITIONS.find(t=>t.name===name)?.annotations.readOnlyHint).toBe(true);
      expect(nativeAgentTools().map(t=>t.name)).toContain(name);
    }
    const draft={isDraft:true,project:{}} as ProjectStore;
    registerWorkspacePluginReader(()=>[item('rembg-matting',{state:'needs_dependency'})]);
    const blocks=await callMCPTool('list_plugins',{},draft,'QA');
    expect(JSON.parse(blocks[0].type==='text'?blocks[0].text:'')).toMatchObject({plugins:[{id:'rembg-matting',state:'needs_dependency'}]});
  });
});
