import {execFile} from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

export const OPEN_CODE_VERSION = '2.7.0';
export const OPEN_CODE_DOCS = 'https://opencode.ai/docs/cli/';
export const OPEN_CODE_LOGIN_ARGS = ['auth', 'login', '--standalone'] as const;
export const OPEN_CODE_INSTALL = 'Official OpenCode 2.7.0: https://opencode.ai/docs/cli/ (npm package @opencode/cli@2.7.0)';
export type Obj=Record<string,unknown>;
export const record=(v:unknown):Obj=>v&&typeof v==='object'&&!Array.isArray(v)?v as Obj:{};
export const safeId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(v);
export const safeModel=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.:/-]{0,240}$/.test(v);
export function executablePath(bin:string|undefined):string|undefined {
  if(!bin||!path.isAbsolute(bin)||/\.(cmd|bat|ps1)$/i.test(bin))return;
  try{
    const real=fs.realpathSync(bin);
    if(!fs.statSync(real).isFile()||process.platform==='win32'&&!/\.exe$/i.test(real))return;
    return real;
  }catch{return;}
}
/** Host-only identity: canonical executable path plus exact bytes, no shell prefix. */
export async function openCodeExecutableIdentity(bin:string):Promise<string|undefined>{
  try{
    if(executablePath(bin)!==bin)return;
    const before=fs.statSync(bin,{bigint:true}), hash=crypto.createHash('sha256');
    for await(const chunk of fs.createReadStream(bin))hash.update(chunk as Buffer);
    const after=fs.statSync(bin,{bigint:true});
    if(before.dev!==after.dev||before.ino!==after.ino||before.size!==after.size||before.mtimeNs!==after.mtimeNs)return;
    return crypto.createHash('sha256').update(JSON.stringify({binaryPath:bin,sha256:hash.digest('hex'),argsPrefix:[]})).digest('hex');
  }catch{return;}
}
/** OpenCode owns this profile. No user-global credentials are copied or passed
 * as argv. Use the exact same environment for its official interactive login. */
export function openCodeV2ProfileEnvironment(profileRoot:string, fixtureEnv:NodeJS.ProcessEnv={}):NodeJS.ProcessEnv {
  const root=path.resolve(profileRoot);
  const env:NodeJS.ProcessEnv={};
  for(const [k,v] of Object.entries(process.env)){
    if(/^(PATH|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|LANG|LC_ALL|TERM|DISPLAY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR|HTTP_PROXY|HTTPS_PROXY|NO_PROXY|SSL_CERT_FILE|SSL_CERT_DIR)$/i.test(k))env[k]=v;
  }
  for(const [key,leaf] of Object.entries({HOME:'home',USERPROFILE:'home',XDG_CONFIG_HOME:'config',XDG_STATE_HOME:'state',XDG_DATA_HOME:'data',XDG_CACHE_HOME:'cache',APPDATA:'appdata',LOCALAPPDATA:'localappdata'})){
    const dest=path.join(root,leaf);fs.mkdirSync(dest,{recursive:true,mode:0o700});env[key]=dest;
  }
  // Only injected isolated QA fixture values, never global API keys or session secrets.
  return {...env,...fixtureEnv};
}
export async function shortOpenCode(bin:string,args:readonly string[],cwd:string,env:NodeJS.ProcessEnv,signal?:AbortSignal,maxBuffer=8*1024*1024):Promise<string|undefined>{
  return new Promise(r=>{
    try{
      const child=execFile(bin,[...args],{cwd,env,windowsHide:true,shell:false,timeout:12_000,maxBuffer,signal},(err,stdout)=>r(err?undefined:stdout));
      child.stdin?.end();
    }catch{r(undefined);}
  });
}
/**
 * Native global plugins/config may execute before a turn. This is a dedicated
 * profile, not an import of the user's existing OpenCode installation. Refuse
 * unmanaged project/host config rather than bypassing or changing it.
 */
