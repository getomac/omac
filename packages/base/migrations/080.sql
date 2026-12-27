-- A choice an agent made without the user (omac report --decided): text, the choice and why; at: epoch seconds;
-- recapped_at: when the morning recap told it (NULL until then). Written by packages/conversation/core/choices.ts alone.
CREATE TABLE agent_choices (
  id INTEGER PRIMARY KEY,
  root TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '',
  number INTEGER,
  text TEXT NOT NULL,
  at REAL NOT NULL,
  recapped_at REAL
);
CREATE INDEX agent_choices_recap ON agent_choices (recapped_at, at);
