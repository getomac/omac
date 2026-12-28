-- What a project reads through its Claude account's own connectors (#2130, docs/ARCHITECTURE.md « Gmail et l'agenda par
-- Claude »): a row for each source (gmail, calendar) Claude said is connected, used only while the vault holds no Google
-- account. confirmed_at: when Claude last said it; account: the user's address, '' until a read gave it; labels: the names of
-- the Gmail labels, events: the calendar's coming days (a DayEvent each), both as the last read left them and kept when
-- one fails; cause: why the last read failed ('' when it went through: ClaudeCause, connectorCards.ts); told_at: the user was told of the failure under way,
-- NULL once a read went through; tokens: what the last read cost its Claude account, both sources together. Its cursor, its last read and its error are source_reads'. Written by
-- packages/conversation/core/sources.ts alone.
CREATE TABLE source_connectors (
  root TEXT NOT NULL,
  source TEXT NOT NULL,
  confirmed_at REAL NOT NULL,
  account TEXT NOT NULL DEFAULT '',
  labels TEXT NOT NULL DEFAULT '[]',
  events TEXT NOT NULL DEFAULT '[]',
  cause TEXT NOT NULL DEFAULT '',
  told_at REAL,
  tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (root, source)
);
