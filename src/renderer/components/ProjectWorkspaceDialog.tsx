import { useEffect, useState } from 'react';
import { FolderOpen, X, ChevronDown } from 'lucide-react';
import type { RecentProjectCard } from '../../shared/agentTypes';
import type { ProjectCreateRequest, ProjectRenameRequest, ProjectWorkspaceRef, WorkspaceArtifactIndex } from '../../shared/projectWorkspace';
import { useI18n } from '../i18n';

export type ProjectWorkspaceDialogState =
  | { kind:'create'; mode:'agent'|'edit'; prompt?:string }
  | { kind:'rename'|'details'; card:RecentProjectCard };

export function ProjectWorkspaceDialog({state,onClose,onCreate,onRename}:{state:ProjectWorkspaceDialogState;onClose:()=>void;onCreate:(request:ProjectCreateRequest)=>Promise<void>;onRename:(request:ProjectRenameRequest)=>Promise<void>}) {
  const {L}=useI18n();
  const [name,setName]=useState(state.kind==='create'?(state.prompt??'').replace(/[<>:"/\\|?*\x00-\x1f]/g,' ').trim().slice(0,30):state.card.title);
  const [parent,setParent]=useState('');
  const [ref,setRef]=useState<ProjectWorkspaceRef|null>(null);
  const [artifacts,setArtifacts]=useState<WorkspaceArtifactIndex|null>(null);
  const [detailOpen,setDetailOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    let alive=true;
    const load=async()=>{
      try{
        if(state.kind==='create'){const c=await window.vectrail.getProjectWorkspaceContext();if(alive)setParent(c.defaultParent);}
        else if(state.kind==='details'){
          const next=await window.vectrail.resolveProjectWorkspace(state.card.filePath);if(!alive)return;
          setRef(next);const idx=await window.vectrail.listProjectArtifacts(next.workspaceId);if(alive)setArtifacts(idx);
        }
      }catch(e){if(alive)setError(e instanceof Error?e.message:String(e));}
    };
    void load();return()=>{alive=false;};
  },[state]);
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!busy){e.preventDefault();onClose();}};
    window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);
  },[busy,onClose]);
  const submit=async()=>{
    if(busy||!name.trim())return;
    setBusy(true);setError('');
    try{
      if(state.kind==='create')await onCreate({name,parentPath:parent||undefined});
      else if(state.kind==='rename'&&state.card.workspaceId)await onRename({workspaceId:state.card.workspaceId,name,expectedRevision:state.card.revision});
      else throw Error(L('请刷新项目列表再试。','Refresh the project list and retry.'));
      onClose();
    }catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
  };
  const folderLabels={input:L('输入原件','Input'),assets:L('整理素材','Assets'),output:L('成片','Output'),scripts:L('脚本与分镜','Scripts'),cache:L('缓存','Cache'),temp:L('临时产物','Temp')};
  return <div className="absolute inset-0 z-[90] flex items-center justify-center p-3" style={{background:'rgba(0,0,0,.55)'}} onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)onClose();}}>
    <section role="dialog" aria-modal="true" aria-label={state.kind==='create'?L('新建项目','New project'):state.kind==='rename'?L('重命名项目','Rename project'):L('项目详情','Project details')}
      data-testid="project-workspace-dialog" className="w-full max-w-[460px] rounded-xl shadow-2xl overflow-hidden" style={{background:'var(--sheet)',border:'1px solid var(--stroke)',color:'var(--text)'}}>
      <div className="flex items-center justify-between px-5 py-3" style={{borderBottom:'1px solid var(--stroke)'}}>
        <h2 className="text-[15px] font-semibold">{state.kind==='create'?L('新建项目','New project'):state.kind==='rename'?L('重命名项目','Rename project'):L('项目详情','Project details')}</h2>
        <button type="button" disabled={busy} onClick={onClose} className="vt-hover rounded-md p-1" aria-label={L('关闭','Close')}><X size={17}/></button>
      </div>
      <div className="p-5 space-y-4 max-h-[65vh] overflow-y-auto">
        {state.kind!=='details'&&<form onSubmit={e=>{e.preventDefault();void submit();}} className="space-y-4">
          <label className="block text-[12px]" style={{color:'var(--text-dim)'}}>{L('项目名称','Project name')}
            <input autoFocus data-testid="project-name-input" value={name} maxLength={80} disabled={busy} onChange={e=>setName(e.target.value)}
              placeholder={L('例如：我的下一条视频','e.g. My next video')} className="block mt-1.5 w-full px-3 py-2.5 rounded-lg text-[14px] outline-none" style={{background:'var(--field)',border:'1px solid var(--stroke)',color:'var(--text)'}}/>
          </label>
          {state.kind==='create'?<>
            <div><div className="text-[12px] mb-1.5" style={{color:'var(--text-dim)'}}>{L('保存位置','Save location')}</div><div className="flex items-center gap-2 min-w-0"><span className="flex-1 min-w-0 truncate text-[12px]" title={parent}>{parent||L('正在读取默认位置…','Loading default location…')}</span>
              <button type="button" data-testid="project-choose-parent" className="vt-btn px-2 py-1.5 rounded text-[11px] shrink-0" disabled={busy} onClick={async()=>{try{const p=await window.vectrail.chooseProjectParent();if(p)setParent(p);}catch(e){setError(e instanceof Error?e.message:String(e));}}}>{L('更换','Change')}</button></div></div>
            <button type="button" className="vt-hover rounded flex items-center gap-1.5 text-[11px] p-1" onClick={()=>setDetailOpen(v=>!v)} aria-expanded={detailOpen} style={{color:'var(--text-dim)'}}><ChevronDown size={12}/>{L('工程文件自动归拢','Organize project files automatically')}</button>
            {detailOpen&&<div className="rounded-lg p-2.5 text-[11px] leading-relaxed" style={{background:'var(--raised)',color:'var(--text-dim)'}}><div>project.vectrail</div>{Object.entries(folderLabels).map(([k,v])=><div key={k}>{k[0].toUpperCase()+k.slice(1)} / {v}</div>)}<p className="mt-1">{L('不会复制或移动已有素材。','Existing media is not copied or moved.')}</p></div>}
          </>:<p className="text-[12px]" style={{color:'var(--text-dim)'}}>{L('仅修改项目显示名称，不移动原工程、目录或素材。','Changes only the displayed project name. Files and folders stay where they are.')}</p>}
          {error&&<p role="alert" data-testid="project-workspace-error" className="text-[12px]" style={{color:'#df626d'}}>{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={onClose} className="vt-btn rounded-lg px-3 py-2 text-[12px]">{L('取消','Cancel')}</button>
            <button type="submit" data-testid="project-workspace-submit" disabled={busy||!name.trim()||(state.kind==='create'&&!parent)} className="rounded-lg px-4 py-2 text-[12px] font-semibold disabled:opacity-45" style={{background:'var(--text)',color:'var(--on-text)'}}>{busy?L('处理中…','Working…'):state.kind==='create'?L('创建','Create'):L('保存','Save')}</button>
          </div>
        </form>}
        {state.kind==='details'&&<>
          {error&&<p role="alert" className="text-[12px]" style={{color:'#df626d'}}>{error}</p>}
          <div className="font-semibold text-[14px]">{ref?.displayName??state.card.title}</div>
          <div title={ref?.canonicalProjectPath} className="text-[11px] break-all" style={{color:'var(--text-dim)'}}>{ref?.canonicalProjectPath??state.card.filePath}</div>
          <button type="button" className="vt-btn inline-flex items-center gap-1.5 px-3 py-2 rounded text-[12px]" onClick={()=>void window.vectrail.revealProjectWorkspace(state.card.filePath).catch(e=>setError(String(e)))}><FolderOpen size={14}/>{L('打开项目文件夹','Open project folder')}</button>
          {ref?.managed?<div className="space-y-1" data-testid="project-artifact-summary">
            <div className="text-[12px] font-medium">{L('项目产物','Project artifacts')}</div>
            {Object.entries(folderLabels).map(([k,label])=><div key={k} className="flex justify-between py-1 text-[12px]" style={{borderBottom:'1px solid var(--stroke)',color:'var(--text-dim)'}}><span>{label}</span><span>{artifacts?.files.filter(a=>a.kind===k).length??'–'}</span></div>)}
            {artifacts&&artifacts.files.length>0&&<details className="text-[11px]" style={{color:'var(--text-dim)'}}><summary className="cursor-pointer py-1">{L('查看文件列表','Show files')} ({artifacts.files.length})</summary><div className="max-h-40 overflow-y-auto space-y-1">{artifacts.files.slice(0,100).map(f=><div key={f.path} title={f.path} className="truncate">{f.path}</div>)}</div></details>}
            {artifacts?.truncated&&<p className="text-[11px]" style={{color:'var(--text-dim)'}}>{L('仅显示部分产物。','Only part of the inventory is shown.')}</p>}
            <p className="text-[11px]" style={{color:'var(--text-dim)'}}>{L('缓存和临时产物标为可再生，但不会自动删除。','Cache and temporary artifacts are regenerable, but never automatically deleted.')}</p>
          </div>:ref&&<p className="text-[12px]" style={{color:'var(--text-dim)'}}>{L('这是已有工程。保留原有文件结构，不自动迁移。','Existing project; its original file layout is kept without migration.')}</p>}
        </>}
      </div>
    </section>
  </div>;
}
