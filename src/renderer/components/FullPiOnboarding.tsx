import {Check,ChevronDown,KeyRound,ArrowRight} from 'lucide-react';
import type {FullPiRuntimeManagement} from './FullPiRuntimeSettings';
import {fullPiOnboardingState,type SetupModelState} from '../../shared/fullPiOnboarding';
import {useI18n} from '../i18n';
import {FullPiInstallProgress} from './FullPiInstallProgress';

/** Only host-observed phases drive the graphic. The setup is not a simulated
 * countdown, and model credentials are configured through the existing vault. */
export function FullPiOnboarding({management,modelState,refreshModels,onConfigureModels,onContinue}:{management:FullPiRuntimeManagement;modelState:SetupModelState;refreshModels:()=>void;onConfigureModels?:()=>void;onContinue:()=>void}){
 const {L}=useI18n();const {status,busy,call}=management;
 const state=fullPiOnboardingState(status);
 const configuring=modelState==='configured'||modelState==='verified';
 const control=(id:string,label:string,onClick:()=>void,disabled=false,primary=false)=><button type="button" data-testid={id} disabled={disabled} onClick={onClick} className="rounded-xl px-3 py-2 flex items-center justify-center gap-1.5 text-[12px] font-medium vt-hover disabled:opacity-40" style={{background:primary?'var(--accent)':'var(--raised)',color:primary?'#fff':'var(--text)',border:'1px solid var(--stroke)'}}>{label}{primary&&<ArrowRight size={13}/>}</button>;
 return <section data-testid="full-pi-onboarding" className="rounded-2xl overflow-hidden" style={{border:'1px solid var(--stroke)',background:'var(--panel)'}}>
  <FullPiInstallProgress management={management}/>
  <div className="px-4 py-3">
   {status&&<div className="mt-2 text-[10px] leading-relaxed" style={{color:'var(--text-dim)'}}>{status.sdkVersion} · {status.platform}/{status.arch} · {L('首次官方下载约','First official download approx. ')}{(status.downloadBytes/1e6).toFixed(1)} MB · {L('可用磁盘至少','Free disk at least ')}{Math.ceil(status.minimumFreeBytes/1e6)} MB</div>}
   <div className="flex flex-wrap gap-2 mt-3">
    {!state.active&&!state.candidate&&status?.canDownload&&control('full-pi-download',state.failed||state.cancelled||state.unconfirmed?L('重新安装','Retry installation'):L('开始安装','Start installation'),()=>void call(window.vectrail.downloadFullPiRuntime),busy,true)}
    {state.candidate&&control('full-pi-activate',L('启用已验证完整版','Enable validated full'),()=>void call(window.vectrail.activateFullPiRuntime),busy||!status?.canActivate,true)}
    {status?.canInstallOffline&&!state.active&&control('full-pi-offline',L('离线包安装','Install offline'),()=>void call(window.vectrail.installFullPiRuntimeOffline),busy)}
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
