import {useState} from 'react';
import { useI18n } from '../i18n';
import { checkedModelCapability, MODEL_CONTEXT_PRESETS, MAX_MODEL_CONTEXT,MAX_MODEL_OUTPUT,MIN_MODEL_CONTEXT,type ModelCapabilityRecord,type ModelCapabilityEdit } from '../../shared/modelCapabilities';

export function modelCapabilitySummary(cap:ModelCapabilityRecord|undefined,L:(zh:string,en:string)=>string){
 const source=cap?.source;
 const sourceLabel=source==='manual'?L('手动配置','Manual'):source==='provider-declared'?L('接口声明','API-declared'):source==='official'?L('官方资料','Official source'):source==='measured'?L('实测下界','Measured lower bound'):L('未知','Unknown');
 const tokens=(n:number|undefined)=>n===undefined?L('未知','Unknown'):n.toLocaleString();
 return L('上下文','Context')+' '+tokens(cap?.contextWindow)+' · '+L('最大输出','Output ceiling')+' '+tokens(cap?.maxOutputTokens)+' · '+sourceLabel;
}

export function ModelCapabilityEditor({model,capability,declared,requestId,onEdit,disabled}:{model:string;capability?:ModelCapabilityRecord;declared?:ModelCapabilityRecord;requestId?:string;onEdit:(edit:ModelCapabilityEdit)=>void;disabled?:boolean}){
 const {L}=useI18n();
 const [context,setContext]=useState(capability?.contextWindow?.toString()??'');
 const [output,setOutput]=useState(capability?.maxOutputTokens?.toString()??'');
 const [error,setError]=useState('');
 const apply=()=>{
  const value=(s:string)=>s.trim()===''?undefined:/^\d+$/.test(s.trim())?Number(s):NaN;
  const edit={kind:'manual' as const,contextWindow:value(context),maxOutputTokens:value(output)};
  if(!checkedModelCapability({contextWindow:edit.contextWindow,maxOutputTokens:edit.maxOutputTokens,source:'manual',observedAt:Date.now()})){
   setError(L('至少填写一个有效的整数；输出上限必须小于已填写的上下文。','Enter at least one valid integer; output must be smaller than the entered context window.'));return;
  }
  setError('');onEdit(edit);
 };
 return <div className="np-capability-editor" data-testid="provider-capability-editor" aria-label={L('模型上下文设置','Model context settings')+' '+model}>
  <p className="np-muted">{modelCapabilitySummary(capability,L)}</p>
  <p className="np-muted">{L('数字为 token 上限，不是每次请求的预算。不填写就是未知，运行时保守默认。设置本身不调用模型；接口声明和人工配置不等于实际可用。','Limits are tokens, not per-request budget. Blank means unknown; a conservative runtime default applies. Saving does not call the model. Declarations and manual settings are not live verification.')}</p>
  <div className="np-capability-fields">
   <label>{L('上下文窗口（token）','Context window (tokens)')}<input data-testid="provider-context-window" type="number" min={MIN_MODEL_CONTEXT} max={MAX_MODEL_CONTEXT} step={1} placeholder={L('未知','Unknown')} value={context} disabled={disabled} onChange={e=>setContext(e.target.value)}/></label>
   <label>{L('最大输出（token）','Max output (tokens)')}<input data-testid="provider-max-output-tokens" type="number" min={1} max={MAX_MODEL_OUTPUT} step={1} placeholder={L('未知','Unknown')} value={output} disabled={disabled} onChange={e=>setOutput(e.target.value)}/></label>
  </div>
  <div className="np-capability-actions">
   {MODEL_CONTEXT_PRESETS.map(n=><button className="np-btn np-quiet" type="button" key={n} data-testid={'provider-context-preset-'+n} disabled={disabled} onClick={()=>setContext(String(n))}>{n===1000000?'1M':n/1000+'K'}</button>)}
   <button className="np-btn" type="button" data-testid="provider-capability-manual" disabled={disabled} onClick={apply}>{L('采用手动值','Apply manual values')}</button>
   <button className="np-btn np-quiet" type="button" data-testid="provider-capability-clear" disabled={disabled} onClick={()=>{setContext('');setOutput('');setError('');onEdit({kind:'clear'});}}>{L('恢复未知','Reset to unknown')}</button>
  </div>
  {declared&&requestId&&<div className="np-capability-declared">
   <span>{modelCapabilitySummary(declared,L)}</span>
   <button type="button" className="np-btn" data-testid="provider-capability-adopt" disabled={disabled} onClick={()=>{setContext(declared.contextWindow?.toString()??'');setOutput(declared.maxOutputTokens?.toString()??'');setError('');onEdit({kind:'catalog',requestId});}}>{L('采用本次接口声明','Apply this API declaration')}</button>
  </div>}
  <small className="np-muted">{L('官方资料与实际压测需独立证据；普通连接测试不测上下文极限。真实长上下文测试目前不会自动执行。采用值后请保存；现有会话需明确重新绑定模型配置。','Official documentation and actual load tests need separate evidence. Connection tests do not measure context limits. No automatic long-context test. Save changes, then explicitly rebind any existing conversation.')}</small>
  {error&&<p role="alert" className="np-muted">{error}</p>}
 </div>
}
