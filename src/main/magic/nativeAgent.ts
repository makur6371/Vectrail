import {createDirectorCreativeTools} from './directorCreative';
import type {DirectorQualityReview} from '../../shared/agentTypes';
import {inspectOverlayLayout,inspectPreservedBaseline,type PreservationScope} from './overlayLayout';
import {FULL_PI_REQUIRED,resolveFullPiWorker,fullPiInput,readFullPiBuiltinSkill,type FullPiSessionScope} from './fullPiSession';
import {nativeRuntimeResourceDirectory} from './nodeBootstrap';
import { providerConnection } from '../providerConnection';
import { boundedWorkHistory } from './workContext';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import readline from 'node:readline';
import { MCP_TOOL_DEFINITIONS, callMCPTool, type MCPToolDefinition, type MCPContentBlock } from '../mcp/tools';
import { ProjectStore } from '../state';
import {resourceDiscoveryCorrection,previewAgentEditingResource} from '../mcp/resourceTools';
import { isToolAvailable } from '../mcp/pluginToolGate';
import { CloudAiConfig } from '../../shared/types';

// Explicit first-release capability boundary: project-local inspection and
// reversible timeline edits only. No arbitrary file path, external downloads,
// raw HTML execution, shell, project save/export, global UI or paid plugin calls.
const SAFE_TOOL_NAMES = new Set([
  'discover_import_capability','list_plugins','inspect_ffmpeg','get_workspace_preferences',
  'get_project', 'list_media', 'list_looks', 'get_transcript', 'search_media', 'list_skills', 'get_skill',
  'analyze_media', 'detect_silence', 'apply_speech_rhythm', 'plan_talking_head_packaging', 'multicam_switch',
  'list_editing_resources', 'get_editing_resource', 'list_templates', 'get_template', 'audit_cuts',
  'add_clip', 'add_title', 'add_solid', 'set_solid_color', 'move_clip', 'trim_clip', 'split_clip',
  'delete_clips', 'duplicate_clip', 'set_speed', 'set_speed_ramp', 'reverse_clip', 'freeze_frame',
  'detach_audio', 'set_grade', 'set_audio', 'set_transition', 'set_transform', 'set_mask', 'place_broll',
  'place_pip', 'j_cut', 'set_chroma_key', 'set_luma_key', 'set_stabilize', 'set_zoom', 'set_title_style',
  'set_sequence', 'add_track', 'set_track', 'set_marker', 'delete_markers', 'set_in_out', 'set_captions',
  'set_clip_effects', 'apply_editing_resource', 'add_explainer_board', 'add_sfx',
]);
export const nativeAgentTools = () => MCP_TOOL_DEFINITIONS.filter((tool) => SAFE_TOOL_NAMES.has(tool.name) && isToolAvailable(tool.name));

export interface NativeAgentTurn {
  config: CloudAiConfig;
  creativeTask?: boolean;
  /** Trusted host budget; never supplied by provider or renderer. */
  executionBudget?: { initialMs:number; maximumMs:number; progressExtensionMs:number };
  onBudget?: (remainingMs:number)=>void;
  onDeadline?:()=>void;
  completeAfterTool?: (name:string)=>boolean;
  approvedPipOverwriteTracks?:readonly string[];
  protectedBaseline?:{project:ProjectStore['project'];scope:PreservationScope};
  prompt: string;
  systemPrompt: string;
  allowedNames?: readonly string[];
  consultation?: (args:Record<string,unknown>)=>Promise<MCPContentBlock[]>;
  publicWeb?:import('./publicWeb').PublicWebCapability;
  media?:import('../media/draftMediaHost').DraftMediaPort;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  /** Internal host-only opt-in session contract. No renderer/model supplies it. */
  fullSession?: FullPiSessionScope;
  draft: ProjectStore;
  signal: AbortSignal;
  isCurrentProject: () => boolean;
  onDelta?: (text: string) => void;
  onTool?: (event: { id: string; name: string; args: Record<string, unknown>; text?: string; status: 'running' | 'done' | 'error' }) => void;
}
export interface NativeAgentOutcome { compaction?:{requests:number;tokensBefore?:number;estimatedTokensAfter?:number};qualityReview?:DirectorQualityReview; notStarted?:boolean; ok: boolean; summary: string; cancelled?: boolean; timedOut?:boolean; partialEligible?:boolean; interruption?:'model-stream-incomplete'|'model-output-limit' }

/** Only completed, validated host tools can extend the budget, never tokens/heartbeat.
 * The maximum is absolute and the next request is never retried. */
