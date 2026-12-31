import React, { useMemo, useState } from 'react';
import {
  Blocks,
  ChevronDown,
  Clapperboard,
  Compass,
  Film,
  FolderKanban,
  FolderOpen,
  Home,
  Image as ImageIcon,
  Music,
  Paperclip,
  Plus,
  Send,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AgentAttachment,
  AgentProviderId,
  AgentProviderStatus,
  RecentProjectCard,
} from '../../shared/agentTypes';
import { pluginStateLabel } from '../../shared/pluginLifecycle';
import type { PluginSummary } from '../../shared/djiTypes';
import { EDITING_TEMPLATES } from '../../shared/editingTemplates';
import { allProviderMeta } from '../../shared/agentRuntimes';
import { formatTimecode, projectDuration } from '../../shared/project';
import type { Project } from '../../shared/types';
import { useI18n } from '../i18n';
import { listResourcePresets, resourceCategories, resourcePresets, type ResourceCategory, type ResourcePreset } from './resourceCatalog';

type HomeSection = 'home' | 'projects' | 'explore' | 'assets' | 'plugins';

interface WorkspaceHomeProps {
  project: Project;
  projectTitle: string;
  projectFilePath?: string;
  isDirty: boolean;
  missingAssetIds?: string[];
  thumbs: Record<string, string[]>;
  recentCards: RecentProjectCard[];
  plugins?: PluginSummary[];
  provider: AgentProviderId;
  providerStatuses: Partial<Record<AgentProviderId, AgentProviderStatus>>;
  selectedModel: string;
  selectedEffort: string;
  onChangeProvider: (p: AgentProviderId) => void;
  onChangeModel: (m: string) => void;
  onChangeEffort: (e: string) => void;
  onStartAgentTask: (
    prompt: string,
    target: 'current' | 'new' | string,
    attachments: AgentAttachment[]
  ) => void;
  onEnterProject: (mode: 'edit' | 'agent') => void;
  onNewProject: (enterMode?: 'edit' | 'agent') => void;
  onOpenProjectDialog: () => void;
  onOpenProjectPath: (filePath: string, enterMode?: 'edit' | 'agent') => void;
  onImportMedia: () => void;
  onRelinkAsset?: (assetId: string) => void;
  connectorEnabled?: boolean;
  onOpenPluginCenter?: () => void;
  onTogglePlugin?: (pluginId: string, enabled: boolean) => void;
  onOpenPluginAction?: (pluginId: string) => void;
  onOpenMarketplace: () => void;
  onOpenSettings: () => void;
  onApplyTemplatePrompt: (prompt: string) => void;
  onPreviewResource?: (preset: ResourcePreset) => void;
}