const builtinProviderPackage=/^@opencode\/ai\/providers\/(?:openai(?:\/(?:chat|responses))?|openai-compatible(?:\/responses)?|anthropic(?:-compatible)?|google(?:-vertex(?:\/(?:gemini|chat|responses|messages))?)?|azure(?:\/(?:chat|responses))?|amazon-bedrock(?:\/mantle(?:\/(?:chat|messages|responses))?)?|openrouter|xai)$/;
export function safePrivateOpenCodeConfig(info:Obj):boolean {
  if(Object.keys(info).some(k=>!['$schema','providers','model','update','username','automations'].includes(k))||info.update==='auto'||info.automations===true)return false;
  const safePackages=(value:unknown):boolean=>{
    if(Array.isArray(value))return value.every(safePackages);
    if(!value||typeof value!=='object')return true;
    return Object.entries(value).every(([k,v])=>k==='package'?typeof v==='string'&&builtinProviderPackage.test(v):safePackages(v));
  };
  return safePackages(info.providers);
}
export function safeOpenCodeProfileSources(profileRoot:string,cwd:string,env:NodeJS.ProcessEnv,runConfig?:string):boolean{
  try{
    const root=path.resolve(profileRoot), privateConfig=path.join(env.XDG_CONFIG_HOME!,'opencode');
    if(!path.resolve(privateConfig).startsWith(root+path.sep))return false;
    if(fs.existsSync(privateConfig)){
      const items=fs.readdirSync(privateConfig,{withFileTypes:true});
      for(const item of items){
        if(item.isSymbolicLink()||!item.isFile()||!['opencode.json','cli.json','tui.json','opencode.jsonc','cli.jsonc','tui.jsonc'].includes(item.name))return false;
        // Only the server config changes provider/tool execution. JSONC that
        // cannot be strictly parsed requires manual validation, not guessing.
        if(item.name.startsWith('opencode.json')){
          const file=path.join(privateConfig,item.name);
          if(fs.statSync(file).size>1024*1024||!safePrivateOpenCodeConfig(record(JSON.parse(fs.readFileSync(file,'utf8')))))return false;
        }
      }
    }
    let dir=path.resolve(cwd);
    for(;;){
      for(const rel of ['opencode.json','opencode.jsonc','.opencode']){
        const f=path.join(dir,rel);if(f!==runConfig&&fs.existsSync(f))return false;
      }
      const parent=path.dirname(dir);if(parent===dir)break;dir=parent;
    }
    const system=process.platform==='win32'?process.env.ProgramData&&path.join(process.env.ProgramData,'opencode'):process.platform==='darwin'?'/Library/Application Support/opencode':'/etc/opencode';
    if(system&&fs.existsSync(system)&&fs.readdirSync(system).length)return false;
    return true;
  }catch{return false;}
}
export function parseAuth(raw:string|undefined):Set<string>|undefined {
  try{
    const data:unknown=JSON.parse(raw??'');
    if(!Array.isArray(data))return;
    const ids=new Set<string>();
    for(const item of data){
      const m=record(item);
      if(typeof m.id==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(m.id)&&Array.isArray(m.connections)&&m.connections.length)ids.add(m.id);
    }
    return ids;
  }catch{return;}
}
export function parseModels(raw:string|undefined):string[]{
  return Array.from(new Set((raw??'').split(/\r?\n/).map(x=>x.trim()).filter(safeModel))).slice(0,10000);
}
export function buildOpenCodeV2Config(model:string,variant:string|undefined,mcp?:{command:string[];environment:NodeJS.ProcessEnv}):Obj{
  if(!safeModel(model)||variant!==undefined&&!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(variant))throw Error('Invalid exact OpenCode model');
  const selected=model+(variant?'#'+variant:'');
  const permissions=[
    {action:'*',resource:'*',effect:'deny'},
    {action:'generate_text',resource:selected,effect:'allow'},
    ...(mcp?[{action:'vectrail_*',resource:'*',effect:'allow'}]:[]),
  ];
  return {
    model:selected,automations:false,snapshots:false,
    mcp:{servers:mcp?{vectrail:{type:'local',...mcp,codemode:false}}:{}},
    permissions,
    policies:[
      {action:'tool.use',resource:'*',effect:'deny'},
      {action:'tool.use',resource:'generate_text:'+selected,effect:'allow'},
      ...(mcp?[{action:'tool.use',resource:'vectrail_*:*',effect:'allow'}]:[]),
      {action:'provider.use',resource:'*',effect:'deny'},
      {action:'provider.use',resource:model.split('/')[0],effect:'allow'},
      {action:'mcp.use',resource:'*',effect:'deny'},
      ...(mcp?[{action:'mcp.use',resource:'vectrail',effect:'allow'}]:[]),
      {action:'plugin.use',resource:'*',effect:'deny'},
      {action:'skill.use',resource:'*',effect:'deny'},
      {action:'websearch.use',resource:'*',effect:'deny'},
    ],
  };
}
type ExportReceipt={sessionID:string; directory:string; model:string; variant?:string; lastUser:string; messages:Obj[]; succeeded:boolean};
export function parseOpenCodeV2Export(raw:string|undefined):ExportReceipt|undefined {
  try{
    const x=record(JSON.parse(raw??'')), i=record(x.info),model=record(i.model),loc=record(i.location);
    if(!safeId(i.id)||typeof loc.directory!=='string'||!safeModel(String(model.providerID)+'/'+String(model.id))||!Array.isArray(x.messages))return;
    const messages=x.messages.map(record);
    const users=messages.filter(m=>m.type==='user'&&safeId(m.id)&&typeof m.text==='string');
    const lastUser=users.at(-1);
    if(!lastUser)return;
    return {sessionID:i.id,directory:loc.directory,model:model.providerID+'/'+String(model.id),variant:typeof model.variant==='string'?model.variant:undefined,lastUser:String(lastUser.id),messages,succeeded:i.outcome==='succeeded'};
  }catch{return;}
}
/** V2 exports have message IDs but no text part IDs. Match only exact streamed
 * text within assistant-owned messages following the new user entry. No historical
 * transcript/summary/content is copied. Reject stale or ambiguous receipts. */
