-- The lessons of a project (#1131): one short sentence the agents of a project learned, proposed by an agent and active only
-- once the user accepted it. Written by core/lessons.ts only. state: proposed, active, archived, refused (kept so that a
-- refused sentence is not proposed again). A lesson belongs to its root and is never shown to another project.
CREATE TABLE lessons (
  id INTEGER PRIMARY KEY,
  root TEXT NOT NULL,
  text TEXT NOT NULL,
  source TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '',
  number INTEGER,
  state TEXT NOT NULL DEFAULT 'proposed',
  at REAL NOT NULL,
  decided_at REAL,
  last_injected_at REAL,
  injections INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX lessons_root_state ON lessons(root, state);
ALTER TABLE inbox_messages ADD COLUMN lesson_id INTEGER;
