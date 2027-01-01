import {homeEnvironmentPrompts} from '../../shared/homeEnvironmentActions';
/** A suggestion is a send action, not just text in the composer. */
export function HomeWelcomeSuggestions({L,localEnabled,modelEnabled,onSend}:{L:(zh:string,en:string)=>string;localEnabled:boolean;modelEnabled:boolean;onSend:(message:string)=>void}){
 const suggestions=[
  {id:'check',label:L('检查剪辑环境','Check editing environment'),message:L(...homeEnvironmentPrompts.check),hint:L('本机检测，不下载','Local check, no download'),enabled:localEnabled},
  {id:'configure',label:L('自动配置剪辑环境','Configure editing environment'),message:L(...homeEnvironmentPrompts.configure),hint:L('缺失项先确认再安装','Confirm before installing'),enabled:localEnabled},
  {id:'system',label:L('使用本机 FFmpeg','Use system FFmpeg'),message:L(...homeEnvironmentPrompts.system),hint:L('确认后复用已有工具','Reuse after approval'),enabled:localEnabled},
  {id:'creative',label:L('规划科技口播视频','Plan a tech video'),message:L('我想创作一条科技口播视频，帮我规划一下','Help me plan a technology video'),hint:L('创作建议','Creative plan'),enabled:modelEnabled}
 ];
 return <div data-testid="home-welcome-suggestions" className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-w-xl mx-auto">
 {suggestions.map(a=><button type="button" key={a.id} data-testid={'quick-send-'+a.id} disabled={!a.enabled} aria-label={a.label} onClick={()=>{if(a.enabled)onSend(a.message);}} className="vt-hover text-left px-3.5 py-3 rounded-xl disabled:opacity-45" style={{background:'var(--panel)',border:'1px solid var(--stroke)'}}><strong className="block text-[13px]">{a.label}</strong><span className="block text-[11px]" style={{color:'var(--text-dim)'}}>{a.hint}</span></button>)}
 </div>;
}
