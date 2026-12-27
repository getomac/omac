-- The companion's threads, one Claude session each (#1801): a thread opened by a message of the user on a project whose
-- companion runs its threads apart (PROJECT_COMPANION_THREADS=fork) lives in a fork of the companion's conversation
-- (`claude --resume MAIN --fork-session`). path: the companion's checkout; title: the first line of the message that
-- opened it, as a reply in it quotes it; tmux: the fork's session while it runs; session and transcript: the fork's
-- conversation, read from its pin once it started (resumed by them after a rest); state: opening (its fork not started
-- yet), live, resting (asked to write its notebook section before it closes), closed (resumed at the next message);
-- told: the things another thread touched that it was told about, one key a line. Written by
-- packages/code/core/companionThreads.ts alone.
CREATE TABLE companion_threads (
  id TEXT PRIMARY KEY,
  root TEXT NOT NULL,
  path TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  tmux TEXT NOT NULL DEFAULT '',
  session TEXT NOT NULL DEFAULT '',
  transcript TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'opening',
  created_at REAL NOT NULL,
  last_at REAL NOT NULL,
  rest_at REAL,
  told TEXT NOT NULL DEFAULT ''
);
CREATE INDEX companion_threads_path ON companion_threads (path, created_at);
-- The thread a held message goes to ('' for the companion's main conversation).
ALTER TABLE held_messages ADD COLUMN thread TEXT NOT NULL DEFAULT '';
