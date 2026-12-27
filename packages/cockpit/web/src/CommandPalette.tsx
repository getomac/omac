import { useEffect, useMemo, useRef, useState } from 'react';
import { type PaletteEntry, paletteMatches } from './commandPalette.ts';
import { t } from './i18n.ts';
import { createStore, useSelector } from './store.ts';
import './CommandPalette.css';

export type PaletteCommand = PaletteEntry & { run: () => void };

export const palette = createStore({ open: false });
export const openPalette = () => palette.set({ open: true });
export const PALETTE_KEY = navigator.platform.toLowerCase().includes('mac') ? '⌘K' : 'Ctrl K';

// The command palette (#1576): ⌘K (Ctrl K) anywhere but where a view takes the key for its own search (SPARE) opens it over
// the page; Escape or a click beside it closes it.
export function CommandPalette({ commands, spare }: { commands: PaletteCommand[]; spare: boolean }) {
  const open = useSelector(palette, (state) => state.open);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || spare) return;
      event.preventDefault();
      palette.set({ open: !palette.get().open });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [spare]);
  if (!open) return null;
  const close = () => palette.set({ open: false });
  return (
    <div className="palette-scrim" onClick={close}>
      <CommandPaletteView commands={commands} onClose={close} />
    </div>
  );
}

// The palette's box: a field that filters the commands as you type, ↑↓ to pick, Enter to go, Escape to close.
export function CommandPaletteView({ commands, onClose }: { commands: PaletteCommand[]; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const shown = useMemo(() => paletteMatches(query, commands).slice(0, 9), [query, commands]);
  useEffect(() => field.current?.focus(), []);
  const go = (command: PaletteCommand | undefined) => {
    if (!command) return;
    onClose();
    command.run();
  };
  return (
    <div className="palette" role="dialog" aria-modal="true" aria-label={t('palette.title')} onClick={(event) => event.stopPropagation()}>
      <input
        ref={field} type="search" value={query} placeholder={t('palette.placeholder')} aria-label={t('palette.placeholder')}
        onChange={(event) => { setQuery(event.target.value); setAt(0); }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') { event.preventDefault(); setAt((at + 1) % Math.max(shown.length, 1)); }
          else if (event.key === 'ArrowUp') { event.preventDefault(); setAt((at - 1 + shown.length) % Math.max(shown.length, 1)); }
          else if (event.key === 'Enter') { event.preventDefault(); go(shown[at]); }
          else if (event.key === 'Escape') { event.preventDefault(); onClose(); }
        }}
      />
      <ul role="listbox" aria-label={t('palette.title')}>
        {shown.map((command, index) => (
          <li key={command.id} role="option" aria-selected={index === at}>
            <button type="button" className={index === at ? 'on' : undefined} onMouseEnter={() => setAt(index)} onClick={() => go(command)}>
              <span className="palette-label">{command.label}</span>
              <span className="palette-group">{command.group}</span>
            </button>
          </li>
        ))}
        {shown.length ? null : <li className="palette-none">{t('palette.empty')}</li>}
      </ul>
      <p className="palette-keys"><kbd>↑</kbd><kbd>↓</kbd> {t('palette.keys.pick')} <kbd>Enter</kbd> {t('palette.keys.go')} <kbd>esc</kbd> {t('palette.keys.close')}</p>
    </div>
  );
}
