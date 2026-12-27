// omac — the short parts of a task's end card (#1852), shared by the merge card and the ending card: the verdict in one
// line, its lead (up to its first colon) in the state's colour; its facts, a line each (ListDetail.tsx): what changes for
// the user, three at most, then one risk. The rest of the card is folded under Details.
import type { ReactNode } from 'react';
import { t } from '@omac/cockpit/web/i18n.ts';
import { Fact, Facts } from '@omac/cockpit/web/ListDetail.tsx';
import { ProjectIcon } from '@omac/cockpit/web/ProjectIcon.tsx';
import './EndingParts.css';

export type VerdictTone = 'good' | 'warn' | 'bad' | 'plain';

// The changes as the Core keeps them: a JSON list, else one per line.
export const changesOf = (text: string | undefined): string[] => {
  if (!text?.trim()) return [];
  try {
    const value = JSON.parse(text) as unknown;
    if (Array.isArray(value)) return value.map(String).filter(Boolean);
  } catch {}
  return text.split('\n').map((one) => one.trim()).filter(Boolean);
};

// Whose task it is; To do's detail names it already (Todo.css).
export const EndingProject = ({ name }: { name: string }) => <span className="ending-project"><ProjectIcon name={name} size={16} />{name}</span>;

export function Verdict({ text, tone }: { text: string; tone: VerdictTone }) {
  const colon = text.indexOf(':');
  const lead = colon > 0 && colon < 60 ? text.slice(0, colon + 1) : '';
  return (
    <span className={`ending-verdict ${tone}`}>
      {lead ? <span className="ending-verdict-lead">{lead}</span> : null}
      {lead ? text.slice(colon + 1) : text}
    </span>
  );
}

// CHILDREN: what a card adds after them (a merge's tests, what follows it), each a Fact or null.
export function EndingFacts({ label, changes, risk, children = [] }: { label: string; changes: string | undefined; risk: string | undefined; children?: (ReactNode | null)[] }) {
  const lines = [
    ...changesOf(changes).map((one) => <Fact key={one} icon="proof">{one}</Fact>),
    risk?.trim() ? <Fact key="risk" icon="warn" tone="warn"><b>{t('ending.risk')}</b> {risk}</Fact> : null,
    ...children,
  ].filter(Boolean);
  return lines.length ? <Facts label={label}>{lines}</Facts> : null;
}
