-- The missions of OMAMI (#1438): an objective on a project and its scope (client, entities), run by a pilot (a free
-- session whose MCP role is pilot) that starts specialists (free sessions on a metier), records each of its decisions as
-- a checkpoint and ends on a report the user settles. state: draft, running, review (the report waits on the user),
-- delivered, blocked, abandoned. scope and notes (the pilot's notebook) are JSON objects, outputs a JSON list of what
-- would leave the sandbox ({kind, ref, title}); exit: '' until the user decides, then accepted or refused. A checkpoint's
-- outcome is ok or ko as the pilot saw it, its verdict good or bad as the user judged it ('' until then). Written by
-- packages/code/core/missions.ts alone. Only new tables: an existing database keeps all it had.
CREATE TABLE missions (
  id INTEGER PRIMARY KEY,
  root TEXT NOT NULL,
  objective TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT '{}',
  state TEXT NOT NULL DEFAULT 'draft',
  reason TEXT NOT NULL DEFAULT '',
  pilot TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '{}',
  report TEXT NOT NULL DEFAULT '',
  outputs TEXT NOT NULL DEFAULT '[]',
  exit TEXT NOT NULL DEFAULT '',
  created REAL NOT NULL,
  updated REAL NOT NULL
);
CREATE INDEX missions_root ON missions (root, created);
CREATE TABLE mission_specialists (
  id INTEGER PRIMARY KEY,
  mission_id INTEGER NOT NULL REFERENCES missions (id),
  path TEXT NOT NULL,
  metier TEXT NOT NULL,
  brief TEXT NOT NULL DEFAULT '',
  sent INTEGER NOT NULL DEFAULT 0,
  created REAL NOT NULL
);
CREATE INDEX mission_specialists_mission ON mission_specialists (mission_id);
CREATE TABLE mission_checkpoints (
  id INTEGER PRIMARY KEY,
  mission_id INTEGER NOT NULL REFERENCES missions (id),
  at REAL NOT NULL,
  decision TEXT NOT NULL,
  why TEXT NOT NULL DEFAULT '',
  outcome TEXT NOT NULL DEFAULT '',
  proof TEXT NOT NULL DEFAULT '',
  verdict TEXT NOT NULL DEFAULT '',
  judged REAL
);
CREATE INDEX mission_checkpoints_mission ON mission_checkpoints (mission_id, at);
