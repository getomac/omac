// omac — whether the user's words in the companion's chat are about a point (#1995), for provenBy (decisions.ts) alone. They
// are when they name its number, with its # or bare ("Oui pour 1990"), or when they answer straight away a question of the
// companion that names that point and no other ("Oui vas y"). In doubt they are not: the companion asks again. Pure.

// A question of the companion a message answers straight away: the whole text that asked it, and when.
export type Asked = { text: string; at: number };
export type Reply = { text: string; asked: string };

const flat = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();
// Lower case, one space or one line break between words: the same positions as flat().
const lined = (text: string) => text.replace(/\s+/g, (gap) => (gap.includes('\n') ? '\n' : ' ')).trim().toLowerCase();

// A reply in a thread starts with the first line of that thread, quoted: not what the user says now.
const THREAD_QUOTE = /^> (.+)\n\n/;
export const ownWords = (text: string) => text.replace(THREAD_QUOTE, '');
export const saysIn = (text: string, quote: string) => flat(ownWords(text)).includes(flat(quote));

// What stands around a bare number that names a point: a word that decides or names a task before it (or a number it is
// listed with), then the end, a punctuation or a word that carries the decision on. Anything else around it (a unit, a
// currency, a month, "at", "in") makes it a date, a time or an amount.
const DECIDES = String.raw`(?<![\p{L}\p{N}])(?:ok|okay|oui|yes|go|non|no|pas|not|bon|good|accord|parfait|vas[ -]?y|approuve|approve|accepte|accept|valide|refuse|rejette|reject|autorise|allow|lance|relance|renvoie|plan|t[âa]che|task|issue|ticket|num[ée]ro|number|n°)`;
const LINKS = String.raw`(?:\s+(?:pour|for|sur|de|du|le|la|the|et|and|ou|or|puis|then|mais|but|pas|not))*`;
const BEFORE = new RegExp(String.raw`(?:^|\n|[,;.!?)\]]\s+|\(|(?:^|\n)[-•*+]\s|${DECIDES}${LINKS}\s*:?\s+|(?<![\p{L}\p{N}.,:/-])#?\d+\s+(?:et|and|ou|or|puis|then|\+|&)${LINKS}\s+)$`, 'u');
const AFTER = /^(?:$|\n|\s?[.,;!?…)](?=\s|$)|\s?:(?!\s?\d)|\s[-–—=+&](?!\s?\d)|\s(?:et|and|ou|or|puis|then|oui|yes|non|no|ok|okay|go|vas[ -]?y|avec|with|sans|without|mais|but|pas|not|c['’]est|est|is|aussi|too|also|svp|stp|merci|thanks|please|d['’]accord|valid\p{L}*|approuv\p{L}*|approved|refus\p{L}*)(?![\p{L}\p{N}]))/u;
// "le 12", "du 12": the 12th of the month.
const DAY_BEFORE = /(?<![\p{L}\p{N}])(?:le|du|the)\s$/u;

// Where TEXT (lined) names the point NUMBER, as [start, end[ of its number.
function namings(text: string, number: number): [number, number][] {
  return [...text.matchAll(new RegExp(`(?<!\\d)#?${number}(?!\\d)`, 'g'))].flatMap((found) => {
    const [start, end] = [found.index, found.index + found[0].length];
    const before = text.slice(0, start);
    const named = found[0].startsWith('#') || (BEFORE.test(before) && AFTER.test(text.slice(end)) && !(number <= 31 && DAY_BEFORE.test(before)));
    return named ? [[start, end] as [number, number]] : [];
  });
}

// Whether QUOTE, taken from the message TEXT, names the point NUMBER: read in the message, so that a quote cut before a
// unit or inside a longer number names nothing.
export function namesPoint(text: string, quote: string, number: number): boolean {
  const said = lined(ownWords(text));
  const wanted = flat(quote);
  if (!number || !wanted) return false;
  const plain = said.replaceAll('\n', ' ');
  return namings(said, number).some(([start, end]) => {
    for (let at = plain.indexOf(wanted); at >= 0 && at <= start; at = plain.indexOf(wanted, at + 1)) if (at + wanted.length >= end) return true;
    return false;
  });
}

const holdsNumber = (text: string, number: number) => new RegExp(`(?<!\\d)${number}(?!\\d)`).test(text);
const everything = (text: string) => /(?<!\p{L})(?:pour|for)\s+(?:tout|toutes|tous|everything|all)(?!\p{L})/iu.test(text);

// The sentences of TEXT that ask something. A list stays in the sentence it belongs to, and its numbers ("1.") end none.
const SENTENCE_END = /(?<!(?:^|\n)\s*\d+\.)(?<=[.!?…][»"'”)*_`]*)\s+|(?<!:[*_ ]*)\n\s*\n(?!\s*(?:[-*+•]|\d+[.)])\s)/;
const questionsOf = (text: string) => text.trim().split(SENTENCE_END).filter((sentence) => /\?[\s»"'”)*_`]*$/.test(sentence));

// Whether REPLY answers a question on the point NUMBER alone: the last question of the companion's message names it, no
// question of that message nor the reply itself speaks of one of the OTHERS that waited, and it is no "ok for everything".
export function answersPoint(reply: Reply, number: number, others: number[]): boolean {
  const questions = questionsOf(reply.asked);
  const words = ownWords(reply.text);
  if (!number || !questions.length || everything(words)) return false;
  if (!namings(lined(questions.at(-1)!), number).length) return false;
  if ([...words.matchAll(/#(\d+)/g)].some((named) => Number(named[1]) !== number)) return false;
  return !others.some((other) => [words, ...questions].some((text) => holdsNumber(text, other)));
}

type Message = { role?: string; text?: unknown; time?: unknown };

// What the user's message TEXT answers straight away in the conversation MESSAGES: the companion's last text, when nothing of
// the user came since; null else. A question asked by a tool is not that text's. OWN: the conversation is one thread alone;
// else a reply that quotes its thread answers that text only if it was said in that thread.
export function questionAnswered(messages: Message[], text: string, own = false): Asked | null {
  const last = messages.findLastIndex((message) => message.role === 'user' || (message.role === 'agent' && String(message.text ?? '').trim() !== '')
    || (message.role === 'tool' && (message.text === 'AskUserQuestion' || message.text === 'ExitPlanMode')));
  const message = messages[last];
  if (message?.role !== 'agent' || typeof message.time !== 'number') return null;
  const thread = THREAD_QUOTE.exec(text)?.[1].replace(/…$/, '');
  if (thread && !own) {
    const opener = messages.slice(0, last).findLast((one) => one.role === 'user' || one.role === 'omac');
    if (opener?.role !== 'user' || !String(opener.text ?? '').replace(/^[>#\s]+/, '').startsWith(thread)) return null;
  }
  return { text: String(message.text), at: message.time };
}
