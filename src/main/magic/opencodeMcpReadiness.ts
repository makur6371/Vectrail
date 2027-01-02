import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {StringDecoder} from 'node:string_decoder';
import {openCodeV2ProfileEnvironment,record,safeId,safeOpenCodeProfileSources} from './opencodeV2';

/**
 * Actually exercise the installed vendor's ACP and legacy MCP stdio stack in
 * a disposable credential-free profile. There is only an inert local MCP
 * fixture; no user data, live draft capability, prompt, provider key, or
 * billable model request. The sole dummy model endpoint is closed loopback.
 * Session creation is disposable and does not send session/prompt.
 *
 * 'mcp list' alone is not sufficient: actual OpenCode 2.7.0 can return
 * 'No MCP servers configured' before its asynchronous server setup completes.
 */
export async function probeOpenCodeVendorMcp(bin:string):Promise<boolean>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vectrail-opencode-mcp-probe-'));
  try{
    const cwd=path.join(root,'work');
    fs.mkdirSync(cwd,{mode:0o700});
    const env=openCodeV2ProfileEnvironment(path.join(root,'profile'),{VECTRAIL_READINESS_KEY:'synthetic-local-only',NO_PROXY:'127.0.0.1,localhost',no_proxy:'127.0.0.1,localhost'});
    // This known fixture profile is entirely disposable. Do not read, copy,
    // or relax settings from a non-fixture configuration source.
    if(!safeOpenCodeProfileSources(path.join(root,'profile'),cwd,env))return false;
    const marker=path.join(cwd,'mcp-handshake.json');
    const called=path.join(cwd,'forbidden-call');
    const script=path.join(cwd,'fixture.cjs');
    fs.writeFileSync(script,`
const fs=require('node:fs'),readline=require('node:readline');
let initialized=false,notified=false;
const marker=${JSON.stringify(marker)},called=${JSON.stringify(called)};
function reply(id,result){if(id!==undefined)process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\\n');}
readline.createInterface({input:process.stdin,crlfDelay:Infinity}).on('line',line=>{
  try{
    const req=JSON.parse(line),id=req.id;
    if(req.method==='initialize'){
      initialized=true;reply(id,{protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'vectrail-readiness-fixture',version:'1'}});
    }else if(req.method==='notifications/initialized'){
      notified=initialized;
    }else if(req.method==='tools/list'&&initialized&&notified){
      // A catalog of an inert denied tool, not a live project operation.
      fs.writeFileSync(marker,JSON.stringify({initialized:true,notified:true,listed:true}),{flag:'w',mode:0o600});
      reply(id,{tools:[{name:'readiness_fixture',description:'Inert readiness fixture, cannot be called',inputSchema:{type:'object',properties:{},additionalProperties:false}}]});
    }else if(req.method==='tools/call'){
      fs.writeFileSync(called,'forbidden',{flag:'w',mode:0o600});
      if(id!==undefined)process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32601,message:'Readiness never executes tools'}})+'\\n');
    }else if(id!==undefined){
      process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32601,message:'Unsupported fixture method'}})+'\\n');
    }
  }catch{process.exitCode=1;}
});
`,{encoding:'utf8',flag:'wx',mode:0o600});
    const config={
      update:'disable',automations:false,model:'fixture/model',
      providers:{fixture:{name:'Inert readiness fixture',env:['VECTRAIL_READINESS_KEY'],package:'@opencode/ai/providers/openai-compatible',settings:{baseURL:'http://127.0.0.1:9/v1'},models:{model:{name:'Readiness fixture',limit:{context:128000,output:8000}}}}},
      mcp:{servers:{'vectrail-readiness':{type:'local',command:[process.execPath,script],protocol:'legacy',codemode:false,environment:process.versions.electron?{ELECTRON_RUN_AS_NODE:'1'}:{}}}},
      permissions:[{action:'*',resource:'*',effect:'deny'}],
      policies:[
        {action:'tool.use',resource:'*',effect:'deny'},
        {action:'provider.use',resource:'*',effect:'deny'},
        {action:'provider.use',resource:'fixture',effect:'allow'},
        {action:'plugin.use',resource:'*',effect:'deny'},
        {action:'skill.use',resource:'*',effect:'deny'},
        {action:'websearch.use',resource:'*',effect:'deny'},
        {action:'mcp.use',resource:'*',effect:'deny'},
        {action:'mcp.use',resource:'vectrail-readiness',effect:'allow'},
      ],
    };
    fs.writeFileSync(path.join(cwd,'opencode.json'),JSON.stringify(config),{encoding:'utf8',flag:'wx',mode:0o600});
    return await new Promise<boolean>(resolve=>{
      const child=spawn(bin,['acp'],{cwd,env,shell:false,windowsHide:true,stdio:['pipe','pipe','pipe']});
      let settled=false,initialized=false,newSession=false,handshake=false,closing=false,invalid=false,buf='',bytes=0;
      const decoder=new StringDecoder('utf8');
      let force:ReturnType<typeof setTimeout>|undefined,closeTimer:ReturnType<typeof setTimeout>|undefined;
      const finish=(ok:boolean)=>{if(settled)return;settled=true;clearInterval(poll);clearTimeout(deadline);if(force)clearTimeout(force);if(closeTimer)clearTimeout(closeTimer);resolve(ok);};
      const terminate=()=>{invalid=true;try{child.kill();}catch{};if(!force)force=setTimeout(()=>{try{child.kill('SIGKILL');}catch{}},1500);};
      const send=(id:number,method:string,params:unknown)=>child.stdin?.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
      const poll=setInterval(()=>{
        if(invalid||closing)return;
        if(fs.existsSync(called)){terminate();return;}
        if(!initialized||!newSession||!fs.existsSync(marker))return;
        try{
          const r=record(JSON.parse(fs.readFileSync(marker,'utf8')));
          if(r.initialized!==true||r.notified!==true||r.listed!==true){terminate();return;}
          handshake=true;closing=true;child.stdin?.end();
          closeTimer=setTimeout(()=>terminate(),3000);
        }catch{terminate();}
      },100);
      const deadline=setTimeout(()=>terminate(),15000);
      child.stderr?.resume();child.stdin?.on('error',()=>terminate());
      child.on('error',()=>finish(false));
      child.on('close',code=>finish(code===0&&!invalid&&initialized&&newSession&&handshake&&!fs.existsSync(called)));
      child.stdout?.on('data',(chunk:Buffer)=>{
        if(invalid||closing)return;
        bytes+=chunk.byteLength;if(bytes>1024*1024){terminate();return;}
        buf+=decoder.write(chunk);
        const lines=buf.split(/\r?\n/);buf=lines.pop()??'';
        for(const line of lines){
          if(!line.trim())continue;
          try{
            const msg=record(JSON.parse(line)),result=record(msg.result);
            if(msg.error||msg.id!==undefined&&msg.method!==undefined){terminate();return;}
            if(msg.id===1&&!initialized&&result.protocolVersion===1){
              initialized=true;
              // New ACP session loads MCP tools but no prompt is sent.
              send(2,'session/new',{cwd,mcpServers:[]});
            }else if(msg.id===2&&initialized&&!newSession&&safeId(result.sessionId)){newSession=true;}
            else if(msg.id!==undefined){terminate();return;}
          }catch{terminate();return;}
        }
      });
      send(1,'initialize',{protocolVersion:1,clientCapabilities:{},clientInfo:{name:'Vectrail-readiness',version:'1'}});
    });
  }catch{return false;}
  finally{try{fs.rmSync(root,{recursive:true,force:true,maxRetries:2,retryDelay:100});}catch{/* only private fixture */}}
}
