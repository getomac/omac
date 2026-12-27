-- A mission's team talks and waits on its own (#1629, packages/code/core/missions.ts): what one specialist says to another
-- (or to the lead, the project's companion) in mission_messages, from_name and to_name a metier or 'lead'; a specialist
-- that waits on a teammate in mission_waits, resolved by the teammate's message (resolved_by 'message') or by the lead
-- ('lead'); what a specialist created as a draft in an outside service in mission_drafts (service, object, ref: its id,
-- link, publish: how to publish it, manual: 1 when no API publishes it and the user does), its state draft until the exit:
-- publishing (a publication session started), manual (the gesture told to the user), to-delete (exit refused) or kept
-- (not published: a PR did not merge), outcome saying what was done. Written by packages/code/core/missions.ts alone.
-- Only new tables.
CREATE TABLE mission_messages (
  id INTEGER PRIMARY KEY,
  mission_id INTEGER NOT NULL REFERENCES missions (id),
  at REAL NOT NULL,
  from_path TEXT NOT NULL,
  from_name TEXT NOT NULL,
  to_path TEXT NOT NULL DEFAULT '',
  to_name TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX mission_messages_mission ON mission_messages (mission_id, at);
CREATE TABLE mission_waits (
  id INTEGER PRIMARY KEY,
  mission_id INTEGER NOT NULL REFERENCES missions (id),
  path TEXT NOT NULL,
  on_name TEXT NOT NULL,
  what TEXT NOT NULL,
  at REAL NOT NULL,
  resolved_at REAL,
  resolved_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX mission_waits_mission ON mission_waits (mission_id, at);
CREATE TABLE mission_drafts (
  id INTEGER PRIMARY KEY,
  mission_id INTEGER NOT NULL REFERENCES missions (id),
  path TEXT NOT NULL,
  metier TEXT NOT NULL,
  service TEXT NOT NULL,
  object TEXT NOT NULL,
  ref TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  publish TEXT NOT NULL DEFAULT '',
  manual INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'draft',
  outcome TEXT NOT NULL DEFAULT '',
  at REAL NOT NULL
);
CREATE INDEX mission_drafts_mission ON mission_drafts (mission_id, at);
