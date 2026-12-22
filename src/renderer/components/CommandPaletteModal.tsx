import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Command, Search, X } from 'lucide-react';
import { useI18n } from '../i18n';

export interface CommandPaletteItem {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  keywords?: string;
  run: () => void;
}

interface CommandPaletteModalProps {
  items: CommandPaletteItem[];
  onClose: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({ items, onClose }) => {
  const { L } = useI18n();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    const terms = q.split(/\s+/).filter(Boolean);
    return items.filter((item) => {
      const hay = `${item.category} ${item.label} ${item.keywords ?? ''} ${item.shortcut ?? ''}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const clampedIndex = Math.min(activeIndex, Math.max(0, filtered.length - 1));
  const activeItem = filtered[clampedIndex];

  const executeItem = (item?: CommandPaletteItem) => {
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center pt-[12vh] bg-black/55 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={L('命令面板', 'Command Palette')}
        data-testid="command-palette-dialog"
        className="w-[540px] max-w-[calc(100vw-32px)] rounded-xl overflow-hidden shadow-2xl"
        style={{ background: 'var(--sheet)', border: '1px solid var(--sheet-field-stroke)', color: 'var(--text)' }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
          } else if (e.key === 'Enter' && activeItem) {
            e.preventDefault();
            executeItem(activeItem);
          }
        }}
      >
        <div
          className="flex items-center gap-2 px-3 py-2.5"
          style={{ borderBottom: '1px solid var(--stroke)' }}
        >
          <Search size={14} style={{ color: 'var(--accent)' }} />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded="true"
            aria-controls="vt-command-listbox"
            aria-activedescendant={activeItem ? `vt-cmd-${activeItem.id}` : undefined}
            aria-label={L('搜索编辑器命令或片段', 'Search editor commands or clips')}
            data-testid="command-palette-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={L('输入命令、面板、弹窗或片段名称...', 'Type a command, panel, modal, or clip name...')}
            className="flex-1 bg-transparent outline-none text-[12.5px]"
            style={{ color: 'var(--text)' }}
          />
          <span className="mono-num text-[10px] px-1.5 py-0.5 rounded" style={{ background: 'var(--raised)', color: 'var(--text-dim)' }}>
            Ctrl+Shift+P
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label={L('关闭命令面板', 'Close Command Palette')}
            className="p-1 rounded vt-hover"
            style={{ color: 'var(--text-dim)' }}
          >
            <X size={14} />
          </button>
        </div>

        <div
          id="vt-command-listbox"
          role="listbox"
          aria-label={L('可用命令', 'Available Commands')}
          className="max-h-[340px] overflow-y-auto py-1"
        >
          {filtered.length === 0 ? (
            <div className="px-4 py-6 text-center text-[11px]" style={{ color: 'var(--text-faint)' }}>
              {L('未找到匹配命令', 'No matching commands')}
            </div>
          ) : (
            filtered.map((item, idx) => {
              const isSelected = idx === clampedIndex;
              return (
                <button
                  key={item.id}
                  id={`vt-cmd-${item.id}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  data-testid={`command-option-${item.id}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => executeItem(item)}
                  className="w-full flex items-center justify-between gap-3 px-3.5 py-2 text-left text-[12px] transition-colors"
                  style={{
                    background: isSelected ? 'var(--raised)' : 'transparent',
                    color: isSelected ? 'var(--text)' : 'var(--text-dim)',
                  }}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Command size={12} style={{ color: isSelected ? 'var(--accent)' : 'var(--text-faint)' }} className="shrink-0" />
                    <span
                      className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0"
                      style={{ background: 'var(--field)', color: 'var(--text-faint)' }}
                    >
                      {item.category}
                    </span>
                    <span className="truncate font-medium" style={{ color: 'var(--text)' }}>
                      {item.label}
                    </span>
                  </span>
                  {item.shortcut && (
                    <span
                      className="mono-num text-[10px] px-1.5 py-0.5 rounded shrink-0"
                      style={{ background: 'var(--field)', color: 'var(--text-dim)', border: '1px solid var(--stroke)' }}
                    >
                      {item.shortcut}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
