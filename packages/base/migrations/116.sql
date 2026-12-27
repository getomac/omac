-- A credential's id is never given again (#1881): a routine's secrets name their credential by id, and one deleted stays
-- named there (missing) until the user makes it again; a reused id gave that routine another secret, of another project
-- maybe. The table is copied with AUTOINCREMENT, rows and ids kept, its sequence starting past every id a routine names.
-- Written by packages/conversation/core/credentials.ts alone.
CREATE TABLE credentials_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('google', 'slack', 'asana', 'slack-bot', 'secret')),
  root TEXT NOT NULL DEFAULT '',
  secret TEXT NOT NULL,
  account TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'untested' CHECK (status IN ('untested', 'ok', 'error', 'expired')),
  last_error TEXT NOT NULL DEFAULT '',
  created_at REAL NOT NULL,
  last_used_at REAL,
  last_tested_at REAL,
  used_by TEXT NOT NULL DEFAULT '[]',
  note TEXT NOT NULL DEFAULT ''
);
INSERT INTO credentials_new (id, name, type, root, secret, account, status, last_error, created_at, last_used_at, last_tested_at, used_by, note)
  SELECT id, name, type, root, secret, account, status, last_error, created_at, last_used_at, last_tested_at, used_by, note FROM credentials;
DROP TABLE credentials;
ALTER TABLE credentials_new RENAME TO credentials;
DELETE FROM sqlite_sequence WHERE name = 'credentials';
INSERT INTO sqlite_sequence (name, seq) SELECT 'credentials', MAX(
  (SELECT COALESCE(MAX(id), 0) FROM credentials),
  (SELECT COALESCE(MAX(CAST(json_extract(binding.value, '$.credential') AS INTEGER)), 0)
     FROM routines, json_each(CASE WHEN json_valid(routines.secrets) THEN routines.secrets ELSE '[]' END) AS binding));
