-- The triage's learned preferences (#1509, docs/TRIAGE.md § 6): three answers of the same genre going the same way make a
-- signal. triage_signals keeps each signal once, with the answers it took (answers: JSON array of ids, `proposal:N` or
-- `item:N`), so that a series already turned into a signal is never proposed again. name is `genre#verdict#field`;
-- diffs (JSON) the three edits of a field (proposed → accepted). state: proposed (a refusal or reclassification series,
-- its lesson proposed at once, lesson_id NULL when a similar one was known), brief (an edit series waiting for the next
-- preparation, which writes its lesson), briefed (that preparation ended well). Written by
-- packages/conversation/core/triage.ts alone.
CREATE TABLE triage_signals (
  id INTEGER PRIMARY KEY,
  root TEXT NOT NULL,
  name TEXT NOT NULL,
  verdict TEXT NOT NULL,
  field TEXT NOT NULL DEFAULT '',
  answers TEXT NOT NULL,
  diffs TEXT NOT NULL DEFAULT '[]',
  state TEXT NOT NULL,
  lesson_id INTEGER,
  at REAL NOT NULL
);
CREATE INDEX triage_signals_root ON triage_signals (root, state);