export function verifyOpenCodeV2Reply(receipt:ExportReceipt|undefined,sessionID:string,cwd:string,model:string,variant:string|undefined,previousUser:string|undefined,prompt:string,parts:Map<string,string[]>):string|undefined {
  if(!receipt||receipt.sessionID!==sessionID||!receipt.succeeded||path.resolve(receipt.directory)!==path.resolve(cwd)||receipt.model!==model||(variant??'default')!==(receipt.variant??'default')||receipt.lastUser===previousUser)return;
  let start=-1; for(let i=receipt.messages.length-1;i>=0;i--){const m=receipt.messages[i];if(m.id===receipt.lastUser&&m.type==='user'){start=i;break;}}
  if(start<0||receipt.messages[start].text!==prompt)return;
  const remaining=receipt.messages.slice(start+1);
  const output:string[]=[];
  for(const [messageID,texts] of parts){
    const owners=remaining.filter(m=>m.id===messageID);
    if(owners.length!==1)return;
    const owner=owners[0], m=record(owner.model);
    if(owner.type!=='assistant'||owner.agent==='compaction'||owner.summary===true||owner.finish==='error'||m.providerID+'/'+String(m.id)!==model||(m.variant??'default')!==(variant??'default')||!Array.isArray(owner.content))return;
    const authoritative=owner.content.map(record).filter(p=>p.type==='text'&&typeof p.text==='string').map(p=>String(p.text));
    if(authoritative.length!==texts.length||authoritative.some((t,i)=>t!==texts[i]))return;
    output.push(texts.join(''));
  }
  return output.join('\n\n').trim()||undefined;
}
