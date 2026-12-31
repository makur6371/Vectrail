import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, Loader2, Scissors, Sparkles, X } from 'lucide-react';
import type { Project } from '../../shared/types';
import type {
  RembgModel,
  RembgProgressEvent,
  RembgRuntimeStatus,
} from '../../main/plugins/rembg-matting/service';
import { useI18n } from '../i18n';

interface RembgModalProps {
  project: Project;
  selectedClipId?: string;
  onClose: () => void;
  onSuccessToast?: (msg: string) => void;
}

const MODELS: Array<{ id: RembgModel; label: string; labelZh: string }> = [
  { id: 'u2net_human_seg', label: 'u2net_human_seg (Fast Portrait)', labelZh: 'u2net_human_seg（口播人像推荐·快速）' },
  { id: 'birefnet-portrait', label: 'birefnet-portrait (HD Hair)', labelZh: 'birefnet-portrait（高精度发丝人像）' },
  { id: 'bria-rmbg', label: 'bria-rmbg (RMBG 2.0 General)', labelZh: 'bria-rmbg（RMBG 2.0 通用旗舰）' },
  { id: 'isnet-general-use', label: 'isnet-general-use (Objects/Anime)', labelZh: 'isnet-general-use（物体/产品/动漫）' },
  { id: 'u2netp', label: 'u2netp (Ultra Lightweight)', labelZh: 'u2netp（极速轻量预览）' },
  { id: 'u2net', label: 'u2net (Classic)', labelZh: 'u2net（经典通用）' },
  { id: 'birefnet-general', label: 'birefnet-general (HD General)', labelZh: 'birefnet-general（超清通用主体）' },
];

const BACKDROPS = [
  { id: '', label: 'None (Transparent Cutout Only)', labelZh: '仅抠出透明素材（保留背景）' },
  { id: 'xuan_paper', label: 'Xuan Paper Explainer Board', labelZh: '宣纸纹理讲解背景板' },
  { id: 'blackboard', label: 'Chalk Blackboard', labelZh: '黑板纹理讲解背景板' },
  { id: 'grid_dark', label: 'Dark Blueprint Grid', labelZh: '暗色科技网格底板' },
  { id: 'grid_light', label: 'Light Drafting Grid', labelZh: '浅色格纹讲解底板' },
  { id: 'linen_warm', label: 'Warm Linen Canvas', labelZh: '暖调亚麻纹理底板' },
  { id: 'studio_dark', label: 'Studio Purple Spotlight', labelZh: '演播室暗紫柔光底板' },
] as const;

