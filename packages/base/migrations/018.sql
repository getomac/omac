-- Objectives (#701): the expected outcome, criteria, constraints and ordered steps of a goal a
-- project works towards. Only what belongs to the objective is kept: the state of a step's task
-- or PR stays read from the existing sources. criteria, constraints and steps are JSON, the
-- order of the array is the order of the steps; revision counts every write of the row.
CREATE TABLE objectives (
  id TEXT PRIMARY KEY,
  root TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'running', 'suspended', 'awaiting_validation', 'achieved')),
  outcome TEXT NOT NULL,
  criteria TEXT NOT NULL,
  constraints TEXT NOT NULL,
  steps TEXT NOT NULL,
  launch_op TEXT,
  revision INTEGER NOT NULL,
  created REAL NOT NULL,
  updated REAL NOT NULL
);
CREATE INDEX objectives_by_root ON objectives (root, created);
CREATE UNIQUE INDEX objectives_one_running_by_root ON objectives (root) WHERE status IN ('running', 'suspended');
CREATE TABLE objective_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  objective_id TEXT NOT NULL REFERENCES objectives (id),
  kind TEXT NOT NULL,
  note TEXT NOT NULL,
  revision INTEGER NOT NULL,
  at REAL NOT NULL
);
CREATE INDEX objective_decisions_by_objective ON objective_decisions (objective_id, at);
