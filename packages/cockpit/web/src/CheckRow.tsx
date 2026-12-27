import type { ReactNode } from 'react';
import './CheckRow.css';

// A setting that is on or off: its name and, under it, what it does in a line or two, its switch at the end (CheckRow.css).
export function CheckRow({ checked, onChange, label, hint }: { checked: boolean; onChange: (on: boolean) => void; label: ReactNode; hint?: ReactNode }) {
  return (
    <label className="check-row">
      <input type="checkbox" checked={checked} onChange={(change) => onChange(change.target.checked)} />
      <span className="check-text">
        <b>{label}</b>
        {hint ? <span className="check-hint">{hint}</span> : null}
      </span>
    </label>
  );
}
