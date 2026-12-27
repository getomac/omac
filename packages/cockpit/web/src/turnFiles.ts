// The files one turn of the agent changed (board verb turn-files: git diff --numstat), for the conversation's card
// (TurnFiles.tsx): read, grouped by folder as a tree reads them, and summed.

export type ChangedFile = { path: string; dir: string; name: string; added: number; removed: number; binary: boolean };
export type FileGroup = { dir: string; files: ChangedFile[]; added: number; removed: number };

const count = (value: string) => (/^\d+$/.test(value) ? Number(value) : 0);

export function parseNumstat(text: string | null): ChangedFile[] {
  return (text ?? '')
    .split('\n')
    .map((line) => line.split('\t'))
    .filter((fields) => fields.length >= 3 && fields[2].trim() && (/^\d+$/.test(fields[0]) || fields[0] === '-'))
    .map(([added, removed, ...rest]) => {
      // A rename reads old => new, sometimes in braces (src/{a => b}.ts): the card shows where it went.
      const path = rest.join('\t').replace(/\{[^{}]* => ([^{}]*)\}/, '$1').replace(/^.* => /, '').replace(/\/\//g, '/');
      const slash = path.lastIndexOf('/');
      return { path, dir: slash < 0 ? '' : path.slice(0, slash), name: slash < 0 ? path : path.slice(slash + 1), added: count(added), removed: count(removed), binary: added === '-' };
    });
}

export const totals = (files: { added: number; removed: number }[]) =>
  files.reduce((sum, file) => ({ added: sum.added + file.added, removed: sum.removed + file.removed }), { added: 0, removed: 0 });

// One group per folder, the folders in path order, the files of each by name; the root's files come first.
export function groupByDir(files: ChangedFile[]): FileGroup[] {
  const groups = new Map<string, ChangedFile[]>();
  for (const file of files) groups.set(file.dir, [...(groups.get(file.dir) ?? []), file]);
  return [...groups]
    .sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)))
    .map(([dir, list]) => ({ dir, files: list.sort((a, b) => a.name.localeCompare(b.name)), ...totals(list) }));
}
