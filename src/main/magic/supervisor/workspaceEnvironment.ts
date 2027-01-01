import fs from 'node:fs/promises';
import type {MCPToolDefinition} from '../../mcp/tools';
import type {ProjectWorkspaceService} from '../../projectWorkspace';
import {inspectWorkspacePlugins,getWorkspacePreferences,lastWorkspaceFfmpegInspection} from '../../mcp/workspaceCapabilityTools';
import {inspectModelInventory} from '../../providerProfiles';
export const workspaceEnvironmentTool:MCPToolDefinition={name:'workspace_environment_status',title:'Inspect workstation readiness',description:'Read a consolidated local environment snapshot: cached plugin lifecycle, last completed FFmpeg version/filter check (no new executable or download), model-provider configured counts only, safe preferences and managed default root scope. Optional include_disk reads filesystem capacity at the existing default root, with a bounded wait. No device scan, provider request, credential data, raw paths or writes.',inputSchema:{type:'object',properties:{include_disk:{type:'boolean'}},required:[],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}};

/** Optional real filesystem capacity, not media scanning or arbitrary paths.
 * Never create a missing default root and never expose a raw OS path. */
async function readDisk(defaultParent:string){
 let timer:ReturnType<typeof setTimeout>|undefined;
 const inspect=async()=>{
  try{
   const stat=await fs.lstat(defaultParent);
   if(!stat.isDirectory()||stat.isSymbolicLink())return {status:'unavailable',reason:'default root is not a regular directory'};
   const disk=await fs.statfs(defaultParent,{bigint:true});
   const safe=(n:bigint)=>n>=0n&&n<=BigInt(Number.MAX_SAFE_INTEGER)?Number(n):null;
   const free=safe(disk.bavail*disk.bsize),capacity=safe(disk.blocks*disk.bsize);
   return free===null||capacity===null?{status:'unavailable',reason:'capacity outside safe numeric range'}:{status:'measured',available_bytes:free,capacity_bytes:capacity};
  }catch{return {status:'unavailable',reason:'default root missing or filesystem capacity unavailable'};}
 };
 try{return await Promise.race([inspect(),new Promise<{status:'unavailable';reason:string}>(resolve=>{timer=setTimeout(()=>resolve({status:'unavailable',reason:'capacity query exceeded wait budget'}),750);})]);}
 finally{if(timer)clearTimeout(timer);}
}
export async function readWorkspaceEnvironment(workspace:ProjectWorkspaceService,args:Record<string,unknown>){
 if(Object.keys(args).some(k=>k!=='include_disk')||args.include_disk!==undefined&&typeof args.include_disk!=='boolean')throw Error('Only optional include_disk boolean is accepted.');
 const plugins=inspectWorkspacePlugins({});
 const provider=inspectModelInventory({view:'providers',limit:1});
 const disk=args.include_disk===true?await readDisk(workspace.defaultParent):{status:'not_checked'};
 return {ok:true,scope:'Local metadata and previously completed checks, not live capability or permission. No provider requests, device scans, install or writes.',
  workspace_root:{type:'authorized_managed_default',disk},
  plugins:{status:plugins.status,ok:plugins.ok,items:plugins.plugins.map(p=>({id:p.id,installed:p.installed,enabled:p.enabled,state:p.state}))},
  ffmpeg:lastWorkspaceFfmpegInspection(),
  model_inventory:{ok:provider.ok,status:provider.status,live_availability:provider.live_availability,...(provider.ok&&'totals' in provider?{totals:provider.totals}:{})},
  preferences:getWorkspacePreferences({})};
}
