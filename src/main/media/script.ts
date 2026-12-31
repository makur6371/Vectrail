import type {MediaBroker,MediaScope} from './broker';
export type ScriptTool={name:string;description:string;execute:(input:unknown,signal?:AbortSignal)=>Promise<unknown>};
export interface SandboxResult {ok:boolean;value?:unknown;error?:unknown;output?:unknown}
// Supplied exclusively by the trusted main process, using pinned pi-codemode worker and WASM.
export interface MediaSandboxRuntime {
  execute(code:string,tools:readonly ScriptTool[],limits:{timeoutMs:number;memoryLimitBytes:number},signal?:AbortSignal):Promise<SandboxResult>;
}
function keys(input:unknown,allowed:string[]){if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!allowed.includes(k)))throw Error('Invalid media tool input');return input as Record<string,unknown>}
export class MediaScriptRunner {
  private active=new Set<string>();
  constructor(private broker:MediaBroker,private runtime:MediaSandboxRuntime){}
  async run(scope:MediaScope,code:unknown,signal?:AbortSignal){
    if(typeof code!=='string'||!code.trim()||Buffer.byteLength(code)>16*1024)throw Error('Invalid media script');
    if(this.active.size>=1||this.active.has(scope.workspaceId))throw Error('A media script is active');
    this.active.add(scope.workspaceId);let calls=0,submitted=false;
    const call=(name:string,description:string,fn:(x:unknown,signal?:AbortSignal)=>Promise<unknown>):ScriptTool=>({name,description,execute:async (input,toolSignal)=>{
      const combined=AbortSignal.any([...(signal?[signal]:[]),...(toolSignal?[toolSignal]:[])]);combined.throwIfAborted();if(++calls>12)throw Error('Media script tool limit');return fn(input,combined);
    }});
    const job=(x:unknown)=>{const i=keys(x,['jobId']);if(typeof i.jobId!=='string'||i.jobId.length>80)throw Error('Invalid job ID');return i.jobId};
    try{return await this.runtime.execute(code,[
      call('media_capabilities','List actual configured media capabilities (not credentials).',async x=>{keys(x,[]);return this.broker.capabilities(scope)}),
      call('media_submit','Propose one media generation; native approval required. Returns a tracked host job; the approved job may continue after the script ends. Stop with media_cancel.',async (x,toolSignal)=>{if(submitted)throw Error('Only one generation per script; submit again only after separate user request');submitted=true;return this.broker.submit(scope,x,toolSignal,true)}),
      call('media_jobs','List sanitized saved jobs for this exact project director session.',async x=>{keys(x,[]);return this.broker.list(scope)}),
      call('media_import','Import a verified staged artifact into the approved current project asset library. Does not edit the timeline or save.',async x=>this.broker.import(scope,job(x))),
      call('media_status','Check a previously submitted job in this workspace/session.',async (x,toolSignal)=>this.broker.poll(scope,job(x),toolSignal)),
      call('media_cancel','Stop local polling; remote cost may continue.',async x=>this.broker.cancel(scope,job(x)))
    ],{timeoutMs:15_000,memoryLimitBytes:32*1024*1024},signal)}finally{this.active.delete(scope.workspaceId)}
  }
}
