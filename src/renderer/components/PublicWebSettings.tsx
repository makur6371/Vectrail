import {useEffect,useState} from 'react';import {useI18n} from '../i18n';
export function PublicWebSettings(){
 const {L}=useI18n();
 const [status,setStatus]=useState<{enabled:boolean;configured:boolean;secureStorage:boolean;temporary:boolean;secureStorageStatus?:'unknown' | 'available' | 'unavailable'}>();
 const [key,setKey]=useState(''),[enabled,setEnabled]=useState(false),[temporary,setTemporary]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 useEffect(()=>{void window.vectrail.getPublicSearchConfig().then(s=>{setStatus(s);setEnabled(s.enabled)}).catch(()=>setMessage(L('搜索配置不可用，原数据保留。','Search settings unavailable; existing data retained.')));},[]);
 const save=async(clear=false)=>{setBusy(true);setMessage('');try{const next=await window.vectrail.savePublicSearchConfig({enabled:clear?false:enabled,...(clear?{clear:true}:key?{key,temporary}:{})});setStatus(next);setEnabled(next.enabled);setKey('');setMessage(L('已保存设置，尚未查询搜索服务。','Settings saved; no search request made.'));}catch(e){setMessage(e instanceof Error?e.message:String(e));void window.vectrail.getPublicSearchConfig().then(setStatus).catch(()=>undefined);}finally{setBusy(false)}};
 return <section data-testid="public-web-settings" className="rounded-xl p-3 space-y-2 text-[12px]" style={{border:'1px solid var(--stroke)'}}>
  <strong>{L('公开网页与搜索','Public Web & search')}</strong><p style={{color:'var(--text-dim)'}}>{L('可读取本轮明确提供的公开 HTTPS 网页；搜索需你自己的 Brave Search API 密钥，每次搜索单独确认，可能产生费用。','Read explicitly supplied public HTTPS pages; search requires your own Brave Search API key and per-query confirmation. Fees may apply.')}</p>
  <div>{!status?L('读取配置…','Loading configuration…'):status.configured?L('已配置（尚未验证联网）','Configured (network unverified)'):L('未配置搜索供应商','Search provider not configured')}</div>
  <input type="password" autoComplete="off" data-testid="public-search-key" value={key} onChange={e=>setKey(e.target.value)} placeholder={status?.configured?L('留空保持现有密钥','Leave blank to keep key'):L('Brave Search API Key','Brave Search API key')} className="w-full rounded-md px-2 py-1.5" style={{background:'var(--field)',border:'1px solid var(--stroke)'}}/>
  <label className="flex gap-2 items-center"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>{L('启用搜索（仍需每次确认）','Enable search (confirm each request)')}</label>
  {status&&status.secureStorageStatus==='unknown'&&<p>{L('未访问系统密钥库；保存新密钥或实际搜索时才请求授权。','System credential store not accessed; requested only when saving a new key or actually searching.')}</p>}
  {status&&status.secureStorageStatus==='unavailable'&&<label className="flex gap-2 items-center"><input type="checkbox" checked={temporary} onChange={e=>setTemporary(e.target.checked)}/>{L('系统密钥保护不可用，仅本次运行临时使用，不落盘','Secure storage unavailable; temporary for this app session only')}</label>}
  <div className="flex gap-2"><button disabled={busy||!status} onClick={()=>void save()} className="vt-hover rounded px-2 py-1.5">{L('保存','Save')}</button><button disabled={busy||!status?.configured} onClick={()=>void save(true)} className="vt-hover rounded px-2 py-1.5">{L('清除密钥并停用','Clear key and disable')}</button></div>
  {message&&<p role="status" style={{color:'var(--text-dim)'}}>{message}</p>}
 </section>
}
