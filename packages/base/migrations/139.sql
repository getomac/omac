-- Whether a project's environment really starts for an agent (#2059, docs/ENVIRONMENTS.md § 10): the last real start of each
-- repo (root, its checkout here) on each machine where its tasks run (machine: a worker's name, local for this server).
-- at, ok, proof_key, result, shot: the last trial that ended (result, its closed fields as JSON; shot, its capture's file
-- under STATE/env-proof/); running_*: the one under way; auto_at: the last omac started by itself; note: why one asked for
-- did not start (full or offline: its machine), '' for none; seen_key: the environment as it is now, whose difference with
-- proof_key makes a proof old; by_hand: the database others use that its setup may write in (KIND:NAME,
-- packages/code/core/sharedData.ts), which leaves the trials to the user, '' for none. Written by packages/code/core/envProof.ts alone.
CREATE TABLE env_proofs (
  root TEXT NOT NULL,
  machine TEXT NOT NULL,
  seen_key TEXT NOT NULL DEFAULT '',
  by_hand TEXT NOT NULL DEFAULT '',
  running_since REAL,
  running_key TEXT NOT NULL DEFAULT '',
  running_order TEXT NOT NULL DEFAULT '',
  auto_at REAL,
  note TEXT NOT NULL DEFAULT '',
  at REAL,
  ok INTEGER NOT NULL DEFAULT 0,
  proof_key TEXT NOT NULL DEFAULT '',
  result TEXT NOT NULL DEFAULT '{}',
  shot TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (root, machine)
);
