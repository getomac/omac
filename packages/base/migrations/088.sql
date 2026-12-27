-- The projects whose watch for repeated requests (#1541, packages/conversation/core/rhythm.ts) was created once: a routine
-- the user deletes is not put back. Written by packages/conversation/core/rhythm.ts alone.
CREATE TABLE rhythm_watch (
  root TEXT PRIMARY KEY,
  routine_id INTEGER,
  at REAL NOT NULL
);