export function createNativeBudget(input:Pick<NativeAgentTurn,'executionBudget'|'onBudget'>, expire:()=>void){
 const b=input.executionBudget??{initialMs:300000,maximumMs:300000,progressExtensionMs:0};
 const start=Date.now();let deadline=start+b.initialMs,timer:NodeJS.Timeout|undefined;
 const remaining=()=>Math.max(0,deadline-Date.now());
 const arm=()=>{if(timer)clearTimeout(timer);timer=setTimeout(expire,remaining());input.onBudget?.(remaining());};
 arm();
 return {progress(){deadline=Math.min(start+b.maximumMs,Math.max(deadline,Date.now()+b.progressExtensionMs));arm();},close(){if(timer)clearTimeout(timer);},remaining};
}
export function nativeAgentRuntime(): { node: string; worker: string } | undefined {
  const dir = nativeRuntimeResourceDirectory();
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'runtime.json'), 'utf8')) as { platform: string; arch: string; node: string; bundled?: boolean; coreVersion?: string; workerHash?: string; noticeHash?: string };
    const node = path.join(dir, process.platform === 'win32' ? 'node.exe' : 'node');
    const worker = path.join(dir, 'worker.mjs');
    if (meta.platform !== process.platform || meta.arch !== process.arch || !fs.existsSync(node) || !fs.existsSync(worker) ||
        !meta.bundled || meta.coreVersion !== '1.12.0' || !meta.workerHash || createHash('sha256').update(fs.readFileSync(worker)).digest('hex') !== meta.workerHash ||
        !meta.noticeHash || createHash('sha256').update(fs.readFileSync(path.join(dir, 'THIRD_PARTY_NOTICES.txt'))).digest('hex') !== meta.noticeHash) return undefined;
    return { node, worker };
  } catch { return undefined; }
}

/** Start an isolated official Pi Agent Core runtime on the bundled Node. */
export async function runNativeAgent(input: NativeAgentTurn): Promise<NativeAgentOutcome> {
  const visual=!!input.fullSession?.vision?.toolImageGrant;
  const palette=visual?[...nativeAgentTools(),...MCP_TOOL_DEFINITIONS.filter(t=>['look_at_media','get_frame','preview_editing_resource'].includes(t.name)&&isToolAvailable(t.name)).map(t=>t.name==='preview_editing_resource'?{...t,description:'Render an actual selected visual resource frame/strip locally without changing the draft. Image transfer is limited to the current approved Full SDK vision scope. Audio resource previews do not send audio bytes. A preview is not proof of a committed edit or factual content.'}:t)]:nativeAgentTools();
  const tools=palette.filter(tool => !input.allowedNames || input.allowedNames.includes(tool.name));
  if(input.consultation)tools.push({name:'consult_specialists',title:'Consult specialist team',description:'Request at most two read-only specialist analyses of actual selected IDs. Proposals are not timeline edits or generated media. One bounded consultation per director turn. Use proposals only after verifying facts.',inputSchema:{type:'object',properties:{roles:{type:'array',items:{type:'string',enum:['subtitle','motion','audio','material']},minItems:1,maxItems:2,uniqueItems:true},clip_ids:{type:'array',items:{type:'string'},maxItems:100},asset_ids:{type:'array',items:{type:'string'},maxItems:100},brief:{type:'string',maxLength:1000}},required:['roles','clip_ids','asset_ids','brief'],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}});
  const initialLayout=structuredClone(input.draft.project);
  if(!input.allowedNames||input.allowedNames.includes('check_overlay_layout'))tools.push({name:'check_overlay_layout',title:'Check overlay layout',description:'Read-only static geometry audit of changed/new upper image/video clips against original visible titles. Issues are bounding-box/title-anchor risks, not image understanding; unknown means inspect actual preview. Call after adding or moving overlays, fix issues using set_transform/place_pip/track placement before final answer.',inputSchema:{type:'object',properties:{},required:[],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}});
  const creative=createDirectorCreativeTools(input.draft,{creative:input.creativeTask===true,visual,signal:input.signal,isCurrent:input.isCurrentProject});
  if(input.draft.isDraft)tools.push(...creative.definitions.filter(t=>(!input.allowedNames||input.allowedNames.includes(t.name))&&(t.name!=='render_code_motion'||isToolAvailable(t.name))));
  if(input.publicWeb)tools.push(...input.publicWeb.definitions);if(input.media)tools.push(...input.media.definitions);
  const outcome=await runNativeAgentScope({...input,tools,callTool:async(name,args)=>{
    const definition=tools.find(t=>t.name===name);
    if(!definition)throw Error('Tool outside allowed scope');
    if(creative.requiresPlan(name,definition.annotations?.readOnlyHint===true))return creative.planCorrection();
    if(creative.definitions.some(t=>t.name===name)){const result=await creative.call(name,args);if(result)return result;}
    if(name==='preview_editing_resource'){if(!visual)throw Error('Visual preview requires the current approved tool image grant.');return previewAgentEditingResource(input.draft,args);}
    if(name==='check_overlay_layout'){if(Object.keys(args).length)throw Error('No arguments expected');return [{type:'text',text:JSON.stringify({...inspectOverlayLayout(initialLayout,input.draft.project),...(input.protectedBaseline?{baselinePreservation:inspectPreservedBaseline(input.protectedBaseline.project,input.draft.project,input.protectedBaseline.scope)}:{})})}];}
    if(input.media?.definitions.some(t=>t.name===name))return input.media.callTool(name,args);
    if(input.publicWeb?.definitions.some(t=>t.name===name))return input.publicWeb.callTool(name,args);
    if(name==='consult_specialists'&&input.consultation)return input.consultation(args);
    if(input.fullSession&&(name==='get_skill'||name==='list_skills')){const result=readFullPiBuiltinSkill(name,args);if(name==='get_skill')creative.noteSkill(args.id);return result;}
    if(name==='audit_cuts'&&(args.auto_fix||args.auto_fix_fades))throw Error('Automatic cut-wide repair is not allowed; edit the requested clips explicitly.');
    if(name==='place_pip'&&args.overwrite===true&&(!input.approvedPipOverwriteTracks?.includes(String(args.track??'').trim().toUpperCase())||input.protectedBaseline))throw Error('PiP replacement not explicitly authorized for this exact track; use safe append without overwrite.');
    let result:MCPContentBlock[];
    try{result=await callMCPTool(name,name==='list_editing_resources'?{...args,for_agent:true}:args,input.draft,'Vectrail Agent');}
    catch(error){const correction=['list_editing_resources','get_editing_resource'].includes(name)?resourceDiscoveryCorrection(error):undefined;if(correction)return correction;throw error;}
    if(name==='get_skill'&&result.some(b=>{if(b.type!=='text')return false;try{return JSON.parse(b.text).source==='builtin';}catch{return false;}}))creative.noteSkill(args.id);
    if(name==='audit_cuts'&&input.protectedBaseline){
      const audit=inspectPreservedBaseline(input.protectedBaseline.project,input.draft.project,input.protectedBaseline.scope);
      return result.map(b=>{if(b.type!=='text')return b;try{return {...b,text:JSON.stringify({...JSON.parse(b.text),baselinePreservation:audit,warning:'Cut audit alone cannot establish original clip preservation.'})};}catch{return b;}});
    }
    return result;
  }});
  return {...outcome,...(outcome.ok&&input.creativeTask?{qualityReview:creative.receipt()}: {})};
}
/** Main-process-only scoped internal harness. Only trusted domain services may
 * provide tool definitions + handlers, never renderer/model-supplied functions. */
