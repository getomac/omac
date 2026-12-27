// What is read of a reply: its Markdown cut into blocks, each into sentences { raw, say }. RAW is what the page shows
// (to find and highlight it), SAY is what the voice says: the text, not the syntax. Pure; the words come from the host.

export type SpeechWords = {
  image: string;
  link: string;
  file: string;
  code: string;
  codeBlock: string;
  table: (rows: number) => string;
  done: string;
  todo: string;
  /** "task", said before a number: "#12" → "task 12". */
  task: string;
  /** "the task", said after one of the linking words: "in #12" → "in the task 12". */
  theTask: string;
  pullRequest: string;
  /** Words after which "#12" reads with theTask, as a regex alternation. */
  linking: string;
  /** Words that already name a task before "#12", as a regex alternation. */
  taskNames: string;
  /** Abbreviations whose dot ends no sentence, as a regex alternation. */
  abbreviations: string;
};

export type Sentence = { raw: string; say: string };
export type SpeechBlock = { kind: 'code' | 'table' | 'rule' | 'title' | 'item' | 'number' | 'quote' | 'text'; parts: Sentence[] };

const COMMIT = /^[0-9a-f]{7,40}$/;
const PLAIN_WORDS = /^[\p{L}\d]+( [\p{L}\d]+)*$/u;
const PATH = /^[\w@.~-]*(\/[\w@.~-]+)+$|^[\w-]+\.[a-z]{2,4}$/;
// Some browsers stop by themselves in a long sentence, and a short one starts sooner.
const LONGEST = 220;

export function sayOf(raw: string, words: SpeechWords): string {
  const s = raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, words.image)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, (_, label: string) => (/^https?:/.test(label) ? words.link : label))
    .replace(/<?https?:\/\/[^\s)>]*[^\s)>.,;:!?]>?/g, words.link)
    .replace(/`([^`]+)`/g, (_, code: string) => (COMMIT.test(code) ? '' : PLAIN_WORDS.test(code) ? code : PATH.test(code) ? words.file : words.code))
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g, '')
    .replace(/\b(PR|pull request) #(\d+)/gi, `${words.pullRequest} $2`)
    .replace(new RegExp(`(${words.taskNames}) #(\\d+)`, 'giu'), '$1 $2')
    .replace(new RegExp(`(^|[\\s(«])(${words.linking}) #(\\d+)`, 'giu'), `$1$2 ${words.theTask} $3`)
    .replace(/(^|[\s(«])#(\d+)/g, `$1${words.task} $2`)
    .replace(/\*\*|__|~~/g, '')
    .replace(/(^|[\s(«])[*_]([^*_]+)[*_]/g, '$1$2')
    .replace(/\s*(→|->|=>)\s*/g, ', ')
    .replace(/[\p{Extended_Pictographic}️]/gu, '')
    .replace(/\(\s*\)/g, '')
    .replace(/[ \t\n]+/g, ' ')
    .replace(/ ([.,)])/g, '$1')
    .trim();
  if (!/[\p{L}\d]/u.test(s)) return '';
  return /[.!?…:;]$/.test(s) ? s : `${s}.`;
}

export function sentences(text: string, words: SpeechWords): Sentence[] {
  const kept: string[] = [];
  const held = text.replace(/`[^`]+`|!?\[[^\]]*\]\([^)]*\)|https?:\/\/\S*[^\s.,;:!?)]/g, (piece) => {
    kept.push(piece);
    return `\u0001${kept.length - 1}\u0002`;
  });
  const abbreviation = new RegExp(`(^|\\s)(${words.abbreviations})\\.$`, 'u');
  const out: string[] = [];
  let current = '';
  for (const word of held.match(/\S+\s*/g) ?? []) {
    current += word;
    const trimmed = current.trim();
    const ends = /[.!?…]["»*_)]*$/.test(trimmed) && !abbreviation.test(trimmed);
    if (ends || (trimmed.length > LONGEST && /[,;:]$/.test(trimmed))) {
      out.push(current);
      current = '';
    }
  }
  if (current.trim()) out.push(current);
  return out
    .map((piece) => piece.replace(/\u0001(\d+)\u0002/g, (_, at: string) => kept[Number(at)]).trim())
    .map((raw) => ({ raw, say: sayOf(raw, words) }));
}

const SPECIAL = /^\s*(```|#{1,6} |[-*+] |\d+[.)] |\||>|(-{3,}|\*{3,})\s*$)/;

export function toSpeech(markdown: string, words: SpeechWords): SpeechBlock[] {
  const lines = markdown.split('\n');
  const blocks: SpeechBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (/^\s*```/.test(line)) {
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) i++;
      i++;
      blocks.push({ kind: 'code', parts: [{ raw: '', say: words.codeBlock }] });
      continue;
    }
    if (/^\s*\|/.test(line)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(lines[i++].trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim()));
      const data = rows.filter((row) => !row.every((cell) => /^:?-+:?$/.test(cell)));
      blocks.push({ kind: 'table', parts: [{ raw: '', say: words.table(Math.max(0, data.length - 1)) }] });
      continue;
    }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      i++;
      blocks.push({ kind: 'rule', parts: [] });
      continue;
    }
    const title = /^#{1,6} (.*)/.exec(line);
    if (title) {
      i++;
      blocks.push({ kind: 'title', parts: sentences(title[1], words) });
      continue;
    }
    const item = /^\s*(?:[-*+]|(\d+)[.)]) (?:\[([ xX])\] )?(.*)/.exec(line);
    if (item) {
      i++;
      let text = item[3];
      while (i < lines.length && lines[i].trim() && !SPECIAL.test(lines[i])) text += ` ${lines[i++].trim()}`;
      const parts = sentences(text, words);
      if (item[2] && parts[0]) parts[0] = { ...parts[0], say: `${item[2] === ' ' ? words.todo : words.done} ${parts[0].say}` };
      blocks.push({ kind: item[1] ? 'number' : 'item', parts });
      continue;
    }
    const quote = /^\s*>/.test(line);
    let text = '';
    do text += (text ? ' ' : '') + lines[i++].replace(/^\s*>\s?/, '').trim();
    while (i < lines.length && lines[i].trim() && (quote ? /^\s*>/.test(lines[i]) : !SPECIAL.test(lines[i])));
    blocks.push({ kind: quote ? 'quote' : 'text', parts: sentences(text, words) });
  }
  return blocks;
}

/** The sentences the voice says, in order, those with nothing to say left out. */
export const spokenSentences = (markdown: string, words: SpeechWords): Sentence[] =>
  toSpeech(markdown, words).flatMap((block) => block.parts).filter((part) => part.say);
