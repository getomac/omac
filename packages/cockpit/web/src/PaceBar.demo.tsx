import type { CSSProperties } from 'react';
import { Glyph } from './icons.tsx';
import { paceMessage } from './PaceBar.tsx';
import type { Demo } from './ds/demos.ts';
import type { UsageLevel, WeeklyPace } from './quota.ts';

const sample = (used: number, planned: number, level: WeeklyPace['level']): WeeklyPace => ({
  used, planned, gap: used - planned, gapDays: (used - planned) / 12, dailyShare: 12, resetsAt: '2026-11-11T17:00:00Z', level,
});

const TONE: Record<UsageLevel, string> = { ok: 'var(--good)', warn: 'var(--warn)', bad: 'var(--bad)' };
const PACES: Record<UsageLevel, WeeklyPace> = { ok: sample(10, 25, 'good'), warn: sample(28, 25, 'warn'), bad: sample(39, 25, 'bad') };
const button: CSSProperties = { width: 44, height: 44, justifyContent: 'center', padding: 0 };

export const paceBarDemos: Demo[] = [
  {
    id: 'top-levels', title: 'Usage and health icons', note: 'The top bar\'s robot head (usage) and pulse (machine health) take their level\'s colour, no fill, no border: green when fine, orange for attention, red when stuck. The robot takes the worse of the highest limit (70 %, 90 %) and the weekly pace (half a day ahead); the pulse, the worst gauge at 70 % and 90 %. No colour without data.',
    render: () => (
      <div className="ds-row">
        {(['ok', 'warn', 'bad'] as UsageLevel[]).map((level) => (
          <span key={level} style={{ display: 'inline-flex', gap: 'var(--space-4)' }}>
            <button className="ghost" title={paceMessage(PACES[level])} aria-label={paceMessage(PACES[level])} style={{ ...button, color: TONE[level] }}>
              <Glyph name="agents" style={{ fontSize: 20 }} />
            </button>
            <button className="ghost" title={level} aria-label={level} style={{ ...button, color: TONE[level] }}>
              <Glyph name="health" style={{ fontSize: 20 }} />
            </button>
          </span>
        ))}
        <span style={{ display: 'inline-flex', gap: 'var(--space-4)' }}>
          <button className="ghost" style={button} aria-label="no data"><Glyph name="agents" style={{ fontSize: 20 }} /></button>
          <button className="ghost" style={button} aria-label="no data"><Glyph name="health" style={{ fontSize: 20 }} /></button>
        </span>
      </div>
    ),
  },
];
