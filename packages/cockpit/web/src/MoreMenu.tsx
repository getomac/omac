import { type ReactNode, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { t } from './i18n.ts';
import { Button } from './Button.tsx';

// "More ▾": the actions a narrow row has no room for, in a menu that closes on the next click.
export function MoreMenu({ label, children }: { label?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [open]);
  return (
    <div className={`more-wrap${open ? ' open' : ''}`}>
      <Button
        tone="ghost" className="more-toggle"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={(event) => {
          event.stopPropagation();
          flushSync(() => setOpen(!open));
        }}
      >
        {t('task.more')}
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </Button>
      <div className="more-menu" role="menu">
        {children}
      </div>
    </div>
  );
}
