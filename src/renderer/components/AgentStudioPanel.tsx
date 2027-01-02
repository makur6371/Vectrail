import {CreativeChoiceCard} from './CreativeChoiceCard';
import {suggestCreativeChoices,applyCreativeChoices,creativeChoiceScope,type CreativeChoiceSelection} from '../../shared/creativeChoice';
import {editorToolLabel} from '../../shared/editorToolPresence';
import {useComposerAttachments} from './ComposerAttachments';
import type {ComposerTurnAttachments} from '../../shared/composerAttachments';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {MascotStatus} from './MascotStatus';
import {directorToolMascot} from './mascotPose';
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
import { AgentMessageMarkdown } from './AgentMessageMarkdown';
import { AgentBrandIcon } from './AgentBrandIcon';
import type { MediaAsset, Project } from '../../shared/types';
import { AgentConnectionPicker, agentSelectionReady } from './AgentConnectionPicker';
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
  onCompactHistory?:()=>void;
  onDeleteSession: (sessionId: string) => void;
  onSendTurn: (prompt: string, attachments: AgentAttachment[],composerAttachments?:ComposerTurnAttachments) => Promise<boolean>;
  attachmentScopeIdentity?:string;
  onCancelRun: () => void;
  onResolveApproval: (sessionId: string, requestId: string, decision: AgentApprovalDecision) => void;
  onCommitDraft: (sessionId: string) => void;
  onCommitSaveDraft?: (sessionId:string)=>void;
  onRestorePartial?: (sessionId:string)=>void;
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
  specialistPanel?: React.ReactNode;
  specialistActivity?: React.ReactNode;
  workMemoryPanel?: React.ReactNode;
  specialistOpen?: boolean;
  onOpenSpecialists?: () => void;
  suggestedPrompt?: string;
  onConsumeSuggestion?: () => void;
}

