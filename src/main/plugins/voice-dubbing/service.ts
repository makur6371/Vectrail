import fs from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import type { ProjectStore } from '../../state';
import type { VectrailPlugin } from '../types';
import { getDurableDataDir, probeMediaAsset } from '../../engine/ffmpeg';
import { getCloudAiConfig, resolveCloudAsrConfig } from '../../settings';
import { callCloudJsonCompletion } from '../../engine/cloudSpeech';
import { addTrack, cloneProject, makeClipsForAsset, newId, snapFrame } from '../../../shared/project';
import { buildCaptionBlocks, defaultCaptionStyle } from '../../../shared/captions';
import type { CaptionFix, TranscriptWord, MediaAsset, Project, Transcript, CloudAiConfig } from '../../../shared/types';

export interface VoiceoverRequest {
  text: string;
  provider?: 'openai' | 'elevenlabs';
  voice?: string;
  model?: string;
  speed?: number;
  start?: number;
  trackName?: string;
  duckMusic?: boolean;
}

export interface VoiceoverResult {
  assetID: string;
  clipID: string;
  trackID: string;
  filePath: string;
  duration: number;
  provider: 'openai' | 'elevenlabs';
}

export interface CaptionTranslationRequest {
  targetLanguage: string;
  bilingual?: boolean;
  alsoGenerateDubbing?: boolean;
  voice?: string;
  provider?: 'openai'|'elevenlabs';
}

export interface CaptionTranslationResult {
  blocksTranslated: number;
  targetLanguage: string;
  bilingual: boolean;
  translatedText: string;
  dubbing?: VoiceoverResult;
}

function estimateWordsFromText(text: string, duration: number): TranscriptWord[] {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const totalDur = Math.max(0.4, duration);
  const weights = parts.map((p) => p.length + 1);
  const sum = weights.reduce((a, b) => a + b, 0);
  let t = 0;
  return parts.map((p, idx) => {
    const d = (totalDur * weights[idx]) / sum;
    const w: TranscriptWord = {
      start: Math.round(t * 1000) / 1000,
      end: Math.round((t + d) * 1000) / 1000,
      text: p,
    };
    t += d;
    return w;
  });
}

export type VoiceRouteId='openai'|'elevenlabs'|'translation';
export interface VoiceRouteStatus {id:VoiceRouteId; configured:boolean; verified:boolean; recipient?:string; model?:string}
export interface VoiceDubbingStatus {routes:VoiceRouteStatus[]; active:boolean; busy:boolean;preferredProvider:'openai'|'elevenlabs'}
export interface VoiceConsentPlan {operation:'voiceover'|'translate'|'translate_and_dub'; recipients:Array<{recipient:string;model:string}>; characters:number; preview:string}
export type VoiceCloudAuthorizer=(plan:VoiceConsentPlan)=>Promise<boolean>;
interface VoiceRoute {id:VoiceRouteId;endpoint:string;apiKey:string;model:string;recipient:string}
interface PreparedVoice {asset:MediaAsset; transcript:Transcript; filePath:string; tempPath:string; provider:'openai'|'elevenlabs'}
class RetainedVoiceError extends Error {}
function recipient(endpoint:string):string { const parsed=new URL(endpoint);if(!['https:','http:'].includes(parsed.protocol)||parsed.username||parsed.password)throw new Error('Invalid provider URL');return parsed.origin; }
function configFingerprint(cfg:CloudAiConfig):string {return createHash('sha256').update(JSON.stringify(cfg)).digest('hex')}
function getRoute(cfg:CloudAiConfig,id:VoiceRouteId,model?:string):VoiceRoute {
  const asr=resolveCloudAsrConfig(cfg);
  let endpoint:string,apiKey:string,selectedModel:string;
  if(id==='elevenlabs'){
    // Never send an unrelated general/OpenAI key to ElevenLabs.
    if(cfg.asrProvider!=='elevenlabs'||!cfg.asrApiKey?.trim())throw new Error('Configure a dedicated ElevenLabs API key and provider in Audio & Subtitles settings.');
    endpoint=asr.baseUrl.replace(/\/+$/,'');apiKey=cfg.asrApiKey.trim();selectedModel=model||'eleven_multilingual_v2';
  }else{
    endpoint=cfg.baseUrl.replace(/\/+$/,'');
    apiKey=cfg.apiKey.trim()||((id==='openai'&&asr.provider==='openai'&&asr.baseUrl.replace(/\/+$/,'')===endpoint)?asr.apiKey.trim():'');
    selectedModel=id==='translation'?(cfg.model||'gpt-4o-mini'):(model||'tts-1');
    if(!apiKey)throw new Error('Configure the Cloud AI provider API key for this capability.');
  }
  return {id,endpoint,apiKey,model:selectedModel,recipient:recipient(endpoint)};
}

