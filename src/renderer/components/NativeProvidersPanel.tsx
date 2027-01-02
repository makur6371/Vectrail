import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, KeyRound, Plus, RefreshCw, Server, Trash2, X, ListPlus, Search } from 'lucide-react';
import { providerDisplayName, providerModelOptionId, type ProviderDirectory, type ProviderDraft, type ProviderProfile, type ProviderProtocol, type ProviderAuthKind, type ProviderModelCatalogResult } from '../../shared/providerProfiles';
import { useI18n } from '../i18n';
import './native-providers.css';
import { AgentBrandIcon, ModelBrandIcon } from './AgentBrandIcon';
import { ModelCapabilityEditor,modelCapabilitySummary } from './ModelCapabilityEditor';
import {catalogEditsForUnknownModels,type ModelCapabilityRecord,type ModelCapabilityEdit} from '../../shared/modelCapabilities';

type Props = {
  onUseModel?: (provider: 'cloud', model: string, effort: string) => void;
  onOpenPluginCenter?: () => void;
};
function asDraft(p: ProviderProfile): ProviderDraft {
  return { id: p.id, name:p.name, baseUrl:p.baseUrl, protocol:p.protocol, models:[...p.models], authKind:p.authKind, source:p.source, enabled:p.enabled };
}
const blankDraft = (): ProviderDraft => ({ name:'', baseUrl:'', protocol:'openai-chat', models:[], authKind:'api-key', source:'manual', enabled:true });
type Status = 'missing' | 'untested' | 'verified' | 'failed' | 'locked';
function status(p:ProviderProfile):Status {
  if(p.credentialStatus==='missing')return 'missing';
  if(p.credentialStatus==='locked')return 'locked';
  if(p.models.some(m=>p.modelVerification?.[m]==='failed'))return 'failed';
  if(p.models.length && p.models.every(m=>p.modelVerification?.[m]==='verified'))return 'verified';
  return 'untested';
}
function Badge({state,label}:{state:Status;label:string}) {
  return <span className={'np-status np-status-'+state}><i/>{label}</span>;
}
function ProfileIcon({profile}:{profile:ProviderProfile}) {
  return <span className="np-icon" aria-hidden="true">{['codex','claude','pi','opencode','antigravity','workbuddy'].includes(profile.source)?<AgentBrandIcon id={profile.source} size={22}/>:<Server size={19}/>}</span>;
}
const PROTOCOLS: {id:ProviderProtocol;label:string;placeholder:string;enabled:boolean}[] = [
  {id:'openai-chat',label:'OpenAI Chat Completions',placeholder:'https://api.example.com/v1',enabled:true},
  {id:'openai-responses',label:'OpenAI Responses',placeholder:'https://api.openai.com/v1',enabled:true},
  {id:'anthropic-messages',label:'Anthropic Messages',placeholder:'https://api.anthropic.com/v1',enabled:true},
  {id:'gemini-native',label:'Gemini native',placeholder:'https://generativelanguage.googleapis.com/v1beta',enabled:true},
];
function loopbackUrl(value:string):boolean {
  try { const url=new URL(value); const host=/^https?:\/\/(\[[^\]]+\]|[^:/?#]+)(?::[0-9]+)?(?:[/?#]|$)/i.exec(value.trim())?.[1]?.toLowerCase(); return ['http:','https:'].includes(url.protocol)&&['localhost','127.0.0.1','[::1]'].includes(host??'')&&host===url.hostname&&!url.username&&!url.password&&!url.search&&!url.hash; } catch {return false;}
}
function sameConnection(d:ProviderDraft,p?:ProviderProfile) {return !!p&&p.baseUrl.replace(/\/+$/,'')===d.baseUrl.trim().replace(/\/+$/,'')&&p.protocol===d.protocol&&p.authKind===d.authKind;}
export function NativeProvidersPanel({onUseModel,onOpenPluginCenter}:Props) {
  const {L}=useI18n();
  const [directory,setDirectory]=useState<ProviderDirectory|null>(null);
  const [draft,setDraft]=useState<ProviderDraft|null>(null);
  const [keyEdit,setKeyEdit]=useState(false);
  const [keyClear,setKeyClear]=useState(false);
  const [newModel,setNewModel]=useState('');
  const [capabilityModel,setCapabilityModel]=useState<string|null>(null);
  const [capabilityInvalid,setCapabilityInvalid]=useState(false);
  const [catalog,setCatalog]=useState<ProviderModelCatalogResult|null>(null);
  const [catalogLoading,setCatalogLoading]=useState(false);
  const [catalogQuery,setCatalogQuery]=useState('');
  const [catalogChecked,setCatalogChecked]=useState<string[]>([]);
  const [testSelected,setTestSelected]=useState<string[]>([]);
  const [testProgress,setTestProgress]=useState<{current:number;total:number}|null>(null);
  const stopTests=useRef(false);
  const catalogRequest=useRef<string|null>(null);
  const catalogPanel=useRef<HTMLDivElement|null>(null);
  const declarationPreviews=useRef(new Map<string,ProviderModelCatalogResult>());
  useEffect(()=>{if(catalog&&!catalogLoading)catalogPanel.current?.scrollIntoView({block:'center',behavior:'auto'});},[catalog,catalogLoading]);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState<{kind:'ok'|'error';text:string}|null>(null);
  const [confirmation,setConfirmation]=useState<{kind:'delete'|'test'|'disable'|'discard';model?:string;models?:string[];providerId?:string;nextDraft?:ProviderDraft|null}|null>(null);
  const active=directory?.profiles.find(p=>p.id===draft?.id);
  const protocol=PROTOCOLS.find(p=>p.id===draft?.protocol)??PROTOCOLS[0];
  const connectionChanged=Boolean(draft&&active&&!sameConnection(draft,active));
  const canReuse=!!active&&active.credentialStatus!=='missing'&&!connectionChanged&&!keyClear;
  const noKey=draft?.authKind==='none-loopback';
  const authorized=!!draft&&(noKey?loopbackUrl(draft.baseUrl):!keyClear&&(!!draft.apiKey?.trim()||canReuse&&!keyEdit));
  const catalogRows=(catalog?.models??[]).filter(m=>!draft?.models.includes(m.id));
  const query=catalogQuery.trim().toLowerCase();
  const draftCapability=(model:string):ModelCapabilityRecord|undefined=>{
    const edit=draft?.modelCapabilityEdits&&Object.hasOwn(draft.modelCapabilityEdits,model)?draft.modelCapabilityEdits[model]:undefined;
    if(edit?.kind==='clear')return undefined;
    if(edit?.kind==='manual')return {contextWindow:edit.contextWindow,maxOutputTokens:edit.maxOutputTokens,source:'manual',observedAt:1};
    if(edit?.kind==='catalog')return declarationPreviews.current.get(edit.requestId)?.models.find(m=>m.id===model)?.capability;
    return !connectionChanged&&!keyEdit&&!keyClear&&active?.modelCapabilities&&Object.hasOwn(active.modelCapabilities,model)?active.modelCapabilities[model]:undefined;
  };
  const editCapability=(model:string,edit:ModelCapabilityEdit)=>{
    if(!draft)return;
    setDraft(prev=>prev?{...prev,modelCapabilityEdits:{...prev.modelCapabilityEdits,[model]:edit}}:prev);
  };
  const visibleCatalog=catalogRows.filter(m=>!query||m.id.toLowerCase().includes(query)||m.displayName?.toLowerCase().includes(query));
  const dirty=Boolean(draft && (capabilityInvalid||!active || JSON.stringify(asDraft(active))!==JSON.stringify(draft) || keyClear));
  const load=async()=>{const next=await window.vectrail.listProviders();setDirectory(next);return next;};
  useEffect(()=>{void load().catch(()=>setNotice({kind:'error',text:L('无法读取供应商，请重试。','Could not load providers. Retry.')}));},[]);
  const action=async(task:()=>Promise<void>)=>{
    setBusy(true);setNotice(null);
    try{await task();}catch(e){setNotice({kind:'error',text:e instanceof Error ? e.message:String(e)});}finally{setBusy(false);}
  };
  const cancelCatalog=()=>{const id=catalogRequest.current;catalogRequest.current=null;if(id)void window.vectrail.cancelProviderModels(id).catch(()=>undefined);setCatalogLoading(false);};
  const clearCatalog=()=>{cancelCatalog();setCatalog(null);setCatalogChecked([]);setCatalogQuery('');};
  useEffect(()=>()=>{stopTests.current=true;const id=catalogRequest.current;if(id)void window.vectrail.cancelProviderModels(id).catch(()=>undefined);},[]);
  const updateConnection=(change:Partial<ProviderDraft>)=>{
    if(!draft)return;
    clearCatalog();setTestSelected([]);
    const next={...draft,...change};
    if(change.protocol!==undefined||change.authKind!==undefined||change.baseUrl!==undefined){delete next.modelCapabilityEdits;setCapabilityModel(null);setCapabilityInvalid(false);declarationPreviews.current.clear();}
    if((change.protocol&&change.protocol!==draft.protocol)||(change.authKind&&change.authKind!==draft.authKind)){delete next.apiKey;setKeyClear(false);setKeyEdit(next.authKind!=='none-loopback');}
    else if(change.baseUrl!==undefined&&change.baseUrl!==draft.baseUrl){delete next.apiKey;if(active&&!sameConnection(next,active)){setKeyEdit(next.authKind!=='none-loopback');setKeyClear(false);}}
    setDraft(next);
  };
  const reset=(value:ProviderDraft|null)=>{
    clearCatalog();declarationPreviews.current.clear();setTestSelected([]);setCapabilityModel(null);setCapabilityInvalid(false);setDraft(value);setKeyEdit(Boolean(value&&!value.id));setKeyClear(false);setNewModel('');setNotice(null);setConfirmation(null);
  };
  const start=(value:ProviderDraft|null)=>{if(dirty){setConfirmation({kind:'discard',nextDraft:value});return;}reset(value);};
  const presetMakur=()=>{const value={...blankDraft(),name:'MAKURAPI',baseUrl:'https://api.makur.top/v1',source:'makurapi',enabled:false};if(draft&&!draft.id&&!draft.name&&!draft.baseUrl&&!draft.apiKey&&!draft.models.length)reset(value);else start(value);};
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
  const statusLabel=(s:Status)=>s==='locked'?L('待系统授权','Unlock required'):s==='missing'?L('未配置','Not configured'):s==='untested'?L('待验证','Not verified'):s==='verified'?L('已验证','Verified'):L('测试失败','Test failed');
  const modelState=(p:ProviderProfile|undefined,model:string):Status=>!p||p.credentialStatus==='missing'?'missing':p.credentialStatus==='locked'?'locked':p.modelVerification?.[model]??'untested';
  const visibleAll=visibleCatalog.length>0&&visibleCatalog.every(m=>catalogChecked.includes(m.id));
  const toggleVisible=()=>setCatalogChecked(prev=>visibleAll?prev.filter(id=>!visibleCatalog.some(m=>m.id===id)):[...new Set([...prev,...visibleCatalog.map(m=>m.id)])]);
  const addCatalogModels=(adopt=true)=>{
    if(!draft)return;
    const available=new Set(catalogRows.map(m=>m.id));const models=[...new Set([...draft.models,...catalogChecked.filter(id=>available.has(id))])];
    if(models.length>200){setNotice({kind:'error',text:L('最多保存 200 个模型，请减少选择。','Choose no more than 200 models.')});return;}
    const edits=adopt&&catalog?catalogEditsForUnknownModels(models.filter(model=>!draft.models.includes(model)),catalog.models,catalog.requestId,draftCapability,draft.modelCapabilityEdits):{};setDraft({...draft,models,...(Object.keys(edits).length?{modelCapabilityEdits:{...draft.modelCapabilityEdits,...edits}}:{})});setCatalogChecked([]);setCatalogQuery('');setNotice({kind:'ok',text:L('已添加 '+(models.length-draft.models.length)+' 个模型，采用 '+Object.keys(edits).length+' 项接口声明，请保存配置。','Added '+(models.length-draft.models.length)+' models; adopted '+Object.keys(edits).length+' declared limits. Save the configuration.')});
  };
  const adoptableCatalogEdits=draft&&catalog?catalogEditsForUnknownModels(draft.models,catalog.models,catalog.requestId,draftCapability,draft.modelCapabilityEdits):{};
  const adoptCatalogLimits=()=>{if(!draft||!Object.keys(adoptableCatalogEdits).length)return;setDraft({...draft,modelCapabilityEdits:{...draft.modelCapabilityEdits,...adoptableCatalogEdits}});setNotice({kind:'ok',text:L('已采用 '+Object.keys(adoptableCatalogEdits).length+' 个模型的接口声明，已有配置未覆盖；请保存。','Adopted '+Object.keys(adoptableCatalogEdits).length+' declared limits; existing values unchanged. Save to apply.')});};
  const fetchCatalog=async()=>{
    if(!draft||!authorized||!protocol.enabled||catalogLoading)return;
    clearCatalog();setNotice(null);
    const requestId=crypto.randomUUID();catalogRequest.current=requestId;setCatalogLoading(true);
    try {
      const result=await window.vectrail.listProviderModels({...draft,apiKey:noKey?'':keyClear?'':keyEdit?draft.apiKey:undefined},requestId);
      if(catalogRequest.current!==requestId||result.requestId!==requestId)return;
      if(result.cancelled){setNotice({kind:'ok',text:L('已取消获取模型。','Model discovery cancelled.')});return;}
      if(result.error){setNotice({kind:'error',text:result.error});return;}
      while(declarationPreviews.current.size>=12)declarationPreviews.current.delete(declarationPreviews.current.keys().next().value!);declarationPreviews.current.set(result.requestId,result);setCatalog(result);setCatalogChecked([]);setCatalogQuery('');
    }catch(e){if(catalogRequest.current===requestId)setNotice({kind:'error',text:e instanceof Error?e.message:String(e)});}
    finally{if(catalogRequest.current===requestId){catalogRequest.current=null;setCatalogLoading(false);}}
  };
  const addModel=()=>{
    const next=newModel.trim();
    if(!draft||!next)return;
    if(draft.models.length>=200){setNotice({kind:'error',text:L('最多保存 200 个模型。','Maximum 200 models.')});return;}
    if(draft.models.includes(next)){setNotice({kind:'error',text:L('这个模型 ID 已存在。','This model ID already exists.')});return;}
    setDraft({...draft,models:[...draft.models,next]});setNewModel('');setNotice(null);
  };
  const save=async()=>{
    if(!draft)return;
    if(capabilityInvalid)throw Error(L('请先修正模型上下文设置。','Fix invalid model context limits first.'));
    if(!draft.models.length)throw Error(L('至少添加一个模型 ID。','Add at least one model ID.'));
    if(noKey&&!loopbackUrl(draft.baseUrl))throw Error(L('免密仅支持本机回环地址。','No-key mode is restricted to loopback URLs.'));
    if(!noKey&&keyEdit&&!keyClear&&!draft.apiKey?.trim() && (!active||active.credentialStatus==='missing'||connectionChanged))throw Error(L('请输入 API 密钥。','Enter an API key.'));
    if(!noKey&&keyEdit&&!keyClear&&!draft.apiKey?.trim() && active)throw Error(L('输入新密钥或取消密钥修改。','Enter a new key or cancel key editing.'));
    const saved=await window.vectrail.saveProvider({...draft,apiKey:noKey?'':keyClear?'':keyEdit?draft.apiKey:undefined});
    const directoryAfterSave=await load();const persisted=directoryAfterSave.profiles.find(p=>p.id===saved.id);if(!persisted||persisted.revision!==saved.revision||JSON.stringify(persisted.modelCapabilities??{})!==JSON.stringify(saved.modelCapabilities??{}))throw Error(L('保存回读未确认，请刷新后检查。','Saved values could not be confirmed; refresh and check.'));setDraft(asDraft(persisted));setCapabilityModel(null);setCapabilityInvalid(false);setKeyEdit(false);setTestSelected([]);clearCatalog();declarationPreviews.current.clear();setKeyClear(false);setNotice({kind:'ok',text:draft.modelCapabilityEdits?L('模型上限已保存并回读确认。已有会话保留原绑定，请在同一项目新建会话以使用新配置。','Model limits saved and read back. Existing conversations retain their binding; start a new one in the same project to use new settings.'):L('已保存','Saved')});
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
        <div className="np-detail-header"><button type="button" className="np-btn np-icon-btn" title={L('返回列表','Back to list')} aria-label={L('返回列表','Back to list')} data-testid="provider-back" disabled={busy} onClick={()=>start(null)}><ArrowLeft size={16}/></button><h3>{draft.id?(active?providerDisplayName(active):draft.name):L('新增供应商','New provider')}</h3><span className="np-detail-tag">{draft.id&&dirty?L('未保存','Unsaved'):''}</span></div>
        <div className="np-fields">
          {!draft.id&&draft.source!=='makurapi'&&!draft.name&&!draft.baseUrl&&<div className="np-preset"><div className="np-preset-text"><strong>MAKURAPI · {L('官方推荐','Vectrail recommended')}</strong><small>{L('Vectrail 开发者自营模型服务，独立计费。','Model service operated by Vectrail developers; billed separately.')}</small></div><button type="button" data-testid="provider-preset-makurapi" className="np-btn" onClick={presetMakur}>{L('使用预设','Use preset')}</button></div>}
          {draft.source==='makurapi'&&<div className="np-preset"><span>{L('MAKURAPI · 开发者自营服务，独立计费；请手动启用和测试','MAKURAPI · Developer-operated, separately billed; enable and test manually')}</span><button type="button" data-testid="provider-makurapi-key-link" className="np-btn np-quiet" onClick={()=>void window.vectrail.openExternalUrl('https://api.makur.top/')}>{L('获取 API 密钥','Get API key')}</button></div>}
          <label>{L('名称','Name')}<input data-testid="provider-name" disabled={busy} required maxLength={100} autoComplete="off" value={draft.name} placeholder={L('例如：工作 API','e.g. Work API')} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
          <label>{L('接口协议','Protocol')}<select data-testid="provider-protocol" disabled={busy} value={draft.protocol} onChange={e=>updateConnection({protocol:e.target.value as ProviderProtocol,authKind:'api-key'})}>
            {PROTOCOLS.map(p=><option key={p.id} value={p.id} disabled={!p.enabled}>{p.label}{p.enabled?'':' · '+L('待实现','Not supported')}</option>)}
          </select></label>
          <label className="np-url-field">{L('接口地址','Base URL')}<input data-testid="provider-url" disabled={busy} required autoComplete="off" value={draft.baseUrl} placeholder={protocol.placeholder} onChange={e=>updateConnection({baseUrl:e.target.value})}/></label>
          <label className="np-auth-field">{L('认证方式','Authentication')}<select data-testid="provider-auth" disabled={busy} value={draft.authKind} onChange={e=>updateConnection({authKind:e.target.value as ProviderAuthKind})}>
            <option value="api-key">{L('API 密钥','API key')}</option>
            <option value="gateway-key">{L('网关密钥 / 接口密码','Gateway key')}</option>
            <option value="bearer-token" disabled={draft.protocol!=='openai-chat'&&draft.protocol!=='openai-responses'}>{L('Bearer 访问令牌','Bearer access token')}</option>
            <option value="none-loopback">{L('本机免密（仅回环地址）','No key (loopback only)')}</option>
          </select></label>
          <div className="np-key">
            <div className="np-key-head"><KeyRound size={14}/><strong>{noKey?L('本机免密','Local no-key'):draft.authKind==='bearer-token'?L('访问令牌','Access token'):draft.authKind==='gateway-key'?L('网关密钥 / 接口密码','Gateway key'):L('API 密钥','API key')}</strong><span className="np-muted">{noKey?(loopbackUrl(draft.baseUrl)?L('无需密钥','No key required'):L('仅允许本机回环地址','Loopback address only')):connectionChanged?L('需重新填写凭证','Re-enter credential'):keyClear?L('保存时清除','Clear on save'):active?.credentialStatus==='locked'?L('已保存 · 待系统授权','Saved · unlock required'):active?.credentialStatus==='configured'?L('已配置','Configured'):active?.credentialStatus==='session-only'?L('本次运行有效','Session only'):L('未配置','Not configured')}</span>
              {!noKey&&draft.id&&!keyEdit&&!keyClear&&<button type="button" className="np-btn np-quiet" data-testid="provider-key-edit" onClick={()=>{clearCatalog();declarationPreviews.current.clear();setCapabilityModel(null);setCapabilityInvalid(false);setKeyEdit(true);const next={...draft};delete next.modelCapabilityEdits;setDraft(next);}}>{L('修改','Change')}</button>}{!noKey&&draft.id&&!keyEdit&&active?.credentialStatus!=='missing'&&<button type="button" className="np-btn np-quiet" onClick={()=>{clearCatalog();declarationPreviews.current.clear();setCapabilityModel(null);setCapabilityInvalid(false);setKeyClear(!keyClear);const next={...draft};delete next.modelCapabilityEdits;setDraft(next);}}>{keyClear?L('保留原密钥','Keep existing key'):L('清除密钥','Clear key')}</button>}
            </div>
            {!noKey&&keyEdit&&<div className="np-inline"><input data-testid="provider-key" disabled={busy} aria-label="API key" type="password" autoComplete="off" value={draft.apiKey??''} placeholder={L('输入授权密钥','Enter authorized key')} onChange={e=>{clearCatalog();declarationPreviews.current.clear();setCapabilityModel(null);setCapabilityInvalid(false);const next={...draft,apiKey:e.target.value};delete next.modelCapabilityEdits;setDraft(next);}}/>{draft.id&&<button type="button" className="np-btn np-quiet" onClick={()=>{clearCatalog();declarationPreviews.current.clear();setCapabilityModel(null);setCapabilityInvalid(false);setKeyEdit(false);const {apiKey,modelCapabilityEdits,...rest}=draft;void apiKey;void modelCapabilityEdits;setDraft(rest);}}>{L('取消修改','Cancel')}</button>}</div>}
            
            {!noKey&&directory&&directory.secureStorageStatus==='unknown'&&<p className="np-muted">{L('尚未访问系统密钥库；发送、测试或主动解锁时才请求授权。','System credential store not accessed. It will be requested only when sending, testing or unlocking.')}</p>}
            {!noKey&&active?.credentialStatus==='locked'&&<button type="button" data-testid="provider-unlock" className="np-btn np-quiet" disabled={busy} onClick={()=>void action(async()=>{setDirectory(await window.vectrail.unlockProvider(active.id));})}>{L('解锁已保存密钥','Unlock saved credential')}</button>}
            {!noKey&&directory&&directory.secureStorageStatus==='unavailable'&&<p className="np-muted">{L('系统安全存储不可用；已保存密钥不会被覆盖。新密钥仅本次运行有效。','Secure storage unavailable; saved credentials retained. New keys are session-only.')}</p>}
          </div>
        </div>
        <div className="np-models">
          <div className="np-models-title"><strong>{L('模型列表','Models')} <span className="np-count">{draft.models.length}</span></strong>
            {catalogLoading?<button type="button" className="np-btn" data-testid="provider-catalog-cancel" onClick={cancelCatalog}>{L('取消获取','Cancel discovery')}</button>:
              <button type="button" className="np-btn" data-testid="provider-catalog-load" onClick={()=>void fetchCatalog()} disabled={busy||!authorized||!protocol.enabled||!draft.baseUrl.trim()}><RefreshCw size={13}/>{L('获取模型列表','Get models')}</button>}
          </div>
          {catalogLoading&&<p className="np-muted">{L('正在向所填接口获取模型列表…','Fetching model catalog from this endpoint…')}</p>}
          {catalog&&!catalogLoading&&<div ref={catalogPanel} className="np-catalog" data-testid="provider-catalog" aria-label={L('远程模型目录','Remote model catalog')}>
            <div className="np-catalog-head"><strong>{L('可添加模型','Available models')} · {catalogRows.length}</strong><button type="button" className="np-btn np-icon-btn" aria-label={L('关闭目录','Close catalog')} onClick={clearCatalog}><X size={14}/></button></div>
            {catalog.truncated&&<p className="np-muted">{L('目录结果较多，仅显示部分。','Catalog was truncated.')}</p>}
            <div className="np-catalog-search"><Search size={14}/><input data-testid="provider-catalog-search" disabled={busy} value={catalogQuery} placeholder={L('搜索模型','Search models')} onChange={e=>setCatalogQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/></div>
            <div className="np-catalog-list">
              {!visibleCatalog.length&&<p className="np-muted np-empty">{L('没有匹配的未添加模型。','No matching models to add.')}</p>}
              {visibleCatalog.map(m=><label className="np-catalog-row" key={m.id}><input type="checkbox" checked={catalogChecked.includes(m.id)} onChange={e=>setCatalogChecked(prev=>e.target.checked?[...prev,m.id]:prev.filter(id=>id!==m.id))}/><ModelBrandIcon modelId={m.id} size={17}/><span title={m.id}>{m.id}{m.capability&&<small className="np-context-summary">{modelCapabilitySummary(m.capability,L)}</small>}</span></label>)}
            </div>
            <div className="np-catalog-actions"><button type="button" className="np-btn np-quiet" disabled={!visibleCatalog.length} data-testid="provider-catalog-all" onClick={toggleVisible}>{visibleAll?L('取消可见选择','Clear visible'):L('全选当前结果','Select results')}</button><span>{L('已选','Selected')} {catalogChecked.length}</span><button type="button" data-testid="provider-catalog-add" className="np-btn np-primary" disabled={!catalogChecked.length} onClick={()=>addCatalogModels()}><ListPlus size={14}/>{L('批量添加（采用接口声明）','Add selected & declared limits')}</button></div><button type="button" data-testid="provider-catalog-adopt-unknown" className="np-btn" disabled={!Object.keys(adoptableCatalogEdits).length} onClick={adoptCatalogLimits}>{L('一键采用已添加模型的接口声明','Adopt declared limits for added models')} · {Object.keys(adoptableCatalogEdits).length}</button>
          </div>}
          {dirty&&active&&<p className="np-muted">{L('保存后可测试和使用','Save changes to test or use')}</p>}
          <div className="np-inline"><input value={newModel} data-testid="provider-model-input" disabled={busy} placeholder={L('输入模型 ID','Enter model ID')} autoComplete="off" onChange={e=>setNewModel(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addModel();}}}/><button type="button" className="np-btn" data-testid="provider-model-add" onClick={addModel} disabled={!newModel.trim()||busy}><Plus size={14}/>{L('添加','Add')}</button></div>
          {!draft.models.length&&<p className="np-muted np-empty">{L('请添加模型的准确 ID。','Enter exact model IDs from your provider.')}</p>}
          {active?.enabled&&active.credentialStatus!=='missing'&&!dirty&&draft.models.length>1&&<div className="np-test-toolbar">
            {testProgress&&<><span className="np-muted">{L('测试','Testing')} {testProgress.current}/{testProgress.total}</span><button type="button" className="np-btn" data-testid="provider-test-stop" onClick={()=>{stopTests.current=true;}}>{L('停止后续测试','Stop remaining')}</button></>}
            <button type="button" className="np-btn np-quiet" disabled={busy} onClick={()=>setTestSelected(testSelected.length===draft.models.length?[]:[...draft.models])}>{testSelected.length===draft.models.length?L('取消全选','Clear all'):L('全选','Select all')}</button>
            <button type="button" data-testid="provider-test-selected" className="np-btn" disabled={busy||!testSelected.length} onClick={()=>setConfirmation({kind:'test',models:[...testSelected],providerId:active.id})}>{L('测试所选','Test selected')} {testSelected.length||''}</button>
          </div>}
          {draft.models.map(m=>{
            const selected=directory?.selected?.providerId===active?.id&&directory?.selected?.model===m;
            const allowed=Boolean(active?.enabled&&active.credentialStatus!=='missing'&&!dirty);
            return <div key={m}><div className="np-model-row">
              {allowed&&draft.models.length>1&&<input className="np-model-checkbox" type="checkbox" aria-label={L('选择用于测试','Select to test')+' '+m} checked={testSelected.includes(m)} disabled={busy} onChange={e=>setTestSelected(prev=>e.target.checked?[...prev,m]:prev.filter(x=>x!==m))}/>}<ModelBrandIcon modelId={m} size={18}/><div className="np-model-text"><strong title={m}>{m}</strong><Badge state={modelState(active,m)} label={statusLabel(modelState(active,m))}/><small className="np-context-summary" title={modelCapabilitySummary(draftCapability(m),L)}>{modelCapabilitySummary(draftCapability(m),L)}</small></div>
              <button type="button" disabled={busy||!allowed} className={'np-btn np-quiet'+(selected?' np-use-selected':'')} data-testid={'provider-use-'+m} onClick={()=>active&&void action(()=>choose(active,m))}>{selected?L('已选','Selected'):L('使用','Use')}</button>
              <button type="button" disabled={busy||capabilityInvalid} className="np-btn np-quiet" data-testid={'provider-context-'+m} aria-expanded={capabilityModel===m} onClick={()=>setCapabilityModel(p=>p===m?null:m)}>{L('上下文','Limits')}</button>
              <button type="button" disabled={busy||!allowed} className="np-btn np-quiet" data-testid={'provider-test-'+m} onClick={()=>setConfirmation({kind:'test',model:m,providerId:active?.id})}>{L('测试','Test')}</button>
              <button type="button" disabled={busy} className="np-btn np-icon-btn" aria-label={L('移除模型','Remove model')+' '+m} onClick={()=>{setTestSelected(prev=>prev.filter(x=>x!==m));const next={...draft,models:draft.models.filter(x=>x!==m)};if(next.modelCapabilityEdits){const edits={...next.modelCapabilityEdits};delete edits[m];next.modelCapabilityEdits=Object.keys(edits).length?edits:undefined;}if(capabilityModel===m){setCapabilityModel(null);setCapabilityInvalid(false);}setDraft(next);}}><X size={14}/></button>
            </div>{capabilityModel===m&&<ModelCapabilityEditor key={m} model={m} capability={draftCapability(m)} declared={catalog?.models.find(row=>row.id===m)?.capability} requestId={catalog?.requestId} disabled={busy} onEdit={edit=>editCapability(m,edit)} onValidityChange={setCapabilityInvalid}/>}</div>;
          })}
        </div>
        <div className="np-detail-actions"><button type="button" className="np-btn np-danger" data-testid="provider-delete" disabled={busy||!active} onClick={()=>setConfirmation({kind:'delete',providerId:active?.id})}><Trash2 size={14}/>{L('删除','Delete')}</button><span/><button type="button" className="np-btn" data-testid="provider-cancel" disabled={busy} onClick={()=>start(null)}>{L('取消','Cancel')}</button><button type="submit" data-testid="provider-save" className="np-btn np-primary" disabled={busy||catalogLoading||capabilityInvalid||!dirty||!protocol.enabled||!draft.models.length||!draft.baseUrl.trim()||!draft.name.trim()||(noKey&&!loopbackUrl(draft.baseUrl))}>{busy?L('处理中…','Working…'):L('保存','Save')}</button></div>
      </form>}
    </div>
    {confirmation&&<div className="np-confirm" role="alertdialog" aria-modal="false" aria-label={L('确认操作','Confirm action')}>
      <div><strong>{confirmation.kind==='discard'?L('放弃未保存的修改？','Discard unsaved changes?'):confirmation.kind==='test'?L('测试模型连接','Test model connection'):confirmation.kind==='disable'?L('停用供应商','Disable provider'):L('删除供应商','Delete provider')}</strong><p>{confirmation.kind==='discard'?L('本次未保存的配置不会生效。','Unsaved changes will not be applied.'):confirmation.kind==='test'?L('将依次实际调用 '+(confirmation.models?.length??1)+' 个所选模型验证工具能力，可能消耗额度。','This invokes '+(confirmation.models?.length??1)+' selected model(s) to verify tools and may consume credits.'):L('绑定此账户的会话将停止运行，不会自动改用其他账户。','Sessions bound to this account will stop, without automatic account switching.')}</p></div>
      <div className="np-confirm-actions"><button type="button" className="np-btn" onClick={()=>setConfirmation(null)}>{L('取消','Cancel')}</button><button type="button" data-testid="provider-confirm" className="np-btn np-primary" onClick={()=>{const c=confirmation,p=directory?.profiles.find(x=>x.id===c.providerId);setConfirmation(null);if(c.kind==='discard'){reset(c.nextDraft??null);return;}if(!p)return;if(c.kind==='test'&&dirty){setNotice({kind:'error',text:L('请保存当前修改后再测试。','Save changes before testing.')});return;}void action(async()=>{if(c.kind==='delete'){setDirectory(await window.vectrail.deleteProvider(p.id));if(draft?.id===p.id)setDraft(null);setNotice({kind:'ok',text:L('已删除','Deleted')});}else if(c.kind==='disable'){await toggle(p);}else if(c.model||c.models?.length){
            const models=c.models??[c.model!];const failures:string[]=[];let passed=0,attempted=0;stopTests.current=false;
            try{for(const m of models){if(stopTests.current)break;attempted++;setTestProgress({current:attempted,total:models.length});try{const result=await window.vectrail.testProvider(p.id,m);if(result.ok)passed++;else failures.push(m+': '+result.message);}catch(e){failures.push(m+': '+(e instanceof Error?e.message:String(e)));}}}
            finally{setTestProgress(null);}
            await load();setTestSelected([]);if(attempted<models.length){setNotice({kind:failures.length?'error':'ok',text:L('已停止后续测试。完成 '+attempted+'/'+models.length+'，通过 '+passed+'。','Stopped remaining tests. Completed '+attempted+'/'+models.length+', passed '+passed+'.')+(failures.length?' '+failures.join('；'):'')});return;}
            setNotice({kind:failures.length?'error':'ok',text:failures.length?L('通过 '+passed+'/'+models.length+'；','Passed '+passed+'/'+models.length+'; ')+failures.join('；'):L(passed+' 个模型真实工具调用验证通过',passed+' model(s) passed tool-call verification')});
          }});}}>{L('确认','Confirm')}</button></div>
    </div>}
    {onOpenPluginCenter&&<button type="button" className="np-plugin-link" disabled={busy} onClick={onOpenPluginCenter}>{L('需要外部 Agent？打开插件中心','Need an external Agent? Open Plugin Center')} <ChevronRight size={14}/></button>}
  </section>;
}