export interface NativeAgentScope extends Omit<NativeAgentTurn,'draft'|'allowedNames'> {
  tools:readonly MCPToolDefinition[];
  callTool:(name:string,args:Record<string,unknown>)=>Promise<MCPContentBlock[]>;
}
export async function runNativeAgentScope(input: NativeAgentScope): Promise<NativeAgentOutcome> {
  if(input.fullSession)return runFullPiScope(input,input.fullSession);
  return {ok:false,notStarted:true,summary:FULL_PI_REQUIRED};
}
/** Temporary qualified-R15 historical test fixture only. No product path,
 * renderer IPC, implicit environment switch, or automatic fallback calls it.
 * Remove this fixture and old worker after Full native package qualification. */
export async function runRetiredMinimalFixture(input:NativeAgentScope):Promise<NativeAgentOutcome>{
  if(process.env.VITEST!=='true')throw Error('Retired lightweight fixture is not a product runtime');
  const runtime = nativeAgentRuntime();
  if (!runtime) return { ok: false, summary: 'The embedded Agent runtime is missing or built for a different platform. Reinstall the correct Vectrail package.' };
  const key = input.config.apiKey.trim();
  let connection: ReturnType<typeof providerConnection>;
  try { connection=providerConnection(input.config.baseUrl,input.config.protocol,input.config.authKind); }
  catch(err){return {ok:false,summary:err instanceof Error ? err.message:'Invalid API configuration.'};}
  if (!key && connection.authKind!=='none-loopback') return { ok: false, summary: 'Configure the API key in Models & Providers first.' };
  if (key && connection.authKind==='none-loopback') return {ok:false,summary:'No-key mode must not contain a key.'};
  if (key.length>8192 || [...key].some(c=>c.charCodeAt(0)<32 || c.charCodeAt(0)===127)) return {ok:false,summary:'Invalid API credential.'};
  if (input.signal.aborted) return { ok: false, cancelled: true, summary: 'Stopped.' };
  const tools = input.tools;
  const allowed = new Set(tools.map(tool => tool.name));
  const redact = (v: unknown): string => {
    const safe = key ? String(v ?? '').split(key).join('[REDACTED]') : String(v ?? '');
    return safe.length > 16000 ? safe.slice(0, 16000) + '\n[Truncated; request narrower results.]' : safe;
  };
  return await new Promise<NativeAgentOutcome>((resolve) => {
    const env: NodeJS.ProcessEnv = {};
    // Do not inherit unrelated API credentials or Node preload hooks.
    for (const name of ['SystemRoot', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY']) {
      if (process.env[name]) env[name] = process.env[name];
    }
    env.PATH = ''; // Native runtime is fully bundled; no external CLI or global Node lookup.
    const child = spawn(runtime.node, [runtime.worker], { cwd: path.dirname(runtime.worker), windowsHide: true, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const lines = readline.createInterface({ input: child.stdout });
    let finished = false;
    let deferredTerminal:NativeAgentOutcome|undefined;
    let expiry:NativeAgentOutcome|undefined;
    let processing = false;
    let previousFailure: string | undefined;
    let resultChars = 0;
    // Narrow recovery: only known bounded project tools and settled specialist
    // consultation; any media generation, external web, duplicate/unknown tool
    // or unresolved effect disqualifies incomplete-response rescue.
    const partialTools=new Set(['get_project','list_media','list_looks','get_transcript','search_media','list_skills','get_skill','list_editing_resources','get_editing_resource','list_templates','get_template','consult_specialists','add_track','place_pip','add_clip','set_transform','check_overlay_layout','audit_cuts']);
    let partialSafe=true,startedTools=0,finishedTools=0;const seenToolIds=new Set<string>();
    let pendingPartialOutcome:NativeAgentOutcome|undefined,cleanupTimer:NodeJS.Timeout|undefined;
    // A server can deliberately echo a secret across multiple streaming chunks.
    // Hold only a suffix that could be the beginning of the real credential.
    let pendingDelta='';
    const consumeDelta=(chunk:string)=>{
      if(!key){input.onDelta?.(redact(chunk));return;}
      const safe=(pendingDelta+chunk).split(key).join('[REDACTED]');
      let keep=Math.min(key.length-1,safe.length);
      while(keep>0&&!key.startsWith(safe.slice(-keep)))keep--;
      pendingDelta=keep?safe.slice(-keep):'';
      const visible=keep?safe.slice(0,-keep):safe;
      if(visible)input.onDelta?.(redact(visible));
    };
    let budget:ReturnType<typeof createNativeBudget>;
    const finish = (out: NativeAgentOutcome) => {
      if (finished) return;
      // A cancelled/failed worker does not prove a trusted host tool has
      // returned. Keep the project/runtime lease until its actual promise settles.
      if(processing){deferredTerminal??=out;budget.close();child.stdin.end();child.kill();return;}
      out=deferredTerminal??out;
      finished = true;
      if(pendingDelta){input.onDelta?.(redact(pendingDelta));pendingDelta='';}
      budget.close();if(cleanupTimer)clearTimeout(cleanupTimer);
      input.signal.removeEventListener('abort', abort);
      lines.close();
      child.stdin.end();
      child.kill();
      resolve(out);
    };
    const write = (message: unknown) => {
      if (!finished && !child.stdin.destroyed) child.stdin.write(JSON.stringify(message) + '\n');
    };
    const abort = () => {if(!expiry)finish({ ok: false, cancelled: true, summary: 'Stopped.' });};
    budget=createNativeBudget(input,()=>{
      expiry={ok:false,timedOut:true,partialEligible:!processing&&!previousFailure,summary:'本轮运行达到时间预算，未经核验的草稿不会应用。'};
      if(!processing){finish(expiry);return;}
      budget.close();child.kill();input.onDeadline?.();
    });
    input.signal.addEventListener('abort', abort, { once: true });
    child.on('error', () => finish({ ok: false, summary: 'Embedded Node could not start.' }));
    child.stdin.on('error', () => {if(!expiry||!processing)finish(expiry??{ ok: false, summary: 'Native Agent worker connection failed.' });});
    child.stderr.resume(); // Never surface raw dependency/provider logs containing credentials.
    child.on('close', (code,signal) => {if(pendingPartialOutcome){finish(code===0&&signal===null&&!processing&&!input.signal.aborted&&input.isCurrentProject()?pendingPartialOutcome:{ok:false,summary:'模型响应中断，运行清理或项目版本未确认；草稿未保留。'});return;}if(!expiry||!processing)finish(expiry??{ ok: false, summary: 'Native Agent exited before completing the request.' });});
    lines.on('line', (line) => {
      if (finished||expiry||deferredTerminal) return;
      if(pendingPartialOutcome){finish({ok:false,summary:'Unexpected worker output after terminal interruption; no draft retained.'});return;}
      let message: { type?: string; id?: string; name?: string; args?: Record<string, unknown>; text?: string; ok?: boolean; summary?: string; cancelled?: boolean; interruption?:unknown;completedTools?:number };
      try { message = JSON.parse(line); } catch { finish({ ok: false, summary: 'Invalid response from embedded Agent.' }); return; }
      if (message.type === 'delta' && typeof message.text === 'string') consumeDelta(message.text);
      else if (message.type === 'tool_error') {
        if (previousFailure) return;
        previousFailure = redact(message.text);
        input.onTool?.({ id: redact(message.id), name: redact(message.name), args: {}, status: 'error', text: previousFailure });
      } else if (message.type === 'done') {
        if (processing || !input.isCurrentProject()) finish({ ok: false, summary: 'Project changed during Agent turn. Nothing committed.' });
        else if(message.ok===false&&!message.cancelled&&!previousFailure&&!input.signal.aborted&&partialSafe&&startedTools>0&&finishedTools===startedTools&&message.completedTools===finishedTools&&(message.interruption==='model-stream-incomplete'||message.interruption==='model-output-limit')){
          pendingPartialOutcome={ok:false,partialEligible:true,interruption:message.interruption,summary:message.interruption==='model-output-limit'?'模型达到输出长度限制。':'模型响应中断。'};budget.close();child.stdin.end();cleanupTimer=setTimeout(()=>finish({ok:false,summary:'模型响应中断，但运行清理未确认；草稿未保留。'}),3000);
        }else finish({ ok: message.ok === true && !previousFailure, summary: previousFailure ?? redact(message.summary), cancelled: message.cancelled });
      } else if (message.type === 'tool') {
        const name = String(message.name ?? ''), id = String(message.id ?? ''), args = message.args ?? {};
        if(key&&(id.includes(key)||name.includes(key)||JSON.stringify(args).includes(key))){
          finish({ok:false,summary:'Provider returned credential material in a tool request. No edit committed.'});return;
        }
        if (processing) { finish({ ok: false, summary: 'Embedded Agent attempted concurrent project mutation.' }); return; }
        if(!partialTools.has(name)||!id||seenToolIds.has(id))partialSafe=false;seenToolIds.add(id);startedTools++;
        processing = true;
        void (async () => {
          let result = '', ok = false;
          input.onTool?.({ id, name, args, status: 'running' });
          try {
            if (previousFailure || input.signal.aborted || !input.isCurrentProject()) throw new Error('Project changed, turn cancelled, or an earlier tool failed.');
            if (!allowed.has(name) || !args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Tool is unavailable in the embedded Agent.');
            const blocks = await input.callTool(name,args);
            if (input.signal.aborted || !input.isCurrentProject()) throw new Error('Project changed or turn cancelled.');
            result = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
            let report: { ok?: boolean; error?: unknown } | undefined;
            try { report = JSON.parse(result); } catch { /* text result */ }
            if (report?.ok === false) throw new Error(String(report.error || 'Tool reported failure.'));
            if (blocks.some((b) => b.type === 'image')) result += '\n[Image bytes omitted: this model route is text-only.]';
            resultChars += Math.min(result.length, 16000);
            if (resultChars > 64000) throw new Error('Native Agent context budget exceeded. Split this edit into smaller requests.');
            ok = true;
          } catch (err) {
            result = redact(err instanceof Error ? err.message : err);
            previousFailure ??= result;
          } finally {
            processing = false;
          }
          if(deferredTerminal){input.onTool?.({id,name,args,status:'error',text:'工具已停止或结果未被采纳；正式时间线未修改。'});finish(deferredTerminal);return;}
          if(expiry){finish(expiry);return;}
          if (finished) return;
          const bounded = redact(result);
          input.onTool?.({ id, name, args, text: bounded, status: ok ? 'done' : 'error' });
          if(ok&&input.completeAfterTool?.(name)){finish({ok:true,summary:'Validated structured result accepted by host.'});return;}
          if(ok){finishedTools++;budget.progress();}
          else partialSafe=false;
          write({ type: 'result', id, ok, text: bounded });
        })();
      }
    });
    write({ type: 'run', config: { ...connection, apiKey:key, model: input.config.model }, tools, prompt: input.prompt, history: boundedWorkHistory(input.history ?? []), systemPrompt: input.systemPrompt });
  });
}

/** Complete SDK route stays separate from the minimal worker's lifecycle.
 * Wait for the actual child to finish persistence/intent cleanup before the
 * caller releases its project lease. A missing experimental package is a
 * truthful unavailable error, not an automatic fallback or paid retry. */
async function runFullPiScope(input:NativeAgentScope,scope:FullPiSessionScope):Promise<NativeAgentOutcome>{
 const runtime=resolveFullPiWorker();
 if(!runtime)return {ok:false,notStarted:true,summary:FULL_PI_REQUIRED+' 完整性或许可未通过；任务未启动。'};
 let connection:ReturnType<typeof providerConnection>,invocation:ReturnType<typeof fullPiInput>;
 const key=input.config.apiKey.trim();
 try{connection=providerConnection(input.config.baseUrl,input.config.protocol,input.config.authKind);invocation=fullPiInput(scope,input.config);
 if((!key&&connection.authKind!=='none-loopback')||(key&&connection.authKind==='none-loopback')||key.length>8192||/[\x00-\x1f\x7f]/.test(key))throw Error('Invalid provider credential.');
 if(input.signal.aborted)return {ok:false,cancelled:true,summary:'Stopped.'};
 }catch(e){return {ok:false,summary:e instanceof Error?e.message:'Invalid full SDK scope.'};}
 const tools=invocation.action==='compact'?[]:input.tools,allowed=new Set(tools.map(t=>t.name));
 const redact=(x:unknown)=>{const text=key?String(x??'').split(key).join('[REDACTED]'):String(x??'');return text.slice(0,16000);};
 return await new Promise<NativeAgentOutcome>(resolve=>{
  const env:NodeJS.ProcessEnv={};
  for(const n of ['SystemRoot','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','SSL_CERT_FILE','SSL_CERT_DIR','NODE_EXTRA_CA_CERTS','HTTP_PROXY','HTTPS_PROXY','NO_PROXY'])if(process.env[n])env[n]=process.env[n];
  env.PATH='';
  const privateHome=path.join(scope.root,scope.id,'sandbox-home');
  try{fs.mkdirSync(privateHome,{recursive:true,mode:0o700});if(fs.realpathSync(privateHome)!==privateHome||!fs.lstatSync(privateHome).isDirectory())throw Error('Unsafe full SDK sandbox home.');}
  catch{return resolve({ok:false,summary:'Full SDK private session directory unavailable.'});}
  for(const n of ['HOME','USERPROFILE','XDG_CONFIG_HOME','XDG_CACHE_HOME','PI_CODING_AGENT_DIR'])env[n]=privateHome;
  const child=spawn(runtime.node,[runtime.worker],{cwd:path.dirname(runtime.worker),windowsHide:true,env,stdio:['pipe','pipe','pipe']});
  const lines=readline.createInterface({input:child.stdout});
  let done:NativeAgentOutcome|undefined,forced:NativeAgentOutcome|undefined,finished=false,processing=false,childClosed=false,previousFailure:string|undefined,resultChars=0,toolImageBytes=0,pendingDelta='';
  let uncertainToolAtStop=false,exitCode:number|null=null,exitSignal:NodeJS.Signals|null=null;
  type StopReceipt={scopeId:string;nonce:string;sessionId:string;file:string;archiveSha256:string;terminal:'aborted'};
  let stopReceipt:StopReceipt|undefined;
  type PartialReceipt=Omit<StopReceipt,'terminal'>&{terminal:'provider-interrupted';interruption:'model-stream-incomplete'|'model-output-limit';completedTools:number};
  let partialReceipt:PartialReceipt|undefined,partialCandidate:NativeAgentOutcome|undefined,startedTools=0,finishedTools=0,partialSafe=true;
  const seenPartialToolIds=new Set<string>();
  const partialTools=new Set(['get_project','list_media','list_looks','get_transcript','search_media','list_skills','get_skill','list_editing_resources','get_editing_resource','list_templates','get_template','consult_specialists','add_track','place_pip','add_clip','add_solid','set_transform','check_overlay_layout','audit_cuts']);
  const parsePartialReceipt=(r:unknown):PartialReceipt|undefined=>{if(!r||typeof r!=='object')return;const x=r as PartialReceipt;
    if(x.terminal!=='provider-interrupted'||!['model-stream-incomplete','model-output-limit'].includes(x.interruption)||!Number.isSafeInteger(x.completedTools)||x.completedTools<1||x.completedTools>48)return;
    const base=parseStopReceipt({...x,terminal:'aborted'});return base?{...base,terminal:'provider-interrupted',interruption:x.interruption,completedTools:x.completedTools}:undefined;
  };
  const clearVerifiedPartial=()=>{
   if(!partialReceipt||!partialCandidate||exitCode!==0||exitSignal!==null||forced||processing||previousFailure||input.signal.aborted||!input.isCurrentProject()||
     !partialSafe||startedTools!==finishedTools||partialReceipt.completedTools!==finishedTools||partialReceipt.interruption!==partialCandidate.interruption)return false;
   try{
    const dir=path.join(scope.root,scope.id),sessions=path.join(dir,'sessions');if(fs.realpathSync(dir)!==dir||fs.realpathSync(sessions)!==sessions)return false;
    const regular=(f:string,max:number)=>{const st=fs.lstatSync(f);if(!st.isFile()||st.isSymbolicLink()||st.size>max)throw Error('Unverified partial receipt');return fs.readFileSync(f);};
    const intent=path.join(dir,'run-intent.json'),mark=JSON.parse(regular(intent,65536).toString('utf8')),record=parsePartialReceipt(JSON.parse(regular(path.join(dir,'last-partial-receipt.json'),65536).toString('utf8'))),binding=JSON.parse(regular(path.join(dir,'session-binding.json'),65536).toString('utf8'));
    if(!record||JSON.stringify(record)!==JSON.stringify(partialReceipt)||mark.scopeId!==scope.id||mark.nonce!==record.nonce||!Number.isFinite(mark.openedAt)||
      binding.scopeId!==scope.id||binding.sessionId!==record.sessionId||binding.file!==record.file||
      createHash('sha256').update(regular(path.join(sessions,record.file),64*1024*1024)).digest('hex')!==record.archiveSha256)return false;
    fs.unlinkSync(intent);return true;
   }catch{return false;}
  };
  const parseStopReceipt=(r:unknown):StopReceipt|undefined=>{if(!r||typeof r!=='object')return;const x=r as StopReceipt;if(x.scopeId!==scope.id||!/^[-a-f0-9]{36}$/.test(x.nonce)||!/^[-a-zA-Z0-9_]{1,150}$/.test(x.sessionId)||!/^[-a-zA-Z0-9_.:]+\.jsonl$/.test(x.file)||path.basename(x.file)!==x.file||!/^([a-f0-9]{64})$/.test(x.archiveSha256)||x.terminal!=='aborted')return;return {scopeId:x.scopeId,nonce:x.nonce,sessionId:x.sessionId,file:x.file,archiveSha256:x.archiveSha256,terminal:'aborted'};};
  const clearVerifiedStop=()=>{
   // This runs only after the owned child actually exits, while the caller's
   // session/workspace lease still protects finalization. Never release an
   // interrupted intent after a kill, timeout, incomplete host tool or bad proof.
   if(!stopReceipt||exitCode!==0||exitSignal!==null||uncertainToolAtStop||processing||previousFailure||!forced||forced.timedOut||(!forced.cancelled&&!forced.ok))return false;
   try{const dir=path.join(scope.root,scope.id),sessions=path.join(dir,'sessions');if(fs.realpathSync(dir)!==dir||fs.realpathSync(sessions)!==sessions)return false;const regular=(f:string,max:number)=>{const st=fs.lstatSync(f);if(!st.isFile()||st.isSymbolicLink()||st.size>max)throw Error('Unverified stop receipt');return fs.readFileSync(f);};
    const intent=path.join(dir,'run-intent.json'),mark=JSON.parse(regular(intent,65536).toString('utf8')),record=parseStopReceipt(JSON.parse(regular(path.join(dir,'last-stop-receipt.json'),65536).toString('utf8'))),binding=JSON.parse(regular(path.join(dir,'session-binding.json'),65536).toString('utf8'));
    if(mark.scopeId!==scope.id||mark.nonce!==stopReceipt.nonce||!Number.isFinite(mark.openedAt)||!record||JSON.stringify(record)!==JSON.stringify(stopReceipt)||binding.scopeId!==scope.id||binding.sessionId!==record.sessionId||binding.file!==record.file||createHash('sha256').update(regular(path.join(sessions,record.file),64*1024*1024)).digest('hex')!==record.archiveSha256)return false;
    fs.unlinkSync(intent);return true;
   }catch{return false;}
  };
  let budget:ReturnType<typeof createNativeBudget>,stopTimer:NodeJS.Timeout|undefined;
  const consumeDelta=(chunk:string)=>{
   if(!key){input.onDelta?.(redact(chunk));return;}
   const safe=(pendingDelta+chunk).split(key).join('[REDACTED]');let keep=Math.min(key.length-1,safe.length);
   while(keep>0&&!key.startsWith(safe.slice(-keep)))keep--;
   pendingDelta=keep?safe.slice(-keep):'';const visible=keep?safe.slice(0,-keep):safe;if(visible)input.onDelta?.(redact(visible));
  };
  const write=(v:unknown)=>{if(!finished&&!child.stdin.destroyed&&!child.stdin.writableEnded)child.stdin.write(JSON.stringify(v)+'\n');};
  const settle=(out:NativeAgentOutcome)=>{if(finished)return;finished=true;if(pendingDelta){input.onDelta?.(redact(pendingDelta));pendingDelta='';}budget.close();if(stopTimer)clearTimeout(stopTimer);input.signal.removeEventListener('abort',abort);lines.close();resolve(out);};
  const requestStop=(out:NativeAgentOutcome)=>{
   if(forced||finished)return;forced=out;uncertainToolAtStop=processing;write({type:'cancel'});if(stopTimer)clearTimeout(stopTimer);stopTimer=setTimeout(()=>{if(!finished&&!childClosed)child.kill();},6000);
  };
  const abort=()=>requestStop({ok:false,cancelled:true,summary:'Stopped. No unverified edit committed.'});
  budget=createNativeBudget(input,()=>{requestStop({ok:false,timedOut:true,partialEligible:!processing&&!previousFailure,summary:'本轮完整引擎达到时间预算，未经核验的草稿不会应用。'});if(processing)input.onDeadline?.();});
  input.signal.addEventListener('abort',abort,{once:true});
  child.stderr.resume();
  child.on('error',()=>{const failed={ok:false,summary:'Full SDK process could not start or communicate.'};if(!child.pid)settle(failed);else requestStop(failed);});
  child.stdin.on('error',()=>requestStop({ok:false,summary:'Full SDK worker connection failed.'}));
  const settleClosed=()=>{if(!childClosed||processing)return;if(forced){const clear=clearVerifiedStop();if(forced.cancelled&&!clear){settle({...forced,summary:'Stopped. SDK interruption remains unverified; review the local session before authorizing recovery. No automatic replay.'});return;}settle(forced);return;}if(partialCandidate){settle(clearVerifiedPartial()?{...partialCandidate,partialEligible:true}:{ok:false,summary:partialCandidate.summary+' 部分草稿的运行清理或归档未确认，不保留未核验编辑。'});return;}settle(exitCode===0&&exitSignal===null&&done?done:{ok:false,summary:'Full SDK process exited before clean session persistence. Review the interrupted task; no automatic replay.'});};
  child.on('close',(code,signal)=>{childClosed=true;exitCode=code;exitSignal=signal;settleClosed();});
  lines.on('line',line=>{
   if(finished)return;
   if(line.length>28*1024*1024){requestStop({ok:false,summary:'Full SDK response exceeds bounds.'});return;}
   let msg:{type?:string;id?:string;name?:string;args?:Record<string,unknown>;text?:string;ok?:boolean;summary?:string;cancelled?:boolean;receipt?:unknown;interruption?:unknown;completedTools?:number;rounds?:number;calls?:number;compaction?:{tokensBefore?:number;estimatedTokensAfter?:number}};
   try{msg=JSON.parse(line);}catch{requestStop({ok:false,summary:'Invalid full SDK worker response.'});return;}
   if(forced){if(msg.type==='done'&&msg.cancelled===true&&msg.ok===false)child.stdin.end();else if(msg.type==='stop_settled'){stopReceipt=parseStopReceipt(msg.receipt);if(stopReceipt&&!child.stdin.writableEnded)child.stdin.end();}return;}
   if(partialCandidate&&msg.type!=='partial_settled'){partialSafe=false;requestStop({ok:false,summary:'完整 SDK 在终止后返回异常消息，未保留部分草稿。'});return;}
   if(msg.type==='partial_settled'){partialReceipt=parsePartialReceipt(msg.receipt);if(!partialCandidate||!partialReceipt)partialSafe=false;return;}
   if(msg.type==='delta'&&typeof msg.text==='string')consumeDelta(msg.text);
   else if(msg.type==='tool_error'){previousFailure??=redact(msg.text||'Full SDK tool failed');input.onTool?.({id:redact(msg.id),name:redact(msg.name),args:{},status:'error',text:previousFailure});}
   else if(msg.type==='done'){
    done=processing||!input.isCurrentProject()?{ok:false,summary:'Workspace changed or pending tool; no edit committed.'}:{ok:msg.ok===true&&!previousFailure,summary:previousFailure??redact(msg.summary),cancelled:msg.cancelled};
    if(invocation.action==='compact'&&done.ok){
     const validCount=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=1e9;
     if(!msg.compaction||!validCount(msg.rounds)||msg.rounds<1||msg.rounds>2||msg.calls!==0){done={ok:false,summary:'SDK compaction receipt invalid; no automatic retry.'};}
     else done.compaction={requests:msg.rounds,...(validCount(msg.compaction.tokensBefore)?{tokensBefore:msg.compaction.tokensBefore}:{}),...(validCount(msg.compaction.estimatedTokensAfter)?{estimatedTokensAfter:msg.compaction.estimatedTokensAfter}:{})};
    }
    if(msg.ok===false&&!msg.cancelled&&!previousFailure&&!processing&&!input.signal.aborted&&input.isCurrentProject()&&partialSafe&&startedTools>0&&finishedTools===startedTools&&msg.completedTools===finishedTools&&(msg.interruption==='model-output-limit'||msg.interruption==='model-stream-incomplete'))partialCandidate={...done,interruption:msg.interruption};
    // A successful SDK worker emits done before disposing SessionManager;
    // keep lease until its real process exit, never kill a healthy done worker.
    child.stdin.end();stopTimer=setTimeout(()=>requestStop({ok:false,summary:'Full SDK session cleanup did not settle.'}),6000);
   }else if(msg.type==='tool'){
    const id=String(msg.id??''),name=String(msg.name??''),args=msg.args??{};
    if(processing||!allowed.has(name)||!args||typeof args!=='object'||Array.isArray(args)||JSON.stringify(args).length>65536||(key&&(id.includes(key)||name.includes(key)||JSON.stringify(args).includes(key)))){
     previousFailure??='Unavailable or invalid full SDK tool call.';write({type:'result',id,ok:false,text:previousFailure});return;
    }
    if(!partialTools.has(name)||!id||seenPartialToolIds.has(id))partialSafe=false;seenPartialToolIds.add(id);startedTools++;
    processing=true;void(async()=>{
     let text='',ok=false,blocks:MCPContentBlock[]|undefined;
     input.onTool?.({id,name,args,status:'running'});
     try{
      if(previousFailure||input.signal.aborted||!input.isCurrentProject())throw Error('Project changed or turn stopped.');
      const result=await input.callTool(name,args);
      if(input.signal.aborted||!input.isCurrentProject())throw Error('Project changed or turn stopped.');
      text=result.filter(b=>b.type==='text').map(b=>b.text).join('\n');
      let report:{ok?:boolean;error?:unknown}|undefined;try{report=JSON.parse(text);}catch{}if(report?.ok===false)throw Error(String(report.error||'Tool failed.'));
      resultChars+=Math.min(text.length,16000);if(resultChars>64000)throw Error('Tool result budget exceeded.');
      const imgs=result.filter((b):b is Extract<MCPContentBlock,{type:'image'}>=>b.type==='image');
      if(imgs.length){
       if(!invocation.toolImageGrant)throw Error('Current model has no approved tool image transfer. Image not sent.');
       for(const b of imgs){toolImageBytes+=Math.ceil(b.data.length*3/4);if(toolImageBytes>12*1024*1024)throw Error('Image result budget exceeded.');}
      }
      blocks=[{type:'text',text:redact(text)},...imgs];ok=true;
     }catch(e){text=redact(e instanceof Error?e.message:e);previousFailure??=text;}
     finally{processing=false;}
     if(childClosed){settleClosed();return;}
     if(!finished&&!forced){input.onTool?.({id,name,args,text:redact(text),status:ok?'done':'error'});if(ok&&input.completeAfterTool?.(name)){requestStop({ok:true,summary:'Validated structured result accepted by host.'});return;}if(ok){finishedTools++;budget.progress();}else partialSafe=false;write({type:'result',id,ok,text:redact(text),...(ok?{blocks}: {})});}
    })();
   }
  });
  write({type:'run',scope:invocation.scope,config:{...connection,apiKey:key,model:scope.model,providerKey:invocation.providerKey,revision:invocation.revision,bindingVersion:invocation.bindingVersion,imageCapability:invocation.imageCapability,modelCapability:(input.config as typeof input.config & {modelCapability?:unknown}).modelCapability},tools,prompt:input.prompt,history:(input.history??[]).filter(m=>typeof m.content==='string'&&m.content.trim()&&m.content.length<=16000).slice(-500),systemPrompt:input.systemPrompt,skills:scope.skills??[],images:invocation.images,imageGrant:invocation.imageGrant,toolImageGrant:invocation.toolImageGrant,expectedPreviousBinding:invocation.expectedPreviousBinding,action:invocation.action,compactionGrant:invocation.compactionGrant});
 });
}
