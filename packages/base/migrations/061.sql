-- The companion relays the user's decisions (#1249, docs/COCKPIT.md « Le compagnon, point de validation unique »). `companion_said`: each text the user sent a
-- project's companion from the cockpit's chat, as typed, before omac added its digest or the agents' facts: the only proof
-- relay_decision accepts. `user_decisions`: one row per relay_decision call, accepted or refused. `decision_points`: each
-- point that waits on the user (a plan, a question, a permission, a blocked report) once seen, and when the companion was
-- told of it. Written by core/decisions.ts alone. `sig`: the HMAC of the row (root, at, text) with the key only the
-- server writes (decisions.key, denied to the agents by the Supervisor): a row written into omac.db by any other hand
-- has none that holds, and proves nothing.
CREATE TABLE companion_said (
  id INTEGER PRIMARY KEY,
  root TEXT NOT NULL,
  at REAL NOT NULL,
  text TEXT NOT NULL,
  sig TEXT NOT NULL DEFAULT ''
);
CREATE INDEX companion_said_root ON companion_said (root, at);

CREATE TABLE user_decisions (
  id INTEGER PRIMARY KEY,
  at REAL NOT NULL,
  root TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '',
  number INTEGER,
  point TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT '',
  decision TEXT NOT NULL,
  choice TEXT NOT NULL DEFAULT '',
  quote TEXT NOT NULL DEFAULT '',
  said_id INTEGER,
  sent TEXT NOT NULL DEFAULT '',
  outcome TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX user_decisions_path ON user_decisions (path, at);

CREATE TABLE decision_points (
  id TEXT PRIMARY KEY,
  root TEXT NOT NULL,
  path TEXT NOT NULL,
  number INTEGER,
  kind TEXT NOT NULL,
  seen_at REAL NOT NULL,
  told_at REAL
);
CREATE INDEX decision_points_root ON decision_points (root, told_at);
