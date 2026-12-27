import { diffWordsWithSpace } from 'diff';

// A unified diff (git diff, the board verbs diff and turn-diff) read into what DiffView.tsx draws: the text before the
// first file, then one entry per file with its lines numbered on both sides, the lines git left out between two hunks
// counted, and in a removed line paired with the added line that replaced it, the words that changed marked.

export type Part = { text: string; mark?: boolean };
export type Row = { kind: 'add' | 'del' | 'ctx'; old?: number; new?: number; parts: Part[] };
export type Block = { kind: 'gap'; lines: number } | Row;
export type FileStatus = 'added' | 'deleted' | 'renamed' | 'modified';
export type DiffFile = { path: string; from?: string; status: FileStatus; binary: boolean; added: number; removed: number; blocks: Block[] };
export type ParsedDiff = { preamble: string; files: DiffFile[] };

const STAT_LINE = /^ \S.* \| +(\d+ ?[+-]*|Bin .*)$|^ \d+ files? changed/;
const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const MIN_SHARED = 0.4;

const unquote = (path: string) => path.replace(/^"(.*)"$/, '$1');
const side = (line: string) => unquote(line.slice(4).replace(/\t.*$/, '')).replace(/^[ab]\//, '');

function headerPaths(line: string): [string, string] {
  const match = /^diff --git "?a\/(.*?)"? "?b\/(.*?)"?$/.exec(line);
  return match ? [match[1], match[2]] : ['', ''];
}

// The words of a removed line and of the line that replaced it: what both share stays plain, the rest is marked,
// unless they share so little that marking would light up the whole line.
export function wordParts(before: string, after: string): [Part[], Part[]] {
  const changes = diffWordsWithSpace(before, after);
  const shared = changes.filter((change) => !change.added && !change.removed).reduce((sum, change) => sum + change.value.length, 0);
  if (shared < MIN_SHARED * Math.max(before.length, after.length)) return [[{ text: before }], [{ text: after }]];
  const removed = changes.filter((change) => !change.added).map((change) => ({ text: change.value, mark: change.removed || undefined }));
  const added = changes.filter((change) => !change.removed).map((change) => ({ text: change.value, mark: change.added || undefined }));
  return [joined(removed), joined(added)];
}

// A blank between two marked words is marked with them, the blank ending a marked span is not, and the parts that end up
// alike are one: a change reads as one span.
function joined(parts: Part[]): Part[] {
  const spanned = parts.map((part, index) => (!part.mark && !part.text.trim() && parts[index - 1]?.mark && parts[index + 1]?.mark ? { ...part, mark: true } : part));
  const trimmed = spanned.flatMap((part) => {
    const blank = part.mark ? /\s+$/.exec(part.text) : null;
    return blank && blank.index > 0 ? [{ ...part, text: part.text.slice(0, blank.index) }, { text: blank[0] }] : [part];
  });
  return trimmed.reduce<Part[]>((all, part) => {
    const last = all[all.length - 1];
    if (last && !!last.mark === !!part.mark) last.text += part.text;
    else all.push({ ...part });
    return all;
  }, []);
}

function markPairs(rows: Row[]) {
  let index = 0;
  while (index < rows.length) {
    if (rows[index].kind !== 'del') {
      index += 1;
      continue;
    }
    const dels: Row[] = [];
    while (rows[index]?.kind === 'del') dels.push(rows[index++]);
    const adds: Row[] = [];
    while (rows[index]?.kind === 'add') adds.push(rows[index++]);
    for (let pair = 0; pair < Math.min(dels.length, adds.length); pair += 1) {
      [dels[pair].parts, adds[pair].parts] = wordParts(dels[pair].parts[0].text, adds[pair].parts[0].text);
    }
  }
}

export function parseDiff(text: string | null): ParsedDiff {
  const lines = (text ?? '').split('\n');
  const start = lines.findIndex((line) => line.startsWith('diff --git '));
  const head = start < 0 ? lines : lines.slice(0, start);
  const preamble = head.filter((line) => !STAT_LINE.test(line)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const files: DiffFile[] = [];
  if (start < 0) return { preamble, files };
  let file: DiffFile | null = null;
  let rows: Row[] = [];
  let oldLine = 0;
  let newLine = 0;
  let oldEnd = 0;
  let inHunk = false;
  const closeHunk = () => {
    markPairs(rows);
    if (file) file.blocks.push(...rows);
    rows = [];
  };
  for (const line of lines.slice(start)) {
    if (line.startsWith('diff --git ')) {
      closeHunk();
      const [from, to] = headerPaths(line);
      file = { path: to || from, from: from !== to ? from : undefined, status: from !== to ? 'renamed' : 'modified', binary: false, added: 0, removed: 0, blocks: [] };
      files.push(file);
      inHunk = false;
      oldEnd = 0;
      continue;
    }
    if (!file) continue;
    const hunk = HUNK.exec(line);
    if (hunk) {
      closeHunk();
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      const hidden = oldLine - oldEnd - 1;
      if (hidden > 0) file.blocks.push({ kind: 'gap', lines: hidden });
      inHunk = true;
      continue;
    }
    if (!inHunk) {
      if (line.startsWith('new file mode')) file.status = 'added';
      else if (line.startsWith('deleted file mode')) file.status = 'deleted';
      else if (line.startsWith('rename from ')) file.from = line.slice(12);
      else if (line.startsWith('rename to ')) (file.path = line.slice(10)), (file.status = 'renamed');
      else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) file.binary = true;
      else if (line.startsWith('+++ ') && !line.startsWith('+++ /dev/null')) file.path = side(line);
      else if (line.startsWith('--- /dev/null')) file.status = 'added';
      else if (line.startsWith('+++ /dev/null')) file.status = 'deleted';
      continue;
    }
    const mark = line[0];
    const body = line.slice(1);
    if (mark === '+') {
      rows.push({ kind: 'add', new: newLine++, parts: [{ text: body }] });
      file.added += 1;
    } else if (mark === '-') {
      rows.push({ kind: 'del', old: oldLine++, parts: [{ text: body }] });
      file.removed += 1;
      oldEnd = oldLine - 1;
    } else if (mark === ' ') {
      rows.push({ kind: 'ctx', old: oldLine++, new: newLine++, parts: [{ text: body }] });
      oldEnd = oldLine - 1;
    }
  }
  closeHunk();
  for (const one of files) if (one.from === one.path) one.from = undefined;
  return { preamble, files };
}
