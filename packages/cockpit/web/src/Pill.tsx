import type { ReactNode } from 'react';
import { WorkDots } from './Loader.tsx';
import './Pill.css';

// A state in one or two words: accent while it works (with the waving dots), warn when it needs you, good when done, bad when it failed, dim when it waits.
export function Pill({ tone, working, className, title, onClick, children }: { tone: string; working?: boolean; className?: string; title?: string; onClick?: () => void; children: ReactNode }) {
  const classes = ['pill', className, tone].filter(Boolean).join(' ');
  const content = (
    <>
      {working ? <WorkDots /> : null}
      {children}
    </>
  );
  return onClick ? (
    <button className={classes} title={title} onClick={onClick}>{content}</button>
  ) : (
    <span className={classes} title={title}>{content}</span>
  );
}
