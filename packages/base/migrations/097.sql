-- The source cards (#1581, docs/ARCHITECTURE.md « Les sources ») read Gmail, the calendar, Asana and Slack with a credential
-- of the vault, without any model, and a webhook takes what another tool pushes. Written by
-- packages/conversation/core/sources.ts alone.
-- source_reads: a project's source, its real cursor (gmail: a historyId; calendar: a syncToken; asana and slack: the instant
-- the last read began, less a minute), its last read, the last that ended well (read_until: what is read up to), the new
-- items that read kept and its error. Apart from
-- triage_sources, whose coarse cursors the model's poll keeps until the triage moves onto the chain (#1582).
CREATE TABLE source_reads (
  root TEXT NOT NULL,
  source TEXT NOT NULL,
  cursor TEXT NOT NULL DEFAULT '',
  read_at REAL,
  read_until REAL,
  count INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (root, source)
);
-- source_items: what a source read or a webhook received, normalized (a thread, an event, a task, a Slack thread), kept once
-- per last message; taken_at is set by the chain that hands it to its agent (#1582).
CREATE TABLE source_items (
  id INTEGER PRIMARY KEY,
  root TEXT NOT NULL,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  last_id TEXT NOT NULL,
  link TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  last_from TEXT NOT NULL DEFAULT '',
  addressed TEXT NOT NULL DEFAULT '',
  at REAL NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  read_at REAL NOT NULL,
  taken_at REAL,
  UNIQUE (root, source, external_id, last_id)
);
CREATE INDEX source_items_waiting ON source_items (root, source) WHERE taken_at IS NULL;
-- source_webhooks: a named source another tool pushes items to (POST /api/hooks/source/ID with its token). secret is the
-- token sealed by the vault's key (credentials.ts), shown again on demand.
CREATE TABLE source_webhooks (
  id INTEGER PRIMARY KEY,
  root TEXT NOT NULL,
  name TEXT NOT NULL,
  secret TEXT NOT NULL,
  created_at REAL NOT NULL,
  last_at REAL,
  count INTEGER NOT NULL DEFAULT 0,
  UNIQUE (root, name)
);