export const AgentStudioPanel: React.FC<AgentStudioPanelProps> = ({
  project,
  assets,
  selectedIds,
  playhead,
  width = 368,
  collapsed = false,
  specialistPanel, specialistActivity, workMemoryPanel, specialistOpen=false, onOpenSpecialists,
  provider,
  providerStatuses,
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
  onCompactHistory,
  onDeleteSession,
  onSendTurn, attachmentScopeIdentity,
  onCancelRun,
  onResolveApproval,
  onCommitDraft, onCommitSaveDraft, onRestorePartial,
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
  suggestedPrompt, onConsumeSuggestion,
}) => {
  const { L } = useI18n();
  const [prompt, setPrompt] = useState('');
  useEffect(() => { if (suggestedPrompt) { setPrompt(prev => prev || suggestedPrompt); onConsumeSuggestion?.(); } }, [suggestedPrompt, onConsumeSuggestion]);
  const [attachments, setAttachments] = useState<AgentAttachment[]>([]);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [agentOptionsOpen, setAgentOptionsOpen] = useState(false);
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
  const historicLocal = !!activeSession&&(activeSession.readOnly===true||activeSession.provider==='local'||activeSession.provider==='cloud'||activeSession.provider!==provider||!!activeSession.model&&activeSession.model!==selectedModel);
  const composerFiles=useComposerAttachments('project',attachmentScopeIdentity??activeSession?.projectKey??project.workspace?.id??'unsaved','',true);
  const [submittingFiles,setSubmittingFiles]=useState(false);
  const providerReady = agentSelectionReady(provider, providerStatuses, selectedModel, connectorEnabled);
  const creativeQuestions=useMemo(()=>suggestCreativeChoices(prompt,{emptyTimeline:project.clips.length===0,initialConversation:!activeSession?.items.some(i=>i.kind==='user'),internalDirector:provider==='cloud'&&(!!project.workspace?.id||!!activeSession?.projectKey||Boolean(attachmentScopeIdentity&&attachmentScopeIdentity!=='unsaved')),width:project.width,height:project.height,settingsLocked:project.settingsLocked,assetCount:assets.length,hasAttachments:attachments.length>0||composerFiles.items.length>0}),[prompt,project.clips.length,project.width,project.height,project.settingsLocked,activeSession?.items,activeSession?.projectKey,project.workspace?.id,attachmentScopeIdentity,provider,assets.length,attachments.length,composerFiles.items.length]);
  // A card can never carry choices from another project/session/model, modified
  // request, or the previously selected attachments. It is not written to disk.
  const creativeScope=creativeQuestions.length?creativeChoiceScope({prompt,projectIdentity:(attachmentScopeIdentity??'unsaved')+'|'+(project.workspace?.id??''),sessionIdentity:(activeSession?.id??'new')+'|'+(activeSession?.updatedAt??0),modelIdentity:provider+'|'+selectedModel,revisionIdentity:JSON.stringify([project.width,project.height,project.fps,project.settingsLocked,project.clips.map(x=>x.id),assets.map(x=>x.id),selectedIds]),attachmentIds:[...attachments.map(a=>a.kind+':'+(a.id??a.label)),...composerFiles.items.map(a=>a.id)]}):'';
  const [creativeState,setCreativeState]=useState<{scope:string;open:boolean;selection:CreativeChoiceSelection}>({scope:'',open:false,selection:{}});
  const creativeSelection=creativeState.scope===creativeScope?creativeState.selection:{};
  const creativeOpen=creativeState.scope===creativeScope&&creativeState.open;
  const submittingRef=useRef(false);
  useEffect(()=>{if(creativeState.scope&&creativeState.scope!==creativeScope)setCreativeState({scope:'',open:false,selection:{}});},[creativeScope,creativeState.scope]);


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

  const handleSubmit = async () => {
    if (isRunning || submittingFiles || submittingRef.current || !providerReady || historicLocal || !composerFiles.ready) return;
    if (!prompt.trim() && attachments.length === 0 && composerFiles.items.length===0) return;
    const text=prompt, atts=attachments, files=composerFiles.turn();
    const requested=applyCreativeChoices(text,creativeQuestions,creativeSelection);
    submittingRef.current=true;setSubmittingFiles(true);
    try{if(await onSendTurn(requested,atts,files)){
      setPrompt(previous=>previous===text?'':previous);
      setAttachments(previous=>previous===atts?[]:previous);
      composerFiles.clear();setCreativeState({scope:'',open:false,selection:{}});
    }}finally{submittingRef.current=false;setSubmittingFiles(false);}
  };
  const canSend = !submittingFiles && providerReady && !historicLocal && composerFiles.ready && Boolean(prompt.trim() || attachments.length || composerFiles.items.length);

  const items = activeSession?.items ?? [];
  const currentToolId=isRunning?[...items].reverse().find(i=>i.kind==='tool'&&i.status==='running')?.id:undefined;
  const currentApprovalId=activeSession?.status==='waiting_approval'?[...items].reverse().find(i=>i.kind==='approval'&&i.approval.status==='pending')?.id:undefined;
  const currentDraftId=activeSession?.draft.status==='previewing'?[...items].reverse().find(i=>i.kind==='draft'&&i.draft.status==='previewing')?.id:undefined;
  const turnItems=items.slice(Math.max(0,items.map(i=>i.kind).lastIndexOf('user')));
  const lastPublic=[...turnItems].reverse().find(i=>i.kind==='tool'||i.kind==='error'||i.kind==='cancelled');
  const currentTerminalId=!isRunning&&(lastPublic?.kind==='error'||lastPublic?.kind==='cancelled')?lastPublic.id:undefined;
  const displayToolId=currentApprovalId||currentDraftId||currentTerminalId?undefined:currentToolId||(!isRunning&&lastPublic?.kind==='tool'?lastPublic.id:undefined);
  // A tool card can mount after a real current session event. Give it a motion
  // key on the subsequent observed edge only; restored/initial snapshots are
  // static, and switching session/collapsing cannot replay prior animation.
  const priorMascotTool=useRef({sessionId:activeSession?.id,toolId:currentToolId});
  const [freshMascotTool,setFreshMascotTool]=useState<string>();
  useEffect(()=>{
    const previous=priorMascotTool.current;
    priorMascotTool.current={sessionId:activeSession?.id,toolId:currentToolId};
    setFreshMascotTool(previous.sessionId===activeSession?.id&&previous.toolId!==currentToolId&&!!activeSession?.activeRunId&&!!currentToolId&&!collapsed?currentToolId:undefined);
  },[activeSession?.id,activeSession?.activeRunId,currentToolId,collapsed]);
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
          title={L('展开 Agent 对话面板 · 创作模式（恢复时间线）', 'Expand Agent Panel · Create mode (restore timeline)')}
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
      aria-label={L('项目导演与专项协作', 'Project Director and Specialists')}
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
          {specialistOpen?<span className="text-[11.5px] font-semibold truncate">{L('专项协作会话','Specialist team')}</span>:<button
            type="button"
            onClick={() => { setSessionsOpen((v) => !v); setAgentOptionsOpen(false); }}
            aria-expanded={sessionsOpen}
            data-testid="btn-agent-sessions"
            className="vt-hover inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[11.5px] font-semibold min-w-0 max-w-[165px]"
            style={{ color: 'var(--text)' }}
            title={L('切换或恢复项目导演会话', 'Switch or resume director conversation')}
          >
            <span className="truncate">
              {activeSession?.title || L('项目导演 · 新会话', 'Director · New conversation')}
            </span>
            <ChevronDown size={11} className="shrink-0 opacity-70" />
          </button>}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {onOpenSpecialists&&!specialistOpen&&<button data-testid="btn-specialist-open" type="button" onClick={()=>{setSessionsOpen(false);setAgentOptionsOpen(false);onOpenSpecialists();}} className="vt-hover px-1.5 py-1 rounded text-[11px] font-medium" title={L('高级专项协作（一般由导演自动发起）','Advanced specialist team (usually initiated by the director)')}>{L('高级协作','Advanced team')}</button>}
          {!specialistOpen&&<button type="button" onClick={() => {setAgentOptionsOpen((v) => !v); setSessionsOpen(false);}}
                  aria-expanded={agentOptionsOpen}
                  className="vt-hover p-1.5 rounded"
                  style={{ color: reviewBeforeCommit ? 'var(--accent)' : 'var(--text-dim)' }}
                  title={L('对话选项','Chat options')} aria-label={L('对话选项','Chat options')}>
            <MoreHorizontal size={16}/>
          </button>}
          {onToggleCollapse && (
            <button
              ref={collapseButtonRef}
              type="button"
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              aria-controls="agent-chat-content"
              className="vt-hover p-1 rounded"
              style={{ color: 'var(--text-dim)' }}
              title={L('折叠面板 · 观看模式（同时收起时间线）', 'Collapse panel · Watch mode (hide timeline)')}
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
                    disabled={isRunning || !providerReady} data-testid="btn-agent-new-session"
                    className="w-full flex items-center gap-2 px-2 py-2 rounded text-[12px] vt-hover disabled:opacity-40">
              <Plus size={13}/>{L('新建对话','New chat')}
            </button>
            {onCompactHistory&&activeSession?.provider==='cloud'&&<button type="button" data-testid="btn-agent-compact-history" onClick={()=>{setAgentOptionsOpen(false);onCompactHistory();}}
             disabled={isRunning||!activeSession.nativeBinding||!activeSession.items.some(i=>i.kind==='assistant')||activeSession.draft.status==='previewing'||!!activeSession.draft.partialRecovery} className="w-full flex items-center gap-2 px-2 py-2 rounded text-[12px] vt-hover disabled:opacity-40" title={L('需单次确认，可能消耗模型额度；不删除聊天。','Single consent, possible model quota; chat remains.')}>{L('压缩本会话上下文','Compact this conversation')}</button>}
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
                disabled={isRunning || !providerReady}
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
                      <AgentBrandIcon id={s.provider} size={15}/>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium" style={{ color: 'var(--text)' }}>
                          {s.title}
                        </div>
                        <div className="text-[9.5px] truncate" style={{ color: 'var(--text-faint)' }}>
                          {s.provider === 'local' ? L('旧本地（已停用）','Retired Local') : s.provider} · {s.items.filter((i) => i.kind === 'user').length} {L('轮', 'turn(s)')}
                          {s.externalSessionId ? ` · #${s.externalSessionId.slice(0, 6)}` : ''}
                        </div>
                      </div>
                    </button>
                    {s.status !== 'running' && !s.readOnly && s.provider!=='cloud'&&s.provider!=='local' && (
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

      {specialistOpen&&specialistPanel?specialistPanel:<>
      {workMemoryPanel}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4">
        {items.length === 0 ? (
          <div className="min-h-[48%] flex flex-col items-center justify-center text-center px-3 gap-2">
            <div className="text-[15px] font-medium" style={{color:'var(--text)'}}>{L('想怎么剪？','How would you edit it?')}</div>
            <p className="text-[12px] leading-relaxed" style={{color:'var(--text-dim)'}}>
              {L('直接告诉导演你的目标；需要时会自己分派专项，左边实时预览。','Tell the director your goal; it delegates when needed and updates the preview.')}
            </p>
          </div>
        ) : (
          items.map((item,index) => {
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
              if(index>0&&items[index-1].kind==='tool')return null;
              const end=items.findIndex((t,i)=>i>index&&t.kind!=='tool');
              const batch=items.slice(index,end===-1?undefined:end).filter((t):t is Extract<typeof item,{kind:'tool'}>=>t.kind==='tool');
              const running=batch.filter(t=>t.status==='running').length,failed=batch.filter(t=>t.status==='error').length,unknown=batch.filter(t=>t.status==='unknown').length,done=batch.filter(t=>t.status==='done').length;
              const current=[...batch].reverse().find(t=>t.status==='running')??batch[batch.length-1];
              const english=L('中文','English')==='English';
              return <details key={item.id} data-testid="agent-tool-trace-group" className="text-[11px]" style={{color:'var(--text-dim)'}}>
                <summary className="list-none cursor-pointer flex gap-2 items-center py-1.5">
                  {current.id===displayToolId&&activeSession?<MascotStatus visual={directorToolMascot(current,activeSession.id,freshMascotTool===current.id?activeSession.activeRunId:undefined)} scope={'director:'+activeSession.id} size={22} visible={!collapsed}/>:running?<Loader2 size={12} className="animate-spin"/>:failed?<AlertCircle size={12} style={{color:'#EF4444'}}/>:<Wrench size={12}/>}
                  <span className="truncate font-medium" style={{color:'var(--text)'}}>{editorToolLabel(current.toolName,english)}{batch.length>1?' · '+L(batch.length+' 次工具调用',batch.length+' tool calls'):''}</span>
                  <span className="ml-auto whitespace-nowrap text-[10px]">{running?L('进行中','Running'):failed?L(failed+' 失败',failed+' failed'):unknown?L(unknown+' 未知',unknown+' unknown'):L(done+' 已返回',done+' returned')}</span><ChevronDown size={11}/>
                </summary>
                <div className="pl-4 border-l space-y-1.5" style={{borderColor:'var(--stroke)'}}>
                {batch.map(t=><details key={t.id} data-status={t.status}>
                  <summary className="cursor-pointer flex flex-wrap items-center gap-1 py-1">
                    <span>{editorToolLabel(t.toolName,english)}</span><span className="text-[10px] opacity-75">{L(({running:'进行中',done:'已返回',error:'失败',unknown:'未知'})[t.status],t.status)}{t.durationMs!==undefined?' · '+t.durationMs+'ms':''}</span>
                  </summary>
                  <div className="pl-2 break-all whitespace-pre-wrap select-text text-[10px]">
                    <div>{t.toolName}</div>
                    {t.argsSummary&&<div>{L('参数摘要：','Arguments: ')}{t.argsSummary}</div>}
                    {t.resultSummary&&<div>{L('返回摘要：','Result: ')}{t.resultSummary}</div>}
                    {t.resultRefs?.map((r,i)=><button type="button" key={i} data-testid={'agent-result-ref-'+r.kind} className="mr-1 px-1.5 py-1 rounded vt-hover" onClick={()=>onSelectResultRef(r)}>{r.kind==='time'?<Clock size={10}/>:<Film size={10}/>} {r.label}</button>)}
                    <p className="opacity-70">{L('工具返回不代表项目已保存或已导出。','A tool result does not establish project save or export.')}</p>
                  </div>
                </details>)}
                </div>
              </details>;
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
                  <div
                    className="text-[11.5px] leading-relaxed whitespace-pre-wrap break-words select-text px-1"
                    style={{ color: 'var(--text)' }}
                  >
                    {item.executionClaim==='unverified'&&<div data-testid="agent-unverified-model-prose" className="mb-1 text-[10px] font-medium" style={{color:'var(--text-dim)'}}>{L('模型文字 · 非工具、剪辑或保存回执','Model prose · not a tool, edit or save receipt')}</div>}
                    <AgentMessageMarkdown text={item.text} streaming={item.streaming} />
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
                    {item.id===currentApprovalId?<MascotStatus visual={{pose:'waiting',label:['等待用户授权','Waiting for authorization']}} scope={'director:'+activeSession?.id} size={24} motion={false} visible={!collapsed}/>:<ShieldAlert size={13} style={{ color: 'var(--accent)' }} />}
                    <span>{apr.title}</span>
                  </div>
                  {apr.command && (
                    <div className="mono-num text-[10px] px-2 py-1 rounded break-all" style={{ background: 'var(--bg)', color: 'var(--text-dim)' }}>
                      {apr.command}
                    </div>
                  )}
                  {apr.detail && (
                    <div className="text-[10.5px] whitespace-pre-line break-words" style={{ color: 'var(--text-dim)' }}>
                      {apr.detail}
                    </div>
                  )}
                  {apr.scope==='specialist-consultation'&&apr.scopeDetails&&<details className="text-[10px]" style={{color:'var(--text-dim)'}}><summary className="cursor-pointer">{L('展开具体范围','Show exact scope')}</summary><div className="max-h-28 overflow-y-auto whitespace-pre-line break-words">{apr.scopeDetails}</div></details>}
                  {apr.status === 'pending' && activeSession ? (
                    <div className="flex items-center gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => onResolveApproval(activeSession.id, apr.requestId, 'approved')}
                        className="px-2.5 py-1 rounded-md text-[10.5px] font-semibold"
                        style={{ background: 'var(--accent)', color: '#FFFFFF' }}
                      >
                        {apr.scope==='specialist-consultation'?L('开始协作','Run specialists'):L('允许本次', 'Approve')}
                      </button>
                      {apr.scope!=='specialist-consultation'&&<button
                        type="button"
                        onClick={() => onResolveApproval(activeSession.id, apr.requestId, 'approved_session')}
                        className="vt-btn px-2.5 py-1 rounded-md text-[10.5px]"
                        style={{ background: 'var(--button)', color: 'var(--text)' }}
                      >
                        {L('本会话允许', 'Allow Session')}
                      </button>}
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
                    <span className="font-semibold inline-flex items-center gap-1" style={{ color: 'var(--text)' }}>
                      {item.id===currentDraftId&&<MascotStatus visual={{pose:'review',label:['草稿待审阅','Draft awaits review']}} scope={'director:'+activeSession?.id} size={24} motion={false} visible={!collapsed}/>}
                      {dr.status === 'previewing'
                        ? dr.partial?L('部分完成 · 待审阅','Partial result · Review required'):L('草稿预览待提交', 'Draft Ready for Review')
                        : dr.status === 'committed'
                        ? L('已提交到时间线', 'Committed to Timeline')
                        : activeSession?.draft.partialRecovery&&dr.runId===activeSession.draft.runId?L('部分草稿审阅已中断 · 可恢复','Partial preview interrupted · recoverable'):L('草稿已放弃', 'Draft Discarded')}
                    </span>
                    <span className="text-[10px] mono-num" style={{ color: 'var(--text-faint)' }}>
                      {dr.summary}
                    </span>
                  </div>
                  {dr.qualityReview&&<div className="text-[11px] leading-relaxed space-y-1" data-testid="director-creative-review">
                    <div className="font-medium">{dr.qualityReview.status==='sampled'?L('已完成本地抽帧检查（非审美认证）','Local frame samples checked (not aesthetic certification)'):L('创意审片尚未闭环','Creative review not complete')}</div>
                    <div>{dr.qualityReview.reviewedScenes}/{dr.qualityReview.plannedScenes} {L('场景','scenes')} · {dr.qualityReview.sampleCount} {L('实际帧','actual frames')} · {dr.qualityReview.audioStatus==='silent-no-audio-track'?L('未检测到音频轨片段','No active audio clips'):dr.qualityReview.audioStatus==='local-mix-measured'?L('已测本地混音指标（非听辨）','Local mix measured (not listening)'):L('未核验声音','Audio not verified')}</div>
                    {dr.qualityReview.storyboard&&<div className="break-all">{L('分镜文件：','Storyboard: ')}{dr.qualityReview.storyboard}</div>}
                    {dr.qualityReview.warnings.length>0&&<div>{L('有待处理的问题：','Review warnings: ')}{dr.qualityReview.warnings.length}</div>}
                  </div>}
                  {dr.status === 'previewing' && activeSession && (
                    <div className="flex items-center gap-1.5">
                      {onCommitSaveDraft&&!dr.partial&&<button type="button" onClick={()=>onCommitSaveDraft(activeSession.id)} data-testid="btn-agent-commit-save-draft" className="px-2.5 py-1 rounded-md text-[10.5px] font-semibold" style={{background:'var(--accent)',color:'#fff'}}>{L('应用并保存','Apply & save')}</button>}
                      <button
                        type="button"
                        onClick={() => onCommitDraft(activeSession.id)}
                        data-testid="btn-agent-commit-draft"
                        className="px-2.5 py-1 rounded-md text-[10.5px] font-semibold"
                        style={{ background: 'var(--accent)', color: '#FFFFFF' }}
                      >
                        {L('仅应用', 'Apply only')}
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
                  {dr.status==='discarded'&&activeSession?.draft.status==='discarded'&&activeSession.draft.partialRecovery&&dr.runId===activeSession.draft.runId&&<div className="flex gap-2"><button className="vt-btn rounded-md px-2 py-1" onClick={()=>onRestorePartial?.(activeSession.id)}>{L('恢复部分草稿','Restore partial preview')}</button><button className="vt-btn rounded-md px-2 py-1" onClick={()=>onDiscardDraft(activeSession.id)}>{L('放弃检查点','Discard checkpoint')}</button></div>}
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
                  {item.id===currentTerminalId?<MascotStatus visual={{pose:'error',label:['本轮未完成','Turn failed']}} scope={'director:'+activeSession?.id} size={24} motion={false} visible={!collapsed}/>:<AlertCircle size={13} className="shrink-0 mt-0.5" />}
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
                {item.id===currentTerminalId&&<MascotStatus visual={{pose:'cancel',label:['已停止','Stopped']}} scope={'director:'+activeSession?.id} size={24} motion={false} visible={!collapsed}/>} {item.message}
              </div>
            );
          })
        )}
        {specialistActivity}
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

        {!isRunning&&!historicLocal&&!collapsed&&<CreativeChoiceCard questions={creativeQuestions} selection={creativeSelection} open={creativeOpen} disabled={submittingFiles} onToggle={()=>setCreativeState({scope:creativeScope,open:!creativeOpen,selection:creativeSelection})} onChoose={(field,id)=>setCreativeState({scope:creativeScope,open:true,selection:{...creativeSelection,[field]:id}})} onReset={()=>setCreativeState({scope:creativeScope,open:true,selection:{}})}/>}
        <div data-testid="director-chat-composer"
          className="director-chat-composer p-2 space-y-2"
        >
          {historicLocal && <div className="text-[11px] leading-relaxed py-2" style={{color:'var(--text-dim)'}}>
            {L('原会话仅供查看。历史与原工程均保留；请使用当前已验证的外部 Agent 新建会话。','Original conversation is read-only. History and project are retained. Start a new chat with the current verified external Agent.')}
            <button disabled={!providerReady} className="ml-2 underline disabled:opacity-50" onClick={onNewSession}>{L('新建会话','New chat')}</button>
          </div>}
          {!historicLocal&&<p className="text-[10px]" style={{color:'var(--text-dim)'}}>{L('直接聊天附件暂未验证；请导入本项目素材，再通过引用菜单选择。','Direct chat attachments are unverified. Import project media, then choose a reference.')}</p>}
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
            <div className="flex items-center gap-1 min-w-0 flex-1">
              <button type="button" data-testid="director-import-media" title={L('导入项目素材（不会直接上传给外置 Agent）','Import project media (not direct upload to external Agent)')} onClick={onImportMedia} disabled={isRunning||historicLocal} className="vt-hover rounded-md p-2 disabled:opacity-40"><Plus size={16}/></button>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setAttachMenuOpen((v) => !v)}
                  data-testid="agent-attach-toggle"
                  className="vt-btn inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px]"
                  style={{ background: 'var(--button)', color: 'var(--text-dim)' }}
                  title={L('引用素材、播放头或选区', 'Attach media, playhead, or selection')}
                >
                  <Paperclip size={11} />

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

              <AgentConnectionPicker provider={provider} providerStatuses={providerStatuses} selectedModel={selectedModel} selectedEffort={selectedEffort}
                connectorEnabled={connectorEnabled} onChangeProvider={onChangeProvider} onChangeModel={onChangeModel} onChangeEffort={onChangeEffort}
                onOpenSettings={onOpenSettings} onOpenPluginCenter={onOpenPluginCenter} onRefreshProvider={onRefreshProvider}
                disabled={isRunning} collapsed={collapsed}/>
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
        </div>
      </div>
      </>}
      </aside>
    </div>
  );
};
