import { useState } from 'react';
import type { AnswerRow } from './answerOption.ts';
import { useChoiceKeys } from './choiceKeys.ts';
import { t } from './i18n.ts';
import './ChoiceList.css';

// The answers to a question, one per row under their letter (A, B, C…): the choice, its detail under it, both wrapped in
// full, so a long answer reads where it is picked, never cut on a button. One row at most leads, its letter filled with
// the accent, and says « Recommended » when someone does recommend it (answerRows, answerOption.ts).
// KEYS: the letter or the digit of a row picks it (choiceKeys.ts), where the place says so. While ONPICK's promise runs,
// the row picked breathes and none can be picked again; DISABLED holds them all the same way.
// PICKED (a card in large, #2083): a click only picks, the card's own button sends; the rows are a group named LABEL.

export const choiceLetter = (index: number) => String.fromCharCode(65 + index);

export function ChoiceList({ choices, onPick, keys = false, disabled = false, picked, label }: {
  choices: AnswerRow[]; onPick: (choice: AnswerRow, index: number) => unknown; keys?: boolean; disabled?: boolean; picked?: string; label?: string;
}) {
  const [sending, setSending] = useState<string | null>(null);
  const held = disabled || sending !== null;
  const picks = picked !== undefined;
  const pick = async (index: number) => {
    if (held) return;
    setSending(choices[index].id);
    try {
      await onPick(choices[index], index);
    } finally {
      setSending(null);
    }
  };
  useChoiceKeys(keys && !held ? choices.length : 0, (index) => void pick(index));
  return (
    <ol className="choice-list" role={picks ? 'radiogroup' : undefined} aria-label={label}>
      {choices.map((choice, index) => (
        <li key={choice.id} role={picks ? 'presentation' : undefined}>
          <button type="button" role={picks ? 'radio' : undefined} aria-checked={picks ? choice.id === picked : undefined} className={`choice-row${(picks ? choice.id === picked : choice.lead) ? ' lead' : ''}${choice.id === sending ? ' sending' : ''}`} disabled={held} aria-busy={choice.id === sending || undefined} onClick={() => void pick(index)}>
            <span className="choice-letter" aria-hidden="true">{choiceLetter(index)}</span>
            <span className="choice-text">
              <span className="choice-label">{choice.label}{choice.lead === 'recommended' ? <small className="choice-mark">{t('decision.recommended')}</small> : null}</span>
              {choice.detail ? <span className="choice-detail">{choice.detail}</span> : null}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}
