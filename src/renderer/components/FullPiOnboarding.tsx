import {Check,ChevronDown,Download,ShieldCheck,PackageOpen,KeyRound,Plug,Loader2,AlertCircle,ArrowRight,RefreshCw} from 'lucide-react';
import type {FullPiRuntimeManagement} from './FullPiRuntimeSettings';
import {fullPiOnboardingState,setupStages,type SetupModelState} from '../../shared/fullPiOnboarding';
import {useI18n} from '../i18n';
const icons=[ShieldCheck,Download,PackageOpen,ShieldCheck,Plug];

/** Only host-observed phases drive the graphic. The setup is not a simulated
 * countdown, and model credentials are configured through the existing vault. */
export function FullPiOnboarding({management,modelState,refreshModels,onConfigureModels,onContinue}:{management:FullPiRuntimeManagement;modelState:SetupModelState;refreshModels:()=>void;onConfigureModels?:()=>void;onContinue:()=>void}){
 const {L}=useI18n();const {status,busy,error,call,refresh}=management;
 const state=fullPiOnboardingState(status);
 const configuring=modelState==='configured'||modelState==='verified';
 const control=(id:string,label:string,onClick:()=>void,disabled=false,primary=false)=><button type="button" data-testid={id} disabled={disabled} onClick={onClick} className="rounded-xl px-3 py-2 flex items-center justify-center gap-1.5 text-[12px] font-medium vt-hover disabled:opacity-40" style={{background:primary?'var(--accent)':'var(--raised)',color:primary?'#fff':'var(--text)',border:'1px solid var(--stroke)'}}>{label}{primary&&<ArrowRight size={13}/>}</button>;
 const stageStatus=!status?L('正在读取引擎状态','Reading engine status'):state.active?L('完整内置引擎已启用','Full engine enabled'):state.failed?L('本次操作未完成','This operation failed'):state.cancelled?L('已停止安装','Installation stopped'):state.unconfirmed?L('引擎记录待确认','Engine record unconfirmed'):state.blocked?L('当前平台尚不能启用','Activation not available for this target'):state.candidate?state.phase==='ready'?L('已验证，等待启用','Validated; awaiting activation'):L('保留的本地候选 · 启用时复核','Retained local candidate · recheck on activation'):status?.busy?L('正在部署完整引擎','Setting up full engine'):L('准备安装','Ready to set up');
 return <section data-testid="full-pi-onboarding" className="rounded-2xl overflow-hidden" style={{border:'1px solid var(--stroke)',background:'var(--panel)'}}>
  <div className="px-4 pt-4 pb-3 flex gap-3 items-center" style={{background:'linear-gradient(135deg,var(--raised),var(--panel))'}}>
   <div className="relative rounded-2xl w-12 h-12 grid place-items-center shrink-0" style={{background:'color-mix(in srgb,var(--accent) 14%,var(--raised))',color:'var(--accent)',border:'1px solid var(--stroke)'}}>
    <PackageOpen size={25} strokeWidth={1.7}/>{status?.busy&&<span className="absolute -right-1 -top-1 rounded-full p-1" style={{background:'var(--panel)',border:'1px solid var(--stroke)'}}><Loader2 size={12} className="motion-safe:animate-spin"/></span>}
   </div>
   <div className="min-w-0 flex-1"><div className="text-[14px] font-semibold">{L('完整内置 Agent · Pi SDK','Full built-in Agent · Pi SDK')}</div><div className="mt-0.5 text-[11px]" style={{color:'var(--text-dim)'}} role="status" data-testid="full-pi-onboarding-state">{stageStatus}</div></div>
   <button type="button" className="rounded-lg p-2 vt-hover" title={L('读取实际状态','Refresh actual status')} aria-label={L('读取实际状态','Refresh actual status')} onClick={()=>void refresh()}><RefreshCw size={15}/></button>
  </div>
  <div className="px-4 py-3">
   <div className="rounded-xl px-3 py-3" style={{background:'var(--raised)'}}>
    <ol className="space-y-0.5" aria-label={L('安装步骤','Installation steps')}>
    {setupStages.map((step,i)=>{const phaseState=state.states[i],Icon=icons[i],current=phaseState==='active',done=phaseState==='done';return <li key={step.id} data-testid={'full-pi-phase-'+step.id} data-state={phaseState} aria-current={current?'step':undefined} className="relative flex items-start gap-2.5 min-h-[42px]">
      {i<setupStages.length-1&&<span aria-hidden="true" className="absolute left-[13px] top-6 h-[22px] w-px" style={{background:done?'var(--accent)':'var(--stroke)'}}/>}
      <span className="relative z-10 grid place-items-center w-7 h-7 rounded-full shrink-0" style={{background:current?'var(--accent)':done?'color-mix(in srgb,var(--accent) 12%,var(--panel))':'var(--panel)',color:current?'#fff':done?'var(--accent)':'var(--text-dim)',border:'1px solid var(--stroke)'}}>
       {done?<Check size={15}/>:current?<Loader2 size={15} className="motion-safe:animate-spin"/>:<Icon size={14}/>}
      </span>
      <div className="pt-0.5 min-w-0 flex-1"><div className="font-medium text-[12px]" style={{color:current?'var(--accent)':done?'var(--text)':'var(--text-dim)'}}>{L(step.label[0],step.label[1])}</div>
       {current&&<p className="mt-0.5 leading-snug text-[11px]" style={{color:'var(--text-dim)'}}>{L(step.description[0],step.description[1])}</p>}
      </div>
      {done&&<span className="text-[10px] pt-1" style={{color:'var(--text-dim)'}}>{L('完成','Done')}</span>}
    </li>;})}
    </ol>
    {status?.busy&&<div role="status" aria-live="polite" className="mt-2 text-[11px] rounded-lg p-2.5 space-y-1" style={{background:'var(--panel)',color:'var(--text-dim)'}}>
     {status.message}
     {state.count&&<><progress data-testid="full-pi-phase-progress" className="w-full h-1.5" max={state.count.total} value={state.count.done}/><div>{L('当前步骤','Current step')} {state.count.done} / {state.count.total}</div></>}
     {!state.count&&status.phase==='offline-install'&&status.npmDiagnostic?.state==='running'&&<div className="flex items-center gap-2"><Loader2 className="motion-safe:animate-spin" size={12}/>{status.npmDiagnostic.stage==='ci'?L('离线展开依赖，无可靠百分比','Unpacking offline; no reliable percentage'):L('正在校验离线缓存','Validating offline cache')}{Math.round(status.npmDiagnostic.elapsedMs/1000)}s</div>}
    </div>}
    {!status?.busy&&!state.failed&&!state.cancelled&&!state.blocked&&!state.unconfirmed&&status?.message&&<div role="status" className="mt-2 text-[11px]" style={{color:'var(--text-dim)'}}>{status.message}</div>}
    {(state.failed||state.cancelled||state.blocked||state.unconfirmed||error)&&<div data-testid="full-pi-onboarding-error" role="alert" className="mt-2 p-2.5 rounded-lg flex items-start gap-2 text-[11px] leading-relaxed" style={{background:'var(--panel)',color:'var(--text-dim)',border:'1px solid var(--stroke)'}}><AlertCircle size={15} className="shrink-0 mt-0.5"/><span>{error||status?.reason||status?.message||L('状态未确认，请刷新。','Status unconfirmed; refresh to check.')}{state.blocked&&<span className="block mt-1">{L('不会自动选择其他引擎。可返回本机 Agent 或稍后设置。','No automatic switch to another engine. Choose an installed Agent or set up later.')}</span>}</span></div>}
   </div>
   {status&&<div className="mt-2 text-[10px] leading-relaxed" style={{color:'var(--text-dim)'}}>{status.sdkVersion} · {status.platform}/{status.arch} · {L('下载约','Download approx. ')}{(status.downloadBytes/1e6).toFixed(1)} MB · {L('可用磁盘至少','Free disk at least ')}{Math.ceil(status.minimumFreeBytes/1e6)} MB</div>}
   <div className="flex flex-wrap gap-2 mt-3">
    {!state.active&&!state.candidate&&status?.canDownload&&control('full-pi-download',state.failed||state.cancelled||state.unconfirmed?L('重新安装','Retry installation'):L('开始安装','Start installation'),()=>void call(window.vectrail.downloadFullPiRuntime),busy,true)}
    {state.candidate&&control('full-pi-activate',L('启用已验证完整版','Enable validated full'),()=>void call(window.vectrail.activateFullPiRuntime),busy||!status?.canActivate,true)}
    {status?.canInstallOffline&&!state.active&&!state.candidate&&control('full-pi-offline',L('离线包安装','Install offline'),()=>void call(window.vectrail.installFullPiRuntimeOffline),busy)}
    {status?.canCancel&&control('full-pi-cancel',L('停止安装','Stop installation'),()=>void call(window.vectrail.cancelFullPiRuntimeInstall),busy)}
   </div>
   <div className="mt-3 rounded-xl px-3 py-3 flex gap-3 items-start" style={{border:'1px solid var(--stroke)'}}>
     <span className="w-8 h-8 shrink-0 rounded-lg grid place-items-center" style={{background:'var(--raised)',color:configuring?'var(--accent)':'var(--text-dim)'}}>{configuring?<Check size={17}/>:<KeyRound size={17}/>}</span>
     <div className="flex-1"><div className="font-medium text-[12px]">{L('连接你的模型提供商','Connect your model provider')}</div><p className="text-[11px] mt-0.5" style={{color:'var(--text-dim)'}} data-testid="full-pi-model-state" data-state={modelState}>{L(...({unknown:['模型配置尚未确认','Model configuration unconfirmed'],missing:['尚未选择并配置模型。','No configured model selected.'],configured:['模型已配置，尚未验证请求。','Model configured; requests not yet verified.'],verified:['所选模型有实际验证记录。','Selected model has a recorded successful verification.'],failed:['所选模型验证失败，请检查配置。','Selected model verification failed; check setup.']} satisfies Record<SetupModelState,[string,string]>)[modelState])}</p>
       <div className="flex flex-wrap gap-1.5 mt-2">{onConfigureModels&&control('agent-setup-models',L('配置模型 API','Configure model API'),onConfigureModels,!!status?.busy)}{control('agent-setup-model-refresh',L('重新读取配置','Refresh configuration'),refreshModels)}</div>
     </div>
   </div>
   {state.active&&<div className="mt-3">{control('agent-setup-full-done',configuring?L('进入工作台','Enter workspace'):L('进入工作台，稍后配置模型','Enter workspace, configure model later'),onContinue,false,true)}</div>}
   <details className="mt-2 text-[10px]" style={{color:'var(--text-dim)'}}><summary className="cursor-pointer flex items-center gap-1"><ChevronDown size={11}/>{L('安装与安全说明','Install and safety details')}</summary>
    <p className="mt-1 leading-relaxed">{L('安装需确认，校验使用本机合成测试，不消耗模型额度。软件不会自动登录任何外部账户，完整引擎不附带 API 额度。','Install requires consent. Local synthetic self-test consumes no model quota. The app does not automatically sign into external accounts or include API credits.')}</p>
    {status?.npmDiagnostic&&<p>{status.npmDiagnostic.stage} · {status.npmDiagnostic.state} · {Math.round(status.npmDiagnostic.elapsedMs/1000)}s</p>}
   </details>
  </div>
 </section>;
}
