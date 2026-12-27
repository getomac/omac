-- The incoming triage (#1502, docs/TRIAGE.md): a poll reads Gmail, the calendar and Asana from a cursor per source and keeps
-- each thread, event or task once, triaged on its last message. Written by packages/conversation/core/triage.ts alone.
-- triage_sources: the cursor of a project's source (gmail: the day AAAA/MM/JJ; calendar: the largest `updated` seen;
-- asana: the largest `modified_at` seen), its last poll and its error.
CREATE TABLE triage_sources (
  root TEXT NOT NULL,
  source TEXT NOT NULL,
  cursor TEXT NOT NULL DEFAULT '',
  polled_at REAL,
  error TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (root, source)
);
-- triage_items: a thread, an event, a task. last_id is its last message (id or internalDate), `updated` or `modified_at`:
-- a new one triages it again (state back to new). last_from 'me' when the user wrote it; addressed to | cc | none.
CREATE TABLE triage_items (
  id INTEGER PRIMARY KEY,
  root TEXT NOT NULL,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  last_id TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  last_from TEXT NOT NULL DEFAULT '',
  addressed TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  at REAL NOT NULL,
  verdict TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 1,
  category TEXT NOT NULL DEFAULT '',
  importance INTEGER NOT NULL DEFAULT 1,
  due_at REAL,
  reason TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'new',
  settled_by TEXT NOT NULL DEFAULT '',
  corrected_at REAL,
  created REAL NOT NULL,
  updated REAL NOT NULL,
  UNIQUE (root, source, external_id)
);
CREATE INDEX triage_items_state ON triage_items (root, state);
-- triage_context: the crossed snapshot the preparation gets, replaced whole by a poll that carries it: deadlines (open Asana
-- tasks due within 14 days), events (the calendar for 7 days). body is compact JSON.
CREATE TABLE triage_context (
  root TEXT NOT NULL,
  kind TEXT NOT NULL,
  body TEXT NOT NULL,
  at REAL NOT NULL,
  PRIMARY KEY (root, kind)
);
