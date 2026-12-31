import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, KeyRound, Plus, RefreshCw, Server, Trash2, X } from 'lucide-react';
import { providerDisplayName, providerModelOptionId, type ProviderDirectory, type ProviderDraft, type ProviderProfile } from '../../shared/providerProfiles';
import { useI18n } from '../i18n';
import './native-providers.css';
import { ModelBrandIcon } from './AgentBrandIcon';

type Props = {
  onUseModel?: (provider: 'cloud', model: string, effort: string) => void;
  onOpenPluginCenter?: () => void;
};
function asDraft(p: ProviderProfile): ProviderDraft {
  return { id: p.id, name:p.name, baseUrl:p.baseUrl, protocol:p.protocol, models:[...p.models], authKind:p.authKind, source:p.source, enabled:p.enabled };
}
const blankDraft = (): ProviderDraft => ({ name:'', baseUrl:'', protocol:'openai-chat', models:[], authKind:'api-key', source:'manual', enabled:true });
type Status = 'missing' | 'untested' | 'verified' | 'failed';
function status(p:ProviderProfile):Status {
  if(p.credentialStatus==='missing')return 'missing';
  if(p.models.some(m=>p.modelVerification?.[m]==='failed'))return 'failed';
  if(p.models.length && p.models.every(m=>p.modelVerification?.[m]==='verified'))return 'verified';
  return 'untested';
}
function Badge({state,label}:{state:Status;label:string}) {
  return <span className={'np-status np-status-'+state}><i/>{label}</span>;
}
function ProfileIcon({profile}:{profile:ProviderProfile}) {
  return <span className="np-icon" aria-hidden="true">{profile.name.trim().substring(0,2).toUpperCase()||<Server size={15}/>}</span>;
}
export function NativeProvidersPanel({onUseModel,onOpenPluginCenter}:Props) {
  const {L}=useI18n();
  const [directory,setDirectory]=useState<ProviderDirectory|null>(null);
  const [draft,setDraft]=useState<ProviderDraft|null>(null);
  const [keyEdit,setKeyEdit]=useState(false);
  const [keyClear,setKeyClear]=useState(false);
  const [newModel,setNewModel]=useState('');
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState<{kind:'ok'|'error';text:string}|null>(null);
  const [confirmation,setConfirmation]=useState<{kind:'delete'|'test'|'disable'|'discard';model?:string;providerId?:string;nextDraft?:ProviderDraft|null}|null>(null);
  const active=directory?.profiles.find(p=>p.id===draft?.id);
  const dirty=Boolean(draft && (!active || JSON.stringify(asDraft(active))!==JSON.stringify(draft) || keyClear));
  const load=async()=>{const next=await window.vectrail.listProviders();setDirectory(next);return next;};
  useEffect(()=>{void load().catch(()=>setNotice({kind:'error',text:L('无法读取供应商，请重试。','Could not load providers. Retry.')}));},[]);
  const action=async(task:()=>Promise<void>)=>{
    setBusy(true);setNotice(null);
    try{await task();}catch(e){setNotice({kind:'error',text:e instanceof Error ? e.message:String(e)});}finally{setBusy(false);}
  };
  const reset=(value:ProviderDraft|null)=>{
    setDraft(value);setKeyEdit(Boolean(value&&!value.id));setKeyClear(false);setNewModel('');setNotice(null);setConfirmation(null);
  };
  const start=(value:ProviderDraft|null)=>{if(dirty){setConfirmation({kind:'discard',nextDraft:value});return;}reset(value);};
  const choose=async(p:ProviderProfile,m:string)=>{
    setDirectory(await window.vectrail.selectProvider(p.id,m));
    onUseModel?.('cloud',providerModelOptionId(p.id,m),'');
    setNotice({kind:'ok',text:L('已设为新会话的默认模型。已有会话保持原账户。','Selected as default for new sessions. Existing sessions stay bound.')});
  };
  const toggle=async(p:ProviderProfile)=>{
    if(draft?.id===p.id && dirty){setNotice({kind:'error',text:L('请先保存或取消当前修改。','Save or cancel changes first.')});return;}
    const updated=await window.vectrail.saveProvider({...asDraft(p),enabled:!p.enabled});
    await load();
    if(draft?.id===p.id)setDraft(asDraft(updated));
    setNotice({kind:'ok',text:updated.enabled?L('已启用','Enabled'):L('已停用，不会自动切换账户','Disabled; no account fallback')});
  };
  const statusLabel=(s:Status)=>s==='missing'?L('未配置','Not configured'):s==='untested'?L('待验证','Not verified'):s==='verified'?L('已验证','Verified'):L('测试失败','Test failed');
  const modelState=(p:ProviderProfile|undefined,model:string):Status=>!p||p.credentialStatus==='missing'?'missing':p.modelVerification?.[model]??'untested';
  const addModel=()=>{
    const next=newModel.trim();
    if(!draft||!next)return;
    if(draft.models.includes(next)){setNotice({kind:'error',text:L('这个模型 ID 已存在。','This model ID already exists.')});return;}
    setDraft({...draft,models:[...draft.models,next]});setNewModel('');setNotice(null);
  };
  const save=async()=>{
    if(!draft)return;
    if(!draft.models.length)throw Error(L('至少添加一个模型 ID。','Add at least one model ID.'));
    if(keyEdit&&!keyClear&&!draft.apiKey?.trim() && (!active||active.credentialStatus==='missing'))throw Error(L('请输入 API 密钥。','Enter an API key.'));
    if(keyEdit&&!keyClear&&!draft.apiKey?.trim() && active)throw Error(L('输入新密钥或取消密钥修改。','Enter a new key or cancel key editing.'));
    const saved=await window.vectrail.saveProvider({...draft,apiKey:keyClear?'':keyEdit?draft.apiKey:undefined});
    await load();setDraft(asDraft(saved));setKeyEdit(false);setKeyClear(false);setNotice({kind:'ok',text:L('已保存','Saved')});
  };
  return <section className="np" data-testid="native-providers-panel">
    <header className="np-heading">
      <div><h2>{L('API 提供商','API providers')} <span className="np-count">{directory?.profiles.length??'–'}</span></h2>
      <p>{L('直接为内置 Agent 配置模型。','Configure model accounts for the built-in Agent.')}</p></div>
      <div className="np-heading-actions"><button className="np-btn np-icon-btn" title={L('刷新供应商','Refresh providers')} aria-label={L('刷新供应商','Refresh providers')} onClick={()=>void action(async()=>{await load();})} disabled={busy}><RefreshCw size={15}/></button>
      <button className="np-btn np-primary" type="button" data-testid="provider-add" disabled={busy||!directory} onClick={()=>start(blankDraft())}><Plus size={16}/>{L('添加','Add')}</button></div>
    </header>
    {notice&&<div role="status" data-testid="provider-notice" className={'np-notice np-notice-'+notice.kind}>{notice.text}<button className="np-icon-btn" aria-label={L('关闭提示','Dismiss')} onClick={()=>setNotice(null)}><X size={14}/></button></div>}
    <div className={'np-layout'+(draft?' np-detail-open':'')}>
      <div className="np-list" data-testid="provider-list">
        <div className="np-list-head"><span>{L('供应商','Provider')}</span><span>{L('启用','Enabled')}</span></div>
        {!directory?<p className="np-muted np-empty">{L('读取配置中…','Loading profiles…')}</p>:directory.profiles.length===0?<p className="np-muted np-empty">{L('暂无供应商，点击添加配置。','No providers. Add your first profile.')}</p>:directory.profiles.map(p=>{
          const selected=directory.selected?.providerId===p.id;
          const current=draft?.id===p.id;
          const verified=p.models.filter(m=>p.modelVerification?.[m]==='verified').length;
          return <div key={p.id} className={'np-provider-row'+(current?' np-row-current':'')} data-testid={'provider-row-'+p.id}>
            <button className="np-row-main" type="button" data-testid={'provider-open-'+p.id} onClick={()=>start(asDraft(p))} disabled={busy} aria-pressed={current}>
              <ProfileIcon profile={p}/><span className="np-row-text"><strong title={providerDisplayName(p)}>{providerDisplayName(p)}</strong><small>{p.models.length} {L('个模型','models')}{selected?' · '+L('默认','Default'):''}</small><Badge state={status(p)} label={statusLabel(status(p))+(verified>0&&verified<p.models.length?' '+verified+'/'+p.models.length:'')}/></span><ChevronRight size={15} className="np-row-arrow"/>
            </button>
            <button className={'np-switch'+(p.enabled?' np-switch-on':'')} role="switch" aria-label={L('启用','Enable')+' '+p.name} aria-checked={p.enabled} data-testid={'provider-toggle-'+p.id} disabled={busy} onClick={()=>{if(p.enabled){setConfirmation({kind:'disable',providerId:p.id});return;}void action(()=>toggle(p));}}><span/></button>
          </div>;
        })}
        {!draft && <div className="np-list-foot"><Server size={15}/><span>{L('仅显示已添加的 API 配置，不自动扫描本机或查询远端。','Only saved API profiles are shown. No automatic local scan or remote discovery.')}</span></div>}
      </div>
      {draft && <form data-testid="provider-detail" className="np-detail" onSubmit={e=>{e.preventDefault();void action(save);}}>
        <div className="np-detail-header"><button type="button" className="np-btn np-icon-btn" title={L('返回列表','Back to list')} aria-label={L('返回列表','Back to list')} data-testid="provider-back" onClick={()=>start(null)}><ArrowLeft size={16}/></button><h3>{draft.id?(active?providerDisplayName(active):draft.name):L('新增供应商','New provider')}</h3><span className="np-detail-tag">{draft.id&&dirty?L('未保存','Unsaved'):''}</span></div>
        <div className="np-fields">
          <label>{L('名称','Name')}<input data-testid="provider-name" required maxLength={100} autoComplete="off" value={draft.name} placeholder={L('例如：工作 API','e.g. Work API')} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
          <label>{L('接口协议','Protocol')}<div className="np-protocol">OpenAI-compatible · Chat Completions</div></label>
          <label className="np-url-field">{L('接口地址','Base URL')}<input data-testid="provider-url" required autoComplete="off" value={draft.baseUrl} placeholder="https://api.example.com/v1" onChange={e=>setDraft({...draft,baseUrl:e.target.value})}/></label>
          <div className="np-key">
            <div className="np-key-head"><KeyRound size={14}/><strong>{L('API 密钥','API key')}</strong><span className="np-muted">{keyClear?L('保存时清除','Clear on save'):active?.credentialStatus==='configured'?L('已配置','Configured'):active?.credentialStatus==='session-only'?L('本次运行有效','Session only'):L('未配置','Not configured')}</span>
              {draft.id&&!keyEdit&&!keyClear&&<button type="button" className="np-btn np-quiet" data-testid="provider-key-edit" onClick={()=>setKeyEdit(true)}>{L('修改','Change')}</button>}{draft.id&&!keyEdit&&active?.credentialStatus!=='missing'&&<button type="button" className="np-btn np-quiet" onClick={()=>setKeyClear(!keyClear)}>{keyClear?L('保留原密钥','Keep existing key'):L('清除密钥','Clear key')}</button>}
            </div>
            {keyEdit&&<div className="np-inline"><input data-testid="provider-key" aria-label="API key" type="password" autoComplete="off" value={draft.apiKey??''} placeholder={L('输入授权密钥','Enter authorized key')} onChange={e=>setDraft({...draft,apiKey:e.target.value})}/>{draft.id&&<button type="button" className="np-btn np-quiet" onClick={()=>{setKeyEdit(false);const {apiKey,...rest}=draft;void apiKey;setDraft(rest);}}>{L('取消修改','Cancel')}</button>}</div>}
            
            {directory&&!directory.secureStorageAvailable&&<p className="np-muted">{L('系统安全存储不可用，新密钥仅本次运行有效。','Secure storage unavailable; new keys are session-only.')}</p>}
          </div>
        </div>
        <div className="np-models">
          <div className="np-models-title"><strong>{L('模型列表','Models')} <span className="np-count">{draft.models.length}</span></strong>{dirty&&active&&<small>{L('保存后可测试和使用','Save changes to test or use')}</small>}</div>
          <div className="np-inline"><input value={newModel} data-testid="provider-model-input" placeholder={L('输入模型 ID','Enter model ID')} autoComplete="off" onChange={e=>setNewModel(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addModel();}}}/><button type="button" className="np-btn" data-testid="provider-model-add" onClick={addModel} disabled={!newModel.trim()||busy}><Plus size={14}/>{L('添加','Add')}</button></div>
          {!draft.models.length&&<p className="np-muted np-empty">{L('请添加模型的准确 ID。','Enter exact model IDs from your provider.')}</p>}
          {draft.models.map(m=>{
            const selected=directory?.selected?.providerId===active?.id&&directory?.selected?.model===m;
            const allowed=Boolean(active?.enabled&&active.credentialStatus!=='missing'&&!dirty);
            return <div className="np-model-row" key={m}>
              <ModelBrandIcon modelId={m} size={18}/><div className="np-model-text"><strong title={m}>{m}</strong><Badge state={modelState(active,m)} label={statusLabel(modelState(active,m))}/></div>
              <button type="button" disabled={busy||!allowed} className={'np-btn np-quiet'+(selected?' np-use-selected':'')} data-testid={'provider-use-'+m} onClick={()=>active&&void action(()=>choose(active,m))}>{selected?L('已选','Selected'):L('使用','Use')}</button>
              <button type="button" disabled={busy||!allowed} className="np-btn np-quiet" data-testid={'provider-test-'+m} onClick={()=>setConfirmation({kind:'test',model:m,providerId:active?.id})}>{L('测试','Test')}</button>
              <button type="button" disabled={busy} className="np-btn np-icon-btn" aria-label={L('移除模型','Remove model')+' '+m} onClick={()=>setDraft({...draft,models:draft.models.filter(x=>x!==m)})}><X size={14}/></button>
            </div>;
          })}
        </div>
        <div className="np-detail-actions"><button type="button" className="np-btn np-danger" data-testid="provider-delete" disabled={busy||!active} onClick={()=>setConfirmation({kind:'delete',providerId:active?.id})}><Trash2 size={14}/>{L('删除','Delete')}</button><span/><button type="button" className="np-btn" data-testid="provider-cancel" disabled={busy} onClick={()=>start(null)}>{L('取消','Cancel')}</button><button type="submit" data-testid="provider-save" className="np-btn np-primary" disabled={busy||!dirty}>{busy?L('处理中…','Working…'):L('保存','Save')}</button></div>
      </form>}
    </div>
    {confirmation&&<div className="np-confirm" role="alertdialog" aria-modal="false" aria-label={L('确认操作','Confirm action')}>
      <div><strong>{confirmation.kind==='discard'?L('放弃未保存的修改？','Discard unsaved changes?'):confirmation.kind==='test'?L('测试模型连接','Test model connection'):confirmation.kind==='disable'?L('停用供应商','Disable provider'):L('删除供应商','Delete provider')}</strong><p>{confirmation.kind==='discard'?L('本次未保存的配置不会生效。','Unsaved changes will not be applied.'):confirmation.kind==='test'?L('实际调用此模型验证工具能力，可能消耗额度。','This invokes the model to verify tool calls and may consume credits.'):L('绑定此账户的会话将停止运行，不会自动改用其他账户。','Sessions bound to this account will stop, without automatic account switching.')}</p></div>
      <div className="np-confirm-actions"><button type="button" className="np-btn" onClick={()=>setConfirmation(null)}>{L('取消','Cancel')}</button><button type="button" data-testid="provider-confirm" className="np-btn np-primary" onClick={()=>{const c=confirmation,p=directory?.profiles.find(x=>x.id===c.providerId);setConfirmation(null);if(c.kind==='discard'){reset(c.nextDraft??null);return;}if(!p)return;void action(async()=>{if(c.kind==='delete'){setDirectory(await window.vectrail.deleteProvider(p.id));if(draft?.id===p.id)setDraft(null);setNotice({kind:'ok',text:L('已删除','Deleted')});}else if(c.kind==='disable'){await toggle(p);}else if(c.model){const result=await window.vectrail.testProvider(p.id,c.model);await load();setNotice({kind:result.ok?'ok':'error',text:result.ok?L('真实工具调用验证通过','Tool-call verification passed'):result.message});}});}}>{L('确认','Confirm')}</button></div>
    </div>}
    {onOpenPluginCenter&&<button type="button" className="np-plugin-link" onClick={onOpenPluginCenter}>{L('需要外部 Agent？打开插件中心','Need an external Agent? Open Plugin Center')} <ChevronRight size={14}/></button>}
  </section>;
}
