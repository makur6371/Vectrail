/** Owner-only Home local request adapter. No model, no shell command generation,
 * no alternate downloader. Reuses DependencyManager and existing exclusive
 * profile writer admission. Installation confirmation is a distinct host action. */
import {randomUUID} from 'node:crypto';
import {homeEnvironmentIntent,type HomeEnvironmentMessage,type HomeEnvironmentPhase,type HomeEnvironmentResult} from '../../../shared/homeEnvironmentActions';
import type {DoctorReport,DependencySourceCandidate,DependencySourceId,DependencyInstallResult} from '../../../shared/dependencyTypes';
export interface EnvironmentApproval{kind:'system'|'managed-install';platform:string;sourceId:DependencySourceId;version:string;bytes:number}
export interface HomeEnvironmentPort{
 currentHomeId():string|undefined;
 acquire():()=>void;
 doctor():Promise<DoctorReport>;
 systemPresent():boolean;
 sources():DependencySourceCandidate[];
 approve(card:Readonly<EnvironmentApproval>):Promise<boolean>;
 install(sourceId:DependencySourceId):Promise<DependencyInstallResult>;
 record(homeId:string,prompt:string,summary:string):boolean;
 current():boolean;
}
const available=(d:DoctorReport)=>d.ffmpegAvailable===true&&d.ffprobeAvailable===true;
const ready=(d:DoctorReport)=>available(d)&&d.ffmpegDrawtextSupported===true&&d.appDataWritable===true;
const zh=(s:boolean)=>s?'已检测到':'未检测到';
function safeReport(d:DoctorReport){
 const item=(id:string)=>d.items.find(x=>x.id===id)?.status;
 return '本机检测结果：\n- FFmpeg：'+zh(d.ffmpegAvailable)+'\n- FFprobe：'+zh(d.ffprobeAvailable)+'\n- 文字渲染（drawtext）：'+zh(d.ffmpegDrawtextSupported)+'\n- 中文字体：'+(item('fonts')==='ready'?'就绪':item('fonts')==='degraded'?'仅部分就绪':'未确认')+'\n- 内置 Whisper 滤镜：'+zh(d.ffmpegWhisperSupported)+'（不代表本地模型或云字幕可用）\n- 应用数据目录写入：'+(d.appDataWritable?'通过':'失败')+'。\n没有调用模型、没有联网，也没有安装任何依赖。';
}
/** Only the existing verified full-capability, pinned Windows x64 source.
 * No selection of a legacy/incomplete/untested source as an automatic fallback. */
