-- A batch of tasks (#1250, docs/BATCH.md § 1): an ordered list of issues done one at a time in one worktree, the same rows as
-- a group of issues (`kind`). `state` is an item's state: '' for a group, todo | doing | done | blocked | skipped for a batch;
-- `after` the numbers it waits for, space-separated; `base` and `head` the HEAD when it started and when it was done; `summary`
-- the agent's report, passed to the next items; `question` why it is blocked (JSON {text, options[], by}); `answer` the user's
-- answer, given to its next session; `at` its last change of state. The state columns are written by packages/code/core/batches.ts alone.
ALTER TABLE issue_groups ADD COLUMN kind TEXT NOT NULL DEFAULT 'group';
ALTER TABLE issue_groups ADD COLUMN state TEXT NOT NULL DEFAULT '';
ALTER TABLE issue_groups ADD COLUMN after TEXT NOT NULL DEFAULT '';
ALTER TABLE issue_groups ADD COLUMN base TEXT NOT NULL DEFAULT '';
ALTER TABLE issue_groups ADD COLUMN head TEXT NOT NULL DEFAULT '';
ALTER TABLE issue_groups ADD COLUMN summary TEXT NOT NULL DEFAULT '';
ALTER TABLE issue_groups ADD COLUMN question TEXT NOT NULL DEFAULT '';
ALTER TABLE issue_groups ADD COLUMN answer TEXT NOT NULL DEFAULT '';
ALTER TABLE issue_groups ADD COLUMN at INTEGER NOT NULL DEFAULT 0;
