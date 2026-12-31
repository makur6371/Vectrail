import React, { useMemo, useState } from 'react';
import { Check, Copy, Film, Loader2, Sparkles, X } from 'lucide-react';
import type { MediaAsset, Transcript } from '../../shared/types';
import type { HighlightClipSuggestion } from '../../main/plugins/highlight-clipper/service';
import { useI18n } from '../i18n';

interface HighlightClipperModalProps {
  assets: MediaAsset[];
  transcripts: Record<string, Transcript>;
  onClose: () => void;
  onSuccessToast?: (msg: string) => void;
}

export const HighlightClipperModal: React.FC<HighlightClipperModalProps> = ({
  assets,
  transcripts,
  onClose,
  onSuccessToast,
}) => {
  const { L } = useI18n();
  const clippableAssets = useMemo(
    () => assets.filter((a) => a.kind === 'video' || a.kind === 'audio'),
    [assets]
  );
  const [assetId, setAssetId] = useState<string>(() => clippableAssets[0]?.id ?? '');
  const [minDuration, setMinDuration] = useState(12);
  const [maxDuration, setMaxDuration] = useState(42);
  const [maxClips, setMaxClips] = useState(5);
  const [loading, setLoading] = useState(false);
  const [preferCloud,setPreferCloud]=useState(false);
  const [transcription,setTranscription]=useState<'local'|'cloud'|'skip'>('local');
  const [error, setError] = useState<string>('');
  const [results, setResults] = useState<HighlightClipSuggestion[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const selectedAsset = clippableAssets.find((a) => a.id === assetId);
  const hasTranscript = Boolean(selectedAsset && transcripts[selectedAsset.id]?.words?.length);

  const handleAnalyze = async () => {
    if (!assetId) return;
    setLoading(true);
    setError('');
    try {
      if (!hasTranscript && selectedAsset && (selectedAsset.hasAudio || selectedAsset.kind === 'audio')) {
        if(transcription==='local')await window.vectrail.highlightTranscribeLocal(assetId);
        else if(transcription==='cloud')await window.vectrail.highlightTranscribeCloud(assetId);
      }
      const list = await window.vectrail.findHighlights(assetId, {
        minDuration,
        maxDuration,
        maxClips,
        preferCloud:preferCloud && hasTranscript,
      });
      setResults(list);
      setSelectedIds(new Set(list.map((x) => x.id)));
      if (!list.length) {
        setError(L('未识别出满足时长条件的高光段落，可调低最短时长重试。', 'No highlights matched the duration settings. Try lowering minimum duration.'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleInsert = async () => {
    const chosen = results.filter((r) => selectedIds.has(r.id));
    if (!assetId || !chosen.length) return;
    setLoading(true);
    setError('');
    try {
      const res = await window.vectrail.insertHighlights(assetId, chosen, {
        fadeSec: 0.03,
        appendToEnd: true,
        gapSec: 0,
      });
      onSuccessToast?.(
        L(`已将 ${chosen.length} 条高光切片写入时间线（${res.insertedClips} 个片段）`, `Added ${chosen.length} highlight segments to timeline`)
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const copyCaption = async (item: HighlightClipSuggestion) => {
    try {
      await navigator.clipboard.writeText(item.socialCaption);
      setCopiedId(item.id);
      setTimeout(() => setCopiedId((cur) => (cur === item.id ? null : cur)), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={L('长视频高光拆条插件', 'Highlight Clipper Plugin')}
        data-testid="highlights-dialog"
        className="w-[640px] max-h-[84vh] rounded-xl flex flex-col overflow-hidden shadow-2xl"
        style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-border)', color: 'var(--text)' }}
      >
        <div
          className="flex items-center justify-between px-4 py-3 shrink-0"
          style={{ borderBottom: '1px solid var(--stroke)' }}
        >
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            <span className="text-[13px] font-semibold">
              {L('长视频高光拆条插件', 'Highlight Clipper Plugin')}
            </span>
          </div>
          <button disabled={loading} onClick={onClose} aria-label={L('关闭高光拆条窗口', 'Close Highlight Clipper Dialog')} className="p-1 rounded hover:bg-white/10">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto flex-1 text-[12px]">
          {!clippableAssets.length ? (
            <div className="py-8 text-center" style={{ color: 'var(--text-dim)' }}>
              {L('请先导入视频/播客素材（支持本地文件或“链接解析导入”）后再运行高光拆条。', 'Import a video or audio asset first (local file or Media Link Import) to extract highlights.')}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-2">
                <label className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  {L('选择长视频/音频素材', 'Source Asset')}
                  <select
                    value={assetId}
                    onChange={(e) => {
                      setAssetId(e.target.value);
                      setResults([]);setPreferCloud(false);
                    }}
                    className="mt-1 w-full px-2.5 py-1.5 rounded text-[12px] outline-none"
                    style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)', color: 'var(--text)' }}
                  >
                    {clippableAssets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({Math.round(a.duration)}s{transcripts[a.id]?.words?.length ? ' · 已转写' : ''})
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  {L('最短时长 (秒)', 'Min Sec')}
                  <input
                    type="number"
                    min={4}
                    max={60}
                    value={minDuration}
                    onChange={(e) => setMinDuration(Number(e.target.value) || 12)}
                    className="mt-1 w-full px-2 py-1 rounded text-[12px]"
                    style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)', color: 'var(--text)' }}
                  />
                </label>
                <label className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  {L('最长时长 (秒)', 'Max Sec')}
                  <input
                    type="number"
                    min={8}
                    max={90}
                    value={maxDuration}
                    onChange={(e) => setMaxDuration(Number(e.target.value) || 42)}
                    className="mt-1 w-full px-2 py-1 rounded text-[12px]"
                    style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)', color: 'var(--text)' }}
                  />
                </label>
                <label className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
                  {L('最多提取条数', 'Max Clips')}
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={maxClips}
                    onChange={(e) => setMaxClips(Number(e.target.value) || 5)}
                    className="mt-1 w-full px-2 py-1 rounded text-[12px]"
                    style={{ background: 'var(--sheet-field)', border: '1px solid var(--sheet-field-stroke)', color: 'var(--text)' }}
                  />
                </label>
              </div>

              <div className="space-y-1 text-[11px]">
                {!hasTranscript&&<label className="block">{L('无字幕时的转写方式','When transcript is missing')}<select className="ml-1" value={transcription} disabled={loading} onChange={e=>setTranscription(e.target.value as 'local'|'cloud'|'skip')}><option value="local">{L('本地 Whisper（默认）','Local Whisper (default)')}</option><option value="cloud">{L('云端 ASR（上传音频，需确认）','Cloud ASR (upload audio, confirm)')}</option><option value="skip">{L('不转写，使用现有画面分析','Skip; use existing visual analysis')}</option></select></label>}
                <label><input type="checkbox" disabled={!hasTranscript||loading} checked={preferCloud&&hasTranscript} onChange={e=>setPreferCloud(e.target.checked)}/> {L('使用云端语义精选（可选）','Optional cloud semantic analysis')}</label>
                <p style={{color:'var(--text-dim)'}}>{L('默认本地规则；缺字幕时仅尝试已安装的本地 Whisper，不自动下载模型。选择云端会发送素材名与转录文本并可能产生费用，需再次确认。','Local by default. Missing transcript uses installed local Whisper only; no model download. Cloud sends asset name and transcript; charges may apply and require confirmation.')}</p>
              </div>
              {loading&&(preferCloud||transcription==='cloud')&&<button className="vt-btn px-2 py-1 rounded" onClick={()=>void window.vectrail.highlightCancelCloud()}>{L('取消云分析','Cancel cloud analysis')}</button>}
              <button
                onClick={() => void handleAnalyze()}
                disabled={loading || !assetId}
                className="w-full py-2 px-3 rounded-lg text-[12px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                style={{ background: 'var(--accent)', color: '#FFF' }}
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                {hasTranscript
                  ? L('分析并提取高光片段', 'Analyze Highlights')
                  : transcription==='cloud'?L('确认云转写并提取','Confirm cloud ASR and extract'):transcription==='skip'?L('按已有画面分析','Use existing visual analysis'):L('本地转写并提取高光片段', 'Locally Transcribe & Extract Highlights')}
              </button>

              {error && (
                <div className="p-2.5 rounded text-[11px]" style={{ background: 'rgba(239,68,68,0.14)', color: '#fca5a5' }}>
                  {error}
                </div>
              )}

              {results.length > 0 && (
                <div className="space-y-2 pt-1">
                  {results.map((item, idx) => {
                    const checked = selectedIds.has(item.id);
                    return (
                      <div
                        key={item.id}
                        className="rounded-lg p-3 space-y-1.5"
                        style={{
                          background: 'var(--field)',
                          border: checked ? '1px solid var(--accent)' : '1px solid var(--stroke)',
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <label className="flex items-start gap-2 cursor-pointer flex-1">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleItem(item.id)}
                              className="mt-0.5"
                            />
                            <div>
                              <div className="font-semibold text-[12px]">
                                #{idx + 1} {item.title}
                              </div>
                              <div className="text-[10.5px]" style={{ color: 'var(--text-dim)' }}>
                                {item.start.toFixed(1)}s – {item.end.toFixed(1)}s ({item.duration.toFixed(1)}s) · Hook {item.hookScore}/100 · {item.source === 'cloud' ? 'Cloud AI' : L('本地兜底', 'Local')} · {item.reason}
                              </div>
                            </div>
                          </label>
                          <button
                            onClick={() => void copyCaption(item)}
                            className="px-2 py-1 rounded text-[10.5px] inline-flex items-center gap-1 shrink-0"
                            style={{ background: 'var(--button)', color: 'var(--text)' }}
                          >
                            {copiedId === item.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            {copiedId === item.id ? L('已复制文案', 'Copied') : L('复制发布文案', 'Copy Caption')}
                          </button>
                        </div>
                        {item.transcriptSnippet && (
                          <div className="text-[11px] leading-relaxed pl-5" style={{ color: 'var(--text-dim)' }}>
                            {item.transcriptSnippet}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        <div
          className="px-4 py-3 flex items-center justify-between shrink-0"
          style={{ borderTop: '1px solid var(--stroke)' }}
        >
          <span className="text-[11px]" style={{ color: 'var(--text-dim)' }}>
            {L('选中切片将自动附带 30ms 防爆音淡入淡出写入 V1/A1', 'Selected clips are appended to V1/A1 with 30ms fades')}
          </span>
          <button
            onClick={() => void handleInsert()}
            disabled={loading || !selectedIds.size}
            className="px-4 py-1.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
            style={{ background: 'var(--text)', color: 'var(--on-text)' }}
          >
            <Film className="w-3.5 h-3.5" />
            {L(`一键入轨 (${selectedIds.size})`, `Insert Selected (${selectedIds.size})`)}
          </button>
        </div>
      </div>
    </div>
  );
};
