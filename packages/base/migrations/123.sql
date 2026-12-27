-- A companion's Telegram bot (#1925, docs/ARCHITECTURE.md « Les canaux de messagerie d'un compagnon »).
-- The cards a companion's bot posted are no longer Slack's alone: slack_cards becomes companion_cards, the same columns
-- (channel: Slack's channel or Telegram's chat; ts: Slack's ts or Telegram's message id), written by
-- packages/conversation/core/companionChannel.ts alone.
ALTER TABLE slack_cards RENAME TO companion_cards;

-- telegram-bot keeps a Telegram bot's token (BotFather), for one project's companion. The table is copied as 116.sql did,
-- AUTOINCREMENT and ids kept. Written by packages/conversation/core/credentials.ts alone.
CREATE TABLE credentials_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('google', 'slack', 'asana', 'slack-bot', 'secret', 'telegram-bot')),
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
CREATE TEMP TABLE credentials_seq AS SELECT seq FROM sqlite_sequence WHERE name = 'credentials';
DROP TABLE credentials;
ALTER TABLE credentials_new RENAME TO credentials;
DELETE FROM sqlite_sequence WHERE name = 'credentials';
INSERT INTO sqlite_sequence (name, seq) SELECT 'credentials', MAX((SELECT COALESCE(MAX(id), 0) FROM credentials), COALESCE((SELECT MAX(seq) FROM credentials_seq), 0));
DROP TABLE credentials_seq;

-- What a Telegram bot keeps besides its token: the bot it was (getMe's id: another bot pairs again), the next update to
-- read (offset: nothing read twice nor lost on a restart), the one Telegram user it answers and their chat, and while
-- nobody is paired yet, the code the cockpit shows. Written by packages/conversation/core/telegramBot.ts alone.
CREATE TABLE telegram_bots (
  credential_id INTEGER PRIMARY KEY,
  bot_id TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  next_update INTEGER NOT NULL DEFAULT 0,
  user_id TEXT NOT NULL DEFAULT '',
  chat_id TEXT NOT NULL DEFAULT '',
  user_name TEXT NOT NULL DEFAULT '',
  pairing_code TEXT NOT NULL DEFAULT ''
);
