import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
import type {ProjectStore} from '../state';import {MediaBroker,type MediaHost,type MediaScope} from './broker';import {DurableMediaLedger} from './ledger';import {mediaHostTools} from './tools';import type {MCPToolDefinition,MCPContentBlock} from '../mcp/tools';
const digest=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
export interface DraftMediaPort{definitions:readonly MCPToolDefinition[];callTool(name:string,args:Record<string,unknown>):Promise<MCPContentBlock[]>;close():Promise<void>;committed():void}
/** The one trusted live-vs-draft transaction adapter. Assets staged by a paid
 * job are not claimed imported until this exact reviewed draft reaches live. */
export function createDraftMediaHost(host:Omit<MediaHost,'importAsset'>,ledger:DurableMediaLedger,scope:MediaScope,draft:ProjectStore,live:ProjectStore,signal:AbortSignal):DraftMediaPort{
 const drafts=new Map<string,string>();let generation=false;
 const broker=new MediaBroker({...host,importAsset:async(_scope,file)=>{host.assertScope(scope);if(signal.aborted||!draft.isDraft)throw Error('Draft no longer active');const assets=await draft.importFiles([file]);const asset=assets.find(a=>path.resolve(a.path)===path.resolve(file));if(!asset||signal.aborted)throw Error('Draft asset import not confirmed');return {id:asset.id,draftOnly:true};}},ledger);
 // Script execution remains disabled until complete trusted QuickJS runtime
 // passes packaging. Do not substitute arbitrary JS, shell or a fake worker.
 const tools=mediaHostTools(broker,undefined,scope,true);
 const definitions=tools.map(t=>({name:t.name,title:t.name,description:t.name==='media_import'?'Reference a verified staged result in this draft asset library. Live project and saved file remain unchanged until reviewed commit. Use returned draftAssetId for draft editing.':t.description,inputSchema:t.inputSchema,annotations:{readOnlyHint:['media_status','media_capabilities','media_jobs'].includes(t.name),destructiveHint:false,openWorldHint:['media_generate','media_status'].includes(t.name)}}));
 return {definitions,async callTool(name,args){signal.throwIfAborted();host.assertScope(scope);const tool=tools.find(t=>t.name===name);if(!tool)throw Error('Media tool unavailable');
   if(name==='media_generate'){if(generation)throw Error('One explicitly authorized media generation per director turn; never retry automatically.');generation=true;}
   const result=await tool.execute(args,signal) as any;
   if(name==='media_import'&&result?.draftOnly&&typeof result.draftAssetId==='string'&&typeof result.jobId==='string')drafts.set(result.jobId,result.draftAssetId);
   return [{type:'text',text:JSON.stringify({...result,...(result?.draftOnly?{status:'referenced-in-draft-only; not live or saved'}:{})})}];
 },async close(){if(signal.aborted)broker.stopLocal();await broker.waitForIdle();},committed(){
   const records=ledger.load();let changed=false;
   for(const job of records){const assetId=drafts.get(job.id);if(!assetId||job.state!=='verified'||!job.receipt||JSON.stringify(job.scope)!==JSON.stringify(scope))continue;
    const asset=live.project.assets.find(a=>a.id===assetId);if(!asset||live.project.workspace?.id!==scope.workspaceId)continue;
    try{const st=fs.lstatSync(asset.path);if(!st.isFile()||st.isSymbolicLink()||st.size!==job.receipt.bytes||digest(fs.readFileSync(asset.path))!==job.receipt.sha256)continue;
      job.receipt.assetId=assetId;job.state='imported';changed=true;}catch{/* retain verified; not falsely imported */}
   }if(changed)ledger.save(records);
 }};
}
