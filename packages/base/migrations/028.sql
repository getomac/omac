-- A message you sent an agent while it works, held until its turn ends (core/held.ts), oldest first.
CREATE TABLE held_messages (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  text TEXT NOT NULL,
  at REAL NOT NULL
);
CREATE INDEX held_messages_path ON held_messages (path, at);
