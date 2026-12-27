// A #N in a chat's text, read against the project of the conversation: the task that carries issue N opens in the
// cockpit, else issue N opens on the project's GitHub; without a known repository it stays text. Code (`…`, ``` … ```)
// and a #N glued to a word (abc#12, &#38;) stay as written.

export type IssueTask = { path: string; root: string; issue?: string };
export type IssueScope = { root: string; repo: string; tasks: IssueTask[] };
export type IssuePiece = string | { kind: 'task'; number: string; path: string } | { kind: 'github'; number: string; url: string };

const PIECES = /(```[\s\S]*?(?:```|$)|`+[^`]*`+)|(?<![\w&#/])#(\d{1,7})(?![\w#])/g;

export function issuePieces(text: string, scope: IssueScope | null | undefined): IssuePiece[] {
  if (!scope || !text.includes('#')) return text ? [text] : [];
  const out: IssuePiece[] = [];
  let last = 0;
  for (const match of text.matchAll(PIECES)) {
    if (match[1]) continue;
    const number = match[2];
    const task = scope.root ? scope.tasks.find((known) => known.root === scope.root && known.issue === number) : undefined;
    const piece: IssuePiece | null = task
      ? { kind: 'task', number, path: task.path }
      : scope.repo
        ? { kind: 'github', number, url: `${scope.repo.replace(/\/+$/, '')}/issues/${number}` }
        : null;
    if (!piece) continue;
    if (match.index > last) out.push(text.slice(last, match.index));
    out.push(piece);
    last = match.index + match[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
