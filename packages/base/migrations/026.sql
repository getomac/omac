-- Guardrail experiments (#813): one guardrail switched off on a share of a project's next loop tasks. status is running
-- (enrolling until `tasks` tasks), full (measuring the enrolled ones) or ended; min_claude, the OMAC_MIN_CLAUDE it was
-- started under, so that omac doctor asks for a new run when it moves.
CREATE TABLE harness_experiments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  root TEXT NOT NULL,
  guardrail TEXT NOT NULL,
  share REAL NOT NULL,
  tasks INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'full', 'ended')),
  min_claude TEXT NOT NULL DEFAULT '',
  started REAL NOT NULL,
  ended REAL
);
CREATE INDEX harness_experiments_by_root ON harness_experiments (root, status);
-- A loop task of an experiment: its arm (off: the guardrail is off for it), the loop column value it replaced (kept, to
-- restore when the experiment ends), when it started, and its tokens and measure (JSON, core/harness.ts) frozen once the
-- loop row reached merged: the loop's transitions are pruned after 30 days, an experiment may last longer.
CREATE TABLE harness_tasks (
  experiment INTEGER NOT NULL REFERENCES harness_experiments(id),
  root TEXT NOT NULL,
  number INTEGER NOT NULL,
  arm TEXT NOT NULL CHECK (arm IN ('on', 'off')),
  kept TEXT NOT NULL DEFAULT '',
  enrolled REAL NOT NULL,
  tokens INTEGER,
  settled REAL,
  measure TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (experiment, root, number)
);
