import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  MoreHorizontal,
  Clock,
  Film,
  Loader2,
  Paperclip,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AgentApprovalDecision,
  AgentAttachment,
  AgentProviderId,
  AgentProviderStatus,
  AgentResultRef,
  AgentSession,
} from '../../shared/agentTypes';
import { buildClipLabels, buildMarkerLabels } from '../../shared/magicMentions';
import { formatTimecode } from '../../shared/project';
import { allProviderMeta } from '../../shared/agentRuntimes';
import type { MediaAsset, Project } from '../../shared/types';
import { useI18n } from '../i18n';

interface AgentStudioPanelProps {
  project: Project;
  assets: MediaAsset[];
  selectedIds: string[];
  playhead: number;
  width?: number | string;
  collapsed?: boolean;
  provider: AgentProviderId;
  providerStatuses: Partial<Record<AgentProviderId, AgentProviderStatus>>;
  discoveringProvider: AgentProviderId | null;
  sessions: AgentSession[];
  activeSession: AgentSession | null;
  selectedModel: string;
  selectedEffort: string;
  reviewBeforeCommit: boolean;
  onChangeProvider: (provider: AgentProviderId) => void;
  onChangeModel: (model: string) => void;
  onChangeEffort: (effort: string) => void;
  onToggleReviewBeforeCommit: (next: boolean) => void;
  onRefreshProvider: (provider: AgentProviderId) => void;
  onSelectSession: (sessionId: string) => void;
  onNewSession: () => void;
  onDeleteSession: (sessionId: string) => void;
  onSendTurn: (prompt: string, attachments: AgentAttachment[]) => void;
  onCancelRun: () => void;
  onResolveApproval: (sessionId: string, requestId: string, decision: AgentApprovalDecision) => void;
  onCommitDraft: (sessionId: string) => void;
  onDiscardDraft: (sessionId: string) => void;
  onUndoLast: () => void;
  onOpenSettings: () => void;
  onImportMedia: () => void;
  onSelectResultRef: (ref: AgentResultRef) => void;
  /** Whether the Agent Connector plugin is enabled. When false, only built-in
   *  cloud/local are offered and a natural prompt invites enabling the plugin. */
  connectorEnabled?: boolean;
  onOpenPluginCenter?: () => void;
  side?: 'left' | 'right';
  onToggleSide?: () => void;
  onToggleCollapse?: () => void;
  onClose?: () => void;
}

const PROVIDER_META: Array<{ id: AgentProviderId; label: string; dot: string; turnSupport: 'native' | 'discovery' | 'builtin' }> =
  allProviderMeta().map((p) => ({ id: p.id, label: p.label, dot: p.color, turnSupport: p.turnSupport }));

const DEFAULT_EFFORTS = [
  { id: '', label: 'Default', labelZh: '默认思考' },
  { id: 'low', label: 'Low', labelZh: '低' },
  { id: 'medium', label: 'Medium', labelZh: '中' },
  { id: 'high', label: 'High', labelZh: '高' },
  { id: 'xhigh', label: 'Extra high', labelZh: '极高' },
  { id: 'max', label: 'Max', labelZh: '极限' },
  { id: 'ultra', label: 'Ultra', labelZh: '超高' },
];

