import fs from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mediaTransport,type MediaTransport} from './transport';
import type {NativeProviderBinding} from '../../shared/providerProfiles';
import {providerConnection,providerHeaders} from '../providerConnection';
const exec=promisify(execFile), MiB=1024*1024;
export type MediaOperation='image.generate'|'video.text'|'video.image';
export type MediaCapability={id:string;binding:NativeProviderBinding;operation:MediaOperation;verification:'configured'|'verified';adapter:'openai-gpt-image-b64'|'new-api-image-b64'|'new-api-v0-video'|'new-api-openai-video';sizes:string[];durations?:number[];priceLabel:string;downloadOrigins?:string[]};
export type MediaPlan={capabilityId:string;prompt:string;size:string;seconds?:number;referenceAssetId?:string};
export type MediaScope={workspaceId:string;sessionId:string;revision:string};
export type MediaReceipt={id:string;sha256:string;kind:'image'|'video';width:number;height:number;bytes:number;assetId?:string};
type JobState='submitting'|'submit-unknown'|'running'|'verified'|'failed'|'cancelled-local'|'imported'|'artifact-missing';
export type MediaJobRecord={id:string;scope:MediaScope;capability:MediaCapability;state:JobState;requestDigest:string;approvedAt:number;reason?:'submission-uncertain'|'invalid-artifact'|'remote-failed'|'status-retry'|'local-stopped'|'poll-limit';providerTaskId?:string;receipt?:MediaReceipt;temp?:string;polls:number;nextPoll:number};
type Job=MediaJobRecord&{cancel?:AbortController;busy?:boolean};
export interface MediaJobLedger {load():MediaJobRecord[]; save(records:MediaJobRecord[]):void}
export interface MediaHost {
  // Trusted config-only list, never discovered by guessing model names; no secrets.
  capabilities():readonly MediaCapability[];
  acquire(binding:NativeProviderBinding):{config:{baseUrl:string;apiKey:string;protocol?:'openai-chat'|'openai-responses'|'anthropic-messages'|'gemini-native';authKind?:'api-key'|'gateway-key'|'bearer-token'|'none-loopback'};release():void};
  assertScope(scope:MediaScope):void; // Includes actual opened workspace, session and live revision.
  resolvePath(scope:MediaScope,relative:string):string;
  // Must prompt trusted native UI, show exact provider/model/parameters, price estimate/unknown and single submission.
  approve(scope:MediaScope,request:Readonly<MediaPlan>,capability:Readonly<MediaCapability>,reference?:Readonly<{assetId:string;sha256:string;bytes:number}>):Promise<boolean>;
  readReference?(scope:MediaScope,assetId:string):Promise<Buffer>; // exact existing authorized project image asset only
  importAsset(scope:MediaScope,absolutePath:string):Promise<{id:string;draftOnly?:boolean}>;
  ffmpeg:string;ffprobe:string;
}
function cleanScope(s:MediaScope):MediaScope{
 if(!s||Object.keys(s).length!==3||Object.keys(s).some(k=>!['workspaceId','sessionId','revision'].includes(k))||[s.workspaceId,s.sessionId,s.revision].some(x=>typeof x!=='string'||!x||x.length>512))throw Error('Invalid media scope');
 return {workspaceId:s.workspaceId,sessionId:s.sessionId,revision:s.revision}
}
function publicCapability(c:MediaCapability):MediaCapability{
 return {id:c.id,binding:{providerId:c.binding.providerId,model:c.binding.model,revision:c.binding.revision},operation:c.operation,verification:c.verification,adapter:c.adapter,sizes:[...c.sizes],durations:c.durations?[...c.durations]:undefined,priceLabel:c.priceLabel,downloadOrigins:c.downloadOrigins?[...c.downloadOrigins]:undefined}
}
function digest(b:Buffer){return createHash('sha256').update(b).digest('hex')}
function strictPlan(p:unknown):MediaPlan{
  if(!p||typeof p!=='object'||Array.isArray(p))throw Error('Invalid media plan');
  const x=p as MediaPlan;if(Object.keys(x).some(k=>!['capabilityId','prompt','size','seconds','referenceAssetId'].includes(k))||typeof x.capabilityId!=='string'||x.capabilityId.length>128||typeof x.prompt!=='string'||!x.prompt.trim()||x.prompt.length>8000||typeof x.size!=='string'||!/^\d{2,4}x\d{2,4}$/.test(x.size)||x.seconds!==undefined&&(!Number.isInteger(x.seconds)||x.seconds<1||x.seconds>30)||x.referenceAssetId!==undefined&&(typeof x.referenceAssetId!=='string'||!x.referenceAssetId||x.referenceAssetId.length>512))throw Error('Invalid media plan');
  return structuredClone(x)
}
function rate(s:unknown){if(typeof s!=='string'||!/^\d+\/\d+$/.test(s))return NaN;const [n,d]=s.split('/').map(Number);return n/d}
function json(b:Buffer){try{return JSON.parse(b.toString('utf8')) as Record<string,unknown>}catch{throw Error('Invalid media response')}}
function endpoint(base:string,suffix:string){const u=new URL(base);u.pathname=u.pathname.replace(/\/+$/,'')+suffix;return u}
function dataBytes(s:unknown){if(typeof s!=='string'||s.length>44*MiB||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(s))throw Error('Invalid base64 media');const bytes=Buffer.from(s,'base64');if(bytes.length<1||bytes.length>32*MiB)throw Error('Image response too large');return bytes}
export class MediaBroker {
  private jobs=new Map<string,Job>();private active=new Set<string>();private pending=new Set<Promise<unknown>>();
  async waitForIdle(){await Promise.allSettled([...this.pending])}
  stopLocal(){for(const j of this.jobs.values())j.cancel?.abort()}
  hasPending(){return this.active.size>0}
  constructor(private host:MediaHost,private ledger:MediaJobLedger,private wire:MediaTransport=mediaTransport){
    for(const record of ledger.load()){
      const j=structuredClone(record);
      // Process exit during POST is never interpreted as a free retry.
      if(j.state==='submitting')j.state='submit-unknown';if(j.state==='submit-unknown')j.reason='submission-uncertain';
      this.jobs.set(j.id,j);
    }
    this.persist();
  }
  private persist(){this.ledger.save([...this.jobs.values()].map(({cancel:_cancel,busy:_busy,...record})=>structuredClone(record)))}
  private checkConfigured(j:Job){
    const cap=this.host.capabilities().find(c=>c.id===j.capability.id);
    if(!cap||JSON.stringify(publicCapability(cap))!==JSON.stringify(j.capability))throw Error('Media capability changed; no automatic fallback');
  }
  capabilities(scope:MediaScope){scope=cleanScope(scope);this.host.assertScope(scope);return this.host.capabilities().map(c=>({id:c.id,operation:c.operation,verification:c.verification,providerId:c.binding.providerId,model:c.binding.model,sizes:[...c.sizes],durations:c.durations?[...c.durations]:undefined,priceLabel:c.priceLabel}))}
  private cap(plan:MediaPlan){
    const c=this.host.capabilities().find(c=>c.id===plan.capabilityId);
    const imageAdapter=c&&['openai-gpt-image-b64','new-api-image-b64'].includes(c.adapter);
    const videoAdapter=c&&['new-api-v0-video','new-api-openai-video'].includes(c.adapter);
    if(!c||!['configured','verified'].includes(c.verification)||!c.sizes.includes(plan.size)||!/^\d{2,4}x\d{2,4}$/.test(plan.size)||
      c.operation==='image.generate'&&(!imageAdapter||plan.seconds!==undefined||plan.referenceAssetId!==undefined)||
      c.operation==='video.text'&&(!videoAdapter||!plan.seconds||!c.durations?.includes(plan.seconds)||plan.referenceAssetId!==undefined)||
      c.operation==='video.image'&&(c.adapter!=='new-api-v0-video'||!plan.referenceAssetId||!this.host.readReference||!plan.seconds||!c.durations?.includes(plan.seconds))||
      !['image.generate','video.text','video.image'].includes(c.operation))throw Error('Unsupported media capability or parameters');
    return publicCapability(c)
  }
  private same(scope:MediaScope,id:string){scope=cleanScope(scope);this.host.assertScope(scope);const j=this.jobs.get(id);if(!j||JSON.stringify(j.scope)!==JSON.stringify(scope))throw Error('Unknown job in this session and revision');return j}
  list(scope:MediaScope){scope=cleanScope(scope);this.host.assertScope(scope);return [...this.jobs.values()].filter(j=>JSON.stringify(j.scope)===JSON.stringify(scope)).map(j=>this.result(j))}
  private result(j:Job){return {jobId:j.id,state:j.state,reason:j.reason,receipt:j.receipt?structuredClone(j.receipt):undefined,remoteCancellationSupported:false}}
  private async request(j:Job,suffix:string,method:'GET'|'POST',body:unknown,maxBytes:number,signal?:AbortSignal){
    this.host.assertScope(j.scope);this.checkConfigured(j);const lease=this.host.acquire(j.capability.binding);
    try{const conf=providerConnection(lease.config.baseUrl,lease.config.protocol??'openai-chat',lease.config.authKind??'api-key');if(!['openai-chat','openai-responses'].includes(conf.protocol))throw Error('Media adapter requires OpenAI-compatible bearer endpoint');
      if(!new URL(conf.baseUrl).pathname.endsWith('/v1'))throw Error('Adapter requires a configured /v1 base');
      const u=endpoint(conf.baseUrl,suffix);const headers=providerHeaders(conf,lease.config.apiKey);
      const bytes=body?Buffer.from(JSON.stringify(body)):undefined;if(bytes){headers['content-type']='application/json';headers['content-length']=String(bytes.length)}
      const res=await this.wire({url:u,method,headers,body:bytes,maxBytes,timeoutMs:maxBytes>2*MiB?120_000:30_000,allowLoopback:conf.authKind==='none-loopback',signal});if(res.status<200||res.status>=300||res.body.length>maxBytes)throw Error('Media request failed');return res.body
    }finally{lease.release()}
  }
  async submit(scope:MediaScope,raw:unknown,signal?:AbortSignal,detach=false){
    scope=cleanScope(scope);this.host.assertScope(scope);signal?.throwIfAborted();const plan=strictPlan(raw), c=this.cap(plan);
    if(this.active.size>=1||this.jobs.size>=128)throw Error('Media job limit reached; finish or clear existing session first');
    this.active.add(scope.workspaceId);
    let j:Job|undefined,launched=false;
    try{
      let reference:Buffer|undefined,refDetails:{assetId:string;sha256:string;bytes:number}|undefined;
      if(plan.referenceAssetId){reference=await this.host.readReference!(scope,plan.referenceAssetId);if(!Buffer.isBuffer(reference)||reference.length<9||reference.length>8*MiB||!reference.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('Reference must be a verified project PNG, max 8 MiB');refDetails={assetId:plan.referenceAssetId,sha256:digest(reference),bytes:reference.length}}
      if(!await this.host.approve(scope,structuredClone(plan),structuredClone(c),refDetails))throw Error('Media generation not approved');
      signal?.throwIfAborted();this.host.assertScope(scope);
      if(JSON.stringify(this.cap(plan))!==JSON.stringify(c))throw Error('Media configuration changed; approve again');
      if(refDetails){reference=await this.host.readReference!(scope,refDetails.assetId);if(reference.length!==refDetails.bytes||digest(reference)!==refDetails.sha256)throw Error('Reference changed after approval');}
      j={id:randomUUID(),scope:structuredClone(scope),capability:c,state:'submitting',requestDigest:digest(Buffer.from(JSON.stringify({plan,capability:c,scope,reference:refDetails}))),approvedAt:Date.now(),polls:0,nextPoll:0};this.jobs.set(j.id,j);
      try{this.persist()}catch{this.jobs.delete(j.id);j=undefined;throw Error('Media job ledger could not be saved; no request sent')}
      // After exact native consent, a detached media request is a real host job.
      // Returning from a short script does not cancel approved generation; Stop / app close does.
      const job=j,controller=new AbortController();j.cancel=controller;
      const jobSignal=AbortSignal.any([controller.signal,...(!detach&&signal?[signal]:[])]);
      const finish=async()=>{
        let postResponse=false;
        try{
      const [w,h]=plan.size.split('x').map(Number);if(w*h>4096*4096)throw Error('Unsupported media size');
      if(c.operation==='image.generate'){
        const raw=await this.request(job,'/images/generations','POST',{model:c.binding.model,prompt:plan.prompt,size:plan.size,n:1,...(c.adapter==='new-api-image-b64'?{response_format:'b64_json'}:{output_format:'png'})},45*MiB,jobSignal);postResponse=true;const data=json(raw).data;
        if(!Array.isArray(data)||data.length!==1)throw Error('Unexpected image response');
        await this.stage(job,dataBytes(data[0]?.b64_json),'image',jobSignal);
      }else{
        const standard=c.adapter==='new-api-openai-video';const response=json(await this.request(job,standard?'/videos':'/video/generations','POST',standard?{model:c.binding.model,prompt:plan.prompt,seconds:String(plan.seconds),size:plan.size}:{model:c.binding.model,prompt:plan.prompt,duration:plan.seconds,width:w,height:h,n:1,...(reference?{image:reference.toString('base64')}: {})},MiB,jobSignal));
        const task=standard?response.id:response.task_id;
        if(typeof task!=='string'||!/^[a-zA-Z0-9_-]{1,180}$/.test(task))throw Error('Invalid remote task ID');job.providerTaskId=task;job.state='running';job.nextPoll=Date.now()+1500;
      }
      this.persist();return this.result(job);
        }catch{
          job.state=postResponse?'failed':'submit-unknown';job.reason=postResponse?'invalid-artifact':'submission-uncertain';this.persist();return this.result(job)
        }finally{job.cancel=undefined;this.active.delete(scope.workspaceId)}
      };
      launched=true;
      const task=finish();
      this.pending.add(task);void task.then(()=>this.pending.delete(task),()=>this.pending.delete(task));
      return detach?this.result(job):await task;
    }finally{if(!launched)this.active.delete(scope.workspaceId)}
  }
  async poll(scope:MediaScope,id:string,signal?:AbortSignal){
    const j=this.same(scope,id);if(j.state!=='running'||j.busy||this.active.size>=1||Date.now()<j.nextPoll)return this.result(j);
    if(j.polls>=120){j.state='cancelled-local';j.reason='poll-limit';this.persist();return this.result(j)}
    this.active.add(scope.workspaceId);j.busy=true;j.polls++;j.nextPoll=Date.now()+1500;try{this.persist()}catch(e){j.busy=false;this.active.delete(scope.workspaceId);throw e}j.cancel=new AbortController();
    const abort=AbortSignal.any([j.cancel.signal,...(signal?[signal]:[])]);let finalResult=false;
    try{
      const standard=j.capability.adapter==='new-api-openai-video';const status=json(await this.request(j,(standard?'/videos/':'/video/generations/')+j.providerTaskId,'GET',undefined,MiB,abort));
      if(status.status==='failed'||status.status==='cancelled'){j.state='failed';j.reason='remote-failed';this.persist();return this.result(j)}
      if(status.status!==(standard?'completed':'succeeded')){j.reason=undefined;this.persist();return this.result(j)}finalResult=true;
      if(standard){
        const bytes=await this.request(j,'/videos/'+j.providerTaskId+'/content','GET',undefined,200*MiB,abort);
        abort.throwIfAborted();if(j.state==='running')await this.stage(j,bytes,'video',abort);
        this.persist();return this.result(j);
      }
      if(typeof status.url!=='string'||status.url.length>4096)throw Error('Missing video URL');const u=new URL(status.url);
      if(!(j.capability.downloadOrigins??[]).includes(u.origin)||u.protocol!=='https:'||u.username||u.password||u.hash)throw Error('Unapproved media download origin');
      const r=await this.wire({url:u,method:'GET',headers:{accept:'video/mp4'},maxBytes:200*MiB,timeoutMs:120_000,signal:abort});
      if(r.status!==200||r.body.length>200*MiB)throw Error('Download failed');
      abort.throwIfAborted();if(j.state==='running')await this.stage(j,r.body,'video',abort);
      this.persist();return this.result(j)
    }catch{if(abort.aborted){j.state='cancelled-local';j.reason='local-stopped'}else if(finalResult){j.state='failed';j.reason='invalid-artifact'}else{j.reason='status-retry';j.nextPoll=Date.now()+5000}this.persist();return this.result(j)}
    finally{j.busy=false;j.cancel=undefined;this.active.delete(scope.workspaceId)}
  }
  cancel(scope:MediaScope,id:string){const j=this.same(scope,id);if(j.state==='submitting'){j.cancel?.abort();j.state='submit-unknown';j.reason='submission-uncertain';this.persist();return this.result(j)}if(j.state==='running'){j.cancel?.abort();j.state='cancelled-local';j.reason='local-stopped';this.persist()}return this.result(j)}
  private async stage(j:Job,bytes:Buffer,kind:'image'|'video',signal?:AbortSignal){
    this.host.assertScope(j.scope);signal?.throwIfAborted();if(kind==='image'?!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes.subarray(4,8).toString()!=='ftyp')throw Error('Invalid media signature');
    const ext=kind==='image'?'png':'mp4',relative='Assets/.media-staging/'+j.id+'.'+ext;const directory=this.host.resolvePath(j.scope,'Assets/.media-staging');
    try{fs.mkdirSync(directory,{mode:0o700})}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e}
    const stat=fs.lstatSync(this.host.resolvePath(j.scope,'Assets/.media-staging'));if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Unsafe media staging directory');const p=this.host.resolvePath(j.scope,relative);
    let wrote=false;try{
      fs.writeFileSync(p,bytes,{flag:'wx',mode:0o600});wrote=true;
      const format=kind==='image'?['-f','png_pipe']:['-f','mov','-enable_drefs','0','-use_absolute_path','0'];
      const {stdout}=await exec(this.host.ffprobe,['-v','error','-max_alloc','134217728','-protocol_whitelist','file,pipe',...format,'-show_format','-show_streams','-of','json',p],{timeout:10_000,maxBuffer:128*1024,signal});
      const info=JSON.parse(stdout);const v=info.streams?.find((s:{codec_type:string})=>s.codec_type==='video');
      if(!v||!Number.isInteger(v.width)||!Number.isInteger(v.height)||v.width<1||v.height<1||v.width>4096||v.height>4096||v.width*v.height>4096*4096||kind==='image'&&(v.codec_name!=='png'||info.streams.length!==1)||kind==='video'&&(!['h264','hevc','av1'].includes(v.codec_name)||!Number.isFinite(Number(info.format.duration))||Number(info.format.duration)<=0||Number(info.format.duration)>31||info.streams.length>2||info.streams.filter((s:{codec_type:string})=>s.codec_type==='video').length!==1||info.streams.some((s:{codec_type:string})=>!['video','audio'].includes(s.codec_type))||!Number.isFinite(rate(v.avg_frame_rate))||rate(v.avg_frame_rate)<=0||rate(v.avg_frame_rate)>120))throw Error('Unsupported generated media');
      await exec(this.host.ffmpeg,['-v','error','-xerror','-max_alloc','134217728','-protocol_whitelist','file,pipe',...format,'-threads','1','-i',p,'-threads','1','-f','null','-'],{timeout:30_000,maxBuffer:128*1024,signal});
      this.host.assertScope(j.scope);signal?.throwIfAborted();if(digest(fs.readFileSync(this.host.resolvePath(j.scope,relative)))!==digest(bytes))throw Error('Staged media changed');
      const fd=fs.openSync(p,'r+');try{fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
      j.temp=relative;j.receipt={id:j.id,sha256:digest(bytes),kind,width:v.width,height:v.height,bytes:bytes.length};j.state='verified';j.reason=undefined;
    }catch(e){if(wrote){try{if(digest(fs.readFileSync(p))===digest(bytes))fs.unlinkSync(p)}catch{/* no deletion on conflict */}}throw e}
  }
  async import(scope:MediaScope,id:string){
    const j=this.same(scope,id);if(j.state==='imported')return this.result(j);if(j.state!=='verified'||!j.receipt||!j.temp||j.busy||this.active.size>=1)throw Error('No verified artifact to import');
    this.active.add(scope.workspaceId);j.busy=true;
    try{
      const bytes=fs.readFileSync(this.host.resolvePath(scope,j.temp));if(digest(bytes)!==j.receipt.sha256)throw Error('Staged artifact changed');
      const dst=this.host.resolvePath(scope,'Assets/'+j.receipt.sha256+'.'+(j.receipt.kind==='image'?'png':'mp4'));
      const tmp=this.host.resolvePath(scope,'Assets/.media-'+randomUUID()+'.tmp');let fd:number|undefined,owned=false;
      try{
        fd=fs.openSync(tmp,'wx',0o600);owned=true;fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
        this.host.assertScope(scope);this.host.resolvePath(scope,'Assets/'+j.receipt.sha256+'.'+(j.receipt.kind==='image'?'png':'mp4'));
        try{fs.linkSync(tmp,dst)}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST'||digest(fs.readFileSync(dst))!==j.receipt.sha256)throw Error('Asset destination conflict')}
      }finally{if(fd!==undefined)fs.closeSync(fd);if(owned)try{fs.unlinkSync(tmp)}catch{/* temp only */}}
      this.host.assertScope(scope);const asset=await this.host.importAsset(scope,dst);if(!asset.id)throw Error('Import did not return an asset ID');
      if(asset.draftOnly)return {...this.result(j),draftOnly:true,draftAssetId:asset.id};
      j.receipt.assetId=asset.id;j.state='imported';this.persist();return this.result(j)
    }finally{j.busy=false;this.active.delete(scope.workspaceId)}
  }
}
