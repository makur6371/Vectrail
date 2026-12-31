import React, { useEffect, useMemo, useState } from 'react';
import {
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDashed,
  Download,
  Eye,
  Film,
  Layers,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import type { MagicBackend } from '../../main/magic/agentConnect';
import type { EditorSnapshot } from '../../main/state';
import {
  applyCodeMotionPresetLines,
  CODE_MOTION_PRESETS,
  CodeMotionPresetMeta,
  CodeMotionSpec,
  formatCodeMotionPresetLines,
} from '../../shared/codeMotionTemplates';
import {
  buildTemplateFromProject,
  compileTemplateExecutionPrompt,
  EDITING_SKILLS_32,
  EDITING_TEMPLATE_CATEGORIES,
  EDITING_TEMPLATES,
  EditingSkillCategory,
  EditingTemplateRecipe,
} from '../../shared/editingTemplates';
import { Project } from '../../shared/types';
import { useI18n } from '../i18n';

import { ReferenceGridPanel } from './ReferenceGridPanel';
import { ReferenceTutorialPanel } from './ReferenceTutorialPanel';
import { ReferenceWealthPanel } from './ReferenceWealthPanel';
import { ReferenceTalkPanel } from './ReferenceTalkPanel';
import { ReferenceLaunchEffectsPanel } from './ReferenceLaunchEffectsPanel';
import { ReferenceZhouPanel } from './ReferenceZhouPanel';
import { ReferenceToolsPanel } from './ReferenceToolsPanel';
import { ReferenceSuperDouPanel } from './ReferenceSuperDouPanel';

type StudioSubTab = 'recipes' | 'motion' | 'tutorial' | 'grid' | 'skills';

const SKILL_CATEGORY_LABELS: Array<{ id: 'all' | EditingSkillCategory; en: string; zh: string }> = [
  { id: 'all', en: 'All', zh: '全部' },
  { id: 'ingest', en: 'Ingest', zh: '素材' },
  { id: 'audio', en: 'Audio', zh: '音频' },
  { id: 'pacing', en: 'Pacing', zh: '节奏' },
  { id: 'visual', en: 'Visual', zh: '视觉' },
  { id: 'polish', en: 'Polish', zh: '精修' },
  { id: 'delivery', en: 'QA', zh: '交付' },
];

const MOTION_ACCENTS = ['#FF4A1C', '#38BDF8', '#30D158', '#A78BFA', '#FBBF24'];

export const TemplateStudio: React.FC<{
  project: Project;
  backend: MagicBackend;
  isRunning: boolean;
  cliModels: Record<'claude' | 'codex', string>;
  cliEffort: string;
  onApplyPrompt: (prompt: string, customizeOnly?: boolean) => void;
  onSubmitTemplate: (
    prompt: string,
    backend: MagicBackend,
    options?: { model?: string; effort?: string }
  ) => void;
  onSnapshotApplied?: (snap: EditorSnapshot, placedClipId?: string) => void;
  onNotify?: (msg: string, tone?: 'info' | 'error') => void;
}> = ({
  project,
  backend,
  isRunning,
  cliModels,
  cliEffort,
  onApplyPrompt,
  onSubmitTemplate,
  onSnapshotApplied,
  onNotify,
}) => {
  const { locale, L } = useI18n();
  const [subTab, setSubTab] = useState<StudioSubTab>('recipes');
  const [referenceType, setReferenceType] = useState<'tutorial' | 'wealth' | 'talk' | 'launch' | 'zhou' | 'tools' | 'superdou'>('tutorial');

  // Recipes + custom user templates
  const [userTemplates, setUserTemplates] = useState<EditingTemplateRecipe[]>([]);
  const [catFilter, setCatFilter] = useState<'all' | EditingTemplateRecipe['category']>('all');
  const [query, setQuery] = useState('');
  const [expandedTplId, setExpandedTplId] = useState<string | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [savePrompt, setSavePrompt] = useState('');
  const [savingTpl, setSavingTpl] = useState(false);

  // Skills matrix
  const [skillTierFilter, setSkillTierFilter] = useState<'core16' | 'all32'>('core16');
  const [skillCatFilter, setSkillCatFilter] = useState<'all' | EditingSkillCategory>('all');

  // Code Motion preset studio
  const [selectedPresetId, setSelectedPresetId] = useState<CodeMotionPresetMeta['id']>('flowchart_steps');
  const selectedPreset = useMemo(
    () => CODE_MOTION_PRESETS.find((p) => p.id === selectedPresetId) ?? CODE_MOTION_PRESETS[0],
    [selectedPresetId]
  );
  const [motionSpec, setMotionSpec] = useState<CodeMotionSpec>(() => ({ ...CODE_MOTION_PRESETS[0].defaultSpec }));
  const [motionLinesText, setMotionLinesText] = useState<string>(() =>
    formatCodeMotionPresetLines(CODE_MOTION_PRESETS[0], CODE_MOTION_PRESETS[0].defaultSpec)
  );
  const [motionPreviewImg, setMotionPreviewImg] = useState<string | null>(null);
  const [motionPreviewTimes, setMotionPreviewTimes] = useState<number[]>([]);
  const [motionBusy, setMotionBusy] = useState<'preview' | 'render' | null>(null);
  const [motionErr, setMotionErr] = useState<string | null>(null);

  useEffect(() => {
    void window.vectrail
      .listUserTemplates()
      .then(setUserTemplates)
      .catch((error: unknown) => onNotify?.(error instanceof Error ? error.message : String(error), 'error'));
  }, []);

  const selectMotionPreset = (preset: CodeMotionPresetMeta) => {
    setSelectedPresetId(preset.id);
    const nextSpec: CodeMotionSpec = { ...preset.defaultSpec };
    setMotionSpec(nextSpec);
    setMotionLinesText(formatCodeMotionPresetLines(preset, nextSpec));
    setMotionPreviewImg(null);
    setMotionPreviewTimes([]);
    setMotionErr(null);
  };

  const skillNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of EDITING_SKILLS_32) {
      map.set(s.id, locale === 'zh' ? s.nameZh : s.name);
    }
    return map;
  }, [locale]);

  const allRecipes = useMemo(() => [...userTemplates, ...EDITING_TEMPLATES], [userTemplates]);

  const filteredRecipes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allRecipes.filter((tpl) => {
      if (catFilter !== 'all' && tpl.category !== catFilter) return false;
      if (!q) return true;
      return [
        tpl.name,
        tpl.nameZh,
        tpl.description,
        tpl.descriptionZh,
        tpl.prompt,
        tpl.promptZh,
        tpl.aspect,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [allRecipes, catFilter, query]);

  const visibleSkills = useMemo(() => {
    return EDITING_SKILLS_32.filter((s) => {
      if (skillTierFilter === 'core16' && s.tier !== 'core16') return false;
      if (skillCatFilter !== 'all' && s.category !== skillCatFilter) return false;
      return true;
    });
  }, [skillTierFilter, skillCatFilter]);

  const openSaveFromProject = () => {
    const draft = buildTemplateFromProject(project);
    setSaveName(locale === 'zh' ? draft.nameZh : draft.name);
    setSavePrompt(locale === 'zh' ? draft.promptZh : draft.prompt);
    setSaveOpen(true);
  };

  const handleSaveCustomTemplate = async () => {
    if (!saveName.trim() || !savePrompt.trim()) {
      onNotify?.(L('请填写模板名称和剪辑指令', 'Please enter both template name and prompt'), 'error');
      return;
    }
    setSavingTpl(true);
    try {
      const draft = buildTemplateFromProject(project, {
        name: saveName.trim(),
        prompt: savePrompt.trim(),
      });
      const nextList = await window.vectrail.saveUserTemplate(draft);
      setUserTemplates(nextList);
      setSaveOpen(false);
      setCatFilter('all');
      onNotify?.(L(`已保存模板「${draft.nameZh}」`, `Saved template "${draft.name}"`), 'info');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSavingTpl(false);
    }
  };

  const handleDeleteCustomTemplate = async (id: string) => {
    try {
      const nextList = await window.vectrail.deleteUserTemplate(id);
      setUserTemplates(nextList);
      onNotify?.(L('已删除自定义模板', 'Deleted custom template'), 'info');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleImportTemplates = async () => {
    try {
      const res = await window.vectrail.importUserTemplatesDialog();
      if (res.canceled) return;
      setUserTemplates(res.templates);
      onNotify?.(
        L(`成功导入 ${res.importedCount} 套模板`, `Imported ${res.importedCount} template(s)`),
        'info'
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleExportTemplates = async () => {
    if (!userTemplates.length) {
      onNotify?.(L('当前没有可导出的自定义模板，请先保存当前工程', 'Save at least one custom template before exporting'), 'error');
      return;
    }
    try {
      const res = await window.vectrail.exportUserTemplatesDialog();
      if (!res.canceled && res.filePath) {
        onNotify?.(L(`已导出到 ${res.filePath}`, `Exported templates to ${res.filePath}`), 'info');
      }
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const buildCurrentMotionSpec = (): CodeMotionSpec =>
    applyCodeMotionPresetLines(selectedPreset, motionLinesText, {
      ...motionSpec,
      template: selectedPreset.id,
      width: project.width,
      height: project.height,
    });

  const handlePreviewMotion = async () => {
    if (motionBusy) return;
    setMotionBusy('preview');
    setMotionErr(null);
    try {
      const res = await window.vectrail.previewCodeMotion(buildCurrentMotionSpec());
      setMotionPreviewImg(`data:image/jpeg;base64,${res.base64}`);
      setMotionPreviewTimes(res.times);
    } catch (err) {
      setMotionErr(err instanceof Error ? err.message : String(err));
    } finally {
      setMotionBusy(null);
    }
  };

  const handleRenderAndPlaceMotion = async () => {
    if (motionBusy) return;
    setMotionBusy('render');
    setMotionErr(null);
    try {
      const res = await window.vectrail.renderCodeMotion(buildCurrentMotionSpec());
      onSnapshotApplied?.(res.snapshot, res.clipId);
      onNotify?.(
        L(
          `动效「${selectedPreset.nameZh}」已渲染并落轨 (${res.rendered.duration.toFixed(1)}s)`,
          `Rendered & placed "${selectedPreset.name}" (${res.rendered.duration.toFixed(1)}s)`
        ),
        'info'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setMotionErr(msg);
      onNotify?.(msg, 'error');
    } finally {
      setMotionBusy(null);
    }
  };

  return (
    <div className="flex flex-col min-h-0 flex-1 space-y-2">
      {/* Sub-navigation bar */}
      <div
        className="grid gap-1 p-0.5 rounded-lg shrink-0"
        style={{ background: 'var(--bg)', border: '1px solid var(--stroke)', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }}
      >
        <button
          onClick={() => setSubTab('recipes')}
          className="inline-flex items-center justify-center gap-1 py-1 rounded-md text-[10px] font-semibold transition-colors"
          style={{
            background: subTab === 'recipes' ? 'var(--raised)' : 'transparent',
            color: subTab === 'recipes' ? 'var(--text)' : 'var(--text-dim)',
          }}
        >
          <Film size={11} />
          <span>{L(`成片 (${allRecipes.length})`, `Recipes (${allRecipes.length})`)}</span>
        </button>
        <button
          onClick={() => setSubTab('motion')}
          className="inline-flex items-center justify-center gap-1 py-1 rounded-md text-[10px] font-semibold transition-colors"
          style={{
            background: subTab === 'motion' ? 'var(--raised)' : 'transparent',
            color: subTab === 'motion' ? 'var(--text)' : 'var(--text-dim)',
          }}
        >
          <Sparkles size={11} />
          <span>{L(`动效 (${CODE_MOTION_PRESETS.length})`, `Motion (${CODE_MOTION_PRESETS.length})`)}</span>
        </button>
        <button
          onClick={() => setSubTab('tutorial')}
          className="inline-flex items-center justify-center gap-1 py-1 rounded-md text-[10px] font-semibold transition-colors"
          style={{ background: subTab === 'tutorial' ? 'var(--raised)' : 'transparent', color: subTab === 'tutorial' ? 'var(--text)' : 'var(--text-dim)' }}
        >
          <span>{L('参考剪法', 'References')}</span>
        </button>
        <button
          onClick={() => setSubTab('grid')}
          className="inline-flex items-center justify-center gap-1 py-1 rounded-md text-[10px] font-semibold transition-colors"
          style={{ background: subTab === 'grid' ? 'var(--raised)' : 'transparent', color: subTab === 'grid' ? 'var(--text)' : 'var(--text-dim)' }}
        >
          <span>{L('网格背景', 'Grids')}</span>
        </button>
        <button
          onClick={() => setSubTab('skills')}
          className="inline-flex items-center justify-center gap-1 py-1 rounded-md text-[10px] font-semibold transition-colors"
          style={{
            background: subTab === 'skills' ? 'var(--raised)' : 'transparent',
            color: subTab === 'skills' ? 'var(--text)' : 'var(--text-dim)',
          }}
        >
          <Layers size={11} />
          <span>{L('16/32 技能', '16/32 Skills')}</span>
        </button>
      </div>

      {subTab === 'tutorial' ? (
        <div className="overflow-y-auto min-h-0">
          <div className="flex flex-wrap gap-1">
            <button className="vt-btn p-1 text-xs" aria-pressed={referenceType === 'tutorial'} onClick={() => setReferenceType('tutorial')}>{L('教程讲解', 'Tutorial')}</button>
            <button className="vt-btn p-1 text-xs" aria-pressed={referenceType === 'wealth'} onClick={() => setReferenceType('wealth')}>{L('数据讲解', 'Data explainer')}</button>
            <button className="vt-btn p-1 text-xs" aria-pressed={referenceType === 'talk'} onClick={() => setReferenceType('talk')}>{L('口播对比', 'Speech A/B')}</button>
            <button className="vt-btn p-1 text-xs" aria-pressed={referenceType === 'launch'} onClick={() => setReferenceType('launch')}>{L('发布动效', 'Launch effects')}</button>
            <button className="vt-btn p-1 text-xs" aria-pressed={referenceType === 'zhou'} onClick={() => setReferenceType('zhou')}>{L('教程资源', 'Tutorial assets')}</button>
            <button className="vt-btn p-1 text-xs" aria-pressed={referenceType === 'superdou'} onClick={() => setReferenceType('superdou')}>{L('口播动效', 'Speech motion')}</button>
            <button className="vt-btn p-1 text-xs" aria-pressed={referenceType === 'tools'} onClick={() => setReferenceType('tools')}>{L('剪辑组件', 'Edit components')}</button>
          </div>
          {referenceType === 'superdou'
            ? <ReferenceSuperDouPanel project={project} zh={locale === 'zh'} onSnapshotApplied={onSnapshotApplied} onNotify={onNotify} />
            : referenceType === 'tutorial'
            ? <ReferenceTutorialPanel project={project} zh={locale === 'zh'} onSnapshotApplied={onSnapshotApplied} onNotify={onNotify} />
            : referenceType === 'wealth'
              ? <ReferenceWealthPanel project={project} zh={locale === 'zh'} onSnapshotApplied={onSnapshotApplied} onNotify={onNotify} />
              : referenceType === 'talk'
                ? <ReferenceTalkPanel project={project} zh={locale === 'zh'} onSnapshotApplied={onSnapshotApplied} onNotify={onNotify} />
                : referenceType === 'launch'
                  ? <ReferenceLaunchEffectsPanel project={project} zh={locale === 'zh'} onSnapshotApplied={onSnapshotApplied} onNotify={onNotify} />
                  : referenceType === 'zhou'
                    ? <ReferenceZhouPanel project={project} zh={locale === 'zh'} onSnapshotApplied={onSnapshotApplied} onNotify={onNotify} />
                    : <ReferenceToolsPanel project={project} zh={locale === 'zh'} onSnapshotApplied={onSnapshotApplied} onNotify={onNotify} />}
        </div>
      ) : subTab === 'grid' ? (
        <ReferenceGridPanel project={project} zh={locale === 'zh'} onSnapshotApplied={onSnapshotApplied} onNotify={onNotify} />
      ) : subTab === 'recipes' ? (
        <>
          {/* Toolbar: save current + import/export + search */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => (saveOpen ? setSaveOpen(false) : openSaveFromProject())}
              className="vt-btn inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium shrink-0"
              style={{
                background: saveOpen ? 'var(--accent)' : 'var(--button)',
                color: saveOpen ? '#FFF' : 'var(--text)',
              }}
              title={L('把当前时间轴特征存为我的模板', 'Save active timeline setup as custom template')}
            >
              <BookmarkPlus size={11} />
              <span>{L('存当前为模板', 'Save Current')}</span>
            </button>
            <button
              onClick={() => void handleImportTemplates()}
              className="vt-btn inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[10px] shrink-0"
              style={{ background: 'var(--button)', color: 'var(--text-dim)' }}
              title={L('导入 JSON 模板包', 'Import JSON templates')}
            >
              <Upload size={11} />
            </button>
            <button
              onClick={() => void handleExportTemplates()}
              className="vt-btn inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[10px] shrink-0"
              style={{ background: 'var(--button)', color: 'var(--text-dim)' }}
              title={L('导出自定义模板包', 'Export custom templates')}
            >
              <Download size={11} />
            </button>
            <div
              className="flex items-center gap-1 flex-1 min-w-0 px-2 py-1 rounded-md"
              style={{ background: 'var(--bg)', border: '1px solid var(--stroke)' }}
            >
              <Search size={11} style={{ color: 'var(--text-faint)' }} className="shrink-0" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={L('搜模板/竖屏/调色...', 'Search templates...')}
                className="bg-transparent text-[10.5px] outline-none w-full min-w-0"
                style={{ color: 'var(--text)' }}
              />
            </div>
          </div>

          {/* Inline Save Current Project as Custom Template form */}
          {saveOpen && (
            <div
              className="p-2.5 rounded-lg space-y-2 shrink-0"
              style={{ background: 'var(--bg)', border: '1px solid var(--accent)' }}
            >
              <div className="text-[10.5px] font-semibold flex items-center justify-between">
                <span>{L('保存当前工程为模板', 'Save Current Timeline Setup')}</span>
                <span className="text-[9.5px] font-normal" style={{ color: 'var(--text-dim)' }}>
                  {project.width}×{project.height}
                </span>
              </div>
              <input
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                placeholder={L('模板名称（如：我的口播日系模板）', 'Template name...')}
                className="w-full px-2 py-1 rounded text-[11px] outline-none"
                style={{ background: 'var(--panel)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
              />
              <textarea
                value={savePrompt}
                onChange={(e) => setSavePrompt(e.target.value)}
                rows={2}
                placeholder={L('模板执行的剪辑指令...', 'Template execution prompt...')}
                className="w-full px-2 py-1 rounded text-[10.5px] outline-none resize-none"
                style={{ background: 'var(--panel)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
              />
              <div className="flex justify-end gap-1.5">
                <button
                  onClick={() => setSaveOpen(false)}
                  className="px-2 py-0.5 rounded text-[10px]"
                  style={{ background: 'var(--button)', color: 'var(--text-dim)' }}
                >
                  {L('取消', 'Cancel')}
                </button>
                <button
                  disabled={savingTpl}
                  onClick={() => void handleSaveCustomTemplate()}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[10px] font-semibold disabled:opacity-40"
                  style={{ background: 'var(--accent)', color: '#FFF' }}
                >
                  {savingTpl ? <Loader2 size={10} className="animate-spin" /> : <Plus size={10} />}
                  <span>{L('确认保存', 'Save')}</span>
                </button>
              </div>
            </div>
          )}

          {/* Category filter pills */}
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5 shrink-0 no-scrollbar">
            {EDITING_TEMPLATE_CATEGORIES.map((c) => {
              const count =
                c.id === 'all'
                  ? allRecipes.length
                  : allRecipes.filter((t) => t.category === c.id).length;
              if (c.id === 'custom' && count === 0 && catFilter !== 'custom') return null;
              const active = catFilter === c.id;
              return (
                <button
                  key={c.id}
                  onClick={() => setCatFilter(c.id)}
                  className="px-2 py-0.5 rounded-full text-[9.5px] shrink-0 transition-colors"
                  style={{
                    background: active ? 'var(--accent)' : 'var(--button)',
                    color: active ? '#FFF' : 'var(--text-dim)',
                  }}
                >
                  {locale === 'zh' ? c.labelZh : c.label}
                  {c.id === 'custom' ? ` (${count})` : ''}
                </button>
              );
            })}
          </div>

          {/* Recipes list */}
          <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
            {filteredRecipes.length === 0 ? (
              <div className="text-[11px] py-8 text-center" style={{ color: 'var(--text-faint)' }}>
                {L('没有匹配的模板', 'No matching templates')}
              </div>
            ) : (
              filteredRecipes.map((tpl) => {
                const targetPrompt = compileTemplateExecutionPrompt(tpl, locale === 'zh' ? 'zh' : 'en');
                const bp = tpl.blueprint;
                const isExpanded = expandedTplId === tpl.id;
                return (
                  <div
                    key={tpl.id}
                    data-testid={`template-card-${tpl.id}`}
                    className="p-2.5 rounded-lg space-y-1.5"
                    style={{ background: 'var(--bg)', border: '1px solid var(--stroke)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-semibold truncate">
                        {locale === 'zh' ? tpl.nameZh : tpl.name}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <span
                          className="px-1.5 py-0.5 rounded text-[9.5px]"
                          style={{
                            background: tpl.isCustom ? 'rgba(48,209,88,0.14)' : 'var(--raised)',
                            color: tpl.isCustom ? '#30D158' : 'var(--accent)',
                          }}
                        >
                          {locale === 'zh' ? tpl.badgeZh : tpl.badge}
                        </span>
                        {tpl.isCustom && (
                          <button
                            onClick={() => void handleDeleteCustomTemplate(tpl.id)}
                            className="p-0.5 rounded hover:bg-black/15"
                            style={{ color: 'var(--text-faint)' }}
                            title={L('删除自定义模板', 'Delete template')}
                          >
                            <Trash2 size={11} />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-[10px] leading-relaxed" style={{ color: 'var(--text-dim)' }}>
                      {locale === 'zh' ? tpl.descriptionZh : tpl.description}
                    </div>
                    {bp && (
                      <div className="flex flex-wrap items-center gap-1 text-[9px]" style={{ color: 'var(--text-dim)' }}>
                        <span
                          className="px-1.5 py-0.2 rounded"
                          style={{ background: 'var(--raised)', border: '1px solid var(--stroke)' }}
                        >
                          {bp.tracks.length} {L('轨', 'Tracks')}
                        </span>
                        <span
                          className="px-1.5 py-0.2 rounded"
                          style={{ background: 'var(--raised)', border: '1px solid var(--stroke)' }}
                        >
                          {bp.look}
                        </span>
                        {bp.boardStyle && (
                          <span
                            className="px-1.5 py-0.2 rounded"
                            style={{ background: 'var(--raised)', border: '1px solid var(--stroke)' }}
                          >
                            {L('板底', 'Board')}: {bp.boardStyle}
                          </span>
                        )}
                        {bp.captionPreset && bp.captionPreset !== 'off' && (
                          <span
                            className="px-1.5 py-0.2 rounded"
                            style={{ background: 'var(--raised)', border: '1px solid var(--stroke)' }}
                          >
                            {L('字幕', 'Sub')}: {bp.captionPreset}
                          </span>
                        )}
                        {bp.sfxCues && bp.sfxCues.length > 0 && (
                          <span
                            className="px-1.5 py-0.2 rounded"
                            style={{ background: 'var(--raised)', border: '1px solid var(--stroke)' }}
                          >
                            SFX: {bp.sfxCues.join('/')}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {tpl.skillIds.slice(0, 4).map((sid) => (
                        <span
                          key={sid}
                          className="px-1.5 py-0.2 rounded text-[9px]"
                          style={{ background: 'var(--panel)', color: 'var(--text-faint)', border: '1px solid var(--stroke)' }}
                        >
                          {skillNameMap.get(sid) ?? sid}
                        </span>
                      ))}
                      {tpl.skillIds.length > 4 && (
                        <span className="text-[9px] self-center" style={{ color: 'var(--text-faint)' }}>
                          +{tpl.skillIds.length - 4}
                        </span>
                      )}
                    </div>
                    {bp && isExpanded && (
                      <div
                        className="mt-1 p-2 rounded-md space-y-2 text-[9.5px]"
                        style={{ background: 'var(--panel)', border: '1px solid var(--stroke)' }}
                      >
                        <div className="leading-relaxed" style={{ color: 'var(--text-dim)' }}>
                          <span className="font-semibold" style={{ color: 'var(--text)' }}>
                            {L('复刻思路：', 'Methodology: ')}
                          </span>
                          {locale === 'zh' ? bp.stylePhilosophyZh : bp.stylePhilosophy}
                        </div>
                        <div className="space-y-1">
                          <div className="font-semibold" style={{ color: 'var(--text)' }}>
                            {L('多轨结构', 'Track Architecture')}
                          </div>
                          {bp.tracks.map((tr) => (
                            <div key={tr.track} className="flex items-start gap-1.5">
                              <span
                                className="px-1 py-0.2 rounded font-mono text-[8.5px] shrink-0"
                                style={{ background: 'var(--raised)', color: 'var(--accent)' }}
                              >
                                {tr.track}
                              </span>
                              <span style={{ color: 'var(--text-dim)' }}>
                                {locale === 'zh' ? tr.roleZh : tr.role}
                              </span>
                            </div>
                          ))}
                        </div>
                        <div className="space-y-1">
                          <div className="font-semibold" style={{ color: 'var(--text)' }}>
                            {L('素材清单自检', 'Required Media Check')}
                          </div>
                          {bp.requiredAssets.map((req, idx) => {
                            const ready = project.assets.some((a) =>
                              req.kind === 'video' ? a.kind === 'video' || a.kind === 'image' : a.kind === req.kind
                            );
                            return (
                              <div key={idx} className="flex items-center gap-1.5">
                                {ready ? (
                                  <CheckCircle2 size={10} className="shrink-0" style={{ color: '#30D158' }} />
                                ) : (
                                  <CircleDashed
                                    size={10}
                                    className="shrink-0"
                                    style={{ color: req.optional ? 'var(--text-faint)' : '#F59E0B' }}
                                  />
                                )}
                                <span style={{ color: ready ? 'var(--text)' : 'var(--text-dim)' }}>
                                  {locale === 'zh' ? req.slotZh : req.slot}
                                  {req.optional ? L(' (可选)', ' (optional)') : ''}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                        <div className="space-y-1">
                          <div className="font-semibold" style={{ color: 'var(--text)' }}>
                            {L('精确执行步骤与参数', 'Exact Steps & Parameters')}
                          </div>
                          {bp.steps.map((st, idx) => (
                            <div key={idx} className="space-y-0.5 pl-1.5 border-l" style={{ borderColor: 'var(--stroke)' }}>
                              <div className="font-medium" style={{ color: 'var(--text)' }}>
                                {locale === 'zh' ? st.phaseZh : st.phase}{' '}
                                <span className="font-mono text-[8.5px]" style={{ color: 'var(--accent)' }}>
                                  [{st.tool}]
                                </span>
                              </div>
                              <div className="font-mono text-[8.5px]" style={{ color: 'var(--text-faint)' }}>
                                {st.params}
                              </div>
                              <div style={{ color: 'var(--text-dim)' }}>
                                {locale === 'zh' ? st.detailZh : st.detail}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-1.5 pt-1">
                      {bp ? (
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          data-testid={`template-blueprint-${tpl.id}`}
                          onClick={() => setExpandedTplId(isExpanded ? null : tpl.id)}
                          className="vt-btn inline-flex items-center gap-0.5 px-2 py-1 rounded-full text-[9.5px]"
                          style={{ background: 'var(--panel)', color: 'var(--text-dim)', border: '1px solid var(--stroke)' }}
                        >
                          {isExpanded ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
                          <span>{L('配方拆解', 'Blueprint')}</span>
                        </button>
                      ) : (
                        <span />
                      )}
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          data-testid={`template-customize-${tpl.id}`}
                          onClick={() => onApplyPrompt(targetPrompt, true)}
                          className="vt-btn px-2.5 py-1 rounded-full text-[10px]"
                          style={{ background: 'var(--button)', color: 'var(--text)' }}
                        >
                          {L('编辑指令', 'Customize')}
                        </button>
                        <button
                          type="button"
                          disabled={isRunning || backend === 'local'}
                          data-testid={`template-apply-${tpl.id}`}
                          onClick={() =>
                            onSubmitTemplate(targetPrompt, backend, {
                              model: backend === 'claude' || backend === 'codex' ? cliModels[backend] || undefined : undefined,
                              effort: backend === 'claude' || backend === 'codex' ? cliEffort || undefined : undefined,
                            })
                          }
                          className="px-2.5 py-1 rounded-full text-[10px] font-semibold disabled:opacity-40"
                          style={{ background: 'var(--accent)', color: '#FFF' }}
                        >
                          {L('一键套用', 'Apply Now')}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </>
      ) : subTab === 'motion' ? (
        /* Code Motion Visual Preset Studio */
        <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-0.5">
          <div className="grid grid-cols-2 gap-1.5">
            {CODE_MOTION_PRESETS.map((preset) => {
              const active = preset.id === selectedPresetId;
              return (
                <button
                  key={preset.id}
                  onClick={() => selectMotionPreset(preset)}
                  className="text-left p-2 rounded-lg transition-colors space-y-0.5"
                  style={{
                    background: active ? 'var(--raised)' : 'var(--bg)',
                    border: `1px solid ${active ? 'var(--accent)' : 'var(--stroke)'}`,
                  }}
                >
                  <div className="text-[10.5px] font-semibold truncate" style={{ color: 'var(--text)' }}>
                    {locale === 'zh' ? preset.nameZh : preset.name}
                  </div>
                  <div className="text-[9px] truncate" style={{ color: active ? 'var(--accent)' : 'var(--text-faint)' }}>
                    {locale === 'zh' ? preset.badgeZh : preset.badge}
                  </div>
                </button>
              );
            })}
          </div>

          <div
            className="p-2.5 rounded-lg space-y-2"
            style={{ background: 'var(--bg)', border: '1px solid var(--stroke)' }}
          >
            <div className="text-[10px] leading-snug" style={{ color: 'var(--text-dim)' }}>
              {locale === 'zh' ? selectedPreset.descriptionZh : selectedPreset.description}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <label className="block text-[9.5px] mb-0.5" style={{ color: 'var(--text-faint)' }}>
                  {L('主标题', 'Title')}
                </label>
                <input
                  value={motionSpec.title ?? ''}
                  onChange={(e) => setMotionSpec((s) => ({ ...s, title: e.target.value }))}
                  className="w-full px-2 py-1 rounded text-[10.5px] outline-none"
                  style={{ background: 'var(--panel)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                />
              </div>
              <div>
                <label className="block text-[9.5px] mb-0.5" style={{ color: 'var(--text-faint)' }}>
                  {selectedPreset.fieldKind === 'lines'
                    ? L('文件名', 'Filename')
                    : L('副标题 / 时长(s)', 'Subtitle')}
                </label>
                {selectedPreset.fieldKind === 'lines' ? (
                  <input
                    value={motionSpec.filename ?? ''}
                    onChange={(e) => setMotionSpec((s) => ({ ...s, filename: e.target.value }))}
                    className="w-full px-2 py-1 rounded text-[10.5px] outline-none"
                    style={{ background: 'var(--panel)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                  />
                ) : (
                  <input
                    value={motionSpec.subtitle ?? ''}
                    onChange={(e) => setMotionSpec((s) => ({ ...s, subtitle: e.target.value }))}
                    className="w-full px-2 py-1 rounded text-[10.5px] outline-none"
                    style={{ background: 'var(--panel)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                  />
                )}
              </div>
            </div>

            {selectedPreset.fieldKind === 'before_after' ? (
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="block text-[9.5px] mb-0.5" style={{ color: 'var(--text-faint)' }}>
                    {L('左侧标签', 'Before Label')}
                  </label>
                  <input
                    value={motionSpec.beforeLabel ?? 'Before'}
                    onChange={(e) => setMotionSpec((s) => ({ ...s, beforeLabel: e.target.value }))}
                    className="w-full px-2 py-1 rounded text-[10.5px] outline-none"
                    style={{ background: 'var(--panel)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                  />
                </div>
                <div>
                  <label className="block text-[9.5px] mb-0.5" style={{ color: 'var(--text-faint)' }}>
                    {L('右侧标签', 'After Label')}
                  </label>
                  <input
                    value={motionSpec.afterLabel ?? 'After'}
                    onChange={(e) => setMotionSpec((s) => ({ ...s, afterLabel: e.target.value }))}
                    className="w-full px-2 py-1 rounded text-[10.5px] outline-none"
                    style={{ background: 'var(--panel)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                  />
                </div>
              </div>
            ) : selectedPreset.fieldKind === 'callout' ? (
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="block text-[9.5px] mb-0.5" style={{ color: 'var(--text-faint)' }}>
                    {L('准星 X (0..1)', 'Target X (0..1)')}
                  </label>
                  <input
                    type="number"
                    min={0.1}
                    max={0.9}
                    step={0.05}
                    value={motionSpec.targetX ?? 0.55}
                    onChange={(e) => setMotionSpec((s) => ({ ...s, targetX: Number(e.target.value) || 0.5 }))}
                    className="w-full px-2 py-1 rounded text-[10.5px] outline-none"
                    style={{ background: 'var(--panel)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                  />
                </div>
                <div>
                  <label className="block text-[9.5px] mb-0.5" style={{ color: 'var(--text-faint)' }}>
                    {L('准星 Y (0..1)', 'Target Y (0..1)')}
                  </label>
                  <input
                    type="number"
                    min={0.1}
                    max={0.9}
                    step={0.05}
                    value={motionSpec.targetY ?? 0.45}
                    onChange={(e) => setMotionSpec((s) => ({ ...s, targetY: Number(e.target.value) || 0.5 }))}
                    className="w-full px-2 py-1 rounded text-[10.5px] outline-none"
                    style={{ background: 'var(--panel)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                  />
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-[9.5px] mb-0.5" style={{ color: 'var(--text-faint)' }}>
                  {selectedPreset.fieldKind === 'metrics'
                    ? L('每行一项（格式：指标名: 数值）', 'One metric per line (Label: Value)')
                    : selectedPreset.fieldKind === 'lines'
                    ? L('代码内容（每行一条）', 'Code lines (one per line)')
                    : L('条目内容（每行一条）', 'Items (one per line)')}
                </label>
                <textarea
                  rows={4}
                  value={motionLinesText}
                  onChange={(e) => setMotionLinesText(e.target.value)}
                  className="w-full px-2 py-1.5 rounded text-[10.5px] outline-none resize-none font-mono"
                  style={{ background: 'var(--panel)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                />
              </div>
            )}

            {/* Options bar: duration, accent color, transparent/dark */}
            {(selectedPresetId === 'reality_callout' || selectedPresetId === 'anime_scene') && (
              <div>
                <label className="block text-[9.5px] mb-0.5" style={{ color: 'var(--text-faint)' }}>
                  {L('背景/截图素材（可选，不选则用内置样例）', 'Scene / Screenshot Image (optional)')}
                </label>
                <select
                  value={motionSpec.imagePath ?? ''}
                  onChange={(e) =>
                    setMotionSpec((s) => ({
                      ...s,
                      imagePath: e.target.value || undefined,
                    }))
                  }
                  className="w-full px-2 py-1 rounded text-[10.5px] outline-none"
                  style={{ background: 'var(--panel)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                >
                  <option value="">{L('使用内置默认画面', 'Built-in Default Scene')}</option>
                  {project.assets
                    .filter((a) => a.kind === 'image')
                    .map((a) => (
                      <option key={a.id} value={a.path}>
                        {a.name}
                      </option>
                    ))}
                </select>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex items-center gap-1.5 text-[10px]">
                <span style={{ color: 'var(--text-faint)' }}>{L('时长', 'Dur')}</span>
                <input
                  type="number"
                  min={1}
                  max={30}
                  step={0.5}
                  value={motionSpec.duration ?? 4}
                  onChange={(e) => setMotionSpec((s) => ({ ...s, duration: Math.max(1, Number(e.target.value) || 4) }))}
                  className="w-12 px-1.5 py-0.5 rounded text-[10px] outline-none mono-num"
                  style={{ background: 'var(--panel)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
                />
                <span style={{ color: 'var(--text-faint)' }}>s</span>
              </div>

              <div className="flex items-center gap-1">
                {MOTION_ACCENTS.map((hex) => (
                  <button
                    key={hex}
                    onClick={() => setMotionSpec((s) => ({ ...s, accentColor: hex }))}
                    className="w-3.5 h-3.5 rounded-full transition-transform"
                    style={{
                      background: hex,
                      transform: motionSpec.accentColor === hex ? 'scale(1.22)' : 'scale(1)',
                      outline: motionSpec.accentColor === hex ? '1.5px solid #fff' : 'none',
                    }}
                    title={hex}
                  />
                ))}
              </div>

              <div className="flex items-center gap-2 text-[10px]">
                <label className="inline-flex items-center gap-1 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(motionSpec.transparent)}
                    onChange={(e) => setMotionSpec((s) => ({ ...s, transparent: e.target.checked }))}
                  />
                  <span>{L('透明', 'Alpha')}</span>
                </label>
                <label className="inline-flex items-center gap-1 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={motionSpec.dark !== false}
                    onChange={(e) => setMotionSpec((s) => ({ ...s, dark: e.target.checked }))}
                  />
                  <span>{L('暗底', 'Dark')}</span>
                </label>
              </div>
            </div>

            {motionErr && (
              <div className="text-[10px] px-2 py-1 rounded" style={{ background: 'rgba(239,68,68,0.14)', color: '#F87171' }}>
                {motionErr}
              </div>
            )}

            {motionPreviewImg && (
              <div className="space-y-1">
                <img
                  src={motionPreviewImg}
                  alt="Code Motion Preview"
                  className="w-full rounded border"
                  style={{ borderColor: 'var(--stroke)' }}
                />
                {motionPreviewTimes.length > 0 && (
                  <div className="text-[9px] text-center mono-num" style={{ color: 'var(--text-faint)' }}>
                    {motionPreviewTimes.map((t) => `${t.toFixed(2)}s`).join(' · ')}
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-1.5 pt-1">
              <button
                disabled={motionBusy !== null}
                onClick={() => void handlePreviewMotion()}
                className="vt-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] disabled:opacity-40"
                style={{ background: 'var(--button)', color: 'var(--text)' }}
              >
                {motionBusy === 'preview' ? <Loader2 size={11} className="animate-spin" /> : <Eye size={11} />}
                <span>{L('生成预览帧', 'Preview Strip')}</span>
              </button>
              <button
                disabled={motionBusy !== null}
                onClick={() => void handleRenderAndPlaceMotion()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold disabled:opacity-40"
                style={{ background: 'var(--accent)', color: '#FFF' }}
              >
                {motionBusy === 'render' ? <Loader2 size={11} className="animate-spin" /> : <Wand2 size={11} />}
                <span>{L('渲染并上轨', 'Render & Place')}</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* 16 / 32 Skills Matrix */
        <div className="flex-1 min-h-0 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-1 shrink-0">
            <div className="flex items-center gap-1">
              <button
                onClick={() => setSkillTierFilter('core16')}
                className="px-2 py-0.5 rounded-full text-[10px]"
                style={{
                  background: skillTierFilter === 'core16' ? 'var(--accent)' : 'var(--button)',
                  color: skillTierFilter === 'core16' ? '#FFF' : 'var(--text-dim)',
                }}
              >
                {L('核心 16 技能', 'Core 16 Skills')}
              </button>
              <button
                onClick={() => setSkillTierFilter('all32')}
                className="px-2 py-0.5 rounded-full text-[10px]"
                style={{
                  background: skillTierFilter === 'all32' ? 'var(--accent)' : 'var(--button)',
                  color: skillTierFilter === 'all32' ? '#FFF' : 'var(--text-dim)',
                }}
              >
                {L('全量 32 技能', 'Full 32 Skills')}
              </button>
            </div>
            <span className="text-[9.5px] mono-num" style={{ color: 'var(--text-faint)' }}>
              {visibleSkills.length} {L('项', 'items')}
            </span>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-0.5 shrink-0 no-scrollbar">
            {SKILL_CATEGORY_LABELS.map((c) => {
              const active = skillCatFilter === c.id;
              return (
                <button
                  key={c.id}
                  onClick={() => setSkillCatFilter(c.id)}
                  className="px-1.5 py-0.5 rounded text-[9.5px] shrink-0"
                  style={{
                    background: active ? 'var(--raised)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--text-dim)',
                    border: `1px solid ${active ? 'var(--accent)' : 'var(--stroke)'}`,
                  }}
                >
                  {locale === 'zh' ? c.zh : c.en}
                </button>
              );
            })}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-0.5">
            {visibleSkills.map((sk) => (
              <div
                key={sk.id}
                className="p-2 rounded-lg space-y-0.5"
                style={{ background: 'var(--bg)', border: '1px solid var(--stroke)' }}
              >
                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="font-semibold">
                    #{sk.index} {locale === 'zh' ? sk.nameZh : sk.name}
                  </span>
                  <span
                    className="px-1.5 py-0.2 rounded text-[9px] shrink-0"
                    style={{
                      background:
                        sk.vectrailSupport === 'native'
                          ? 'rgba(48,209,88,0.14)'
                          : sk.vectrailSupport === 'mcp'
                          ? 'rgba(255,107,53,0.14)'
                          : 'var(--button)',
                      color:
                        sk.vectrailSupport === 'native'
                          ? '#30D158'
                          : sk.vectrailSupport === 'mcp'
                          ? 'var(--accent)'
                          : 'var(--text-faint)',
                    }}
                  >
                    {sk.vectrailSupport === 'native'
                      ? L('内置', 'Native')
                      : sk.vectrailSupport === 'mcp'
                      ? 'MCP'
                      : L('扩展规划', 'Planned')}
                  </span>
                </div>
                <div className="text-[10px] leading-snug" style={{ color: 'var(--text-dim)' }}>
                  {locale === 'zh' ? sk.summaryZh : sk.summary}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
