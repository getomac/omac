-- The checklist of a project without a repo (#2108, docs/ARCHITECTURE.md § « La liste « À faire » »): one line each thing
-- to do. due: a day (YYYY-MM-DD, '' none); remind_at: when its reminder rings (epoch seconds), null for none. state: todo,
-- running, done. hands: who has it while it runs and who did it once done (user, companion, agent); handed_at since when;
-- step: asked (to be launched), starting, live; session: the folder of the agent's free session; message, thread: what the
-- companion was sent and its thread ('' its main conversation); nudged_at: when omac asked once how it ended; missing_at:
-- when its agent was first seen gone; waits: what waits on the user ('' nothing, `point` its question, `card:ID`);
-- doing: what it does now (read, edit, web, thinking…, liveLine.ts), '' not known.
-- artifact: its document; result: what who did it said; back, back_text: why it came back to do. deleted_at: removed, kept a week for Undo. rev: goes up at each write.
-- watches.line: the line a reminder is of, one active reminder per line at most.
-- Written by packages/code/core/checklist.ts alone (watches by watches.ts).
CREATE TABLE checklist_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  root TEXT NOT NULL,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  due TEXT NOT NULL DEFAULT '',
  remind_at REAL,
  state TEXT NOT NULL DEFAULT 'todo',
  author TEXT NOT NULL DEFAULT 'user',
  created REAL NOT NULL,
  hands TEXT NOT NULL DEFAULT '',
  handed_at REAL,
  step TEXT NOT NULL DEFAULT '',
  session TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  thread TEXT NOT NULL DEFAULT '',
  nudged_at REAL,
  missing_at REAL,
  waits TEXT NOT NULL DEFAULT '',
  doing TEXT NOT NULL DEFAULT '',
  artifact INTEGER,
  result TEXT NOT NULL DEFAULT '',
  done_at REAL,
  back TEXT NOT NULL DEFAULT '',
  back_text TEXT NOT NULL DEFAULT '',
  deleted_at REAL,
  rev INTEGER NOT NULL
);
-- Every session a line was handed to, the ones of former runs too: their ends are their line's to tell.
CREATE TABLE checklist_sessions (
  session TEXT PRIMARY KEY,
  line INTEGER NOT NULL
);
CREATE INDEX checklist_lines_root ON checklist_lines (root, state);
ALTER TABLE watches ADD COLUMN line INTEGER;
CREATE TRIGGER checklist_lines_drop AFTER DELETE ON project_settings BEGIN
  DELETE FROM watches WHERE line IN (SELECT id FROM checklist_lines WHERE root = OLD.root);
  DELETE FROM checklist_sessions WHERE line IN (SELECT id FROM checklist_lines WHERE root = OLD.root);
  DELETE FROM checklist_lines WHERE root = OLD.root;
END;
