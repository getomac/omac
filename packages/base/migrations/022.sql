-- Agentic QA contract (#810): the acceptance contract of a task, one row per worktree. file is its acceptance.json in
-- the task's proof folder; contract the validated JSON as last written or agreed, the copy the file is checked against once
-- state is agreed; amends counts the QA's « amend » answers (the second one goes to Needs you).
CREATE TABLE qa_contracts (
  path TEXT PRIMARY KEY,
  root TEXT NOT NULL,
  number INTEGER NOT NULL,
  file TEXT NOT NULL,
  contract TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('written', 'agreed', 'blocked')),
  amends INTEGER NOT NULL DEFAULT 0,
  ts REAL NOT NULL
);
ALTER TABLE projects ADD COLUMN qa_contract TEXT NOT NULL DEFAULT '';
