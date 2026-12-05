import React, { useMemo, useState } from 'react';
import { CheckCircle2, Cloud, Loader2, Scissors, Sparkles, VolumeX, Wand2 } from 'lucide-react';
import { Project, Transcript } from '../../shared/types';
import {
  applyTimelineCutRanges,
  auditProjectCuts,
  CutCandidate,
  CutRange,
  detectFillerCandidates,
  detectRetakeCandidates,
  detectSilenceCandidates,
  fixAllMissingAudioFades,
  mapTranscriptToTimeline,
} from '../../shared/transcriptEdit';
import { useI18n } from '../i18n';

interface TranscriptCutPanelProps {
  project: Project;
  transcripts: Record<string, Transcript>;
  playhead: number;
  onSeek: (t: number) => void;
  onUpdateProject: (fn: (p: Project) => void) => void;
  onTranscribeAll?: () => void;
}

export const TranscriptCutPanel: React.FC<TranscriptCutPanelProps> = ({
  project,
  transcripts,
  playhead,
  onSeek,
  onUpdateProject,
  onTranscribeAll,
}) => {
  const { L } = useI18n();
  const [minGapSec, setMinGapSec] = useState(0.55);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [extraCandidates, setExtraCandidates] = useState<CutCandidate[]>([]);
  const [detectBusy, setDetectBusy] = useState(false);
  const [lastResult, setLastResult] = useState<string>('');

  const { tokens } = useMemo(() => mapTranscriptToTimeline(project, transcripts), [project, transcripts]);
  const silenceCandidates = useMemo(
    () => detectSilenceCandidates(project, transcripts, { minGapSec, padSec: 0.08 }),
    [project, transcripts, minGapSec]
  );
  const fillerCandidates = useMemo(() => detectFillerCandidates(tokens), [tokens]);
  const retakeCandidates = useMemo(() => detectRetakeCandidates(tokens), [tokens]);
  const audit = useMemo(() => auditProjectCuts(project, transcripts), [project, transcripts]);

  const fillerTokenSet = useMemo(() => {
    const set = new Set<string>();
    fillerCandidates.forEach((c) => c.tokenIds.forEach((id) => set.add(id)));
    return set;
  }, [fillerCandidates]);

  const retakeTokenSet = useMemo(() => {
    const set = new Set<string>();
    retakeCandidates.forEach((c) => c.tokenIds.forEach((id) => set.add(id)));
    return set;
  }, [retakeCandidates]);

  const candidateById = useMemo(() => {
    const map = new Map<string, CutCandidate>();
    for (const c of [...silenceCandidates, ...fillerCandidates, ...retakeCandidates, ...extraCandidates]) {
      map.set(c.id, c);
    }
    return map;
  }, [silenceCandidates, fillerCandidates, retakeCandidates, extraCandidates]);

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectBatch = (items: CutCandidate[]) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      items.forEach((it) => next.add(it.id));
      return next;
    });
  };

  const handleCloudDetect = async () => {
    setDetectBusy(true);
    try {
      const res = await window.vectrail.detectSpeechCuts({
        removeSilence: true,
        removeFillers: true,
        removeRetakes: true,
        minGapSec,
      });
      setExtraCandidates(res.candidates);
      setSelectedIds(new Set(res.candidates.map((c) => c.id)));
      setLastResult(
        res.mode === 'cloud'
          ? L(
              `云端 AI 标出 ${res.candidates.length} 处（停顿 ${res.silenceCount} · 口癖 ${res.fillerCount} · 重拍 ${res.retakeCount}）`,
              `Cloud AI marked ${res.candidates.length} (${res.silenceCount} pauses · ${res.fillerCount} fillers · ${res.retakeCount} retakes)`
            )
          : L(
              `未配置云端 Key，已用本地规则标出 ${res.candidates.length} 处（停顿 ${res.silenceCount} · 口癖 ${res.fillerCount} · 重拍 ${res.retakeCount}）`,
              `Local fallback marked ${res.candidates.length} (${res.silenceCount} pauses · ${res.fillerCount} fillers · ${res.retakeCount} retakes)`
            )
      );
    } catch (err) {
      setLastResult(err instanceof Error ? err.message : String(err));
    } finally {
      setDetectBusy(false);
    }
  };

  const selectedRanges: CutRange[] = useMemo(() => {
    const ranges: CutRange[] = [];
    for (const id of selectedIds) {
      const cand = candidateById.get(id);
      if (cand) {
        ranges.push({ start: cand.start, end: cand.end });
        continue;
      }
      const tok = tokens.find((t) => t.id === id);
      if (tok) {
        ranges.push({ start: Math.max(0, tok.start - 0.02), end: tok.end + 0.02 });
      }
    }
    return ranges;
  }, [selectedIds, candidateById, tokens]);

  const handleCutSelected = () => {
    if (!selectedRanges.length) return;
    let summary = { cutsApplied: 0, removedSeconds: 0, fadesApplied: 0 };
    onUpdateProject((p) => {
      summary = applyTimelineCutRanges(p, selectedRanges, { fadeSec: 0.03, scope: 'spoken_linked' });
    });
    setSelectedIds(new Set());
    setLastResult(
      L(
        `已删 ${summary.cutsApplied} 处（-${summary.removedSeconds.toFixed(1)}s），补齐 ${summary.fadesApplied} 个防爆音淡入淡出`,
        `Cut ${summary.cutsApplied} segments (-${summary.removedSeconds.toFixed(1)}s), ${summary.fadesApplied} 30ms fades`
      )
    );
  };

  const handleFixFades = () => {
    let fixed = 0;
    onUpdateProject((p) => {
      fixed = fixAllMissingAudioFades(p, 0.03);
    });
    setLastResult(L(`已为 ${fixed} 个切点边缘补充 30ms 淡入淡出`, `Added 30ms fades to ${fixed} cut edges`));
  };

  const items = useMemo(() => {
    type FlowItem =
      | { type: 'gap'; candidate: CutCandidate }
      | { type: 'word'; token: (typeof tokens)[number] };
    const list: FlowItem[] = [];
    let silIdx = 0;
    for (const tok of tokens) {
      while (silIdx < silenceCandidates.length && silenceCandidates[silIdx].end <= tok.start + 0.09) {
        list.push({ type: 'gap', candidate: silenceCandidates[silIdx] });
        silIdx++;
      }
      list.push({ type: 'word', token: tok });
    }
    while (silIdx < silenceCandidates.length) {
      list.push({ type: 'gap', candidate: silenceCandidates[silIdx] });
      silIdx++;
    }
    return list;
  }, [tokens, silenceCandidates]);

  if (!tokens.length) {
    return (
      <div className="p-3 space-y-3 text-[11px]" style={{ color: 'var(--text-dim)' }}>
        <div
          className="rounded-md p-3 space-y-2"
          style={{ background: 'var(--field)', border: '1px solid var(--stroke)' }}
        >
          <div className="font-medium" style={{ color: 'var(--text)' }}>
            {L('文稿删字剪辑', 'Text-Based Speech Editing')}
          </div>
          <p className="leading-relaxed">
            {L(
              '时间线上暂无语音转录文本。先转写素材后，即可像改文稿一样一键删除停顿、口癖与重拍片段，并在每个切点自动加 30ms 防爆音淡入淡出。',
              'No speech transcript on the timeline yet. Transcribe media to mark silences, filler words, and retakes, then cut with 30ms anti-pop fades.'
            )}
          </p>
          {onTranscribeAll && (
            <button
              onClick={onTranscribeAll}
              className="w-full py-1.5 px-2.5 rounded text-[11px] font-medium flex items-center justify-center gap-1.5"
              style={{ background: 'var(--accent)', color: '#FFF' }}
            >
              <Sparkles className="w-3.5 h-3.5" />
              {L('一键转写全部素材', 'Transcribe All Media')}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="p-3 space-y-3 text-[11px]">
      <div
        className="rounded-md p-2.5 space-y-2"
        style={{ background: 'var(--field)', border: '1px solid var(--stroke)' }}
      >
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold tracking-[0.06em]" style={{ color: 'var(--text-dim)' }}>
            {L('口播智能预选', 'SMART DETECT')}
          </span>
          <span className="text-[10px]" style={{ color: 'var(--text-dim)' }}>
            {L(`静音 ≥ ${minGapSec.toFixed(2)}s`, `Gap ≥ ${minGapSec.toFixed(2)}s`)}
          </span>
        </div>
        <input
          type="range"
          min={0.3}
          max={1.5}
          step={0.05}
          value={minGapSec}
          onChange={(e) => setMinGapSec(Number(e.target.value))}
          className="w-full accent-[var(--accent)]"
        />
        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => void handleCloudDetect()}
            disabled={detectBusy}
            className="px-2 py-1 rounded text-[10px] inline-flex items-center gap-1 font-medium disabled:opacity-40"
            style={{ background: 'rgba(56, 189, 248, 0.16)', color: '#7dd3fc', border: '1px solid rgba(56, 189, 248, 0.35)' }}
            title={L('优先调用云端 AI 语义识别废话、重复重拍与停顿', 'Prefer Cloud AI to detect context-aware fillers & retakes')}
          >
            {detectBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Cloud className="w-3 h-3" />}
            {L('云端智能识废', 'Cloud Smart Detect')}
          </button>
          <button
            onClick={() => selectBatch(silenceCandidates)}
            disabled={!silenceCandidates.length}
            className="px-2 py-1 rounded text-[10px] disabled:opacity-40"
            style={{ background: 'var(--button)', color: 'var(--text)' }}
          >
            {L(`停顿 (${silenceCandidates.length})`, `Pauses (${silenceCandidates.length})`)}
          </button>
          <button
            onClick={() => selectBatch(fillerCandidates)}
            disabled={!fillerCandidates.length}
            className="px-2 py-1 rounded text-[10px] disabled:opacity-40"
            style={{ background: 'var(--button)', color: 'var(--text)' }}
          >
            {L(`口癖 (${fillerCandidates.length})`, `Fillers (${fillerCandidates.length})`)}
          </button>
          <button
            onClick={() => selectBatch(retakeCandidates)}
            disabled={!retakeCandidates.length}
            className="px-2 py-1 rounded text-[10px] disabled:opacity-40"
            style={{ background: 'var(--button)', color: 'var(--text)' }}
          >
            {L(`重拍 (${retakeCandidates.length})`, `Retakes (${retakeCandidates.length})`)}
          </button>
          {selectedIds.size > 0 && (
            <button
              onClick={() => setSelectedIds(new Set())}
              className="px-2 py-1 rounded text-[10px]"
              style={{ background: 'transparent', color: 'var(--text-dim)', border: '1px solid var(--stroke)' }}
            >
              {L('清空', 'Clear')}
            </button>
          )}
        </div>
        <button
          onClick={handleCutSelected}
          disabled={!selectedRanges.length}
          className="w-full py-1.5 px-2.5 rounded text-[11px] font-medium flex items-center justify-center gap-1.5 disabled:opacity-40"
          style={{ background: 'var(--accent)', color: '#FFF' }}
        >
          <Scissors className="w-3.5 h-3.5" />
          {selectedRanges.length
            ? L(`删除已选 ${selectedRanges.length} 处（含 30ms 淡入淡出）`, `Cut ${selectedRanges.length} Selected (30ms Fade)`)
            : L('点击下方词语或停顿标签选择删除', 'Click words or pauses below to mark for cut')}
        </button>
        {lastResult && (
          <div className="text-[10px]" style={{ color: 'var(--text-dim)' }}>
            {lastResult}
          </div>
        )}
      </div>

      <div
        className="rounded-md p-2.5 space-y-1.5"
        style={{ background: 'var(--field)', border: '1px solid var(--stroke)' }}
      >
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold tracking-[0.06em]" style={{ color: 'var(--text-dim)' }}>
            {L('点击跳转 · 右键或双击标删', 'CLICK SEEK · DOUBLE-CLICK MARK')}
          </span>
          <span className="text-[10px]" style={{ color: 'var(--text-dim)' }}>
            {tokens.length} {L('词', 'words')}
          </span>
        </div>
        <div className="flex flex-wrap gap-1 max-h-[280px] overflow-y-auto pr-0.5 leading-relaxed">
          {items.map((item) => {
            if (item.type === 'gap') {
              const c = item.candidate;
              const active = selectedIds.has(c.id);
              return (
                <button
                  key={c.id}
                  onClick={() => toggleId(c.id)}
                  title={L(`点击切换删除该静音段 (${c.duration.toFixed(2)}s)`, `Toggle pause cut (${c.duration.toFixed(2)}s)`)}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono transition-colors"
                  style={{
                    background: active ? 'rgba(239, 68, 68, 0.24)' : 'var(--button)',
                    color: active ? '#fca5a5' : 'var(--text-dim)',
                    border: active ? '1px solid rgba(239, 68, 68, 0.65)' : '1px solid var(--stroke)',
                    textDecoration: active ? 'line-through' : 'none',
                  }}
                >
                  <VolumeX className="w-2.5 h-2.5" />
                  {c.label}
                </button>
              );
            }
            const tok = item.token;
            const isCurrent = playhead >= tok.start && playhead <= tok.end;
            const isFiller = fillerTokenSet.has(tok.id);
            const isRetake = retakeTokenSet.has(tok.id);
            const isMarked =
              selectedIds.has(tok.id) ||
              fillerCandidates.some((c) => c.tokenIds.includes(tok.id) && selectedIds.has(c.id)) ||
              retakeCandidates.some((c) => c.tokenIds.includes(tok.id) && selectedIds.has(c.id));
            return (
              <button
                key={tok.id}
                onClick={() => onSeek(tok.start)}
                onDoubleClick={() => toggleId(tok.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  toggleId(tok.id);
                }}
                title={
                  isRetake
                    ? L('疑似重拍片段（双击/右键标记删除）', 'Possible retake (double-click/right-click to mark)')
                    : isFiller
                    ? L('口癖词（双击/右键标记删除）', 'Filler word (double-click/right-click to mark)')
                    : L('单击跳转 · 双击/右键标记删除', 'Click to seek · Double-click/right-click to mark')
                }
                className="px-1 py-0.5 rounded text-[11px] transition-colors"
                style={{
                  background: isMarked
                    ? 'rgba(239, 68, 68, 0.24)'
                    : isCurrent
                    ? 'var(--accent)'
                    : isRetake
                    ? 'rgba(245, 158, 11, 0.16)'
                    : isFiller
                    ? 'rgba(168, 85, 247, 0.16)'
                    : 'transparent',
                  color: isMarked ? '#fca5a5' : isCurrent ? '#FFF' : 'var(--text)',
                  textDecoration: isMarked ? 'line-through' : 'none',
                }}
              >
                {tok.text}
              </button>
            );
          })}
        </div>
      </div>

      <div
        className="rounded-md p-2.5 space-y-1.5"
        style={{ background: 'var(--field)', border: '1px solid var(--stroke)' }}
      >
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold tracking-[0.06em]" style={{ color: 'var(--text-dim)' }}>
            {L('切点边界自检', 'CUT BOUNDARY AUDIT')}
          </span>
          <span className="inline-flex items-center gap-1 text-[10px]" style={{ color: audit.issueCount ? '#fbbf24' : '#34d399' }}>
            <CheckCircle2 className="w-3 h-3" />
            {audit.issueCount === 0 ? L('全部通过', 'Clean') : `${audit.issueCount} ${L('项提醒', 'items')}`}
          </span>
        </div>
        {audit.issueCount > 0 && (
          <div className="space-y-1 text-[10px]" style={{ color: 'var(--text-dim)' }}>
            <div>
              {L(
                `吞字风险 ${audit.wordClippedCount} · 缺淡入淡出 ${audit.missingFadeCount} · 黑帧缝隙 ${audit.shortGapCount}`,
                `Clipped words ${audit.wordClippedCount} · Missing fades ${audit.missingFadeCount} · Gaps ${audit.shortGapCount}`
              )}
            </div>
            {audit.missingFadeCount > 0 && (
              <button
                onClick={handleFixFades}
                className="w-full py-1 px-2 rounded text-[10px] flex items-center justify-center gap-1"
                style={{ background: 'var(--button)', color: 'var(--text)' }}
              >
                <Wand2 className="w-3 h-3" />
                {L('一键补齐所有切点 30ms 淡入淡出', 'Fix All Missing 30ms Cut Fades')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
