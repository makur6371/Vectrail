import {Check,Download,ShieldCheck,PackageOpen,Plug,Loader2,AlertCircle,RefreshCw} from 'lucide-react';
import type {FullPiRuntimeManagement} from './FullPiRuntimeSettings';
import {fullPiOnboardingState,setupStages} from '../../shared/fullPiOnboarding';
import {useI18n} from '../i18n';
const icons=[ShieldCheck,Download,PackageOpen,ShieldCheck,Plug];
export function FullPiInstallProgress({management}:{management:FullPiRuntimeManagement}){
 const {L}=useI18n();const {status,error,refresh}=management;
 const state=fullPiOnboardingState(status);
 const stageStatus=!status?L('正在读取引擎状态','Reading engine status'):state.active?L('完整内置引擎已启用','Full engine enabled'):state.failed?L('本次操作未完成','This operation failed'):state.cancelled?state.retained?L('已取消启用','Activation cancelled'):L('已停止安装','Installation stopped'):state.unconfirmed?L('引擎记录待确认','Engine record unconfirmed'):state.blocked?L('当前平台尚不能启用','Activation not available for this target'):state.candidate?state.phase==='ready'?L('已验证，等待启用','Validated; awaiting activation'):L('保留的本地候选 · 启用时复核','Retained local candidate · recheck on activation'):status?.busy?state.phase==='awaiting-approval'?L('等待系统确认','Awaiting system confirmation'):state.retained?L('正在重新校验并启用','Revalidating and enabling'):L('正在部署完整引擎','Setting up full engine'):L('准备安装','Ready to set up');
 return <section data-testid="full-pi-install-progress" className="rounded-2xl overflow-hidden" style={{border:'1px solid var(--stroke)',background:'var(--panel)'}}>
  <div className="px-4 pt-4 pb-3 flex gap-3 items-center" style={{background:'linear-gradient(135deg,var(--raised),var(--panel))'}}>
   <div className="relative rounded-2xl w-12 h-12 grid place-items-center shrink-0" style={{background:'color-mix(in srgb,var(--accent) 14%,var(--raised))',color:'var(--accent)',border:'1px solid var(--stroke)'}}>
    {status?.busy&&<span aria-hidden="true" className="absolute inset-0 rounded-2xl opacity-30 motion-safe:animate-pulse" style={{background:'var(--accent)'}}/>}<span className="relative"><PackageOpen size={25} strokeWidth={1.7}/></span>{status?.busy&&<span className="absolute -right-1 -top-1 rounded-full p-1" style={{background:'var(--panel)',border:'1px solid var(--stroke)'}}><Loader2 size={12} className="motion-safe:animate-spin"/></span>}
   </div>
   <div className="min-w-0 flex-1"><div className="text-[14px] font-semibold">{L('完整内置 Agent · Pi SDK','Full built-in Agent · Pi SDK')}</div><div className="mt-0.5 text-[11px]" style={{color:'var(--text-dim)'}} role="status" data-testid="full-pi-onboarding-state">{stageStatus}</div></div>
   <button type="button" className="rounded-lg p-2 vt-hover" title={L('读取实际状态','Refresh actual status')} aria-label={L('读取实际状态','Refresh actual status')} onClick={()=>void refresh()}><RefreshCw size={15}/></button>
  </div>
  <div className="px-4 py-3">
   <div className="rounded-xl px-3 py-3" style={{background:'var(--raised)'}}>
    <ol className="space-y-0.5" aria-label={L('安装步骤','Installation steps')}>
    {setupStages.map((step,i)=>{const phaseState=state.states[i],Icon=icons[i],current=phaseState==='active',done=phaseState==='done',skipped=phaseState==='skipped';const label=state.offline&&i===1?L('读取并校验离线包','Read and validate offline package'):state.retained&&i===0?L('确认启用','Confirm enable'):state.retained&&i===3?L('重新校验本地候选并启用','Revalidate local candidate and enable'):L(step.label[0],step.label[1]);return <li key={step.id} data-testid={'full-pi-phase-'+step.id} data-state={phaseState} aria-current={current?'step':undefined} className="relative flex items-start gap-2.5 min-h-[42px]">
      {i<setupStages.length-1&&<span aria-hidden="true" className="absolute left-[13px] top-6 h-[22px] w-px" style={{background:done?'var(--accent)':'var(--stroke)'}}/>}
      <span className="relative z-10 grid place-items-center w-7 h-7 rounded-full shrink-0 motion-safe:transition-colors motion-safe:duration-300" style={{background:current?'var(--accent)':done?'color-mix(in srgb,var(--accent) 12%,var(--panel))':'var(--panel)',color:current?'#fff':done?'var(--accent)':'var(--text-dim)',border:'1px solid var(--stroke)'}}>
       {done?<Check size={15}/>:current?<Loader2 size={15} className="motion-safe:animate-spin"/>:<Icon size={14}/>}
      </span>
      <div className="pt-0.5 min-w-0 flex-1"><div className="font-medium text-[12px]" style={{color:current?'var(--accent)':done?'var(--text)':'var(--text-dim)'}}>{label}</div>
       {current&&<p className="mt-0.5 leading-snug text-[11px]" style={{color:'var(--text-dim)'}}>{state.offline&&i===1?L('读取现有离线文件，无需联网下载。','Read existing offline files, no network download.'):i===0?L('请在系统确认窗口确认。','Confirm in the system dialog.'):state.retained&&i===3?L('复核现有本地文件并切换引擎，无需重新安装。','Recheck existing files and switch the engine; no reinstall.'):L(step.description[0],step.description[1])}</p>}
      </div>
      {skipped&&<span className="text-[10px] pt-1" style={{color:'var(--text-dim)'}}>{L('无需执行','Not needed')}</span>}{done&&<span className="text-[10px] pt-1" style={{color:'var(--text-dim)'}}>{L('完成','Done')}</span>}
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
  </div>
 </section>;
}
