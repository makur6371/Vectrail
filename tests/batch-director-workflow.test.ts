import { describe, expect, it } from 'vitest';
import { MCPServer } from '../src/main/mcp/server';
import { MCP_INSTRUCTIONS } from '../src/main/mcp/tools';
import { ProjectStore } from '../src/main/state';
import { createEmptyProject } from '../src/shared/project';
import { BATCH_DIRECTOR_SKILL_ID } from '../src/shared/batchDirectorWorkflow';

describe('Batch director: actual MCP stages, partial failure and isolated projects', () => {
  it('exposes the workflow and permits a verified targeted resume without duplicating completed edits', async () => {
    const a = new ProjectStore(), b = new ProjectStore();
    a.replaceProject(createEmptyProject(640,360,30),false);
    b.replaceProject(createEmptyProject(640,360,30),false);
    const server = new MCPServer(a);
    async function raw(name:string,args:Record<string,unknown>={}) {
      const out=await server.handleRpc({id:1,jsonrpc:'2.0',method:'tools/call',params:{name,arguments:args}});
      return out?.result as {isError:boolean;content:Array<{type:string;text?:string;data?:string}>};
    }
    async function call(name:string,args:Record<string,unknown>={}) {
      const r=await raw(name,args);
      expect(r.isError,JSON.stringify(r.content[0])).toBe(false);
      return JSON.parse(r.content.find(x=>x.type==='text')!.text!);
    }
    expect(MCP_INSTRUCTIONS).toContain(BATCH_DIRECTOR_SKILL_ID);
    const skillList=await call('list_skills',{category:'workflow'});
    expect(skillList.skills.map((x:any)=>x.id)).toContain(BATCH_DIRECTOR_SKILL_ID);
    const skill=await call('get_skill',{id:BATCH_DIRECTOR_SKILL_ID});
    for (const token of ['job_id','project_path','completed_steps','get_project','get_frame','save_project','export_status','makur-ai-materials','禁止向同一个活动工程并发写入','不自动发布']) {
      expect(skill.content).toContain(token);
    }
    const first={tool:'add_solid',args:{color:'#15262C',start:0,duration:1,track:'V1'}};
    const next={tool:'add_solid',args:{color:'#F2E8DA',start:1,duration:1,track:'V1'}};
    const broken=await raw('run_mcp_batch',{steps:[first,{tool:'not_a_tool'},next],stop_on_error:true});
    expect(broken.isError).toBe(true);
    expect(JSON.parse(broken.content[0].text!)).toMatchObject({ok:false,completed_steps:1,total_steps:3});
    await call('get_project');
    expect(a.project.clips).toHaveLength(1);
    const acceptedId=a.project.clips[0].id;
    const resume=await call('run_mcp_batch',{steps:[next],stop_on_error:true});
    expect(resume).toMatchObject({ok:true,completed_steps:1,total_steps:1});
    expect(a.project.clips).toHaveLength(2);
    expect(a.project.clips.filter(c=>c.id===acceptedId)).toHaveLength(1);
    const frame=await raw('get_frame',{time:1.3});
    expect(frame.isError).toBe(false);
    expect(frame.content.some(c=>c.type==='image' && (c.data?.length??0)>1000)).toBe(true);
    expect(b.project.clips).toHaveLength(0);
  },60000);
});