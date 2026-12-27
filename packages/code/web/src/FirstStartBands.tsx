// omac — the logo in the guided first start (#2100, docs/mockups/premier-demarrage-usage.html): the rail's own (Rail.css,
// .rail1 .logo: its 26 px tile, corners of 8 px and the band cut round one corner), at any size; and the steps drawn as its
// bands, turning round that same corner, the one under way traced. On a phone, a small set of them.
import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '@omac/cockpit/web/i18n.ts';
import type { PathStep } from './firstStartPath.ts';

export const Logo = () => <span className="fs-logo" aria-hidden="true" />;
export const Brand = () => <span className="fs-brand"><Logo />omac</span>;
// The logo at the size of the page, sat in its corner: what is outside its band and what is inside rise one after the other.
export const Hill = () => <div className="fs-hill" aria-hidden="true"><span><i /><i /></span></div>;

export function stepName(step: PathStep): string {
  switch (step) {
    case 'welcome': return t('first.step.claude');
    case 'usage': return t('first.step.usage');
    case 'code': return t('first.step.code');
    case 'google': return t('first.step.google');
    case 'tools': return t('first.step.tools');
    case 'clients': return t('first.step.clients');
    case 'triage': return t('first.step.triage');
    case 'task': return t('first.step.task');
    case 'phone': return t('first.step.phone');
  }
}

const WIDTH = 480;
const MARGIN = 40;
const GAP = 14;
// Where the bands start to turn, further right only for a name too long for it.
const TURN = 178;
const ROW = 46;
const TALLEST = 312;

// The width of each name as the page writes it, again once its font is there.
function useWidths(names: string[]): number[] {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    void document.fonts?.ready.then(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, []);
  const all = names.join('\n');
  return useMemo(() => {
    const pen = document.createElement('canvas').getContext('2d');
    if (!pen) return all.split('\n').map((name) => name.length * 8);
    pen.font = `600 14px ${getComputedStyle(document.documentElement).getPropertyValue('--text') || 'sans-serif'}`;
    return all.split('\n').map((name) => pen.measureText(name).width);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, ready]);
}

// A step passed takes its reader back to it; one that joins the path while she looks traces itself.
export function Bands({ list, at, onBack }: { list: PathStep[]; at: number; onBack: (step: PathStep) => void }) {
  const names = list.map(stepName);
  const widths = useWidths(names);
  const joined = useRef<Map<PathStep, boolean> | null>(null);
  const first = joined.current === null;
  const kept = joined.current ?? new Map<PathStep, boolean>();
  joined.current = new Map(list.map((step) => [step, kept.get(step) ?? !first]));
  const row = Math.min(ROW, TALLEST / list.length);
  const height = list.length * row + 12;
  const turn = Math.max(TURN, ...widths.map((width) => MARGIN + width + GAP));
  return (
    <svg className="fs-bands" viewBox={`0 0 ${WIDTH} ${height}`} preserveAspectRatio="xMinYMax meet" role="group" aria-label={t('first.steps')}>
      {list.map((step, index) => {
        const y = 12 + index * row;
        const radius = (list.length - index) * row;
        const line = `M${MARGIN + widths[index] + GAP} ${y}H${turn}A${radius} ${radius} 0 0 1 ${turn + radius} ${height}`;
        const done = index < at;
        const now = index === at;
        const back = () => onBack(step);
        const state = done
          ? { role: 'button', tabIndex: 0, 'aria-label': t('first.step.back', { name: names[index] }), onClick: back, onKeyDown: (event: { key: string; preventDefault: () => void }) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            back();
          } }
          : { role: 'img', 'aria-label': now ? t('first.step.now', { name: names[index] }) : t('first.step.next', { name: names[index] }), 'aria-current': now ? ('step' as const) : undefined };
        return (
          <g key={step} className={`${done ? 'done' : now ? 'now' : 'next'}${joined.current?.get(step) ? ' joined' : ''}`} {...state}>
            {done ? <rect x={MARGIN - 10} y={y - row / 2} width={widths[index] + 20} height={row} rx="8" /> : null}
            <text x={MARGIN} y={y + 5}>{names[index]}</text>
            <path pathLength={1} d={line} />
            {now ? <path className="ink" pathLength={1} d={line} /> : null}
          </g>
        );
      })}
    </svg>
  );
}

export function SmallBands({ list, at }: { list: PathStep[]; at: number }) {
  return (
    <svg className="fs-small" viewBox="0 0 40 40" aria-hidden="true">
      {list.map((step, index) => {
        const radius = (list.length - index) * (37 / list.length);
        return <path key={step} className={index < at ? 'done' : index === at ? 'now' : 'next'} d={`M${40 - radius} 40A${radius} ${radius} 0 0 1 40 ${40 - radius}`} />;
      })}
    </svg>
  );
}
