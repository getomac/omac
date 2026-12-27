-- The inbox (#1085): messages from the agents of the tasks, the orchestrator and the routines that block nothing.
-- read_at and archived_at are NULL while the message is unread and not archived; files is a JSON array of {name}.
CREATE TABLE inbox_messages (
  id INTEGER PRIMARY KEY,
  at REAL NOT NULL,
  author_kind TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  root TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '',
  number INTEGER,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  files TEXT NOT NULL DEFAULT '[]',
  important INTEGER NOT NULL DEFAULT 0,
  read_at REAL,
  archived_at REAL
);
CREATE INDEX inbox_messages_archived ON inbox_messages(archived_at, at);
