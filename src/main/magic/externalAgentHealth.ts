import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {ProjectStore} from '../state';
import {callMCPTool,MCP_TOOL_DEFINITIONS} from '../mcp/tools';
import {getMcpStdioTarget} from './agentConnect';
import type {AdapterTurnRequest,AdapterTurnResult} from './cliAdapters';
import type {ExternalAgentBinding} from '../../shared/agentTypes';

export const EXTERNAL_HEALTH_PROMPT='Connection verification only. Call the Vectrail get_project tool exactly once, with no arguments, then answer OK. Do not read any other files, invoke any other tool, create tasks, change anything, or request additional privileges.';
export interface ExternalHealthReceipt {
 operationId:string;scopeId:string;verifiedModel:string;mcpInitialized:boolean;toolsListed:boolean;successfulToolNames:readonly string[];modelResponded:boolean;
}
/** Fresh empty isolated ProjectStore, separate token and loopback port. No access to live/project history or main Runtime discovery file. */
export async function verifyExternalModelHealth(binding:ExternalAgentBinding,outerSignal:AbortSignal,run:(req:AdapterTurnRequest)=>Promise<AdapterTurnResult>):Promise<ExternalHealthReceipt|undefined>{
 if(outerSignal.aborted||binding.verificationOnly!==true)return;
 const controller=new AbortController(),abort=()=>controller.abort();
 outerSignal.addEventListener('abort',abort,{once:true});
 const deadline=Date.now()+55_000,timer=setTimeout(abort,55_000),scopeId=crypto.randomUUID(),operationId=crypto.randomUUID();
 let dir:string|undefined,server:http.Server|undefined,store:ProjectStore|undefined;
 let initialized=false,listed=false,called=false,failed=false,pending=false,toolApprovalUsed=false;
 try{
  dir=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-external-health-'));
  const token=crypto.randomBytes(32).toString('hex'),runtimeId=crypto.randomBytes(16).toString('hex'),capabilityFile=path.join(dir,'capability');
  fs.writeFileSync(capabilityFile,token,{flag:'wx',mode:0o600});
  const target=getMcpStdioTarget();if(!path.isAbsolute(target.stdioCommand))return;
  const bridge=path.join(dir,'bridge.js'),portFile=path.join(dir,'mcp-port.json');fs.copyFileSync(target.bridgePath,bridge,fs.constants.COPYFILE_EXCL);
  store=new ProjectStore(true);
  const tool=MCP_TOOL_DEFINITIONS.find(t=>t.name==='get_project');if(!tool)return;
  server=http.createServer(async(req,res)=>{
   const json=(status:number,value:unknown)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
   if(controller.signal.aborted||req.headers['x-vectrail-runtime-id']!==runtimeId){json(403,{error:'Private diagnostic revoked.'});return;}
   if(req.method==='GET'&&req.url==='/health'){json(200,{runtimeId,port:(server!.address() as AddressInfo).port});return;}
   if(req.method!=='POST'||req.url!=='/mcp'||req.headers['x-vectrail-draft-token']!==token){json(403,{error:'Invalid diagnostic capability.'});return;}
   try{
    let raw='';for await(const c of req){raw+=String(c);if(raw.length>16384)throw Error('Oversized diagnostic request.');}
    const rpc=JSON.parse(raw),id=rpc.id??null;
    const answer=(result:unknown)=>json(200,{jsonrpc:'2.0',id,result});
    const deny=()=>{failed=true;json(200,{jsonrpc:'2.0',id,error:{code:-32001,message:'Only a single isolated get_project is allowed.'}});controller.abort();};
    if(rpc.method==='initialize'){initialized=true;answer({protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'vectrail',version:'2.0.0'}});return;}
    if(rpc.method==='notifications/initialized'){res.writeHead(202);res.end();return;}
    if(rpc.method==='tools/list'&&initialized){listed=true;answer({tools:[tool]});return;}
    if(rpc.method==='ping'){answer({});return;}
    if(rpc.method==='tools/call'&&initialized&&listed&&!called&&!pending&&rpc.params?.name==='get_project'&&Object.keys(rpc.params?.arguments??{}).length===0){
     pending=true;
     try{
      const content=await callMCPTool('get_project',{},store!,'External diagnostic');
      if(controller.signal.aborted)throw Error('Cancelled.');
      called=true;answer({content,isError:false});
     }finally{pending=false;}
     return;
    }
    deny();
   }catch{failed=true;json(400,{error:'Diagnostic request rejected.'});controller.abort();}
  });
  await new Promise<void>((resolve,reject)=>{server!.once('error',reject);server!.listen(0,'127.0.0.1',resolve);});
  const port=(server.address() as AddressInfo).port;
  fs.writeFileSync(portFile,JSON.stringify({port,pid:process.pid,runtimeId}),{flag:'wx',mode:0o600});
  if(controller.signal.aborted)return;
  const verifyScopedMcp=async(signal:AbortSignal)=>{
   while(!signal.aborted&&!controller.signal.aborted&&Date.now()<deadline){if(initialized&&listed)return true;await new Promise(r=>setTimeout(r,40));}
   return false;
  };
  const r=await run({prompt:EXTERNAL_HEALTH_PROMPT,model:binding.providerModel,externalBinding:binding,externalScopeId:scopeId,roleAllowedTools:['get_project'],scope:{role:'specialist',workspaceId:'external-health',revision:operationId,logicalSessionId:scopeId,attempt:1,allowedTools:['get_project'],deadline},mcpPort:port,mcpDraftCapabilityFile:capabilityFile,mcpTargetOverride:{...target,bridgePath:bridge,portFile,stdioArgs:[bridge]},verifyScopedMcp,signal:controller.signal,autoApprove:false,
    callbacks:{onExternalSessionId:()=>{},onAssistantDelta:()=>{},requestApproval:async approval=>{if(!toolApprovalUsed&&!controller.signal.aborted&&approval.kind==='permission'&&approval.detail==='mcp__vectrail__get_project'){toolApprovalUsed=true;return 'approved';}return 'declined';}}});
  if(controller.signal.aborted||failed||pending||!r.ok||r.cancelled||!initialized||!listed||!called||r.resolvedModel!==binding.providerModel||!r.summary.trim())return;
  return {operationId,scopeId,verifiedModel:binding.providerModel,mcpInitialized:initialized,toolsListed:listed,successfulToolNames:['get_project'],modelResponded:true};
 }catch{return;}
 finally{
  controller.abort();clearTimeout(timer);outerSignal.removeEventListener('abort',abort);
  server?.closeAllConnections?.();server?.close();store?.dispose();
  if(dir)try{fs.rmSync(dir,{recursive:true,force:true});}catch{}
 }
}
