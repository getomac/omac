-- A PR is its repo and its number, with the repo, ref and commit of its head; the branch is only a label (#1010, F21).
-- A CI result is kept with the commit it ran on and its attempt: a final one is never overwritten, and it stays after
-- the PR is closed (F22).
ALTER TABLE prs ADD COLUMN head_repo TEXT NOT NULL DEFAULT '';
ALTER TABLE prs ADD COLUMN head_ref TEXT NOT NULL DEFAULT '';
ALTER TABLE checks ADD COLUMN sha TEXT NOT NULL DEFAULT '';
ALTER TABLE checks ADD COLUMN attempt INTEGER NOT NULL DEFAULT 1;
CREATE TABLE ci_results (
  root TEXT NOT NULL,
  number INTEGER NOT NULL,
  sha TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  ci TEXT NOT NULL,
  done INTEGER NOT NULL,
  total INTEGER NOT NULL,
  final INTEGER NOT NULL,
  at REAL NOT NULL,
  PRIMARY KEY (root, number, sha, attempt)
);
