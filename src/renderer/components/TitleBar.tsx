import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  PanelTop,
  Blocks,
  CheckCircle2,
  ChevronDown,
  Clock,
  Command,
  Download,
  FolderOpen,
  History,
  Home,
  Languages,
  Loader2,
  Minus,
  MoreHorizontal,
  Moon,
  Plus,
  Redo2,
  Save,
  Settings,
  Sparkles,
  Square,
  Sun,
  Undo2,
  X,
} from 'lucide-react';
import { ActionHistoryEntry, ExportJobInfo, MagicBackend, MagicStage, ReplayCaptureStatus } from '../../shared/types';
import type { WorkspaceMode } from '../../shared/agentTypes';
import { useI18n } from '../i18n';
import { ActionHistoryPopover } from './ActionHistoryPopover';

interface TitleBarProps {
  title: string;
  isDirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  exportsList: ExportJobInfo[];
  mcpRunning: boolean;
  isLightTheme?: boolean;
  workspaceMode?: WorkspaceMode;
  onChangeWorkspaceMode?: (mode: WorkspaceMode) => void;
  magicOpen?: boolean;
  magicBackend?: MagicBackend;
  magicStatus?: { worker: string; stage: MagicStage; status?: string } | null;
  actionHistory?: ActionHistoryEntry[];
  replayCapture?: ReplayCaptureStatus;
  replayBusy?: boolean;
  recentProjects?: string[];
  onNew: () => void;
  onOpen: () => void;
  onOpenRecent?: (filePath: string) => void;
  onClearRecents?: () => void;
  onSave: () => void;
  onSaveAs?: () => void;
  onToggleProfessional?: () => void;
  professionalOpen?: boolean;
  onImport: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onUndoTo?: (index: number) => void;
  onReplayActions?: (from: number, to: number, opts: { record: boolean; importResult: boolean }) => void;
  onOpenMagic: () => void;
  onStopMagic?: () => void;
  onOpenExport: () => void;
  onOpenSettings: () => void;
  onOpenMarketplace?: () => void;
  onOpenCommandPalette?: () => void;
  onToggleLightDark?: () => void;
  onCancelExport: (id: string) => void;
  onShowExportInExplorer?: (file: string) => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  title,
  isDirty,
  canUndo,
  canRedo,
  exportsList,
  mcpRunning,
  isLightTheme = false,
  workspaceMode = 'edit',
  onChangeWorkspaceMode,
  magicOpen = false,
  magicBackend = 'local',
  magicStatus = null,
  actionHistory = [],
  replayCapture = { active: false, frames: 0 },
  replayBusy = false,
  recentProjects = [],
  onNew,
  onOpen,
  onOpenRecent,
  onClearRecents,
  onSave,
  onSaveAs,
  onToggleProfessional,
  professionalOpen = false,
  onImport,
  onUndo,
  onRedo,
  onUndoTo,
  onReplayActions,
  onOpenMagic,
  onStopMagic,
  onOpenExport,
  onOpenSettings,
  onOpenMarketplace,
  onOpenCommandPalette,
  onToggleLightDark,
  onCancelExport,
  onShowExportInExplorer,
}) => {
  const { toggleLocale, L } = useI18n();
  const [exportsOpen, setExportsOpen] = useState(false);
  const [recentsOpen, setRecentsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [utilitiesOpen, setUtilitiesOpen] = useState(false);
  const utilitiesRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!utilitiesOpen) return;
    const outside = (e: MouseEvent) => {
      if (!utilitiesRef.current?.contains(e.target as Node)) setUtilitiesOpen(false);
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setUtilitiesOpen(false); };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', key);
    };
  }, [utilitiesOpen]);
  const [dismissedFinished, setDismissedFinished] = useState(false);
  const activeExport = exportsList.find((j) => j.status === 'running');
  const waitingCount = exportsList.filter((j) => j.status === 'waiting').length;
  const hasFailed = exportsList.some((j) => j.status === 'failed');
  const hasDone = exportsList.some((j) => j.status === 'done');
  const visibleExports = activeExport || (!dismissedFinished && (hasFailed || hasDone));

  const magicActivityText = (() => {
    if (!magicStatus) return '';
    const raw =
      magicStatus.stage === 'editing'
        ? L('正在剪辑', 'Editing')
        : magicStatus.status?.trim() ||
          magicStatus.stage.charAt(0).toUpperCase() + magicStatus.stage.slice(1);
    return raw.length > 38 ? `${raw.slice(0, 37)}…` : raw;
  })();
  const magicModeMeta = (() => {
    switch (magicBackend) {
      case 'claude':
        return { label: 'Claude', dot: '#D97757' };
      case 'codex':
        return { label: 'Codex', dot: '#10A37F' };
      case 'cloud':
        return { label: L('云端 AI', 'Cloud AI'), dot: '#FF6B35' };
      default:
        return { label: L('本地', 'Local'), dot: 'var(--text)' };
    }
  })();
  const btnClass =
    'titlebar-nodrag vt-hover inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] transition-colors';

  // The Agent workspace is intentionally a viewing-and-conversation mode.
  // File operations and advanced actions remain one menu away; the ordinary
  // editor keeps its existing full toolbar.
  if (workspaceMode === 'agent') {
    const menuAction = (
      id: string, label: string, icon: React.ReactNode, run: () => void,
      shortcut?: string, disabled = false,
    ) => (
      <button key={id} type="button" data-testid={id} disabled={disabled}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-left text-[12px] vt-hover disabled:opacity-40"
              onClick={() => { setUtilitiesOpen(false); run(); }}>
        {icon}<span className="min-w-0 flex-1">{label}</span>
        {shortcut && <span className="mono-num shrink-0 text-[10px]" style={{color:'var(--text-dim)'}}>{shortcut}</span>}
      </button>
    );
    const groupLabel = (text: string) => <div className="px-2.5 pt-2 pb-1 text-[10px] font-medium" style={{color:'var(--text-faint)'}}>{text}</div>;
    const divider = <div className="my-1" style={{borderTop:'1px solid var(--stroke)'}}/>;
    return (
      <header role="banner" aria-label={L('沉浸式编辑工具栏','Focused editor title bar')}
              data-testid="titlebar" data-immersive="true"
              className="titlebar-drag grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center px-3 h-10 shrink-0"
              style={{background:'var(--bg)'}}>
        <div className="flex items-center gap-2 min-w-0 titlebar-nodrag justify-self-start">
          <button type="button" onClick={() => onChangeWorkspaceMode?.('home')} data-testid="btn-mode-home"
                  className="vt-hover p-1.5 rounded-md" title={L('返回总 Agent','Back to supervisor')} aria-label={L('返回总 Agent','Back to supervisor')}>
            <ArrowLeft size={16}/>
          </button>
          <div className="relative min-w-0">
            {historyOpen && <ActionHistoryPopover entries={actionHistory}
              captureActive={replayCapture.active} captureFrames={replayCapture.frames} busy={replayBusy}
              onClose={() => setHistoryOpen(false)}
              onUndoTo={(index) => {setHistoryOpen(false);onUndoTo?.(index);}}
              onReplay={(from,to,opts) => {setHistoryOpen(false);onReplayActions?.(from,to,opts);}}/>}
          </div>
        </div>
        <div data-testid="project-title" role="status" className="flex items-center justify-center gap-2 min-w-0 max-w-[35vw] text-[12px]"
             style={{color:'var(--text-dim)'}} title={title}>
          <span className="truncate font-medium" style={{color:'var(--text)'}}>{title}</span>
          {isDirty && <span className="shrink-0 text-[10px]" style={{color:'var(--text-dim)'}} aria-label={L('未保存更改','Unsaved changes')}>
            · {L('未保存','Unsaved')}
          </span>}
        </div>
        <div className="titlebar-nodrag flex items-center justify-self-end gap-1 shrink-0">
          {activeExport && <span className="mono-num text-[10px] mr-1" role="status" style={{color:'var(--text-dim)'}}>{L('导出','Export')} {Math.round(activeExport.progress*100)}%</span>}
          {!activeExport && hasFailed && !dismissedFinished && <AlertTriangle size={13} color="#FF7A6B" aria-label={L('导出失败','Export failed')}/>}
          <div className="relative" ref={utilitiesRef}>
            <button type="button" onClick={() => setUtilitiesOpen((v) => !v)} aria-expanded={utilitiesOpen}
                    data-testid="btn-titlebar-more" title={L('项目与更多操作','Project and more actions')}
                    aria-label={L('项目与更多操作','Project and more actions')}
                    className="vt-hover p-1.5 rounded-md">
              <MoreHorizontal size={18}/>
            </button>
            {utilitiesOpen && <div className="absolute right-0 top-8 z-50 w-[264px] p-1.5 rounded-xl shadow-xl max-h-[calc(100vh-60px)] overflow-y-auto"
                                   style={{background:'var(--sheet)',border:'1px solid var(--sheet-field-stroke)'}} data-testid="immersive-more-menu">
              {groupLabel(L('工程','Project'))}
              {menuAction('btn-new-project',L('新建工程','New project'),<Plus size={14}/>,onNew)}
              {menuAction('btn-open-project',L('打开工程…','Open project…'),<FolderOpen size={14}/>,onOpen)}
              {menuAction('btn-save-project',L('保存工程','Save project'),<Save size={14}/>,onSave,'Ctrl+S')}
              {onSaveAs && menuAction('btn-save-as-project',L('另存为…','Save as…'),<Save size={14}/>,onSaveAs,'Ctrl+Shift+S')}
              {menuAction('btn-import-media',L('导入素材…','Import media…'),<Plus size={14}/>,onImport,'Ctrl+I')}
              {menuAction('btn-export',L('导出视频或工程…','Export video or project…'),<Download size={14}/>,onOpenExport,'Ctrl+E')}
              {exportsList.length>0 && menuAction('btn-export-tasks',L('导出任务','Export tasks'),<Clock size={14}/>,()=>setExportsOpen(true))}
              {divider}{groupLabel(L('编辑','Editing'))}
              {onToggleProfessional && menuAction('btn-agent-toggle-all-panels',professionalOpen?L('收起剪辑工具','Hide editing tools'):L('展开剪辑工具','Show editing tools'),<PanelTop size={14}/>,onToggleProfessional)}
              {onChangeWorkspaceMode && menuAction('btn-mode-edit',L('专业编辑模式','Timeline editor'),<PanelTop size={14}/>,()=>onChangeWorkspaceMode('edit'))}
              {menuAction('btn-undo',L('撤销','Undo'),<Undo2 size={14}/>,onUndo,'Ctrl+Z',!canUndo)}
              {menuAction('btn-redo',L('重做','Redo'),<Redo2 size={14}/>,onRedo,'Ctrl+Shift+Z',!canRedo)}
              {menuAction('btn-action-history',L('操作历史与回放','Action history and replay'),<History size={14}/>,()=>setHistoryOpen(true))}
              {divider}{groupLabel(L('应用','App'))}
              {menuAction('btn-settings',L('设置','Settings'),<Settings size={14}/>,onOpenSettings)}
              {onOpenMarketplace && menuAction('btn-marketplace',L('插件中心','Plugin center'),<Blocks size={14}/>,onOpenMarketplace)}
              {onOpenCommandPalette && menuAction('btn-command-palette',L('命令面板','Command palette'),<Command size={14}/>,onOpenCommandPalette,'Ctrl+Shift+P')}
              {menuAction('btn-locale',L('切换语言 · English','Switch language · 中文'),<Languages size={14}/>,toggleLocale)}
              {onToggleLightDark && menuAction('btn-theme',isLightTheme?L('深色主题','Dark theme'):L('浅色主题','Light theme'),isLightTheme?<Moon size={14}/>:<Sun size={14}/>,onToggleLightDark)}
            </div>}
            {exportsOpen && <div className="absolute right-0 top-8 z-50 w-72 p-2 rounded-xl max-h-72 overflow-y-auto shadow-xl"
                                 style={{background:'var(--sheet)',border:'1px solid var(--sheet-field-stroke)'}}>
              <div className="flex items-center justify-between px-2 py-1 text-[12px] font-medium">
                {L('导出任务','Exports')} <button type="button" onClick={()=>setExportsOpen(false)} className="vt-hover p-1 rounded" title={L('关闭','Close')}><X size={13}/></button>
              </div>
              {exportsList.map(item=><div key={item.id} className="flex items-center gap-2 px-2 py-2 text-[11px]" style={{borderTop:'1px solid var(--stroke)'}}>
                <div className="min-w-0 flex-1"><div className="truncate">{item.file.split(/[\\/]/).pop()}</div>
                  <span style={{color:'var(--text-dim)'}}>{item.status==='running'?Math.round(item.progress*100)+'%':item.error||item.status}</span></div>
                {(item.status==='running'||item.status==='waiting') && <button type="button" onClick={()=>onCancelExport(item.id)} title={L('取消导出','Cancel export')}><X size={13}/></button>}
                {item.status==='done'&&onShowExportInExplorer&&<button type="button" onClick={()=>onShowExportInExplorer(item.file)} title={L('打开文件位置','Show file')}><FolderOpen size={13}/></button>}
              </div>)}
            </div>}
          </div>
          <button type="button" onClick={() => window.vectrail.minimizeWindow()} title={L('最小化','Minimize')} aria-label={L('最小化窗口','Minimize window')} data-testid="btn-win-minimize" className="vt-hover p-1.5 rounded"><Minus size={14}/></button>
          <button type="button" onClick={() => window.vectrail.maximizeWindow()} title={L('最大化或还原','Maximize or restore')} aria-label={L('最大化或还原窗口','Maximize or restore window')} data-testid="btn-win-maximize" className="vt-hover p-1.5 rounded"><Square size={12}/></button>
          <button type="button" onClick={() => window.vectrail.closeWindow()} title={L('关闭','Close')} aria-label={L('关闭窗口','Close window')} data-testid="btn-win-close" className="vt-win-close p-1.5 rounded"><X size={14}/></button>
        </div>
      </header>
    );
  }

  const isHome = workspaceMode === 'home';
  return (
    <header
      role="banner"
      aria-label={L('顶部工具栏', 'Vectrail Title Bar')}
      data-testid="titlebar"
      data-home={isHome || undefined}
      className={isHome
        ? 'titlebar-drag flex justify-between items-center gap-2 px-3 h-10 shrink-0'
        : 'vectrail-titlebar titlebar-drag grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-3 h-10 shrink-0'}
      style={{
        background: 'var(--panel)',
        borderBottom: '1px solid var(--stroke)',
      }}
    >
      <div className="titlebar-primary flex items-center gap-0.5 min-w-0 justify-self-start whitespace-nowrap">
        <span
          className="text-[12px] font-semibold tracking-tight mr-1.5 flex items-center gap-1.5 shrink-0"
          style={{ color: 'var(--text)' }}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 1024 1024"
            fill="none"
            aria-label="Vectrail"
            className="shrink-0"
          >
            <path
              d="M 154 308 L 368 308 Q 390 308 403 330 L 488 477 Q 498 494 498 512 L 498 742 Q 498 764 476 764 L 446 764 Q 426 764 411 748 L 149 479 Q 128 458 128 432 L 128 335 Q 128 308 154 308 Z"
              fill="var(--accent)"
            />
            <path
              transform="translate(1024 0) scale(-1 1)"
              d="M 154 308 L 368 308 Q 390 308 403 330 L 488 477 Q 498 494 498 512 L 498 742 Q 498 764 476 764 L 446 764 Q 426 764 411 748 L 149 479 Q 128 458 128 432 L 128 335 Q 128 308 154 308 Z"
              fill="var(--accent)"
            />
          </svg>
          <span className="titlebar-brand">Vectrail</span>
        </span>
        {!isHome && <>
        <button
          className={btnClass}
          style={{ background: 'transparent', color: 'var(--text-dim)' }}
          onClick={onNew}
          aria-label={L('新建项目', 'New Project')}
          data-testid="btn-new-project"
          title={L('新建项目', 'New Project')}
        >
          <Plus size={13} strokeWidth={1.6}/><span className="titlebar-action-label">{L('新建','New')}</span>
        </button>
        <div className="relative titlebar-nodrag flex items-center">
          <button
            className={btnClass}
            style={{ background: 'transparent', color: 'var(--text-dim)' }}
            onClick={onOpen}
            aria-label={L('打开项目', 'Open Project')}
            data-testid="btn-open-project"
            title={L('打开项目', 'Open Project')}
          >
            <FolderOpen size={13} strokeWidth={1.5}/><span className="titlebar-action-label">{L('打开','Open')}</span>
          </button>
          {recentProjects.length > 0 && onOpenRecent && (
            <button
              className="p-1 rounded vt-hover"
              style={{ color: 'var(--text-faint)' }}
              onClick={() => setRecentsOpen((v) => !v)}
              aria-label={L('最近项目菜单', 'Recent Projects Menu')}
              aria-expanded={recentsOpen}
              aria-haspopup="menu"
              title={L('最近项目', 'Recent Projects')}
            >
              <ChevronDown size={11} />
            </button>
          )}
          {recentsOpen && recentProjects.length > 0 && (
            <div
              role="menu"
              aria-label={L('最近打开的项目', 'Recent Projects')}
              className="absolute left-0 top-8 z-50 w-60 rounded-lg py-1 shadow-2xl text-[11px]"
              style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-field-stroke)' }}
              onMouseLeave={() => setRecentsOpen(false)}
            >
              <div className="px-3 py-1 text-[9.5px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-faint)' }}>
                {L('最近打开', 'Open Recent')}
              </div>
              {recentProjects.map((fp) => {
                const name = fp.split(/[\\/]/).pop() || fp;
                return (
                  <button
                    key={fp}
                    onClick={() => {
                      setRecentsOpen(false);
                      onOpenRecent?.(fp);
                    }}
                    className="w-full text-left px-3 py-1.5 truncate vt-hover"
                    style={{ color: 'var(--text)' }}
                    title={fp}
                  >
                    {name}
                  </button>
                );
              })}
              {onClearRecents && (
                <button
                  onClick={() => {
                    setRecentsOpen(false);
                    onClearRecents();
                  }}
                  className="w-full text-left px-3 py-1.5 text-[10.5px] vt-hover"
                  style={{ color: 'var(--text-dim)', borderTop: '1px solid var(--stroke)' }}
                >
                  {L('清空历史', 'Clear Menu')}
                </button>
              )}
            </div>
          )}
        </div>
        <button
          className={btnClass}
          style={{ background: 'transparent', color: 'var(--text-dim)' }}
          onClick={onSave}
          aria-label={L('保存项目 (Ctrl+S)', 'Save Project (Ctrl+S)')}
          data-testid="btn-save-project"
          title={L('保存项目 (Ctrl+S)', 'Save Project (Ctrl+S)')}
        >
          <Save size={13} strokeWidth={1.5}/><span className="titlebar-action-label">{L('保存','Save')}</span>
        </button>
        <button
          className="titlebar-nodrag vt-btn inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] transition-colors"
          style={{ background: 'var(--button)', color: 'var(--text)' }}
          onClick={onImport}
          aria-label={L('导入媒体 (Ctrl+I)', 'Import Media (Ctrl+I)')}
          data-testid="btn-import-media"
          title={L('导入媒体 (Ctrl+I)', 'Import Media (Ctrl+I)')}
        >
          <Plus size={13} strokeWidth={1.6}/><span className="titlebar-action-label">{L('导入','Import')}</span>
        </button>
        <div className="h-3.5 w-px mx-1" style={{ background: 'var(--stroke)' }} />
        <button
          className={btnClass}
          style={{ color: canUndo ? 'var(--text)' : 'var(--text-faint)' }}
          disabled={!canUndo}
          onClick={onUndo}
          aria-label={L('撤销 (Ctrl+Z)', 'Undo (Ctrl+Z)')}
          data-testid="btn-undo"
          title={L('撤销 (Ctrl+Z)', 'Undo (Ctrl+Z)')}
        >
          <Undo2 size={13} strokeWidth={1.5} />
        </button>
        <button
          className={btnClass}
          style={{ color: canRedo ? 'var(--text)' : 'var(--text-faint)' }}
          disabled={!canRedo}
          onClick={onRedo}
          aria-label={L('重做 (Ctrl+Shift+Z)', 'Redo (Ctrl+Shift+Z)')}
          data-testid="btn-redo"
          title={L('重做 (Ctrl+Shift+Z)', 'Redo (Ctrl+Shift+Z)')}
        >
          <Redo2 size={13} strokeWidth={1.5} />
        </button>
        <div className="relative titlebar-nodrag flex items-center">
          <button
            className={btnClass}
            style={{
              color: historyOpen ? 'var(--text)' : 'var(--text-dim)',
              background: historyOpen ? 'var(--raised)' : 'transparent',
            }}
            onClick={() => setHistoryOpen((v) => !v)}
            onMouseDown={(event) => event.stopPropagation()}
            aria-label={L('操作日志与回放录制', 'Action Log and Replay')}
            aria-expanded={historyOpen}
            data-testid="btn-action-history"
            title={L('操作日志 / 批量撤回 / 回放录制', 'Action log, batch undo & replay recording')}
          >
            <History size={13} strokeWidth={1.5} />
            {replayCapture.active && (
              <span
                className="w-1.5 h-1.5 rounded-full animate-pulse"
                style={{ background: '#FF375F' }}
                title={L('正在录制回放', 'Replay capture running')}
              />
            )}
          </button>
          {historyOpen && (
            <ActionHistoryPopover
              entries={actionHistory}
              captureActive={replayCapture.active}
              captureFrames={replayCapture.frames}
              busy={replayBusy}
              onClose={() => setHistoryOpen(false)}
              onUndoTo={(index) => {
                setHistoryOpen(false);
                onUndoTo?.(index);
              }}
              onReplay={(from, to, opts) => {
                setHistoryOpen(false);
                onReplayActions?.(from, to, opts);
              }}
            />
          )}
        </div>
        </>}
      </div>

      {!isHome && <div className="flex items-center justify-center gap-2 justify-self-center min-w-0">
        {onChangeWorkspaceMode && (
          <div
            role="tablist"
            aria-label={L('工作区模式', 'Workspace Mode')}
            className="titlebar-nodrag inline-flex items-center gap-0.5 p-0.5 rounded-lg shrink-0"
            style={{ background: 'var(--bg)', border: '1px solid var(--stroke)' }}
          >
            {(
              [
                { id: 'home', label: L('主页', 'Home'), icon: <Home size={11} /> },
                { id: 'edit', label: L('剪辑', 'Edit'), icon: null },
                { id: 'agent', label: 'Agent', icon: <Sparkles size={11} /> },
              ] as const
            ).map((m) => {
              const active = workspaceMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`btn-mode-${m.id}`}
                  onClick={() => onChangeWorkspaceMode(m.id)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-semibold transition-colors"
                  style={{
                    background: active ? 'var(--raised)' : 'transparent',
                    color: active ? 'var(--text)' : 'var(--text-dim)',
                    border: active ? '1px solid var(--stroke)' : '1px solid transparent',
                  }}
                >
                  {m.icon}
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>
        )}
        <div
          role="status"
          aria-label={L('当前项目名称', 'Current Project Title')}
          data-testid="project-title"
          className="titlebar-project-name flex items-center gap-1.5 text-[11.5px] font-medium min-w-0 max-w-[180px]"
          style={{ color: 'var(--text-dim)' }}
        >
          <span className="truncate">{title}</span>
          {isDirty && (
            <span
              className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
              style={{ background: 'var(--text-faint)' }}
              aria-label={L('未保存更改', 'Unsaved changes')}
            />
          )}
        </div>
      </div>}

      <div className="titlebar-secondary flex items-center gap-1 justify-self-end whitespace-nowrap shrink-0">
        {visibleExports && (
          <div className="relative titlebar-nodrag">
            <button
              onClick={() => setExportsOpen((v) => !v)}
              aria-label={L('导出任务列表', 'Export Tasks')}
              aria-expanded={exportsOpen}
              className="flex items-center gap-2 px-2.5 py-1 rounded-full text-[11px] transition-colors"
              style={{ background: 'var(--field)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
              title={L('导出任务', 'Exports')}
            >
              {activeExport ? (
                <>
                  <span className="w-16 h-1 rounded-full overflow-hidden" style={{ background: 'var(--well)' }}>
                    <span
                      className="block h-full rounded-full transition-all"
                      style={{ width: `${Math.max(6, Math.round(activeExport.progress * 100))}%`, background: 'var(--accent)' }}
                    />
                  </span>
                  <span className="mono-num text-[10px]">{Math.round(activeExport.progress * 100)}%</span>
                </>
              ) : hasFailed ? (
                <>
                  <AlertTriangle size={12} style={{ color: '#FF7A6B' }} />
                  <span>{L('导出失败', 'Export failed')}</span>
                </>
              ) : (
                <>
                  <CheckCircle2 size={12} style={{ color: '#3DDC97' }} />
                  <span>{L('已导出', 'Exported')}</span>
                </>
              )}
              {waitingCount > 0 && (
                <span className="mono-num text-[10px]" style={{ color: 'var(--text-dim)' }}>
                  +{waitingCount}
                </span>
              )}
            </button>

            {exportsOpen && (
              <div
                className="absolute right-0 top-9 z-50 w-72 rounded-xl shadow-2xl overflow-hidden"
                style={{ background: 'var(--panel)', border: '1px solid var(--stroke)' }}
              >
                <div className="max-h-60 overflow-y-auto divide-y" style={{ borderColor: 'var(--stroke)' }}>
                  {exportsList.map((item) => (
                    <div key={item.id} className="flex items-center gap-2.5 px-3 py-2 text-[11px]">
                      {item.status === 'running' ? (
                        <Loader2 size={13} className="animate-spin shrink-0" style={{ color: 'var(--accent)' }} />
                      ) : item.status === 'waiting' ? (
                        <Clock size={13} className="shrink-0" style={{ color: 'var(--text-dim)' }} />
                      ) : item.status === 'done' ? (
                        <CheckCircle2 size={13} className="shrink-0" style={{ color: '#3DDC97' }} />
                      ) : (
                        <AlertTriangle size={13} className="shrink-0" style={{ color: '#FF7A6B' }} />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium" style={{ color: 'var(--text)' }}>
                          {item.file.split(/[\\/]/).pop() || item.file}
                        </div>
                        <div className="text-[10px] truncate" style={{ color: 'var(--text-faint)' }}>
                          {item.status === 'running'
                            ? `${item.sizeLabel} · ${Math.round(item.progress * 100)}%`
                            : item.status === 'failed'
                            ? item.error || L('失败', 'Failed')
                            : `${item.sizeLabel} · ${item.status}`}
                        </div>
                      </div>
                      {(item.status === 'running' || item.status === 'waiting') && (
                        <button
                          onClick={() => onCancelExport(item.id)}
                          aria-label={L('取消导出', 'Cancel Export')}
                          className="p-1 rounded hover:opacity-80"
                          style={{ color: 'var(--text-dim)' }}
                          title={L('取消', 'Cancel')}
                        >
                          <X size={12} />
                        </button>
                      )}
                      {item.status === 'done' && onShowExportInExplorer && (
                        <button
                          onClick={() => onShowExportInExplorer(item.file)}
                          aria-label={L('在资源管理器中显示', 'Show in Explorer')}
                          className="p-1 rounded hover:opacity-80"
                          style={{ color: 'var(--text-dim)' }}
                          title={L('在资源管理器中显示', 'Show in Explorer')}
                        >
                          <FolderOpen size={12} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                {!activeExport && (
                  <div className="px-3 py-1.5 flex justify-end" style={{ borderTop: '1px solid var(--stroke)' }}>
                    <button
                      onClick={() => {
                        setDismissedFinished(true);
                        setExportsOpen(false);
                      }}
                      className="text-[10px] hover:underline"
                      style={{ color: 'var(--text-dim)' }}
                    >
                      {L('清除', 'Dismiss')}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {magicStatus && (
          <div className="titlebar-nodrag inline-flex items-center gap-1">
            {magicActivityText && isHome && <span role="status" className="text-[11px] truncate max-w-[180px]" style={{color:'var(--text-dim)'}}>{magicActivityText}</span>}
            {magicActivityText && !isHome && (
              <button
                onClick={onOpenMagic}
                className="text-[11px] font-medium px-1.5 truncate max-w-[180px] hover:underline"
                style={{ color: 'var(--text-dim)' }}
                title={L('打开操作面板查看实时过程', 'Open Magic operation panel')}
              >
                {magicActivityText}
              </button>
            )}
            <button
              onClick={() => onStopMagic?.()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10.5px] font-semibold transition-colors"
              style={{
                background: 'var(--button)',
                color: 'var(--text)',
                border: '1px solid var(--stroke)',
              }}
              title={L('停止 AI 剪辑 (Esc)', 'Stop Magic (Esc)')}
            >
              <Square size={8} fill="var(--accent)" stroke="var(--accent)" />
              <span>{L('停止', 'Stop')}</span>
            </button>
          </div>
        )}

        {!isHome && <>
        <button
          data-magic-anchor="magicButton"
          data-testid="btn-magic"
          aria-label={magicOpen ? L('收起 Magic 侧边面板 (Ctrl+K)', 'Collapse Magic Panel (Ctrl+K)') : L('打开 Magic 侧边面板 (Ctrl+K)', 'Open Magic Panel (Ctrl+K)')}
          aria-pressed={magicOpen}
          className="titlebar-nodrag inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors"
          style={{
            background: magicOpen
              ? 'var(--accent)'
              : 'var(--button)',
            color: magicOpen ? '#FFFFFF' : 'var(--text)',
            border: `1px solid ${magicOpen ? 'var(--accent)' : 'var(--stroke)'}`,
          }}
          onClick={onOpenMagic}
          title={`${magicOpen ? L('收起 Magic 侧边面板', 'Collapse Magic Side Panel') : L('打开 Magic 侧边面板', 'Open Magic Side Panel')} · ${magicModeMeta.label}`}
        >
          {magicStatus ? (
            <>
              <Loader2 size={12} className="animate-spin" style={{ color: magicOpen ? '#FFFFFF' : 'var(--accent)' }} />
              <span className="max-w-[72px] truncate">{magicStatus.worker}</span>
            </>
          ) : (
            <>
              <Sparkles size={12} strokeWidth={1.6} style={{ color: magicOpen ? '#FFFFFF' : 'var(--accent)' }} />
              <span className="titlebar-action-label">Magic</span>
            </>
          )}
        </button>

        <button
          className="titlebar-nodrag inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold"
          style={{
            background: 'var(--text)',
            color: 'var(--on-text)',
          }}
          onClick={onOpenExport}
          aria-label={L('导出视频 (Ctrl+E)', 'Export Video (Ctrl+E)')}
          data-testid="btn-export"
          title={L('导出视频 (Ctrl+E)', 'Export (Ctrl+E)')}
        >
          <Download size={12} strokeWidth={1.8} />
          {L('导出', 'Export')}
        </button>

        <div className="relative titlebar-nodrag" ref={utilitiesRef}>
          <button type="button" onClick={() => setUtilitiesOpen((v) => !v)}
                  aria-label={L('更多工具','More tools')} aria-expanded={utilitiesOpen}
                  data-testid="btn-titlebar-more"
                  className={btnClass} style={{color:'var(--text-dim)'}} title={L('更多工具','More tools')}>
            <MoreHorizontal size={15}/>
          </button>
          {utilitiesOpen && (
            <div className="absolute right-0 top-8 z-50 w-52 rounded-lg p-1.5 shadow-xl"
                 style={{background:'var(--sheet)', border:'1px solid var(--sheet-field-stroke)'}}>
              {onOpenCommandPalette && (
                <button type="button" onClick={() => {setUtilitiesOpen(false);onOpenCommandPalette();}}
                        data-testid="btn-command-palette" className="w-full flex items-center gap-2 p-2 rounded text-left text-[12px] vt-hover">
                  <Command size={13}/><span className="flex-1">{L('命令面板','Command palette')}</span><span className="mono-num text-[10px]" style={{color:'var(--text-dim)'}}>Ctrl+Shift+P</span>
                </button>
              )}
              <button type="button" onClick={() => {setUtilitiesOpen(false);toggleLocale();}}
                      data-testid="btn-locale" className="w-full flex items-center gap-2 p-2 rounded text-left text-[12px] vt-hover">
                <Languages size={13}/>{L('切换语言 · English','Switch language · 中文')}
              </button>
              {onToggleLightDark && (
                <button type="button" onClick={() => {setUtilitiesOpen(false);onToggleLightDark();}}
                        data-testid="btn-theme" className="w-full flex items-center gap-2 p-2 rounded text-left text-[12px] vt-hover">
                  {isLightTheme ? <Moon size={13}/> : <Sun size={13}/>}
                  {isLightTheme ? L('深色主题','Dark theme') : L('浅色主题','Light theme')}
                </button>
              )}
            </div>
          )}
        </div>

        {onOpenMarketplace && (
          <button
            className={btnClass}
            style={{ color: 'var(--text-dim)' }}
            onClick={onOpenMarketplace}
            aria-label={L('插件市场', 'Plugin Marketplace')}
            data-testid="btn-marketplace"
            title={L('插件市场（DJI / iPhone / 模板 / 数字人）', 'Plugin Marketplace (DJI / iPhone / Templates / Avatar)')}
          >
            <Blocks size={13} strokeWidth={1.6} />
          </button>
        )}

        <button
          className={btnClass}
          style={{ color: mcpRunning ? 'var(--text)' : 'var(--text-dim)' }}
          onClick={onOpenSettings}
          aria-label={L('设置','Settings')}
          data-testid="btn-settings"
          title={L('设置','Settings')}
        >
          <Settings size={14} strokeWidth={1.5} />
        </button>

        </>}
        <div className="titlebar-nodrag flex items-center ml-1">
          <button
            className="p-1.5 rounded vt-hover transition-colors"
            style={{ color: 'var(--text-dim)' }}
            onClick={() => window.vectrail.minimizeWindow()}
            aria-label={L('最小化窗口', 'Minimize Window')}
            data-testid="btn-win-minimize"
            title={L('最小化', 'Minimize')}
          >
            <Minus size={13} />
          </button>
          <button
            className="p-1.5 rounded vt-hover transition-colors"
            style={{ color: 'var(--text-dim)' }}
            onClick={() => window.vectrail.maximizeWindow()}
            aria-label={L('最大化或还原窗口', 'Maximize Window')}
            data-testid="btn-win-maximize"
            title={L('最大化', 'Maximize')}
          >
            <Square size={11} />
          </button>
          <button
            className="p-1.5 rounded vt-win-close transition-colors"
            style={{ color: 'var(--text-dim)' }}
            onClick={() => window.vectrail.closeWindow()}
            aria-label={L('关闭窗口', 'Close Window')}
            data-testid="btn-win-close"
            title={L('关闭', 'Close')}
          >
            <X size={13} />
          </button>
        </div>
      </div>
    </header>
  );
};

