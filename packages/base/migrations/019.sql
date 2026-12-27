-- Validating an objective (#707): what each step delivered, kept as references (a PR, a report, its tests, a capture's
-- name, a reservation, the fact that GitHub said the PR merged) because the worktree's proof folder is removed with the
-- worktree, `round` counts the corrections already launched, and an acceptance remembers the revision it validated.
CREATE TABLE objective_evidence (
  objective_id TEXT NOT NULL REFERENCES objectives (id),
  step_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('pr', 'merged', 'report', 'tests', 'capture', 'reserve')),
  ref TEXT NOT NULL,
  detail TEXT NOT NULL,
  seen_at REAL NOT NULL,
  PRIMARY KEY (objective_id, step_id, kind, ref)
);
ALTER TABLE objectives ADD COLUMN round INTEGER NOT NULL DEFAULT 0;
ALTER TABLE objective_decisions ADD COLUMN validated INTEGER;
