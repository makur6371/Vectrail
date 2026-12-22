import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Circle, Play, RotateCcw, X } from 'lucide-react';
import { ActionHistoryEntry } from '../../shared/types';
import { colorFor } from '../../shared/magicPlan';
import { useI18n } from '../i18n';

interface ActionHistoryPopoverProps {
  entries: ActionHistoryEntry[];
  captureActive?: boolean;
  captureFrames?: number;
  busy?: boolean;
  onClose: () => void;
  onUndoTo: (index: number) => void;
  onReplay: (from: number, to: number, opts: { record: boolean; importResult: boolean }) => void;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(
    d.getSeconds()
  ).padStart(2, '0')}`;
}

export const ActionHistoryPopover: React.FC<ActionHistoryPopoverProps> = ({
  entries,
  captureActive = false,
  captureFrames = 0,
  busy = false,
  onClose,
  onUndoTo,
  onReplay,
}) => {
  const { L } = useI18n();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [importResult, setImportResult] = useState(true);
  const anchorRef = useRef<number | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries.length]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) onClose();
    };
    const timer = window.setTimeout(() => document.addEventListener('mousedown', onDown), 10);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', onDown);
    };
  }, [onClose]);

  const selectedIndexes = useMemo(
    () => entries.filter((e) => selected.has(e.id)).map((e) => e.index),
    [entries, selected]
  );
  const from = selectedIndexes.length ? Math.min(...selectedIndexes) : 0;
  const to = selectedIndexes.length ? Math.max(...selectedIndexes) + 1 : entries.length;
  const selectedCount = selectedIndexes.length;

  const handleRowClick = (event: React.MouseEvent, entry: ActionHistoryEntry) => {
    const next = new Set(selected);
    if (event.shiftKey && anchorRef.current !== null) {
      const lo = Math.min(anchorRef.current, entry.index);
      const hi = Math.max(anchorRef.current, entry.index);
      for (const item of entries) {
        if (item.index >= lo && item.index <= hi) next.add(item.id);
      }
    } else {
      if (next.has(entry.id)) next.delete(entry.id);
      else next.add(entry.id);
      anchorRef.current = entry.index;
    }
    setSelected(next);
  };

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label={L('操作日志与回放录制', 'Action Log and Replay')}
      data-testid="action-history-popover"
      className="absolute left-0 top-9 z-[60] w-[440px] rounded-xl overflow-hidden shadow-2xl text-[11px]"
      style={{ background: 'var(--panel)', border: '1px solid var(--stroke)' }}
    >
      <div
        className="flex items-center gap-2 px-3 py-2"
        style={{ borderBottom: '1px solid var(--stroke)' }}
      >
        <span className="font-semibold" style={{ color: 'var(--text)' }}>
          {L('操作日志', 'Action Log')}
        </span>
        <span className="mono-num text-[10px]" style={{ color: 'var(--text-faint)' }}>
          {entries.length}
        </span>
        {captureActive && (
          <span className="inline-flex items-center gap-1 text-[9.5px] font-semibold" style={{ color: '#FF375F' }}>
            <Circle size={6} fill="#FF375F" stroke="none" className="animate-pulse" />
            REC {captureFrames}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          {selectedCount > 0 && (
            <button
              onClick={() => setSelected(new Set())}
              className="text-[10px] hover:underline"
              style={{ color: 'var(--text-dim)' }}
            >
              {L('清除选择', 'Clear')}
            </button>
          )}
          <button
            onClick={onClose}
            aria-label={L('关闭操作日志', 'Close Action Log')}
            className="p-1 rounded vt-hover"
            style={{ color: 'var(--text-dim)' }}
            title={L('关闭', 'Close')}
          >
            <X size={12} />
          </button>
        </div>
      </div>

      <div ref={listRef} className="max-h-[52vh] overflow-y-auto">
        {entries.length === 0 ? (
          <div className="px-3 py-8 text-center text-[10.5px]" style={{ color: 'var(--text-faint)' }}>
            {L('还没有可回放的操作记录', 'No recorded actions yet')}
          </div>
        ) : (
          entries.map((entry) => {
            const isSelected = selected.has(entry.id);
            const color = colorFor(entry.role);
            return (
              <div
                key={entry.id}
                role="button"
                tabIndex={0}
                onClick={(event) => handleRowClick(event, entry)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') handleRowClick(event as unknown as React.MouseEvent, entry);
                }}
                className="group w-full text-left px-3 py-1.5 flex items-start gap-2 cursor-pointer vt-hover"
                style={{
                  background: isSelected ? 'var(--raised)' : 'transparent',
                  borderLeft: `2px solid ${isSelected ? color : 'transparent'}`,
                }}
              >
                <span
                  className="mono-num text-[9px] mt-0.5 w-6 text-right shrink-0"
                  style={{ color: 'var(--text-faint)' }}
                >
                  {entry.index + 1}
                </span>
                <span
                  className="w-1.5 h-1.5 rounded-full mt-1.5 shrink-0"
                  style={{ background: color }}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span
                      className="text-[9px] font-semibold uppercase tracking-wide shrink-0"
                      style={{ color }}
                    >
                      {entry.role}
                    </span>
                    <span className="mono-num text-[8.5px] truncate" style={{ color: 'var(--text-faint)' }}>
                      {entry.toolName || entry.actor}
                    </span>
                    <span className="ml-auto mono-num text-[9px] shrink-0" style={{ color: 'var(--text-faint)' }}>
                      {formatTime(entry.timestamp)}
                    </span>
                  </span>
                  <span className="block text-[11.5px] truncate" style={{ color: 'var(--text)' }} title={entry.label}>
                    {entry.label}
                  </span>
                  {entry.detail && (
                    <span className="block text-[10px] truncate" style={{ color: 'var(--text-dim)' }} title={entry.detail}>
                      {entry.detail}
                    </span>
                  )}
                </span>
                <button
                  className="opacity-0 group-hover:opacity-100 shrink-0 mt-0.5 p-1 rounded vt-hover transition-opacity"
                  style={{ color: 'var(--text-dim)' }}
                  title={L('撤回至该步之前（可重做）', 'Revert to before this step (redoable)')}
                  onClick={(event) => {
                    event.stopPropagation();
                    onUndoTo(entry.index);
                  }}
                >
                  <RotateCcw size={11} />
                </button>
              </div>
            );
          })
        )}
      </div>

      <div
        className="flex items-center gap-2 px-3 py-2"
        style={{ borderTop: '1px solid var(--stroke)' }}
      >
        <span className="text-[10px] whitespace-nowrap" style={{ color: 'var(--text-dim)' }}>
          {selectedCount > 0
            ? L(`已选 ${selectedCount} 步`, `${selectedCount} selected`)
            : L(`全部 ${entries.length} 步`, `All ${entries.length}`)}
        </span>
        {selectedCount > 0 && (
          <button
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10px]"
            style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
            onClick={() => onUndoTo(from)}
            title={L('一次性撤回该区间及其之后的所有操作', 'Batch undo this range and everything after it')}
          >
            <RotateCcw size={10} />
            {L(`撤回至 #${from + 1} 之前`, `Undo to before #${from + 1}`)}
          </button>
        )}
        <label
          className="ml-auto flex items-center gap-1 text-[9.5px] select-none"
          style={{ color: 'var(--text-dim)' }}
          title={L('录制结束后自动导入到时间线', 'Import the recording to the timeline after capture')}
        >
          <input
            type="checkbox"
            checked={importResult}
            onChange={(event) => setImportResult(event.target.checked)}
          />
          {L('导入时间线', 'Import')}
        </label>
        <button
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[10px] font-medium"
          style={{ background: 'var(--field)', color: 'var(--text)', border: '1px solid var(--stroke)' }}
          disabled={!entries.length || busy}
          onClick={() => onReplay(from, to, { record: false, importResult: false })}
          title={L('多光标高密度回放所选操作', 'Replay selected actions with multi-cursor choreography')}
        >
          <Play size={10} fill="currentColor" />
          {L('回放', 'Replay')}
        </button>
        <button
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[10px] font-semibold"
          style={{
            background: busy ? 'var(--field)' : '#FF375F',
            color: busy ? 'var(--text-faint)' : '#FFFFFF',
            border: '1px solid ' + (busy ? 'var(--stroke)' : '#FF375F'),
          }}
          disabled={!entries.length || busy}
          onClick={() => onReplay(from, to, { record: true, importResult })}
          title={L('回放并录制为 MP4（保存到 Videos/Vectrail/Replays）', 'Replay and record to MP4 (Videos/Vectrail/Replays)')}
        >
          <Circle size={8} fill="currentColor" stroke="none" />
          {L('录制', 'Record')}
        </button>
      </div>
    </div>
  );
};