export const RembgModal: React.FC<RembgModalProps> = ({
  project,
  selectedClipId,
  onClose,
  onSuccessToast,
}) => {
  const { L } = useI18n();
  const [status, setStatus] = useState<RembgRuntimeStatus | null>(null);
  const [targetMode, setTargetMode] = useState<'clip' | 'asset'>(selectedClipId ? 'clip' : 'asset');
  const visualAssets = useMemo(
    () => project.assets.filter((a) => a.kind === 'video' || a.kind === 'image'),
    [project.assets]
  );
  const [assetId, setAssetId] = useState<string>(visualAssets[0]?.id ?? '');
  const [model, setModel] = useState<RembgModel>('u2net_human_seg');
  const [alphaMatting, setAlphaMatting] = useState(false);
  const [borderWidth, setBorderWidth] = useState(6);
  const [borderColor, setBorderColor] = useState('#FFFFFF');
  const [backdropStyle, setBackdropStyle] = useState<string>('');
  const [behindText, setBehindText] = useState('');
  const [busy, setBusy] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [progress, setProgress] = useState<RembgProgressEvent | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void window.vectrail.rembgStatus().then(setStatus).catch(() => {});
    const off = window.vectrail.onRembgProgress((ev) => setProgress(ev));
    return off;
  }, []);

  const handleInstall = async () => {
    setInstalling(true);
    setError('');
    try {
      const next = await window.vectrail.rembgInstall();
      setStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setInstalling(false);
    }
  };

  const handlePrepare = async () => {
    setPreparing(true); setError('');
    try { setStatus(await window.vectrail.rembgPrepareModel(model)); }
    catch(err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setPreparing(false); }
  };
  const working = busy || installing || preparing;
  const modelReady = !!status?.cachedModels.includes(model);
  const handleClose = () => { if (!working) onClose(); };
  const handleRun = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await window.vectrail.rembgCutout({
        ...(targetMode === 'clip' && selectedClipId ? { clipId: selectedClipId } : { assetId }),
        model,
        alphaMatting,
        borderWidth,
        borderColor,
        ...(backdropStyle ? { backdropStyle: backdropStyle as 'xuan_paper' } : {}),
        ...(behindText.trim() ? { behindText: behindText.trim() } : {}),
        replaceClip: true,
      });
      onSuccessToast?.(
        L(
          `AI 抠图完成 (${res.model}, ${(res.elapsedMs / 1000).toFixed(1)}s)${res.track ? ` -> ${res.track}` : ''}`,
          `Cutout ready (${res.model}, ${(res.elapsedMs / 1000).toFixed(1)}s)`
        )
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const selectedClip = selectedClipId ? project.clips.find((c) => c.id === selectedClipId) : undefined;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={L('AI 智能人像抠图去背', 'AI Portrait & Subject Cutout')}
        data-testid="rembg-dialog"
        className="w-[560px] max-h-[85vh] rounded-xl flex flex-col overflow-hidden shadow-2xl"
        style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-border)', color: 'var(--text)' }}
      >
        <div
          className="px-4 py-3 flex items-center justify-between shrink-0"
          style={{ borderBottom: '1px solid var(--stroke)' }}
        >
          <div className="flex items-center gap-2">
            <Scissors size={16} style={{ color: 'var(--accent)' }} />
            <span className="text-[13px] font-semibold">
              {L('AI 智能人像抠图去背 (danielgatis/rembg)', 'AI Portrait & Subject Cutout (rembg)')}
            </span>
          </div>
          <button disabled={working} onClick={handleClose} aria-label={L('关闭抠图窗口', 'Close AI Cutout Dialog')} className="p-1 rounded hover:bg-white/10">
            <X size={15} />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-3 text-[12px]">
          <div
            className="p-2.5 rounded-lg flex items-center justify-between gap-2"
            style={{ background: 'var(--panel)', border: '1px solid var(--stroke)' }}
          >
            <div className="flex items-center gap-2 min-w-0">
              {status?.ready ? (
                <CheckCircle2 size={15} style={{ color: '#22C55E' }} className="shrink-0" />
              ) : (
                <Download size={15} style={{ color: 'var(--accent)' }} className="shrink-0" />
              )}
              <div className="min-w-0">
                <div className="font-medium truncate">
                  {status?.ready
                    ? L('rembg 本地推理引擎已就绪', 'rembg runtime ready')
                    : status ? L('首次使用需显式安装 rembg 环境（支持 uv）', 'Install rembg runtime explicitly') : L('正在检查运行环境…','Checking runtime…')}
                </div>
                <div className="text-[10.5px] truncate" style={{ color: 'var(--text-dim)' }}>
                  {status?.ready
                    ? `${L('已缓存模型', 'Cached')}: ${status.cachedModels.length ? status.cachedModels.join(', ') : L('未准备模型，请先下载', 'No model prepared; prepare one explicitly')}`
                    : status?.venvDir ?? ''}
                </div>
              </div>
            </div>
            {!status?.ready && (
              <button
                disabled={working || !status}
                onClick={() => void handleInstall()}
                className="px-2.5 py-1 rounded text-[11px] font-semibold shrink-0 disabled:opacity-50"
                style={{ background: 'var(--accent)', color: '#FFF' }}
              >
                {installing ? L('安装中…', 'Installing…') : L('下载并安装运行环境', 'Download and install runtime')}
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] mb-1" style={{ color: 'var(--text-dim)' }}>
                {L('抠图对象', 'Target')}
              </label>
              <div className="flex gap-1.5">
                {selectedClip && (
                  <button
                    onClick={() => setTargetMode('clip')}
                    className="flex-1 py-1.5 rounded text-[11px] font-medium"
                    style={{
                      background: targetMode === 'clip' ? 'var(--accent)' : 'var(--button)',
                      color: targetMode === 'clip' ? '#FFF' : 'var(--text)',
                    }}
                  >
                    {L('当前选中片段', 'Selected Clip')}
                  </button>
                )}
                <button
                  onClick={() => setTargetMode('asset')}
                  className="flex-1 py-1.5 rounded text-[11px] font-medium"
                  style={{
                    background: targetMode === 'asset' ? 'var(--accent)' : 'var(--button)',
                    color: targetMode === 'asset' ? '#FFF' : 'var(--text)',
                  }}
                >
                  {L('素材库文件', 'Library Asset')}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] mb-1" style={{ color: 'var(--text-dim)' }}>
                {L('AI 模型', 'Model')}
              </label>
              <select
                value={model}
                disabled={working}
                onChange={(e) => setModel(e.target.value as RembgModel)}
                className="w-full px-2 py-1.5 rounded text-[11px]"
                style={{ background: 'var(--panel)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
              >
                {MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {L(m.labelZh, m.label)}
                  </option>
                ))}
              </select>
              <div className="mt-1 text-[10.5px]">
                {modelReady ? L('已缓存；实际推理不会下载','Cached; inference is offline') : L('尚未缓存，下载权重会访问 rembg 上游并占用磁盘','Not cached; preparing contacts rembg upstream and uses disk space')}
                <button className="vt-btn ml-2 px-2 py-1 rounded" disabled={working || !status?.ready} onClick={()=>void handlePrepare()}>{preparing ? L('准备中…','Preparing…') : modelReady ? L('校验/修复模型（可能重新下载）','Verify / repair (may redownload)') : L('下载/准备所选模型','Prepare selected model')}</button>
              </div>
            </div>
          </div>

          {targetMode === 'asset' && (
            <div>
              <label className="block text-[11px] mb-1" style={{ color: 'var(--text-dim)' }}>
                {L('选择素材', 'Choose Video / Image Asset')}
              </label>
              <select
                value={assetId}
                onChange={(e) => setAssetId(e.target.value)}
                className="w-full px-2 py-1.5 rounded text-[11px]"
                style={{ background: 'var(--panel)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
              >
                {visualAssets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.kind === 'image' ? 'IMG' : `${a.duration.toFixed(1)}s`})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 pt-1">
            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  {L('不规则贴纸描边', 'Sticker Outline')} ({borderWidth}px)
                </span>
                <input
                  type="color"
                  value={borderColor}
                  onChange={(e) => setBorderColor(e.target.value)}
                  title={L('描边颜色', 'Outline Color')}
                />
              </div>
              <input
                type="range"
                min={0}
                max={16}
                step={1}
                value={borderWidth}
                onChange={(e) => setBorderWidth(Number(e.target.value))}
                className="w-full"
              />
            </div>

            <div className="flex items-center">
              <label className="flex items-center gap-2 text-[11px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={alphaMatting}
                  onChange={(e) => setAlphaMatting(e.target.checked)}
                />
                {L('启用发丝精细抠图 (Alpha Matting)', 'Fine Hair Alpha Matting')}
              </label>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <div>
              <label className="block text-[11px] mb-1" style={{ color: 'var(--text-dim)' }}>
                {L('可选：自动叠加讲解底板 (V1)', 'Optional Backdrop (V1)')}
              </label>
              <select
                value={backdropStyle}
                onChange={(e) => setBackdropStyle(e.target.value)}
                className="w-full px-2 py-1.5 rounded text-[11px]"
                style={{ background: 'var(--panel)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
              >
                {BACKDROPS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {L(b.labelZh, b.label)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] mb-1" style={{ color: 'var(--text-dim)' }}>
                {L('可选：人物背后大字 (字在人后)', 'Optional Text-Behind-Speaker')}
              </label>
              <input
                type="text"
                value={behindText}
                onChange={(e) => setBehindText(e.target.value)}
                placeholder={L('如：核心方法论（留空跳过）', 'e.g. KEY INSIGHT')}
                className="w-full px-2 py-1.5 rounded text-[11px]"
                style={{ background: 'var(--panel)', border: '1px solid var(--stroke)', color: 'var(--text)' }}
              />
            </div>
          </div>

          {progress && working && (
            <div
              className="p-2.5 rounded-lg space-y-1.5"
              style={{ background: 'var(--panel)', border: '1px solid var(--stroke)' }}
            >
              <div className="flex justify-between text-[11px]">
                <span>{progress.message}</span>
                <span>{Math.round(progress.progress * 100)}%</span>
              </div>
              <div className="w-full h-1.5 rounded-full overflow-hidden bg-white/10">
                <div
                  className="h-full transition-all"
                  style={{ width: `${Math.round(progress.progress * 100)}%`, background: 'var(--accent)' }}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="p-2 rounded text-[11px] text-red-300 bg-red-950/50 border border-red-500/30">
              {error}
            </div>
          )}
        </div>

        <div
          className="px-4 py-3 flex items-center justify-end gap-2 shrink-0"
          style={{ borderTop: '1px solid var(--stroke)' }}
        >
          <button
            onClick={() => working ? void window.vectrail.rembgCancel() : handleClose()}
            className="px-3 py-1.5 rounded text-[11.5px]"
            style={{ background: 'var(--button)', color: 'var(--text)' }}
          >
            {working ? L('取消作业','Cancel job') : L('取消', 'Cancel')}
          </button>
          <button
            disabled={working || !status?.ready || !modelReady || (targetMode === 'asset' && !assetId)}
            onClick={() => void handleRun()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded text-[11.5px] font-semibold disabled:opacity-45"
            style={{ background: 'var(--accent)', color: '#FFF' }}
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            <span>{busy ? L('正在 AI 抠图…', 'Matting…') : L('开始 AI 抠图并应用', 'Cut Out & Apply')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
