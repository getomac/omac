-- The credentials vault (#1580, docs/ARCHITECTURE.md « Le coffre de credentials »): the accounts omac itself holds for the
-- services its routines read (google: Gmail and Calendar by OAuth, slack: a bot or user token, asana: a personal access
-- token). root is the project it belongs to, '' when it is common to all. secret is the encrypted JSON (AES-256-GCM, the key
-- in STATE/credentials.key, mode 600), never sent to the cockpit. account is what the service says it is (an address, a
-- workspace, a name). status: untested | ok | error | expired. used_by is the JSON list of the routines that asked for it.
-- Written by packages/conversation/core/credentials.ts alone.
CREATE TABLE credentials (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('google', 'slack', 'asana')),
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
