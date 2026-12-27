-- The guided first start (#1887, docs/COCKPIT.md § Premiers pas): one row once a fresh install's user began it. step is
-- where she stands (welcome, accounts, clients, triage), name her first name, root the project made for her ('' before),
-- clients her clients as she confirmed them (a JSON list of {name, label}), skipped the services she went on without (a
-- JSON list), triage_at when her first triage was asked, left_at when she last left it unfinished, done_at when she
-- reached her home: a done row never shows the screen again. Written by packages/code/core/firstStart.ts alone.
CREATE TABLE first_start (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  step TEXT NOT NULL DEFAULT 'welcome',
  name TEXT NOT NULL DEFAULT '',
  root TEXT NOT NULL DEFAULT '',
  clients TEXT NOT NULL DEFAULT '[]',
  skipped TEXT NOT NULL DEFAULT '[]',
  started_at REAL NOT NULL,
  triage_at REAL,
  left_at REAL,
  done_at REAL
);