function formatUpdatedAt(ts: number, zh: boolean): string {
  if (!ts) return zh ? '本地工程' : 'Local project';
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

export const WorkspaceHome: React.FC<WorkspaceHomeProps> = ({
  project,
  projectTitle,
  projectFilePath,
  isDirty,
  missingAssetIds = [],
  thumbs,
  recentCards,
  plugins = [],
  provider,
  providerStatuses,
  selectedModel,
  selectedEffort,
  onChangeProvider,
  onChangeModel,
  onChangeEffort,
  onStartAgentTask,
  onEnterProject,
  onNewProject,
  onOpenProjectDialog,
  onOpenProjectPath,
  onImportMedia,
  onRelinkAsset,
  connectorEnabled = true,
  onOpenPluginCenter,
  onTogglePlugin,
  onOpenPluginAction,
  onOpenMarketplace,
  onOpenSettings,
  onApplyTemplatePrompt,
  onPreviewResource,
}) => {
  const { locale, L } = useI18n();
  const [section, setSection] = useState<HomeSection>('home');
  const [taskPrompt, setTaskPrompt] = useState('');
  const [targetProject, setTargetProject] = useState<'current' | 'new' | string>('current');
  const [attachments, setAttachments] = useState<AgentAttachment[]>([]);
  const [attachOpen, setAttachOpen] = useState(false);
  const [modelConfigOpen, setModelConfigOpen] = useState(false);
  const [resourceLimit, setResourceLimit] = useState(24);
  const [resCategory, setResCategory] = useState<ResourceCategory | 'all'>('all');
  const [resQuery, setResQuery] = useState('');

  const filteredResources = useMemo(
    () => listResourcePresets({ category: resCategory === 'all' ? undefined : resCategory, query: resQuery }),
    [resCategory, resQuery]
  );

  const curDuration = useMemo(() => projectDuration(project), [project]);
  const status = providerStatuses[provider];
  const models = status?.models ?? [];
  const providerLabel = provider === 'cloud' ? L('内置 Agent（API）','Built-in Agent (API)') : allProviderMeta().find((p) => p.id === provider)?.label ?? provider;
  const modelLabel = models.find((m) => m.id === selectedModel)?.displayName ?? (selectedModel || status?.currentModel || L('默认模型', 'Default model'));
  const incompatibleAttachments = targetProject !== 'current' && attachments.length > 0;
  const canStartTask = !incompatibleAttachments && Boolean(taskPrompt.trim() || attachments.length);

  const navItems: Array<{ id: HomeSection; label: string; icon: React.ReactNode }> = [
    { id: 'home', label: L('首页', 'Home'), icon: <Home size={16} /> },
    { id: 'projects', label: L('项目', 'Projects'), icon: <FolderKanban size={16} /> },
    { id: 'explore', label: L('素材库', 'Resources'), icon: <Compass size={16} /> },
  ];

  const handleLaunchTask = () => {
    if (!canStartTask) return;
    const text = taskPrompt.trim();
    const atts = attachments;
    setTaskPrompt('');
    setAttachments([]);
    onStartAgentTask(text, targetProject, atts);
  };

  const renderProjectCard = (card: {
    key: string;
    title: string;
    subtitle: string;
    width: number;
    height: number;
    fps: number;
    duration: number;
    clipCount: number;
    assetCount: number;
    isCurrent?: boolean;
    onOpenAgent: () => void;
    onOpenEdit: () => void;
  }) => {
    const firstThumb = card.isCurrent
      ? project.assets.map((a) => thumbs[a.id]?.[0]).find(Boolean)
      : undefined;
    return (
      <article
        key={card.key}
        data-testid={`home-project-card-${card.key}`}
        className="group rounded-xl overflow-hidden transition-colors flex flex-col"
        style={{ background: 'var(--raised)', border: '1px solid var(--stroke)' }}
      >
        <button
          type="button"
          onClick={card.onOpenAgent}
          aria-label={L(`打开 ${card.title}`, `Open ${card.title}`)}
          className="aspect-video w-full relative overflow-hidden flex items-center justify-center"
          style={{ background: 'var(--bg)', borderBottom: '1px solid var(--stroke)' }}
        >
          {firstThumb ? (
            <img src={firstThumb} alt={card.title} className="w-full h-full object-cover opacity-90 group-hover:scale-[1.02] transition-transform" />
          ) : (
            <div className="flex flex-col items-center gap-1.5" style={{ color: 'var(--text-faint)' }}>
              <Film size={20} strokeWidth={1.5} />
              <span className="mono-num text-[10px]">
                {card.width}×{card.height} · {card.fps}fps
              </span>
            </div>
          )}
          {card.isCurrent && (
            <div className="absolute top-2 left-2 px-2 py-0.5 rounded text-[10px] font-medium"
                 style={{ background: 'var(--panel)', color: 'var(--text-dim)' }}>
              {L('当前工程', 'Active')}
            </div>
          )}
          <div
            className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded text-[9.5px] mono-num"
            style={{ background: 'var(--panel)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
          >
            {formatTimecode(card.duration, card.fps)}
          </div>
        </button>
        <div className="p-3 flex items-center justify-between gap-2">
          <button type="button" onClick={card.onOpenAgent} className="text-left flex-1 min-w-0 rounded-sm" title={card.title}>
            <div className="text-[13px] font-semibold truncate" style={{ color: 'var(--text)' }}>{card.title}</div>
            <div className="text-[11px] truncate mt-1" style={{ color: 'var(--text-dim)' }}>
              {card.subtitle} · {card.clipCount} {L('片段','clips')} · {card.assetCount} {L('素材','media')}
            </div>
          </button>
          <button type="button" onClick={card.onOpenEdit}
                  className="vt-hover inline-flex items-center gap-1 shrink-0 p-2 rounded-md text-[11px]"
                  style={{color:'var(--text-dim)'}} title={L('直接打开时间线编辑','Open in timeline editor')}>
            <Clapperboard size={13}/><span>{L('剪辑','Edit')}</span>
          </button>
        </div>
      </article>
    );
  };

  return (
    <div
      data-testid="workspace-home"
      className="flex-1 flex min-h-0 overflow-hidden"
      style={{ background: 'var(--bg)', color: 'var(--text)' }}
    >
      {/* Left Quiet Navigation */}
      <aside
        data-testid="home-sidebar"
        className="w-[180px] xl:w-[196px] shrink-0 flex flex-col justify-between p-3 xl:p-4 min-h-0"
        style={{ background: 'var(--panel)', borderRight: '1px solid var(--stroke)' }}
      >
        <div className="space-y-4 min-h-0 flex flex-1 flex-col">
          <div className="space-y-1 shrink-0">
            {navItems.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  data-testid={`home-nav-${item.id}`}
                  aria-current={active ? "page" : undefined}
                  className="w-full flex items-center gap-3 px-3 py-2.5 min-h-[36px] rounded-lg text-[14px] font-medium transition-colors"
                  style={{
                    background: active ? 'var(--raised)' : 'transparent',
                    color: active ? 'var(--text)' : 'var(--text-dim)',
                    border: active ? '1px solid var(--stroke)' : '1px solid transparent',
                  }}
                >
                  <span style={{ color: active ? 'var(--accent)' : 'var(--text-dim)' }}>{item.icon}</span>
                  <span>{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setSection('plugins')}
              data-testid="home-nav-plugins"
              className="w-full flex items-center gap-3 px-3 py-2.5 min-h-[36px] rounded-lg text-[14px] font-medium vt-hover"
              style={{
                background: section === 'plugins' ? 'var(--raised)' : 'transparent',
                color: section === 'plugins' ? 'var(--text)' : 'var(--text-dim)',
                border: section === 'plugins' ? '1px solid var(--stroke)' : '1px solid transparent',
              }}
            >
              <Blocks size={16} style={{ color: section === 'plugins' ? 'var(--accent)' : 'var(--text-dim)' }} />
              <span>{L('插件', 'Plugins')}</span>
            </button>
          </div>
          <div className="pt-2" style={{borderTop:'1px solid var(--stroke)'}}>
            <div className="px-3 py-1.5 text-[11.5px] font-medium truncate" style={{color:'var(--text-faint)'}} title={projectTitle}>
              {L('当前工程','Current project')} · {projectTitle}
            </div>
            <button type="button" onClick={() => setSection('assets')} data-testid="home-nav-assets"
                    aria-current={section === 'assets' ? 'page' : undefined}
                    className="w-full flex items-center gap-3 px-3 py-2.5 min-h-[36px] rounded-lg text-[14px] font-medium vt-hover"
                    style={{background: section === 'assets' ? 'var(--raised)' : 'transparent',color: section === 'assets' ? 'var(--text)' : 'var(--text-dim)'}}>
              <Film size={16}/><span className="flex-1 text-left">{L('项目媒体','Project Media')}</span>
              <span className="mono-num text-[11px]">{project.assets.length}</span>
            </button>

          </div>

          <div className="pt-2 flex-1 min-h-0 flex flex-col" style={{ borderTop: '1px solid var(--stroke)' }}>
            <div className="px-3 py-1.5 text-[11.5px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-faint)' }}>
              {L('最近项目', 'Recent Projects')}
            </div>
            <div className="flex-1 overflow-y-auto space-y-0.5 mt-1">
              {recentCards.length === 0 ? (
                <div className="px-3 py-2 text-[12px]" style={{ color: 'var(--text-faint)' }}>
                  {L('暂无最近项目', 'No recent projects')}
                </div>
              ) : (
                recentCards.slice(0, 8).map((rc) => (
                  <button
                    key={rc.filePath}
                    type="button"
                    onClick={() => onOpenProjectPath(rc.filePath, 'agent')}
                    className="w-full text-left px-3 py-2 rounded-lg text-[13px] truncate vt-hover"
                    style={{ color: 'var(--text-dim)' }}
                    title={rc.filePath}
                  >
                    {rc.title}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="space-y-2 shrink-0 pt-2">
            <button
              type="button"
              onClick={onOpenSettings}
              data-testid="home-nav-settings"
              className="w-full flex items-center gap-3 px-3 py-2.5 min-h-[36px] rounded-lg text-[14px] font-medium vt-hover"
              style={{ color: 'var(--text-dim)' }}
            >
              <Settings size={16} />
              <span>{L('设置', 'Settings')}</span>
            </button>
        <button
          type="button"
          onClick={() => onNewProject('agent')}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[36px] rounded-lg text-[13px] font-semibold shrink-0"
          style={{ background: 'var(--text)', color: 'var(--on-text)' }}
        >
          <Plus size={15} />
          <span>{L('新建剪辑工程', 'New Project')}</span>
        </button>
        </div>
      </aside>

      {/* Right Spacious Canvas */}
      <main className="flex-1 min-w-0 overflow-y-auto px-8 py-7">
        <div className="max-w-5xl mx-auto space-y-8">
          {section === 'home' && (
            <>
              {/* ToonFlow + OpenDesign Inspired Central Task Input */}
              <section className="w-full max-w-[704px] 2xl:max-w-[740px] mx-auto space-y-5 pt-3">
                <div className="text-center space-y-2">
                  <h1 className="text-[29px] xl:text-[31px] font-semibold tracking-tight" style={{ color: 'var(--text)' }}>
                    {L('今天想剪辑什么视频？', 'What would you like to edit today?')}
                  </h1>
                  <p className="text-[13px] xl:text-[14px]" style={{ color: 'var(--text-dim)' }}>
                    {L(
                      '描述想要的效果，在时间线中实时预览与调整。',
                      'Describe the edit, then preview and refine it on the timeline.'
                    )}
                  </p>
                </div>

                <div
                  data-testid="home-task-composer"
                  className="rounded-2xl p-4 xl:p-5 space-y-3 shadow-sm relative"
                  style={{ background: 'var(--raised)', border: '1px solid var(--stroke)' }}
                >
                  {attachments.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {attachments.map((att, idx) => (
                        <span
                          key={`${att.kind}-${att.id ?? idx}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px]"
                          style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                        >
                          @{att.label}
                          <button type="button" title={L('移除附件','Remove attachment')}
                                  aria-label={L(`移除 ${att.label}`,`Remove ${att.label}`)}
                                  className="vt-hover p-0.5 rounded"
                                  onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}><X size={10}/></button>
                        </span>
                      ))}
                    </div>
                  )}

                  {incompatibleAttachments && <p role="alert" className="text-[11px]" style={{color:'var(--accent)'}}>
                    {L('附件属于当前工程。请移除附件或选择当前工程。','Attachments belong to the current project. Remove them or select the current project.')}
                  </p>}
                  <textarea
                    rows={4}
                    value={taskPrompt}
                    onChange={(e) => setTaskPrompt(e.target.value)}
                    data-testid="home-task-input"
                    placeholder={L(
                      '例如：把素材按鼓点粗剪到 20 秒，加上标题开场与温暖胶片色调…',
                      'e.g. Cut my clips to the beat for 20s, add an opening title, and apply a warm film grade...'
                    )}
                    className="w-full min-h-[100px] xl:min-h-[112px] bg-transparent text-[15px] xl:text-[16px] outline-none resize-none leading-relaxed"
                    style={{ color: 'var(--text)' }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        handleLaunchTask();
                      }
                    }}
                  />

                  <div className="flex items-center justify-between gap-2.5 pt-3" style={{ borderTop: '1px solid var(--stroke)' }}>
                    <div className="flex items-center gap-2 flex-wrap min-w-0 flex-1">
                      <select
                        value={targetProject}
                        onChange={(e) => { setTargetProject(e.target.value); setAttachOpen(false); }}
                        data-testid="home-target-project"
                        className="px-2.5 py-1.5 min-h-[32px] rounded-lg text-[12px] outline-none max-w-[154px]"
                        style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                      >
                        <option value="current">
                          {L('当前工程：', 'Current: ')}
                          {projectTitle}
                        </option>
                        <option value="new">{L('+ 新建空白工程', '+ New Empty Project')}</option>
                        {recentCards.map((rc) => (
                          <option key={rc.filePath} value={rc.filePath}>
                            {rc.title}
                          </option>
                        ))}
                      </select>

                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setAttachOpen((v) => !v)}
                          disabled={targetProject !== 'current'}
                          title={targetProject !== 'current' ? L('打开目标工程后可引用其素材','Open the target project to attach its media') : L('引用当前工程素材','Attach current project media')}
                          className="disabled:opacity-40 vt-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[32px] rounded-lg text-[12px]"
                          style={{ background: 'var(--field)', color: 'var(--text-dim)', border: '1px solid var(--stroke)' }}
                        >
                          <Paperclip size={14} />
                          <span>{L('素材附件', 'Attach Media')}</span>
                        </button>
                        {attachOpen && (
                          <div
                            className="absolute left-0 top-full mt-1 z-40 w-56 rounded-xl p-1.5 shadow-2xl space-y-0.5 max-h-56 overflow-y-auto"
                            style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-field-stroke)' }}
                          >
                            {project.assets.map((a) => (
                              <button
                                key={a.id}
                                type="button"
                                onClick={() => {
                                  setAttachments((prev) => prev.some((att) => att.kind === 'asset' && att.id === a.id) ? prev : [...prev, { kind: 'asset', id: a.id, label: a.name }]);
                                  setAttachOpen(false);
                                }}
                                className="w-full text-left px-2 py-1 rounded text-[11px] truncate vt-hover"
                                style={{ color: 'var(--text)' }}
                              >
                                {a.name}
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => {
                                setAttachOpen(false);
                                onImportMedia();
                              }}
                              className="w-full text-left px-2 py-1 rounded text-[11px] font-medium vt-hover"
                              style={{ color: 'var(--accent)' }}
                            >
                              + {L('导入本地视频/音频...', 'Import Media Files...')}
                            </button>
                          </div>
                        )}
                      </div>

                      <button type="button" onClick={() => setModelConfigOpen((v) => !v)}
                        aria-expanded={modelConfigOpen}
                        className="vt-hover inline-flex items-center gap-1.5 px-2 py-1.5 min-h-[32px] rounded-lg text-[12px] min-w-0 max-w-full"
                        style={{color:'var(--text-dim)'}}
                        title={L('选择供应商、模型与思考深度','Choose provider, model and effort')}>
                        <span className="truncate max-w-[220px]">{providerLabel} · {modelLabel}</span>
                        <ChevronDown size={14} className="shrink-0"/>
                      </button>
                    </div>
                    <button type="button" onClick={handleLaunchTask}
                      disabled={!canStartTask} data-testid="btn-home-start-agent"
                      className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[36px] rounded-lg text-[13px] font-semibold shrink-0 disabled:opacity-40"
                      style={{ background: 'var(--accent)', color: '#FFFFFF' }}>
                      <Send size={14}/><span>{L('开始剪辑','Start Editing')}</span>
                    </button>
                  </div>
                  {modelConfigOpen && (
                    <div className="flex flex-wrap items-center gap-2 pt-3" style={{borderTop:'1px solid var(--stroke)'}}>
                      <select
                        aria-label={L('模型供应商','Model provider')}
                        value={provider}
                        onChange={(e) => onChangeProvider(e.target.value as AgentProviderId)}
                        className="px-2 py-1 rounded-lg text-[11px] outline-none"
                        style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                      >
                        {(connectorEnabled ? allProviderMeta() : allProviderMeta().filter((p) => p.id === 'cloud' || p.id === 'local')).map((p) => {
                          const avail = providerStatuses[p.id]?.availability;
                          const suffix =
                            avail === 'missing' ? L(' (未安装)', ' (not installed)') : avail === 'installed' ? L(' (已安装)', ' (installed)') : avail === 'available' ? ' ✓' : '';
                          return (
                            <option key={p.id} value={p.id}>
                              {p.id === 'cloud' ? L('内置 Agent（API）','Built-in Agent (API)') : p.label}
                              {suffix}
                            </option>
                          );
                        })}
                      </select>

                      {!connectorEnabled && onOpenPluginCenter && (
                        <button
                          type="button"
                          onClick={onOpenPluginCenter}
                          data-testid="home-enable-agent-connector"
                          className="px-2 py-1 rounded-lg text-[10.5px] font-semibold shrink-0"
                          style={{ background: 'var(--accent)', color: '#FFFFFF' }}
                        >
                          {L('启用 Agent 插件', 'Enable Agent plugin')}
                        </button>
                      )}

                      <select
                        aria-label={L('模型','Model')}
                        value={selectedModel}
                        onChange={(e) => onChangeModel(e.target.value)}
                        className="px-2 py-1 rounded-lg text-[11px] outline-none max-w-[120px]"
                        style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                      >
                        <option value="">
                          {status?.currentModel
                            ? `${L('默认', 'Default')} (${status.currentModel})`
                            : L('默认模型', 'Default model')}
                        </option>
                        {models
                          .filter((m) => m.id)
                          .map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.displayName}
                            </option>
                          ))}
                      </select>

                      {allProviderMeta().find((p) => p.id === provider)?.turnSupport === 'native' && (
                        <select
                          value={selectedEffort}
                          onChange={(e) => onChangeEffort(e.target.value)}
                          className="px-2 py-1 rounded-lg text-[11px] outline-none"
                          style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                        >
                          <option value="">{L('默认思考', 'Default Effort')}</option>
                          <option value="low">{L('低', 'Low')}</option>
                          <option value="medium">{L('中', 'Medium')}</option>
                          <option value="high">{L('高', 'High')}</option>
                        </select>
                      )}
                    </div>
                  )}
                </div>
              </section>

              {/* Recent & Current Projects Grid */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-[13px] font-semibold" style={{ color: 'var(--text)' }}>
                    {L('最近工程', 'Recent Projects')}
                  </h2>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onOpenProjectDialog}
                      className="vt-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px]"
                      style={{ background: 'var(--raised)', color: 'var(--text-dim)', border: '1px solid var(--stroke)' }}
                    >
                      <FolderOpen size={12} />
                      <span>{L('打开工程...', 'Open File...')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onEnterProject('edit')}
                      className="vt-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px]"
                      style={{ background: 'var(--raised)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                    >
                      <span>{L('打开时间线','Open Timeline')}</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {renderProjectCard({
                    key: 'current',
                    title: `${projectTitle}${isDirty ? ' *' : ''}`,
                    subtitle: projectFilePath ? projectFilePath.split(/[\\/]/).pop() || projectTitle : L('当前会话工程', 'Current workspace'),
                    width: project.width,
                    height: project.height,
                    fps: project.fps,
                    duration: curDuration,
                    clipCount: project.clips.length,
                    assetCount: project.assets.length,
                    isCurrent: true,
                    onOpenAgent: () => onEnterProject('agent'),
                    onOpenEdit: () => onEnterProject('edit'),
                  })}

                  {recentCards
                    .filter((rc) => rc.filePath !== projectFilePath)
                    .map((rc) =>
                      renderProjectCard({
                        key: rc.filePath,
                        title: rc.title,
                        subtitle: formatUpdatedAt(rc.updatedAt, locale === 'zh'),
                        width: rc.width,
                        height: rc.height,
                        fps: rc.fps,
                        duration: rc.duration,
                        clipCount: rc.clipCount,
                        assetCount: rc.assetCount,
                        onOpenAgent: () => onOpenProjectPath(rc.filePath, 'agent'),
                        onOpenEdit: () => onOpenProjectPath(rc.filePath, 'edit'),
                      })
                    )}
                </div>
              </section>
            </>
          )}

          {section === 'projects' && (
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-semibold">{L('全部工程', 'All Projects')}</h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onOpenProjectDialog}
                    className="vt-btn inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11.5px]"
                    style={{ background: 'var(--raised)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                  >
                    <FolderOpen size={13} />
                    <span>{L('打开 .vectrail', 'Open .vectrail')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNewProject('agent')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11.5px] font-semibold"
                    style={{ background: 'var(--accent)', color: '#FFFFFF' }}
                  >
                    <Plus size={13} />
                    <span>{L('新建工程', 'New Project')}</span>
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {renderProjectCard({
                  key: 'current-all',
                  title: `${projectTitle}${isDirty ? ' *' : ''}`,
                  subtitle: L('当前工程', 'Current workspace'),
                  width: project.width,
                  height: project.height,
                  fps: project.fps,
                  duration: curDuration,
                  clipCount: project.clips.length,
                  assetCount: project.assets.length,
                  isCurrent: true,
                  onOpenAgent: () => onEnterProject('agent'),
                  onOpenEdit: () => onEnterProject('edit'),
                })}
                {recentCards
                  .filter((rc) => rc.filePath !== projectFilePath)
                  .map((rc) =>
                    renderProjectCard({
                      key: rc.filePath,
                      title: rc.title,
                      subtitle: formatUpdatedAt(rc.updatedAt, locale === 'zh'),
                      width: rc.width,
                      height: rc.height,
                      fps: rc.fps,
                      duration: rc.duration,
                      clipCount: rc.clipCount,
                      assetCount: rc.assetCount,
                      onOpenAgent: () => onOpenProjectPath(rc.filePath, 'agent'),
                      onOpenEdit: () => onOpenProjectPath(rc.filePath, 'edit'),
                    })
                  )}
              </div>
            </section>
          )}

          {section === 'explore' && (
            <section className="space-y-5">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <h2 className="text-[15px] font-semibold">{L(`素材库（${resourcePresets.length}）`, `Resource Library (${resourcePresets.length})`)}</h2>
                  <p className="text-[11.5px] mt-1" style={{ color: 'var(--text-dim)' }}>
                    {L('预览并套用字幕、转场、动效与版式。','Preview and apply titles, transitions, motion and layouts.')}
                  </p>
                </div>
                <input
                  value={resQuery}
                  onChange={(e) => { setResQuery(e.target.value); setResourceLimit(24); }}
                  placeholder={L('搜索资源名称或样式…', 'Search resources…')}
                  className="px-2.5 py-1 rounded-lg text-[11.5px] outline-none w-52"
                  style={{ background: 'var(--raised)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => { setResCategory('all'); setResourceLimit(24); }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-medium"
                  style={{
                    background: resCategory === 'all' ? 'var(--raised)' : 'transparent',
                    color: resCategory === 'all' ? 'var(--accent)' : 'var(--text-dim)',
                    border: '1px solid var(--stroke)',
                  }}
                >
                  {L('全部', 'All')} ({resourcePresets.length})
                </button>
                {resourceCategories.map(([id, zh, en]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => { setResCategory(id); setResourceLimit(24); }}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-medium"
                    style={{
                      background: resCategory === id ? 'var(--raised)' : 'transparent',
                      color: resCategory === id ? 'var(--accent)' : 'var(--text-dim)',
                      border: '1px solid var(--stroke)',
                    }}
                  >
                    {L(zh, en)}
                  </button>
                ))}
              </div>
              {!resQuery.trim() && resCategory === 'all' && <div className="space-y-2">
                <h3 className="text-[13px] font-semibold">{L('快速创作模板','Quick-start Templates')}</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {EDITING_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => onApplyTemplatePrompt(locale === 'zh' ? tpl.promptZh : tpl.prompt)}
                    className="text-left p-3.5 rounded-xl space-y-1.5 vt-hover transition-colors"
                    style={{ background: 'var(--raised)', border: '1px solid var(--stroke)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold" style={{ color: 'var(--text)' }}>
                        {locale === 'zh' ? tpl.nameZh : tpl.name}
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[9.5px] mono-num" style={{ background: 'var(--field)', color: 'var(--text-dim)' }}>
                        {tpl.aspect} · {tpl.targetSeconds}s
                      </span>
                    </div>
                    <div className="text-[11px] line-clamp-2" style={{ color: 'var(--text-dim)' }}>
                      {locale === 'zh' ? tpl.descriptionZh : tpl.description}
                    </div>
                  </button>
                ))}
                </div>
              </div>}
              <div className="space-y-2">
                <h3 className="text-[12.5px] font-semibold" style={{ color: 'var(--text-dim)' }}>
                  {L(`原生动效与剪辑资源包 (${filteredResources.length})`, `Native Motion & Resource Presets (${filteredResources.length})`)}
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                  {filteredResources.slice(0, resourceLimit).map((preset) => (
                    <div
                      key={preset.id}
                      className="text-left p-3 rounded-xl space-y-2 flex flex-col justify-between"
                      style={{ background: 'var(--raised)', border: '1px solid var(--stroke)' }}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-[11.5px] font-medium" style={{ color: 'var(--text)' }}>
                          <Sparkles size={11} style={{ color: 'var(--accent)' }} className="shrink-0" />
                          <span className="truncate">{locale === 'zh' ? preset.titleZh : preset.titleEn}</span>
                        </div>
                        <div className="text-[10px] line-clamp-2" style={{ color: 'var(--text-faint)' }}>
                          {preset.category}{preset.tags ? ` · ${preset.tags}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 pt-1">
                        {onPreviewResource && (
                          <button
                            type="button"
                            onClick={() => onPreviewResource(preset)}
                            className="flex-1 px-2 py-1 rounded text-[10.5px] font-semibold"
                            style={{ background: 'var(--accent)', color: '#FFFFFF' }}
                          >
                            {L('实时预览', 'Live Preview')}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            onApplyTemplatePrompt(
                              locale === 'zh'
                                ? `在时间线应用剪辑资源「${preset.titleZh}」(${preset.id})`
                                : `Apply editing resource "${preset.titleEn}" (${preset.id}) to the timeline`
                            )
                          }
                          className="vt-btn px-2 py-1 rounded text-[10.5px]"
                          style={{ background: 'var(--button)', color: 'var(--text)' }}
                        >
                          Agent
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                {filteredResources.length === 0 && (
                  <div className="py-12 text-center text-[13px]" style={{color:'var(--text-dim)'}}>
                    {L('没有匹配的素材，试试其他关键词或分类。','No matching resources. Try another search or category.')}
                  </div>
                )}
                {filteredResources.length > resourceLimit && (
                  <div className="flex justify-center pt-3">
                    <button type="button" onClick={() => setResourceLimit((n) => n + 24)}
                            className="vt-btn px-4 py-2 rounded-md text-[12px]"
                            style={{background:'var(--button)', color:'var(--text)'}}>
                      {L(`显示更多 · ${filteredResources.length - resourceLimit} 项`,`Show more · ${filteredResources.length - resourceLimit} remaining`)}
                    </button>
                  </div>
                )}
              </div>
            </section>
          )}

          {section === 'plugins' && (
            <section className="space-y-4" data-testid="home-plugins-section">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-[15px] font-semibold">{L('插件','Plugins')}</h2>
                  <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-dim)' }}>
                    {L('使用工具，或到插件中心管理安装与权限。','Open tools, or manage installation and permissions in the plugin center.')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenMarketplace}
                  className="vt-btn px-3 py-1.5 rounded-lg text-[11px] font-medium"
                  style={{ background: 'var(--raised)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                >
                  {L('插件中心','Plugin Center')}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {plugins.map((pl) => (
                  <div
                    key={pl.id}
                    className="p-3.5 rounded-xl space-y-2.5 flex flex-col justify-between"
                    style={{ background: 'var(--raised)', border: '1px solid var(--stroke)' }}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12.5px] font-semibold truncate">{locale === 'zh' ? pl.nameZh : pl.name}</span>
                        <span
                          className="px-1.5 py-0.5 rounded text-[9.5px] font-semibold shrink-0"
                          style={{
                            background: pl.enabled ? 'transparent' : 'var(--field)',
                            color: pl.enabled ? 'var(--text-dim)' : 'var(--text-faint)',
                          }}
                        >
                          {L(...pluginStateLabel(pl))}
                        </span>
                      </div>
                      <div className="text-[11px] leading-snug" style={{ color: 'var(--text-dim)' }}>
                        {locale === 'zh' ? pl.descriptionZh : pl.description}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      {onTogglePlugin && (
                        <button
                          type="button"
                          onClick={() => onTogglePlugin(pl.id, !pl.enabled)}
                          className="vt-btn px-2.5 py-1 rounded text-[10.5px]"
                          style={{ background: 'var(--button)', color: 'var(--text)' }}
                        >
                          {pl.enabled ? L('停用', 'Disable') : L('启用', 'Enable')}
                        </button>
                      )}
                      {onOpenPluginAction && (
                        <button
                          type="button"
                          disabled={!pl.enabled}
                          onClick={() => onOpenPluginAction(pl.id)}
                          className="px-2.5 py-1 rounded text-[10.5px] font-semibold disabled:opacity-40"
                          style={{ background: 'var(--accent)', color: '#FFFFFF' }}
                        >
                          {L('打开工具', 'Open Tool')}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {section === 'assets' && (
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-[15px] font-semibold">{L('项目媒体','Project Media')}</h2>
                  <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-dim)' }}>
                    {L(`${projectTitle} · 已导入 ${project.assets.length} 项`,`${projectTitle} · ${project.assets.length} imported`)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onImportMedia}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11.5px] font-semibold"
                  style={{ background: 'var(--accent)', color: '#FFFFFF' }}
                >
                  <Plus size={13} />
                  <span>{L('导入媒体', 'Import Media')}</span>
                </button>
              </div>
              {project.assets.length === 0 ? (
                <div
                  className="p-10 rounded-xl text-center space-y-2"
                  style={{ background: 'var(--raised)', border: '1px solid var(--stroke)', color: 'var(--text-dim)' }}
                >
                  <div className="text-[12.5px] font-medium">{L('当前工程尚未导入素材', 'No media assets imported yet')}</div>
                  <div className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
                    {L('导入视频、音频或图片后，即可通过 Agent 一键剪辑或拖入时间线。', 'Import video, audio, or images to edit with the Agent or timeline.')}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                  {project.assets.map((a) => {
                    const thumb = thumbs[a.id]?.[0];
                    const isMissing = missingAssetIds.includes(a.id);
                    return (
                      <div
                        key={a.id}
                        onClick={() => { if (!isMissing) onEnterProject('agent'); }}
                        className="rounded-xl overflow-hidden cursor-pointer vt-hover"
                        style={{ background: 'var(--raised)', border: `1px solid ${isMissing ? '#EF4444' : 'var(--stroke)'}` }}
                      >
                        <div className="aspect-video flex items-center justify-center" style={{ background: 'var(--bg)' }}>
                          {thumb ? (
                            <img src={thumb} alt={a.name} className="w-full h-full object-cover" />
                          ) : a.kind === 'audio' ? (
                            <Music size={18} style={{ color: 'var(--text-faint)' }} />
                          ) : (
                            <ImageIcon size={18} style={{ color: 'var(--text-faint)' }} />
                          )}
                        </div>
                        <div className="p-2.5">
                          <div className="text-[11.5px] font-medium truncate">{a.name}</div>
                          <div className="flex items-center justify-between gap-1 mt-0.5">
                            <span className="text-[10px] mono-num" style={{ color: isMissing ? '#F87171' : 'var(--text-faint)' }}>
                              {isMissing ? L('文件缺失', 'Missing file') : `${a.kind} · ${a.duration.toFixed(1)}s`}
                            </span>
                            {isMissing && onRelinkAsset && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onRelinkAsset(a.id);
                                }}
                                className="px-1.5 py-0.5 rounded text-[10px] font-semibold"
                                style={{ background: '#EF4444', color: '#FFFFFF' }}
                              >
                                {L('重新定位', 'Relink')}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      </main>
    </div>
  );
};
