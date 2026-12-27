import { t } from './i18n.ts';
import './DraftText.css';

// A text its agent gets once the user sends it from a card, changed in place before the click: drafted by the companion
// (a merge card's feedback, a task's end, a plan's correction), or the user's own (HINT and PLACEHOLDER say so). On a
// phone, the field comes to the middle of what the keyboard leaves, clear of a card's buttons that stay at the bottom.
export function DraftText({ label, value, onChange, disabled, hint, placeholder, rows = 3 }: {
  label: string; value: string; onChange: (value: string) => void; disabled?: boolean; hint?: string; placeholder?: string; rows?: number;
}) {
  return (
    <label className="draft-text">
      <span><span>{label}</span><span>{hint ?? t('ending.editable')}</span></span>
      <textarea rows={rows} value={value} disabled={disabled} placeholder={placeholder} onChange={(event) => onChange(event.target.value)}
        onFocus={({ currentTarget }) => {
          if (matchMedia('(pointer: coarse)').matches) setTimeout(() => currentTarget.scrollIntoView({ block: 'center' }), 300);
        }} />
    </label>
  );
}