export class VoiceDubbingService implements VectrailPlugin {
  readonly id = 'voice-clone-dubbing';
  readonly name = 'AI Voiceover & Multi-Language Dubbing';
  readonly nameZh = 'AI 云端配音与多语种译制';
  readonly version = '0.1.0';
  readonly description = 'Cloud TTS narration and caption translation; explicit consent required.';
  readonly descriptionZh = '基于云端 TTS 和语言模型生成旁白及翻译字幕，每次外发都需明确批准。';
  readonly defaultEnabled = true;
  readonly permissions=['send-text-to-configured-provider','paid-inference'];
  private active = false;
  private job?:{controller:AbortController;done?:Promise<unknown>};
  private verified=new Map<VoiceRouteId,string>();
  constructor(private readonly store:ProjectStore,private readonly authorize?:VoiceCloudAuthorizer){}
  init():void{this.active=true;}
  async dispose():Promise<void>{this.active=false;this.cancel();await this.job?.done?.catch(()=>{});}
  cancel():boolean{if(!this.job)return false;this.job.controller.abort();return true;}
  isActive():boolean{return this.active;}
  getStatus():VoiceDubbingStatus{
    const cfg=getCloudAiConfig();const fingerprint=configFingerprint(cfg);
    return {active:this.active,busy:Boolean(this.job),preferredProvider:cfg.asrProvider==='elevenlabs'?'elevenlabs':'openai',routes:(['openai','elevenlabs','translation'] as const).map(id=>{
      try{const route=getRoute(cfg,id);return {id,configured:true,verified:this.verified.get(id)===fingerprint+'|'+route.model,recipient:route.recipient,model:route.model};}
      catch{return {id,configured:false,verified:false};}
    })};
  }
  getHealth():{healthy:boolean;error?:string;state:'needs_configuration'|'unverified'|'ready'|'busy'}{
    const status=this.getStatus();
    if(status.busy)return {healthy:true,state:'busy'};
    if(!status.routes.some(r=>r.configured))return {healthy:false,state:'needs_configuration',error:'Configure Cloud AI API Key or dedicated ElevenLabs provider in Settings.'};
    return {healthy:true,state:status.routes.some(r=>r.verified)?'ready':'unverified'};
  }
  private async runJob<T>(action:(signal:AbortSignal)=>Promise<T>):Promise<T>{
    if(!this.authorize)throw new Error('Cloud voice tools require explicit user confirmation in the Vectrail Desktop. Headless requests cannot authorize paid text forwarding.');
    if(!this.active)throw new Error('Voice Dubbing plugin is disabled.');
    if(this.store.isDraft)throw new Error('Cloud voice tools cannot forward data from an unapproved Agent draft.');
    if(this.job)throw new Error('A voice dubbing job is already running.');
    const job={controller:new AbortController(),done:undefined as Promise<unknown>|undefined};
    this.job=job;const task=Promise.resolve().then(()=>action(job.controller.signal));job.done=task;
    try{return await task;}catch(err){if(job.controller.signal.aborted&&!(err instanceof RetainedVoiceError))throw new Error('Voice dubbing cancelled.');throw err;}
    finally{if(this.job===job)this.job=undefined;}
  }
  private async approve(operation:VoiceConsentPlan['operation'],routes:VoiceRoute[],text:string,signal:AbortSignal):Promise<void>{
    signal.throwIfAborted();
    const plan={operation,recipients:routes.map(({recipient,model})=>({recipient,model})),characters:text.length,preview:text.slice(0,180)};
    let abort!:()=>void;
    const cancelled=new Promise<never>((_resolve,reject)=>{abort=()=>reject(new Error('Cancelled'));signal.addEventListener('abort',abort,{once:true});});
    try{if(!(await Promise.race([this.authorize!(plan),cancelled])))throw new Error('Cloud voice request declined.');signal.throwIfAborted();}
    finally{signal.removeEventListener('abort',abort);}
  }
  private baseline(){
    const original=this.store.project,guard=this.store.captureAssetWarmupGuard(),filePath=this.store.filePath,playhead=this.store.playhead,cfg=getCloudAiConfig(),fingerprint=configFingerprint(cfg);
    const assertCurrent=(signal:AbortSignal)=>{
      signal.throwIfAborted();
      if(!this.active||this.store.project!==original||this.store.filePath!==filePath||!guard.isCurrent())throw new Error('Project changed or plugin stopped. No result applied.');
      if(configFingerprint(getCloudAiConfig())!==fingerprint)throw new Error('Provider configuration changed; confirm the new request again.');
    };
    return {original,playhead,cfg,fingerprint,assertCurrent,mergeWarmup:guard.mergeInto};
  }
  private chooseTts(cfg:CloudAiConfig,req:VoiceoverRequest):VoiceRoute{
    return getRoute(cfg,req.provider??(cfg.asrProvider==='elevenlabs'?'elevenlabs':'openai'),req.model);
  }
  private async synthesizeSpeechAudio(req:VoiceoverRequest,route:VoiceRoute,signal:AbortSignal):Promise<Buffer>{
    const text=req.text.trim();if(!text)throw new Error('Voiceover text cannot be empty.');
    signal.throwIfAborted();
    const timeout=AbortSignal.any([signal,AbortSignal.timeout(120000)]);
    const res=route.id==='elevenlabs'?
      await fetch(`${route.endpoint}/v1/text-to-speech/${encodeURIComponent((req.voice||'21m00Tcm4TlvDq8ikWAM').trim())}`,{
        method:'POST',headers:{'Content-Type':'application/json','xi-api-key':route.apiKey,Accept:'audio/mpeg'},
        body:JSON.stringify({text,model_id:route.model}),signal:timeout})
      :await fetch(`${route.endpoint}/audio/speech`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${route.apiKey}`},
        body:JSON.stringify({model:route.model,input:text,voice:req.voice||'nova',speed:Math.min(4,Math.max(.25,req.speed??1)),response_format:'mp3'}),signal:timeout});
    if(!res.ok)throw new Error(`Cloud TTS HTTP ${res.status}`);
    const buffer=Buffer.from(await res.arrayBuffer());signal.throwIfAborted();
    if(!buffer.length)throw new Error('Cloud TTS returned no audio.');
    return buffer;
  }
  private async prepareVoice(req:VoiceoverRequest,route:VoiceRoute,signal:AbortSignal):Promise<PreparedVoice>{
    const buffer=await this.synthesizeSpeechAudio(req,route,signal);signal.throwIfAborted();
    const dir=getDurableDataDir('Voiceovers');fs.mkdirSync(dir,{recursive:true});
    const filePath=path.join(dir,`vo-${newId()}.mp3`),tempPath=path.join(dir,`.${newId()}.tmp.mp3`);
    try{
      fs.writeFileSync(tempPath,buffer,{flag:'wx'});
      const asset=await probeMediaAsset(tempPath);signal.throwIfAborted();
      if(asset.kind!=='audio'||!Number.isFinite(asset.duration)||asset.duration<=0)throw new Error('TTS response was not valid playable audio.');
      asset.path=filePath;asset.name=path.basename(filePath);delete asset.playablePath;
      return {asset,transcript:{duration:asset.duration,words:estimateWordsFromText(req.text,asset.duration)},filePath,tempPath,provider:route.id as 'openai'|'elevenlabs'};
    }catch(err){fs.rmSync(tempPath,{force:true});throw err;}
  }
  private placeVoice(p:Project,prepared:PreparedVoice,req:VoiceoverRequest,playhead:number):VoiceoverResult{
    const {asset,filePath,provider}=prepared;p.assets.push(asset);
    let insertedClipId='',targetTrackId='A1';
    const requestedTrack=req.trackName?.trim();
    if(requestedTrack){
      const found=p.audioTracks.find((t,idx)=>t.id===requestedTrack||`A${idx+1}`===requestedTrack.toUpperCase());
      targetTrackId=found?found.id:addTrack(p,'audio').id;
    }else{
      const a1HasClips=p.clips.some(c=>c.trackID===(p.audioTracks[0]?.id??'A1'));
      targetTrackId=a1HasClips?(p.audioTracks[1]?.id??addTrack(p,'audio').id):(p.audioTracks[0]?.id??addTrack(p,'audio').id);
    }
    const startAt=req.start!==undefined?Math.max(0,snapFrame(req.start,p.fps)):snapFrame(playhead,p.fps);
    for(const c of makeClipsForAsset(p,asset,startAt,p.videoTracks[0]?.id??'V1',targetTrackId)){
      c.captioned=true;c.fadeIn=Math.min(.03,c.duration*.2);c.fadeOut=Math.min(.03,c.duration*.2);p.clips.push(c);insertedClipId=c.id;
    }
    if(!insertedClipId)throw new Error('Could not place voiceover.');
    if(!p.captions)p.captions=defaultCaptionStyle();
    if(req.duckMusic!==false)for(const tr of p.audioTracks)if(tr.id!==targetTrackId&&p.clips.some(c=>c.trackID===tr.id&&!c.linkID)){tr.duckUnder=targetTrackId;tr.duckDB=tr.duckDB??-10;}
    return {assetID:asset.id,clipID:insertedClipId,trackID:targetTrackId,filePath,duration:Math.round(asset.duration*1000)/1000,provider};
  }
  private retainPrepared(prepared:PreparedVoice,error:unknown):never{
    // A provider already returned valid, probed audio. A stale/aborted project
    // transaction must not erase that paid result or retry it automatically.
    let retained=prepared.filePath;
    try{
      if(fs.existsSync(prepared.tempPath)){
        if(fs.existsSync(retained))retained=prepared.tempPath;
        else {fs.linkSync(prepared.tempPath,retained);fs.unlinkSync(prepared.tempPath);}
      }
    }catch{retained=prepared.tempPath;}
    const reason=error instanceof Error?error.message:'Voice result not applied.';
    if(!fs.existsSync(retained))throw new RetainedVoiceError(reason+' Validated generated audio could not be retained. No automatic retry.');
    throw new RetainedVoiceError(reason+' Validated generated audio retained in Voiceovers: '+path.basename(retained)+'. Not applied; no automatic retry.');
  }
  private commit(next:Project,prepared?:PreparedVoice){
    // No asynchronous boundary between validation, promotion and single undoable commit.
    if(prepared){fs.renameSync(prepared.tempPath,prepared.filePath);this.store.transcripts[prepared.asset.id]=prepared.transcript;}
    try{this.store.replaceProject(next,true,{actor:'Voice Dubbing',role:'User',label:'Cloud voice & captions'});}
    catch(err){if(prepared){delete this.store.transcripts[prepared.asset.id];}throw err;}
    if(prepared)void this.store.warmAsset(prepared.asset).catch(()=>{});
  }
  async generateVoiceover(req:VoiceoverRequest):Promise<VoiceoverResult>{
    return this.runJob(async signal=>{
      const base=this.baseline();const route=this.chooseTts(base.cfg,req);
      await this.approve('voiceover',[route],req.text,signal);base.assertCurrent(signal);
      let prepared:PreparedVoice|undefined;
      try{
        prepared=await this.prepareVoice(req,route,signal);base.assertCurrent(signal);
        const next=cloneProject(base.original);const result=this.placeVoice(next,prepared,req,base.playhead);
        base.mergeWarmup(next);this.commit(next,prepared);this.verified.set(route.id,base.fingerprint+'|'+route.model);return result;
      }catch(error){if(prepared)this.retainPrepared(prepared,error);throw error;}
    });
  }
  async translateProjectCaptions(req:CaptionTranslationRequest):Promise<CaptionTranslationResult>{
    return this.runJob(async signal=>{
      const targetLanguage=req.targetLanguage.trim();if(!targetLanguage)throw new Error('targetLanguage is required.');
      const base=this.baseline();const route=getRoute(base.cfg,'translation');
      const blocks=buildCaptionBlocks(base.original,this.store.transcripts);if(!blocks.length)throw new Error('No caption blocks found. Transcribe speech media and enable Captions first.');
      const payload=blocks.map((b,idx)=>({idx,text:b.words.map(w=>w.text).join(' ').trim()}));
      const signature=JSON.stringify(payload),blockSignature=JSON.stringify(blocks);
      const checkCaptions=()=>{base.assertCurrent(signal);const current=buildCaptionBlocks(this.store.project,this.store.transcripts);if(JSON.stringify(current)!==blockSignature)throw new Error('Captions changed; no result applied.');};
      const ttsReq:VoiceoverRequest={text:'',provider:req.provider,voice:req.voice,start:blocks[0]?.start??0,trackName:base.original.audioTracks[1]?.id??'A2',duckMusic:true};
      const ttsRoute=req.alsoGenerateDubbing?this.chooseTts(base.cfg,ttsReq):undefined;
      await this.approve(ttsRoute?'translate_and_dub':'translate',ttsRoute?[route,ttsRoute]:[route],signature,signal);checkCaptions();
      const translated=await callCloudJsonCompletion<{items?:Array<{idx?:number;translation?:string}>}>(
        `You translate video caption lines naturally into ${targetLanguage} keeping concise subtitle rhythm. Return strict JSON {"items":[{"idx":number,"translation":string}]}.`,
        signature,60000,signal,base.cfg);
      checkCaptions();
      const byIdx=new Map<number,string>();for(const item of translated.items??[])if(Number.isInteger(item.idx)&&typeof item.translation==='string'&&item.translation.trim())byIdx.set(item.idx!,item.translation.trim());
      // A partial response is not a successful bilingual/dubbing transaction.
      if(payload.some(item=>!byIdx.has(item.idx)))throw new Error('Provider returned incomplete caption translations. Retry; no changes saved.');
      const next=cloneProject(base.original),bilingual=Boolean(req.bilingual);const translatedLines:string[]=[];
      next.captions=next.captions?{...next.captions,hidden:false}:defaultCaptionStyle();next.captionFixes={...(next.captionFixes??{})};
      for(let i=0;i<blocks.length;i++){
        const blk=blocks[i],trText=byIdx.get(i)!;translatedLines.push(trText);
        const original=blk.words.map(w=>w.text).join(' ').trim(),finalText=bilingual?`${original}\n${trText}`:trText;
        const existing=[...(next.captionFixes[blk.assetID]??[])],starts=blk.words.flatMap(w=>w.covers?.length?w.covers:[w.source]);
        if(!starts.length)continue;
        const upsert=(fix:CaptionFix)=>{const index=existing.findIndex(x=>Math.abs(x.start-fix.start)<.0005);if(index>=0)existing[index]=fix;else existing.push(fix);};
        upsert({start:starts[0],text:finalText,merged:false});for(let k=1;k<starts.length;k++)upsert({start:starts[k],merged:true});next.captionFixes[blk.assetID]=existing;
      }
      const translatedText=translatedLines.join(' ');let prepared:PreparedVoice|undefined,dubbing:VoiceoverResult|undefined;
      try{
        if(ttsRoute){ttsReq.text=translatedText;prepared=await this.prepareVoice(ttsReq,ttsRoute,signal);checkCaptions();dubbing=this.placeVoice(next,prepared,ttsReq,base.playhead);}
        checkCaptions();base.mergeWarmup(next);this.commit(next,prepared);this.verified.set('translation',base.fingerprint+'|'+route.model);if(ttsRoute)this.verified.set(ttsRoute.id,base.fingerprint+'|'+ttsRoute.model);
        return {blocksTranslated:translatedLines.length,targetLanguage,bilingual,translatedText,...(dubbing?{dubbing}:{})};
      }catch(error){if(prepared)this.retainPrepared(prepared,error);throw error;}
    });
  }
}
