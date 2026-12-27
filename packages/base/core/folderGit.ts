// omac — the commits of a project folder's git (#1525, packages/base/lib/projectgit.sh): each writer of a project folder
// (project.yml, routines/, lessons.md, memory/) tells folderWritten what it wrote, and omac commits it alone, one commit
// per write under the author omac, through the primitive folder-commit; an edit by hand is committed by the scheduler's
// pass `projects` (commitFolders). The Core never runs git itself: the server and the commands that write a project
// folder turn the commits on (useFolderCommits); without it, as in a test, a write commits nothing.

import { isProjectFolder } from './projectFile.ts';

export type FolderCommitter = (root: string, message: string, paths: string[]) => Promise<void>;

let committer: FolderCommitter | null = null;
const queues = new Map<string, Promise<void>>();

export function setFolderCommitter(next: FolderCommitter | null) {
  committer = next;
}

// The commits run by the primitive folder-commit, one folder's after the other. They need the omac the primitive runs
// in (OMAC_SERVE_BIN, set by the server, the MCP server, the worker and inherited by their agents); a command run
// without it, as in a test, commits nothing and leaves its write to the pass `projects`.
export function useFolderCommits() {
  if (!process.env.OMAC_SERVE_BIN) return;
  setFolderCommitter(async (root, message, paths) => {
    const { prim } = await import('./prim.ts');
    const answer = await prim('folder-commit', [root, message, ...paths], {}, 60);
    if (answer.outcome !== 'done') console.error(`omac: ${root} not committed: ${answer.error}`);
  });
}

// The write of PATHS (relative to ROOT; all of the folder when empty) committed with MESSAGE, after the commits asked
// before it for that folder; nothing when ROOT is not a project folder or commits are off.
export function folderWritten(root: string, message: string, paths: string[] = []): Promise<void> {
  const run = committer;
  if (!run || !root || !isProjectFolder(root)) return Promise.resolve();
  const next = (queues.get(root) ?? Promise.resolve())
    .then(() => run(root, message, paths))
    .catch((error) => console.error(`omac: ${root} not committed: ${(error as Error).message}`));
  queues.set(root, next);
  void next.finally(() => {
    if (queues.get(root) === next) queues.delete(root);
  });
  return next;
}

// Every project folder of ROOTS committed with what changed by hand since omac's last commit.
export async function commitFolders(roots: string[]): Promise<void> {
  await Promise.all(roots.map((root) => folderWritten(root, '')));
}
