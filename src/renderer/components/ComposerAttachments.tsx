import {useEffect,useRef,useState,type ClipboardEvent,type DragEvent} from 'react';
import {File as FileIcon,Image as ImageIcon,Plus,X,Loader2} from 'lucide-react';
import type {ComposerAttachment,ComposerAttachmentContext,ComposerScopeKind,ComposerTurnAttachments} from '../../shared/composerAttachments';
import {COMPOSER_MAX_ATTACHMENTS,COMPOSER_MEDIA_MAX,COMPOSER_IMAGE_MAX,COMPOSER_TEXT_MAX,COMPOSER_MAX_BYTES} from '../../shared/composerAttachments';
import {useI18n} from '../i18n';
type LocalFile=ComposerAttachment&{preview?:string};
const err=(e:unknown)=>(e instanceof Error?e.message:String(e)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i,'');
function filesFromClipboard(e:ClipboardEvent):File[]{
 const f=Array.from(e.clipboardData.files);if(f.length)return f;
 return Array.from(e.clipboardData.items).filter(i=>i.kind==='file').flatMap(i=>i.getAsFile()??[]);
}
function limit(file:File){
 const name=file.name.toLowerCase(),ext=name.split('.').at(-1)||'';
 return ['png','jpg','jpeg','webp'].includes(ext)?COMPOSER_IMAGE_MAX:['txt','md','json'].includes(ext)?COMPOSER_TEXT_MAX:COMPOSER_MEDIA_MAX;
}
export function useComposerAttachments(kind:ComposerScopeKind,ownerKey:string,model:string,disabled=false,creativeAuto=false,localMediaOnly=false){
 const [context,setContext]=useState<ComposerAttachmentContext>();const [items,setItems]=useState<LocalFile[]>([]);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[dragging,setDragging]=useState(false);
 const itemsRef=useRef<LocalFile[]>([]),ownerRef=useRef(ownerKey),generation=useRef(0),staging=useRef(false),contextRef=useRef<ComposerAttachmentContext>();
 const {L}=useI18n();
 const set=(x:LocalFile[])=>{itemsRef.current=x;setItems(x)};
 const clear=()=>{for(const item of itemsRef.current)if(item.preview?.startsWith('blob:'))URL.revokeObjectURL(item.preview);set([]);setError('');};
 useEffect(()=>{ownerRef.current=ownerKey;++generation.current;clear();setDragging(false);return()=>{++generation.current;for(const item of itemsRef.current)if(item.preview?.startsWith('blob:'))URL.revokeObjectURL(item.preview);itemsRef.current=[];};},[ownerKey]);
 useEffect(()=>{
   let live=true;setContext(undefined);contextRef.current=undefined;
   if(!disabled)void window.vectrail.composerAttachmentContext(kind,model).then(c=>{if(live){contextRef.current=c;setContext(c);}}).catch(e=>{if(live)setError(err(e));});
   return()=>{live=false;};
 },[kind,ownerKey,model,disabled]);
 const add=async(files:File[])=>{
   if(disabled||staging.current||!files.length)return;
   if(localMediaOnly&&files.some(f=>!/\.(?:png|jpe?g|webp|mp4|mov|webm|wav|mp3)$/i.test(f.name||'clipboard.png'))){setError(L('仅添加本机图片、视频或音频；外置 Agent 文档直传尚未验证。','Only local image, video or audio project input; external document upload is unverified.'));return;}
   const key=contextRef.current?.scopeKey;if(!key){setError(L('请先保存当前工程，再添加附件。','Save the current project before attaching files.'));return;}
   if(itemsRef.current.length+files.length>COMPOSER_MAX_ATTACHMENTS||itemsRef.current.reduce((n,x)=>n+x.size,0)+files.reduce((n,x)=>n+x.size,0)>COMPOSER_MAX_BYTES){setError(L('最多4个附件，总大小不超过20 MB。','Choose up to 4 attachments, max 20 MB total.'));return;}
   if(files.some(f=>!f.size||f.size>limit(f))){setError(L('附件大小超限：图片8 MB、文本512 KB、音视频16 MB。','File too large: images 8 MB, text 512 KB, media 16 MB.'));return;}
   staging.current=true;setBusy(true);setError('');const serial=generation.current;const owner=ownerRef.current;
   try{for(const file of files){
      const bytes=new Uint8Array(await file.arrayBuffer());
      const staged=await window.vectrail.composerStageAttachment(kind,key,{name:file.name||'clipboard.png',mime:file.type,bytes});
      if(generation.current!==serial||ownerRef.current!==owner)return; // never auto-attach to switched scope
      const preview=staged.kind==='image'?URL.createObjectURL(file):undefined;
      set([...itemsRef.current,{...staged,preview}]);
   }}catch(e){if(generation.current===serial)setError(err(e));}finally{staging.current=false;setBusy(false);}
 };
 const remove=async(id:string)=>{
   const key=contextRef.current?.scopeKey;if(!key||staging.current||disabled)return;
   const serial=generation.current;staging.current=true;setBusy(true);setError('');
   try{if(await window.vectrail.composerRemoveAttachment(kind,key,id)&&generation.current===serial){const old=itemsRef.current.find(x=>x.id===id);if(old?.preview?.startsWith('blob:'))URL.revokeObjectURL(old.preview);set(itemsRef.current.filter(x=>x.id!==id));}}
   catch(e){if(generation.current===serial)setError(err(e));}finally{staging.current=false;setBusy(false);}
 };
 const pick=async()=>{
   const key=contextRef.current?.scopeKey;
   if(!key||disabled||staging.current)return;
   if(itemsRef.current.length>=COMPOSER_MAX_ATTACHMENTS){setError(L('最多4个附件。','Choose up to four attachments.'));return;}
   const serial=generation.current;staging.current=true;setBusy(true);setError('');
   try{
     const selected=await window.vectrail.composerPickAttachments(kind,key,COMPOSER_MAX_ATTACHMENTS-itemsRef.current.length,COMPOSER_MAX_BYTES-itemsRef.current.reduce((n,x)=>n+x.size,0));
     if(generation.current!==serial)return;
     set([...itemsRef.current,...selected.map(x=>({...x,preview:x.previewDataUrl}))]);
   }catch(e){if(generation.current===serial)setError(err(e));}finally{staging.current=false;setBusy(false);}
 };
 const onPaste=(e:ClipboardEvent)=>{const f=filesFromClipboard(e);if(f.length){e.preventDefault();e.stopPropagation();void add(f);}};
 const onDragOver=(e:DragEvent)=>{if(Array.from(e.dataTransfer.types).includes('Files')){e.preventDefault();e.stopPropagation();setDragging(!disabled);}};
 const onDragLeave=(e:DragEvent)=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDragging(false)};
 const onDrop=(e:DragEvent)=>{if(e.dataTransfer.files.length){e.preventDefault();e.stopPropagation();setDragging(false);void add(Array.from(e.dataTransfer.files));}};
 const [imported,setImported]=useState('');
 const importAsset=async(id:string)=>{const key=contextRef.current?.scopeKey;if(kind!=='project'||!key||disabled||staging.current)return;staging.current=true;setBusy(true);setError('');try{const r=await window.vectrail.composerImportAttachment(key,id);if(r.status!=='imported-unsaved'||!r.assetId)throw Error('Import not confirmed');const f=itemsRef.current.find(x=>x.id===id);if(f?.preview?.startsWith('blob:'))URL.revokeObjectURL(f.preview);set(itemsRef.current.filter(x=>x.id!==id));setImported(L('已导入项目素材库，尚未放入时间线或保存工程。','Imported to project assets; not on timeline or saved yet.'));}catch(e){setError(err(e));}finally{staging.current=false;setBusy(false);}};
 const localCreative=kind==='home'&&creativeAuto&&context?.creativeIntakeReady===true&&items.some(item=>item.kind!=='text')&&(!localMediaOnly||items.every(item=>item.kind!=='text'));
 const ready=localCreative&&!busy||items.filter(x=>x.kind==='text').reduce((n,x)=>n+x.size,0)<=12000&&items.every(item=>item.kind==='image'?context?.imageSendReady===true:item.kind==='text'?context?.textSendReady===true:item.kind==='media'&&context?.localReferenceReady===true)&&!busy;
 const turn=():ComposerTurnAttachments|undefined=>{
   const scopeKey=contextRef.current?.scopeKey;if(!itemsRef.current.length||!scopeKey||!ready)return;
   return {scopeKey,ids:itemsRef.current.map(item=>item.id)};
 };
 return {kind,context,items,busy,localMediaOnly,localCreative,error,dragging,ready,imported,importAsset,onPaste,onDragOver,onDragLeave,onDrop,remove,pick,clear,turn,disabled,L};
}
export type ComposerAttachmentControl=ReturnType<typeof useComposerAttachments>;
export function ComposerAttachmentButton({control,testId}:{control:ComposerAttachmentControl;testId:string}){
 const c=control;
 return <button type="button"
  data-testid={testId} aria-label={c.L('添加附件','Add attachment')} title={c.localMediaOnly?c.L('添加本机项目素材；不发送文件字节','Add local project media; no file bytes sent'):c.L('添加本地文件或粘贴截图','Add local file or paste screenshot')}
  disabled={c.disabled||c.busy||!c.context?.scopeKey} onClick={()=>void c.pick()}
  className="vt-hover rounded-md inline-flex items-center justify-center w-8 h-8 shrink-0 disabled:opacity-40" style={{color:'var(--text-dim)'}}>
  {c.busy?<Loader2 size={16} className="animate-spin"/>:<Plus size={18}/>}</button>;
}
export function ComposerAttachmentTray({control,testId}:{control:ComposerAttachmentControl;testId:string}){
 const c=control;
 return <>{(c.items.length>0||c.dragging||c.error||c.busy||c.imported)&&<div data-testid={testId+'-tray'} className="space-y-1.5 rounded-lg p-1.5" style={{border:'1px solid var(--stroke)',background:c.dragging?'var(--raised)':'transparent'}}>
  {c.dragging&&<div className="text-xs" role="status">{c.L('松开添加到本地附件','Drop to add local attachment')}</div>}
  <div className="flex flex-wrap gap-1.5">{c.items.map(x=><div key={x.id} className="relative flex items-center gap-1.5 max-w-full min-w-0 rounded-lg p-1.5" style={{background:'var(--raised)',border:'1px solid var(--stroke)'}} data-testid={testId+'-item'}>
    {x.preview?<img src={x.preview} alt={x.name} className="w-11 h-11 object-cover rounded shrink-0"/>:x.kind==='image'?<ImageIcon size={20}/>:<FileIcon size={20}/>}
    <span className="min-w-0 text-[11px]"><span className="block truncate max-w-[150px]" title={x.name}>{x.name}</span><small style={{color:'var(--text-dim)'}}>{Math.ceil(x.size/1024)} KB · {c.L('本地','Local')}</small></span>
    {c.kind==='project'&&x.kind!=='text'&&<button type="button" disabled={c.disabled||c.busy} data-testid={testId+'-import'} onClick={()=>void c.importAsset(x.id)} className="vt-hover rounded px-1.5 py-1 text-[10px]">{c.L('导入素材','Import asset')}</button>}
    <button type="button" disabled={c.disabled||c.busy} data-testid={testId+'-remove'} aria-label={c.L('移除附件','Remove attachment')+' '+x.name} onClick={()=>void c.remove(x.id)} className="vt-hover rounded p-1 disabled:opacity-40"><X size={13}/></button>
  </div>)}</div>
  {c.items.length>0&&<p className="text-[11px] leading-relaxed" style={{color:c.ready?'var(--text-dim)':'var(--accent)'}} role="status" data-testid={testId+'-status'}>
    {c.kind==='home'&&c.disabled?c.L('当前请求正在处理；所选附件不会自动用于其他任务。','Current request in progress; selected attachments will not be reused automatically.'):c.localCreative?c.L('作为本机项目素材使用：最多4个、合计20MB。请说明要剪什么；原文件不修改，不自动上传。','Local project inputs: up to 4 files, 20 MB total. Describe the edit; original files stay untouched and are not automatically uploaded.'):c.localMediaOnly?c.L('当前媒体仅用于自动模式本机项目准备；不会发送文件字节。请切到自动模式或移除附件。','Media is only local project intake in Auto mode; file bytes are not uploaded. Switch to Auto or remove attachments.'):c.ready?c.L('所选附件将仅随本轮提交。','Selected attachments will be submitted only with this turn.'):c.L('文件已收取到本地。文本单轮最多12KB；图片/音视频暂未验证模型直接理解，可在项目中导入素材，或移除此附件继续发送。','Attachments are staged locally. This runtime/model has no verified capability for them; choose a compatible model or remove the attachments to send.')}
  </p>}
  {c.imported&&<p role="status" data-testid={testId+'-import-receipt'} className="text-[11px]">{c.imported}</p>}
  {c.error&&<p role="alert" className="text-[11px] break-words" style={{color:'var(--accent)'}}>{c.error}</p>}
 </div>}</>;
}
