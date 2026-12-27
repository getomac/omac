import { type ReactNode, useEffect, useState } from 'react';
import { Button } from './Button.tsx';
import { t } from './i18n.ts';
import { Glyph } from './icons.tsx';
import { useBump } from './moments.ts';
import { useSelector } from './store.ts';
import { back, fold, isFolded, ui } from './ui.ts';

// The cockpit's generic item pieces: a folding section of a list, the head of an item open, and whether the screen is wide.
type SectionProps = { id: string; title: string; empty: ReactNode; tone: string; live?: boolean; count: number; children: ReactNode; className?: string };

const DOTS = ['warn', 'accent', 'good', 'bad'];

export function ItemSection({ id, title, empty, tone, live, count, children, className }: SectionProps) {
  const folded = useSelector(ui, (state) => isFolded(state.folded, id));
  const bump = useBump(count);
  return (
    <div className={`stage${folded ? ' folded' : ''}${className ? ` ${className}` : ''}`} data-stage={title}>
      <button className={`stage-head${count ? '' : ' empty'}`} aria-expanded={!folded} onClick={() => fold(id)}>
        <span className={`dot ${count && DOTS.includes(tone) ? tone : 'dim'}${live && count ? ' breathe' : ''}`} />
        <span className="name">{title}</span>
        <span className={`n${bump ? ' moment bump' : ''}`}>{count}</span>
        <span className="fold">{folded ? t('board.show') : t('board.hide')}</span>
      </button>
      {folded ? null : count ? <div className="cards rows">{children}</div> : empty ? <div className="none">{empty}</div> : null}
    </div>
  );
}

export function ItemHead({ project, title, line, onBack }: { project: string; title: string; line: string; onBack?: () => void }) {
  return (
    <div className="head">
      <Button tone="ghost" className="back" aria-label={t('task.back')} onClick={onBack ?? back}>
        <Glyph name="back" />
      </Button>
      <div className="what">
        <b>{title}</b>
        <div className="line">
          <span id="head-line">{line}</span>
        </div>
      </div>
    </div>
  );
}

const WIDE = window.matchMedia('(min-width: 900px)');

export function useWide() {
  const [wide, setWide] = useState(WIDE.matches);
  useEffect(() => {
    const follow = () => setWide(WIDE.matches);
    WIDE.addEventListener('change', follow);
    return () => WIDE.removeEventListener('change', follow);
  }, []);
  return wide;
}
