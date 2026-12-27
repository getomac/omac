-- A Slack bot of a project's companion (#1588, docs/ARCHITECTURE.md « Le bot Slack d'un compagnon »): the credential type
-- slack-bot keeps the pair of a Slack app of our own, its bot token (xoxb-) and its app-level token (xapp-) for Socket Mode,
-- always tied to a project (root). SQLite cannot widen a CHECK: the table is copied into its new shape.
-- Written by packages/conversation/core/credentials.ts alone.
CREATE TABLE credentials_new (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('google', 'slack', 'asana', 'slack-bot')),
  root TEXT NOT NULL DEFAULT '',
  secret TEXT NOT NULL,
  account TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'untested' CHECK (status IN ('untested', 'ok', 'error', 'expired')),
  last_error TEXT NOT NULL DEFAULT '',
  created_at REAL NOT NULL,
  last_used_at REAL,
  last_tested_at REAL,
  used_by TEXT NOT NULL DEFAULT '[]'
);
INSERT INTO credentials_new SELECT id, name, type, root, secret, account, status, last_error, created_at, last_used_at, last_tested_at, used_by FROM credentials;
DROP TABLE credentials;
ALTER TABLE credentials_new RENAME TO credentials;