export const AgentStudioPanel: React.FC<AgentStudioPanelProps> = ({
  project,
  assets,
  selectedIds,
  playhead,
  width = 368,
  collapsed = false,
  provider,
  providerStatuses,
  discoveringProvider,
  sessions,
  activeSession,
  selectedModel,
  selectedEffort,
  reviewBeforeCommit,
  onChangeProvider,
  onChangeModel,
  onChangeEffort,
  onToggleReviewBeforeCommit,
  onRefreshProvider,
  onSelectSession,
  onNewSession,
  onDeleteSession,
  onSendTurn,
  onCancelRun,
  onResolveApproval,
  onCommitDraft,
  onDiscardDraft,
  onUndoLast,
  onOpenSettings,
  onImportMedia,
  onSelectResultRef,
  connectorEnabled = true,
  onOpenPluginCenter,
  side = 'left',
  onToggleSide,
  onToggleCollapse,
  onClose,
}) => {
  const { locale, L } = useI18n();
  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<AgentAttachment[]>([]);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [agentOptionsOpen, setAgentOptionsOpen] = useState(false);
  const [modelConfigOpen, setModelConfigOpen] = useState(false);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [expandedReasoning, setExpandedReasoning] = useState<Record<string, boolean>>({});
  const [mentionIndex, setMentionIndex] = useState(0);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const chatHeaderRef = useRef<HTMLDivElement>(null);
  const lastScrollUpdateRef = useRef<string | null>(null);
  const pendingScrollRef = useRef(true);
  const chatPanelRef = useRef<HTMLElement>(null);
  const collapsedRailRef = useRef<HTMLElement>(null);
  const collapseButtonRef = useRef<HTMLButtonElement>(null);
  const expandButtonRef = useRef<HTMLButtonElement>(null);
  // Keep both surfaces mounted so the message list, draft and scroll state cannot
  // disappear during the visual transition. The hidden surface is never tabbable.
  useLayoutEffect(() => {
    const chat = chatPanelRef.current;
    const rail = collapsedRailRef.current;
    if (!chat || !rail) return;
    const focusWasInHidden = (collapsed ? chat : rail).contains(document.activeElement);
    chat.inert = collapsed;
    rail.inert = !collapsed;
    if (focusWasInHidden) (collapsed ? expandButtonRef : collapseButtonRef).current?.focus({ preventScroll: true });
  }, [collapsed]);
  useEffect(() => {
    if (!collapsed) return;
    setSessionsOpen(false);
    setAgentOptionsOpen(false);
    setAttachMenuOpen(false);
  }, [collapsed]);
  useEffect(() => {
    if (!sessionsOpen && !agentOptionsOpen) return;
    const close = () => {setSessionsOpen(false);setAgentOptionsOpen(false);};
    const outside = (e: MouseEvent) => {if (!chatHeaderRef.current?.contains(e.target as Node)) close();};
    const key = (e: KeyboardEvent) => {if (e.key === 'Escape') close();};
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', key);
    return () => {document.removeEventListener('mousedown', outside);document.removeEventListener('keydown',key);};
  }, [sessionsOpen, agentOptionsOpen]);

  const isRunning = activeSession?.status === 'running' || activeSession?.status === 'waiting_approval';
  const status = providerStatuses[provider];
  const isDiscovering = discoveringProvider === provider;

  useEffect(() => {
    const update = `${activeSession?.id ?? ''}:${activeSession?.items.length ?? 0}:${activeSession?.updatedAt ?? 0}`;
    if (lastScrollUpdateRef.current !== update) {
      lastScrollUpdateRef.current = update;
      pendingScrollRef.current = true;
    }
    // Never scroll the clipped dock (scrollIntoView can move its ancestors).
    // Only follow new message content in the message list itself.
    const messageList = scrollEndRef.current?.parentElement;
    if (!collapsed && pendingScrollRef.current && messageList) {
      messageList.scrollTop = messageList.scrollHeight;
      pendingScrollRef.current = false;
    }
  }, [collapsed, activeSession?.id, activeSession?.items.length, activeSession?.updatedAt]);

  const mentionQuery = useMemo(() => {
    const m = prompt.match(/@([^\s]*)$/);
    return m ? m[1].toLowerCase() : null;
  }, [prompt]);

  const mentionOptions = useMemo(() => {
    if (mentionQuery === null) return [];
    const clipLabels = buildClipLabels(project);
    const markerLabels = buildMarkerLabels(project);
    const all = [
      { id: 'playhead', label: 'playhead', sub: formatTimecode(playhead, project.fps) },
      ...(selectedIds.length
        ? [{ id: 'selected', label: 'selected', sub: L(`${selectedIds.length} 个选中片段`, `${selectedIds.length} selected clip(s)`) }]
        : []),
      ...(project.playRange
        ? [{ id: 'in-out', label: 'in-out', sub: `${project.playRange.in.toFixed(1)}s-${project.playRange.out.toFixed(1)}s` }]
        : []),
      ...markerLabels.map((m) => ({ id: `m-${m.id}`, label: `marker:${m.name}`, sub: `${m.time.toFixed(1)}s` })),
      ...clipLabels.map((c) => ({ id: `c-${c.id}`, label: `clip:${c.name}`, sub: `${c.track} · ${c.start.toFixed(1)}s` })),
      ...assets.map((a) => ({ id: a.id, label: a.name.replace(/\s+/g, '_'), sub: a.kind })),
    ];
    return all.filter((o) => o.label.toLowerCase().includes(mentionQuery)).slice(0, 8);
  }, [mentionQuery, project, assets, selectedIds.length, playhead, L]);

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionQuery]);

  const insertMention = (label: string) => {
    setPrompt((prev) => prev.replace(/@([^\s]*)$/, `@${label} `));
  };

  const addAttachment = (att: AgentAttachment) => {
    setAttachments((prev) => {
      if (prev.some((x) => x.kind === att.kind && x.id === att.id && x.label === att.label)) return prev;
      return [...prev, att];
    });
    setAttachMenuOpen(false);
  };

  const handleSubmit = () => {
    if (isRunning) return;
    if (!prompt.trim() && attachments.length === 0) {
      return;
    }
    const text = prompt;
    const atts = attachments;
    setPrompt('');
    setAttachments([]);
    onSendTurn(text, atts);
  };

  const availableModels = status?.models ?? [];
  const providerOptions = connectorEnabled
    ? PROVIDER_META
    : PROVIDER_META.filter((p) => p.id === 'cloud' || p.id === 'local');
  const selectedModelMeta = availableModels.find((m) => m.id === selectedModel);
  const providerLabel = provider === 'cloud' ? L('内置 Agent（API）','Built-in Agent (API)') : PROVIDER_META.find((p) => p.id === provider)?.label ?? provider;
  const modelLabel = selectedModelMeta?.displayName ?? (selectedModel || status?.currentModel || L('默认模型','Default model'));
  const providerReady = status?.discoveryStatus === 'ready' && status.loggedIn;
  const canSend = Boolean(prompt.trim() || attachments.length);
  const effortOptions = useMemo(() => {
    const supported = selectedModelMeta?.supportedEfforts;
    if (!supported?.length) return DEFAULT_EFFORTS;
    const known = DEFAULT_EFFORTS.filter((e) => !e.id || supported.includes(e.id));
    const extra = supported
      .filter((id) => !DEFAULT_EFFORTS.some((e) => e.id === id))
      .map((id) => ({ id, label: id, labelZh: id }));
    return [...known, ...extra];
  }, [selectedModelMeta]);

  const items = activeSession?.items ?? [];
  const widthValue = typeof width === 'number' ? `${width}px` : width;

  return (
    <div className="agent-chat-shell relative h-full shrink-0 min-w-0 overflow-hidden rounded-[20px]"
         style={{ '--agent-chat-open-width': widthValue } as React.CSSProperties}>
      <aside
        ref={collapsedRailRef}
        data-testid={collapsed ? 'agent-panel-collapsed' : undefined}
        aria-hidden={!collapsed}
        className="agent-chat-rail w-10 shrink-0 h-full flex flex-col items-center py-2.5 gap-2 rounded-[18px]"
        style={{ background: 'var(--panel)', border: '1px solid var(--stroke)' }}
      >
        <button
          ref={expandButtonRef}
          type="button"
          onClick={onToggleCollapse}
          className="vt-hover p-1.5 rounded-lg"
          style={{ color: 'var(--accent)' }}
          aria-expanded={!collapsed}
          aria-controls="agent-chat-content"
          title={L('展开 Agent 对话面板', 'Expand Agent Panel')}
        >
          <Sparkles size={15} />
        </button>
        {collapsed && isRunning && <Loader2 size={13} className="animate-spin" style={{ color: 'var(--accent)' }} />}
      </aside>
      <aside
      ref={chatPanelRef}
      id="agent-chat-content"
      data-magic-anchor={collapsed ? undefined : 'magic-panel'}
      data-testid="agent-studio-panel"
      role="region"
      aria-hidden={collapsed}
      aria-label={L('原生 Agent 对话工作台', 'Native Agent Chat Panel')}
      className="agent-chat-content flex flex-col h-full shrink-0 min-w-0 overflow-hidden rounded-[20px]"
      style={{
        width: widthValue,
        background: 'var(--panel)',
        border: '1px solid var(--stroke)',
      }}
    >
      <div ref={chatHeaderRef}
        className="flex items-center justify-between gap-1.5 px-3 h-10 shrink-0 relative"
        style={{ borderBottom: '1px solid var(--stroke)' }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles size={13} style={{ color: 'var(--accent)' }} className="shrink-0" />
          <button
            type="button"
            onClick={() => { setSessionsOpen((v) => !v); setAgentOptionsOpen(false); }}
            aria-expanded={sessionsOpen}
            data-testid="btn-agent-sessions"
            className="vt-hover inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[11.5px] font-semibold min-w-0 max-w-[165px]"
            style={{ color: 'var(--text)' }}
            title={L('切换或恢复会话', 'Switch or resume session')}
          >
            <span className="truncate">
              {activeSession?.title || L('新剪辑会话', 'New Session')}
            </span>
            <ChevronDown size={11} className="shrink-0 opacity-70" />
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button type="button" onClick={() => {setAgentOptionsOpen((v) => !v); setSessionsOpen(false);}}
                  aria-expanded={agentOptionsOpen}
                  className="vt-hover p-1.5 rounded"
                  style={{ color: reviewBeforeCommit ? 'var(--accent)' : 'var(--text-dim)' }}
                  title={L('对话选项','Chat options')} aria-label={L('对话选项','Chat options')}>
            <MoreHorizontal size={16}/>
          </button>
          {onToggleCollapse && (
            <button
              ref={collapseButtonRef}
              type="button"
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              aria-controls="agent-chat-content"
              className="vt-hover p-1 rounded"
              style={{ color: 'var(--text-dim)' }}
              title={L('折叠面板', 'Collapse panel')}
            >
              {side === "right" ? <ChevronRight size={13}/> : <ChevronLeft size={13}/>}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="vt-hover p-1 rounded"
              style={{ color: 'var(--text-dim)' }}
              title={L('关闭', 'Close')}
            >
              <X size={13} />
            </button>
          )}
        </div>

        {agentOptionsOpen && (
          <div className="absolute right-2 top-10 z-50 w-56 rounded-lg p-1.5 shadow-xl"
               style={{background:'var(--sheet)',border:'1px solid var(--sheet-field-stroke)'}}>
            <button type="button" onClick={() => {setAgentOptionsOpen(false);onNewSession();}}
                    disabled={isRunning} data-testid="btn-agent-new-session"
                    className="w-full flex items-center gap-2 px-2 py-2 rounded text-[12px] vt-hover disabled:opacity-40">
              <Plus size={13}/>{L('新建对话','New chat')}
            </button>
            <button type="button" aria-pressed={reviewBeforeCommit}
                    onClick={() => onToggleReviewBeforeCommit(!reviewBeforeCommit)}
                    className="w-full flex items-center justify-between px-2 py-2 rounded text-[12px] vt-hover"
                    title={L('确认草稿后再提交时间线','Review draft before committing')}>
              <span>{L('草稿审核','Draft review')}</span>
              <span style={{color: reviewBeforeCommit ? 'var(--accent)' : 'var(--text-dim)'}}>{reviewBeforeCommit ? L('开启','On') : L('关闭','Off')}</span>
            </button>
            {onToggleSide && (
              <button type="button" onClick={() => {onToggleSide();setAgentOptionsOpen(false);}}
                      data-testid="btn-agent-swap-side"
                      className="w-full flex items-center gap-2 px-2 py-2 rounded text-[12px] vt-hover"
                      style={{color:'var(--text-dim)'}}>
                <ArrowLeftRight size={13}/>{L('交换预览与对话位置','Swap preview and chat')}
              </button>
            )}
          </div>
        )}
        {sessionsOpen && (
          <div
            className="absolute left-2 right-2 top-10 z-50 rounded-xl p-1.5 shadow-2xl space-y-1 max-h-72 overflow-y-auto"
            style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-field-stroke)' }}
          >
            <div className="flex items-center justify-between px-2 py-1 text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-faint)' }}>
              <span>{L('会话历史（可恢复）', 'Sessions (Resumable)')}</span>
              <button
                type="button"
                onClick={() => {
                  setSessionsOpen(false);
                  onNewSession();
                }}
                className="text-[10px] hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                + {L('新建', 'New')}
              </button>
            </div>
            {sessions.length === 0 ? (
              <div className="px-2 py-3 text-[11px] text-center" style={{ color: 'var(--text-faint)' }}>
                {L('暂无历史会话', 'No saved sessions yet')}
              </div>
            ) : (
              sessions.map((s) => {
                const isActive = s.id === activeSession?.id;
                const dot = PROVIDER_META.find((p) => p.id === s.provider)?.dot ?? 'var(--text-dim)';
                return (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg text-[11px] vt-hover"
                    style={{
                      background: isActive ? 'var(--raised)' : 'transparent',
                      border: isActive ? '1px solid var(--stroke)' : '1px solid transparent',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSession(s.id);
                        setSessionsOpen(false);
                      }}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left"
                    >
                      <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: dot }} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium" style={{ color: 'var(--text)' }}>
                          {s.title}
                        </div>
                        <div className="text-[9.5px] truncate" style={{ color: 'var(--text-faint)' }}>
                          {s.provider} · {s.items.filter((i) => i.kind === 'user').length} {L('轮', 'turn(s)')}
                          {s.externalSessionId ? ` · #${s.externalSessionId.slice(0, 6)}` : ''}
                        </div>
                      </div>
                    </button>
                    {s.status !== 'running' && (
                      <button
                        type="button"
                        onClick={() => onDeleteSession(s.id)}
                        className="p-1 rounded opacity-60 hover:opacity-100"
                        style={{ color: 'var(--text-faint)' }}
                        title={L('删除会话', 'Delete session')}
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4">
        {items.length === 0 ? (
          <div className="min-h-[48%] flex flex-col items-center justify-center text-center px-3 gap-2">
            <div className="text-[15px] font-medium" style={{color:'var(--text)'}}>{L('想怎么剪？','How would you edit it?')}</div>
            <p className="text-[12px] leading-relaxed" style={{color:'var(--text-dim)'}}>
              {L('说说你的想法，左边实时预览。','Tell me what you want and watch the preview update.')}
            </p>
          </div>
        ) : (
          items.map((item) => {
            if (item.kind === 'user') {
              return (
                <div key={item.id} className="flex flex-col items-end gap-1">
                  <div
                    className="max-w-[92%] px-3 py-2 rounded-xl text-[11.5px] leading-relaxed whitespace-pre-wrap break-words select-text"
                    style={{
                      background: 'var(--raised)',
                      color: 'var(--text)',
                      border: '1px solid var(--stroke)',
                    }}
                  >
                    {item.text}
                    {item.attachments && item.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {item.attachments.map((att, idx) => (
                          <span
                            key={`${att.kind}-${att.id ?? idx}`}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px]"
                            style={{ background: 'var(--field)', color: 'var(--text-dim)', border: '1px solid var(--stroke)' }}
                          >
                            @{att.label}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            }

            if (item.kind === 'progress') {
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-2 px-2.5 py-1 rounded-lg text-[10.5px]"
                  style={{ color: item.done ? 'var(--text-faint)' : 'var(--text-dim)' }}
                >
                  {!item.done ? (
                    <Loader2 size={11} className="animate-spin shrink-0" style={{ color: 'var(--accent)' }} />
                  ) : item.statusText === 'Failed' ? (
                    <AlertCircle size={11} className="shrink-0" style={{ color: '#EF4444' }} />
                  ) : item.statusText === 'Cancelled' || item.statusText === 'Interrupted' ? (
                    <X size={11} className="shrink-0" />
                  ) : (
                    <Check size={11} className="shrink-0" style={{ color: '#10B981' }} />
                  )}
                  <span>{item.statusText}</span>
                </div>
              );
            }

            if (item.kind === 'tool') {
              const isExpanded = Boolean(expandedTools[item.id]);
              return (
                <div
                  key={item.id}
                  className="rounded-lg overflow-hidden text-[11px]"
                  style={{ background: 'var(--bg)', border: '1px solid var(--stroke)' }}
                >
                  <button
                    type="button"
                    onClick={() => setExpandedTools((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left vt-hover"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      {item.status === 'running' ? (
                        <Loader2 size={11} className="animate-spin shrink-0" style={{ color: 'var(--accent)' }} />
                      ) : item.status === 'error' ? (
                        <AlertCircle size={11} className="shrink-0" style={{ color: '#EF4444' }} />
                      ) : item.status === 'unknown' ? (
                        <Clock size={11} className="shrink-0" style={{ color: 'var(--text-faint)' }} />
                      ) : (
                        <Wrench size={11} className="shrink-0" style={{ color: '#10B981' }} />
                      )}
                      <span className="mono-num font-medium truncate" style={{ color: 'var(--text)' }}>
                        {item.toolName}
                      </span>
                      {item.status === 'unknown' && <span className="text-[9.5px] shrink-0" style={{ color: 'var(--text-faint)' }}>{L('状态未知', 'Status unknown')}</span>}
                      {item.durationMs !== undefined && (
                        <span className="text-[9.5px] mono-num shrink-0" style={{ color: 'var(--text-faint)' }}>
                          {item.durationMs}ms
                        </span>
                      )}
                    </div>
                    {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                  </button>

                  {(isExpanded || item.status === 'error') && (item.argsSummary || item.resultSummary) && (
                    <div
                      className="px-2.5 py-1.5 text-[10px] space-y-1 mono-num break-words select-text"
                      style={{ borderTop: '1px solid var(--stroke)', color: 'var(--text-dim)' }}
                    >
                      {item.argsSummary && <div>args: {item.argsSummary}</div>}
                      {item.resultSummary && (
                        <div style={{ color: item.status === 'error' ? '#EF4444' : 'var(--text-dim)' }}>
                          out: {item.resultSummary}
                        </div>
                      )}
                    </div>
                  )}

                  {item.resultRefs && item.resultRefs.length > 0 && (
                    <div
                      className="px-2.5 py-1.5 flex flex-wrap gap-1.5"
                      style={{ borderTop: '1px solid var(--stroke)' }}
                    >
                      {item.resultRefs.map((ref, idx) => (
                        <button
                          key={`${ref.kind}-${ref.id ?? idx}`}
                          type="button"
                          onClick={() => onSelectResultRef(ref)}
                          data-testid={`agent-result-ref-${ref.kind}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors vt-hover"
                          style={{
                            background: 'var(--raised)',
                            color: 'var(--text)',
                            border: '1px solid var(--stroke)',
                          }}
                          title={L('点击定位到时间线/素材', 'Click to jump on timeline / media')}
                        >
                          {ref.kind === 'time' ? <Clock size={10} /> : <Film size={10} style={{ color: 'var(--accent)' }} />}
                          <span>{ref.label}</span>
                          {ref.detail && <span className="mono-num opacity-70">{ref.detail}</span>}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            }

            if (item.kind === 'assistant') {
              const showReasoning = Boolean(expandedReasoning[item.id]);
              if (item.transcriptFormat === 'legacy-pi-diagnostics') {
                return (
                  <div key={item.id} data-testid="agent-legacy-diagnostics" className="rounded-lg px-2.5 py-1.5 text-[10.5px]"
                    style={{ background: 'var(--bg)', border: '1px solid var(--stroke)', color: 'var(--text-faint)' }}>
                    <button type="button" aria-expanded={showReasoning}
                      onClick={() => setExpandedReasoning((p) => ({ ...p, [item.id]: !p[item.id] }))}
                      className="flex items-center gap-1 font-medium">
                      {showReasoning ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                      <span>{L('旧版 Pi 诊断日志（非对话）', 'Legacy Pi diagnostics (not chat)')}</span>
                    </button>
                    {showReasoning && <div className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-all select-text">
                      <p className="mb-1">{L('原始日志可能含工程上下文与工具输出。', 'Raw diagnostics may contain project context and tool output.')}</p>
                      {item.text}
                    </div>}
                  </div>
                );
              }
              return (
                <div key={item.id} className="space-y-1.5">
                  {item.reasoning && (
                    <div
                      className="rounded-lg px-2.5 py-1.5 text-[10.5px]"
                      style={{ background: 'var(--bg)', border: '1px solid var(--stroke)', color: 'var(--text-faint)' }}
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedReasoning((p) => ({ ...p, [item.id]: !p[item.id] }))}
                        className="flex items-center gap-1 font-medium"
                      >
                        {showReasoning ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                        <span>{L('思考过程', 'Reasoning')}</span>
                      </button>
                      {showReasoning && (
                        <div className="mt-1 whitespace-pre-wrap break-words select-text">{item.reasoning}</div>
                      )}
                    </div>
                  )}
                  <div
                    className="text-[11.5px] leading-relaxed whitespace-pre-wrap break-words select-text px-1"
                    style={{ color: 'var(--text)' }}
                  >
                    {item.text}
                    {item.streaming && (
                      <span className="inline-block w-1.5 h-3.5 ml-0.5 align-middle animate-pulse" style={{ background: 'var(--accent)' }} />
                    )}
                  </div>
                </div>
              );
            }

            if (item.kind === 'approval') {
              const apr = item.approval;
              return (
                <div
                  key={item.id}
                  data-testid={`agent-approval-${apr.requestId}`}
                  className="rounded-xl p-2.5 space-y-2 text-[11px]"
                  style={{
                    background: 'var(--raised)',
                    border: `1px solid ${apr.status === 'pending' ? 'var(--accent)' : 'var(--stroke)'}`,
                  }}
                >
                  <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text)' }}>
                    <ShieldAlert size={13} style={{ color: 'var(--accent)' }} />
                    <span>{apr.title}</span>
                  </div>
                  {apr.command && (
                    <div className="mono-num text-[10px] px-2 py-1 rounded break-all" style={{ background: 'var(--bg)', color: 'var(--text-dim)' }}>
                      {apr.command}
                    </div>
                  )}
                  {apr.detail && (
                    <div className="text-[10.5px]" style={{ color: 'var(--text-dim)' }}>
                      {apr.detail}
                    </div>
                  )}
                  {apr.status === 'pending' && activeSession ? (
                    <div className="flex items-center gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => onResolveApproval(activeSession.id, apr.requestId, 'approved')}
                        className="px-2.5 py-1 rounded-md text-[10.5px] font-semibold"
                        style={{ background: 'var(--accent)', color: '#FFFFFF' }}
                      >
                        {L('允许本次', 'Approve')}
                      </button>
                      <button
                        type="button"
                        onClick={() => onResolveApproval(activeSession.id, apr.requestId, 'approved_session')}
                        className="vt-btn px-2.5 py-1 rounded-md text-[10.5px]"
                        style={{ background: 'var(--button)', color: 'var(--text)' }}
                      >
                        {L('本会话允许', 'Allow Session')}
                      </button>
                      <button
                        type="button"
                        onClick={() => onResolveApproval(activeSession.id, apr.requestId, 'declined')}
                        className="vt-btn px-2.5 py-1 rounded-md text-[10.5px]"
                        style={{ background: 'var(--button)', color: 'var(--text-dim)' }}
                      >
                        {L('拒绝', 'Decline')}
                      </button>
                    </div>
                  ) : (
                    <div className="text-[10px] font-medium" style={{ color: 'var(--text-faint)' }}>
                      {L('状态：', 'Decision: ')}
                      {apr.status}
                    </div>
                  )}
                </div>
              );
            }

            if (item.kind === 'draft') {
              const dr = item.draft;
              return (
                <div
                  key={item.id}
                  data-testid={`agent-draft-${dr.status}`}
                  className="rounded-xl p-2.5 space-y-2 text-[11px]"
                  style={{
                    background: 'var(--raised)',
                    border: `1px solid ${dr.status === 'previewing' ? 'var(--accent)' : 'var(--stroke)'}`,
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold" style={{ color: 'var(--text)' }}>
                      {dr.status === 'previewing'
                        ? L('草稿预览待提交', 'Draft Ready for Review')
                        : dr.status === 'committed'
                        ? L('已提交到时间线', 'Committed to Timeline')
                        : L('草稿已放弃', 'Draft Discarded')}
                    </span>
                    <span className="text-[10px] mono-num" style={{ color: 'var(--text-faint)' }}>
                      {dr.summary}
                    </span>
                  </div>
                  {dr.status === 'previewing' && activeSession && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onCommitDraft(activeSession.id)}
                        data-testid="btn-agent-commit-draft"
                        className="px-2.5 py-1 rounded-md text-[10.5px] font-semibold"
                        style={{ background: 'var(--accent)', color: '#FFFFFF' }}
                      >
                        {L('提交草稿', 'Commit Draft')}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDiscardDraft(activeSession.id)}
                        data-testid="btn-agent-discard-draft"
                        className="vt-btn px-2.5 py-1 rounded-md text-[10.5px]"
                        style={{ background: 'var(--button)', color: 'var(--text-dim)' }}
                      >
                        {L('放弃', 'Discard')}
                      </button>
                    </div>
                  )}
                  {dr.status === 'committed' && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={onUndoLast}
                        className="vt-btn inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px]"
                        style={{ background: 'var(--button)', color: 'var(--text)' }}
                      >
                        <RotateCcw size={10} />
                        {L('撤销本次更改', 'Undo Change')}
                      </button>
                    </div>
                  )}
                </div>
              );
            }

            if (item.kind === 'error') {
              return (
                <div
                  key={item.id}
                  data-testid="agent-error-banner"
                  className="rounded-lg p-2.5 text-[11px] flex items-start gap-2 select-text"
                  style={{ background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.35)', color: '#F87171' }}
                >
                  <AlertCircle size={13} className="shrink-0 mt-0.5" />
                  <div className="whitespace-pre-wrap break-words">{item.message}</div>
                </div>
              );
            }

            return (
              <div
                key={item.id}
                className="rounded-lg px-2.5 py-1.5 text-[10.5px]"
                style={{ background: 'var(--bg)', border: '1px solid var(--stroke)', color: 'var(--text-faint)' }}
              >
                {item.message}
              </div>
            );
          })
        )}
        <div ref={scrollEndRef} />
      </div>

      <div
        className="p-2.5 space-y-2 shrink-0 relative"
        style={{ borderTop: '1px solid var(--stroke)', background: 'var(--panel)' }}
      >
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {attachments.map((att, idx) => (
              <span
                key={`${att.kind}-${att.id ?? idx}`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px]"
                style={{ background: 'var(--raised)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
              >
                <span>@{att.label}</span>
                <button
                  type="button"
                  onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                  className="opacity-70 hover:opacity-100"
                >
                  <X size={9} />
                </button>
              </span>
            ))}
          </div>
        )}

        {mentionOptions.length > 0 && (
          <div
            className="rounded-lg p-1 space-y-0.5 max-h-36 overflow-y-auto"
            style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-field-stroke)' }}
          >
            {mentionOptions.map((opt, idx) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => insertMention(opt.label)}
                className="w-full flex items-center justify-between px-2 py-1 rounded text-[11px]"
                style={{
                  background: idx === mentionIndex ? 'var(--hover)' : 'transparent',
                  color: 'var(--text)',
                }}
              >
                <span>@{opt.label}</span>
                <span className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
                  {opt.sub}
                </span>
              </button>
            ))}
          </div>
        )}

        <div
          className="rounded-xl p-2 space-y-2"
          style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)' }}
        >
          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            data-testid="agent-prompt-input"
            placeholder={L(
              '输入剪辑指令，支持 @素材 / @playhead / @selected（Enter 发送，Shift+Enter 换行）',
              'Describe the edit (@asset, @playhead, @selected)… Enter to send'
            )}
            className="w-full bg-transparent text-[13px] leading-relaxed outline-none resize-none"
            style={{ color: 'var(--text)' }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (mentionOptions.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setMentionIndex((i) => (i + 1) % mentionOptions.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setMentionIndex((i) => (i - 1 + mentionOptions.length) % mentionOptions.length);
                  return;
                }
                if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                  e.preventDefault();
                  insertMention(mentionOptions[mentionIndex].label);
                  return;
                }
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              } else if (e.key === 'Escape' && isRunning) {
                onCancelRun();
              }
            }}
          />

          <div className="flex items-end justify-between gap-1.5">
            <div className="flex items-center gap-1 flex-wrap min-w-0 flex-1">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setAttachMenuOpen((v) => !v)}
                  className="vt-btn inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px]"
                  style={{ background: 'var(--button)', color: 'var(--text-dim)' }}
                  title={L('引用素材、播放头或选区', 'Attach media, playhead, or selection')}
                >
                  <Paperclip size={11} />
                  <span>{L('引用', 'Attach')}</span>
                </button>
                {attachMenuOpen && (
                  <div
                    className="absolute left-0 bottom-8 z-50 w-56 rounded-xl p-1.5 shadow-2xl space-y-0.5 max-h-56 overflow-y-auto"
                    style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-field-stroke)' }}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        addAttachment({
                          kind: 'playhead',
                          label: `playhead (${playhead.toFixed(1)}s)`,
                        })
                      }
                      className="w-full text-left px-2 py-1 rounded text-[11px] vt-hover"
                      style={{ color: 'var(--text)' }}
                    >
                      @playhead ({formatTimecode(playhead, project.fps)})
                    </button>
                    {selectedIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          addAttachment({
                            kind: 'clip',
                            id: selectedIds[0],
                            label: `selected (${selectedIds.length})`,
                          })
                        }
                        className="w-full text-left px-2 py-1 rounded text-[11px] vt-hover"
                        style={{ color: 'var(--text)' }}
                      >
                        @selected ({selectedIds.length} clip)
                      </button>
                    )}
                    {assets.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() =>
                          addAttachment({
                            kind: 'asset',
                            id: a.id,
                            label: a.name,
                          })
                        }
                        className="w-full text-left px-2 py-1 rounded text-[11px] truncate vt-hover"
                        style={{ color: 'var(--text)' }}
                      >
                        {a.name}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        setAttachMenuOpen(false);
                        onImportMedia();
                      }}
                      className="w-full text-left px-2 py-1 rounded text-[11px] font-medium vt-hover"
                      style={{ color: 'var(--accent)', borderTop: '1px solid var(--stroke)' }}
                    >
                      + {L('导入本地媒体...', 'Import Media...')}
                    </button>
                  </div>
                )}
              </div>

              <button type="button"
                      onClick={() => setModelConfigOpen((v) => !v)} aria-expanded={modelConfigOpen}
                      data-testid="btn-agent-model-config"
                      className="vt-hover rounded-md inline-flex items-center min-w-0 gap-1 px-2 py-1 text-[11px]"
                      style={{color:'var(--text-dim)'}} title={L('模型及连接设置','Model and connection settings')}>
                {!providerReady && <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{background:'var(--accent)'}}
                    aria-label={isDiscovering ? L('检测中','Checking') : L('需要配置连接','Needs configuration')}/>}
                <span className="truncate">{providerReady ? modelLabel : isDiscovering ? L('检测连接…','Checking…') : L('配置模型','Configure model')}</span>
                <ChevronDown size={12} className="shrink-0"/>
              </button>
            </div>

            {isRunning ? (
              <button
                type="button"
                onClick={onCancelRun}
                data-testid="btn-agent-stop"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10.5px] font-semibold shrink-0"
                style={{ background: 'var(--accent)', color: '#FFFFFF' }}
              >
                <Square size={9} fill="#FFFFFF" stroke="#FFFFFF" />
                <span>{L('停止', 'Stop')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSubmit}
                data-testid="btn-agent-send"
                disabled={!canSend}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-[11px] font-semibold shrink-0 disabled:opacity-40"
                style={{ background: 'var(--text)', color: 'var(--on-text)' }}
              >
                <Send size={10} />
                <span>{L('发送', 'Send')}</span>
              </button>
            )}
          </div>
          {modelConfigOpen && (
            <div className="flex items-center flex-wrap gap-1.5 pt-2" style={{borderTop:'1px solid var(--stroke)'}}>
              <div className="w-full text-[11px] font-medium" style={{color:'var(--text-dim)'}}>{providerLabel}</div>
      <div
        className="w-full flex items-center justify-between gap-2 text-[11px] shrink-0 px-1 py-1"
        style={{ color: 'var(--text-dim)' }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{
              background: isDiscovering
                ? 'var(--accent)'
                : status?.discoveryStatus === 'ready' && status.loggedIn
                ? '#10B981'
                : '#EF4444',
            }}
          />
          <span className="font-medium truncate" style={{ color: 'var(--text-dim)' }}>
            {isDiscovering
              ? L('正在检测连接与模型…','Checking connection and models…')
              : status
              ? status.discoveryStatus === 'ready' && status.loggedIn
                ? `${PROVIDER_META.find((p) => p.id === provider)?.label} · ${status.authSummary || 'Ready'}${status.currentModel ? ` · ${status.currentModel}` : ''}`
                : status.discoveryError || L('未登录或不可用', 'Unavailable')
              : L('尚未检测连接','Connection not checked')}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {provider === 'cloud' && !status?.loggedIn && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="underline text-[10px]"
              style={{ color: 'var(--accent)' }}
            >
              {L('配置', 'Settings')}
            </button>
          )}
          <button
            type="button"
            onClick={() => onRefreshProvider(provider)}
            disabled={isDiscovering}
            className="vt-hover p-1 rounded disabled:opacity-40"
            style={{ color: 'var(--text-dim)' }}
            title={L('刷新连接与模型','Refresh connection and models')}
          >
            <RefreshCw size={11} className={isDiscovering ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

        {!connectorEnabled && (
          <div
            className="w-full px-2 py-2 rounded-lg space-y-1.5"
            data-testid="agent-connector-disabled-banner"
            style={{ background: 'var(--raised)', border: '1px dashed var(--stroke)' }}
          >
            <div className="text-[12px] font-semibold" style={{ color: 'var(--text)' }}>
              {L('可选：连接本机 Agent','Optional: Connect local agents')}
            </div>
            <div className="text-[11px] leading-relaxed" style={{ color: 'var(--text-dim)' }}>
              {L(
                '如需复用本机 Codex、Claude 等 Agent，可在插件中心启用连接器。',
                'Enable Agent Connector in Plugins if you want to reuse installed Codex, Claude or other supported agents.'
              )}
            </div>
            {onOpenPluginCenter && (
              <button
                type="button"
                onClick={onOpenPluginCenter}
                data-testid="btn-enable-agent-connector"
                className="px-3 py-1.5 rounded-lg text-[11px] font-semibold"
                style={{ background: 'var(--accent)', color: '#FFFFFF' }}
              >
                {L('打开插件中心启用', 'Open Plugin Center to enable')}
              </button>
            )}
          </div>
        )}
              <select
                value={provider}
                onChange={(e) => onChangeProvider(e.target.value as AgentProviderId)}
                data-testid="agent-provider-select"
                className="px-1.5 py-1 rounded-md text-[10px] outline-none"
                style={{ background: 'var(--button)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
              >
                {providerOptions.map((p) => {
                  const avail = providerStatuses[p.id]?.availability;
                  const suffix =
                    avail === 'missing'
                      ? L(' (未安装)', ' (not installed)')
                      : avail === 'installed'
                      ? L(' (已安装)', ' (installed)')
                      : avail === 'available'
                      ? ' ✓'
                      : '';
                  return (
                    <option key={p.id} value={p.id} style={{ background: 'var(--panel)', color: 'var(--text)' }}>
                      {p.id === 'cloud' ? L('内置 Agent（API）','Built-in Agent (API)') : p.label}
                      {suffix}
                    </option>
                  );
                })}
              </select>

              <select
                value={selectedModel}
                onChange={(e) => onChangeModel(e.target.value)}
                data-testid="agent-model-select"
                className="px-1.5 py-1 rounded-md text-[10px] outline-none max-w-[105px]"
                style={{ background: 'var(--button)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                title={
                  status?.discoveryError
                    ? status.discoveryError
                    : L('选择模型','Select model')
                }
              >
                <option value="" style={{ background: 'var(--panel)', color: 'var(--text)' }}>
                  {status?.currentModel
                    ? `${L('默认','Default')} (${status.currentModel})`
                    : L('默认模型','Default model')}
                </option>
                {availableModels
                  .filter((m) => m.id)
                  .map((m) => (
                    <option key={m.id} value={m.id} style={{ background: 'var(--panel)', color: 'var(--text)' }}>
                      {m.displayName}
                    </option>
                  ))}
              </select>

              {PROVIDER_META.find((p) => p.id === provider)?.turnSupport === 'native' && (
                <select
                  value={selectedEffort}
                  onChange={(e) => onChangeEffort(e.target.value)}
                  data-testid="agent-effort-select"
                  className="px-1.5 py-1 rounded-md text-[10px] outline-none"
                  style={{ background: 'var(--button)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
                >
                  {effortOptions.map((ef) => (
                    <option key={ef.id || 'default'} value={ef.id} style={{ background: 'var(--panel)', color: 'var(--text)' }}>
                      {locale === 'zh' ? ef.labelZh : ef.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>
      </div>
      </aside>
    </div>
  );
};
