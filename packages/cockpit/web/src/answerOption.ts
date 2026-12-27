// An answer an agent offers (`omac report --option`) reads « Short choice (recommended): what it entails »: its choice, its
// detail and its mark, read here only, for the cockpit's rows (ChoiceList.tsx) and the phone's buttons (core/apns.ts). What
// is sent back to the agent stays the whole option.

export type AnswerOption = { choice: string; detail: string; recommended: boolean };

// Longer, what comes before the colon is a sentence, not a choice: the option is left whole.
const CHOICE_MAX = 60;
// The mark, at the end of the choice or of the whole text.
const MARK = /\s*[([](?:recommandée?|recommended)[)\]](?=\s*(?::\s|[.!]?\s*$))/i;
// A colon followed by a space: not an address's (https://), nor an hour's (12:30).
const SEPARATOR = /\s*:\s+/;

export function answerOption(option: string): AnswerOption {
  const recommended = MARK.test(option);
  const text = (recommended ? option.replace(MARK, '') : option).trim();
  const at = SEPARATOR.exec(text);
  const choice = at ? text.slice(0, at.index) : '';
  if (!at || !choice || choice.length > CHOICE_MAX) return { choice: text || option.trim(), detail: '', recommended };
  return { choice, detail: text.slice(at.index + at[0].length), recommended };
}

// A row of ChoiceList: ID is what is sent, LEAD the one row put forward (first: the menu's own order, recommended: said so).
export type AnswerRow = { id: string; label: string; detail?: string; lead?: 'first' | 'recommended' };

// The choice the companion's opinion recommends (#1852): the one it names first, as a whole word and case aside, its short
// choice being enough; the whole option, or '' when it names none or the opinion is empty.
export function recommendedChoice(opinion: string, options: string[]): string {
  const said = opinion.toLowerCase();
  let best = { option: '', at: Infinity, length: 0 };
  for (const option of options) {
    const name = answerOption(option).choice.toLowerCase();
    const at = name ? wordAt(said, name) : -1;
    if (at >= 0 && (at < best.at || (at === best.at && name.length > best.length))) best = { option, at, length: name.length };
  }
  return best.option;
}

const LETTER = /[\p{L}\p{N}]/u;
function wordAt(text: string, word: string): number {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if (!LETTER.test(text[at - 1] ?? '') && !LETTER.test(text[at + word.length] ?? '')) return at;
  }
  return -1;
}

// The answers of a question as rows: the companion's pick first and put forward, else the option its agent marked, else
// none is. The mark is said by the row, never in its text.
export function answerRows(options: string[], opinion = ''): AnswerRow[] {
  const lead = recommendedChoice(opinion, options) || (options.find((option) => answerOption(option).recommended) ?? '');
  return (lead ? [lead, ...options.filter((option) => option !== lead)] : options).map((option) => {
    const { choice, detail } = answerOption(option);
    return { id: option, label: choice, ...(detail && { detail }), ...(option === lead && lead && { lead: 'recommended' as const }) };
  });
}
