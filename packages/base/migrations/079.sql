-- The night's test suite (#1496): one row a night it ran, on the repo of root (omac's own checkout). started, ended:
-- epoch seconds (ended NULL while it runs); code: tests/run.sh's exit code (125: the copy of main could not be made,
-- NULL: lost, no code came); failed: how many tests failed; issue: the repair issue a red night opened or rewrote
-- (NULL until GitHub took it); tries: the attempts at it; error: why the last one failed. Written by
-- packages/code/core/nightTests.ts alone.
CREATE TABLE night_tests (
  night TEXT PRIMARY KEY,
  root TEXT NOT NULL,
  started REAL NOT NULL,
  ended REAL,
  code INTEGER,
  failed INTEGER NOT NULL DEFAULT 0,
  issue INTEGER,
  tries INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT ''
);
