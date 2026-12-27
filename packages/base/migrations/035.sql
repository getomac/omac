-- The recap of a task the autopilot merged (#960), written from the task's own artifacts before its worktree and its
-- proof folder are cleaned. recap is the JSON of packages/code/core/recap.ts, shots the names of the screenshots copied to recaps/.
CREATE TABLE recaps (
  root TEXT NOT NULL,
  number INTEGER NOT NULL,
  project TEXT NOT NULL,
  pr TEXT NOT NULL,
  base TEXT NOT NULL,
  recap TEXT NOT NULL,
  shots TEXT NOT NULL DEFAULT '[]',
  posted INTEGER NOT NULL DEFAULT 0,
  ts REAL NOT NULL,
  PRIMARY KEY (root, number)
);
