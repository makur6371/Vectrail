import type {MediaScope,MediaBroker} from './broker';
import type {MediaScriptRunner} from './script';
export interface MediaHostTool {name:string;description:string;inputSchema:Record<string,unknown>;execute:(input:unknown,signal?:AbortSignal)=>Promise<unknown>}
function obj(input:unknown,keys:string[]){if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!keys.includes(k)))throw Error('Invalid media arguments');return input as Record<string,unknown>}
function id(input:unknown){const value=obj(input,['jobId']).jobId;if(typeof value!=='string'||!value||value.length>80)throw Error('Invalid job ID');return value}
const schema=(properties:Record<string,unknown>,required:string[]=[])=>({type:'object',properties,required,additionalProperties:false});
const jobSchema=schema({jobId:{type:'string',maxLength:80}},['jobId']);
// Register only in a real project director turn whose trusted host allows media tools.
// The scope is a closure, never an agent or MCP argument. Disabled/no capability -> no tools.
export function mediaHostTools(broker:MediaBroker,runner:MediaScriptRunner|undefined,scope:MediaScope,enabled:boolean):MediaHostTool[]{
 if(!enabled||!broker.capabilities(scope).length)return [];
 const wrap=(name:string,description:string,inputSchema:Record<string,unknown>,execute:MediaHostTool['execute']):MediaHostTool=>({name,description,inputSchema,execute});
 return [
  wrap('media_capabilities','View configured image/video generator capabilities and estimated or unknown cost.',schema({}),async x=>{obj(x,[]);return broker.capabilities(scope)}),
  wrap('media_jobs','Read scoped persisted media jobs. Never starts work.',schema({}),async x=>{obj(x,[]);return broker.list(scope)}),
  wrap('media_generate','Propose one generation for explicit local approval, then call the configured media API.',schema({capabilityId:{type:'string',maxLength:128},prompt:{type:'string',maxLength:8000},size:{type:'string',pattern:'^[0-9]{2,4}x[0-9]{2,4}$'},seconds:{type:'integer',minimum:1,maximum:30},referenceAssetId:{type:'string',maxLength:512}},['capabilityId','prompt','size']),async (x,s)=>broker.submit(scope,x,s)),
  wrap('media_status','Check the task, with bounded polling. Does not submit a new task.',jobSchema,async(x,s)=>broker.poll(scope,id(x),s)),
  wrap('media_cancel','Stop local waiting. Provider cancellation/refund is not guaranteed.',jobSchema,async x=>broker.cancel(scope,id(x))),
  wrap('media_import','Import a verified result into the approved project asset library, not the timeline.',jobSchema,async x=>broker.import(scope,id(x))),
  ...(runner?[wrap('media_script','Run bounded JavaScript with only scoped media tools. Any generation requires separate explicit approval. No filesystem, shell, remote endpoint or credentials.',schema({code:{type:'string',maxLength:16384}},['code']),async(x,s)=>runner.run(scope,obj(x,['code']).code,s))]:[])
 ]
}
