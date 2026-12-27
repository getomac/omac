import type { ReactNode } from 'react';
import { type IconName, Glyph } from './icons.tsx';
import './EmptyState.css';

// A view with nothing to show (#1576): its icon, one sentence, and the action that fills it when there is one.
export function EmptyState({ icon, text, action }: { icon: IconName; text: string; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <span className="empty-state-icon" aria-hidden="true"><Glyph name={icon} /></span>
      <p>{text}</p>
      {action ?? null}
    </div>
  );
}
