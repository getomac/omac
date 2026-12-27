// omac — the day a line of the checklist says (#2108): « Relancer Paul vendredi » is « Relancer Paul », for that Friday.
// chrono-node reads it, in the cockpit's language; what it takes for a day and is not one (« Sam », « page 12 ») is left
// out here, and a day the title needs (« la réunion de lundi ») stays in it. Loaded with the page only.
import { en, fr } from 'chrono-node';

export type Said = { title: string; due: string };

const WEEKDAYS: Record<string, RegExp> = {
  fr: /\b(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b/i,
  en: /\b(mon|tues|wednes|thurs|fri|satur|sun)day\b/i,
};
const REMINDS: Record<string, RegExp> = {
  fr: /^(?:rappelle[- ]moi|pense|penser|n['’]oublie pas)\s+(?:de\s+|d['’]|à\s+)?/i,
  en: /^(?:remind me|remember|don['’]t forget)\s+(?:to\s+|about\s+)?/i,
};
// What ties a day to the words before it, and what goes with it when it leaves.
const OF: Record<string, RegExp> = { fr: /(?:^|\s)(?:de|du|des|d['’])\s*$/i, en: /(?:^|\s)(?:of|from|the)\s*$/i };
const FOR: Record<string, RegExp> = { fr: /(?:\s|^)(?:pour|avant|d['’]ici|ce|le)(?:\s+le)?\s*$/i, en: /(?:\s|^)(?:on|by|for|before|this|until)(?:\s+the)?\s*$/i };

const pad = (n: number) => String(n).padStart(2, '0');
export const dayText = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const upper = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

// The day TEXT says from NOW, '' for none, and the title without it.
export function readDay(text: string, now: Date, language: string): Said {
  const lang = language.startsWith('fr') ? 'fr' : 'en';
  const plain = text.replace(/\s+/g, ' ').trim();
  const asked = plain.replace(REMINDS[lang], '');
  const none = { title: upper(asked), due: '' };
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // chrono's French misses the curly apostrophe, and reads « après-demain » as tomorrow.
  const read = asked.replace(/’/g, "'");
  const after = lang === 'fr' ? /après-demain/i.exec(read) : null;
  const found = after ? null : (lang === 'fr' ? fr : en).casual.parse(read, now, { forwardDate: true }).find(({ text: words, start }) =>
    (start.isCertain('weekday') && WEEKDAYS[lang].test(words)) || (start.isCertain('day') && !/^(?:la\s+)?semaine|\bmois prochain|^next (?:week|month|year)$/i.test(words)));
  if (!after && !found) return none;
  const [at, words] = after ? [after.index, after[0]] : [found!.index, found!.text];
  const day = after ? new Date(today.getFullYear(), today.getMonth(), today.getDate() + 2) : found!.start.date();
  if (day < today) return none;
  // « Lundi » said on a Monday is the next one.
  if (found && !found.start.isCertain('day') && dayText(day) === dayText(today)) day.setDate(day.getDate() + 7);
  const due = dayText(day);
  const [before, rest] = [asked.slice(0, at), asked.slice(at + words.length).replace(/^[\s,.:;–-]+/, '').replace(/^\.$/, '')];
  if (before.trim() && (rest || OF[lang].test(before))) return { title: upper(asked), due };
  const title = (before.trim() ? before.replace(FOR[lang], '') : rest).replace(/[\s,;:–-]+$/, '').trim();
  return { title: upper(title || asked), due };
}
