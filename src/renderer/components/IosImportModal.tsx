import { useEffect,useRef,useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FolderInput, Smartphone, Usb, Wifi, X } from 'lucide-react';
import type { IosImportState,IosRouteState } from '../../shared/iosImportTypes';
import { useI18n } from '../i18n';

const bytes=(n:number)=>n>=1024**3?(n/1024**3).toFixed(2)+' GB':n>=1024**2?(n/1024**2).toFixed(1)+' MB':n>=1024?(n/1024).toFixed(1)+' KB':n+' B';
const percentage=(a:number,b:number)=>b>0?Math.max(0,Math.min(100,a/b*100)):0;
const routeLabel=(s:IosRouteState|undefined):[string,string]=>{
 switch(s){
  case 'unsupported':return ['平台不支持','Unsupported'];
  case 'dependency_missing':return ['依赖缺失','Dependency missing'];
  case 'waiting_device':return ['待连接设备','Waiting for device'];
  case 'available':return ['可尝试连接','Available to connect'];
  case 'listening':return ['接收/监听中','Listening'];
  case 'receiving':return ['传输中','Transferring'];
  case 'external_unverified':return ['外部程序未验证','External app unverified'];
  case 'disabled':return ['已停用','Disabled'];
  case 'blocked':return ['当前不可用','Unavailable'];
  default:return ['待检查','Not checked'];
 }
};
const formatMediaDate=(ms?:number)=>{
  if(!ms||!Number.isFinite(ms))return '';
  const d=new Date(ms);
  const yyyy=d.getFullYear();
  const mm=String(d.getMonth()+1).padStart(2,'0');
  const dd=String(d.getDate()).padStart(2,'0');
  const hh=String(d.getHours()).padStart(2,'0');
  const mi=String(d.getMinutes()).padStart(2,'0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
};
export function IosImportModal({onClose}:{onClose:()=>void}) {
  const {L}=useI18n();
  const [state,setState]=useState<IosImportState>();
  const [tab,setTab]=useState<'usb'|'wifi'|'nekodrop'>('usb');
  const [usbFilter,setUsbFilter]=useState<'all'|'video'|'image'>('all');
  const [usbSelected,setUsbSelected]=useState<Set<string>>(new Set());
  const [stagedSelected,setStagedSelected]=useState<Set<string>>(new Set());
  const [host,setHost]=useState('');
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const alive=useRef(false);
  const api=window.vectrail;
  useEffect(()=>{
    alive.current=true;
    const unsub=api.onIosImportState(s=>{if(alive.current)setState(s);});
    let started=false;
    // StrictMode's probe mount must not start/cancel a second device session.
    const timer=window.setTimeout(()=>{started=true;void api.openIosImport().then(s=>{if(alive.current)setState(s);}).catch(e=>{if(alive.current)setError(String(e));});},0);
    return ()=>{alive.current=false;window.clearTimeout(timer);unsub();if(started)void api.closeIosImport().catch(()=>{});};
  },[]);
  const run=async(kind:string,action:()=>Promise<IosImportState>)=>{
    if(kind!=='cancel'&&kind!=='stop')setBusy(kind);
    setError('');
    try{const next=await action();if(alive.current)setState(next);}
    catch(e){if(alive.current)setError(String(e));}
    finally{if(alive.current&&kind!=='cancel'&&kind!=='stop')setBusy('');}
  };
  const choose=(set:(fn:(s:Set<string>)=>Set<string>)=>void,id:string)=>set(s=>{const next=new Set(s);if(next.has(id))next.delete(id);else next.add(id);return next;});
  const filteredUsbMedia=(state?.media??[])
    .filter(m=>usbFilter==='all'||m.kind===usbFilter)
    .slice()
    .sort((a,b)=>(b.modifiedAt??0)-(a.modifiedAt??0));
  const fileSelection=state?.staged.filter(f=>!f.imported&&f.importSupported&&stagedSelected.has(f.id))??[];
  const usbSelection=state?.media.filter(f=>usbSelected.has(f.id))??[];
  const request=state?.wifi.request;
  const button='vt-btn rounded-md px-3 py-2 text-xs font-semibold disabled:opacity-40';
  const card='rounded-lg border p-3 space-y-3';
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label={L('iPhone / iPad 原片导入','iPhone / iPad original import')}>
    <section className="w-[min(900px,95vw)] max-h-[90vh] flex flex-col overflow-hidden rounded-2xl border shadow-2xl" style={{background:'var(--panel)',borderColor:'var(--stroke)'}}>
      <header className="flex items-center justify-between border-b p-4" style={{borderColor:'var(--stroke)'}}>
        <div className="flex items-center gap-3"><Smartphone size={24}/><div><h2 className="font-semibold text-base">{L('iPhone / iPad 原片导入','iPhone / iPad Original Import')} <small className="text-xs" style={{color:'var(--accent)'}}>Beta</small></h2><p className="text-xs" style={{color:'var(--text-dim)'}}>{L('只复制选中的原件，不修改或删除手机内容','Copies selected originals; never modifies or deletes phone media')}</p></div></div>
        <button className="vt-btn p-2" type="button" aria-label={L('关闭并停止连接','Close and stop connection')} onClick={onClose}><X size={17}/></button>
      </header>
      <div className="flex gap-2 px-4 pt-3">
        <button className={button} aria-pressed={tab==='usb'} onClick={()=>setTab('usb')} style={tab==='usb'?{color:'var(--accent)',borderColor:'var(--accent)'}:undefined}><Usb className="inline mr-1" size={14}/>{L('USB 数据线','USB cable')} · {L(...routeLabel(state?.routes.usb))}</button>
        <button className={button} aria-pressed={tab==='wifi'} onClick={()=>setTab('wifi')} style={tab==='wifi'?{color:'var(--accent)',borderColor:'var(--accent)'}:undefined}><Wifi className="inline mr-1" size={14}/>{L('LocalSend 无线','LocalSend wireless')} · {L(...routeLabel(state?.routes.wifi))}</button>
        <button className={button} aria-pressed={tab==='nekodrop'} onClick={()=>setTab('nekodrop')} data-testid="btn-ios-tab-nekodrop" style={tab==='nekodrop'?{color:'var(--accent)',borderColor:'var(--accent)'}:undefined}><FolderInput className="inline mr-1" size={14}/>{L('NekoDrop 接收目录','NekoDrop folder')} · {L(...routeLabel(state?.routes.nekodrop))}</button>
      </div>
      <div className="min-h-0 overflow-y-auto p-4 grid gap-3 md:grid-cols-[1.15fr_1fr]">
        {!state&&<p role="status" className="text-sm">{error||L('正在打开导入面板…','Opening import panel…')}</p>}
        {state&&<div className={card} style={{borderColor:'var(--stroke)'}}>
          {tab==='usb'?<>
            <h3 className="font-semibold text-sm">{L('连接设备后手动选择','Select media after connecting')}</h3>
            {state.routes.usb==='unsupported'&&<p role="status" className="text-xs text-amber-400">{L('本版本USB驱动仅支持 Windows；Mac/Linux 请使用 LocalSend。','This USB integration supports Windows only; use LocalSend on macOS/Linux.')}</p>}
            <ol className="text-xs space-y-1" style={{color:'var(--text-dim)'}}>
              <li>1. {L('使用支持数据传输的 USB 线连接并解锁 iPhone/iPad。','Connect with a data-capable USB cable and unlock the device.')}</li>
              <li>2. {L('在手机上点“信任此电脑”，需要 Windows 便携设备驱动（必要时安装 Apple Devices）。','Tap Trust This Computer; Windows portable-device support is required (Apple Devices if needed).')}</li>
              <li>3. {L('若要避免手机自动转换格式，在“照片 → 传输到 Mac 或 PC”选择“保留原片”。','To avoid phone-side conversion, choose Keep Originals in Photos → Transfer to Mac or PC.')}</li>
            </ol>
            <button className={button} disabled={state.routes.usb==='unsupported'||Boolean(busy||state.usbJobId)} onClick={()=>{setUsbSelected(new Set());void run('scan',()=>api.scanIosUsb());}}>{L('查找已信任设备','Find trusted devices')}</button>
            {state.usbMessage&&<p role="status" className="text-xs">{state.usbMessage}</p>}
            {state.driverAvailable===false&&<p className="text-xs text-amber-400">{L('当前 Windows USB 导入依赖不可用。可尝试修复驱动或改用无线。','Windows USB support unavailable. Repair the driver or use wireless.')}</p>}
            {!!state.devices.length&&<div className="space-y-2">
              <label className="block text-xs">{L('读取设备媒体列表（不会自动扫描相册）','Read selected device media list (not automatic)')}</label>
              <select aria-label={L('选择 USB 设备','Select USB device')} className="vt-input w-full" value={state.selectedDevice??''} disabled={Boolean(busy||state.usbJobId)}
                onChange={e=>{const id=e.currentTarget.value;setUsbSelected(new Set());if(id)void run('list',()=>api.listIosMedia(id));}}>
                <option value="">{L('选择已信任设备','Select a trusted device')}</option>
                {state.devices.map(d=><option value={d.id} key={d.id}>{d.name}</option>)}
              </select>
            </div>}
            {state.selectedDevice&&state.media.length>0&&<div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {(['all','video','image'] as const).map(k=><button key={k} type="button" onClick={()=>setUsbFilter(k)} className="px-2 py-0.5 rounded border"
                style={{borderColor:usbFilter===k?'var(--accent)':'var(--stroke)',color:usbFilter===k?'var(--accent)':'var(--text-dim)'}}>
                {k==='all'?L('全部','All'):k==='video'?L('视频','Video'):L('照片','Photo')}
              </button>)}
              <button type="button" className="px-2 py-0.5 rounded border" style={{borderColor:'var(--stroke)',color:'var(--text)'}}
                onClick={()=>setUsbSelected(new Set(state.media.filter(m=>m.kind==='video').map(m=>m.id)))}>{L('全选视频','All videos')}</button>
              <button type="button" className="px-2 py-0.5 rounded border" style={{borderColor:'var(--stroke)',color:'var(--text)'}}
                onClick={()=>setUsbSelected(new Set(state.media.filter(m=>m.kind==='image').map(m=>m.id)))}>{L('全选照片','All photos')}</button>
              <button type="button" className="px-2 py-0.5 rounded border" style={{borderColor:'var(--stroke)',color:'var(--text-dim)'}}
                onClick={()=>setUsbSelected(new Set())}>{L('清空','Clear')}</button>
            </div>}
            {state.selectedDevice&&<div className="max-h-52 overflow-y-auto rounded border" style={{borderColor:'var(--stroke)'}}>
              {filteredUsbMedia.length===0?<p className="p-2 text-xs" role="status">{busy==='list'?L('读取中…','Reading…'):L('未发现可复制媒体；保持设备解锁。','No copyable media yet; keep the device unlocked.')}</p>:
                filteredUsbMedia.map(f=><label key={f.id} className="flex items-center gap-2 p-2 border-b text-xs" style={{borderColor:'var(--stroke)'}}>
                  <input type="checkbox" disabled={Boolean(state.usbJobId)} checked={usbSelected.has(f.id)} onChange={()=>choose(setUsbSelected,f.id)}/>
                  <span className="px-1 py-0.5 rounded text-[9px] uppercase" style={{background:'var(--field)',color:'var(--text-dim)'}}>{f.kind==='video'?'VID':'IMG'}</span>
                  <span className="min-w-0 flex-1 truncate" title={f.name}>{f.name}</span>
                  {f.modifiedAt&&<span className="mono-num text-[10px]" style={{color:'var(--text-faint)'}}>{formatMediaDate(f.modifiedAt)}</span>}
                  <span className="mono-num">{bytes(f.size)}</span>
                </label>)}
            </div>}
            <div className="flex gap-2 items-center">
              <button className={button} disabled={!usbSelection.length||Boolean(busy||state.usbJobId)} onClick={()=>{if(state.selectedDevice)void run('copy',()=>api.copyIosUsb(state.selectedDevice!,usbSelection.map(f=>f.id)));}}>{L('复制选中','Copy selected')} ({usbSelection.length})</button>
              {state.usbJobId&&<button className={button} onClick={()=>void run('cancel',()=>api.cancelIosUsb())}>{L('取消复制','Cancel copy')}</button>}
            </div>
            {state.usbJobId&&<div role="status" className="text-xs space-y-1"><progress className="w-full" value={percentage(state.usbProgress?.bytes??0,state.usbProgress?.size??0)} max={100}/><p>{state.usbProgress? (state.usbProgress.completed+'/'+state.usbProgress.total+' · '+bytes(state.usbProgress.bytes)+' / '+bytes(state.usbProgress.size)):L('正在准备复制…','Preparing copy…')}</p></div>}
          </>:tab==='wifi'?<>
            <h3 className="font-semibold text-sm">{L('同一局域网接收原文件','Receive original files on the same LAN')}</h3>
            <p className="text-xs" style={{color:'var(--text-dim)'}}>{L('在 iPhone/iPad 上安装 LocalSend；手机和电脑接入同一个可信 Wi-Fi。点击下面的开始接收，然后在 LocalSend 发送页选择 Vectrail。找不到时按客户端提示手动输入电脑地址。无需登录，不经云端。','Install LocalSend separately on the phone/tablet, connect both to the same trusted Wi-Fi, start the receiver, then select Vectrail in LocalSend. If not discovered, use the client manual-address option. No account or cloud relay.')}</p>
            {state.wifi.interfaceError&&<p role="alert" className="text-xs text-amber-400" title={state.wifi.interfaceError}>{L('当前无法读取局域网网卡，LocalSend 暂不可用。USB 和 NekoDrop 专用目录不受影响。','LAN interface discovery is unavailable; LocalSend cannot start. USB and the NekoDrop folder are unaffected.')}</p>}
            <label className="block text-xs">{L('监听网卡 / 地址','Listening interface / address')}
              <select className="vt-input w-full mt-1" disabled={state.wifi.running||Boolean(busy)||Boolean(state.wifi.interfaceError)} value={host} onChange={e=>setHost(e.currentTarget.value)}>
                <option value="">{L('选择可信局域网','Choose a trusted LAN')}</option>
                {state.interfaces.map(i=><option key={i.address} value={i.address}>{i.name} · {i.address}</option>)}
              </select>
            </label>
            {state.wifi.running?<><p className="text-xs" role="status">● {state.wifi.alias} · {state.wifi.host}:{state.wifi.port}</p><button className={button} onClick={()=>void run('stop',()=>api.stopIosWifi())}>{L('停止接收 / 取消传输','Stop receiver / cancel transfer')}</button></>
              :<button className={button} disabled={!host||Boolean(busy)||Boolean(state.wifi.interfaceError)} onClick={()=>void run('start',()=>api.startIosWifi(host))}>{L('开始接收','Start receiver')}</button>}
            <p className="text-xs text-amber-400">{L('只允许可信局域网；不自动配置防火墙。每次传输都需要在电脑端确认，关闭窗口立即停止。','Trusted LAN only. No automatic firewall rule. Every transfer needs PC approval; closing stops the receiver.')}</p>
            {request&&<section className="rounded-lg p-3 border space-y-2" style={{borderColor:'var(--accent)'}} aria-label={L('接收请求','Receive request')}>
              <h4 className="text-sm font-semibold">{state.wifi.receiving?L('已批准，正在接收','Approved, receiving'):L('收到传输请求','Incoming transfer request')}</h4>
              <p className="text-xs">{request.sender.alias} · {request.sender.ip} · {request.files.length} {L('个文件','files')}</p>
              <div className="max-h-28 overflow-y-auto text-xs space-y-1">{request.files.map(f=><div key={f.id} className="flex gap-2"><span className="min-w-0 flex-1 truncate" title={f.name}>{f.name}</span><span>{bytes(f.size)}</span></div>)}</div>
              {state.wifi.receiving?<div role="status"><progress className="w-full" value={percentage(state.wifi.received??0,state.wifi.total??0)} max={100}/><p className="text-xs">{bytes(state.wifi.received??0)} / {bytes(state.wifi.total??0)}</p></div>:<div className="flex gap-2">
                <button className={button} style={{color:'var(--accent)'}} onClick={()=>void run('approve',()=>api.approveIosWifi(request.sessionId))}>{L('同意接收这些文件','Approve these files')}</button>
                <button className={button} onClick={()=>void run('reject',()=>api.rejectIosWifi(request.sessionId))}>{L('拒绝','Reject')}</button></div>}
            </section>}
          </>:<>
            <h3 className="font-semibold text-sm">{L('NekoDrop 独立接收器专用目录','NekoDrop Dedicated Drop Folder')}</h3>
            <p className="text-xs leading-relaxed" style={{color:'var(--text-dim)'}}>
              {L(
                '不内置或修改 GPL 代码、不接管网卡/防火墙。需另外安装并运行与网卡兼容的 NekoDrop；当前仅验证 Vectrail 本地目录监听，不证明 AirDrop 已连接。将其保存目录指向下方专用 Inbox；Vectrail 仅安全读取已完成写入的媒体文件、校验魔数并按 SHA-256 去重后放入右侧待确认列表。',
                'Install/launch a compatible NekoDrop separately; listening only verifies the local folder, not AirDrop connectivity. No bundled GPL code or driver/firewall changes. Point NekoDrop to the inbox folder below; Vectrail verifies completed media files, checks magic bytes, deduplicates by SHA-256, and stages for confirmation.'
              )}
            </p>
            <div className="rounded p-2 text-xs space-y-1" style={{background:'var(--field)',border:'1px solid var(--stroke)'}}>
              <div className="text-[10px] uppercase tracking-wider" style={{color:'var(--text-faint)'}}>{L('专用接收目录 (Inbox)','Dedicated Inbox Folder')}</div>
              <div className="mono-num text-[11px] break-all">{state.nekodrop?.inboxDir}</div>
              {state.nekodrop && (
                <div className="text-[10px]" style={{color:'var(--text-dim)'}}>
                  {L(`已捕获 ${state.nekodrop.detectedFiles} 个完成文件 · 跳过重复 ${state.nekodrop.skippedDuplicates} 个`, `Staged ${state.nekodrop.detectedFiles} completed file(s) · Skipped ${state.nekodrop.skippedDuplicates} duplicate(s)`)}
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {state.nekodrop?.watching ? (
                <>
                  <button className={button} style={{color:'var(--accent)',borderColor:'var(--accent)'}} onClick={()=>void run('nd-stop',()=>api.stopIosNekodrop())}>
                    {L('停止监听','Stop Watching')}
                  </button>
                  <button className={button} onClick={()=>void run('nd-scan',()=>api.scanIosNekodrop())}>
                    {L('立即扫描','Scan Now')}
                  </button>
                </>
              ) : (
                <button className={button} disabled={Boolean(busy)} style={{color:'var(--accent)',borderColor:'var(--accent)'}} onClick={()=>void run('nd-start',()=>api.startIosNekodrop())}>
                  {L('开始监听接收目录','Start Watching Inbox')}
                </button>
              )}
              <button className={button} onClick={()=>void run('nd-pick',()=>api.pickIosNekodropDir())}>
                {L('选择 NekoDrop 目录…','Pick Inbox Folder…')}
              </button>
              <button className={button} onClick={()=>void window.vectrail.openExternalUrl('https://github.com/zheznanohana/nekodrop/releases')}>
                {L('NekoDrop 项目发布页','Project releases')}
              </button>
            </div>
          </>}
        </div>}
        {state&&<section className={card} style={{borderColor:'var(--stroke)'}}>
          <h3 className="font-semibold text-sm">{L('已复制 · 待确认入库','Copied · Awaiting import')}</h3>
          <p className="text-xs" style={{color:'var(--text-dim)'}}>{L('原文件保存在：','Original files saved to:')} <span className="break-all">{state.destinationRoot}</span></p>
          <p className="text-xs">{L('入库目标：','Import target:')} <strong>{state.projectTitle}</strong></p>
          {state.projectChanged&&<p className="text-xs text-amber-400">{L('工程已切换；重新打开此窗口后再选择入库。','Project changed. Reopen the window before importing into it.')}</p>}
          <p className="text-xs" style={{color:'var(--text-dim)'}}>{L('已传输的文件经长度校验。选择后使用媒体引擎验证并一次性加入素材库，不插入时间线。HEIC/HEIF/DNG 原件保留，当前剪辑引擎暂不直接入库。','Transfers are size-checked. Selected files are probed and added atomically to the media library, not the timeline. HEIC/HEIF/DNG originals are retained; direct editor import is not supported.')}</p>
          <div className="max-h-64 overflow-y-auto rounded border" style={{borderColor:'var(--stroke)'}}>
            {state.staged.length?state.staged.map(f=><label className="flex items-center gap-2 border-b p-2 text-xs" style={{borderColor:'var(--stroke)'}} key={f.id}>
              {f.imported?<CheckCircle2 size={13}/>:<input type="checkbox" disabled={state.busyImport||!f.importSupported} checked={stagedSelected.has(f.id)} onChange={()=>choose(setStagedSelected,f.id)}/>}
              {f.thumbDataUrl&&<img src={f.thumbDataUrl} alt={f.name} className="w-9 h-6 rounded object-cover shrink-0"/>}
              <span className="min-w-0 flex-1 truncate" title={f.savedPath}>{f.name}</span>
              {!f.importSupported&&<small className="text-amber-400">{L("仅保留原件","Original only")}</small>}
              {f.sha256&&<small className="mono-num text-[9.5px]" style={{color:'var(--text-faint)'}}>{f.sha256.slice(0,6)}</small>}
              <small className="px-1 py-0.5 rounded text-[9.5px]" style={{background:'var(--field)'}}>{f.source==='usb'?'USB':f.source==='nekodrop'?'NekoDrop':'LocalSend'}</small>
              <span>{bytes(f.size)}</span>
            </label>):<p className="p-4 text-center text-xs">{L('暂无已复制文件','No copied files yet')}</p>}
          </div>
          <button className={button+' w-full'} style={{borderColor:'var(--accent)',color:'var(--accent)'}} disabled={!fileSelection.length||state.projectChanged||state.busyImport||Boolean(busy)}
            onClick={()=>void run('import',()=>api.importIosFiles(fileSelection.map(f=>f.id)))}><Download size={13} className="inline mr-1"/>{state.busyImport?L('正在验证和入库…','Verifying and importing…'):L('确认加入当前素材库','Import into current library')} ({fileSelection.length})</button>
        </section>}
        {(error||Boolean(state?.errors.length))&&<div role="alert" className="md:col-span-2 rounded border border-amber-600 p-3 text-xs text-amber-400 space-y-1"><AlertTriangle size={14}/>{error&&<p>{error}</p>}{state?.errors.map((e,i)=><p key={i}>{e}</p>)}</div>}
      </div>
    </section>
  </div>;
}