function candidate(sources:DependencySourceCandidate[],platform:string){
 if(platform!=='win32-x64')return;
 const c=sources.find(s=>s.id==='gyan-official'&&s.platform===platform&&s.verifiedOnHost&&!s.isLegacy&&!(s.missingCapabilities?.length)&&s.format==='zip');
 if(!c||!c.files.length||c.files.some(f=>!Number.isSafeInteger(f.size)||f.size<=0||!/^([a-f0-9]{64})$/.test(f.sha256)||!f.url.startsWith('https://www.gyan.dev/')))return;
 return c;
}
const fingerprint=(c:DependencySourceCandidate)=>JSON.stringify({id:c.id,platform:c.platform,version:c.version,files:c.files});
export class HomeEnvironmentAction{
 private running=false;
 constructor(private readonly host:HomeEnvironmentPort){}
 async send(raw:HomeEnvironmentMessage):Promise<HomeEnvironmentResult>{
  if(!raw||typeof raw!=='object'||Object.keys(raw).some(k=>!['prompt','homeId'].includes(k))||(raw.homeId!==undefined&&(typeof raw.homeId!=='string'||!raw.homeId||raw.homeId.length>200)))throw Error('Invalid local environment request');
  const intent=homeEnvironmentIntent(raw.prompt);if(!intent)throw Error('请选择明确的环境检测、配置或系统FFmpeg操作。');
  const prompt=raw.prompt,homeId=raw.homeId;
  if(this.running||homeId!==this.host.currentHomeId()||!this.host.current())throw Error('当前会话或工作台状态不允许环境操作。');
  const receiptId=randomUUID();this.running=true;let release:(()=>void)|undefined;
  const valid=()=>this.host.current()&&this.host.currentHomeId()===homeId;
  const done=(phase:HomeEnvironmentPhase,summary:string,ok=phase==='checked'||phase==='ready'||phase==='configured'):HomeEnvironmentResult=>{
   let persisted=false;try{if(homeId&&valid()&&release)persisted=this.host.record(homeId,prompt,summary);}catch{/* actual result remains, don't replay */}
   return {receiptId,prompt,homeId,phase,ok,summary,persisted};
  };
  try{
   try{release=this.host.acquire();}catch{return done('blocked','当前工程、后台任务或其他程序正在操作，未启动环境检查或安装。');}
   const report=await this.host.doctor();if(!valid())return done('blocked','检查期间会话或窗口已变化，没有安装或改配置。');
   if(intent==='check')return done('checked',safeReport(report));
   if(intent==='configure'&&ready(report))return done('ready',safeReport(report)+'\nFFmpeg、FFprobe 与 drawtext 滤镜已检测到，不需要重复安装；未进行完整视频导出试验。其他插件与完整模型环境没有因此自动配置。');
   if(!report.appDataWritable)return done('blocked',safeReport(report)+'\n数据目录写入未通过，不修改配置或下载。');
   const wantSystem=intent==='system'||(!available(report)&&this.host.systemPresent());
   const currentCandidate=wantSystem?undefined:candidate(this.host.sources(),report.platform);
   if(wantSystem&&!this.host.systemPresent())return done('blocked',safeReport(report)+'\nPATH 中不能同时确认 FFmpeg 与 FFprobe，未切换。');
   if(!wantSystem&&!currentCandidate)return done('blocked',safeReport(report)+'\n没有适合当前平台的已验收完整自动安装源。本次不自动选择旧版/未实测源；可去依赖管理选择系统、离线或其他明确来源。');
   if(currentCandidate&&(!Number.isFinite(report.freeSpaceMB)||report.freeSpaceMB!<512))return done('blocked',safeReport(report)+'\n安装所需可用空间未确认达到512MB，不下载。');
   const card:EnvironmentApproval=wantSystem?{kind:'system',platform:report.platform,sourceId:'system',version:'PATH',bytes:0}:{kind:'managed-install',platform:report.platform,sourceId:currentCandidate!.id,version:currentCandidate!.version,bytes:currentCandidate!.files.reduce((n,f)=>n+f.size,0)};
   if(!await this.host.approve(Object.freeze(card)))return done('declined','已取消此次 FFmpeg 配置申请；没有下载、安装或切换配置，也未调用模型。');
   if(!valid())return done('blocked','批准时的窗口或会话已变化，未执行环境配置。');
   if(wantSystem&&!this.host.systemPresent())return done('blocked','PATH 检测结果发生变化，未切换。');
   if(currentCandidate){const latest=candidate(this.host.sources(),report.platform);if(!latest||fingerprint(latest)!==fingerprint(currentCandidate))return done('blocked','安装来源或校验清单发生变化，需要重新确认；未下载。');}
   const result=await this.host.install(card.sourceId);
   if(result.cancelled)return done('declined','安装已取消。当前配置状态以实际依赖管理检测为准；没有自动重试。');
   if(!result.ok||result.sourceId!==card.sourceId||!valid())return done('failed','未获得匹配的成功安装或切换回执。请在依赖管理查看当前状态；没有自动重试或改用其他来源。');
   const post=result.report;
   const sourceLabel=card.kind==='system'?'本机 PATH FFmpeg':'经确认的 Gyan FFmpeg 安装';
   const verification='FFmpeg '+(post.ffmpegAvailable?'可运行':'未确认')+'，FFprobe '+(post.ffprobeAvailable?'可运行':'未确认')+'，drawtext '+(post.ffmpegDrawtextSupported?'已检测到':'未检测到')+'。';
   return ready(post)?done('configured',sourceLabel+'已执行；复测：'+verification+' 没有调用模型，未自动安装其他插件、Whisper或SDK。'):done('partial',sourceLabel+'已返回成功回执，但复测：'+verification+' 基础剪辑环境未全面验证，不能报告全部完成；没有自动重试。',false);
  }catch{return done('failed','环境检查或配置没有得到可确认结果。若已批准安装，请在依赖管理查看当前状态；未自动重试或调用模型。');}
  finally{try{release?.();}finally{this.running=false;}}
 }
}
